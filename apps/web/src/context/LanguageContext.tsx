import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Lang = 'ar' | 'en';

const STORAGE_KEY = 'sa_lang';

interface LanguageContextValue {
  lang: Lang;
  toggle: () => void;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function initialLang(): Lang {
  if (typeof window === 'undefined') return 'ar';
  const saved = window.localStorage.getItem(STORAGE_KEY);
  return saved === 'en' ? 'en' : 'ar';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initialLang);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    window.localStorage.setItem(STORAGE_KEY, lang);
  }, [lang]);

  const value = useMemo<LanguageContextValue>(
    () => ({ lang, toggle: () => setLang((c) => (c === 'ar' ? 'en' : 'ar')) }),
    [lang],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error('useLanguage must be used inside LanguageProvider');
  return context;
}

export function LanguageToggle({ className = '' }: { className?: string }) {
  const { lang, toggle } = useLanguage();
  const isAr = lang === 'ar';
  return (
    <button
      type="button"
      onClick={toggle}
      className={`inline-flex h-9 min-w-9 items-center justify-center rounded-xl border border-line bg-surface px-2 text-xs font-extrabold text-muted transition hover:border-teal hover:text-teal-dark ${className}`}
      title={isAr ? 'Switch to English' : 'التبديل إلى العربية'}
      aria-label={isAr ? 'Switch to English' : 'التبديل إلى العربية'}
    >
      {isAr ? 'EN' : 'AR'}
    </button>
  );
}
