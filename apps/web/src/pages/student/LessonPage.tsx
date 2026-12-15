import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, ClipboardList, Download, FileText, Lock, Maximize2, Minimize2, Paperclip, Video } from 'lucide-react';
import { ApiError, api, privateDownloadUrl, privateFileUrl, queryKeys } from '../../lib/api';
import { Alert, Badge, Button, Card, Spinner } from '../../components/ui';
import { useI18n } from '../../i18n';

interface FileRef { id: string; originalName: string; mimeType: string; sizeBytes: number }
interface UnitLessonRef { id: string; title: string }
interface LessonResponse {
  lesson: {
    id: string; title: string; description: string | null; videoUrl: string | null; pdfUrl: string | null; pdfTitle: string | null;
    mediaFile: FileRef | null; pdfFile: FileRef | null; attachments?: FileRef[];
    unit: { id: string; title: string; course: { id: string; title: string } };
    exams: Array<{ id: string; title: string; passingScore: number }>;
  };
  completed: boolean;
}
interface LockedLesson {
  error: { code: string; message: string };
  lesson: { id: string; title: string; description: string | null };
  suggestions: Array<{ id: string; name: string; type: string; priceCents: number }>;
}

function formatBytes(bytes: number) { return `${(bytes / 1024 / 1024).toFixed(1)} MB`; }
function isSafeHttpUrl(value: string) { try { const u = new URL(value); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; } }
function embedVideoUrl(url: string) {
  try {
    const parsed = new URL(url); const host = parsed.hostname.replace(/^www\./, '');
    if (host === 'youtu.be') { const id = parsed.pathname.slice(1); return id ? `https://www.youtube.com/embed/${id}` : null; }
    if (host.endsWith('youtube.com')) { const id = parsed.searchParams.get('v') || (parsed.pathname.startsWith('/embed/') ? parsed.pathname.split('/')[2] : ''); return id ? `https://www.youtube.com/embed/${id}` : null; }
    if (host === 'vimeo.com') { const id = parsed.pathname.split('/').filter(Boolean)[0]; return id ? `https://player.vimeo.com/video/${id}` : null; }
  } catch { return null; }
  return null;
}
function isDirectVideo(url: string) { return /\.(mp4|webm|ogg|m3u8)(\?|#|$)/i.test(url); }
function videoFrameClass(theater: boolean) {
  return theater ? 'h-[72vh] min-h-[420px] w-full bg-black max-md:min-h-[58vh]' : 'aspect-video w-full bg-black';
}

function LessonVideo({ url, title, theater, onToggleTheater }: { url: string; title: string; theater: boolean; onToggleTheater: () => void }) {
  const { t } = useI18n();
  const embed = embedVideoUrl(url);
  const direct = !embed && isDirectVideo(url);
  const external = !embed && !direct && isSafeHttpUrl(url);
  return (
    <div className={theater ? 'fixed inset-0 z-[70] flex flex-col bg-black/95 p-3 md:p-5' : 'overflow-hidden rounded-b-2xl bg-slate-950'}>
      <div className={theater ? 'mx-auto flex min-h-0 w-full max-w-[96rem] flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-slate-950 shadow-2xl' : 'flex flex-col'}>
        <div className={`flex items-center justify-between gap-3 px-4 py-3 ${theater ? 'border-b border-white/10 bg-slate-950 text-white' : 'bg-slate-950 text-white'}`}>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-teal-200">Lesson video</p>
            <p className="truncate text-sm font-extrabold">{title}</p>
          </div>
          <button type="button" onClick={onToggleTheater} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/15 px-3 py-2 text-xs font-bold text-white transition hover:bg-white/10" title={theater ? t('student.exitFullscreen') : t('student.theaterMode')} aria-label={theater ? t('student.exitFullscreen') : t('student.theaterMode')}>
            {theater ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            <span className="hidden sm:inline">{theater ? t('student.exitFullscreen') : t('student.theaterMode')}</span>
          </button>
        </div>
        <div className={theater ? 'min-h-0 flex-1 bg-black' : ''}>
          {embed ? <iframe src={embed} title={title} className={videoFrameClass(theater)} allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen />
            : direct ? <video src={url} controls className={videoFrameClass(theater)} />
            : external ? <a href={url} target="_blank" rel="noreferrer" className={`flex flex-col items-center justify-center gap-2 text-slate-300 underline-offset-4 hover:text-white hover:underline ${theater ? 'h-full min-h-[420px]' : 'aspect-video'}`}><Video className="h-10 w-10" /><span className="text-sm font-bold">{t('student.openVideo')}</span></a>
            : <div className={`flex flex-col items-center justify-center gap-2 text-slate-300 ${theater ? 'h-full min-h-[420px]' : 'aspect-video'}`}><Video className="h-10 w-10" /><p className="text-sm">{t('student.invalidVideoLink')}</p></div>}
        </div>
      </div>
    </div>
  );
}

function AttachmentRow({ file, onDownload, downloading }: { file: FileRef; onDownload: () => void; downloading: boolean }) {
  const { t } = useI18n();
  const isAudio = file.mimeType.startsWith('audio/');
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-bold text-navy">{isAudio ? <FileText className="h-4 w-4 text-teal" /> : <Paperclip className="h-4 w-4 text-teal" />} <span className="truncate">{file.originalName}</span></p>
          <p className="text-xs text-muted">{isAudio ? t('student.audioFile') : t('student.attachment')} • {formatBytes(file.sizeBytes)}</p>
        </div>
        <Button size="sm" variant="outline" loading={downloading} onClick={onDownload}><Download className="h-3.5 w-3.5" /> {t('student.downloadFile')}</Button>
      </div>
      {isAudio && <audio controls preload="none" className="mt-3 w-full" src={privateFileUrl(file.id)} />}
    </div>
  );
}

export default function LessonPage() {
  const { t } = useI18n();
  const { id } = useParams();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const [theater, setTheater] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({ queryKey: queryKeys.lesson(id!), queryFn: () => api.get<LessonResponse>(`/api/catalog/lessons/${id}`), enabled: !!id, retry: false });
  const unitId = data?.lesson.unit.id;
  const { data: unitData } = useQuery({ queryKey: ['unit-lessons', unitId], queryFn: () => api.get<{ lessons: UnitLessonRef[] }>(`/api/catalog/units/${unitId}`), enabled: !!unitId });
  const download = useMutation({
    mutationFn: async (file: FileRef) => { setDownloadingId(file.id); const res = await fetch(privateDownloadUrl(file.id), { credentials: 'include' }); if (!res.ok) throw new Error('download failed'); const blob = await res.blob(); const href = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = href; a.download = file.originalName; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(href); },
    onSuccess: () => setMessage(t('student.downloaded')),
    onError: () => setMessage(t('student.downloadFailed')),
    onSettled: () => setDownloadingId(null),
  });
  useEffect(() => { setTheater(false); setMessage(''); }, [id]);
  useEffect(() => { if (!theater) return; const prev = document.body.style.overflow; const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setTheater(false); }; document.body.style.overflow = 'hidden'; window.addEventListener('keydown', onKey); return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); }; }, [theater]);

  const complete = useMutation({ mutationFn: () => api.post(`/api/student/lessons/${id}/complete`), onSuccess: () => { queryClient.invalidateQueries({ queryKey: queryKeys.lesson(id!) }); queryClient.invalidateQueries({ queryKey: queryKeys.course(data?.lesson.unit.course.id ?? '') }); queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }); } });
  const undo = useMutation({ mutationFn: () => api.delete(`/api/student/lessons/${id}/complete`), onSuccess: () => { queryClient.invalidateQueries({ queryKey: queryKeys.lesson(id!) }); queryClient.invalidateQueries({ queryKey: queryKeys.course(data?.lesson.unit.course.id ?? '') }); queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }); } });

  if (isLoading) return <Spinner />;
  if (error instanceof ApiError && error.status === 403 && (error.body as LockedLesson | null)?.error?.code === 'CONTENT_LOCKED') {
    const locked = error.body as LockedLesson;
    return (
      <div className="mx-auto max-w-2xl">
        <Link to="/app/catalog" className="mb-5 inline-flex items-center gap-1.5 text-xs font-bold text-muted"><ArrowRight className="h-3.5 w-3.5" /> {t('student.backToCourses')}</Link>
        <Card className="p-8 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gold-light text-gold"><Lock className="h-7 w-7" /></div>
          <h1 className="mt-5 text-xl font-extrabold text-navy">{locked.lesson.title}</h1>
          <p className="mt-3 text-sm text-muted">{locked.lesson.description ?? locked.error.message}</p>
          <div className="mt-7 rounded-2xl bg-canvas p-5 text-right">
            <h2 className="mb-3 text-sm font-extrabold text-navy">{t('student.availablePlans')}</h2>
            {locked.suggestions.length === 0 && <p className="text-sm text-muted">{t('student.noPlans')}</p>}
            <div className="space-y-2">{locked.suggestions.map((product) => <div key={product.id} className="flex items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 text-sm"><span className="font-bold text-navy">{product.name}</span><span className="font-extrabold text-teal-dark">{(product.priceCents / 100).toLocaleString('en-US')} EGP</span></div>)}</div>
          </div>
          <Link to="/app/purchases" className="mt-7 inline-block"><Button>{t('student.goToPurchases')}</Button></Link>
        </Card>
      </div>
    );
  }
  if (!data) return <div className="text-sm text-rose-600">{t('student.loadLessonError')}</div>;

  const { lesson } = data;
  const unitLessons = unitData?.lessons ?? [];
  const index = unitLessons.findIndex((l) => l.id === lesson.id);
  const prev = index > 0 ? unitLessons[index - 1] : undefined;
  const next = index >= 0 ? unitLessons[index + 1] : undefined;
  const pdfHref = lesson.pdfFile ? privateFileUrl(lesson.pdfFile.id) : isSafeHttpUrl(lesson.pdfUrl ?? '') ? lesson.pdfUrl! : null;
  const pdfDownloadHref = lesson.pdfFile ? privateDownloadUrl(lesson.pdfFile.id) : pdfHref;
  const pdfTitle = lesson.pdfTitle ?? lesson.pdfFile?.originalName ?? 'PDF';

  return (
    <div >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm">
        <Link to={`/app/course/${lesson.unit.course.id}`} className="mb-2 inline-flex items-center gap-1 text-xs font-bold text-muted hover:text-teal-dark"><ArrowRight className="h-3.5 w-3.5" /> {t('student.backToCourse')}</Link>
        <div className="flex gap-2">{prev && <Link to={`/app/lesson/${prev.id}`}><Button variant="ghost" size="sm"><ArrowRight className="h-3.5 w-3.5" /> {t('student.prevLesson')}</Button></Link>}{next && <Link to={`/app/lesson/${next.id}`}><Button variant="ghost" size="sm">{t('student.nextLesson')} <ArrowLeft className="h-3.5 w-3.5" /></Button></Link>}</div>
      </div>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold text-teal-dark">{lesson.unit.course.title} • {lesson.unit.title}</p>
          <h1 className="mt-1 text-2xl font-extrabold text-navy md:text-3xl">{lesson.title}</h1>
        </div>
        {data.completed ? <Badge tone="teal"><CheckCircle2 className="ml-1 h-3.5 w-3.5" /> {t('student.completed')}</Badge> : <Badge tone="gold">{t('common.pending')}</Badge>}
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Card className="overflow-hidden">
            {lesson.videoUrl ? <LessonVideo url={lesson.videoUrl} title={lesson.title} theater={theater} onToggleTheater={() => setTheater((v) => !v)} />
              : lesson.mediaFile ? <div className="bg-slate-950 p-4">{lesson.mediaFile.mimeType.startsWith('audio/') ? <audio controls preload="none" className="w-full" src={privateFileUrl(lesson.mediaFile.id)} /> : <video controls preload="metadata" className="aspect-video w-full rounded-xl bg-black" src={privateFileUrl(lesson.mediaFile.id)} />}</div>
              : <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 text-slate-300"><Video className="h-10 w-10" /><p className="text-sm">{t('student.noVideo')}</p></div>}
          </Card>

          <Card className="mt-6 p-6">
            <h2 className="font-extrabold text-navy">{t('student.lessonNotes')}</h2>
            <p className="mt-2 text-sm leading-loose text-slate-600">{lesson.description ?? t('student.noLessonNotes')}</p>
          </Card>

          {lesson.exams.length > 0 && (
            <Card className="mt-6 p-6">
              <h2 className="mb-4 flex items-center gap-2 font-extrabold text-navy"><ClipboardList className="h-4 w-4 text-teal" /> {t('nav.exams')}</h2>
              <div className="space-y-2">{lesson.exams.map((exam) => <Link key={exam.id} to={`/app/exam/${exam.id}`} className="flex items-center justify-between rounded-xl border border-slate-100 px-4 py-3 text-sm font-bold text-navy transition hover:border-teal/30 hover:bg-teal-light/40"><span>{exam.title}</span><ArrowLeft className="h-4 w-4 text-teal" /></Link>)}</div>
            </Card>
          )}
        </div>

        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="font-extrabold text-navy">{t('student.attachments')}</h2>
            {pdfHref && (
              <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50 p-4">
                <div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-lg bg-rose-100 text-rose-600"><FileText className="h-5 w-5" /></div><div className="min-w-0 flex-1"><p className="truncate text-sm font-bold text-navy">{pdfTitle}</p><p className="text-xs text-muted">PDF</p></div></div>
                <a href={pdfHref} target="_blank" rel="noreferrer" className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-bold text-navy hover:border-teal">{t('common.view')} PDF</a>
                {pdfDownloadHref && <a href={pdfDownloadHref} download className="mt-3 flex items-center justify-center gap-2 text-xs font-extrabold text-teal-dark hover:underline"><Download className="h-3.5 w-3.5" /> {t('student.downloadFile')}</a>}
              </div>
            )}
            {(lesson.attachments ?? []).length > 0 ? <div className="mt-4 space-y-3">{(lesson.attachments ?? []).map((file) => <AttachmentRow key={file.id} file={file} downloading={downloadingId === file.id} onDownload={() => download.mutate(file)} />)}</div>
              : !lesson.pdfFile && !lesson.pdfUrl ? <p className="mt-3 text-sm text-muted">{t('student.noAttachments')}</p> : null}
            {message && <p className="mt-3 text-xs text-muted">{message}</p>}
          </Card>

          <Card className="p-5">
            <h2 className="font-extrabold text-navy">{t('student.lessonStatus')}</h2>
            <p className="mt-2 text-sm text-muted">{data.completed ? t('student.lessonDoneMsg') : t('student.markCompleteHint')}</p>
            <div className="mt-4">
              {!data.completed ? <Button className="w-full" loading={complete.isPending} onClick={() => complete.mutate()}><CheckCircle2 className="h-4 w-4" /> {t('student.markComplete')}</Button>
                : <Button variant="outline" className="w-full" loading={undo.isPending} onClick={() => undo.mutate()}>{t('student.markIncomplete')}</Button>}
            </div>
            {(complete.isError || undo.isError) && <div className="mt-3"><Alert kind="error">{t('student.completeFailed')}</Alert></div>}
          </Card>

          <Card className="bg-navy p-5 text-white">
            <p className="text-sm font-extrabold">{t('student.importantNote')}</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-300">{t('student.completeNote')}</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
