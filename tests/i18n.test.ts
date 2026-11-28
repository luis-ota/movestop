import { describe, expect, it } from 'bun:test';
import { catalogs, createI18n, detectLocale, LOCALE_STORAGE_KEY, resolveLocale, t } from '../src/i18n';
import type { LocaleStorage, TranslationKey } from '../src/i18n';

function memoryStorage(initial: Record<string, string> = {}): LocaleStorage {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
  };
}

describe('localization', () => {
  it('keeps catalog keys and placeholders in parity', () => {
    expect(Object.keys(catalogs.pt).sort()).toEqual(Object.keys(catalogs.en).sort());
    for (const key of Object.keys(catalogs.en) as TranslationKey[]) {
      const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
      expect(placeholders(catalogs.pt[key])).toEqual(placeholders(catalogs.en[key]));
    }
  });

  it('interpolates values and leaves missing placeholders visible', () => {
    expect(t('common.level', { number: 0 }, 'pt')).toBe('Fase 0');
    expect(t('common.level')).toBe('Level {number}');
  });

  it('falls back safely for unsupported locales and unknown keys', () => {
    expect(t('common.back', {}, 'fr' as never)).toBe('Back');
    expect(t('unknown.key' as TranslationKey)).toBe('unknown.key');
    const catalog = catalogs.pt as Partial<typeof catalogs.pt>;
    const original = catalog['common.back'];
    try {
      delete catalog['common.back'];
      expect(t('common.back', {}, 'pt')).toBe('Back');
    } finally {
      catalog['common.back'] = original;
    }
  });

  it('detects supported browser languages and honors a saved preference', () => {
    expect(resolveLocale('PT-br')).toBe('pt');
    expect(detectLocale(memoryStorage(), ['fr-FR', 'pt-BR'])).toBe('pt');
    expect(detectLocale(memoryStorage(), ['ja'])).toBe('en');
    expect(detectLocale(memoryStorage({ [LOCALE_STORAGE_KEY]: 'en' }), ['pt'])).toBe('en');
    expect(detectLocale(memoryStorage({ [LOCALE_STORAGE_KEY]: 'invalid' }), ['pt'])).toBe('pt');
  });

  it('persists the selection and restores it in a new controller', () => {
    const storage = memoryStorage();
    const first = createI18n({ storage, languages: ['en'] });
    first.setLocale('pt');
    expect(first.t('common.back')).toBe('Voltar');
    expect(createI18n({ storage, languages: ['en'] }).getLocale()).toBe('pt');
  });

  it('continues working when storage throws', () => {
    const storage: LocaleStorage = {
      getItem: () => { throw new Error('unavailable'); },
      setItem: () => { throw new Error('unavailable'); },
    };
    const i18n = createI18n({ storage, languages: ['en'] });
    i18n.setLocale('pt');
    expect(i18n.t('common.back')).toBe('Voltar');
  });
});
