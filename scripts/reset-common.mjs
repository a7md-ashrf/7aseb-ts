import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function shellexpandHome(input) {
  if (input.startsWith('~/')) {
    return path.join(os.homedir(), input.slice(2));
  }
  return input;
}

function envPath(key) {
  const value = process.env[key];
  if (value === undefined || value.trim() === '') {
    return null;
  }
  return shellexpandHome(value);
}

function osDefaultDataDir() {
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

/** Mirrors 7aseb-rs/src/platform/paths.rs without loading .env. */
export function resolveResetPaths() {
  const dataDir = envPath('HASEB_DATA_DIR') ?? osDefaultDataDir();
  const dbPath = envPath('HASEB_DB_PATH') ?? path.join(dataDir, 'haseb.sqlite3');
  return {
    dataDir,
    dbPath,
    backupDir: path.join(dataDir, 'backups'),
    lockPath: path.join(dataDir, '.haseb.lock'),
  };
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** Refuse while the app is running (mirrors the Makefile's pgrep guard). */
export function assertAppNotRunning(what) {
  if (process.platform !== 'win32') {
    for (const name of ['haseb', '7aseb']) {
      const result = spawnSync('pgrep', ['-xi', name]);
      if (result.status === 0) {
        console.error(`7aseb is running; stop it before resetting the ${what}.`);
        process.exit(1);
      }
    }
  }
  const lockPidFile = path.join(`${resolveResetPaths().lockPath}.d`, 'pid');
  try {
    const pid = Number.parseInt(fs.readFileSync(lockPidFile, 'utf8').trim(), 10);
    if (Number.isSafeInteger(pid) && pid > 0 && pidAlive(pid)) {
      console.error(`7aseb is running; stop it before resetting the ${what}.`);
      process.exit(1);
    }
  } catch {
    // No active lock directory.
  }
}

export function noteDotenv() {
  if (fs.existsSync('.env')) {
    console.error('note: reset targets do not load .env; export overrides explicitly.');
  }
}
