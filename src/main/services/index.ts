/**
 * Port of 7aseb-rs/src/services/mod.rs
 *
 * Phase 0 scaffold: initializes the services container and verifies the
 * built-in SQLite runtime. The full startup sequence (migrations, hasher,
 * settings, backups, startup flags) lands in the next phase.
 */
import { DatabaseSync } from 'node:sqlite';
import type { Paths } from '../platform/paths';

export interface Services {
  paths: Paths;
  sqliteVersion: string;
}

export function initServices(paths: Paths): Services {
  const probe = new DatabaseSync(':memory:');
  let sqliteVersion = 'unknown';
  try {
    const row = probe.prepare('SELECT sqlite_version() AS version').get() as
      { version: string } | undefined;
    if (row) {
      sqliteVersion = row.version;
    }
  } finally {
    probe.close();
  }
  return { paths, sqliteVersion };
}
