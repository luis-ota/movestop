import type { en } from './en';

export type TranslationKey = keyof typeof en;
export type Catalog = Record<TranslationKey, string>;
export type Locale = 'en' | 'pt';
export type InterpolationValues = Record<string, string | number>;

export interface LocaleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
