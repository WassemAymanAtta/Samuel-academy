import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgePercent, Pencil, Plus, Trash2 } from 'lucide-react';
import { ApiError, api, queryKeys } from '../../lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, Modal, PageHeader, Spinner, TextArea, TextInput, formatDate } from '../../components/ui';
import { useI18n } from '../../i18n';

interface Discount {
  id: string;
  code: string;
  percent: number;
  description: string | null;
  isActive: boolean;
  startsAt: string | null;
  expiresAt: string | null;
  maxUses: number | null;
  usedCount: number;
  createdAt: string;
  _count?: { payments: number };
}

interface DiscountForm {
  code: string;
  percent: number;
  description: string;
  isActive: boolean;
  startsAt: string;
  expiresAt: string;
  maxUses: string;
}

const blank: DiscountForm = {
  code: '',
  percent: 20,
  description: '',
  isActive: true,
  startsAt: '',
  expiresAt: '',
  maxUses: '',
};

function toDateInput(value: string | null) {
  return value ? value.slice(0, 10) : '';
}

export default function Discounts() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ form: DiscountForm; id?: string } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const list = useQuery({
    queryKey: queryKeys.adminDiscounts,
    queryFn: () => api.get<{ discounts: Discount[] }>('/api/admin/discounts'),
  });

  const save = useMutation({
    mutationFn: ({ form, id }: { form: DiscountForm; id?: string }) => {
      const payload = {
        code: form.code.trim(),
        percent: Number(form.percent),
        description: form.description.trim() || null,
        isActive: form.isActive,
        startsAt: form.startsAt ? new Date(`${form.startsAt}T00:00:00`).toISOString() : null,
        expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:59`).toISOString() : null,
        maxUses: form.maxUses ? Number(form.maxUses) : null,
      };
      return id ? api.put(`/api/admin/discounts/${id}`, payload) : api.post('/api/admin/discounts', payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.adminDiscounts });
      setEditing(null);
      setError('');
      setNotice(t('admin.discounts.saveSuccess'));
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('admin.discounts.saveError')),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/admin/discounts/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.adminDiscounts });
      setNotice(t('admin.discounts.deleteSuccess'));
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('admin.discounts.deleteError')),
  });

  function open(discount?: Discount) {
    setError('');
    setNotice('');
    setEditing({
      id: discount?.id,
      form: discount
        ? {
            code: discount.code,
            percent: discount.percent,
            description: discount.description ?? '',
            isActive: discount.isActive,
            startsAt: toDateInput(discount.startsAt),
            expiresAt: toDateInput(discount.expiresAt),
            maxUses: discount.maxUses ? String(discount.maxUses) : '',
          }
        : { ...blank },
    });
  }

  if (list.isLoading) return <Spinner />;

  return (
    <div className="animate-fade-up">
      <PageHeader
        title={t('admin.discountsTitle')}
        subtitle={t('admin.discountsSubtitle')}
        action={<Button onClick={() => open()}><Plus className="h-4 w-4" /> {t('admin.discounts.addNew')}</Button>}
      />

      {notice && <div className="mb-5"><Alert kind="success">{notice}</Alert></div>}
      {error && !editing && <div className="mb-5"><Alert kind="error">{error}</Alert></div>}

      <Card className="min-w-0 overflow-hidden">
        {(list.data?.discounts ?? []).length === 0 && (
          <EmptyState icon={<BadgePercent />} title={t('admin.discounts.emptyTitle')} description={t('admin.discounts.emptyDesc')} />
        )}
        <div className="max-w-full overflow-x-auto">
          <table className="w-full min-w-[820px] text-right text-sm">
            <thead className="bg-slate-50 text-xs font-extrabold text-muted">
              <tr>
                <th className="p-4">{t('admin.discounts.colCode')}</th>
                <th className="p-4">{t('admin.discounts.colDiscount')}</th>
                <th className="p-4">{t('admin.discounts.colUsage')}</th>
                <th className="p-4">{t('admin.discounts.colValidity')}</th>
                <th className="p-4">{t('admin.discounts.colStatus')}</th>
                <th className="p-4">{t('admin.discounts.colActions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(list.data?.discounts ?? []).map((discount) => (
                <tr key={discount.id} className="hover:bg-canvas">
                  <td className="p-4">
                    <p className="code-ltr font-extrabold text-navy">{discount.code}</p>
                    <p className="text-[11px] text-muted">{discount.description ?? '—'}</p>
                  </td>
                  <td className="p-4"><Badge tone="gold">{discount.percent}%</Badge></td>
                  <td className="p-4 text-xs text-muted">
                    {discount.usedCount}
                    {discount.maxUses ? ` / ${discount.maxUses}` : ` ${t('admin.discounts.times')}`}
                  </td>
                  <td className="p-4 text-xs text-muted">
                    {discount.startsAt ? t('admin.discounts.from').replace('{date}', formatDate(discount.startsAt)) : t('admin.discounts.startsNow')}
                    {discount.expiresAt ? ` ${t('admin.discounts.until').replace('{date}', formatDate(discount.expiresAt))}` : ` · ${t('admin.discounts.noExpiry')}`}
                  </td>
                  <td className="p-4">
                    <Badge tone={discount.isActive ? 'teal' : 'slate'}>{discount.isActive ? t('admin.discounts.enabled') : t('admin.discounts.disabled')}</Badge>
                  </td>
                  <td className="p-4">
                    <div className="flex items-center gap-3">
                      <button onClick={() => open(discount)} className="text-xs font-extrabold text-teal-dark hover:underline">
                        <Pencil className="ml-1 inline h-3.5 w-3.5" /> {t('admin.discounts.edit')}
                      </button>
                      <button
                        onClick={() => {
                          if (confirm(t('admin.discounts.deleteConfirm').replace('{code}', discount.code))) remove.mutate(discount.id);
                        }}
                        className="text-xs font-extrabold text-rose-600 hover:underline"
                      >
                        <Trash2 className="ml-1 inline h-3.5 w-3.5" /> {t('admin.discounts.delete')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? t('admin.discounts.modalEdit') : t('admin.discounts.modalNew')}>
        {editing && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              save.mutate({ form: editing.form, id: editing.id });
            }}
            className="space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('admin.discounts.code')} hint={t('admin.discounts.codeHint')}>
                <TextInput
                  required
                  dir="ltr"
                  maxLength={30}
                  className="code-ltr text-left uppercase"
                  value={editing.form.code}
                  onChange={(event) => setEditing({ ...editing, form: { ...editing.form, code: event.target.value } })}
                  placeholder="BAC2026"
                />
              </Field>
              <Field label={t('admin.discounts.percent')}>
                <TextInput
                  required
                  type="number"
                  min={1}
                  max={90}
                  value={editing.form.percent}
                  onChange={(event) => setEditing({ ...editing, form: { ...editing.form, percent: Number(event.target.value) } })}
                />
              </Field>
            </div>

            <Field label={t('admin.discounts.description')}>
              <TextArea
                rows={2}
                maxLength={200}
                value={editing.form.description}
                onChange={(event) => setEditing({ ...editing, form: { ...editing.form, description: event.target.value } })}
                placeholder={t('admin.discounts.descriptionPlaceholder')}
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={t('admin.discounts.startsAt')}>
                <TextInput
                  type="date"
                  value={editing.form.startsAt}
                  onChange={(event) => setEditing({ ...editing, form: { ...editing.form, startsAt: event.target.value } })}
                />
              </Field>
              <Field label={t('admin.discounts.expiresAt')}>
                <TextInput
                  type="date"
                  value={editing.form.expiresAt}
                  onChange={(event) => setEditing({ ...editing, form: { ...editing.form, expiresAt: event.target.value } })}
                />
              </Field>
              <Field label={t('admin.discounts.maxUses')}>
                <TextInput
                  type="number"
                  min={1}
                  placeholder={t('admin.discounts.maxUsesPlaceholder')}
                  value={editing.form.maxUses}
                  onChange={(event) => setEditing({ ...editing, form: { ...editing.form, maxUses: event.target.value } })}
                />
              </Field>
            </div>

            <label className="flex items-center gap-2 text-sm font-bold text-navy">
              <input
                type="checkbox"
                checked={editing.form.isActive}
                onChange={(event) => setEditing({ ...editing, form: { ...editing.form, isActive: event.target.checked } })}
              />
              {t('admin.discounts.activeNow')}
            </label>

            {error && <Alert kind="error">{error}</Alert>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
              <Button type="submit" loading={save.isPending}>{t('admin.discounts.save')}</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
