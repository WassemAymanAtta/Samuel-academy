import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, FileUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { ApiError, api, queryKeys } from '../../lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, Modal, PageHeader, Select, Spinner, TextArea, TextInput } from '../../components/ui';
import ExamImportModal from '../../components/admin/ExamImportModal';
import { useI18n } from '../../i18n';
import type { ContentTree } from './Content';

interface ExamRow {
  id: string; title: string; description: string | null; passingScore: number;
  timeLimitMinutes: number | null; maxAttempts: number | null; isPublished: boolean;
  unit?: { title: string; course: { title: string } } | null; lesson?: { title: string } | null;
  _count: { questions: number; attempts: number };
}
interface Question {
  id: string; type: string; prompt: string; explanation: string | null; expectedAnswer: string | null; points: number; sortOrder: number;
  options: Array<{ id: string; text: string; isCorrect: boolean; sortOrder: number }>;
}
interface ExamDetail { exam: ExamRow & { questions: Question[] } }

interface ExamForm { unitId: string; lessonId: string; title: string; description: string; passingScore: number; timeLimitMinutes: number; maxAttempts: number; isPublished: boolean }
interface QuestionForm { examId: string; type: string; prompt: string; explanation: string; expectedAnswer: string; points: number; sortOrder: number; options: Array<{ text: string; isCorrect: boolean; sortOrder: number }> }

const blankExam: ExamForm = { unitId: '', lessonId: '', title: '', description: '', passingScore: 60, timeLimitMinutes: 20, maxAttempts: 0, isPublished: true };
const blankQuestion = (examId: string): QuestionForm => ({ examId, type: 'MCQ', prompt: '', explanation: '', expectedAnswer: '', points: 1, sortOrder: 0, options: [{ text: '', isCorrect: true, sortOrder: 1 }, { text: '', isCorrect: false, sortOrder: 2 }] });

// Unsaved modal forms survive a forced session expiry (drafts live in this tab
// only and are cleared on cancel or successful save).
const QUESTION_DRAFT_KEY = 'sa-draft-question';
const EXAM_DRAFT_KEY = 'sa-draft-exam';

function readDraft<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeDraft(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Best effort: quota or private-mode errors must never break the form.
  }
}

export default function Exams() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [examForm, setExamForm] = useState<{ form: ExamForm; id?: string } | null>(null);
  const [questionForm, setQuestionForm] = useState<{ form: QuestionForm; id?: string } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importExamId, setImportExamId] = useState<string | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [examFile, setExamFile] = useState<File | null>(null);
  const [draftNotice, setDraftNotice] = useState(false);

  const typeLabels: Record<string, string> = {
    MCQ: t('admin.exams.type.MCQ'),
    TRUE_FALSE: t('admin.exams.type.TRUE_FALSE'),
    MULTIPLE_SELECT: t('admin.exams.type.MULTIPLE_SELECT'),
    SHORT_ANSWER: t('admin.exams.type.SHORT_ANSWER'),
  };

  const exams = useQuery({ queryKey: queryKeys.adminExams, queryFn: () => api.get<{ exams: ExamRow[] }>('/api/admin/exams') });
  const detail = useQuery({
    queryKey: ['admin-exam', selectedId],
    queryFn: () => api.get<ExamDetail>(`/api/admin/exams/${selectedId}`),
    enabled: !!selectedId,
  });
  const content = useQuery({ queryKey: queryKeys.adminContent, queryFn: () => api.get<ContentTree>('/api/admin/content') });

  const units = (content.data?.subjects ?? []).flatMap((s) => s.courses.flatMap((c) => c.units.map((u) => ({ ...u, courseTitle: c.title }))));
  const lessons = units.flatMap((u) => u.lessons.map((l) => ({ ...l, unitTitle: u.title })));

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.adminExams });
    if (selectedId) queryClient.invalidateQueries({ queryKey: ['admin-exam', selectedId] });
  };

  useEffect(() => {
    if (examForm && !examForm.id) writeDraft(EXAM_DRAFT_KEY, examForm.form);
  }, [examForm]);

  useEffect(() => {
    if (questionForm && !questionForm.id) writeDraft(QUESTION_DRAFT_KEY, questionForm.form);
  }, [questionForm]);

  const saveExam = useMutation({
    mutationFn: ({ form, id }: { form: ExamForm; id?: string; file?: File | null }) => {
      const payload = {
        ...form,
        unitId: form.unitId || null,
        lessonId: form.lessonId || null,
        description: form.description || null,
        timeLimitMinutes: form.timeLimitMinutes || null,
        maxAttempts: form.maxAttempts || null,
      };
      return id
        ? api.put<{ exam: { id: string } }>(`/api/admin/exams/${id}`, payload)
        : api.post<{ exam: { id: string } }>('/api/admin/exams', payload);
    },
    onSuccess: (data, variables) => {
      invalidate();
      sessionStorage.removeItem(EXAM_DRAFT_KEY);
      setExamForm(null);
      setError('');
      const createdId = data?.exam?.id;
      if (!variables.id && variables.file && createdId) {
        setSelectedId(createdId);
        setImportExamId(createdId);
        setImportFile(variables.file);
        setImportOpen(true);
      }
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('admin.exams.saveError')),
  });

  const saveQuestion = useMutation({
    mutationFn: ({ form, id }: { form: QuestionForm; id?: string }) => {
      // SHORT_ANSWER has no options. The modal keeps the hidden default blank
      // options in state, and the API rejects option text that is empty, so
      // strip them before sending.
      const payload = form.type === 'SHORT_ANSWER' ? { ...form, options: [] } : form;
      return id ? api.put(`/api/admin/questions/${id}`, payload) : api.post('/api/admin/questions', payload);
    },
    onSuccess: () => { invalidate(); sessionStorage.removeItem(QUESTION_DRAFT_KEY); setQuestionForm(null); setError(''); },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('admin.exams.questionSaveError')),
  });

  const removeQuestion = useMutation({ mutationFn: (id: string) => api.delete(`/api/admin/questions/${id}`), onSuccess: invalidate });
  const removeExam = useMutation({
    mutationFn: (id: string) => api.delete(`/api/admin/exams/${id}`),
    onSuccess: () => { setSelectedId(null); invalidate(); },
  });

  function openExam(exam?: ExamRow) {
    setError('');
    setImportFile(null);
    setExamFile(null);
    const draft = exam ? null : readDraft<ExamForm>(EXAM_DRAFT_KEY);
    setDraftNotice(!!draft);
    setExamForm({
      id: exam?.id,
      form: exam ? {
        unitId: exam.unit ? units.find((u) => u.title === exam.unit!.title)?.id ?? '' : '',
        lessonId: exam.lesson ? lessons.find((l) => l.title === exam.lesson!.title)?.id ?? '' : '',
        title: exam.title, description: exam.description ?? '', passingScore: exam.passingScore,
        timeLimitMinutes: exam.timeLimitMinutes ?? 20, maxAttempts: exam.maxAttempts ?? 0,
        isPublished: exam.isPublished,
      } : draft ?? { ...blankExam },
    });
  }

  function closeExam() {
    sessionStorage.removeItem(EXAM_DRAFT_KEY);
    setExamForm(null);
  }

  function openQuestion(question?: Question) {
    if (!selectedId) return;
    setError('');
    const draft = question ? null : readDraft<QuestionForm>(QUESTION_DRAFT_KEY);
    const usableDraft = draft && draft.examId === selectedId ? draft : null;
    setDraftNotice(!!usableDraft);
    setQuestionForm({
      id: question?.id,
      form: question ? {
        examId: selectedId, type: question.type, prompt: question.prompt, explanation: question.explanation ?? '',
        expectedAnswer: question.expectedAnswer ?? '', points: question.points, sortOrder: question.sortOrder,
        options: question.options.length ? question.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect, sortOrder: o.sortOrder })) : blankQuestion(selectedId).options,
      } : usableDraft ?? blankQuestion(selectedId),
    });
  }

  function closeQuestion() {
    sessionStorage.removeItem(QUESTION_DRAFT_KEY);
    setQuestionForm(null);
  }

  if (exams.isLoading) return <Spinner />;

  const selected = detail.data?.exam;

  return (
    <div >
      <PageHeader
        title={t('admin.examsTitle')}
        subtitle={t('admin.examsSubtitle')}
        action={<Button onClick={() => openExam()}><Plus className="h-4 w-4" /> {t('admin.exams.new')}</Button>}
      />
      {error && <div className="mb-5"><Alert kind="error">{error}</Alert></div>}

      <div className="grid gap-6 xl:grid-cols-3">
        <section className="xl:col-span-1">
          <Card className="divide-y divide-slate-100">
            {(exams.data?.exams ?? []).length === 0 && <EmptyState icon={<ClipboardList />} title={t('admin.exams.emptyTitle')} description={t('admin.exams.emptyDesc')} />}
            {(exams.data?.exams ?? []).map((exam) => (
              <button key={exam.id} onClick={() => setSelectedId(exam.id)} className={`w-full p-4 text-right transition ${selectedId === exam.id ? 'bg-teal-light/60' : 'hover:bg-canvas'}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-extrabold text-navy">{exam.title}</p>
                  {exam.isPublished ? <Badge tone="teal">{t('admin.exams.published')}</Badge> : <Badge tone="slate">{t('admin.exams.draft')}</Badge>}
                </div>
                <p className="mt-1 text-xs text-muted">{exam.unit?.course.title ?? exam.lesson?.title ?? '—'}</p>
                <div className="mt-2 flex gap-2 text-[11px] text-muted"><span>{exam._count.questions} {t('admin.exams.questionsCount')}</span><span>·</span><span>{exam._count.attempts} {t('admin.exams.attemptsCount')}</span></div>
              </button>
            ))}
          </Card>
        </section>

        <section className="xl:col-span-2">
          {!selectedId ? (
            <Card className="p-10 text-center"><p className="text-sm text-muted">{t('admin.exams.selectPrompt')}</p></Card>
          ) : detail.isLoading ? <Spinner /> : !selected ? <div className="text-sm text-rose-600">{t('admin.exams.loadError')}</div> : (
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 p-5">
                <div>
                  <h2 className="text-lg font-extrabold text-navy">{selected.title}</h2>
                  <p className="mt-1 text-xs text-muted">{selected.description ?? t('admin.exams.noDescription')} · {t('admin.exams.passScore')} {selected.passingScore}%</p>
                  <p className="mt-2 text-[11px] text-muted">{t('admin.exams.directLink')} <span className="code-ltr rounded bg-slate-100 px-1.5 py-0.5">/app/exam/{selected.id}</span></p>
                  {!selected.unit && !selected.lesson && (
                    <p className="mt-2 rounded-lg bg-gold-light px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                      {t('admin.exams.notLinkedWarning')}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="teal" onClick={() => { setImportExamId(selected.id); setImportFile(null); setImportOpen(true); }}><FileUp className="h-3.5 w-3.5" /> {t('admin.exams.import')}</Button>
                  <Button size="sm" variant="outline" onClick={() => openExam(selected)}><Pencil className="h-3.5 w-3.5" /> {t('admin.exams.edit')}</Button>
                  <Button size="sm" variant="danger" onClick={() => { if (confirm(t('admin.exams.deleteExam'))) removeExam.mutate(selected.id); }}><Trash2 className="h-3.5 w-3.5" /></Button>
                </div>
              </div>
              <div className="divide-y divide-slate-100">
                {selected.questions.length === 0 && <p className="p-6 text-sm text-muted">{t('admin.exams.noQuestions')}</p>}
                {selected.questions.map((question, index) => (
                  <div key={question.id} className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2"><Badge tone="navy">{index + 1}</Badge><Badge tone="slate">{typeLabels[question.type] ?? question.type}</Badge><span className="text-xs text-muted">{question.points} {t('admin.exams.points')}</span></div>
                        <p className="mt-2 text-sm font-bold text-navy">{question.prompt}</p>
                        {question.options.map((option) => (
                          <p key={option.id} className={`mt-1 text-xs ${option.isCorrect ? 'font-extrabold text-teal-dark' : 'text-muted'}`}>{option.isCorrect ? '✓ ' : '• '}{option.text}</p>
                        ))}
                        {question.expectedAnswer && <p className="mt-1 text-xs font-bold text-teal-dark">{t('admin.exams.sampleAnswer')} {question.expectedAnswer}</p>}
                      </div>
                      <div className="flex gap-1">
                        <button onClick={() => openQuestion(question)} className="rounded-lg p-2 text-teal-dark hover:bg-teal-light"><Pencil className="h-4 w-4" /></button>
                        <button onClick={() => { if (confirm(t('admin.exams.deleteQuestion'))) removeQuestion.mutate(question.id); }} className="rounded-lg p-2 text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="border-t border-slate-100 p-5"><Button variant="teal" size="sm" onClick={() => openQuestion()}><Plus className="h-4 w-4" /> {t('admin.exams.addQuestion')}</Button></div>
            </Card>
          )}
        </section>
      </div>

      <Modal open={!!examForm} onClose={closeExam} title={examForm?.id ? t('admin.exams.editExam') : t('admin.exams.createExam')}>
        {examForm && (
          <form onSubmit={(event) => { event.preventDefault(); saveExam.mutate({ ...examForm, file: examFile }); }} className="space-y-4">
            {draftNotice && <p className="rounded-lg bg-gold-light px-3 py-2 text-xs font-bold text-amber-900">{t('admin.exams.draftRestored')}</p>}
            <Field label={t('admin.exams.examTitle')}><TextInput required value={examForm.form.title} onChange={(e) => setExamForm({ ...examForm, form: { ...examForm.form, title: e.target.value } })} /></Field>
            <Field label={t('admin.exams.examDescription')}><TextArea rows={2} value={examForm.form.description} onChange={(e) => setExamForm({ ...examForm, form: { ...examForm.form, description: e.target.value } })} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('admin.exams.unit')}><Select value={examForm.form.unitId} onChange={(e) => setExamForm({ ...examForm, form: { ...examForm.form, unitId: e.target.value, lessonId: '' } })}><option value="">{t('admin.exams.none')}</option>{units.map((u) => <option key={u.id} value={u.id}>{u.courseTitle} — {u.title}</option>)}</Select></Field>
              <Field label={t('admin.exams.orLesson')}><Select value={examForm.form.lessonId} onChange={(e) => setExamForm({ ...examForm, form: { ...examForm.form, lessonId: e.target.value, unitId: '' } })}><option value="">{t('admin.exams.none')}</option>{lessons.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</Select></Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label={t('admin.exams.passScoreLabel')}><TextInput type="number" min={0} max={100} value={examForm.form.passingScore} onChange={(e) => setExamForm({ ...examForm, form: { ...examForm.form, passingScore: Number(e.target.value) } })} /></Field>
              <Field label={t('admin.exams.timeLimit')}><TextInput type="number" min={1} value={examForm.form.timeLimitMinutes} onChange={(e) => setExamForm({ ...examForm, form: { ...examForm.form, timeLimitMinutes: Number(e.target.value) } })} /></Field>
              <Field label={t('admin.exams.attemptsLimit')} hint={t('admin.exams.attemptsHint')}><TextInput type="number" min={0} value={examForm.form.maxAttempts} onChange={(e) => setExamForm({ ...examForm, form: { ...examForm.form, maxAttempts: Number(e.target.value) } })} /></Field>
              <label className="flex items-end gap-2 pb-2 text-sm font-bold"><input type="checkbox" className="h-4 w-4 accent-teal" checked={examForm.form.isPublished} onChange={(e) => setExamForm({ ...examForm, form: { ...examForm.form, isPublished: e.target.checked } })} /> {t('admin.exams.publishedLabel')}</label>
            </div>
            {!examForm.id && (
              <Field label={t('admin.exams.fileOptional')} hint={t('admin.exams.fileHint')}>
                <input
                  type="file"
                  accept=".pdf,.docx,image/*"
                  onChange={(event) => setExamFile(event.target.files?.[0] ?? null)}
                  className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink file:ml-3 file:rounded-lg file:border-0 file:bg-teal-light file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-teal-dark"
                />
                {examFile && (
                  <p className="mt-2 text-xs text-muted">
                    {t('admin.exams.selectedFile')} <span className="font-bold text-slate-700">{examFile.name}</span>
                  </p>
                )}
              </Field>
            )}
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={closeExam}>{t('common.cancel')}</Button><Button loading={saveExam.isPending}>{t('common.save')}</Button></div>
          </form>
        )}
      </Modal>

      {importExamId && (
        <ExamImportModal
          open={importOpen}
          examId={importExamId}
          initialFile={importFile}
          onClose={() => {
            setImportOpen(false);
            setImportFile(null);
          }}
          onImported={invalidate}
        />
      )}

      <Modal open={!!questionForm} onClose={closeQuestion} title={`${questionForm?.id ? t('admin.exams.editQuestion') : t('admin.exams.addQuestionTitle')} ${t('admin.exams.questionWord')}`} wide>
        {questionForm && (
          <form onSubmit={(event) => { event.preventDefault(); saveQuestion.mutate(questionForm); }} className="space-y-4">
            {draftNotice && <p className="rounded-lg bg-gold-light px-3 py-2 text-xs font-bold text-amber-900">{t('admin.exams.draftRestored')}</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('admin.exams.questionType')}>
                <Select
                  value={questionForm.form.type}
                  onChange={(e) => {
                    const type = e.target.value;
                    // Keep the option editor in sync with the type so hidden
                    // blank options are never submitted, and true/false always
                    // carries its fixed pair.
                    const options = type === 'SHORT_ANSWER'
                      ? []
                      : type === 'TRUE_FALSE'
                        ? [{ text: 'صح', isCorrect: true, sortOrder: 1 }, { text: 'خطأ', isCorrect: false, sortOrder: 2 }]
                        : questionForm.form.options.length
                          ? questionForm.form.options
                          : blankQuestion(questionForm.form.examId).options;
                    setQuestionForm({ ...questionForm, form: { ...questionForm.form, type, options } });
                  }}
                >
                  {Object.entries(typeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </Select>
              </Field>
              <Field label={t('admin.exams.questionPoints')}><TextInput type="number" min={1} max={20} value={questionForm.form.points} onChange={(e) => setQuestionForm({ ...questionForm, form: { ...questionForm.form, points: Number(e.target.value) } })} /></Field>
            </div>
            <Field label={t('admin.exams.questionPrompt')}><TextArea rows={2} required value={questionForm.form.prompt} onChange={(e) => setQuestionForm({ ...questionForm, form: { ...questionForm.form, prompt: e.target.value } })} /></Field>
            <Field label={t('admin.exams.questionOrder')}><TextInput type="number" value={questionForm.form.sortOrder} onChange={(e) => setQuestionForm({ ...questionForm, form: { ...questionForm.form, sortOrder: Number(e.target.value) } })} /></Field>

            {questionForm.form.type === 'SHORT_ANSWER' ? (
              <Field label={t('admin.exams.expectedAnswer')} hint={t('admin.exams.expectedAnswerHint')}><TextInput value={questionForm.form.expectedAnswer} onChange={(e) => setQuestionForm({ ...questionForm, form: { ...questionForm.form, expectedAnswer: e.target.value } })} /></Field>
            ) : questionForm.form.type === 'TRUE_FALSE' ? (
              <div>
                <label className="mb-2 block">{t('admin.exams.options')}</label>
                <div className="space-y-2">
                  {questionForm.form.options.map((option, index) => (
                    <label key={index} className="flex items-center gap-2 text-sm font-bold text-slate-700">
                      <input
                        type="radio"
                        name="true-false-correct"
                        className="h-4 w-4 accent-teal"
                        checked={option.isCorrect}
                        onChange={() => setQuestionForm({ ...questionForm, form: { ...questionForm.form, options: questionForm.form.options.map((o, i) => ({ ...o, isCorrect: i === index })) } })}
                      />
                      {option.text || (index === 0 ? 'صح' : 'خطأ')}
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-muted">{t('admin.exams.trueFalseHint')}</p>
              </div>
            ) : (
              <div>
                <div className="mb-2 flex items-center justify-between"><label className="mb-0">{t('admin.exams.options')}</label><Button type="button" size="sm" variant="ghost" onClick={() => setQuestionForm({ ...questionForm, form: { ...questionForm.form, options: [...questionForm.form.options, { text: '', isCorrect: false, sortOrder: questionForm.form.options.length + 1 }] } })}><Plus className="h-3.5 w-3.5" /> {t('admin.exams.option')}</Button></div>
                <div className="space-y-2">
                  {questionForm.form.options.map((option, index) => (
                    <div key={index} className="flex items-center gap-2">
                      <input type="checkbox" className="h-4 w-4 accent-teal" checked={option.isCorrect} onChange={(e) => setQuestionForm({ ...questionForm, form: { ...questionForm.form, options: questionForm.form.options.map((o, i) => i === index ? { ...o, isCorrect: e.target.checked } : o) } })} title={t('admin.exams.correctAnswer')} />
                      <TextInput value={option.text} placeholder={t('admin.exams.optionN').replace('{n}', String(index + 1))} onChange={(e) => setQuestionForm({ ...questionForm, form: { ...questionForm.form, options: questionForm.form.options.map((o, i) => i === index ? { ...o, text: e.target.value } : o) } })} />
                      <button type="button" onClick={() => setQuestionForm({ ...questionForm, form: { ...questionForm.form, options: questionForm.form.options.filter((_, i) => i !== index) } })} className="rounded-lg p-2 text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  ))}
                </div>
                <p className="mt-1 text-xs text-muted">{t('admin.exams.optionsHint')}</p>
              </div>
            )}
            <Field label={t('admin.exams.explanation')}><TextArea rows={2} value={questionForm.form.explanation} onChange={(e) => setQuestionForm({ ...questionForm, form: { ...questionForm.form, explanation: e.target.value } })} /></Field>
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={closeQuestion}>{t('common.cancel')}</Button><Button loading={saveQuestion.isPending}>{t('admin.exams.saveQuestion')}</Button></div>
          </form>
        )}
      </Modal>
    </div>
  );
}
