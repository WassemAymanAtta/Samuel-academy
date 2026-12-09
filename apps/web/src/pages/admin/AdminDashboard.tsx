import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, ClipboardList, CreditCard, GraduationCap, Users, Wallet } from 'lucide-react';
import { api, queryKeys } from '../../lib/api';
import { Alert, Badge, Card, EmptyState, PageHeader, Spinner, StatCard, formatDate, formatMoney } from '../../components/ui';
import { StaggerGroup, StaggerItem } from '../../components/motion';
import { errorMessage } from '../../context/AuthContext';
import { useI18n } from '../../i18n';

interface Overview {
  stats: { students: number; pendingStudents: number; pendingPayments: number; subjects: number; courses: number; lessons: number; exams: number; approvedRevenueCents: number };
  recentPayments: Array<{ id: string; reference: string; amountCents: number; method: string; createdAt: string; user: { name: string; email: string }; product: { name: string } }>;
}

export default function AdminDashboard() {
  const { t } = useI18n();
  const { data, isLoading, error } = useQuery({ queryKey: queryKeys.adminOverview, queryFn: () => api.get<Overview>('/api/admin/overview') });

  function countLabel(count: number, one: string, two: string, many: string) {
    if (count === 1) return one;
    if (count === 2) return two;
    return `${count} ${many}`;
  }

  const sections = [
    { to: '/admin/students', label: t('admin.dashboard.sec.students'), icon: Users, note: t('admin.dashboard.sec.studentsNote') },
    { to: '/admin/students/pending', label: t('admin.dashboard.sec.pending'), icon: Users, note: t('admin.dashboard.sec.pendingNote') },
    { to: '/admin/content', label: t('admin.dashboard.sec.content'), icon: BookOpen, note: t('admin.dashboard.sec.contentNote') },
    { to: '/admin/exams', label: t('admin.dashboard.sec.exams'), icon: ClipboardList, note: t('admin.dashboard.sec.examsNote') },
    { to: '/admin/products', label: t('admin.dashboard.sec.products'), icon: Wallet, note: t('admin.dashboard.sec.productsNote') },
    { to: '/admin/payments', label: t('admin.dashboard.sec.payments'), icon: CreditCard, note: t('admin.dashboard.sec.paymentsNote') },
    { to: '/admin/progress', label: t('admin.dashboard.sec.progress'), icon: GraduationCap, note: t('admin.dashboard.sec.progressNote') },
  ];

  if (isLoading) return <Spinner />;
  if (error) return <div className="p-4"><Alert kind="error">{errorMessage(error)}</Alert></div>;
  if (!data) return null;

  return (
    <div >
      <PageHeader title={t('admin.dashboard.title')} subtitle={t('admin.dashboard.subtitle')} />
      <StaggerGroup className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StaggerItem><StatCard label={t('admin.dashboard.students')} value={data.stats.students} icon={<Users className="h-5 w-5" />} note={`${data.stats.pendingStudents} ${t('admin.dashboard.pendingApproval')}`} /></StaggerItem>
        <StaggerItem><StatCard label={t('admin.dashboard.pendingPayments')} value={data.stats.pendingPayments} icon={<CreditCard className="h-5 w-5" />} note={t('admin.dashboard.pendingReview')} /></StaggerItem>
        <StaggerItem><StatCard
          label={t('admin.dashboard.educationalContent')}
          value={data.stats.lessons}
          icon={<BookOpen className="h-5 w-5" />}
          note={`${countLabel(data.stats.subjects, t('admin.dashboard.oneSubject'), t('admin.dashboard.twoSubjects'), t('admin.dashboard.subjectsMany'))} · ${countLabel(data.stats.courses, t('admin.dashboard.oneCourse'), t('admin.dashboard.twoCourses'), t('admin.dashboard.coursesMany'))} · ${countLabel(data.stats.exams, t('admin.dashboard.oneExam'), t('admin.dashboard.twoExams'), t('admin.dashboard.examsMany'))}`}
        /></StaggerItem>
        <StaggerItem><StatCard label={t('admin.dashboard.approvedTotal')} value={formatMoney(data.stats.approvedRevenueCents)} icon={<Wallet className="h-5 w-5" />} note={t('admin.dashboard.approvedNote')} /></StaggerItem>
      </StaggerGroup>

      <div className="mt-8 grid gap-6 xl:grid-cols-3">
        <section className="min-w-0 xl:col-span-2">
          <h2 className="mb-4 text-lg font-extrabold text-navy">{t('admin.dashboard.recentPayments')}</h2>
          {data.recentPayments.length === 0 ? (
            <EmptyState title={t('admin.dashboard.noPendingPayments')} description={t('admin.dashboard.noPendingPaymentsDesc')} />
          ) : (
            <Card className="min-w-0 overflow-hidden">
              <div className="max-w-full overflow-x-auto">
                <table className="w-full min-w-[640px] text-right text-sm">
                  <thead className="bg-slate-50 text-xs font-extrabold text-muted"><tr><th className="p-4">{t('admin.dashboard.student')}</th><th className="p-4">{t('admin.dashboard.package')}</th><th className="p-4">{t('admin.dashboard.reference')}</th><th className="p-4">{t('admin.dashboard.amount')}</th><th className="p-4"></th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.recentPayments.map((payment) => (
                      <tr key={payment.id} className="hover:bg-canvas">
                        <td className="p-4"><p className="font-bold text-navy">{payment.user.name}</p><p className="code-ltr text-[11px] text-muted">{payment.user.email}</p></td>
                        <td className="p-4 text-muted">{payment.product.name}</td>
                        <td className="code-ltr p-4 text-xs">{payment.reference}</td>
                        <td className="p-4 font-extrabold text-navy">{formatMoney(payment.amountCents)}</td>
                        <td className="p-4"><Badge tone="gold">{t('admin.dashboard.underReview')}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="border-t border-slate-100 p-4"><Link to="/admin/payments" className="text-xs font-extrabold text-teal-dark hover:underline">{t('admin.dashboard.viewAllPayments')}</Link></div>
            </Card>
          )}
        </section>

        <section className="min-w-0">
          <h2 className="mb-4 text-lg font-extrabold text-navy">{t('admin.dashboard.quickActions')}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
            {sections.map(({ to, label, note, icon: Icon }) => (
              <Link key={to} to={to}>
                <Card className="flex items-center gap-3 p-4 transition hover:border-teal hover:shadow-lift">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-light text-teal-dark"><Icon className="h-5 w-5" /></div>
                  <div><p className="text-sm font-extrabold text-navy">{label}</p><p className="text-xs text-muted">{note}</p></div>
                </Card>
              </Link>
            ))}
          </div>
          <p className="mt-5 flex items-center gap-1.5 text-xs text-muted"><CreditCard className="h-3.5 w-3.5" /> {t('admin.dashboard.lastUpdated')} {formatDate(new Date())}</p>
        </section>
      </div>
    </div>
  );
}
