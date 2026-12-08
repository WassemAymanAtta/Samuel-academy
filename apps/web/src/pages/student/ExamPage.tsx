import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, ClipboardList, Lock, XCircle } from 'lucide-react';
import { ApiError, api, queryKeys } from '../../lib/api';
import { Alert, Badge, Button, Card, Spinner } from '../../components/ui';
import { useI18n } from '../../i18n';

interface Question {
  id: string; type: 'MCQ' | 'TRUE_FALSE' | 'MULTIPLE_SELECT' | 'SHORT_ANSWER';
  prompt: string; points: number; options: Array<{ id: string; text: string }>;
}
interface ExamData {
  exam: {
    id: string; title: string; description: string | null; passingScore: number;
    timeLimitMinutes: number | null; maxAttempts: number | null;
    courseTitle: string; questionCount: number;
  };
  questions: Question[];
  attempts: Array<{ id: string; score?: number; maxScore?: number; passed?: boolean; submittedAt: string }>;
}
interface SessionData {
  id: string;
  status: 'active' | 'submitted' | 'abandoned' | 'expired';
  startedAt: string;
  expiresAt: string | null;
  idempotencyKey: string | null;
}
interface StartResult {
  session: SessionData;
  exam: { maxAttempts: number | null; timeLimitMinutes: number | null };
  serverNow: string;
  attempt?: { id: string; submittedAt: string };
}
interface CheckResult {
  correct: boolean | null;
  locked: boolean;
  strikes: number;
  answered: number;
}
interface Result {
  attempt: { id: string; score?: number; maxScore?: number; percent?: number; passed?: boolean; submittedAt?: string };
  feedback?: Array<{ questionId: string; prompt: string }>;
  passingScore?: number;
  repeated?: boolean;
  message?: string;
}

const typeLabels = { MCQ: 'اختيار من متعدد', TRUE_FALSE: 'صح / خطأ', MULTIPLE_SELECT: 'اختيار متعدد', SHORT_ANSWER: 'إجابة قصيرة' };
const AUTO_SUBMIT_LEAD_MS = 3000;

export default function ExamPage() {
  const { t } = useI18n();
  const { id } = useParams();
  const queryClient = useQueryClient();
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [session, setSession] = useState<SessionData | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [current, setCurrent] = useState(0);
  const [checked, setChecked] = useState<Record<string, boolean | null>>({});
  const [strikes, setStrikes] = useState(0);
  // Server clock offset keeps the countdown honest even when the browser clock
  // is ahead/behind. A small lead lets the auto-submit reach the server before
  // the session actually expires.
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const autoSubmittedRef = useRef(false);

  const { data, isLoading, error: loadError } = useQuery({
    queryKey: queryKeys.exam(id!),
    queryFn: () => api.get<ExamData>(`/api/exams/${id}`),
    enabled: !!id,
  });

  useEffect(() => {
    if (!session?.expiresAt || result) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [session?.expiresAt, result]);

  const start = useMutation({
    mutationFn: () => {
      const key = crypto.randomUUID();
      return api.post<StartResult>(`/api/exams/${id}/attempts/start`, undefined, {
        'Idempotency-Key': key,
      }).then((response) => ({ ...response, key }));
    },
    onSuccess: ({ session: next, key, attempt, serverNow }) => {
      setAnswers({});
      setResult(null);
      setError('');
      setCurrent(0);
      setChecked({});
      setStrikes(0);
      setNowMs(Date.now());
      setClockOffsetMs(new Date(serverNow).getTime() - Date.now());
      autoSubmittedRef.current = false;
      queryClient.invalidateQueries({ queryKey: queryKeys.exam(id!) });

      if (next.status === 'active') {
        setSession(next);
        setIdempotencyKey(key);
        setSessionNotice(null);
        return;
      }

      // Idempotent replay of an old session must not become an active exam.
      // The server already returned the original state; clear local session state
      // and let the student start again with a fresh Idempotency-Key.
      setSession(null);
      setIdempotencyKey(null);
      if (next.status === 'submitted') {
        setSessionNotice(
          attempt?.id
            ? `هذه الجلسة تم إرسالها بالفعل (${attempt.id}). ابدأ جلسة جديدة بمفتاح طلب جديد.`
            : 'هذه الجلسة تم إرسالها بالفعل. ابدأ جلسة جديدة بمفتاح طلب جديد.',
        );
      } else if (next.status === 'abandoned') {
        setSessionNotice('هذه الجلسة ملغاة. ابدأ جلسة جديدة بمفتاح طلب جديد.');
      } else {
        setSessionNotice('انتهت صلاحية هذه الجلسة. ابدأ جلسة جديدة بمفتاح طلب جديد.');
      }
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'تعذّر بدء الاختبار'),
  });

  const abandon = useMutation({
    mutationFn: () => api.post(`/api/exams/${id}/attempts/session/abandon`, { sessionId: session!.id }),
    onSuccess: () => {
      autoSubmittedRef.current = false;
      setSession(null);
      setIdempotencyKey(null);
      setAnswers({});
      setResult(null);
      setChecked({});
      setStrikes(0);
      setCurrent(0);
      setError('');
      setSessionNotice('تم إلغاء الجلسة. لا يمكن استئنافها، وتُحتسب ضمن محاولاتك إذا كان حد المحاولات مفعّلًا.');
      queryClient.invalidateQueries({ queryKey: queryKeys.exam(id!) });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'تعذّر إلغاء الجلسة'),
  });

  const submit = useMutation({
    mutationFn: () => api.post<Result>(`/api/exams/${id}/attempts`, {
      sessionId: session!.id,
      answers,
    }, {
      'Idempotency-Key': idempotencyKey!,
    }),
    onSuccess: (value) => {
      setResult(value);
      setSession(null);
      setIdempotencyKey(null);
      queryClient.invalidateQueries({ queryKey: queryKeys.exam(id!) });
      queryClient.invalidateQueries({ queryKey: ['my-attempts'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'تعذّر إرسال الإجابات'),
  });

  const check = useMutation({
    mutationFn: (payload: { questionId: string; answer: string | string[] }) =>
      api.post<CheckResult>(`/api/exams/${id}/attempts/check`, {
        sessionId: session!.id,
        questionId: payload.questionId,
        answer: payload.answer,
      }),
    onSuccess: (value, payload) => {
      setChecked((prev) => ({ ...prev, [payload.questionId]: value.correct }));
      setStrikes(value.strikes);
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'تعذّر التحقق من الإجابة'),
  });

  useEffect(() => {
    if (!session?.expiresAt || result || autoSubmittedRef.current || submit.isPending) return;
    const deadline = new Date(session.expiresAt).getTime();
    if (deadline - (nowMs + clockOffsetMs) > AUTO_SUBMIT_LEAD_MS) return;
    autoSubmittedRef.current = true;
    submit.mutate();
  }, [session?.expiresAt, nowMs, clockOffsetMs, result, submit]);

  if (isLoading) return <Spinner />;

  if (loadError instanceof ApiError && loadError.code === 'CONTENT_LOCKED') {
    const body = (loadError.body ?? {}) as {
      exam?: { id: string; title: string; description: string | null };
      context?: { courseId: string | null; courseTitle: string | null; lessonId: string | null };
      unlockProducts?: Array<{ id: string; name: string; description: string | null; type: string; priceCents: number; durationDays: number | null; exam?: { title: string } | null; course?: { title: string } | null; unit?: { title: string } | null; lesson?: { title: string } | null; subject?: { name: string } | null }>;
    };
    const lockedExam = body.exam;
    const products = body.unlockProducts ?? [];
    const context = body.context;
    const typeLabels: Record<string, string> = { MONTHLY: '?????? ????', TERM: '?????? ????', UNIT: '????', LESSON: '???', EXAM_PACKAGE: '???? ??????' };
    const scope = (p: (typeof products)[number]) => p.exam?.title ?? p.lesson?.title ?? p.unit?.title ?? p.course?.title ?? p.subject?.name ?? '?? ???????';
    return (
      <div className="mx-auto max-w-2xl animate-fade-up space-y-5">
        <Card className="p-8 text-center">
          <Lock className="mx-auto mb-4 h-10 w-10 text-amber-700" />
          <h1 className="text-xl font-extrabold text-navy">??? ???????? ????</h1>
          <p className="mt-2 text-sm text-muted">{lockedExam?.title ? <>?? ????? ???? �<span className="font-bold text-navy">{lockedExam.title}</span>� ????.</> : '?? ????? ???? ??? ???????? ????.'}</p>
          {(context?.lessonId || context?.courseId) && (
            <Link to={context.lessonId ? `/app/lesson/${context.lessonId}` : `/app/course/${context.courseId}`} className="mt-3 inline-block text-sm font-bold text-teal-dark hover:underline">
              ?????? ??? ??????? ???????
            </Link>
          )}
        </Card>

        <Card className="p-6">
          <h2 className="text-base font-extrabold text-navy">??? ???? ?????????</h2>
          {products.length > 0 ? (
            <div className="mt-4 space-y-3">
              <p className="text-sm text-muted">????? ?? ???? ??????? ???????? ???? ????????? ?? ???? ??? ????? ????????.</p>
              {products.map((product) => (
                <div key={product.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas p-4">
                  <div>
                    <p className="text-sm font-bold text-navy">{product.name}</p>
                    <p className="mt-1 text-xs text-muted">{typeLabels[product.type] ?? product.type} � {scope(product)}{product.durationDays ? ` � ${product.durationDays} ???` : ''}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-extrabold text-teal-dark">{(product.priceCents / 100).toFixed(0)} ?.?</span>
                    <Link to={`/app/purchases?product=${product.id}`}><Button size="sm">????? ????</Button></Link>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-4 rounded-xl bg-gold-light p-4 text-sm text-amber-900">
              <p className="font-bold">?? ???? ???? ????? ???? ???????? ??????.</p>
              <p className="mt-1 text-xs leading-relaxed">??? ??? ??????? ????? ?? ??????? ?????? ?????? ?? ????? ???? ??????. ??? ??? ???????? ???? ?????? ?? ??? �???? ??????� ?????? ???? ???????? ?? ???? ????????.</p>
            </div>
          )}
          <div className="mt-5">
            <Link to="/app/purchases" className="inline-block"><Button variant="outline">??? ?? ???????</Button></Link>
          </div>
        </Card>
      </div>
    );
  }

  if (!data) return <div className="text-sm text-rose-600">تعذّر تحميل الاختبار.</div>;

  const total = data.questions.length;
  const answeredCount = data.questions.filter((question) => {
    const value = answers[question.id];
    return Array.isArray(value) ? value.length > 0 : Boolean(value && String(value).trim());
  }).length;
  const secondsLeft = session?.expiresAt
    ? Math.max(0, Math.ceil((new Date(session.expiresAt).getTime() - (nowMs + clockOffsetMs)) / 1000))
    : null;
  const expired = secondsLeft === 0;
  const question = data.questions[Math.min(current, Math.max(total - 1, 0))];
  const questionChecked = question ? question.id in checked : false;
  const questionCorrect = question ? checked[question.id] : undefined;
  const currentAnswer = question ? answers[question.id] : undefined;
  const hasAnswer = Array.isArray(currentAnswer)
    ? currentAnswer.length > 0
    : Boolean(currentAnswer && String(currentAnswer).trim());
  const isLast = current >= total - 1;

  function requestAbandon() {
    if (window.confirm('سيتم إلغاء جلسة الاختبار وفقدان جميع الإجابات الحالية. هل أنت متأكد؟')) {
      abandon.mutate();
    }
  }

  function setSingle(questionId: string, value: string) {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
  }
  function toggleMulti(questionId: string, value: string) {
    setAnswers((prev) => {
      const currentValues = (prev[questionId] as string[] | undefined) ?? [];
      return { ...prev, [questionId]: currentValues.includes(value) ? currentValues.filter((v) => v !== value) : [...currentValues, value] };
    });
  }

  function checkCurrent() {
    if (!question || !hasAnswer || questionChecked || check.isPending) return;
    check.mutate({ questionId: question.id, answer: currentAnswer! });
  }

  function advance() {
    if (!isLast) {
      setCurrent((value) => value + 1);
      return;
    }
    if (!submit.isPending && !expired) submit.mutate();
  }

  if (result) {
    const { attempt } = result;
    const hasScore = attempt.score !== undefined && attempt.maxScore !== undefined;
    return (
      <div className="mx-auto max-w-4xl animate-fade-up">
        <Link to="/app/results" className="mb-5 inline-flex items-center gap-1.5 text-xs font-bold text-muted"><ArrowRight className="h-3.5 w-3.5" /> كل الدرجات</Link>
        <Card className="overflow-hidden">
          <div className={`p-7 text-white ${attempt.passed ? 'bg-teal-dark' : hasScore ? 'bg-rose-700' : 'bg-navy'}`}>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-bold text-white/80">{hasScore ? 'نتيجة الاختبار' : 'تم تسجيل المحاولة'}</p>
                <h1 className="mt-1 text-2xl font-extrabold">{data.exam.title}</h1>
              </div>
              {hasScore && (
                <div className="text-left">
                  <p className="text-4xl font-extrabold">{attempt.percent}%</p>
                  <p className="code-ltr text-sm text-white/80">{attempt.score} / {attempt.maxScore}</p>
                </div>
              )}
            </div>
            <p className="mt-4 text-sm font-bold">
              {hasScore
                ? (attempt.passed
                    ? 'مبروك، نجحت في الاختبار! 🎉'
                    : `لم تصل لدرجة النجاح (${result.passingScore ?? data.exam.passingScore}%). حاول مرة أخرى.`)
                : (result.message ?? 'لا يتم عرض درجات المحاولات المتكررة.')}
            </p>
            {!result.repeated && strikes > 0 && (
              <p className="mt-1 text-sm font-bold text-white/90">عدد الإجابات غير الصحيحة أثناء الاختبار: {strikes}</p>
            )}
          </div>
          <div className="space-y-4 p-6">
            <h2 className="font-extrabold text-navy">مراجعة الأسئلة</h2>
            {result.feedback?.length ? (
              result.feedback.map((item, index) => (
                <div key={item.questionId} className="rounded-xl border border-slate-100 p-4">
                  <p className="text-sm font-bold text-navy">{index + 1}. {item.prompt}</p>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted">لا توجد مراجعة تفصيلية لهذه المحاولة.</p>
            )}
            <div className="flex flex-wrap gap-3 pt-2">
              <Button variant="outline" loading={start.isPending} onClick={() => start.mutate()}>محاولة جديدة</Button>
              <Link to="/app/results"><Button variant="teal">عرض كل الدرجات</Button></Link>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl animate-fade-up">
      <Link to="/app/catalog" className="mb-5 inline-flex items-center gap-1.5 text-xs font-bold text-muted"><ArrowRight className="h-3.5 w-3.5" /> العودة</Link>
      <Card className="mb-6 overflow-hidden">
        <div className="bg-navy p-6 text-white">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold text-teal-200">{data.exam.courseTitle}</p>
              <h1 className="text-2xl font-extrabold">{data.exam.title}</h1>
              <p className="mt-2 text-sm text-slate-300">{data.exam.description}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge tone="gold">{data.exam.questionCount} أسئلة</Badge>
              <Badge tone="navy">نجاح: {data.exam.passingScore}%</Badge>
              {data.exam.timeLimitMinutes && <Badge tone="slate">{data.exam.timeLimitMinutes} دقيقة</Badge>}
              {data.exam.maxAttempts !== null && <Badge tone="slate">حد المحاولات: {data.exam.maxAttempts}</Badge>}
            </div>
          </div>
        </div>
        {data.attempts.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 p-4 text-xs">
            <ClipboardList className="h-4 w-4 text-muted" />
            <span className="font-bold text-muted">محاولات سابقة:</span>
            {data.attempts.map((attempt) => (
              <Badge key={attempt.id} tone={attempt.score === undefined ? 'slate' : attempt.passed ? 'teal' : 'rose'}>
                {attempt.score === undefined ? 'محاولة مسجّلة' : `${attempt.score}/${attempt.maxScore} · ${attempt.passed ? 'ناجح' : 'غير ناجح'}`}
              </Badge>
            ))}
          </div>
        )}
      </Card>

      {(error || start.isError) && <div className="mb-5"><Alert kind="error">{error || 'تعذّر بدء الاختبار'}</Alert></div>}
      {sessionNotice && !session && <div className="mb-5"><Alert kind="info">{sessionNotice}</Alert></div>}

      {!session && (
        <Card className="mb-6 p-6 text-center">
          <p className="text-sm font-bold text-navy">يبدأ الوقت بعد الضغط على زر البدء، ويُحسب من سيرفر الاختبار.</p>
          <p className="mt-2 text-xs text-muted">يظهر سؤال واحد في كل مرة. تحقق من إجابتك ثم انتقل للسؤال التالي، وكل إجابة خاطئة تُحتسب خطأ واحدًا.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-3">
            <Button loading={start.isPending} onClick={() => start.mutate()}>{sessionNotice ? 'ابدأ جلسة جديدة' : 'ابدأ الاختبار'}</Button>
          </div>
        </Card>
      )}

      {session && !expired && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal/30 bg-teal-light/40 p-4 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-bold text-teal-dark">الوقت المتبقي: {secondsLeft === null ? 'غير محدد' : `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`}</span>
            <Badge tone={strikes > 0 ? 'rose' : 'slate'}>الأخطاء: {strikes}</Badge>
          </div>
          <Button size="sm" variant="ghost" loading={abandon.isPending} onClick={requestAbandon}>إلغاء الجلسة</Button>
        </div>
      )}

      {session && expired && (
        <div className="mb-5 rounded-xl border border-rose/30 bg-rose-50 p-4 text-sm font-bold text-rose-700">
          {submit.isPending
            ? 'انتهى وقت الجلسة، ويجري إرسال إجاباتك تلقائيًا الآن…'
            : 'انتهى وقت هذه الجلسة. تُرسل الإجابات تلقائيًا قبل انتهاء الوقت؛ إذا لم تظهر النتيجة فلا يمكن استئناف هذه الجلسة.'}
          <div className="mt-3"><Button size="sm" variant="outline" loading={abandon.isPending} onClick={requestAbandon}>إلغاء الجلسة المنتهية</Button></div>
        </div>
      )}

      {session && question && !expired && (
        <div className="space-y-5">
          <div>
            <div className="mb-2 flex items-center justify-between text-xs font-bold text-muted">
              <span>{t('student.question')} {current + 1} من {total}</span>
              <span>{answeredCount} إجابة مسجّلة</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-teal transition-all duration-500"
                style={{ width: `${((current + (questionChecked ? 1 : 0)) / total) * 100}%` }}
              />
            </div>
          </div>

          <Card key={question.id} className="animate-question-in p-6">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-navy text-xs font-bold text-white">{current + 1}</span>
                <div>
                  <p className="text-lg font-bold leading-relaxed text-navy">{question.prompt}</p>
                  <p className="mt-1 text-xs text-muted">{typeLabels[question.type]} · {question.points} نقطة</p>
                </div>
              </div>
              <Badge tone="slate">{question.points} نقطة</Badge>
            </div>

            {(question.type === 'MCQ' || question.type === 'TRUE_FALSE') && (
              <div className="space-y-2">
                {question.options.map((option) => {
                  const selected = answers[question.id] === option.id;
                  const state = questionChecked && selected
                    ? questionCorrect === true ? 'border-teal bg-teal-light/60 text-teal-dark' : questionCorrect === false ? 'border-rose-400 bg-rose-50 text-rose-700 animate-shake' : 'border-slate-300 bg-slate-50 text-slate-600'
                    : selected ? 'border-teal bg-teal-light/50 font-bold text-teal-dark' : 'border-slate-200 hover:border-teal/40 hover:bg-slate-50';
                  return (
                    <label key={option.id} className={`flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm transition ${state} ${questionChecked ? 'cursor-default' : ''}`}>
                      <input type="radio" name={question.id} className="accent-teal" checked={selected} disabled={questionChecked} onChange={() => setSingle(question.id, option.id)} />
                      {option.text}
                    </label>
                  );
                })}
              </div>
            )}

            {question.type === 'MULTIPLE_SELECT' && (
              <div className="space-y-2">
                {question.options.map((option) => {
                  const selected = ((answers[question.id] as string[] | undefined) ?? []).includes(option.id);
                  const state = questionChecked && selected
                    ? questionCorrect === true ? 'border-teal bg-teal-light/60 text-teal-dark' : questionCorrect === false ? 'border-rose-400 bg-rose-50 text-rose-700 animate-shake' : 'border-slate-300 bg-slate-50 text-slate-600'
                    : selected ? 'border-teal bg-teal-light/50 font-bold text-teal-dark' : 'border-slate-200 hover:border-teal/40 hover:bg-slate-50';
                  return (
                    <label key={option.id} className={`flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm transition ${state} ${questionChecked ? 'cursor-default' : ''}`}>
                      <input type="checkbox" className="accent-teal" checked={selected} disabled={questionChecked} onChange={() => toggleMulti(question.id, option.id)} />
                      {option.text}
                    </label>
                  );
                })}
              </div>
            )}

            {question.type === 'SHORT_ANSWER' && (
              <input
                className="code-ltr text-left"
                value={(answers[question.id] as string | undefined) ?? ''}
                disabled={questionChecked}
                onChange={(e) => setSingle(question.id, e.target.value)}
                placeholder="اكتب إجابتك هنا..."
              />
            )}

            {questionChecked && questionCorrect !== null && questionCorrect !== undefined && (
              <div className={`mt-4 flex items-start gap-2 rounded-xl p-3 text-sm font-bold ${questionCorrect ? 'bg-teal-light/60 text-teal-dark' : 'bg-rose-50 text-rose-700'}`}>
                {questionCorrect ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" /> : <XCircle className="mt-0.5 h-5 w-5 shrink-0" />}
                <div>
                  <p>{questionCorrect ? 'إجابة صحيحة، أحسنت!' : `إجابة غير صحيحة — هذه الخطأ رقم ${strikes}.`}</p>
                  {!questionCorrect && <p className="mt-1 text-xs font-bold text-rose-600/80">لا مشكلة، نكمل للسؤال التالي. راجع الفكرة بعد الاختبار.</p>}
                </div>
              </div>
            )}
            {questionChecked && questionCorrect === null && (
              <div className="mt-4 rounded-xl bg-slate-50 p-3 text-sm font-bold text-slate-600">
                تم تسجيل إجابتك. لا تظهر النتيجة الفورية في المحاولات المتكررة.
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-bold text-muted">{hasAnswer ? 'يمكنك الآن التحقق من الإجابة' : 'اختر أو اكتب إجابة أولًا'}</p>
              {!questionChecked ? (
                <Button loading={check.isPending} disabled={!hasAnswer} onClick={checkCurrent}>تحقق من الإجابة</Button>
              ) : (
                <Button loading={submit.isPending && isLast} disabled={expired} onClick={advance}>
                  {isLast ? 'إنهاء الاختبار وإظهار النتيجة' : 'السؤال التالي'}
                </Button>
              )}
            </div>
          </Card>

          <p className="text-center text-xs text-muted">تُحفظ الإجابات على السيرفر لحظة التحقق منها، ولا يمكن تعديلها بعد ذلك.</p>
        </div>
      )}
    </div>
  );
}
