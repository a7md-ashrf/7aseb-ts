/**
 * Port of 7aseb-rs/src/services/password.rs
 *
 * Uses @node-rs/argon2 (the same Rust argon2 implementation) synchronously so
 * hashes, PHC parameters and pepper (`secret`) handling are byte-compatible
 * with the Rust app. Verified against a fixed Rust-generated PHC vector.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { hashSync, verifySync, type Options } from '@node-rs/argon2';
import { AppError, errDetail } from '@shared/domain/errors';
import { asciiUppercase } from '@shared/domain/text';

/**
 * Known text hashed with the configured pepper so a restored database can
 * prove the supplied pepper is the right one without knowing a password.
 */
export const PEPPER_VERIFIER_TEXT = '7aseb-pepper-verifier-v1';

const ARGON_MEMORY_KIB = 19_456;
const ARGON_ITERATIONS = 2;
const ARGON_PARALLELISM = 1;
const ARGON_OUTPUT_LEN = 32;
// @node-rs/argon2 declares these as ambient const enums; isolatedModules cannot
// reference them directly, so use the numeric values from its own types.
const ARGON2ID = 2 as Options['algorithm'];
const VERSION_0X13 = 1 as Options['version'];

/** Argon2id hasher with an optional pepper loaded from the environment. */
export class PasswordHasher {
  private readonly pepper: Uint8Array | null;

  constructor(pepper: Uint8Array | null = null) {
    this.pepper = pepper !== null && pepper.length > 0 ? pepper : null;
  }

  pepperEnabled(): boolean {
    return this.pepper !== null;
  }

  hash(password: string): string {
    try {
      return hashSync(password, {
        algorithm: ARGON2ID,
        version: VERSION_0X13,
        memoryCost: ARGON_MEMORY_KIB,
        timeCost: ARGON_ITERATIONS,
        parallelism: ARGON_PARALLELISM,
        outputLen: ARGON_OUTPUT_LEN,
        secret: this.pepper ?? undefined,
      });
    } catch (error) {
      throw errDetail('error.password_hash', (error as Error).message);
    }
  }

  verify(password: string, phc: string): boolean {
    try {
      return verifySync(phc, password, this.pepper ? { secret: this.pepper } : undefined);
    } catch {
      return false;
    }
  }
}

function decodeBase64Strict(trimmed: string): Buffer | null {
  // Standard or standard-no-pad base64 only (no URL-safe, no whitespace).
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    return null;
  }
  const unpadded = trimmed.replace(/=+$/, '');
  if (unpadded.length % 4 === 1) {
    return null;
  }
  const padded = unpadded + '='.repeat((4 - (unpadded.length % 4)) % 4);
  const decoded = Buffer.from(padded, 'base64');
  // Re-encode to make sure no invalid trailing bits were silently dropped.
  if (decoded.toString('base64') !== padded) {
    return null;
  }
  return decoded;
}

export function decodePepper(value: string): Uint8Array | null {
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  const decoded = decodeBase64Strict(trimmed);
  if (decoded === null) {
    throw errDetail('error.pepper_invalid', 'invalid base64 pepper');
  }
  if (decoded.length < 16) {
    throw AppError.new('error.pepper_invalid');
  }
  return new Uint8Array(decoded);
}

const ALPHANUMERIC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Generate a 12+ character temporary password. */
export function temporaryPassword(): string {
  for (;;) {
    let candidate = '';
    for (let index = 0; index < 14; index += 1) {
      candidate += ALPHANUMERIC[randomInt(ALPHANUMERIC.length)];
    }
    if (/[a-z]/.test(candidate) && /[A-Z]/.test(candidate) && /[0-9]/.test(candidate)) {
      return candidate;
    }
  }
}

const BASE32_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function base32Encode(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(buffer >> bits) & 0x1f];
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(buffer << (5 - bits)) & 0x1f];
  }
  return out;
}

/** 16 random bytes rendered as grouped base32, e.g. `7K2M-9QXA-...`. */
export function recoveryCode(): string {
  const bytes = randomBytes(16);
  const encoded = base32Encode(bytes);
  const groups: string[] = [];
  for (let index = 0; index < encoded.length; index += 4) {
    groups.push(encoded.slice(index, index + 4));
  }
  return groups.join('-');
}

export function normalizeRecoveryCode(input: string): string {
  let out = '';
  for (const ch of input) {
    if (!/\s/u.test(ch) && ch !== '-') {
      out += ch;
    }
  }
  return asciiUppercase(out);
}
