/**
 * Port of 7aseb-rs/src/domain/text.rs
 *
 * Arabic-aware digit and search-text normalization helpers.
 */
const I64_MIN = -9223372036854775808n;
const I64_MAX = 9223372036854775807n;

/** ASCII-only lowercase, matching Rust's `str::to_ascii_lowercase`. */
export function asciiLowercase(input: string): string {
  return input.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
}

/** ASCII-only uppercase, matching Rust's `str::to_ascii_uppercase`. */
export function asciiUppercase(input: string): string {
  return input.replace(/[a-z]/g, (ch) => ch.toUpperCase());
}

/** Convert Arabic-Indic and Extended Arabic-Indic digits to ASCII. */
export function normalizeDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) as number;
    if (code >= 0x0660 && code <= 0x0669) {
      out += String.fromCharCode(0x30 + (code - 0x0660));
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      out += String.fromCharCode(0x30 + (code - 0x06f0));
    } else {
      out += ch;
    }
  }
  return out;
}

/** Parse a user-entered integer after digit normalization and comma removal. */
export function parseUserInt(input: string): number | null {
  const normalized = normalizeDigits(input.trim()).replaceAll(',', '');
  if (!/^[+-]?[0-9]+$/.test(normalized)) {
    return null;
  }
  const value = BigInt(normalized);
  if (value < I64_MIN || value > I64_MAX) {
    return null;
  }
  return Number(value);
}

/**
 * Normalize text for search while preserving the original display value:
 * lowercases Latin text, removes Arabic tashkeel/tatweel, unifies alef
 * variants, normalizes alef maqsura and ta marbuta, collapses whitespace.
 */
export function normalizeSearch(input: string): string {
  let out = '';
  let lastSpace = true;
  for (const original of input) {
    const code = original.codePointAt(0) as number;
    if ((code >= 0x064b && code <= 0x065f) || code === 0x0670 || code === 0x0640) {
      continue;
    }
    let ch = original;
    switch (ch) {
      case 'أ':
      case 'إ':
      case 'آ':
      case 'ٱ':
        ch = 'ا';
        break;
      case 'ى':
        ch = 'ي';
        break;
      case 'ة':
        ch = 'ه';
        break;
      case 'ؤ':
        ch = 'و';
        break;
      case 'ئ':
        ch = 'ي';
        break;
      default:
        break;
    }
    if (/\s/u.test(ch)) {
      if (!lastSpace) {
        out += ' ';
        lastSpace = true;
      }
      continue;
    }
    out += ch.toLowerCase();
    lastSpace = false;
  }
  return out.trim();
}

/** Build the indexed search text for a product. */
export function productSearchText(
  name: string,
  description: string,
  sku: string,
  barcode: string | null | undefined,
  category: string | null | undefined,
): string {
  let raw = `${name} ${description} ${sku} ${barcode ?? ''}`;
  if (category !== null && category !== undefined) {
    raw += ` ${category}`;
  }
  return normalizeSearch(raw);
}

/** Escapes %, _ and the escape character for a LIKE ... ESCAPE '\'. */
export function likeContains(input: string): string {
  const escaped = input.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
  return `%${escaped}%`;
}

/** Escapes a user query for an FTS5 trigram MATCH expression. */
export function ftsQuery(input: string): string {
  const normalized = normalizeSearch(input);
  const escaped = normalized.replaceAll('"', '""');
  return `"${escaped}"`;
}
