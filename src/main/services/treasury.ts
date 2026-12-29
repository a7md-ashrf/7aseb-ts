/**
 * Port of 7aseb-rs/src/services/treasury.rs
 */
import { AppError } from '@shared/domain/errors';
import type { TreasuryEntry, TreasuryEntryType, TreasurySummary } from '@shared/domain/treasury';
import type { Actor } from '@shared/domain/user';
import * as audit from '../data/audit';
import type { Db } from '../data/db';
import * as treasury from '../data/treasury';
import { nowMs } from '../platform/clock';
import { requireAdmin, requireAdminDb, requireActiveUser } from './users';

export function summary(actor: Actor, db: Db): TreasurySummary {
  requireActiveUser(db, actor);
  return { total_minor: treasury.balance(db) };
}

export function initialize(actor: Actor, db: Db, amountMinor: number): void {
  if (amountMinor < 0) {
    throw AppError.new('error.negative_value');
  }
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    if (treasury.initialized(tx)) {
      throw AppError.new('error.already_initialized');
    }
    if (amountMinor > 0) {
      treasury.post(
        tx,
        amountMinor,
        'initial',
        actor.shift_id,
        actor.user_id,
        null,
        null,
        null,
        null,
        'Initial POS treasury',
        now,
      );
    }
    treasury.markInitialized(tx);
    audit.log(
      tx,
      actor.user_id,
      'treasury_initialized',
      'treasury',
      null,
      { amount_minor: amountMinor },
      actor.shift_id,
      now,
    );
  });
}

function change(actor: Actor, db: Db, amountMinor: number, deposit: boolean, reason: string): void {
  if (amountMinor <= 0) {
    throw AppError.new('error.invalid_amount');
  }
  const trimmedReason = reason.trim();
  if (trimmedReason === '') {
    throw AppError.new('error.reason_required');
  }
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    const delta = deposit ? amountMinor : -amountMinor;
    const entryType: TreasuryEntryType = deposit ? 'admin_deposit' : 'admin_withdrawal';
    treasury.post(
      tx,
      delta,
      entryType,
      actor.shift_id,
      actor.user_id,
      null,
      null,
      null,
      null,
      trimmedReason,
      now,
    );
    audit.log(
      tx,
      actor.user_id,
      deposit ? 'treasury_deposit' : 'treasury_withdrawal',
      'treasury',
      null,
      { amount_minor: amountMinor, reason: trimmedReason },
      actor.shift_id,
      now,
    );
  });
}

export function deposit(actor: Actor, db: Db, amountMinor: number, reason: string): void {
  change(actor, db, amountMinor, true, reason);
}

export function withdraw(actor: Actor, db: Db, amountMinor: number, reason: string): void {
  change(actor, db, amountMinor, false, reason);
}

export function ledger(actor: Actor, db: Db, limit: number): TreasuryEntry[] {
  requireAdminDb(db, actor);
  return treasury.listEntries(db, limit);
}
