import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureDirs, resolvePaths, shellexpandHome } from '../../src/main/platform/paths';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('platform/paths (port of platform/paths.rs)', () => {
  it('uses OS defaults when no environment override is set', () => {
    vi.stubEnv('HASEB_DATA_DIR', '');
    vi.stubEnv('HASEB_DB_PATH', '');
    vi.stubEnv('HASEB_LOG_DIR', '');

    const paths = resolvePaths();

    if (process.platform === 'darwin') {
      expect(paths.dataDir).toBe(
        path.join(os.homedir(), 'Library', 'Application Support', '7aseb'),
      );
    } else if (process.platform === 'win32') {
      expect(paths.dataDir).toBe(path.join(process.env.APPDATA || '', '7aseb'));
    } else {
      expect(paths.dataDir).toBe(
        path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), '7aseb'),
      );
    }
    expect(paths.dbPath).toBe(path.join(paths.dataDir, 'haseb.sqlite3'));
    expect(paths.backupDir).toBe(path.join(paths.dataDir, 'backups'));
    expect(paths.logDir).toBe(path.join(paths.dataDir, 'logs'));
    expect(paths.lockPath).toBe(path.join(paths.dataDir, '.haseb.lock'));
  });

  it('honors HASEB_DATA_DIR, HASEB_DB_PATH and HASEB_LOG_DIR', () => {
    vi.stubEnv('HASEB_DATA_DIR', '/tmp/haseb-data');
    vi.stubEnv('HASEB_DB_PATH', '/tmp/elsewhere/custom.sqlite3');
    vi.stubEnv('HASEB_LOG_DIR', '/tmp/haseb-logs');

    const paths = resolvePaths();

    expect(paths.dataDir).toBe('/tmp/haseb-data');
    expect(paths.dbPath).toBe('/tmp/elsewhere/custom.sqlite3');
    expect(paths.backupDir).toBe(path.join('/tmp/haseb-data', 'backups'));
    expect(paths.logDir).toBe('/tmp/haseb-logs');
    expect(paths.lockPath).toBe(path.join('/tmp/haseb-data', '.haseb.lock'));
  });

  it('expands a leading ~/ like the Rust shellexpand_home helper', () => {
    vi.stubEnv('HASEB_DATA_DIR', '~/7aseb-test-data');
    vi.stubEnv('HASEB_DB_PATH', '');
    vi.stubEnv('HASEB_LOG_DIR', '');

    const paths = resolvePaths();

    expect(paths.dataDir).toBe(path.join(os.homedir(), '7aseb-test-data'));
  });

  it('treats blank overrides as unset', () => {
    vi.stubEnv('HASEB_DATA_DIR', '   ');
    vi.stubEnv('HASEB_DB_PATH', '');
    vi.stubEnv('HASEB_LOG_DIR', '');

    const paths = resolvePaths();

    expect(paths.dataDir).not.toBe('   ');
    expect(paths.dataDir.endsWith('7aseb')).toBe(true);
  });

  it('createPrivateDir/ensureDirs create the directory tree with 0700 on unix', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), '7aseb-paths-'));
    const dataDir = path.join(root, 'nested', 'data');
    const overrides: Record<string, string> = {
      HASEB_DATA_DIR: dataDir,
      HASEB_DB_PATH: path.join(root, 'db-in-its-own-dir', 'haseb.sqlite3'),
      HASEB_LOG_DIR: '',
    };
    for (const [key, value] of Object.entries(overrides)) {
      vi.stubEnv(key, value);
    }

    try {
      const paths = resolvePaths();
      ensureDirs(paths);

      expect(fs.existsSync(paths.dataDir)).toBe(true);
      expect(fs.existsSync(paths.backupDir)).toBe(true);
      expect(fs.existsSync(paths.logDir)).toBe(true);
      expect(fs.existsSync(path.dirname(paths.dbPath))).toBe(true);

      if (process.platform !== 'win32') {
        const mode = fs.statSync(paths.dataDir).mode & 0o777;
        expect(mode).toBe(0o700);
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('shellexpandHome leaves non-~/ paths untouched', () => {
    expect(shellexpandHome('/absolute/path')).toBe('/absolute/path');
    expect(shellexpandHome('relative/path')).toBe('relative/path');
    expect(shellexpandHome('~user/path')).toBe('~user/path');
    expect(shellexpandHome('~/x')).toBe(path.join(os.homedir(), 'x'));
  });
});
