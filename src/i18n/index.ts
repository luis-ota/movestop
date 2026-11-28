import { en } from './en';
import { pt } from './pt';
import type { Catalog, InterpolationValues, Locale, LocaleStorage, TranslationKey } from './types';

export type { Catalog, InterpolationValues, Locale, LocaleStorage, TranslationKey } from './types';
export const DEFAULT_LOCALE: Locale = 'en';
export const LOCALE_STORAGE_KEY = 'movestop.locale';
export const catalogs: Record<Locale, Catalog> = { en, pt };

/** Resolve supported language tags, including regional variants. */
export function resolveLocale(value: string | null | undefined): Locale | undefined {
  const language = value?.trim().toLowerCase().split(/[-_]/)[0];
  return language === 'en' || language === 'pt' ? language : undefined;
}

function browserStorage(): LocaleStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** Stored preference wins over browser languages; unsupported languages use English. */
export function detectLocale(storage: LocaleStorage | undefined = browserStorage(), languages?: readonly string[]): Locale {
  try {
    const saved = resolveLocale(storage?.getItem(LOCALE_STORAGE_KEY));
    if (saved) return saved;
  } catch {
    // Storage can be unavailable in private or restricted browser contexts.
  }
  const candidates = languages ?? (typeof navigator === 'undefined' ? [] : navigator.languages || [navigator.language]);
  for (const language of candidates) {
    const resolved = resolveLocale(language);
    if (resolved) return resolved;
  }
  return DEFAULT_LOCALE;
}

/** Translate a key; missing translations fall back to English, then the key itself. */
export function t(key: TranslationKey, values: InterpolationValues = {}, locale: Locale = DEFAULT_LOCALE): string {
  const catalog = catalogs[locale] as Partial<Catalog> | undefined;
  const template = catalog?.[key] ?? (en as Partial<Catalog>)[key] ?? key;
  return template.replace(/\{([\w]+)\}/g, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : placeholder,
  );
}

/** Create an independent locale controller for a UI; persistence is best effort. */
export function createI18n(options: { storage?: LocaleStorage; languages?: readonly string[] } = {}) {
  const storage = options.storage ?? browserStorage();
  let locale = detectLocale(storage, options.languages);
  return {
    getLocale: () => locale,
    setLocale(next: Locale) {
      if (next !== 'en' && next !== 'pt') return;
      locale = next;
      try {
        storage?.setItem(LOCALE_STORAGE_KEY, next);
      } catch {
        // The current session still uses the selected language.
      }
    },
    t: (key: TranslationKey, values?: InterpolationValues) => t(key, values, locale),
  };
}
