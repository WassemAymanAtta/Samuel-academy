import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react';
import { Logo } from '../components/Logo';
import { GoogleAuthButton } from '../components/GoogleAuthButton';
import { Alert, Button, Card, Field, TextInput } from '../components/ui';
import { Reveal } from '../components/motion';
import { errorMessage, useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';

export default function Login() {
  const { login, loginWithGoogle } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Protected passes `from` as a plain path string; only same-app paths are
  // accepted so a crafted state cannot redirect off-site.
  const fromState = (location.state as { from?: unknown } | null)?.from;
  const from = typeof fromState === 'string' && fromState.startsWith('/') ? fromState : undefined;
  const pending = searchParams.get('pending') === '1';

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const user = await login(email, password);
      navigate(from ?? (user.role === 'ADMIN' ? '/admin' : '/app'), { replace: true });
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
      const result = await loginWithGoogle(idToken) as any;
      if (result?.pending) { navigate('/login?pending=1', { replace: true, state: location.state }); return; }
      const role = result?.role ?? result?.user?.role;
      navigate(from ?? (role === 'ADMIN' ? '/admin' : '/app'), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-navy px-4 py-8 sm:px-6 sm:py-10">
      <div className="mx-auto grid w-full max-w-5xl items-center gap-8 lg:grid-cols-2 lg:gap-10">
        <Reveal className="hidden text-white lg:block">
          <div className="mb-10"><Logo /></div>
          <p className="text-sm font-bold uppercase tracking-widest text-gold">Samuel Academy</p>
          <h1 className="mt-3 text-5xl font-extrabold leading-tight">{t('auth.welcomeBack')}</h1>
          <p className="mt-4 max-w-md text-base leading-relaxed text-slate-300">{t('auth.loginSubtitle')}</p>
          <div className="mt-10 rounded-3xl border border-white/10 bg-white/5 p-5 text-sm leading-relaxed text-slate-200">
            <p className="font-bold text-white">{t('auth.pendingNotice')}</p>
          </div>
        </Reveal>

        <Reveal delay={0.08} className="mx-auto w-full max-w-md">
        <Card className="w-full p-6 sm:p-8">
          <div className="mb-6 flex justify-center lg:hidden"><Logo compact /></div>
          <h2 className="text-2xl font-extrabold text-navy">{t('auth.loginTitle')}</h2>
          <p className="mt-1 text-sm text-muted">{t('auth.loginSubtitle')}</p>

          {error && <div className="mt-4"><Alert kind="error">{error}</Alert></div>}
          {pending && !error && <div className="mt-4"><Alert kind="info">{t('auth.pendingNotice')}</Alert></div>}

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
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
            <Button type="submit" loading={busy} className="w-full">{t('common.login')}</Button>
          </form>

          <div className="mt-5">
            <div className="mb-4 flex items-center gap-3 text-[11px] font-bold text-muted">
              <span className="h-px flex-1 bg-line" />
              <span>{t('common.or')}</span>
              <span className="h-px flex-1 bg-line" />
            </div>
            <GoogleAuthButton
              disabled={busy}
              onCredential={onGoogle}
            />
          </div>

          <p className="mt-6 text-center text-sm text-muted">
            {t('auth.noAccount')}{' '}
            <Link to="/register" className="font-bold text-teal-dark hover:underline">{t('auth.createAccount')}</Link>
          </p>
          <Link to="/" className="mt-4 flex items-center justify-center gap-1 text-xs font-bold text-muted hover:text-navy">
            <ArrowLeft className="h-3.5 w-3.5" /> {t('error.goHome')}
          </Link>
        </Card>
        </Reveal>
      </div>
    </div>
  );
}
