/**
 * Port of 7aseb-rs/src/data/audit.rs
 */
import type { AuditEvent, AuditFilter, AuthEventFilter, AuthEventRow } from '@shared/domain/audit';
import { auditFilterDefault, authEventFilterDefault } from '@shared/domain/audit';
import type { Db } from './db';
import { jsonDetails } from './helpers';

export type { AuditEvent, AuditFilter, AuthEventFilter, AuthEventRow };
export { auditFilterDefault, authEventFilterDefault };

export function log(
  db: Db,
  actorId: number | null,
  action: string,
  entityType: string,
  entityId: string | null,
  details: unknown,
  shiftId: number | null,
  now: number,
): void {
  const detailsJson = details === null || details === undefined ? null : jsonDetails(details);
  db.run(
    `INSERT INTO audit_events(
        actor_id, action, entity_type, entity_id, details_json, shift_id, created_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    actorId,
    action,
    entityType,
    entityId,
    detailsJson,
    shiftId,
    now,
  );
}

export function authEvent(
  db: Db,
  userId: number | null,
  usernameAttempted: string | null,
  eventType: string,
  details: unknown,
  now: number,
): void {
  const detailsJson = details === null || details === undefined ? null : jsonDetails(details);
  db.run(
    `INSERT INTO auth_events(user_id, username_attempted, event_type, occurred_at, details_json)
     VALUES (?1, ?2, ?3, ?4, ?5)`,
    userId,
    usernameAttempted,
    eventType,
    now,
    detailsJson,
  );
}

const COLUMNS = `a.id AS id, a.actor_id AS actor_id, u.display_name AS actor_name, a.action AS action,
    a.entity_type AS entity_type, a.entity_id AS entity_id, a.details_json AS details_json,
    a.shift_id AS shift_id, a.created_at AS created_at`;

export function list(db: Db, filter: AuditFilter): AuditEvent[] {
  let sql = `SELECT ${COLUMNS} FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id WHERE 1=1`;
  const args: Array<number | string> = [];
  if (filter.actor_id !== null) {
    args.push(filter.actor_id);
    sql += ` AND a.actor_id = ?${args.length}`;
  }
  if (filter.action !== null && filter.action.trim() !== '') {
    args.push(`%${filter.action.trim()}%`);
    sql += ` AND a.action LIKE ?${args.length}`;
  }
  if (filter.from !== null) {
    args.push(filter.from);
    sql += ` AND a.created_at >= ?${args.length}`;
  }
  if (filter.to !== null) {
    args.push(filter.to);
    sql += ` AND a.created_at < ?${args.length}`;
  }
  const limit = Math.min(Math.max(filter.limit, 1), 5000);
  args.push(limit);
  sql += ` ORDER BY a.created_at DESC, a.id DESC LIMIT ?${args.length}`;
  return db.all<AuditEvent>(sql, ...args);
}

export function listAuthEvents(db: Db, filter: AuthEventFilter): AuthEventRow[] {
  // Honor filters, `LEFT JOIN users` + `username_attempted` fallback
  // (so `lock`/`reauth_failed` aren't blank), `, id DESC`.
  let sql = `SELECT a.id AS id, a.user_id AS user_id, COALESCE(u.display_name, a.username_attempted) AS actor_name,
              a.event_type AS event_type, a.occurred_at AS occurred_at
       FROM auth_events a LEFT JOIN users u ON u.id = a.user_id
       WHERE 1=1`;
  const args: Array<number | string> = [];
  if (filter.actor_id !== null) {
    args.push(filter.actor_id);
    sql += ` AND a.user_id = ?${args.length}`;
  }
  if (filter.action !== null && filter.action.trim() !== '') {
    args.push(`%${filter.action.trim()}%`);
    sql += ` AND a.event_type LIKE ?${args.length}`;
  }
  if (filter.from !== null) {
    args.push(filter.from);
    sql += ` AND a.occurred_at >= ?${args.length}`;
  }
  if (filter.to !== null) {
    args.push(filter.to);
    sql += ` AND a.occurred_at < ?${args.length}`;
  }
  const limit = Math.min(Math.max(filter.limit, 1), 2000);
  args.push(limit);
  sql += ` ORDER BY a.occurred_at DESC, a.id DESC LIMIT ?${args.length}`;
  const rows = db.all<{
    id: number;
    user_id: number | null;
    actor_name: string | null;
    event_type: string;
    occurred_at: number;
  }>(sql, ...args);
  return rows.map((row) => [row.id, row.user_id, row.actor_name, row.event_type, row.occurred_at]);
}
