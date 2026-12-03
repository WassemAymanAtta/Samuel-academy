import { useEffect, useMemo, useState } from 'react';
import { Download, FileUp, Plus, Trash2, Wand2 } from 'lucide-react';
import { ApiError, MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL, api } from '../../lib/api';
import { extractTextLocally, needsClientExtraction } from '../../lib/ocr';
import { Alert, Button, Field, Modal, Select, Spinner, TextArea, TextInput } from '../ui';

type QuestionType = 'MCQ' | 'TRUE_FALSE' | 'MULTIPLE_SELECT' | 'SHORT_ANSWER';

interface ImportedOption {
  text: string;
  isCorrect: boolean;
  sortOrder: number;
}

interface ImportedRow {
  type: QuestionType;
  prompt: string;
  explanation?: string | null;
  expectedAnswer?: string | null;
  points: number;
  sortOrder: number;
  options: ImportedOption[];
}

interface PreviewQuestion extends ImportedRow {
  row?: number;
}

interface ReviewRow extends ImportedRow {
  sourceRow: number;
}

interface PreviewIssue {
  row: number;
  field: string;
  message: string;
}

interface PreviewWarning {
  row: number;
  message: string;
}

interface PreviewResponse {
  questions: PreviewQuestion[];
  warnings: PreviewWarning[];
  issues: PreviewIssue[];
}

interface SolveResponse {
  questions: Array<ImportedRow & { row?: number }>;
  solved: number;
  unresolved: number[];
  ai: { configured: boolean; model: string | null };
}

interface Props {
  open: boolean;
  examId: string;
  onClose: () => void;
  onImported: () => void;
}

const typeLabels: Record<QuestionType, string> = {
  MCQ: 'اختيار من متعدد',
  TRUE_FALSE: 'صح / خطأ',
  MULTIPLE_SELECT: 'اختيار متعدد',
  SHORT_ANSWER: 'إجابة قصيرة',
};

const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function blankRow(type: QuestionType, sortOrder: number): ImportedRow {
  if (type === 'TRUE_FALSE') {
    return {
      type,
      prompt: '',
      explanation: '',
      expectedAnswer: null,
      points: 1,
      sortOrder,
      options: [
        { text: 'صح', isCorrect: true, sortOrder: 0 },
        { text: 'خطأ', isCorrect: false, sortOrder: 1 },
      ],
    };
  }
  if (type === 'SHORT_ANSWER') {
    return { type, prompt: '', explanation: '', expectedAnswer: '', points: 1, sortOrder, options: [] };
  }
  return {
    type,
    prompt: '',
    explanation: '',
    expectedAnswer: null,
    points: 1,
    sortOrder,
    options: [
      { text: '', isCorrect: type === 'MCQ', sortOrder: 0 },
      { text: '', isCorrect: false, sortOrder: 1 },
    ],
  };
}

function normalizeRow(row: ImportedRow, index: number, sourceRow: number): ReviewRow {
  const type = row.type;
  const base: ReviewRow = {
    type,
    prompt: row.prompt ?? '',
    explanation: row.explanation ?? '',
    expectedAnswer: type === 'SHORT_ANSWER' ? row.expectedAnswer ?? '' : null,
    points: Number.isFinite(row.points) ? row.points : 1,
    sortOrder: index,
    sourceRow,
    options: Array.isArray(row.options)
      ? row.options.map((option, optionIndex) => ({
          text: option?.text ?? '',
          isCorrect: !!option?.isCorrect,
          sortOrder: optionIndex,
        }))
      : [],
  };
  if (type === 'TRUE_FALSE') {
    const correctText = base.options.find((option) => option.isCorrect)?.text;
    const trueCorrect = correctText === 'خطأ' ? false : correctText !== 'صح' ? base.options[0]?.isCorrect !== false : true;
    base.options = [
      { text: 'صح', isCorrect: trueCorrect, sortOrder: 0 },
      { text: 'خطأ', isCorrect: !trueCorrect, sortOrder: 1 },
    ];
  }
  if (type === 'SHORT_ANSWER') base.options = [];
  return base;
}

function rowIssues(issues: PreviewIssue[], sourceRow: number) {
  return issues.filter((issue) => issue.row === sourceRow);
}

function rowWarnings(warnings: PreviewWarning[], sourceRow: number) {
  return warnings.filter((warning) => warning.row === sourceRow);
}

function downloadText(name: string, text: string) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export default function ExamImportModal({ open, examId, onClose, onImported }: Props) {
  const [type, setType] = useState<QuestionType>('MCQ');
  const [template, setTemplate] = useState('');
  const [templateLoading, setTemplateLoading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [warnings, setWarnings] = useState<PreviewWarning[]>([]);
  const [issues, setIssues] = useState<PreviewIssue[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [saveLoading, setSaveLoading] = useState(false);
  const [solveLoading, setSolveLoading] = useState(false);
  const [solveNote, setSolveNote] = useState('');
  const [previewStage, setPreviewStage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setType('MCQ');
    setFile(null);
    setRows([]);
    setWarnings([]);
    setIssues([]);
    setPreviewStage('');
    setSolveNote('');
    setError('');
  }, [open, examId]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setTemplateLoading(true);
    api
      .get<string>(`/api/admin/exams/${examId}/questions/import/template?type=${type}`)
      .then((text) => {
        if (active) setTemplate(typeof text === 'string' ? text : String(text));
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiError ? err.message : 'تعذّر تحميل القالب');
      })
      .finally(() => {
        if (active) setTemplateLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, examId, type]);

  const templatePreview = useMemo(() => template.split(/\r?\n/).slice(0, 8).join('\n'), [template]);
  const hasBlockingIssues = issues.length > 0 || rows.length === 0;

  function clearReviewState() {
    setIssues([]);
    setWarnings([]);
  }

  function updateRow(index: number, patch: Partial<ImportedRow>) {
    clearReviewState();
    setRows((current) =>
      current.map((row, rowIndex) =>
        rowIndex === index ? normalizeRow({ ...row, ...patch }, rowIndex, row.sourceRow) : row,
      ),
    );
  }

  function updateOption(rowIndex: number, optionIndex: number, patch: Partial<ImportedOption>) {
    clearReviewState();
    setRows((current) =>
      current.map((row, index) => {
        if (index !== rowIndex) return row;
        const options = row.options.map((option, currentIndex) => {
          if (currentIndex !== optionIndex) return option;
          if (row.type === 'MCQ' && patch.isCorrect) {
            return { ...option, ...patch };
          }
          return { ...option, ...patch };
        });
        const nextOptions =
          row.type === 'MCQ' && patch.isCorrect
            ? options.map((option, currentIndex) => ({ ...option, isCorrect: currentIndex === optionIndex }))
            : options;
        return normalizeRow({ ...row, options: nextOptions }, index, row.sourceRow);
      }),
    );
  }

  function addOption(rowIndex: number) {
    clearReviewState();
    setRows((current) =>
      current.map((row, index) => {
        if (index !== rowIndex) return row;
        return normalizeRow(
          {
            ...row,
            options: [...row.options, { text: '', isCorrect: false, sortOrder: row.options.length }],
          },
          index,
          row.sourceRow,
        );
      }),
    );
  }

  function removeOption(rowIndex: number, optionIndex: number) {
    clearReviewState();
    setRows((current) =>
      current.map((row, index) => {
        if (index !== rowIndex) return row;
        return normalizeRow(
          { ...row, options: row.options.filter((_, currentIndex) => currentIndex !== optionIndex) },
          index,
          row.sourceRow,
        );
      }),
    );
  }

  function removeRow(rowIndex: number) {
    clearReviewState();
    setRows((current) =>
      current
        .filter((_, index) => index !== rowIndex)
        .map((row, index) => normalizeRow(row, index, row.sourceRow)),
    );
  }

  async function handlePreview() {
    if (!file) {
      setError('اختر ملف PDF أو Word أو صورة أولاً');
      return;
    }
    setPreviewLoading(true);
    setError('');
    setIssues([]);
    setWarnings([]);
    setPreviewStage('جارٍ فتح الملف…');
    try {
      let source = file;
      if (needsClientExtraction(file)) {
        const extracted = await extractTextLocally(file, ({ message }) => setPreviewStage(message));
        if (extracted.text.replace(/\s/g, '').length < 10) {
          throw new Error('لم نتمكن من قراءة نص واضح من الملف. تأكد أن الصفحات واضحة أو أن الملف يحتوي على نص، ثم أعد المحاولة.');
        }
        setPreviewStage('تنظيم الأسئلة…');
        source = new File([extracted.text], 'questions.txt', { type: 'text/plain;charset=utf-8' });
      }
      const mimeType = source.name.toLowerCase().endsWith('.docx')
        ? docxMime
        : source.type || 'application/octet-stream';
      const result = await api.uploadFile<PreviewResponse>(
        `/api/admin/exams/${examId}/questions/import/preview?type=${type}`,
        source,
        mimeType,
      );
      setRows((result.questions ?? []).map((row, index) => normalizeRow(row, index, row.row ?? index + 1)));
      setWarnings(result.warnings ?? []);
      setIssues(result.issues ?? []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'تعذّر معاينة الملف',
      );
    } finally {
      setPreviewLoading(false);
      setPreviewStage('');
    }
  }

  async function handleSolve() {
    if (rows.length === 0) {
      setError('لا توجد أسئلة لحلها');
      return;
    }
    setSolveLoading(true);
    setError('');
    setSolveNote('');
    try {
      const payload = {
        mode: 'missing' as const,
        questions: rows.map((row, index) => ({
          row: row.sourceRow,
          type: row.type,
          prompt: row.prompt,
          explanation: row.explanation ?? null,
          expectedAnswer: row.expectedAnswer ?? null,
          points: row.points,
          sortOrder: index,
          options: row.options.map((option, optionIndex) => ({
            text: option.text,
            isCorrect: option.isCorrect,
            sortOrder: optionIndex,
          })),
        })),
      };
      const result = await api.post<SolveResponse>(
        `/api/admin/exams/${examId}/questions/import/solve`,
        payload,
      );
      setRows(
        result.questions.map((question, index) =>
          normalizeRow(question, index, question.row ?? index + 1),
        ),
      );
      setIssues([]);
      setSolveNote(
        `اقترح الموقع إجابات لـ ${result.solved} سؤال. راجعها بنفسك قبل الاعتماد${result.unresolved.length > 0 ? `؛ ${result.unresolved.length} سؤال لم يتم حله` : ''}.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تعذّر حل الأسئلة آليًا');
    } finally {
      setSolveLoading(false);
    }
  }

  async function handleSave() {
    if (rows.length === 0) {
      setError('لا توجد أسئلة لحفظها');
      return;
    }
    setSaveLoading(true);
    setError('');
    try {
      const payload = {
        questions: rows.map((row, index) => {
          const { sourceRow: _sourceRow, row: _row, ...question } = normalizeRow(row, index, row.sourceRow) as ReviewRow & { row?: number };
          return question;
        }),
      };
      await api.post(`/api/admin/exams/${examId}/questions/import/commit`, payload);
      onImported();
      onClose();
    } catch (err) {
      const apiError = err instanceof ApiError ? err : null;
      const body = apiError?.body as { error?: { details?: Array<{ field?: string; message?: string }> } } | null;
      const details = body?.error?.details;
      if (Array.isArray(details)) {
        const nextIssues = details.map((detail) => {
          const fieldText = typeof detail.field === 'string' ? detail.field : '';
          const match = /^questions\.(\d+)\.(.*)$/.exec(fieldText);
          if (match) {
            const questionIndex = Number(match[1]);
            const sourceRow = rows[questionIndex]?.sourceRow ?? questionIndex + 1;
            return {
              row: sourceRow,
              field: match[2] || 'question',
              message: detail.message ?? 'بيانات غير صالحة',
            };
          }
          return {
            row: 0,
            field: fieldText || 'question',
            message: detail.message ?? 'بيانات غير صالحة',
          };
        });
        if (nextIssues.length > 0) setIssues(nextIssues);
      }
      setError(apiError?.message ?? 'تعذّر حفظ الأسئلة');
    } finally {
      setSaveLoading(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="استيراد أسئلة من ملف" wide>
      <div className="space-y-5">
        {error && <Alert kind="error">{error}</Alert>}

        <div className="grid gap-4 md:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
          <Field label="نوع الأسئلة الافتراضي">
            <Select value={type} onChange={(event) => setType(event.target.value as QuestionType)}>
              {Object.entries(typeLabels).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
          </Field>
          <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-700">صيغة المثال</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => downloadText(`exam-import-${type}.txt`, template)}
                disabled={!template || templateLoading}
              >
                <Download className="h-3.5 w-3.5" /> تنزيل القالب
              </Button>
            </div>
            {templateLoading ? <Spinner label="جار تحميل القالب..." /> : (
              <pre className="max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-white p-3 text-[11px] leading-5 text-slate-700" dir="ltr">{templatePreview}</pre>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 p-4">
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
            <Field label="ملف الأسئلة" hint="يدعم PDF و Word والصور وصفحات المسح الضوئي — يُقرأ النص تلقائيًا بالـ OCR ثم تراجعه قبل النشر.">
              <input
                type="file"
                accept=".pdf,.docx,image/*"
                onChange={(event) => {
                  const selected = event.target.files?.[0] ?? null;
                  setError('');
                  if (selected && !needsClientExtraction(selected) && selected.size > MAX_UPLOAD_BYTES) {
                    setFile(null);
                    event.target.value = '';
                    setError(`حجم الملف (${(selected.size / 1024 / 1024).toFixed(1)} ميجابايت) أكبر من الحد المسموح (${MAX_UPLOAD_LABEL}). اضغط الملف أو قسّمه ثم أعد المحاولة.`);
                    return;
                  }
                  setFile(selected);
                }}
                className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink file:ml-3 file:rounded-lg file:border-0 file:bg-teal-light file:px-3 file:py-2 file:text-xs file:font-bold file:text-teal-dark"
              />
            </Field>
            <Button type="button" onClick={handlePreview} loading={previewLoading} disabled={!file}>
              <FileUp className="h-4 w-4" /> معاينة
            </Button>
          </div>
          {previewLoading && previewStage && (
            <p className="mt-2 text-xs font-bold text-teal-dark">{previewStage}</p>
          )}
          {file && <p className="mt-2 text-xs text-muted">الملف المحدد: <span className="font-bold text-slate-700">{file.name}</span></p>}
        </div>

        {(warnings.length > 0 || issues.length > 0) && (() => {
          const rowSet = new Set(rows.map((row) => row.sourceRow));
          const globalWarnings = warnings.filter((warning) => warning.row === 0 || !rowSet.has(warning.row));
          const globalIssues = issues.filter((issue) => issue.row === 0 || !rowSet.has(issue.row));
          return globalWarnings.length > 0 || globalIssues.length > 0 || issues.length > 0 ? (
            <div className="space-y-2">
              {issues.length > 0 && (
                <Alert kind="error">
                  <div>{`يوجد ${issues.length} مشكلة تمنع الحفظ حتى يتم إصلاحها.`}</div>
                  {globalIssues.map((issue, index) => (
                    <div key={index} className="mt-1 text-xs">
                      {issue.row > 0 ? `سؤال ${issue.row}: ` : ''}{issue.message}
                    </div>
                  ))}
                </Alert>
              )}
              {globalWarnings.length > 0 && (
                <Alert kind="warning">
                  {globalWarnings.map((warning, index) => <div key={index}>{warning.row > 0 ? `سؤال ${warning.row}: ` : ''}{warning.message}</div>)}
                </Alert>
              )}
            </div>
          ) : null;
        })()}

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-extrabold text-navy">مراجعة الأسئلة</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                loading={solveLoading}
                disabled={rows.length === 0 || previewLoading}
                onClick={handleSolve}
              >
                <Wand2 className="h-4 w-4" /> حل الأسئلة آليًا
              </Button>
              <p className="text-xs text-muted">{rows.length} سؤال جاهز للمراجعة</p>
            </div>
          </div>

          <p className="rounded-xl bg-slate-50 px-3 py-2 text-[11px] font-bold leading-relaxed text-slate-500">
            الحل الآلي يقترح الإجابات فقط عندما لا يكون السؤال محددًا بإجابة. راجع كل اقتراح قبل الحفظ — لا يُعتمد أي سؤال تلقائيًا.
          </p>

          {solveNote && <Alert kind="info">{solveNote}</Alert>}

          {rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-muted">
              ارفع ملفًا ثم اضغط معاينة لعرض الأسئلة قبل الحفظ.
            </div>
          ) : (
            rows.map((row, index) => {
              const currentIssues = rowIssues(issues, row.sourceRow);
              const currentWarnings = rowWarnings(warnings, row.sourceRow);
              return (
                <div key={`${row.sourceRow}-${index}-${row.type}`} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex rounded-full bg-navy/10 px-3 py-1 text-xs font-bold text-navy">سؤال {index + 1}</span>
                        <span className="inline-flex rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">{typeLabels[row.type]}</span>
                      </div>
                      {currentWarnings.map((warning, warningIndex) => (
                        <p key={warningIndex} className="mt-2 text-xs text-amber-700">{warning.message}</p>
                      ))}
                      {currentIssues.map((issue, issueIndex) => (
                        <p key={issueIndex} className="mt-1 text-xs text-rose-600">{issue.message}</p>
                      ))}
                    </div>
                    <Button type="button" size="sm" variant="danger" onClick={() => removeRow(index)}>
                      <Trash2 className="h-3.5 w-3.5" /> حذف
                    </Button>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <Field label="نوع السؤال">
                      <Select value={row.type} onChange={(event) => updateRow(index, normalizeRow({ ...blankRow(event.target.value as QuestionType, index), prompt: row.prompt, explanation: row.explanation, points: row.points }, index, row.sourceRow))}>
                        {Object.entries(typeLabels).map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="النقاط">
                      <TextInput
                        type="number"
                        min={1}
                        max={20}
                        value={row.points}
                        onChange={(event) => updateRow(index, { points: Number(event.target.value) })}
                      />
                    </Field>
                  </div>

                  <div className="mt-4">
                    <Field label="نص السؤال">
                      <TextArea rows={2} value={row.prompt} onChange={(event) => updateRow(index, { prompt: event.target.value })} />
                    </Field>
                  </div>

                  <div className="mt-4">
                    {row.type === 'SHORT_ANSWER' ? (
                      <Field label="الإجابة النموذجية" hint="يمكن كتابة أكثر من إجابة مفصولة بـ |">
                        <TextInput value={row.expectedAnswer ?? ''} onChange={(event) => updateRow(index, { expectedAnswer: event.target.value })} />
                      </Field>
                    ) : (
                      <div className="min-w-0">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <label className="mb-0">الخيارات</label>
                          {row.type !== 'TRUE_FALSE' && (
                            <Button type="button" size="sm" variant="ghost" onClick={() => addOption(index)}>
                              <Plus className="h-3.5 w-3.5" /> خيار
                            </Button>
                          )}
                        </div>
                        <div className="space-y-2">
                          {row.options.map((option, optionIndex) => (
                            <div key={optionIndex} className="grid min-w-0 gap-2 rounded-xl bg-slate-50 p-2 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
                              <input
                                type="checkbox"
                                className="h-4 w-4 accent-teal"
                                checked={option.isCorrect}
                                disabled={row.type === 'TRUE_FALSE'}
                                onChange={(event) => {
                                  if (row.type === 'TRUE_FALSE') {
                                    updateRow(index, {
                                      options: [
                                        { text: 'صح', isCorrect: optionIndex === 0 ? event.target.checked : optionIndex !== 0, sortOrder: 0 },
                                        { text: 'خطأ', isCorrect: optionIndex === 1 ? event.target.checked : optionIndex !== 1, sortOrder: 1 },
                                      ],
                                    });
                                    return;
                                  }
                                  updateOption(index, optionIndex, { isCorrect: event.target.checked });
                                }}
                                aria-label={`إجابة صحيحة ${optionIndex + 1}`}
                              />
                              <TextInput
                                value={option.text}
                                disabled={row.type === 'TRUE_FALSE'}
                                placeholder={`الخيار ${optionIndex + 1}`}
                                onChange={(event) => updateOption(index, optionIndex, { text: event.target.value })}
                              />
                              {row.type !== 'TRUE_FALSE' ? (
                                <button type="button" onClick={() => removeOption(index, optionIndex)} className="rounded-lg p-2 text-rose-600 hover:bg-rose-50" aria-label={`حذف الخيار ${optionIndex + 1}`}>
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              ) : <div className="hidden sm:block" />}
                            </div>
                          ))}
                        </div>
                        <p className="mt-1 text-xs text-muted">
                          {row.type === 'TRUE_FALSE'
                            ? 'أسئلة صح/خطأ تستخدم الخيارين الثابتين: صح / خطأ.'
                            : 'فعّل مربع الاختيار بجانب الإجابة أو الإجابات الصحيحة.'}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="mt-4">
                    <Field label="شرح الإجابة (اختياري)">
                      <TextArea rows={2} value={row.explanation ?? ''} onChange={(event) => updateRow(index, { explanation: event.target.value })} />
                    </Field>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
          <Button type="button" variant="ghost" onClick={onClose}>إلغاء</Button>
          <Button type="button" onClick={handleSave} loading={saveLoading} disabled={hasBlockingIssues || previewLoading}>
            حفظ {rows.length} سؤال
          </Button>
        </div>
      </div>
    </Modal>
  );
}
