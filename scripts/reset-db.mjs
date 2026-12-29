import fs from 'node:fs';
import path from 'node:path';
import { assertAppNotRunning, noteDotenv, resolveResetPaths } from './reset-common.mjs';

noteDotenv();
assertAppNotRunning('database');
const paths = resolveResetPaths();

const targets = [
  paths.dbPath,
  `${paths.dbPath}-wal`,
  `${paths.dbPath}-shm`,
  `${paths.dbPath}-journal`,
  paths.lockPath,
  `${paths.lockPath}.d`,
];

for (const target of targets) {
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
    console.log(`removed ${target}`);
  }
}

try {
  for (const entry of fs.readdirSync(paths.backupDir)) {
    if (entry.startsWith('pending-restore-') && entry.endsWith('.json')) {
      const marker = path.join(paths.backupDir, entry);
      fs.rmSync(marker, { force: true });
      console.log(`removed ${marker}`);
    }
  }
} catch {
  // Backup directory does not exist yet.
}

console.log('Database reset. The app will recreate it on next launch.');
