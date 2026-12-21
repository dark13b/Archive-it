import type { Locale } from '../types/domain';
import { ar } from './ar';
import { en } from './en';
import { tr } from './tr';
import { hi } from './hi';
import { zh } from './zh';
import { de } from './de';
import { es } from './es';
import { fr } from './fr';
import { LOCALE_META, SUPPORTED_LOCALES, type Translations } from './types';

export { LOCALE_META, SUPPORTED_LOCALES };
export type { Translations };

export const STRINGS: Record<Locale, Translations> = {
  ar,
  en,
  tr,
  hi,
  zh,
  de,
  es,
  fr,
};

export function isValidLocale(value: unknown): value is Locale {
  return typeof value === 'string' && SUPPORTED_LOCALES.includes(value as Locale);
}

export function getLocaleDir(locale: Locale): 'rtl' | 'ltr' {
  return LOCALE_META[locale].dir;
}
