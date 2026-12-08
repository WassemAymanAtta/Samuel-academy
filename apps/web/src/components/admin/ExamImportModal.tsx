import { useEffect, useRef, useState } from 'react';
import { FileUp, Plus, Trash2, Wand2 } from 'lucide-react';
import { ApiError, MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL, api } from '../../lib/api';
import { extractTextLocally, needsClientExtraction } from '../../lib/ocr';
import { Alert, Button, Field, Modal, Select, TextArea, TextInput } from '../ui';
import { useI18n } from '../../i18n';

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
  /** When supplied by the new-exam form, preview it as soon as the modal opens. */
  initialFile?: File | null;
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

export default function ExamImportModal({ open, examId, onClose, onImported, initialFile }: Props) {
  const { t } = useI18n();
  const typeLabels: Record<QuestionType, string> = {
    MCQ: t('admin.exams.type.MCQ'),
    TRUE_FALSE: t('admin.exams.type.TRUE_FALSE'),
    MULTIPLE_SELECT: t('admin.exams.type.MULTIPLE_SELECT'),
    SHORT_ANSWER: t('admin.exams.type.SHORT_ANSWER'),
  };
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
  const autoPreviewRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    autoPreviewRef.current = false;
    setFile(initialFile ?? null);
    setRows([]);
    setWarnings([]);
    setIssues([]);
    setPreviewStage('');
    setSolveNote('');
    setError('');
  }, [open, examId, initialFile]);

  useEffect(() => {
    if (!open || !initialFile || autoPreviewRef.current) return;
    autoPreviewRef.current = true;
    void handlePreview(initialFile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialFile]);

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

  async function handlePreview(selectedFile?: File | null) {
    const target = selectedFile ?? file;
    if (!target) {
      setError(t('admin.import.chooseFileFirst'));
      return;
    }
    setPreviewLoading(true);
    setError('');
    setIssues([]);
    setWarnings([]);
    setPreviewStage(t('admin.import.openingFile'));
    try {
      let source = target;
      if (needsClientExtraction(target)) {
        const extracted = await extractTextLocally(target, ({ message }) => setPreviewStage(message));
        if (extracted.text.replace(/\s/g, '').length < 10) {
          throw new Error(t('admin.import.couldNotRead'));
        }
        setPreviewStage(t('admin.import.organizing'));
        source = new File([extracted.text], 'questions.txt', { type: 'text/plain;charset=utf-8' });
      }
      const mimeType = source.name.toLowerCase().endsWith('.docx')
        ? docxMime
        : source.type || 'application/octet-stream';
      const result = await api.uploadFile<PreviewResponse>(
        `/api/admin/exams/${examId}/questions/import/preview?type=MCQ`,
        source,
        mimeType,
      );
      const nextRows = (result.questions ?? []).map((row, index) =>
        normalizeRow(row, index, row.row ?? index + 1),
      );
      setRows(nextRows);
      setWarnings(result.warnings ?? []);
      setIssues(result.issues ?? []);
      // Ask the platform AI to fill the answers the paper did not include.
      // Failures stay silent: the teacher still gets the parsed questions and can
      // press the button manually once AI is configured.
      if (nextRows.length > 0) {
        setPreviewStage(t('admin.import.suggesting'));
        await solveRows(nextRows, true);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : t('admin.import.previewError'),
      );
    } finally {
      setPreviewLoading(false);
      setPreviewStage('');
    }
  }

  async function handleSolve() {
    if (rows.length === 0) {
      setError(t('admin.import.noQuestionsToSolve'));
      return;
    }
    await solveRows(rows, false);
  }

  async function solveRows(input: ReviewRow[], silent: boolean) {
    setSolveLoading(true);
    if (!silent) {
      setError('');
      setSolveNote('');
    }
    try {
      const payload = {
        mode: 'missing' as const,
        questions: input.map((row, index) => ({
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
      if (result.solved > 0) {
        setSolveNote(
          t('admin.import.solvedNote').replace('{solved}', String(result.solved)).replace('{extra}', result.unresolved.length > 0 ? t('admin.import.unresolvedExtra').replace('{n}', String(result.unresolved.length)) : ''),
        );
      } else if (!silent) {
        setSolveNote(t('admin.import.allAnswered'));
      }
    } catch (err) {
      if (!silent) setError(err instanceof ApiError ? err.message : t('admin.import.solveError'));
    } finally {
      setSolveLoading(false);
    }
  }

  async function handleSave() {
    if (rows.length === 0) {
      setError(t('admin.import.noQuestionsToSave'));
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
              message: detail.message ?? t('admin.import.invalidData'),
            };
          }
          return {
            row: 0,
            field: fieldText || 'question',
            message: detail.message ?? t('admin.import.invalidData'),
          };
        });
        if (nextIssues.length > 0) setIssues(nextIssues);
      }
      setError(apiError?.message ?? t('admin.import.saveError'));
    } finally {
      setSaveLoading(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('admin.import.title')} wide>
      <div className="space-y-5">
        {error && <Alert kind="error">{error}</Alert>}

        <div className="rounded-xl border border-teal-light bg-teal-light p-3">
          <p className="text-xs font-bold leading-relaxed text-teal-dark">
            {t('admin.import.intro')}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 p-4">
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
            <Field label={t('admin.import.fileLabel')} hint={t('admin.import.fileHint')}>
              <input
                type="file"
                accept=".pdf,.docx,image/*"
                onChange={(event) => {
                  const selected = event.target.files?.[0] ?? null;
                  setError('');
                  if (selected && !needsClientExtraction(selected) && selected.size > MAX_UPLOAD_BYTES) {
                    setFile(null);
                    event.target.value = '';
                    setError(t('admin.import.fileTooLarge').replace('{size}', (selected.size / 1024 / 1024).toFixed(1)).replace('{max}', MAX_UPLOAD_LABEL));
                    return;
                  }
                  setFile(selected);
                }}
                className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink file:ml-3 file:rounded-lg file:border-0 file:bg-teal-light file:px-3 file:py-2 file:text-xs file:font-bold file:text-teal-dark"
              />
            </Field>
            <Button type="button" onClick={() => void handlePreview()} loading={previewLoading} disabled={!file}>
              <FileUp className="h-4 w-4" /> {t('admin.import.preview')}
            </Button>
          </div>
          {previewLoading && previewStage && (
            <p className="mt-2 text-xs font-bold text-teal-dark">{previewStage}</p>
          )}
          {file && <p className="mt-2 text-xs text-muted">{t('admin.import.selectedFile')} <span className="font-bold text-slate-700">{file.name}</span></p>}
        </div>

        {(warnings.length > 0 || issues.length > 0) && (() => {
          const rowSet = new Set(rows.map((row) => row.sourceRow));
          const globalWarnings = warnings.filter((warning) => warning.row === 0 || !rowSet.has(warning.row));
          const globalIssues = issues.filter((issue) => issue.row === 0 || !rowSet.has(issue.row));
          return globalWarnings.length > 0 || globalIssues.length > 0 || issues.length > 0 ? (
            <div className="space-y-2">
              {issues.length > 0 && (
                <Alert kind="error">
                  <div>{t('admin.import.issues').replace('{n}', String(issues.length))}</div>
                  {globalIssues.map((issue, index) => (
                    <div key={index} className="mt-1 text-xs">
                      {issue.row > 0 ? `${t('admin.import.questionN').replace('{n}', String(issue.row))}: ` : ''}{issue.message}
                    </div>
                  ))}
                </Alert>
              )}
              {globalWarnings.length > 0 && (
                <Alert kind="warning">
                  {globalWarnings.map((warning, index) => <div key={index}>{warning.row > 0 ? `${t('admin.import.questionN').replace('{n}', String(warning.row))}: ` : ''}{warning.message}</div>)}
                </Alert>
              )}
            </div>
          ) : null;
        })()}

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-extrabold text-navy">{t('admin.import.reviewTitle')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                loading={solveLoading}
                disabled={rows.length === 0 || previewLoading}
                onClick={handleSolve}
              >
                <Wand2 className="h-4 w-4" /> {t('admin.import.autoSolve')}
              </Button>
              <p className="text-xs text-muted">{t('admin.import.readyCount').replace('{n}', String(rows.length))}</p>
            </div>
          </div>

          <p className="rounded-xl bg-slate-50 px-3 py-2 text-[11px] font-bold leading-relaxed text-slate-500">
            {t('admin.import.autoSolveHint')}
          </p>

          {solveNote && <Alert kind="info">{solveNote}</Alert>}

          {rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-muted">
              {t('admin.import.empty')}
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
                        <span className="inline-flex rounded-full bg-navy/10 px-3 py-1 text-xs font-bold text-navy">{t('admin.import.questionN').replace('{n}', String(index + 1))}</span>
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
                      <Trash2 className="h-3.5 w-3.5" /> {t('admin.import.delete')}
                    </Button>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <Field label={t('admin.import.questionType')}>
                      <Select value={row.type} onChange={(event) => updateRow(index, normalizeRow({ ...blankRow(event.target.value as QuestionType, index), prompt: row.prompt, explanation: row.explanation, points: row.points }, index, row.sourceRow))}>
                        {Object.entries(typeLabels).map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={t('admin.import.points')}>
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
                    <Field label={t('admin.import.prompt')}>
                      <TextArea rows={2} value={row.prompt} onChange={(event) => updateRow(index, { prompt: event.target.value })} />
                    </Field>
                  </div>

                  <div className="mt-4">
                    {row.type === 'SHORT_ANSWER' ? (
                      <Field label={t('admin.import.expectedAnswer')} hint={t('admin.import.expectedAnswerHint')}>
                        <TextInput value={row.expectedAnswer ?? ''} onChange={(event) => updateRow(index, { expectedAnswer: event.target.value })} />
                      </Field>
                    ) : (
                      <div className="min-w-0">
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <label className="mb-0">{t('admin.import.options')}</label>
                          {row.type !== 'TRUE_FALSE' && (
                            <Button type="button" size="sm" variant="ghost" onClick={() => addOption(index)}>
                              <Plus className="h-3.5 w-3.5" /> {t('admin.import.addOption')}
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
                                aria-label={t('admin.import.correctOption').replace('{n}', String(optionIndex + 1))}
                              />
                              <TextInput
                                value={option.text}
                                disabled={row.type === 'TRUE_FALSE'}
                                placeholder={t('admin.import.optionN').replace('{n}', String(optionIndex + 1))}
                                onChange={(event) => updateOption(index, optionIndex, { text: event.target.value })}
                              />
                              {row.type !== 'TRUE_FALSE' ? (
                                <button type="button" onClick={() => removeOption(index, optionIndex)} className="rounded-lg p-2 text-rose-600 hover:bg-rose-50" aria-label={t('admin.import.deleteOption').replace('{n}', String(optionIndex + 1))}>
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              ) : <div className="hidden sm:block" />}
                            </div>
                          ))}
                        </div>
                        <p className="mt-1 text-xs text-muted">
                          {row.type === 'TRUE_FALSE'
                            ? t('admin.import.tfNote')
                            : t('admin.import.optionsNote')}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="mt-4">
                    <Field label={t('admin.import.explanation')}>
                      <TextArea rows={2} value={row.explanation ?? ''} onChange={(event) => updateRow(index, { explanation: event.target.value })} />
                    </Field>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
          <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="button" onClick={handleSave} loading={saveLoading} disabled={hasBlockingIssues || previewLoading}>
            {t('admin.import.save').replace('{n}', String(rows.length))}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
