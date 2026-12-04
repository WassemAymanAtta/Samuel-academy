import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgePercent, Pencil, Plus, Trash2 } from 'lucide-react';
import { ApiError, api, queryKeys } from '../../lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, Modal, PageHeader, Spinner, TextArea, TextInput, formatDate } from '../../components/ui';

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
      setNotice('تم حفظ كود الخصم.');
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'تعذّر حفظ كود الخصم'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/admin/discounts/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.adminDiscounts });
      setNotice('تم حذف كود الخصم.');
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'تعذّر حذف الكود'),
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
        title="الخصومات والأكواد"
        subtitle="أنشئ كود خصم بنسبة مئوية، وحدّد مدة صلاحيته وعدد مرات استخدامه"
        action={<Button onClick={() => open()}><Plus className="h-4 w-4" /> كود خصم جديد</Button>}
      />

      {notice && <div className="mb-5"><Alert kind="success">{notice}</Alert></div>}
      {error && !editing && <div className="mb-5"><Alert kind="error">{error}</Alert></div>}

      <Card className="min-w-0 overflow-hidden">
        {(list.data?.discounts ?? []).length === 0 && (
          <EmptyState icon={<BadgePercent />} title="لا توجد أكواد خصم" description="أنشئ كودًا مثل BAC2026 بخصم 20% وشاركه مع الطلاب." />
        )}
        <div className="max-w-full overflow-x-auto">
          <table className="w-full min-w-[820px] text-right text-sm">
            <thead className="bg-slate-50 text-xs font-extrabold text-muted">
              <tr>
                <th className="p-4">الكود</th>
                <th className="p-4">الخصم</th>
                <th className="p-4">الاستخدام</th>
                <th className="p-4">الصلاحية</th>
                <th className="p-4">الحالة</th>
                <th className="p-4">إجراءات</th>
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
                    {discount.maxUses ? ` / ${discount.maxUses}` : ' مرة'}
                  </td>
                  <td className="p-4 text-xs text-muted">
                    {discount.startsAt ? `من ${formatDate(discount.startsAt)}` : 'يبدأ فورًا'}
                    {discount.expiresAt ? ` حتى ${formatDate(discount.expiresAt)}` : ' · بلا انتهاء'}
                  </td>
                  <td className="p-4">
                    <Badge tone={discount.isActive ? 'teal' : 'slate'}>{discount.isActive ? 'مفعّل' : 'موقوف'}</Badge>
                  </td>
                  <td className="p-4">
                    <div className="flex items-center gap-3">
                      <button onClick={() => open(discount)} className="text-xs font-extrabold text-teal-dark hover:underline">
                        <Pencil className="ml-1 inline h-3.5 w-3.5" /> تعديل
                      </button>
                      <button
                        onClick={() => {
                          if (confirm(`حذف كود ${discount.code}؟ الطلبات القديمة تبقى كما هي.`)) remove.mutate(discount.id);
                        }}
                        className="text-xs font-extrabold text-rose-600 hover:underline"
                      >
                        <Trash2 className="ml-1 inline h-3.5 w-3.5" /> حذف
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'تعديل كود الخصم' : 'كود خصم جديد'}>
        {editing && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              save.mutate({ form: editing.form, id: editing.id });
            }}
            className="space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="الكود" hint="حروف إنجليزية وأرقام فقط، مثل: BAC2026">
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
              <Field label="نسبة الخصم %">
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

            <Field label="وصف (اختياري)">
              <TextArea
                rows={2}
                maxLength={200}
                value={editing.form.description}
                onChange={(event) => setEditing({ ...editing, form: { ...editing.form, description: event.target.value } })}
                placeholder="خصم طلاب البكالوريا"
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="يبدأ في (اختياري)">
                <TextInput
                  type="date"
                  value={editing.form.startsAt}
                  onChange={(event) => setEditing({ ...editing, form: { ...editing.form, startsAt: event.target.value } })}
                />
              </Field>
              <Field label="ينتهي في (اختياري)">
                <TextInput
                  type="date"
                  value={editing.form.expiresAt}
                  onChange={(event) => setEditing({ ...editing, form: { ...editing.form, expiresAt: event.target.value } })}
                />
              </Field>
              <Field label="أقصى عدد استخدامات">
                <TextInput
                  type="number"
                  min={1}
                  placeholder="بلا حد"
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
              مفعّل الآن
            </label>

            {error && <Alert kind="error">{error}</Alert>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>إلغاء</Button>
              <Button type="submit" loading={save.isPending}>حفظ الكود</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
