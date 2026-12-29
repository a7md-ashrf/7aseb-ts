/**
 * Port of 7aseb-rs/src/platform/paths.rs
 *
 * Resolves the data/db/backup/log/lock paths. Kept byte-for-byte compatible
 * with the Rust app so both versions share the same SQLite database.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errDetail } from '@shared/domain/errors';

export interface Paths {
  dataDir: string;
  dbPath: string;
  backupDir: string;
  logDir: string;
  lockPath: string;
}

export function shellexpandHome(input: string): string {
  if (input.startsWith('~/')) {
    return path.join(os.homedir(), input.slice(2));
  }
  return input;
}

function envPath(key: string): string | null {
  const value = process.env[key];
  if (value === undefined || value.trim() === '') {
    return null;
  }
  return shellexpandHome(value);
}

function osDefaultDataDir(): string {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', '7aseb');
  }
  if (process.platform === 'win32') {
    const base = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(base, '7aseb');
  }
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, '7aseb');
}

/** Resolve data/db/backup/log paths from the environment or OS defaults. */
export function resolvePaths(): Paths {
  const dataDir = envPath('HASEB_DATA_DIR') ?? osDefaultDataDir();
  const dbPath = envPath('HASEB_DB_PATH') ?? path.join(dataDir, 'haseb.sqlite3');
  const backupDir = path.join(dataDir, 'backups');
  const logDir = envPath('HASEB_LOG_DIR') ?? path.join(dataDir, 'logs');
  const lockPath = path.join(dataDir, '.haseb.lock');

  return { dataDir, dbPath, backupDir, logDir, lockPath };
}

/** Create a directory with user-only permissions on first creation. */
export function createPrivateDir(dir: string): void {
  const existed = fs.existsSync(dir);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch (error) {
    throw errDetail(
      'error.create_data_dir',
      `could not create ${dir}: ${(error as Error).message}`,
    );
  }
  if (!existed && process.platform !== 'win32') {
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // Best effort, matching the Rust implementation.
    }
  }
}

/** Create the data, backup, log, and database parent directories. */
export function ensureDirs(paths: Paths): void {
  const dbParent = path.dirname(paths.dbPath) || paths.dataDir;
  for (const dir of [paths.dataDir, paths.backupDir, paths.logDir, dbParent]) {
    createPrivateDir(dir);
  }
}
