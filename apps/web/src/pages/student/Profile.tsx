import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, PageHeader, Spinner, TextInput } from '../../components/ui';
import { errorMessage, useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n';

export default function StudentProfile() {
  const { user, changePassword, updateProfile } = useAuth();
  const { t } = useI18n();
  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  useEffect(() => {
    if (user) { setName(user.name); setPhone(user.phone ?? ''); }
  }, [user?.id, user?.name, user?.phone]);

  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    if (savingPassword) return;
    if (newPassword !== confirmPassword) { setPasswordError(t('student.passwordMismatch')); setSuccessMessage(''); return; }
    setSavingPassword(true); setPasswordError(''); setSuccessMessage('');
    try {
      await changePassword({ currentPassword, newPassword, confirmPassword });
      setSuccessMessage(t('student.passwordUpdated'));
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
    } catch (error) { setPasswordError(errorMessage(error)); }
    finally { setSavingPassword(false); }
  }

  async function submitProfile(event: FormEvent) {
    event.preventDefault();
    if (savingProfile) return;
    if (name.trim().length < 2) { setProfileError(t('student.nameTooShort')); setProfileSuccess(''); return; }
    setSavingProfile(true); setProfileError(''); setProfileSuccess('');
    try {
      await updateProfile({ name: name.trim(), phone: phone.trim() || null });
      setProfileSuccess(t('student.profileUpdated'));
    } catch (error) { setProfileError(errorMessage(error)); }
    finally { setSavingProfile(false); }
  }

  if (!user) return <Spinner />;
  const statusLabel = user.status === 'PENDING' ? t('common.pending') : user.status === 'ACTIVE' ? t('common.active') : user.status === 'REJECTED' ? t('common.rejected') : user.status;

  return (
    <div className="animate-fade-up">
      <PageHeader title={t('student.profileTitle')} subtitle={t('student.profileSub')} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="p-6">
          <h2 className="mb-5 text-lg font-extrabold text-navy">{t('student.accountInfo')}</h2>
          {profileError && <div className="mb-5"><Alert kind="error">{profileError}</Alert></div>}
          {profileSuccess && <div className="mb-5"><Alert kind="success">{profileSuccess}</Alert></div>}
          <form onSubmit={submitProfile} className="space-y-5">
            <Field label={t('common.name')}><TextInput required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" dir="auto" /></Field>
            <Field label={t('common.phone')}><TextInput value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" dir="ltr" inputMode="tel" /></Field>
            <Button type="submit" loading={savingProfile}>{t('student.saveChanges')}</Button>
          </form>
          <div className="mt-6 space-y-4">
            <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold text-muted">{t('common.email')}</p><p className="mt-1 font-extrabold text-navy">{user.email}</p></div>
            <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold text-muted">{t('common.status')}</p><p className="mt-1 font-extrabold text-navy">{statusLabel}</p></div>
            <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold text-muted">{t('common.role')}</p><p className="mt-1 font-extrabold text-navy">{user.role === 'ADMIN' ? t('common.admin') : t('common.student')}</p></div>
          </div>
        </Card>
        <Card className="p-6">
          <h2 className="mb-5 text-lg font-extrabold text-navy">{t('student.changePassword')}</h2>
          {passwordError && <div className="mb-5"><Alert kind="error">{passwordError}</Alert></div>}
          {successMessage && <div className="mb-5"><Alert kind="success">{successMessage}</Alert></div>}
          <form onSubmit={submitPassword} className="space-y-5">
            <Field label={t('student.currentPassword')}><TextInput type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" dir="ltr" className="code-ltr text-left" /></Field>
            <Field label={t('student.newPassword')}><TextInput type="password" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" dir="ltr" className="code-ltr text-left" /></Field>
            <Field label={t('student.confirmNewPassword')}><TextInput type="password" required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" dir="ltr" className="code-ltr text-left" /></Field>
            <Button type="submit" loading={savingPassword}>{t('student.updatePassword')}</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
