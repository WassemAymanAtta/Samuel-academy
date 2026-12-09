import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { AnimatePresence, motion, type HTMLMotionProps } from 'motion/react';
import { Loader2, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { DURATION, EASE_OUT, SPRING, TRANSITION, scaleIn } from '../lib/motion';

type ButtonProps = HTMLMotionProps<'button'> & {
  variant?: 'primary' | 'teal' | 'outline' | 'onDark' | 'ghost' | 'danger' | 'gold';
  size?: 'sm' | 'md';
  loading?: boolean;
};

export function Button({ variant = 'primary', size = 'md', loading, className = '', children, disabled, ...props }: ButtonProps) {
  const styles = {
    primary: 'bg-navy text-white hover:bg-navy-light',
    teal: 'bg-teal text-white hover:bg-teal-dark',
    gold: 'bg-gold text-navy hover:bg-amber-400',
    outline: 'border border-line bg-surface text-ink hover:border-teal hover:text-teal-dark',
    onDark: 'border border-white/30 bg-transparent text-white hover:bg-white/10',
    ghost: 'text-ink hover:bg-surface-alt',
    danger: 'bg-rose-600 text-white hover:bg-rose-700',
  }[variant];
  const sizing = size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-5 py-2.5 text-sm';
  return (
    <motion.button
      {...props}
      disabled={disabled || loading}
      whileHover={disabled || loading ? undefined : { y: -1 }}
      whileTap={disabled || loading ? undefined : { scale: 0.97 }}
      transition={SPRING.snappy}
      className={`inline-flex items-center justify-center gap-2 rounded-xl font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${sizing} ${className}`}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children as ReactNode}
    </motion.button>
  );
}

export function Card({ className = '', children, interactive = false }: { className?: string; children: ReactNode; interactive?: boolean }) {
  const classes = `rounded-2xl border border-line bg-surface shadow-card ${className}`;
  if (!interactive) return <div className={classes}>{children}</div>;
  return (
    <motion.div whileHover={{ y: -3 }} transition={SPRING.soft} className={classes}>
      {children}
    </motion.div>
  );
}

export function Badge({ children, tone = 'slate', className = '' }: { children: ReactNode; tone?: 'slate' | 'teal' | 'gold' | 'rose' | 'navy'; className?: string }) {
  const tones = {
    slate: 'bg-surface-alt text-muted',
    teal: 'bg-teal-light text-teal-dark',
    gold: 'bg-gold-light text-amber-800',
    rose: 'bg-rose-50 text-rose-700',
    navy: 'bg-navy/10 text-navy',
  }[tone];
  return <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-bold ${tones} ${className}`}>{children}</span>;
}

export function Spinner({ label }: { label?: string }) {
  const { t } = useI18n();
  const text = label ?? t('common.loading');
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-muted">
      <Loader2 className="h-7 w-7 animate-spin text-teal" />
      <span className="text-sm">{text}</span>
    </div>
  );
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={scaleIn}
      className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-surface px-6 py-14 text-center"
    >
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-light text-2xl text-teal-dark">{icon ?? '✦'}</div>
      <h3 className="text-base font-bold text-ink">{title}</h3>
      {description && <p className="mt-2 max-w-md text-sm text-muted">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </motion.div>
  );
}

export function ProgressBar({ value, className = '' }: { value: number; className?: string }) {
  return (
    <div className={`h-2 w-full overflow-hidden rounded-full bg-slate-100 ${className}`}>
      <div className="h-full rounded-full bg-teal transition-all duration-500" style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div>
      <label className="mb-2">{label}</label>
      {children}
      {hint && <p className="mt-1.5 text-xs leading-relaxed text-muted">{hint}</p>}
      {error && <p className="mt-1.5 text-xs leading-relaxed text-rose-600">{error}</p>}
    </div>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`w-full rounded-xl border border-line bg-surface px-4 py-2.5 text-sm text-ink outline-none transition focus:border-teal focus:ring-2 focus:ring-teal/15 ${props.className ?? ''}`} />;
}

export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`w-full rounded-xl border border-line bg-surface px-4 py-2.5 text-sm text-ink outline-none transition focus:border-teal focus:ring-2 focus:ring-teal/15 ${props.className ?? ''}`} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`w-full rounded-xl border border-line bg-surface px-4 py-2.5 text-sm text-ink outline-none transition focus:border-teal focus:ring-2 focus:ring-teal/15 ${props.className ?? ''}`} />;
}

export function Alert({ kind = 'info', children }: { kind?: 'info' | 'error' | 'success' | 'warning'; children: ReactNode }) {
  const styles = {
    info: 'border-sky-100 bg-sky-50 text-sky-900',
    error: 'border-rose-100 bg-rose-50 text-rose-800',
    success: 'border-emerald-100 bg-emerald-50 text-emerald-800',
    warning: 'border-amber-100 bg-gold-light text-amber-900',
  }[kind];
  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={TRANSITION.standard}
      role={kind === 'error' ? 'alert' : 'status'}
      className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${styles}`}
    >
      {children}
    </motion.div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const { t } = useI18n();
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="modal-backdrop"
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy/50 p-4"
          onMouseDown={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: DURATION.fast, ease: EASE_OUT }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl bg-surface shadow-lift ${wide ? 'max-w-3xl' : 'max-w-xl'}`}
            onMouseDown={(event) => event.stopPropagation()}
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={SPRING.soft}
          >
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line px-6 py-4">
              <h2 className="text-lg font-extrabold text-ink">{title}</h2>
              <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-slate-100" aria-label={t('common.close')}>
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink md:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function StatCard({ label, value, note, icon }: { label: string; value: string | number; note?: string; icon: ReactNode }) {
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold text-muted">{label}</p>
          <p className="mt-2 text-3xl font-extrabold text-ink">{value}</p>
          {note && <p className="mt-1 text-xs text-muted">{note}</p>}
        </div>
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-light text-teal-dark">{icon}</div>
      </div>
    </Card>
  );
}

export function formatMoney(cents: number, currency = 'EGP') {
  return `${(cents / 100).toLocaleString('en-US')} ${currency}`;
}

export function formatDate(value: string | Date | null | undefined) {
  if (!value) return '—';
  const lang = typeof document !== 'undefined' ? (document.documentElement.lang || 'ar') : 'ar';
  const locale = lang === 'en' ? 'en-US' : 'ar-EG';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
}
