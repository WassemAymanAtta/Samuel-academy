import { useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, PageHeader, Spinner, TextInput } from '../../components/ui';
import { errorMessage, useAuth } from '../../context/AuthContext';

const statusLabels: Record<string, string> = {
  PENDING: 'قيد المراجعة',
  ACTIVE: 'مفعل',
  REJECTED: 'مرفوض',
};

export default function StudentProfile() {
  const { user, changePassword } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    if (savingPassword) return;
    if (newPassword !== confirmPassword) {
      setPasswordError('كلمة المرور وتؤكدها غير متطابقتين');
      setSuccessMessage('');
      return;
    }
    setSavingPassword(true);
    setPasswordError('');
    setSuccessMessage('');
    try {
      const updated = await changePassword({ currentPassword, newPassword, confirmPassword });
      setSuccessMessage('تم تحديث كلمة المرور بنجاح');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      void updated;
    } catch (error) {
      setPasswordError(errorMessage(error));
    } finally {
      setSavingPassword(false);
    }
  }

  if (!user) return <Spinner />;

  return (
    <div className="animate-fade-up">
      <PageHeader title="الملف الشخصي" subtitle="عرض بيانات حسابك وتحديث كلمة المرور" />

      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="p-6">
          <h2 className="mb-5 text-lg font-extrabold text-navy">بيانات الحساب</h2>
          <div className="space-y-4">
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs font-bold text-muted">الاسم</p>
              <p className="mt-1 font-extrabold text-navy">{user.name}</p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs font-bold text-muted">البريد الإلكتروني</p>
              <p className="mt-1 font-extrabold text-navy">{user.email}</p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs font-bold text-muted">رقم الجوال</p>
              <p className="mt-1 font-extrabold text-navy">{user.phone ?? '—'}</p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs font-bold text-muted">الحالة</p>
              <p className="mt-1 font-extrabold text-navy">{statusLabels[user.status] ?? user.status}</p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs font-bold text-muted">الدور</p>
              <p className="mt-1 font-extrabold text-navy">{user.role === 'ADMIN' ? 'مدير' : 'طالب'}</p>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="mb-5 text-lg font-extrabold text-navy">تغيير كلمة المرور</h2>
          {passwordError && <div className="mb-5"><Alert kind="error">{passwordError}</Alert></div>}
          {successMessage && <div className="mb-5"><Alert kind="success">{successMessage}</Alert></div>}
          <form onSubmit={submitPassword} className="space-y-5">
            <Field label="كلمة المرور الحالية">
              <TextInput
                type="password"
                required
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                autoComplete="current-password"
                dir="ltr"
                className="code-ltr text-left"
              />
            </Field>
            <Field label="كلمة المرور الجديدة">
              <TextInput
                type="password"
                required
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                autoComplete="new-password"
                dir="ltr"
                className="code-ltr text-left"
              />
            </Field>
            <Field label="تأكيد كلمة المرور الجديدة">
              <TextInput
                type="password"
                required
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
                dir="ltr"
                className="code-ltr text-left"
              />
            </Field>
            <Button type="submit" loading={savingPassword}>تحديث كلمة المرور</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
