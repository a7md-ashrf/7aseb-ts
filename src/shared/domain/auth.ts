/**
 * Shared auth DTOs (port of types from 7aseb-rs/src/services/auth.rs).
 */
import type { Shift } from './shift';
import type { Session, User } from './user';

export interface SetupResult {
  user: User;
  recovery_code: string | null;
}

export type LoginOutcome =
  | { type: 'LoggedIn'; session: Session }
  | { type: 'MustChangePassword'; user: User }
  | { type: 'ActiveShift'; shift: Shift };

export interface CredentialChange {
  current_password: string;
  new_username: string | null;
  new_display_name: string | null;
  new_password: string | null;
  confirm_password: string | null;
}
