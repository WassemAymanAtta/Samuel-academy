import { ar } from './ar';
import { en } from './en';
import { useLanguage, type Lang } from '../context/LanguageContext';

export type I18nKey = keyof typeof ar;

const dict = { ar, en } as const;

/**
 * Translate a key for the given language.
 * Falls back to Arabic (default) then to the key itself.
 */
export function t(lang: Lang, key: I18nKey): string {
  return dict[lang][key] ?? ar[key] ?? key;
}

/** Hook: returns a translator bound to the current language. */
export function useI18n() {
  const { lang } = useLanguage();
  return {
    lang,
    t: (key: I18nKey) => t(lang, key),
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    isAr: lang === 'ar',
  } as const;
}

export { ar, en };
