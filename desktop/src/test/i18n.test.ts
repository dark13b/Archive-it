import { describe, expect, it } from 'vitest';
import { getLocaleDir, LOCALE_META, STRINGS, SUPPORTED_LOCALES } from '../i18n/strings';

function collectKeys(obj: unknown, prefix = ''): string[] {
  if (obj === null || typeof obj !== 'object') return [];
  const record = obj as Record<string, unknown>;
  const keys: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      keys.push(...collectKeys(value, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

function getAtPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object') {
      return (acc as Record<string, unknown>)[part];
    }
    return undefined;
  }, obj);
}

describe('8-language localization parity', () => {
  const expectedLocales = ['ar', 'en', 'tr', 'hi', 'zh', 'de', 'es', 'fr'];

  it('defines all 8 supported locales with native labels and correct text direction', () => {
    expect([...SUPPORTED_LOCALES]).toEqual(expectedLocales);
    for (const locale of SUPPORTED_LOCALES) {
      expect(LOCALE_META[locale].nativeLabel.trim().length).toBeGreaterThan(0);
      expect(getLocaleDir(locale)).toBe(locale === 'ar' ? 'rtl' : 'ltr');
    }
  });

  it('achieves 100% recursive key parity with zero empty strings across all 8 locales', () => {
    const arKeys = collectKeys(STRINGS.ar);
    expect(arKeys.length).toBeGreaterThan(100);

    for (const locale of SUPPORTED_LOCALES) {
      const dict = STRINGS[locale];
      const keys = collectKeys(dict);
      expect(keys, `Key mismatch in locale "${locale}"`).toEqual(arKeys);

      for (const path of arKeys) {
        const value = getAtPath(dict, path);
        if (typeof value === 'string') {
          expect(value.trim().length, `Empty string at ${locale}.${path}`).toBeGreaterThan(0);
        } else if (typeof value === 'function') {
          const sample =
            path.includes('bytes')
              ? (value as (n: number) => string)(2048)
              : path.includes('scannersHeading')
                ? (value as (c: number, m: number) => string)(2, 4)
                : path.includes('remoteCaptureSent') ||
                    path.includes('exportSuccess') ||
                    path.includes('archivedSuccess') ||
                    path.includes('removeTagAria')
                  ? (value as (s: string) => string)('TEST')
                  : (value as (n: number) => string)(2);
          expect(typeof sample, `Non-string return at ${locale}.${path}`).toBe('string');
          expect(sample.trim().length, `Empty fn output at ${locale}.${path}`).toBeGreaterThan(0);
        } else {
          throw new Error(`Unexpected value type at ${locale}.${path}`);
        }
      }
    }
  });

  it('sets versionBadge to Alpha 0.0.1 and appName to Archive it across all 8 locales', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(STRINGS[locale].versionBadge).toBe('Alpha 0.0.1');
      expect(STRINGS[locale].appName).toBe('Archive it');
      expect(STRINGS[locale].archive.portableFooter).toContain('archive-it.db');
    }
  });
});
