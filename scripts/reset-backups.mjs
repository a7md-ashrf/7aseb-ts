import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  assertAppNotRunning,
  noteDotenv,
  resolveResetPaths,
  shellexpandHome,
} from './reset-common.mjs';

noteDotenv();
assertAppNotRunning('backups');
const paths = resolveResetPaths();

function cleanBackupsDir(dir) {
  if (!dir || !fs.existsSync(dir)) {
    return;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const name = entry.name;
    const isSidecar = /\.sqlite3-(wal|shm|journal)$/.test(name);
    const isBackup =
      name.endsWith('.sqlite3') &&
      (name.startsWith('haseb-') ||
        name.startsWith('safety-') ||
        name.startsWith('pre-migration-'));
    if (isBackup || isSidecar || name.startsWith('pending-restore-')) {
      fs.rmSync(path.join(dir, name), { force: true });
    }
  }
  console.log(`cleaned ${dir}`);
}

let customBackupDir = '';
if (fs.existsSync(paths.dbPath)) {
  try {
    const db = new DatabaseSync(paths.dbPath, { readOnly: true });
    try {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('backup_dir');
      if (row && typeof row.value === 'string') {
        customBackupDir = row.value;
      }
    } finally {
      db.close();
    }
  } catch {
    // Unreadable database: only the default backup dir is cleaned.
  }
}

cleanBackupsDir(paths.backupDir);
if (customBackupDir.trim() !== '') {
  cleanBackupsDir(shellexpandHome(customBackupDir.trim()));
}

if (fs.existsSync(paths.dataDir)) {
  for (const entry of fs.readdirSync(paths.dataDir)) {
    if (entry.startsWith('pending-restore-') && entry.endsWith('.json')) {
      fs.rmSync(path.join(paths.dataDir, entry), { force: true });
    }
  }
}

console.log('Backups reset.');
