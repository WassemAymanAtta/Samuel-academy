import { Link } from 'react-router-dom';
import { ArrowLeft, BadgeCheck, BookOpen, CheckCircle2, ClipboardCheck, Code2, GraduationCap, PlayCircle, Sparkles, Wallet } from 'lucide-react';
import { Logo } from '../components/Logo';
import { Badge, Button, Card } from '../components/ui';
import { Reveal, StaggerGroup, StaggerItem } from '../components/motion';
import { useAuth } from '../context/AuthContext';
import { ThemeToggle } from '../context/ThemeContext';
import { LanguageToggle } from '../context/LanguageContext';
import { useI18n } from '../i18n';

export default function Landing() {
  const { user } = useAuth();
  const { t } = useI18n();

  const features = [
    { icon: BookOpen, title: t('landing.feature1Title'), text: t('landing.feature1Text') },
    { icon: PlayCircle, title: t('landing.feature2Title'), text: t('landing.feature2Text') },
    { icon: ClipboardCheck, title: t('landing.feature3Title'), text: t('landing.feature3Text') },
    { icon: Wallet, title: t('landing.feature4Title'), text: t('landing.feature4Text') },
  ];

  const steps = [
    { num: '1', title: t('landing.step1'), text: t('landing.step1Text') },
    { num: '2', title: t('landing.step2'), text: t('landing.step2Text') },
    { num: '3', title: t('landing.step3'), text: t('landing.step3Text') },
  ];

  return (
    <div className="min-h-screen bg-canvas">
      <header className="sticky top-0 z-30 border-b border-slate-100/80 bg-white/90 backdrop-blur dark:border-white/10 dark:bg-surface">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <Logo />
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <ThemeToggle />
            {user ? (
              <Link to={user.role === 'ADMIN' ? '/admin' : '/app'}>
                <Button size="sm">{t('nav.dashboard')} <ArrowLeft className="h-4 w-4" /></Button>
              </Link>
            ) : (
              <>
                <Link to="/login" className="hidden text-sm font-bold text-navy hover:text-teal-dark sm:block dark:text-slate-200 dark:hover:text-teal">{t('common.login')}</Link>
                <Link to="/register"><Button size="sm">{t('landing.startNow')}</Button></Link>
              </>
            )}
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden bg-navy px-4 py-16 text-white sm:px-6 sm:py-24">
        <div className="absolute inset-0 opacity-20" style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, rgba(255,255,255,.35) 1px, transparent 0)', backgroundSize: '28px 28px' }} />
        <div className="relative mx-auto grid max-w-7xl items-center gap-10 lg:grid-cols-2">
          <StaggerGroup>
            <StaggerItem><Badge tone="gold" className="mb-4"><Sparkles className="h-3.5 w-3.5" /> {t('landing.badge')}</Badge></StaggerItem>
            <StaggerItem>
              <h1 className="text-4xl font-extrabold leading-tight sm:text-5xl lg:text-6xl">
                {t('landing.heroTitle').split(' ').slice(0, 2).join(' ')} <span className="text-gold">{t('landing.heroTitle').split(' ').slice(2).join(' ')}</span>
              </h1>
            </StaggerItem>
            <StaggerItem><p className="mt-5 max-w-xl text-base leading-relaxed text-slate-200 sm:text-lg">{t('landing.heroSubtitle')}</p></StaggerItem>
            <StaggerItem>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link to="/register"><Button size="md">{t('landing.startNow')} <ArrowLeft className="h-5 w-5" /></Button></Link>
                <Link to="/login"><Button size="md" variant="onDark">{t('landing.browseCourses')}</Button></Link>
              </div>
            </StaggerItem>
            <StaggerItem>
              <div className="mt-8 flex flex-wrap gap-6 text-sm text-slate-200">
                <span className="flex items-center gap-2"><BadgeCheck className="h-4 w-4 text-gold" /> {t('landing.feature1Title')}</span>
                <span className="flex items-center gap-2"><BadgeCheck className="h-4 w-4 text-gold" /> {t('landing.feature3Title')}</span>
              </div>
            </StaggerItem>
          </StaggerGroup>

          <Reveal delay={0.15} y={20}>
            <div className="rounded-3xl border border-white/10 bg-white/5 p-5 shadow-2xl backdrop-blur">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal text-white"><Code2 className="h-5 w-5" /></div>
                  <div>
                    <p className="text-sm font-bold">Computer Science</p>
                    <p className="text-xs text-slate-300">{t('landing.badge')}</p>
                  </div>
                </div>
                <Badge tone="gold">NEW</Badge>
              </div>
              <div className="space-y-3">
                {[t('landing.feature1Title'), t('landing.feature2Title'), t('landing.feature3Title')].map((name, index) => (
                  <div key={name} className="flex items-center gap-3 rounded-2xl bg-white/5 px-4 py-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gold/20 text-sm font-extrabold text-gold">{index + 1}</div>
                    <div className="flex-1">
                      <p className="text-sm font-bold">{name}</p>
                      <p className="text-[11px] text-slate-300">Video + PDF + Quiz</p>
                    </div>
                    {index === 0 ? <CheckCircle2 className="h-5 w-5 text-green-400" /> : <PlayCircle className="h-5 w-5 text-slate-400" />}
                  </div>
                ))}
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-bold text-teal">{t('landing.features')}</p>
          <h2 className="mt-2 text-3xl font-extrabold text-navy dark:text-white sm:text-4xl">{t('landing.heroTitle')}</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">{t('landing.heroSubtitle')}</p>
        </Reveal>
        <StaggerGroup className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {features.map(({ icon: Icon, title, text }) => (
            <StaggerItem key={title} className="h-full">
              <Card interactive className="h-full p-6 hover:shadow-lift">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-light text-teal"><Icon className="h-6 w-6" /></div>
                <h3 className="text-base font-extrabold text-navy dark:text-white">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{text}</p>
              </Card>
            </StaggerItem>
          ))}
        </StaggerGroup>
      </section>

      <section className="bg-surface py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <Reveal className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-bold text-teal">{t('landing.howTitle')}</p>
            <h2 className="mt-2 text-3xl font-extrabold text-navy dark:text-white">{t('landing.startNow')}</h2>
          </Reveal>
          <StaggerGroup className="mt-10 grid gap-6 md:grid-cols-3">
            {steps.map((step) => (
              <StaggerItem key={step.num} className="h-full">
                <Card className="h-full p-6 text-center">
                  <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-navy text-lg font-extrabold text-white">{step.num}</div>
                  <h3 className="text-base font-extrabold text-navy dark:text-white">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{step.text}</p>
                </Card>
              </StaggerItem>
            ))}
          </StaggerGroup>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <Reveal>
          <div className="rounded-3xl bg-navy px-6 py-10 text-center text-white sm:px-10">
            <GraduationCap className="mx-auto mb-4 h-10 w-10 text-gold" />
            <h2 className="text-3xl font-extrabold">{t('landing.ctaTitle')}</h2>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-slate-200">{t('landing.ctaText')}</p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link to="/register"><Button size="md">{t('landing.createFreeAccount')}</Button></Link>
              <Link to="/login"><Button size="md" variant="onDark">{t('landing.haveAccountLogin')}</Button></Link>
            </div>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
