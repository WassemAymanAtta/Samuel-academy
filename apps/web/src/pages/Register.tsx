import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, LockKeyhole, Mail, User } from 'lucide-react';
import { Logo } from '../components/Logo';
import { GoogleAuthButton } from '../components/GoogleAuthButton';
import { Alert, Button, Card, Field, TextInput } from '../components/ui';
import { errorMessage, useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';

export default function Register() {
  const { register, loginWithGoogle } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirmPassword) { setError(t('auth.passwordMismatch')); return; }
    setBusy(true);
    setError('');
    try {
      const user = await register(name, email, password);
      navigate(user.role === 'ADMIN' ? '/admin' : '/app', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function onGoogle(idToken: string) {
    setBusy(true);
    setError('');
    try {
      const user = await loginWithGoogle(idToken);
      navigate(user.role === 'ADMIN' ? '/admin' : '/app', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-navy px-4 py-8 sm:px-6 sm:py-10">
      <div className="mx-auto grid w-full max-w-5xl items-center gap-8 lg:grid-cols-2 lg:gap-10">
        <div className="hidden text-white lg:block">
          <Logo className="mb-10" />
          <p className="text-sm font-bold uppercase tracking-widest text-gold">Samuel Academy</p>
          <h1 className="mt-3 text-5xl font-extrabold leading-tight">{t('auth.registerTitle')}</h1>
          <p className="mt-4 max-w-md text-base leading-relaxed text-slate-300">{t('auth.registerSubtitle')}</p>
          <div className="mt-10 rounded-3xl border border-white/10 bg-white/5 p-5 text-sm leading-relaxed text-slate-200">
            <p className="font-bold text-white">{t('auth.pendingNotice')}</p>
          </div>
        </div>

        <Card className="mx-auto w-full max-w-md p-6 sm:p-8">
          <div className="mb-6 flex justify-center lg:hidden"><Logo compact /></div>
          <h2 className="text-2xl font-extrabold text-navy">{t('auth.createAccount')}</h2>
          <p className="mt-1 text-sm text-muted">{t('auth.registerSubtitle')}</p>

          {error && <Alert tone="error" className="mt-4">{error}</Alert>}

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <Field label={t('auth.fullName')}>
              <div className="relative">
                <User className="absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
                <TextInput required value={name} onChange={(e) => setName(e.target.value)} className="!pr-10" placeholder={t('auth.fullNamePlaceholder')} />
              </div>
            </Field>
            <Field label={t('common.email')}>
              <div className="relative">
                <Mail className="absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
                <TextInput required dir="ltr" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="!pr-10 text-left" placeholder={t('auth.emailPlaceholder')} />
              </div>
            </Field>
            <Field label={t('common.password')}>
              <div className="relative">
                <LockKeyhole className="absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
                <TextInput required dir="ltr" type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} className="!px-10 text-left" placeholder={t('auth.passwordPlaceholder')} />
                <button type="button" onClick={() => setShow(!show)} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted">
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </Field>
            <Field label={t('auth.confirmPassword')}>
              <div className="relative">
                <LockKeyhole className="absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
                <TextInput required dir="ltr" type={show ? 'text' : 'password'} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="!pr-10 text-left" placeholder={t('auth.passwordPlaceholder')} />
              </div>
            </Field>
            <Button type="submit" loading={busy} className="w-full">{t('common.register')}</Button>
          </form>

          <div className="mt-5">
            <div className="mb-4 flex items-center gap-3 text-[11px] font-bold text-muted">
              <span className="h-px flex-1 bg-line" />
              <span>{t('common.or')}</span>
              <span className="h-px flex-1 bg-line" />
            </div>
            <GoogleAuthButton disabled={busy} onCredential={onGoogle} onError={(message) => setError(message)} />
          </div>

          <p className="mt-6 text-center text-sm text-muted">
            {t('auth.haveAccount')}{' '}
            <Link to="/login" className="font-bold text-teal-dark hover:underline">{t('common.login')}</Link>
          </p>
          <Link to="/" className="mt-4 flex items-center justify-center gap-1 text-xs font-bold text-muted hover:text-navy">
            <ArrowLeft className="h-3.5 w-3.5" /> {t('error.goHome')}
          </Link>
        </Card>
      </div>
    </div>
  );
}
