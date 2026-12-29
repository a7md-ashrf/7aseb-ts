import { describe, expect, it } from 'vitest';
import {
  ftsQuery,
  likeContains,
  normalizeDigits,
  normalizeSearch,
  parseUserInt,
  productSearchText,
} from '../../../src/shared/domain/text';

describe('domain/text (port of domain/text.rs)', () => {
  it('normalizes Arabic search text', () => {
    expect(normalizeSearch('أَحْمَد')).toBe('احمد');
    expect(normalizeSearch('إبراهيم')).toBe('ابراهيم');
    expect(normalizeSearch('مصطفى')).toBe('مصطفي');
    expect(normalizeSearch('سبورةٌ')).toBe('سبوره');
    expect(normalizeSearch('  Multiple   Spaces  ')).toBe('multiple spaces');
  });

  it('normalizes Arabic-Indic digits', () => {
    expect(normalizeDigits('١٢٣٤٥٦٧٨٩٠')).toBe('1234567890');
    expect(normalizeDigits('۱۲۳')).toBe('123');
    expect(parseUserInt('١,٢٣٤')).toBe(1234);
  });

  it('escapes LIKE wildcards', () => {
    expect(likeContains('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });

  it('builds product search text', () => {
    const text = productSearchText('شاي', 'علبة', 'P000001', '123', 'بقالة');
    expect(text).toContain('شاي');
    expect(text).toContain('p000001');
    expect(text).toContain('123');
  });

  it('escapes FTS quotes and rejects non-numeric user ints', () => {
    expect(ftsQuery('شاي "أحمد"')).toBe('"شاي ""احمد"""');
    expect(parseUserInt('abc')).toBeNull();
    expect(parseUserInt('9223372036854775808')).toBeNull();
    expect(parseUserInt('-5')).toBe(-5);
  });
});
