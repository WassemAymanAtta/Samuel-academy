import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { GoogleAuthButton } from '../components/GoogleAuthButton';
import { Alert, Button, Card, Field, TextInput } from '../components/ui';
import { Reveal } from '../components/motion';
import { errorMessage, useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';

export default function Register() {
  const { register, loginWithGoogle } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [pendingMessage, setPendingMessage] = useState('');

  function update(key: keyof typeof form, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (form.password !== form.confirm) return setError(t('auth.passwordMismatch'));
    setLoading(true);
    try {
      await register({ name: form.name, email: form.email, password: form.password, phone: form.phone || undefined });
      setPending(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function googleSignUp(credential: string) {
    if (loading) return;
    setError('');
    setLoading(true);
    try {
      const result = await loginWithGoogle(credential) as any;
      if (result?.token) {
        navigate('/app', { replace: true });
        return;
      }
      if (result?.pending) {
        setPendingMessage(result.message ?? '');
        setPending(true);
        return;
      }
      if (result?.role === 'ADMIN') navigate('/admin', { replace: true });
      else navigate('/app', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto grid min-h-[calc(100vh-8rem)] max-w-6xl items-center gap-10 px-5 py-12 md:grid-cols-2 md:px-9">
      <Reveal className="hidden md:block">
        <Logo />
        <h1 className="mt-10 text-3xl font-extrabold leading-snug text-navy">{t('auth.registerTitle')}</h1>
        <p className="mt-4 max-w-md text-sm leading-loose text-muted">{t('auth.registerSubtitle')}</p>
        <ul className="mt-8 space-y-3 text-sm font-bold text-slate-600">
          <li>✓ {t('landing.feature1Desc')}</li><li>✓ {t('landing.feature2Desc')}</li><li>✓ {t('landing.feature3Desc')}</li>
        </ul>
      </Reveal>
      <Reveal delay={0.08}>
      <Card className="p-7 md:p-9">
        <div className="mb-7 text-center md:hidden"><Logo /></div>
        <h2 className="text-2xl font-extrabold text-navy">{t('auth.createAccount')}</h2>
        <p className="mt-1 text-sm text-muted">{t('auth.registerSubtitle')}</p>
        {pending ? (
          <div className="mt-7 space-y-4">
            <Alert kind="success">
              {pendingMessage || t('auth.pendingNotice')}
            </Alert>
            <p className="text-center text-sm text-muted">{t('auth.pendingNotice')}</p>
            <Link to="/login" className="block"><Button className="w-full">{t('common.backToLogin')}</Button></Link>
          </div>
        ) : (
          <>
            {error && <div className="mt-5"><Alert kind="error">{error}</Alert></div>}
            <form className="mt-6 space-y-4" onSubmit={submit}>
              <Field label={t('common.name')}><TextInput required value={form.name} onChange={(e) => update('name', e.target.value)} placeholder={t('auth.fullNamePlaceholder')} /></Field>
              <Field label={t('common.email')}><TextInput required type="email" dir="ltr" className="text-left" value={form.email} onChange={(e) => update('email', e.target.value)} placeholder={t('auth.emailPlaceholder')} /></Field>
              <Field label={t('common.phone')}><TextInput dir="ltr" className="text-left" value={form.phone} onChange={(e) => update('phone', e.target.value)} placeholder="01xxxxxxxxx" /></Field>
              <Field label={t('common.password')}><TextInput required type="password" dir="ltr" className="text-left" value={form.password} onChange={(e) => update('password', e.target.value)} placeholder="••••••••" /></Field>
              <Field label={t('common.confirmPassword')}><TextInput required type="password" dir="ltr" className="text-left" value={form.confirm} onChange={(e) => update('confirm', e.target.value)} placeholder="••••••••" /></Field>
              <Button type="submit" className="w-full" loading={loading}>{t('auth.createAccountBtn')}</Button>
            </form>
            <div className="mt-5">
              <div className="mb-4 flex items-center gap-3 text-[11px] font-bold text-muted"><span className="h-px flex-1 bg-line" /><span>{t('common.or')}</span><span className="h-px flex-1 bg-line" /></div>
              <GoogleAuthButton disabled={loading} onCredential={googleSignUp} />
            </div>
            <p className="mt-6 text-center text-sm text-muted">{t('auth.haveAccount')} <Link to="/login" className="font-bold text-teal-dark hover:underline">{t('common.login')}</Link></p>
          </>
        )}
      </Card>
      </Reveal>
    </div>
  );
}
