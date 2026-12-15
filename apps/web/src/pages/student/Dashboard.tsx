import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Award, BookOpen, CheckCircle2, Clock3, CreditCard, PlayCircle, TrendingUp } from 'lucide-react';
import { api, queryKeys } from '../../lib/api';
import { Badge, Button, Card, EmptyState, PageHeader, ProgressBar, Spinner, StatCard, formatDate, formatMoney } from '../../components/ui';
import { StaggerGroup, StaggerItem } from '../../components/motion';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n';

interface DashboardData {
  enrolled: Array<{
    id: string; title: string; subject: string; subjectIcon: string | null; level: string | null;
    totalLessons: number; completedLessons: number; progress: number; unitsCount: number;
    nextLesson: { id: string; title: string; unitTitle: string } | null;
  }>;
  continueLearning: Array<{ courseId: string; courseTitle: string; lesson: { id: string; title: string; unitTitle: string } }>;
  purchases: Array<{ id: string; productName: string; type: string; grantedAt: string; expiresAt: string | null; permanent: boolean }>;
  recentAttempts: Array<{ id: string; examTitle: string; courseTitle: string; score?: number; maxScore?: number; percent?: number; passed?: boolean; submittedAt: string }>;
  pendingPayments: Array<{ id: string; productName: string; amountCents: number; method: string; reference: string; status: string; createdAt: string }>;
  stats: { courses: number; completedLessons: number; averageProgress: number; examsTaken: number };
}

export default function StudentDashboard() {
  const { t } = useI18n();
  const { user } = useAuth();
  const typeLabels: Record<string, string> = { MONTHLY: t('student.monthly'), TERM: t('student.term'), UNIT: t('student.unit'), LESSON: t('student.lesson'), EXAM_PACKAGE: t('student.examPackage') };
  const { data, isLoading, isError } = useQuery({
    queryKey: queryKeys.dashboard,
    queryFn: () => api.get<DashboardData>('/api/student/dashboard'),
  });

  if (isLoading) return <Spinner />;
  if (isError) return <div className="text-sm text-rose-600">{t('error.loadFailed')}</div>;
  if (!data) return null;

  const totalAvailableLessons = data.enrolled.reduce((sum, course) => sum + course.totalLessons, 0);

  return (
    <div >
      <PageHeader
        title={`${t('student.helloName')} ${user?.name?.split(' ')[0] || ''} 👋`}
        subtitle={t('student.dashboardSub')}
        action={<Link to="/app/catalog"><Button variant="outline">{t('student.browseCourses')} <ArrowLeft className="h-4 w-4" /></Button></Link>}
      />

      <StaggerGroup className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StaggerItem><StatCard label={t('student.myCourses')} value={data.stats.courses} icon={<BookOpen className="h-5 w-5" />} note={t('student.coursesYouHaveAccessTo')} /></StaggerItem>
        <StaggerItem><StatCard label={t('student.lessonsCompleted')} value={data.stats.completedLessons} icon={<CheckCircle2 className="h-5 w-5" />} note={`${t('student.outOf')} ${totalAvailableLessons} ${t('student.availableLessonsCount')}`} /></StaggerItem>
        <StaggerItem><StatCard label={t('student.avgProgress')} value={`${data.stats.averageProgress}%`} icon={<TrendingUp className="h-5 w-5" />} note={t('student.acrossAllCourses')} /></StaggerItem>
        <StaggerItem><StatCard label={t('student.examsTakenCount')} value={data.stats.examsTaken} icon={<Award className="h-5 w-5" />} note={t('student.withInstantCorrection')} /></StaggerItem>
      </StaggerGroup>

      {data.continueLearning.length > 0 && (
        <section className="mt-8">
          <div className="mb-4 flex items-center gap-2"><PlayCircle className="h-5 w-5 text-teal" /><h2 className="text-lg font-extrabold text-navy">{t('student.continueLearning')}</h2></div>
          <StaggerGroup className="grid gap-4 lg:grid-cols-3">
            {data.continueLearning.map((item) => (
              <StaggerItem key={item.courseId} className="h-full">
                <Card interactive className="h-full p-5 hover:shadow-lift">
                  <p className="text-xs font-bold text-teal-dark">{item.courseTitle}</p>
                  <p className="mt-2 text-sm font-extrabold text-navy">{item.lesson.title}</p>
                  <p className="mt-1 text-xs text-muted">{item.lesson.unitTitle}</p>
                  <Link to={`/app/lesson/${item.lesson.id}`} className="mt-4 inline-flex items-center gap-1.5 text-xs font-extrabold text-teal-dark hover:underline">
                    {t('student.resumeLesson')} <ArrowLeft className="h-3.5 w-3.5" />
                  </Link>
                </Card>
              </StaggerItem>
            ))}
          </StaggerGroup>
        </section>
      )}

      <div className="mt-8 grid gap-6 xl:grid-cols-3">
        <section className="xl:col-span-2">
          <h2 className="mb-4 text-lg font-extrabold text-navy">{t('student.myCoursesSection')}</h2>
          {data.enrolled.length === 0 ? (
            <EmptyState
              title={t('student.noCoursesYet')}
              description={t('student.noCoursesYetDesc')}
              action={<Link to="/app/catalog"><Button>{t('student.browseCoursesBtn')}</Button></Link>}
            />
          ) : (
            <div className="space-y-4">
              {data.enrolled.map((course) => (
                <Card key={course.id} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-navy/5 text-sm font-extrabold text-navy">
                        {course.subjectIcon || <BookOpen className="h-5 w-5" />}
                      </div>
                      <div>
                        <p className="font-extrabold text-navy">{course.title}</p>
                        <p className="text-xs text-muted">{course.subject} • {course.unitsCount} {t('student.units')} • {course.level ?? t('common.general')}</p>
                      </div>
                    </div>
                    <Badge tone="teal">{course.progress}%</Badge>
                  </div>
                  <div className="mt-4 flex items-center gap-3">
                    <ProgressBar value={course.progress} className="flex-1" />
                    <span className="whitespace-nowrap text-xs font-bold text-muted">{course.completedLessons}/{course.totalLessons} {t('student.lessonWord')}</span>
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    <p className="text-xs text-muted">{course.nextLesson ? `${t('student.nextUp')}: ${course.nextLesson.title}` : t('student.completedCongrats')}</p>
                    <Link to={`/app/course/${course.id}`} className="text-xs font-extrabold text-teal-dark hover:underline">{t('student.viewCourse')}</Link>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>

        <div className="space-y-6">
          <section>
            <h2 className="mb-4 text-lg font-extrabold text-navy">{t('student.latestExams')}</h2>
            <Card className="divide-y divide-slate-100">
              {data.recentAttempts.length === 0 && <p className="p-5 text-sm text-muted">{t('student.noExamsYet')}</p>}
              {data.recentAttempts.map((attempt) => (
                <div key={attempt.id} className="flex items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-navy">{attempt.examTitle}</p>
                    <p className="text-xs text-muted">{formatDate(attempt.submittedAt)}</p>
                  </div>
                  <div className="text-left">
                    {attempt.percent !== undefined ? (
                      <>
                        <p className={`text-sm font-extrabold ${attempt.passed ? 'text-teal-dark' : 'text-rose-600'}`}>{attempt.percent}%</p>
                        <p className="code-ltr text-[10px] text-muted">{attempt.score}/{attempt.maxScore}</p>
                      </>
                    ) : (
                      <p className="text-xs font-bold text-muted">{t('student.notAvailable')}</p>
                    )}
                  </div>
                </div>
              ))}
            </Card>
          </section>

          <section>
            <h2 className="mb-4 text-lg font-extrabold text-navy">{t('student.pendingPaymentsTitle')}</h2>
            <Card className="p-5">
              {data.pendingPayments.length === 0 ? (
                <p className="text-sm text-muted">{t('student.noPendingPayments')}</p>
              ) : (
                <div className="space-y-3">
                  {data.pendingPayments.map((payment) => (
                    <div key={payment.id} className="rounded-xl bg-gold-light/60 p-3">
                      <div className="flex items-center justify-between gap-2"><p className="text-xs font-extrabold text-navy">{payment.productName}</p><Badge tone="gold">{t('student.underReview')}</Badge></div>
                      <p className="mt-1 text-xs text-muted">{formatMoney(payment.amountCents)} • {formatDate(payment.createdAt)}</p>
                    </div>
                  ))}
                  <Link to="/app/purchases" className="inline-flex items-center gap-1 text-xs font-extrabold text-teal-dark">{t('student.managePayments')} <ArrowLeft className="h-3.5 w-3.5" /></Link>
                </div>
              )}
            </Card>
          </section>

          <section>
            <h2 className="mb-4 text-lg font-extrabold text-navy">{t('student.purchasesTitle')}</h2>
            <Card className="divide-y divide-slate-100">
              {data.purchases.length === 0 && <p className="p-5 text-sm text-muted">{t('student.noPayments')}</p>}
              {data.purchases.slice(0, 4).map((purchase) => (
                <div key={purchase.id} className="flex items-start justify-between gap-3 p-4">
                  <div>
                    <p className="text-sm font-bold text-navy">{purchase.productName}</p>
                    <p className="text-xs text-muted">{typeLabels[purchase.type] ?? purchase.type}</p>
                  </div>
                  <Badge tone={purchase.permanent ? 'teal' : 'navy'}>{purchase.permanent ? t('student.permanent') : formatDate(purchase.expiresAt)}</Badge>
                </div>
              ))}
            </Card>
          </section>

          <Card className="bg-navy p-5 text-white">
            <CreditCard className="mb-2 h-6 w-6 text-gold" />
            <p className="text-sm font-extrabold">{t('student.wantFullAccess')}</p>
            <p className="mt-1 text-xs text-slate-300">{t('student.monthlyOpensAll')}</p>
            <Link to="/app/purchases" className="mt-4 inline-block"><Button variant="gold" size="sm">{t('student.viewPackages')}</Button></Link>
          </Card>

          <p className="flex items-center gap-1.5 text-xs text-muted"><Clock3 className="h-3.5 w-3.5" /> {t('student.paymentsManualNote')}</p>
        </div>
      </div>
    </div>
  );
}
