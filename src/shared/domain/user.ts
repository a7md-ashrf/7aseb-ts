/**
 * Port of 7aseb-rs/src/domain/user.ts
 * (7aseb-rs/src/domain/user.rs)
 */
import { AppError } from './errors';
import { asciiLowercase } from './text';

export type Role = 'admin' | 'cashier';

export function parseRole(value: string): Role | null {
  return value === 'admin' || value === 'cashier' ? value : null;
}

export function roleAsStr(role: Role): Role {
  return role;
}

export function isAdminRole(role: Role): boolean {
  return role === 'admin';
}

export interface User {
  id: number;
  username: string;
  display_name: string;
  role: Role;
  is_active: boolean;
  must_change_password: boolean;
  created_at: number;
  last_login_at: number | null;
}

export interface Actor {
  user_id: number;
  shift_id: number | null;
}

export function actorNew(userId: number, shiftId: number | null): Actor {
  return { user_id: userId, shift_id: shiftId };
}

export function actorRequireShift(actor: Actor): number {
  if (actor.shift_id === null) {
    throw AppError.new('error.no_active_shift');
  }
  return actor.shift_id;
}

/** The signed-in user plus their open shift. */
export interface Session {
  user: User;
  shift: import('./shift').Shift | null;
}

export function validateUsername(input: string): string {
  const username = asciiLowercase(input.trim());
  const byteLength = new TextEncoder().encode(username).length;
  if (byteLength < 3 || byteLength > 32) {
    throw AppError.new('error.username_length');
  }
  if (!/^[a-z_]*$/.test(username)) {
    throw AppError.new('error.username_chars');
  }
  if (!/[a-z]/.test(username)) {
    throw AppError.new('error.username_letter');
  }
  return username;
}

export function validateDisplayName(input: string): string {
  const name = input.trim();
  const count = [...name].length;
  if (count === 0 || count > 80) {
    throw AppError.new('error.display_name');
  }
  return name;
}

export function validatePassword(input: string): void {
  const count = [...input].length;
  if (count < 8) {
    throw AppError.new('error.password_short');
  }
  if (count > 128) {
    throw AppError.new('error.password_long');
  }
}
