/**
 * Port of 7aseb-rs/src/data/settings.rs
 */
import { settingsFromMap, type Settings } from '@shared/domain/settings';
import type { Db } from './db';

export function all(db: Db): Map<string, string> {
  const rows = db.all<{ key: string; value: string }>('SELECT key, value FROM settings');
  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.key, row.value);
  }
  // BTreeMap ordering on the Rust side.
  return new Map([...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function load(db: Db): Settings {
  return settingsFromMap(all(db));
}

export function upsert(
  db: Db,
  key: string,
  value: string,
  updatedBy: number | null,
  now: number,
): void {
  db.run(
    `INSERT INTO settings(key, value, updated_at, updated_by)
     VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(key) DO UPDATE SET
        value = excluded.value, updated_at = excluded.updated_at,
        updated_by = excluded.updated_by`,
    key,
    value,
    now,
    updatedBy,
  );
}
