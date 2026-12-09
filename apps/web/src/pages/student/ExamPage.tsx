import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle2, Lock, Send, XCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { ApiError, api, queryKeys } from '../../lib/api';
import { Alert, Badge, Button, Card, Spinner, TextInput } from '../../components/ui';
import { DURATION, EASE_OUT } from '../../lib/motion';
import { useI18n } from '../../i18n';

interface Question { id: string; type: 'MCQ' | 'TRUE_FALSE' | 'MULTIPLE_SELECT' | 'SHORT_ANSWER'; prompt: string; points: number; options?: string[]; config?: { options?: string[] } }
interface ExamData { exam: { id: string; title: string; description: string | null; published: boolean; timeLimitMinutes: number | null; maxAttempts: number | null; passingScore: number; questionCount: number; questions?: Question[] }; canAccess: boolean; context?: { lessonId?: string | null; courseId?: string | null; courseTitle?: string | null }; unlockProducts?: Array<{ id: string; name: string; priceCents: number; type: string; durationDays: number | null }>; attempts: Array<{ id: string; score?: number; maxScore?: number; passed?: boolean; submittedAt: string; attemptNumber?: number; status?: string; remainingSeconds?: number | null }>; attemptLimit?: { maxAttempts: number | null; usedAttempts: number; remainingAttempts: number | null; canStart: boolean } }
interface AttemptResult { id: string; status?: string; score?: number; maxScore?: number; percent?: number; passed?: boolean; passingScore?: number; pendingManual?: number; message?: string; feedback?: Array<{ questionId: string; type?: string; prompt?: string; points?: number; options?: string[]; chosen?: unknown; correct?: boolean; earned?: number; correctAnswer?: unknown; explanation?: string | null }>; submittedAt?: string }
interface ExamSessionState { sessionToken: string; attemptId: string; status: string; startedAt: string; deadlineAt?: string | null; remainingSeconds?: number | null; answers: Record<string, unknown>; questionOrder?: string[]; strikes: number; maxStrikes: number; attemptNumber?: number }
type AnswerMap = Record<string, unknown>;

const choiceKey = (choice: string, index: number) => /^[A-Da-d]$/.test(choice.trim()) ? choice.trim().toUpperCase() : String.fromCharCode(65 + index);
const typeLabelKey: Record<Question['type'], string> = { MCQ: 'student.examType.MCQ', TRUE_FALSE: 'student.examType.TRUE_FALSE', MULTIPLE_SELECT: 'student.examType.MULTIPLE_SELECT', SHORT_ANSWER: 'student.examType.SHORT_ANSWER' };

export default function ExamPage() {
  const { t } = useI18n();
  const { id } = useParams();
  const queryClient = useQueryClient();
  const [attempt, setAttempt] = useState<ExamSessionState | null>(null);
  const [answers, setAnswers] = useState<AnswerMap>({});
  const [current, setCurrent] = useState(0);
  const [checkedQuestions, setCheckedQuestions] = useState<Record<string, boolean>>({});
  const [strikes, setStrikes] = useState(0);
  const [sessionNotice, setSessionNotice] = useState('');
  const [serverRemainingSeconds, setServerRemainingSeconds] = useState<number | null>(null);
  const [syncTick, setSyncTick] = useState(0);
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [error, setError] = useState('');

  const { data, isLoading, isError } = useQuery({ queryKey: queryKeys.exam(id!), queryFn: () => api.get<ExamData>(`/api/exams/${id}`), enabled: !!id });
  const totalQuestions = data?.exam.questions?.length ?? 0;
  const question = data?.exam.questions?.[current];

  useEffect(() => { if (totalQuestions === 0) { if (current !== 0) setCurrent(0); return; } if (current > totalQuestions - 1) setCurrent(totalQuestions - 1); }, [current, totalQuestions]);

  const start = useMutation({
    mutationFn: () => api.post<{ attempt: ExamSessionState }>(`/api/exams/${id}/start`),
    onSuccess: (res) => {
      setAttempt(res.attempt); setAnswers((res.attempt.answers ?? {}) as AnswerMap); setCheckedQuestions({}); setStrikes(res.attempt.strikes ?? 0); setServerRemainingSeconds(res.attempt.remainingSeconds ?? null); setSyncTick(0); setCurrent(0); setResult(null); setError(''); setSessionNotice('');
      if (res.attempt.attemptNumber && res.attempt.attemptNumber > 1) setSessionNotice(t('student.resumeNotice'));
    },
    onError: (err) => { const apiErr = err instanceof ApiError ? err : null; const body = apiErr?.body as { attemptId?: string } | null; if (apiErr?.status === 409 && body?.attemptId) { setSessionNotice(t('student.resumeNotice')); queryClient.invalidateQueries({ queryKey: queryKeys.exam(id!) }); } setError(apiErr?.message ?? t('student.startError')); },
  });

  useEffect(() => { if (!attempt || !data) return; const saved = attempt.strikes ?? 0; if (strikes > saved) save.mutate({ strikes }); }, [attempt?.attemptId, data?.exam.id, strikes]);

  const save = useMutation({ mutationFn: (payload: { answers?: AnswerMap; strikes?: number }) => api.patch(`/api/attempts/${attempt!.attemptId}/save`, { sessionToken: attempt!.sessionToken, ...payload }), onSuccess: (res) => { const next = (res as { attempt?: Partial<ExamSessionState> }).attempt; if (!next) return; setAttempt((cur) => (cur ? { ...cur, ...next } : cur)); if (typeof next.remainingSeconds === 'number') { setServerRemainingSeconds(next.remainingSeconds); setSyncTick(0); } }, onError: (err) => { const apiErr = err instanceof ApiError ? err : null; const body = apiErr?.body as { reason?: string } | null; if (apiErr?.status === 401) setSessionNotice(t('student.sessionExpired')); else if (apiErr?.status === 409 && body?.reason === 'EXPIRED') setSessionNotice(t('student.sessionExpired')); else if (apiErr?.status === 409) setSessionNotice(t('student.resumeNotice')); } });

  const check = useMutation({
    mutationFn: (payload: { questionId: string; answer: unknown; strikes: number }) => api.post<{ correct: boolean; strikes: number; maxStrikes: number }>(`/api/attempts/${attempt!.attemptId}/check`, { sessionToken: attempt!.sessionToken, ...payload }),
    onSuccess: (res, vars) => { setCheckedQuestions((cur) => ({ ...cur, [vars.questionId]: true })); setStrikes(res.strikes); setAttempt((cur) => (cur ? { ...cur, strikes: res.strikes, maxStrikes: res.maxStrikes } : cur)); },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('student.submitError')),
  });

  const submit = useMutation({
    mutationFn: () => api.post<{ attempt: AttemptResult }>(`/api/attempts/${attempt!.attemptId}/submit`, { sessionToken: attempt!.sessionToken, answers, strikes }),
    onSuccess: (res) => { setResult(res.attempt); setAttempt(null); queryClient.invalidateQueries({ queryKey: queryKeys.exam(id!) }); queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }); },
    onError: (err) => { const apiErr = err instanceof ApiError ? err : null; const body = apiErr?.body as { reason?: string } | null; if (apiErr?.status === 409 && body?.reason === 'EXPIRED') { setAttempt(null); setSessionNotice(t('student.sessionExpired')); } setError(apiErr?.message ?? t('student.submitError')); },
  });

  const abandon = useMutation({
    mutationFn: () => api.post(`/api/attempts/${attempt!.attemptId}/abandon`, { sessionToken: attempt!.sessionToken }),
    onSuccess: () => { setAttempt(null); setResult(null); setAnswers({}); setCheckedQuestions({}); setStrikes(0); setServerRemainingSeconds(null); setSyncTick(0); setSessionNotice(''); queryClient.invalidateQueries({ queryKey: queryKeys.exam(id!) }); },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('student.abandonError')),
  });

  const setAnswer = useCallback((questionId: string, value: unknown) => { setAnswers((current) => { const next = { ...current, [questionId]: value }; if (attempt) save.mutate({ answers: next }); return next; }); }, [attempt?.attemptId]);

  useEffect(() => { if (!attempt || serverRemainingSeconds === null || serverRemainingSeconds <= 0) return; const timer = window.setInterval(() => setSyncTick((v) => v + 1), 1000); return () => window.clearInterval(timer); }, [attempt?.attemptId, serverRemainingSeconds]);
  const secondsLeft = serverRemainingSeconds === null ? null : Math.max(0, serverRemainingSeconds - syncTick);
  const autoSubmitted = useRef(false);
  useEffect(() => { if (secondsLeft === 0 && attempt && !submit.isPending && !autoSubmitted.current) { autoSubmitted.current = true; submit.mutate(); } if (secondsLeft !== 0) autoSubmitted.current = false; }, [secondsLeft, attempt, submit.isPending]);

  if (isLoading) return <Spinner />;
  if (isError) return <div className="text-sm text-rose-600">{t('student.examLoadError')}</div>;
  if (!data) return <div className="text-sm text-rose-600">{t('student.examLoadError')}</div>;

  if (!data.canAccess) {
    const products = data.unlockProducts ?? [];
    return (
      <div className="mx-auto max-w-2xl">
        <Link to="/app/catalog" className="mb-5 inline-flex items-center gap-1.5 text-xs font-bold text-muted"><ArrowRight className="h-3.5 w-3.5" /> {t('nav.catalog')}</Link>
        <Card className="p-8 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gold-light text-gold"><Lock className="h-7 w-7" /></div>
          <h1 className="mt-5 text-xl font-extrabold text-navy">{data.exam.title}</h1>
          <p className="mt-2 text-sm text-muted">{data.exam.description || t('student.lessonLocked')}</p>
          {data.context?.courseTitle && <p className="mt-3 text-xs font-bold text-teal-dark">{t('student.course')}: {data.context.courseTitle}</p>}
          <div className="mt-6 space-y-2 text-right">
            <h2 className="text-sm font-extrabold text-navy">{t('student.availablePlans')}</h2>
            {products.length === 0 ? <p className="text-sm text-muted">{t('student.noPlans')}</p> : products.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3 rounded-xl bg-canvas px-4 py-3 text-sm">
                <div><p className="font-bold text-navy">{p.name}</p><p className="text-xs text-muted">{p.durationDays ? t('student.durationDays').replace('{n}', String(p.durationDays)) : t('student.lifetime')}</p></div>
                <div className="flex items-center gap-3"><span className="font-extrabold text-teal-dark">{(p.priceCents / 100).toLocaleString('en-US')} EGP</span><Link to={`/app/purchases?product=${encodeURIComponent(p.id)}`}><Button size="sm" variant="teal">{t('student.subscribeNow')}</Button></Link></div>
              </div>
            ))}
          </div>
          <Link to="/app/purchases" className="mt-6 inline-block"><Button variant="outline">{t('student.goToPurchases')}</Button></Link>
        </Card>
      </div>
    );
  }

  if (result) {
    return (
      <div className="mx-auto max-w-4xl">
        <Link to="/app/results" className="mb-5 inline-flex items-center gap-1.5 text-xs font-bold text-muted"><ArrowRight className="h-3.5 w-3.5" /> {t('student.backToResults')}</Link>
        <Card className="overflow-hidden">
          <div className={`p-8 text-center text-white ${result.passed ? 'bg-teal' : 'bg-navy'}`}>
            <p className="text-sm font-bold text-white/80">{result.score !== undefined ? t('student.resultScore') : t('student.submitted')}</p>
            {result.score !== undefined && <p className="mt-2 text-5xl font-extrabold">{Math.round(((result.score ?? 0) / (result.maxScore || 1)) * 100)}%</p>}
            <p className="mt-2 text-sm">{result.score !== undefined ? (result.passed ? t('student.passedMsg') : t('student.failedMsg').replace('{score}', String(result.passingScore ?? data.exam.passingScore) + '%')) : (result.message ?? t('student.submitted'))}</p>
          </div>
          <div className="space-y-4 p-6">
            <h2 className="font-extrabold text-navy">{t('student.reviewAnswers')}</h2>
            {(result.feedback ?? []).length === 0 && <p className="text-sm text-muted">{t('student.noReview')}</p>}
            {(result.feedback ?? []).map((item, index) => (
              <div key={item.questionId} className="rounded-xl border border-slate-100 p-4">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-bold text-navy">{index + 1}. {item.prompt ?? ''}</p>
                  <Badge tone={item.correct ? 'teal' : item.earned && item.earned > 0 ? 'gold' : 'rose'}>{item.earned ?? 0}/{item.points ?? 0}</Badge>
                </div>
              </div>
            ))}
            <div className="flex gap-2 pt-2">
              <Button onClick={() => { setResult(null); setAnswers({}); setCheckedQuestions({}); setCurrent(0); }}>{t('student.retake')}</Button>
              <Link to="/app/catalog"><Button variant="outline">{t('student.backToCourses')}</Button></Link>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  const total = data.exam.questions?.length ?? 0;
  const answeredCount = (data.exam.questions ?? []).filter((q) => {
    const a = answers[q.id];
    if (q.type === 'MULTIPLE_SELECT') return Array.isArray(a) && a.length > 0;
    if (q.type === 'SHORT_ANSWER') return typeof a === 'string' && a.trim().length > 0;
    return a !== undefined && a !== null && a !== '';
  }).length;

  if (!attempt) {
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
          {data.attempts.length > 0 && <div className="mt-6 rounded-xl bg-canvas p-4 text-sm"><p className="font-bold text-navy">{t('student.attemptsUsed')}</p><div className="mt-2 space-y-1">{data.attempts.map((a) => <div key={a.id} className="flex items-center justify-between text-xs text-muted"><span>{formatAttemptDate(a.submittedAt)}</span><span>{a.score === undefined ? t('student.inProgress') : `${a.score}/${a.maxScore} • ${a.passed ? t('student.passed') : t('student.notPassed')}`}</span></div>)}</div></div>}
          {(error || start.isError) && <div className="mt-5"><Alert kind="error">{error || t('student.startError')}</Alert></div>}
          {sessionNotice && <div className="mt-5"><Alert kind="warning"><p className="font-bold">{sessionNotice}</p></Alert></div>}
          <div className="mt-6 flex gap-2">
            <Button loading={start.isPending} onClick={() => start.mutate()}>{sessionNotice ? t('student.resumeExam') : t('student.startExam')}</Button>
          </div>
        </Card>
      </div>
    );
  }

  const q = question!;
  const currentAnswer = answers[q.id];
  const isChecked = !!checkedQuestions[q.id];
  const isLast = current >= total - 1;
  const hasAnswer = q.type === 'MULTIPLE_SELECT' ? Array.isArray(currentAnswer) && currentAnswer.length > 0 : q.type === 'SHORT_ANSWER' ? typeof currentAnswer === 'string' && currentAnswer.trim().length > 0 : currentAnswer !== undefined && currentAnswer !== null && currentAnswer !== '';

  function checkCurrent() { if (!q || !hasAnswer) return; check.mutate({ questionId: q.id, answer: currentAnswer, strikes }); }
  function requestAbandon() { if (!attempt || abandon.isPending) return; if (window.confirm(t('student.confirmAbandon'))) abandon.mutate(); }

  return (
    <div className="mx-auto max-w-3xl">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/80 px-5 py-4">
          <div><p className="text-sm font-extrabold text-navy">{data.exam.title}</p><p className="text-xs text-muted">{t('student.question')} {current + 1} / {total}</p></div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-teal-dark">{t('student.timeLeft')} {secondsLeft === null ? '—' : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`}</span>
            <Badge tone={strikes > 0 ? 'rose' : 'slate'}>{t('student.strikes')}: {strikes}</Badge>
            <Button size="sm" variant="ghost" loading={abandon.isPending} onClick={requestAbandon}>{t('student.abandon')}</Button>
          </div>
        </div>

        <div className="px-6 py-6">
          {sessionNotice && <div className="mb-5"><Alert kind="warning"><p className="text-sm font-bold">{sessionNotice}</p></Alert></div>}
          <div className="mb-6 flex items-center justify-between text-xs font-bold text-muted"><span>{t('student.question')} {current + 1} {t('student.questionOf')} {total}</span><span>{answeredCount} {t('student.answeredCount')}</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-teal transition-all" style={{ width: `${((current + 1) / total) * 100}%` }} /></div>

          <div className="mt-6">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={q.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: DURATION.fast, ease: EASE_OUT }}
              >
            <div className="flex items-start justify-between gap-3">
              <div><p className="text-lg font-extrabold leading-relaxed text-navy">{q.prompt}</p><p className="mt-1 text-xs text-muted">{t(typeLabelKey[q.type] as any)} • {q.points} {t('student.points')}</p></div>
              <Badge tone="slate">{q.points} {t('student.points')}</Badge>
            </div>

            <div className="mt-6 space-y-3">
              {(q.options ?? q.config?.options ?? (q.type === 'TRUE_FALSE' ? ['True', 'False'] : [])).map((choice, idx) => {
                const key = q.type === 'TRUE_FALSE' ? choice.toLowerCase() : choiceKey(choice, idx);
                const selected = q.type === 'MULTIPLE_SELECT' ? Array.isArray(currentAnswer) && currentAnswer.includes(key) : currentAnswer === key || currentAnswer === choice;
                return (
                  <label key={`${q.id}-${key}`} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm font-bold transition ${selected ? 'border-teal bg-teal-light/60 text-navy' : 'border-slate-100 bg-white hover:border-teal/30'}`}>
                    <input type={q.type === 'MULTIPLE_SELECT' ? 'checkbox' : 'radio'} name={q.id} checked={selected} disabled={isChecked} onChange={() => { if (isChecked) return; if (q.type === 'MULTIPLE_SELECT') { const arr = Array.isArray(currentAnswer) ? [...(currentAnswer as string[])] : []; const i = arr.indexOf(key); if (i >= 0) arr.splice(i, 1); else arr.push(key); setAnswer(q.id, arr); } else { setAnswer(q.id, key); } }} />
                    <span>{choice}</span>
                  </label>
                );
              })}
              {q.type === 'SHORT_ANSWER' && <TextInput value={typeof currentAnswer === 'string' ? currentAnswer : ''} disabled={isChecked} onChange={(e) => setAnswer(q.id, e.target.value)} placeholder={t('student.yourAnswer')} />}
            </div>

            {isChecked && check.data && (
              <div className={`mt-6 rounded-xl border px-4 py-3 text-sm ${check.data.correct ? 'border-teal/30 bg-teal-light/50 text-teal-dark' : 'border-rose-200 bg-rose-50 text-rose-700'}`}>
                <p className="font-extrabold">{check.data.correct ? t('student.correct') : t('student.wrong').replace('{n}', String(strikes))}</p>
                {!check.data.correct && <p className="mt-1 text-xs font-bold text-rose-600/80">{t('student.wrongHint')}</p>}
              </div>
            )}
              </motion.div>
            </AnimatePresence>

            {(error || check.isError) && <div className="mt-4"><Alert kind="error">{error || t('student.submitError')}</Alert></div>}

            <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-bold text-muted">{hasAnswer ? t('student.answerToCheck') : t('student.chooseToCheck')}</p>
              <div className="flex gap-2">
                <Button variant="outline" disabled={!hasAnswer || isChecked || check.isPending} loading={check.isPending} onClick={checkCurrent}>{t('student.checkAnswer')}</Button>
                {isChecked && !isLast && <Button onClick={() => { setCurrent((c) => c + 1); setError(''); }}>{t('student.nextQuestion')} <ArrowLeft className="h-4 w-4" /></Button>}
                {isChecked && isLast && <Button variant="gold" loading={submit.isPending} onClick={() => submit.mutate()}><Send className="h-4 w-4" /> {t('student.finishExam')}</Button>}
              </div>
            </div>
          </div>
        </div>
      </Card>
      <p className="mt-4 text-center text-xs text-muted">{t('student.strikeWarning')}</p>
    </div>
  );
}

function formatAttemptDate(value: string) { try { return new Date(value).toLocaleString(); } catch { return value; } }
