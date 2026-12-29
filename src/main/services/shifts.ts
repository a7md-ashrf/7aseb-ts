/**
 * Port of 7aseb-rs/src/services/shifts.rs
 */
import type { ShiftSummary } from '@shared/domain/shift';
import type { Actor } from '@shared/domain/user';
import type { Db } from '../data/db';
import * as shifts from '../data/shifts';
import { requireActiveUser, scopedReportUser } from './users';

export function summaries(
  db: Db,
  actor: Actor,
  userId: number | null,
  from: number,
  to: number,
  limit: number,
): ShiftSummary[] {
  requireActiveUser(db, actor);
  const scopedUserId = scopedReportUser(db, actor, userId);
  const list =
    scopedUserId !== null
      ? shifts.listForUser(db, scopedUserId, from, to, limit)
      : shifts.listAll(db, from, to, limit);
  return list.map((shift) => shifts.summary(db, shift));
}

/** Preview the expected cash for the currently open shift. */
export function currentSummary(db: Db, actor: Actor): ShiftSummary | null {
  requireActiveUser(db, actor);
  const shift = shifts.currentOpen(db);
  if (!shift) {
    return null;
  }
  return shifts.summary(db, shift);
}
