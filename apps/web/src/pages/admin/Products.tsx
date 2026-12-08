import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Tag } from 'lucide-react';
import { ApiError, api, queryKeys } from '../../lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, Modal, PageHeader, Select, Spinner, TextArea, TextInput, formatMoney } from '../../components/ui';
import { useI18n } from '../../i18n';
import type { ContentTree } from './Content';

interface Product {
  id: string; name: string; description: string | null; type: string; priceCents: number; currency: string; durationDays: number | null;
  isActive: boolean; subjectId: string | null; courseId: string | null; unitId: string | null; lessonId: string | null; examId: string | null;
  subject?: { name: string } | null; course?: { title: string } | null; unit?: { title: string } | null; lesson?: { title: string } | null; exam?: { title: string } | null;
}
interface ProductForm {
  name: string; description: string; type: string; priceCents: number; currency: string; durationDays: number | null;
  subjectId: string; courseId: string; unitId: string; lessonId: string; examId: string; isActive: boolean;
}
const blank: ProductForm = { name: '', description: '', type: 'MONTHLY', priceCents: 9900, currency: 'EGP', durationDays: 30, subjectId: '', courseId: '', unitId: '', lessonId: '', examId: '', isActive: true };

export default function Products() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ form: ProductForm; id?: string } | null>(null);
  const [error, setError] = useState('');
  const products = useQuery({ queryKey: queryKeys.adminProducts, queryFn: () => api.get<{ products: Product[] }>('/api/admin/products') });
  const content = useQuery({ queryKey: queryKeys.adminContent, queryFn: () => api.get<ContentTree>('/api/admin/content') });
  const exams = useQuery({ queryKey: queryKeys.adminExams, queryFn: () => api.get<{ exams: Array<{ id: string; title: string }> }>('/api/admin/exams') });

  const typeLabels: Record<string, string> = {
    MONTHLY: t('admin.products.type.MONTHLY'),
    TERM: t('admin.products.type.TERM'),
    UNIT: t('admin.products.type.UNIT'),
    LESSON: t('admin.products.type.LESSON'),
    EXAM_PACKAGE: t('admin.products.type.EXAM_PACKAGE'),
  };

  const subjects = content.data?.subjects ?? [];
  const courses = subjects.flatMap((s) => s.courses);
  const units = courses.flatMap((c) => c.units);
  const lessons = units.flatMap((u) => u.lessons);

  const save = useMutation({
    mutationFn: ({ form, id }: { form: ProductForm; id?: string }) => {
      const payload = {
        ...form,
        priceCents: Number(form.priceCents),
        durationDays: form.durationDays === null ? null : Number(form.durationDays),
        subjectId: form.subjectId || null, courseId: form.courseId || null, unitId: form.unitId || null,
        lessonId: form.lessonId || null, examId: form.examId || null, description: form.description || null,
      };
      return id ? api.put(`/api/admin/products/${id}`, payload) : api.post('/api/admin/products', payload);
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: queryKeys.adminProducts }); setEditing(null); setError(''); },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('admin.products.saveError')),
  });
  const archive = useMutation({
    mutationFn: (id: string) => api.delete<{ ok?: boolean; archived?: boolean }>(`/api/admin/products/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.adminProducts });
      setError('');
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('admin.products.archiveError')),
  });

  function open(product?: Product) {
    setError('');
    setEditing({
      id: product?.id,
      form: product ? {
        name: product.name, description: product.description ?? '', type: product.type, priceCents: product.priceCents,
        currency: product.currency, durationDays: product.durationDays, subjectId: product.subjectId ?? '', courseId: product.courseId ?? '',
        unitId: product.unitId ?? '', lessonId: product.lessonId ?? '', examId: product.examId ?? '', isActive: product.isActive,
      } : { ...blank },
    });
  }

  if (products.isLoading) return <Spinner />;

  return (
    <div className="animate-fade-up">
      <PageHeader title={t('admin.productsTitle')} subtitle={t('admin.productsSubtitle')} action={<Button onClick={() => open()}><Plus className="h-4 w-4" /> {t('admin.products.addNew')}</Button>} />
      {error && <div className="mb-5"><Alert kind="error">{error}</Alert></div>}

      <Card className="min-w-0 overflow-hidden">
        {(products.data?.products ?? []).length === 0 && <EmptyState icon={<Tag />} title={t('admin.products.emptyTitle')} description={t('admin.products.emptyDesc')} />}
        <div className="max-w-full overflow-x-auto">
          <table className="w-full min-w-[860px] text-right text-sm">
            <thead className="bg-slate-50 text-xs font-extrabold text-muted"><tr><th className="p-4">{t('admin.products.colPackage')}</th><th className="p-4">{t('admin.products.colType')}</th><th className="p-4">{t('admin.products.colPrice')}</th><th className="p-4">{t('admin.products.colDuration')}</th><th className="p-4">{t('admin.products.colContent')}</th><th className="p-4">{t('admin.products.colStatus')}</th><th className="p-4">{t('admin.products.colActions')}</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(products.data?.products ?? []).map((product) => (
                <tr key={product.id} className="hover:bg-canvas">
                  <td className="p-4"><p className="font-bold text-navy">{product.name}</p><p className="text-[11px] text-muted">{product.description}</p></td>
                  <td className="p-4"><Badge tone="navy">{typeLabels[product.type] ?? product.type}</Badge></td>
                  <td className="p-4 font-extrabold text-teal-dark">{formatMoney(product.priceCents, product.currency)}</td>
                  <td className="p-4 text-muted">{product.durationDays ? `${product.durationDays} ${t('admin.payments.days')}` : t('admin.products.permanent')}</td>
                  <td className="p-4 text-xs text-muted">{product.subject?.name ?? product.course?.title ?? product.unit?.title ?? product.lesson?.title ?? product.exam?.title ?? t('admin.products.allContent')}</td>
                  <td className="p-4">{product.isActive ? <Badge tone="teal">{t('admin.products.active')}</Badge> : <Badge tone="slate">{t('admin.products.archived')}</Badge>}</td>
                  <td className="p-4"><div className="flex gap-1">
                    <button onClick={() => open(product)} className="rounded-lg p-2 text-teal-dark hover:bg-teal-light"><Pencil className="h-4 w-4" /></button>
                    <button onClick={() => { if (confirm(t('admin.products.deactivateConfirm'))) archive.mutate(product.id); }} className="rounded-lg px-2 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50">{t('admin.products.deactivate')}</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={t('admin.products.modalTitle').replace('{action}', editing?.id ? t('admin.products.edit') : t('admin.products.create'))} wide>
        {editing && (
          <form onSubmit={(event) => { event.preventDefault(); save.mutate(editing); }} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('admin.products.name')}><TextInput required value={editing.form.name} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, name: e.target.value } })} /></Field>
              <Field label={t('admin.products.type')}><Select value={editing.form.type} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, type: e.target.value } })}>{Object.entries(typeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></Field>
            </div>
            <Field label={t('admin.products.description')}><TextArea rows={2} value={editing.form.description} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, description: e.target.value } })} /></Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={t('admin.products.priceEGP')}><TextInput type="number" min={1} step="0.5" value={editing.form.priceCents / 100} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, priceCents: Math.round(Number(e.target.value) * 100) } })} /></Field>
              <Field label={t('admin.products.currency')}><TextInput dir="ltr" className="code-ltr text-left" maxLength={3} value={editing.form.currency} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, currency: e.target.value.toUpperCase() } })} /></Field>
              <Field label={t('admin.products.durationDays')} hint={t('admin.products.durationHint')}><TextInput type="number" min={1} value={editing.form.durationDays ?? ''} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, durationDays: e.target.value ? Number(e.target.value) : null } })} /></Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {['MONTHLY', 'TERM'].includes(editing.form.type) && <>
                <Field label={t('admin.products.subjectOptional')}><Select value={editing.form.subjectId} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, subjectId: e.target.value, courseId: '' } })}><option value="">{t('admin.products.allSubjects')}</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
                <Field label={t('admin.products.courseOptional')}><Select value={editing.form.courseId} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, courseId: e.target.value, subjectId: '' } })}><option value="">{t('admin.products.allCourses')}</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</Select></Field>
              </>}
              {editing.form.type === 'UNIT' && <Field label={t('admin.products.unit')}><Select required value={editing.form.unitId} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, unitId: e.target.value } })}><option value="">{t('admin.products.chooseUnit')}</option>{units.map((u) => <option key={u.id} value={u.id}>{u.title}</option>)}</Select></Field>}
              {editing.form.type === 'LESSON' && <Field label={t('admin.products.lesson')}><Select required value={editing.form.lessonId} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, lessonId: e.target.value } })}><option value="">{t('admin.products.chooseLesson')}</option>{lessons.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</Select></Field>}
              {editing.form.type === 'EXAM_PACKAGE' && <Field label={t('admin.products.exam')}><Select required value={editing.form.examId} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, examId: e.target.value } })}><option value="">{t('admin.products.chooseExam')}</option>{(exams.data?.exams ?? []).map((exam) => <option key={exam.id} value={exam.id}>{exam.title}</option>)}</Select></Field>}
            </div>
            <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" className="h-4 w-4 accent-teal" checked={editing.form.isActive} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, isActive: e.target.checked } })} /> {t('admin.products.activeLabel')}</label>

            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setEditing(null)}>{t('common.cancel')}</Button><Button loading={save.isPending}>{t('common.save')}</Button></div>
          </form>
        )}
      </Modal>
    </div>
  );
}
