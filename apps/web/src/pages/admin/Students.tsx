import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Trash2, Unlink, Users } from 'lucide-react';
import { api, queryKeys } from '../../lib/api';
import { Badge, Card, EmptyState, Modal, PageHeader, Spinner, TextInput, formatDate, formatMoney } from '../../components/ui';
import { useI18n } from '../../i18n';

interface StudentRow {
  id: string; name: string; email: string; phone: string | null; createdAt: string;
  status: 'PENDING' | 'ACTIVE' | 'REJECTED';
  _count: { accessGrants: number; paymentRequests: number; examAttempts: number; lessonProgress: number };
}

function statusTone(status: StudentRow['status']) {
  if (status === 'ACTIVE') return 'teal' as const;
  if (status === 'REJECTED') return 'rose' as const;
  return 'gold' as const;
}
interface StudentDetail {
  student: {
    id: string; name: string; email: string; phone: string | null; deviceBound: boolean;
    accessGrants: Array<{ id: string; expiresAt: string | null; product: { name: string } }>;
    paymentRequests: Array<{ id: string; status: string; amountCents: number; reference: string; createdAt: string; product: { name: string } }>;
    examAttempts: Array<{ id: string; score: number; maxScore: number; passed: boolean; exam: { title: string } }>;
    lessonProgress: Array<{ id: string; lesson: { title: string; unit: { course: { title: string } } } }>;
  };
}

export default function Students() {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: queryKeys.adminStudents, queryFn: () => api.get<{ students: StudentRow[] }>('/api/admin/students') });
  const detail = useQuery({
    queryKey: ['admin-student', selectedId],
    queryFn: () => api.get<StudentDetail>(`/api/admin/students/${selectedId}`),
    enabled: !!selectedId,
  });
  const unbind = useMutation({
    mutationFn: (studentId: string) => api.post(`/api/admin/students/${studentId}/unbind-device`),
    onSuccess: (_data, studentId) => {
      setNotice(t('admin.students.unbindSuccess'));
      queryClient.invalidateQueries({ queryKey: ['admin-student', studentId] });
      queryClient.invalidateQueries({ queryKey: queryKeys.adminStudents });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : t('admin.students.unbindError')),
  });

  const remove = useMutation({
    mutationFn: (studentId: string) => api.delete(`/api/admin/students/${studentId}`),
    onSuccess: () => {
      setSelectedId(null);
      setNotice(null);
      queryClient.invalidateQueries({ queryKey: queryKeys.adminStudents });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : t('admin.students.deleteError')),
  });

  const students = (list.data?.students ?? []).filter((s) =>
    s.name.toLowerCase().includes(search.toLowerCase()) || s.email.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="animate-fade-up">
      <PageHeader title={t('admin.studentsTitle')} subtitle={t('admin.studentsSubtitle')} />
      <div className="relative mb-6 max-w-sm">
        <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <TextInput placeholder={t('admin.students.search')} value={search} onChange={(e) => setSearch(e.target.value)} className="pr-10" />
      </div>

      {list.isLoading ? <Spinner /> : students.length === 0 ? <EmptyState title={t('admin.students.emptyTitle')} description={t('admin.students.emptyDesc')} icon={<Users />} /> : (
        <Card className="min-w-0 overflow-hidden">
          <div className="max-w-full overflow-x-auto">
            <table className="w-full min-w-[760px] text-right text-sm">
              <thead className="bg-slate-50 text-xs font-extrabold text-muted">
                <tr><th className="p-4">{t('admin.students.colStudent')}</th><th className="p-4">{t('admin.students.colRegistered')}</th><th className="p-4">{t('admin.students.colAccess')}</th><th className="p-4">{t('admin.students.colPayments')}</th><th className="p-4">{t('admin.students.colExams')}</th><th className="p-4">{t('admin.students.colLessons')}</th><th className="p-4"></th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {students.map((student) => (
                  <tr key={student.id} className="hover:bg-canvas">
                    <td className="p-4"><p className="font-bold text-navy">{student.name}</p><p className="code-ltr text-[11px] text-muted">{student.email}</p></td>
                    <td className="p-4 text-muted">{formatDate(student.createdAt)}</td>
                    <td className="p-4"><Badge tone="teal">{student._count.accessGrants}</Badge></td>
                    <td className="p-4"><Badge tone="slate">{student._count.paymentRequests}</Badge></td>
                    <td className="p-4"><Badge tone="slate">{student._count.examAttempts}</Badge></td>
                    <td className="p-4"><Badge tone="navy">{student._count.lessonProgress}</Badge></td>
                    <td className="p-4">
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => { setSelectedId(student.id); setNotice(null); }} className="rounded-lg px-2 py-1 text-xs font-extrabold text-teal-dark hover:bg-teal-light/60">{t('admin.students.details')}</button>
                        <button
                          type="button"
                          title={t('admin.students.deleteTitle')}
                          aria-label={`${t('admin.students.deleteTitle')} ${student.name}`}
                          disabled={remove.isPending && remove.variables === student.id}
                          onClick={() => {
                            const ok = window.confirm(t('admin.students.deleteConfirm').replace('{name}', student.name));
                            if (ok) remove.mutate(student.id);
                          }}
                          className="rounded-lg p-2 text-rose-600 transition hover:bg-rose-50 disabled:opacity-40"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={!!selectedId} onClose={() => { setSelectedId(null); setNotice(null); }} title={t('admin.students.profileTitle')} wide>
        {detail.isLoading && <Spinner />}
        {detail.data && (
          <div className="space-y-6">
            <div className="rounded-xl bg-canvas p-4">
              <p className="text-lg font-extrabold text-navy">{detail.data.student.name}</p>
              <p className="code-ltr text-xs text-muted">{detail.data.student.email} · {detail.data.student.phone ?? '—'}</p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 p-4">
              <div>
                <h3 className="text-sm font-extrabold text-navy">{t('admin.students.deviceTitle')}</h3>
                <p className="mt-1 text-xs text-muted">
                  {detail.data.student.deviceBound
                    ? t('admin.students.deviceBound')
                    : t('admin.students.deviceUnbound')}
                </p>
              </div>
              {detail.data.student.deviceBound && (
                <button
                  type="button"
                  disabled={unbind.isPending || !selectedId}
                  onClick={() => {
                    if (!selectedId) return;
                    if (confirm(t('admin.students.unbindConfirm'))) {
                      setNotice(null);
                      unbind.mutate(selectedId);
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-extrabold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
                >
                  <Unlink className="h-4 w-4" />
                  {unbind.isPending ? t('admin.students.unbinding') : t('admin.students.unbindAction')}
                </button>
              )}
            </div>
            {notice && <p className="rounded-xl bg-canvas px-4 py-3 text-xs font-bold text-navy">{notice}</p>}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-100 bg-rose-50/50 p-4">
              <div>
                <h3 className="text-sm font-extrabold text-rose-700">{t('admin.students.deleteAccountTitle')}</h3>
                <p className="mt-1 text-xs text-muted">{t('admin.students.deleteAccountDesc')}</p>
              </div>
              <button
                type="button"
                disabled={remove.isPending || !selectedId}
                onClick={() => {
                  if (!selectedId) return;
                  const name = detail.data?.student.name ?? t('admin.students.fallbackName');
                  if (confirm(t('admin.students.deleteConfirmShort').replace('{name}', name))) {
                    setNotice(null);
                    remove.mutate(selectedId);
                  }
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-extrabold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" />
                {remove.isPending ? t('admin.students.deleting') : t('admin.students.deleteAction')}
              </button>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-extrabold text-navy">{t('admin.students.accessTitle')}</h3>
              <div className="space-y-2">
                {detail.data.student.accessGrants.length === 0 && <p className="text-xs text-muted">{t('admin.students.noAccess')}</p>}
                {detail.data.student.accessGrants.map((grant) => (
                  <div key={grant.id} className="flex items-center justify-between rounded-lg border border-slate-100 p-3 text-xs">
                    <span className="font-bold text-navy">{grant.product.name}</span>
                    <Badge tone={grant.expiresAt ? 'navy' : 'teal'}>{grant.expiresAt ? formatDate(grant.expiresAt) : t('admin.students.permanent')}</Badge>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-extrabold text-navy">{t('admin.students.paymentsTitle')}</h3>
              <div className="space-y-2">
                {detail.data.student.paymentRequests.map((payment) => (
                  <div key={payment.id} className="flex items-center justify-between rounded-lg border border-slate-100 p-3 text-xs">
                    <span>{payment.product.name} · <span className="code-ltr">{payment.reference}</span></span>
                    <span className="flex items-center gap-2"><span className="font-bold">{formatMoney(payment.amountCents)}</span><Badge tone={payment.status === 'APPROVED' ? 'teal' : payment.status === 'REJECTED' ? 'rose' : 'gold'}>{payment.status}</Badge></span>
                  </div>
                ))}
              </div>
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <h3 className="mb-2 text-sm font-extrabold text-navy">{t('admin.students.examsTitle')}</h3>
                {detail.data.student.examAttempts.map((attempt) => (
                  <p key={attempt.id} className="rounded-lg bg-canvas p-2 text-xs">{attempt.exam.title}: {attempt.score}/{attempt.maxScore}</p>
                ))}
              </div>
              <div>
                <h3 className="mb-2 text-sm font-extrabold text-navy">{t('admin.students.completedLessonsTitle')}</h3>
                {detail.data.student.lessonProgress.slice(0, 8).map((progress) => (
                  <p key={progress.id} className="rounded-lg bg-canvas p-2 text-xs">{progress.lesson.unit.course.title} — {progress.lesson.title}</p>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
