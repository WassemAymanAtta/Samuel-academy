import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock3, CreditCard, Package, XCircle } from 'lucide-react';
import { usePublicConfig } from '../../hooks/usePublicConfig';
import { ApiError, api, queryKeys } from '../../lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, Modal, PageHeader, Select, Spinner, TextArea, TextInput, formatDate, formatMoney } from '../../components/ui';
import { useI18n } from '../../i18n';

interface Product {
  id: string; name: string; description: string | null; type: string; priceCents: number; durationDays: number | null;
  subject?: { name: string } | null; course?: { title: string } | null; unit?: { title: string } | null; lesson?: { title: string } | null; exam?: { title: string } | null;
}
interface Payment {
  id: string; amountCents: number; method: string; reference: string; note: string | null; status: string; createdAt: string;
  discountCode: string | null; discountCents: number;
  product: Product; accessGrant: { id: string; expiresAt: string | null } | null;
}
interface AppliedDiscount { code: string; percent: number; discountCents: number; totalCents: number; originalCents: number }
interface Grant { id: string; product: Product; grantedAt: string; expiresAt: string | null }

export default function Purchases() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Product | null>(null);
  const [method, setMethod] = useState<'INSTAPAY' | 'EWALLET'>('INSTAPAY');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [discountCode, setDiscountCode] = useState('');
  const [discount, setDiscount] = useState<AppliedDiscount | null>(null);
  const [discountLoading, setDiscountLoading] = useState(false);
  const [discountError, setDiscountError] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const products = useQuery({ queryKey: queryKeys.products, queryFn: () => api.get<{ products: Product[] }>('/api/products') });
  const payments = useQuery({ queryKey: queryKeys.payments, queryFn: () => api.get<{ payments: Payment[] }>('/api/me/payments') });
  const config = usePublicConfig();
  const access = useQuery({ queryKey: ['my-access'], queryFn: () => api.get<{ grants: Grant[] }>('/api/student/me/access') });

  const typeLabels: Record<string, string> = { MONTHLY: t('student.monthly'), TERM: t('student.term'), UNIT: t('student.unit'), LESSON: t('student.lesson'), EXAM_PACKAGE: t('student.examPackage') };
  const statusLabels: Record<string, string> = { PENDING: t('student.underReview'), APPROVED: t('admin.approved'), REJECTED: t('admin.rejected') };
  const methodLabels: Record<string, string> = { INSTAPAY: t('student.instapay'), EWALLET: t('student.ewallet') };

  useEffect(() => {
    const wanted = searchParams.get('product');
    if (!wanted || selected || !products.data?.products) return;
    const match = products.data.products.find((p) => p.id === wanted);
    if (match) {
      open(match);
      const next = new URLSearchParams(searchParams);
      next.delete('product');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, products.data, selected]);

  const submit = useMutation({
    mutationFn: () => api.post('/api/payments', { productId: selected!.id, method, reference, note: note || undefined, discountCode: discount?.code }),
    onSuccess: () => {
      setSuccess(t('student.paymentSubmitted'));
      setError(''); setSelected(null); setReference(''); setNote(''); setDiscount(null); setDiscountCode(''); setDiscountError('');
      queryClient.invalidateQueries({ queryKey: queryKeys.payments });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      queryClient.invalidateQueries({ queryKey: ['my-access'] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : t('student.submitFailed')),
  });

  async function applyDiscount() {
    if (!selected || !discountCode.trim()) return;
    setDiscountLoading(true);
    setDiscountError('');
    try {
      const result = await api.post<{ discount: AppliedDiscount }>('/api/discounts/validate', { code: discountCode.trim(), productId: selected.id });
      setDiscount(result.discount);
    } catch (err) {
      setDiscount(null);
      setDiscountError(err instanceof ApiError ? err.message : t('student.discountFailed'));
    } finally {
      setDiscountLoading(false);
    }
  }

  function open(product: Product) {
    setSelected(product); setError(''); setSuccess(''); setReference(''); setNote('');
    setDiscount(null); setDiscountCode(''); setDiscountError('');
  }

  function send(event: FormEvent) {
    event.preventDefault();
    if (!selected || submit.isPending) return;
    submit.mutate();
  }

  if (products.isLoading || payments.isLoading) return <Spinner />;

  const scopeLabel = (product: Product) => product.subject?.name ?? product.course?.title ?? product.unit?.title ?? product.lesson?.title ?? product.exam?.title ?? t('common.general');

  return (
    <div className="animate-fade-up">
      <PageHeader title={t('student.purchasesTitle')} subtitle={t('student.paymentsSubtitle')} />

      {success && <div className="mb-5"><Alert kind="success">{success}</Alert></div>}
      {config.data?.demoMode && (
        <div className="mb-6"><Alert kind="warning">{t('student.demoPaymentNote')}</Alert></div>
      )}

      <div className="grid gap-7 xl:grid-cols-3">
        <section className="xl:col-span-2">
          <h2 className="mb-4 flex items-center gap-2 text-lg font-extrabold text-navy"><Package className="h-5 w-5 text-teal" /> {t('student.availableProducts')}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {(products.data?.products ?? []).map((product, index) => (
              <Card key={product.id} className={`flex h-full flex-col p-5 ${index === 0 ? 'ring-2 ring-gold' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <Badge tone={index === 0 ? 'gold' : 'navy'}>{typeLabels[product.type] ?? product.type}</Badge>
                  {index === 0 && <Badge tone="gold">{t('student.recommended')}</Badge>}
                </div>
                <h3 className="mt-4 font-extrabold text-navy">{product.name}</h3>
                <p className="mt-1 text-xs text-muted">{product.description}</p>
                <p className="mt-2 text-xs font-bold text-teal-dark">{scopeLabel(product)}</p>
                <div className="mt-auto pt-5">
                  <div className="flex items-end justify-between gap-2">
                    <div><p className="text-2xl font-extrabold text-navy">{formatMoney(product.priceCents)}</p><p className="text-[11px] text-muted">{product.durationDays ? t('student.durationDays').replace('{n}', String(product.durationDays)) : t('student.lifetime')}</p></div>
                    <Button size="sm" onClick={() => open(product)}>{t('student.subscribeNow')}</Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
          {(products.data?.products ?? []).length === 0 && <EmptyState title={t('student.noProducts')} />}
        </section>

        <div className="space-y-7">
          <section>
            <h2 className="mb-4 flex items-center gap-2 text-lg font-extrabold text-navy"><CreditCard className="h-5 w-5 text-teal" /> {t('student.yourPayments')}</h2>
            <Card className="divide-y divide-slate-100">
              {(payments.data?.payments ?? []).length === 0 && <p className="p-5 text-sm text-muted">{t('student.noPaymentsYet')}</p>}
              {(payments.data?.payments ?? []).map((payment) => (
                <div key={payment.id} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-bold text-navy">{payment.product.name}</p>
                    <Badge tone={payment.status === 'APPROVED' ? 'teal' : payment.status === 'REJECTED' ? 'rose' : 'gold'}>{statusLabels[payment.status] ?? payment.status}</Badge>
                  </div>
                  <div className="mt-2 space-y-1 text-xs text-muted">
                    <p>{formatMoney(payment.amountCents)} • {methodLabels[payment.method] ?? payment.method}</p>
                    {payment.discountCode && <p className="font-bold text-teal-dark">{t('student.discount').replace('{code}', payment.discountCode).replace('{amount}', formatMoney(payment.discountCents))}</p>}
                    <p className="code-ltr">Ref: {payment.reference}</p>
                    <p>{formatDate(payment.createdAt)}</p>
                    {payment.accessGrant && <p className="font-bold text-teal-dark">{t('student.accessActivated').replace('{until}', payment.accessGrant.expiresAt ? t('student.until').replace('{date}', formatDate(payment.accessGrant.expiresAt)) : t('student.lifetimeAccess'))}</p>}
                  </div>
                </div>
              ))}
            </Card>
          </section>

          <section>
            <h2 className="mb-4 text-lg font-extrabold text-navy">{t('student.activeGrants')}</h2>
            <Card className="divide-y divide-slate-100">
              {(access.data?.grants ?? []).length === 0 && <p className="p-5 text-sm text-muted">{t('student.noGrants')}</p>}
              {(access.data?.grants ?? []).map((grant) => (
                <div key={grant.id} className="flex items-center justify-between gap-3 p-4">
                  <div><p className="text-sm font-bold text-navy">{grant.product.name}</p><p className="text-xs text-muted">{formatDate(grant.grantedAt)}</p></div>
                  <Badge tone={grant.expiresAt ? 'navy' : 'teal'}>{grant.expiresAt ? `${t('common.until')} ${formatDate(grant.expiresAt)}` : t('student.permanent')}</Badge>
                </div>
              ))}
            </Card>
          </section>
        </div>
      </div>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={t('student.submitPayment')}>
        {selected && (
          <form onSubmit={send} className="space-y-5">
            <div className="rounded-xl bg-canvas p-4">
              <div className="flex items-center justify-between">
                <p className="font-extrabold text-navy">{selected.name}</p>
                <div className="text-left">
                  {discount && <p className="text-xs text-muted line-through">{formatMoney(discount.originalCents)}</p>}
                  <p className="text-lg font-extrabold text-teal-dark">{formatMoney(discount ? discount.totalCents : selected.priceCents)}</p>
                </div>
              </div>
              <p className="mt-1 text-xs text-muted">{selected.durationDays ? t('student.durationLabel').replace('{n}', String(selected.durationDays)) : t('student.lifetimeLabel')}</p>
              {discount && <p className="mt-2 text-xs font-bold text-teal-dark">{t('student.discount').replace('{code}', discount.code).replace('{amount}', formatMoney(discount.discountCents))} ({discount.percent}%)</p>}
            </div>

            <Field label={t('student.discountCode')}>
              <div className="flex gap-2">
                <TextInput dir="ltr" maxLength={30} className="code-ltr text-left uppercase" value={discountCode} onChange={(event) => { setDiscountCode(event.target.value); setDiscount(null); setDiscountError(''); }} placeholder="BAC2026" />
                <Button type="button" variant="outline" loading={discountLoading} disabled={!discountCode.trim()} onClick={() => void applyDiscount()}>{t('student.apply')}</Button>
              </div>
              {discountError && <p className="mt-1 text-xs font-bold text-rose-600">{discountError}</p>}
            </Field>

            {config.data?.demoMode && (
              <Alert kind="warning">
                <p className="font-extrabold">{t('student.paymentDetailsDemo')}</p>
                <p className="code-ltr mt-1 text-xs">{method === 'INSTAPAY' ? config.data.paymentDetails.instapay : config.data.paymentDetails.ewallet}</p>
                <p className="mt-2 text-xs">{t('student.demoNote')}</p>
              </Alert>
            )}

            <Field label={t('student.paymentMethod')}>
              <Select value={method} onChange={(e) => setMethod(e.target.value as 'INSTAPAY' | 'EWALLET')}>
                <option value="INSTAPAY">{t('student.instapay')}</option>
                <option value="EWALLET">{t('student.ewallet')}</option>
              </Select>
            </Field>
            <Field label={t('student.referenceNumber')} hint={t('student.refPlaceholder')}>
              <TextInput required minLength={3} maxLength={100} dir="ltr" className="code-ltr text-left" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="DEMO-REF-12345" />
            </Field>
            <Field label={t('student.noteOptional')}>
              <TextArea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('student.notePlaceholder')} />
            </Field>

            {error && <Alert kind="error">{error}</Alert>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setSelected(null)}>{t('common.cancel')}</Button>
              <Button type="submit" loading={submit.isPending}>{t('student.submitRequest')}</Button>
            </div>
          </form>
        )}
      </Modal>

      <div className="mt-8 grid gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-3 rounded-xl bg-white p-4 text-xs text-muted"><Clock3 className="h-5 w-5 text-gold" /> {t('student.manualReview')}</div>
        <div className="flex items-center gap-3 rounded-xl bg-white p-4 text-xs text-muted"><CheckCircle2 className="h-5 w-5 text-teal" /> {t('student.afterApproval')}</div>
        <div className="flex items-center gap-3 rounded-xl bg-white p-4 text-xs text-muted"><XCircle className="h-5 w-5 text-rose-500" /> {t('student.rejectNote')}</div>
      </div>
    </div>
  );
}
