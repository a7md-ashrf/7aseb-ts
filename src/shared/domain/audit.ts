/**
 * Shared audit DTOs (port of types from 7aseb-rs/src/data/audit.rs).
 */
export interface AuditEvent {
  id: number;
  actor_id: number | null;
  actor_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details_json: string | null;
  shift_id: number | null;
  created_at: number;
}

export interface AuditFilter {
  actor_id: number | null;
  action: string | null;
  from: number | null;
  to: number | null;
  limit: number;
}

export function auditFilterDefault(): AuditFilter {
  return { actor_id: null, action: null, from: null, to: null, limit: 0 };
}

/** [id, user_id, actor_name, event_type, occurred_at] */
export type AuthEventRow = [number, number | null, string | null, string, number];

export interface AuthEventFilter {
  actor_id: number | null;
  action: string | null;
  from: number | null;
  to: number | null;
  limit: number;
}

export function authEventFilterDefault(): AuthEventFilter {
  return { actor_id: null, action: null, from: null, to: null, limit: 0 };
}
