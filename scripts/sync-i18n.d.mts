export const RUST_I18N_PATH: string;
export const OUTPUT_PATH: string;
export function parseRustI18n(source: string): {
  ar: Map<string, string>;
  en: Map<string, string>;
};
export function readRustI18n(): { ar: Map<string, string>; en: Map<string, string> };
export function generateI18nModule(tables: {
  ar: Map<string, string>;
  en: Map<string, string>;
}): string;
