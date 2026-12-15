import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle2, Clock, Lock, Send, ShieldCheck } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { ApiError, api, queryKeys } from '../../lib/api';
import { Alert, Badge, Button, Card, Spinner, TextInput } from '../../components/ui';
import { DURATION, EASE_OUT } from '../../lib/motion';
import { useI18n } from '../../i18n';

interface Option { id: string; text: string; sortOrder: number }
type QuestionType = 'MCQ' | 'TRUE_FALSE' | 'MULTIPLE_SELECT' | 'SHORT_ANSWER';
interface Question { id: string; type: QuestionType; prompt: string; points: number; sortOrder: number; options: Option[] }
interface AttemptSummary { id: string; submittedAt: string; score?: number; maxScore?: number; passed?: boolean }
interface ExamData {
  exam: { id: string; title: string; description: string | null; passingScore: number; timeLimitMinutes: number | null; maxAttempts: number | null; courseTitle: string; questionCount: number };
  questions: Question[];
  attempts: AttemptSummary[];
}
interface LockedBody { error?: { code?: string; message?: string }; exam?: { id: string; title: string; description?: string | null }; context?: { courseTitle?: string | null }; unlockProducts?: Array<{ id: string; name: string; priceCents: number; type: string; durationDays: number | null }> }
interface SessionState { id: string; status?: string; startedAt: string; expiresAt: string | null; idempotencyKey: string | null }
interface StartResponse { session: SessionState; exam?: { maxAttempts: number | null; timeLimitMinutes: number | null }; serverNow?: string; attempt?: { id: string; submittedAt: string } }
interface CheckResponse { correct: boolean | null; locked: boolean; strikes: number; answered: number }
interface FeedbackItem { questionId: string; prompt?: string }
interface AttemptResult { id: string; score?: number; maxScore?: number; percent?: number; passed?: boolean; submittedAt: string }
interface SubmitResponse { attempt: AttemptResult; feedback?: FeedbackItem[]; passingScore?: number; repeated?: boolean; message?: string }
type AnswerMap = Record<string, string | string[]>;

const typeLabelKey: Record<QuestionType, string> = {
  MCQ: 'student.examType.MCQ',
  TRUE_FALSE: 'student.examType.TRUE_FALSE',
  MULTIPLE_SELECT: 'student.examType.MULTIPLE_SELECT',
  SHORT_ANSWER: 'student.examType.SHORT_ANSWER',
};

function hasAnswer(question: Question, value: string | string[] | undefined) {
  if (question.type === 'MULTIPLE_SELECT') return Array.isArray(value) && value.length > 0;
  if (question.type === 'SHORT_ANSWER') return typeof value === 'string' && value.trim().length > 0;
  return typeof value === 'string' && value.length > 0;
}

function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `00000000-0000-4000-8000-${String(Date.now()).slice(-12)}`;
}

function formatAttemptDate(value: string) {
  try { return new Date(value).toLocaleString(); } catch { return value; }
}

export default function ExamPage() {
  const { t } = useI18n();
  const { id } = useParams();
  const queryClient = useQueryClient();
  const [session, setSession] = useState<SessionState | null>(null);
  const [serverNow, setServerNow] = useState(0);
  const [answers, setAnswers] = useState<AnswerMap>({});
  const [checked, setChecked] = useState<Record<string, CheckResponse>>({});
  const [current, setCurrent] = useState(0);
  const [strikes, setStrikes] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [result, setResult] = useState<SubmitResponse | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const { data, isLoading, isError, error: queryError } = useQuery({
    queryKey: queryKeys.exam(id!),
    queryFn: () => api.get<ExamData>(`/api/exams/${id}`),
    enabled: !!id,
    retry: false,
  });

  const questions = data?.questions ?? [];
  const question = questions[current];
  const checkedEntry = question ? checked[question.id] : undefined;

  const start = useMutation({
    mutationFn: () => api.post<StartResponse>(`/api/exams/${id}/attempts/start`, undefined, { 'Idempotency-Key': newIdempotencyKey() }),
    onSuccess: (res) => {
      setError('');
      if (res.attempt) {
        setNotice(t('student.submitted'));
        queryClient.invalidateQueries({ queryKey: queryKeys.exam(id!) });
        return;
      }
      setSession(res.session);
      setServerNow(res.serverNow ? new Date(res.serverNow).getTime() : Date.now());
      setAnswers({});
      setChecked({});
      setStrikes(0);
      setCurrent(0);
      setResult(null);
      const resumed = res.session.status === 'active' && Date.now() - new Date(res.session.startedAt).getTime() > 5000;
      setNotice(resumed ? t('student.resumeNotice') : '');
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('student.startError')),
  });

  const check = useMutation({
    mutationFn: (target: Question) => api.post<CheckResponse>(`/api/exams/${id}/attempts/check`, {
      sessionId: session!.id,
      questionId: target.id,
      answer: answers[target.id],
    }),
    onSuccess: (res, target) => {
      setChecked((cur) => ({ ...cur, [target.id]: res }));
      setStrikes(res.strikes);
      setError('');
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('student.submitError')),
  });

  const submit = useMutation({
    mutationFn: () => api.post<SubmitResponse>(`/api/exams/${id}/attempts`, { sessionId: session!.id, answers }, { 'Idempotency-Key': session!.idempotencyKey ?? '' }),
    onSuccess: (res) => {
      setResult(res);
      setSession(null);
      setSecondsLeft(null);
      queryClient.invalidateQueries({ queryKey: queryKeys.exam(id!) });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('student.submitError')),
  });

  const abandon = useMutation({
    mutationFn: () => api.post(`/api/exams/${id}/attempts/session/abandon`, { sessionId: session!.id }),
    onSuccess: () => {
      setSession(null);
      setSecondsLeft(null);
      setAnswers({});
      setChecked({});
      setStrikes(0);
      setNotice('');
      queryClient.invalidateQueries({ queryKey: queryKeys.exam(id!) });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('student.abandonError')),
  });

  // Server deadline, never the browser clock alone.
  useEffect(() => {
    if (!session?.expiresAt) { setSecondsLeft(null); return; }
    const deadline = new Date(session.expiresAt).getTime();
    const offset = serverNow - Date.now();
    const update = () => setSecondsLeft(Math.max(0, Math.ceil((deadline - (Date.now() + offset)) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [session?.expiresAt, serverNow]);

  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (secondsLeft === 0 && session && !submit.isPending && !autoSubmitted.current) {
      autoSubmitted.current = true;
      setNotice(t('student.examExpiredAuto'));
      submit.mutate();
    }
    if (secondsLeft !== 0) autoSubmitted.current = false;
  }, [secondsLeft, session, submit.isPending]);

  function setAnswer(questionId: string, value: string | string[]) {
    setAnswers((cur) => ({ ...cur, [questionId]: value }));
  }

  function requestAbandon() {
    if (window.confirm(`${t('student.confirmAbandon')}\n${t('student.attemptConsumed')}`)) abandon.mutate();
  }

  function requestSubmit() {
    const unanswered = questions.filter((item) => !hasAnswer(item, answers[item.id])).length;
    const message = unanswered > 0
      ? t('student.submitConfirmUnanswered').replace('{n}', String(unanswered))
      : t('student.submitConfirm');
    if (window.confirm(message)) submit.mutate();
  }

  if (isLoading) return <Spinner />;

  if (isError) {
    const apiErr = queryError instanceof ApiError ? queryError : null;
    if (apiErr?.status === 403) {
      const locked = (apiErr.body ?? {}) as LockedBody;
      const products = locked.unlockProducts ?? [];
      return (
        <div className="mx-auto max-w-2xl">
          <Link to="/app/catalog" className="mb-5 inline-flex items-center gap-1.5 text-xs font-bold text-muted"><ArrowRight className="h-3.5 w-3.5" /> {t('nav.catalog')}</Link>
          <Card className="p-8 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gold-light text-gold"><Lock className="h-7 w-7" /></div>
            <h1 className="mt-5 text-xl font-extrabold text-navy">{locked.exam?.title ?? data?.exam.title}</h1>
            <p className="mt-2 text-sm text-muted">{locked.error?.message ?? t('student.examLockedMsg')}</p>
            {locked.context?.courseTitle && <p className="mt-3 text-xs font-bold text-teal-dark">{t('student.course')}: {locked.context.courseTitle}</p>}
            <div className="mt-6 space-y-2 text-right">
              <h2 className="text-sm font-extrabold text-navy">{t('student.availablePlans')}</h2>
              {products.length === 0 ? <p className="text-sm text-muted">{t('student.noPlans')}</p> : products.map((product) => (
                <div key={product.id} className="flex items-center justify-between gap-3 rounded-xl bg-canvas px-4 py-3 text-sm">
                  <div><p className="font-bold text-navy">{product.name}</p><p className="text-xs text-muted">{product.durationDays ? t('student.durationDays').replace('{n}', String(product.durationDays)) : t('student.lifetime')}</p></div>
                  <div className="flex items-center gap-3"><span className="font-extrabold text-teal-dark">{(product.priceCents / 100).toLocaleString('en-US')} EGP</span><Link to={`/app/purchases?product=${encodeURIComponent(product.id)}`}><Button size="sm" variant="teal">{t('student.subscribeNow')}</Button></Link></div>
                </div>
              ))}
            </div>
            <Link to="/app/purchases" className="mt-6 inline-block"><Button variant="outline">{t('student.goToPurchases')}</Button></Link>
          </Card>
        </div>
      );
    }
    return <div className="text-sm text-rose-600">{apiErr?.message ?? t('student.examLoadError')}</div>;
  }
  if (!data) return <div className="text-sm text-rose-600">{t('student.examLoadError')}</div>;

  if (result) {
    const attempt = result.attempt;
    const disclosed = attempt.percent !== undefined;
    return (
      <div className="mx-auto max-w-4xl">
        <Link to="/app/results" className="mb-5 inline-flex items-center gap-1.5 text-xs font-bold text-muted"><ArrowRight className="h-3.5 w-3.5" /> {t('student.backToResults')}</Link>
        <Card className="overflow-hidden">
          <div className={`p-8 text-center text-white ${attempt.passed ? 'bg-teal' : 'bg-navy'}`}>
            <p className="text-sm font-bold text-white/80">{disclosed ? t('student.resultScore') : t('student.submitted')}</p>
            {disclosed && <p className="mt-2 text-5xl font-extrabold">{attempt.percent}%</p>}
            <p className="mt-2 text-sm">
              {result.repeated
                ? (result.message ?? t('student.submitted'))
                : attempt.passed
                  ? t('student.passedMsg')
                  : t('student.failedMsg').replace('{score}', String(result.passingScore ?? data.exam.passingScore) + '%')}
            </p>
          </div>
          <div className="space-y-4 p-6">
            <h2 className="font-extrabold text-navy">{t('student.reviewAnswers')}</h2>
            {(result.feedback ?? []).length === 0 && <p className="text-sm text-muted">{t('student.noReview')}</p>}
            {(result.feedback ?? []).map((item, index) => (
              <div key={item.questionId} className="flex items-start gap-3 rounded-xl border border-slate-100 p-4">
                <Badge tone="slate">{index + 1}</Badge>
                <p className="text-sm font-bold text-navy">{item.prompt ?? ''}</p>
              </div>
            ))}
            <div className="flex gap-2 pt-2">
              <Button onClick={() => { setResult(null); setAnswers({}); setChecked({}); setCurrent(0); }}>{t('student.retake')}</Button>
              <Link to="/app/catalog"><Button variant="outline">{t('student.backToCourses')}</Button></Link>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="mx-auto max-w-3xl">
        <Link to="/app/catalog" className="mb-5 inline-flex items-center gap-1.5 text-xs font-bold text-muted"><ArrowRight className="h-3.5 w-3.5" /> {t('nav.catalog')}</Link>
        <Card className="p-8">
          <h1 className="text-2xl font-extrabold text-navy">{data.exam.title}</h1>
          {data.exam.description && <p className="mt-2 text-sm text-muted">{data.exam.description}</p>}
          <div className="mt-5 flex flex-wrap gap-2">
            <Badge tone="gold">{data.exam.questionCount} {t('student.questions')}</Badge>
            <Badge tone="navy">{t('student.passing')}: {data.exam.passingScore}%</Badge>
            {data.exam.timeLimitMinutes && <Badge tone="slate">{data.exam.timeLimitMinutes} {t('student.minutesShort')}</Badge>}
            {data.exam.maxAttempts !== null && <Badge tone="slate">{t('student.maxAttempts')}: {data.exam.maxAttempts}</Badge>}
          </div>
          {data.attempts.length > 0 && (
            <div className="mt-6 rounded-xl bg-canvas p-4 text-sm">
              <p className="font-bold text-navy">{t('student.attemptsUsed')}</p>
              <div className="mt-2 space-y-1">
                {data.attempts.map((attempt) => (
                  <div key={attempt.id} className="flex items-center justify-between text-xs text-muted">
                    <span>{formatAttemptDate(attempt.submittedAt)}</span>
                    <span>{attempt.score === undefined ? t('student.notAvailable') : `${attempt.score}/${attempt.maxScore}`}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {(error || start.isError) && <div className="mt-5"><Alert kind="error">{error || t('student.startError')}</Alert></div>}
          {notice && <div className="mt-5"><Alert kind="warning"><p className="font-bold">{notice}</p></Alert></div>}
          <div className="mt-6 flex gap-2">
            <Button loading={start.isPending} onClick={() => start.mutate()}>{t('student.startExam')}</Button>
          </div>
        </Card>
      </div>
    );
  }

  if (!question) return <div className="text-sm text-rose-600">{t('student.examLoadError')}</div>;

  const total = questions.length;
  const answeredCount = questions.filter((item) => hasAnswer(item, answers[item.id])).length;
  const isLast = current >= total - 1;
  const locked = !!checkedEntry;
  const canCheck = hasAnswer(question, answers[question.id]) && !locked;
  const timeLabel = secondsLeft === null ? '—' : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`;

  return (
    <div className="mx-auto max-w-3xl">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/80 px-5 py-4">
          <div><p className="text-sm font-extrabold text-navy">{data.exam.title}</p><p className="text-xs text-muted">{t('student.question')} {current + 1} / {total}</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-bold text-teal-dark"><Clock className="h-3.5 w-3.5" /> {t('student.timeLeft')} {timeLabel}</span>
            <Badge tone={strikes > 0 ? 'rose' : 'slate'}>{t('student.strikes')}: {strikes}</Badge>
            <Button size="sm" variant="ghost" loading={abandon.isPending} onClick={requestAbandon}>{t('student.abandon')}</Button>
          </div>
        </div>

        <div className="px-6 py-6">
          {notice && <div className="mb-5"><Alert kind="warning"><p className="text-sm font-bold">{notice}</p></Alert></div>}
          <div className="mb-6 flex items-center justify-between text-xs font-bold text-muted"><span>{t('student.question')} {current + 1} {t('student.questionOf')} {total}</span><span>{answeredCount} {t('student.answeredCount')}</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-teal transition-all" style={{ width: `${((current + 1) / total) * 100}%` }} /></div>

          <div className="mt-6">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={question.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: DURATION.fast, ease: EASE_OUT }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div><p className="text-lg font-extrabold leading-relaxed text-navy">{question.prompt}</p><p className="mt-1 text-xs text-muted">{t(typeLabelKey[question.type] as never)} • {question.points} {t('student.points')}</p></div>
                  <Badge tone="slate">{question.points} {t('student.points')}</Badge>
                </div>

                <div className="mt-6 space-y-3">
                  {question.options.map((option) => {
                    const selected = question.type === 'MULTIPLE_SELECT'
                      ? Array.isArray(answers[question.id]) && (answers[question.id] as string[]).includes(option.id)
                      : answers[question.id] === option.id;
                    return (
                      <label key={option.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm font-bold transition ${selected ? 'border-teal bg-teal-light/60 text-navy' : 'border-slate-100 bg-white hover:border-teal/30'} ${locked ? 'cursor-not-allowed opacity-80' : ''}`}>
                        <input
                          type={question.type === 'MULTIPLE_SELECT' ? 'checkbox' : 'radio'}
                          name={question.id}
                          checked={selected}
                          disabled={locked}
                          onChange={() => {
                            if (locked) return;
                            if (question.type === 'MULTIPLE_SELECT') {
                              const arr = Array.isArray(answers[question.id]) ? [...(answers[question.id] as string[])] : [];
                              const index = arr.indexOf(option.id);
                              if (index >= 0) arr.splice(index, 1); else arr.push(option.id);
                              setAnswer(question.id, arr);
                            } else {
                              setAnswer(question.id, option.id);
                            }
                          }}
                        />
                        <span>{option.text}</span>
                      </label>
                    );
                  })}
                  {question.type === 'SHORT_ANSWER' && (
                    <TextInput
                      value={typeof answers[question.id] === 'string' ? answers[question.id] as string : ''}
                      disabled={locked}
                      onChange={(event) => setAnswer(question.id, event.target.value)}
                      placeholder={t('student.yourAnswer')}
                    />
                  )}
                </div>

                {checkedEntry && (
                  <div className={`mt-6 rounded-xl border px-4 py-3 text-sm ${checkedEntry.correct === true ? 'border-teal/30 bg-teal-light/50 text-teal-dark' : checkedEntry.correct === false ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                    {checkedEntry.correct === true && <p className="flex items-center gap-2 font-extrabold"><CheckCircle2 className="h-4 w-4" /> {t('student.correct')}</p>}
                    {checkedEntry.correct === false && <p className="font-extrabold">{t('student.wrong').replace('{n}', String(checkedEntry.strikes))}</p>}
                    {checkedEntry.correct === null && <p className="flex items-center gap-2 font-extrabold"><ShieldCheck className="h-4 w-4" /> {t('student.answerLocked')}</p>}
                    {checkedEntry.correct === false && <p className="mt-1 text-xs font-bold text-rose-600/80">{t('student.wrongHint')}</p>}
                  </div>
                )}
              </motion.div>
            </AnimatePresence>

            {(error || check.isError || submit.isError) && <div className="mt-4"><Alert kind="error">{error || t('student.submitError')}</Alert></div>}

            <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-bold text-muted">{hasAnswer(question, answers[question.id]) ? t('student.answerToCheck') : t('student.chooseToCheck')}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={current === 0} onClick={() => { setCurrent((value) => Math.max(0, value - 1)); setError(''); }}>{t('student.prevQuestion')}</Button>
                <Button variant="outline" disabled={!canCheck || check.isPending} loading={check.isPending} onClick={() => check.mutate(question)}>{t('student.checkAnswer')}</Button>
                {!isLast && <Button onClick={() => { setCurrent((value) => Math.min(total - 1, value + 1)); setError(''); }}>{t('student.nextQuestion')} <ArrowLeft className="h-4 w-4" /></Button>}
                <Button variant="gold" loading={submit.isPending} onClick={requestSubmit}><Send className="h-4 w-4" /> {t('student.submitExam')}</Button>
              </div>
            </div>
          </div>
        </div>
      </Card>
      <p className="mt-4 text-center text-xs text-muted">{t('student.strikeWarning')}</p>
    </div>
  );
}
