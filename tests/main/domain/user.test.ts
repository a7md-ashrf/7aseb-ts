import { describe, expect, it } from 'vitest';
import {
  isAdminRole,
  parseRole,
  validateDisplayName,
  validatePassword,
  validateUsername,
} from '../../../src/shared/domain/user';

describe('domain/user (port of domain/user.rs)', () => {
  it('validates usernames', () => {
    expect(validateUsername(' Ahmed_ ')).toBe('ahmed_');
    expect(() => validateUsername('ab')).toThrow();
    expect(validateUsername('Ahmed')).toBe('ahmed'); // normalized to lowercase
    expect(() => validateUsername('___')).toThrow();
    expect(() => validateUsername('ah med')).toThrow();
    expect(() => validateUsername('ahmed_1')).toThrow();
    expect(() => validateUsername('أحمد')).toThrow();
    expect(() => validateUsername('a'.repeat(33))).toThrow();
  });

  it('uses stable error keys for username validation', () => {
    expect(() => validateUsername('ab')).toThrowError(
      expect.objectContaining({ key: 'error.username_length' }),
    );
    expect(() => validateUsername('ah med')).toThrowError(
      expect.objectContaining({ key: 'error.username_chars' }),
    );
    expect(() => validateUsername('___')).toThrowError(
      expect.objectContaining({ key: 'error.username_letter' }),
    );
  });

  it('validates display names and passwords', () => {
    expect(validateDisplayName('أحمد أشرف')).toBe('أحمد أشرف');
    expect(() => validateDisplayName('   ')).toThrow();
    expect(() => validatePassword('12345678')).not.toThrow();
    expect(() => validatePassword('1234567')).toThrow();
    expect(() => validatePassword('a'.repeat(129))).toThrow();
  });

  it('parses roles', () => {
    expect(parseRole('admin')).toBe('admin');
    expect(parseRole('cashier')).toBe('cashier');
    expect(parseRole('owner')).toBeNull();
    expect(isAdminRole('admin')).toBe(true);
    expect(isAdminRole('cashier')).toBe(false);
  });
});
