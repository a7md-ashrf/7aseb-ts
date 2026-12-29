import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { actorNew } from '../../../src/shared/domain/user';
import { APP_VERSION } from '../../../src/shared/version';
import type { Paths } from '../../../src/main/platform/paths';
import * as auth from '../../../src/main/services/auth';
import * as catalog from '../../../src/main/services/catalog';
import { initServices, type Services } from '../../../src/main/services';
import type { Db } from '../../../src/main/data/db';

const tempDirs: string[] = [];
const openServices: Services[] = [];
const extraDbs: Db[] = [];

function tempDir(prefix = '7aseb-startup-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makePaths(root: string): Paths {
  return {
    dataDir: root,
    dbPath: path.join(root, 'haseb.sqlite3'),
    backupDir: path.join(root, 'backups'),
    logDir: path.join(root, 'logs'),
    lockPath: path.join(root, '.haseb.lock'),
  };
}

async function start(paths: Paths, devBuild = false): Promise<Services> {
  const services = await initServices(paths, { devBuild });
  openServices.push(services);
  return services;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  while (openServices.length > 0) {
    try {
      openServices.pop()?.db.close();
    } catch {
      // Already closed.
    }
  }
  while (extraDbs.length > 0) {
    try {
      extraDbs.pop()?.close();
    } catch {
      // Already closed.
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

describe('services/startup (port of Services::init)', () => {
  it('initializes a fresh database with defaults and a daily backup', async () => {
    vi.stubEnv('HASEB_PASSWORD_PEPPER', '');
    vi.stubEnv('HASEB_DEV_SEED', '');
    const paths = makePaths(tempDir());

    const services = await start(paths);

    expect(services.startup.has_users).toBe(false);
    expect(services.startup.role_review_pending).toBe(false);
    expect(services.startup.treasury_initialized).toBe(false);
    expect(services.startup.clock_anomaly).toBeNull();
    expect(services.startup.ledger_mismatches).toEqual([]);
    expect(services.startup.settings.language).toBe('ar');
    expect(services.startup.settings.backup_dir).toBe(paths.backupDir);
    expect(services.db.schemaVersion()).toBe('0015_sale_offer_discounts');
    expect(services.db.metaGet('app_version')).toBe(APP_VERSION);
    expect(services.db.metaGet('schema_version')).toBe('0015_sale_offer_discounts');
    expect(services.db.metaGet('installed_at')).toMatch(/^\d+$/);
    expect(services.hasUsers()).toBe(false);
    expect(services.settings().store_name).toBe('7aseb');

    const backups = fs
      .readdirSync(paths.backupDir)
      .filter((name) => name.endsWith('-daily.sqlite3'));
    expect(backups).toHaveLength(1);
  });

  it('reports diagnostics for the open database', async () => {
    vi.stubEnv('HASEB_PASSWORD_PEPPER', '');
    vi.stubEnv('HASEB_DEV_SEED', '');
    const paths = makePaths(tempDir());
    const services = await start(paths);

    const diagnostics = services.diagnostics();
    expect(diagnostics.app_version).toBe(APP_VERSION);
    expect(diagnostics.schema_version).toBe('0015_sale_offer_discounts');
    expect(diagnostics.db_path).toBe(paths.dbPath);
    expect(diagnostics.data_dir).toBe(paths.dataDir);
    expect(diagnostics.backup_dir).toBe(paths.backupDir);
    expect(diagnostics.integrity.toLowerCase()).toBe('ok');
    expect(diagnostics.fts_ok).toBe(true);
    expect(diagnostics.pepper_enabled).toBe(false);
    expect(diagnostics.ledger_mismatches).toEqual([]);
    expect(diagnostics.invariant_violations).toEqual([]);
    expect(diagnostics.clock_anomaly).toBeNull();
    expect(diagnostics.has_users).toBe(false);
  });

  it('seeds demo data when HASEB_DEV_SEED is enabled in a dev build', async () => {
    vi.stubEnv('HASEB_PASSWORD_PEPPER', '');
    vi.stubEnv('HASEB_DEV_SEED', 'true');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const paths = makePaths(tempDir());

    const services = await start(paths, true);

    expect(services.startup.has_users).toBe(true);
    expect(services.hasUsers()).toBe(true);
    const users = services.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM users');
    expect(users?.count).toBe(2);
    const products = services.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM products');
    expect(products?.count).toBe(8);
    const categories = services.db.get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM categories',
    );
    expect(categories?.count).toBe(3);
  });

  it('ignores HASEB_DEV_SEED in a release build', async () => {
    vi.stubEnv('HASEB_PASSWORD_PEPPER', '');
    vi.stubEnv('HASEB_DEV_SEED', 'true');
    const paths = makePaths(tempDir());

    const services = await start(paths, false);

    expect(services.startup.has_users).toBe(false);
    const products = services.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM products');
    expect(products?.count).toBe(0);
  });

  it('adopts a pepper on a fresh DB and requires it on later starts', async () => {
    const pepper = Buffer.alloc(32, 5).toString('base64');
    const paths = makePaths(tempDir());

    vi.stubEnv('HASEB_PASSWORD_PEPPER', pepper);
    vi.stubEnv('HASEB_DEV_SEED', '');
    const first = await start(paths);
    expect(first.hasher.pepperEnabled()).toBe(true);
    expect(first.db.metaGet('password_pepper_enabled')).toBe('1');
    expect(first.db.metaGet('pepper_verifier')?.startsWith('$argon2id$')).toBe(true);
    first.db.close();
    openServices.pop();

    // Same pepper works.
    const second = await start(paths);
    expect(second.hasher.pepperEnabled()).toBe(true);
    second.db.close();
    openServices.pop();

    // Missing pepper fails startup.
    vi.stubEnv('HASEB_PASSWORD_PEPPER', '');
    await expect(initServices(paths)).rejects.toMatchObject({ key: 'error.pepper_missing' });

    // Invalid base64 pepper fails with pepper_invalid.
    vi.stubEnv('HASEB_PASSWORD_PEPPER', 'not base64!!');
    await expect(initServices(paths)).rejects.toMatchObject({ key: 'error.pepper_invalid' });
  });

  it('does not adopt a pepper onto an existing unpeppered database', async () => {
    vi.stubEnv('HASEB_PASSWORD_PEPPER', '');
    vi.stubEnv('HASEB_DEV_SEED', '');
    const paths = makePaths(tempDir());
    const first = await start(paths);
    // Simulate a legacy DB with a user but no pepper marker.
    auth.setupFirstUser(
      first.db,
      first.hasher,
      'ahmed',
      'Ahmed',
      'UserPass123',
      'UserPass123',
      false,
    );
    first.db.run("DELETE FROM app_meta WHERE key = 'password_pepper_enabled'");
    first.db.run("DELETE FROM app_meta WHERE key = 'pepper_verifier'");
    first.db.close();
    openServices.pop();

    vi.stubEnv('HASEB_PASSWORD_PEPPER', Buffer.alloc(32, 9).toString('base64'));
    const second = await start(paths);
    expect(second.hasher.pepperEnabled()).toBe(false);
    expect(second.db.metaGet('password_pepper_enabled')).toBe('0');
    expect(second.db.metaGet('pepper_verifier')).toBeNull();
  });

  it('ignores a pepper when the DB marker says pepper disabled', async () => {
    vi.stubEnv('HASEB_PASSWORD_PEPPER', '');
    vi.stubEnv('HASEB_DEV_SEED', '');
    const paths = makePaths(tempDir());
    const first = await start(paths);
    expect(first.db.metaGet('password_pepper_enabled')).toBe('0');
    first.db.close();
    openServices.pop();

    vi.stubEnv('HASEB_PASSWORD_PEPPER', Buffer.alloc(32, 7).toString('base64'));
    const second = await start(paths);
    expect(second.hasher.pepperEnabled()).toBe(false);
  });

  it('closes stale shifts and audits clock anomaly and ledger mismatch on startup', async () => {
    vi.stubEnv('HASEB_PASSWORD_PEPPER', '');
    vi.stubEnv('HASEB_DEV_SEED', '');
    const paths = makePaths(tempDir());
    const first = await start(paths);

    const setupResult = auth.setupFirstUser(
      first.db,
      first.hasher,
      'ahmed',
      'Ahmed',
      'UserPass123',
      'UserPass123',
      false,
    );
    const loginOutcome = auth.login(first.db, first.hasher, 'ahmed', 'UserPass123', 0);
    if (loginOutcome.type !== 'LoggedIn' || !loginOutcome.session.shift) {
      throw new Error('expected logged-in session with shift');
    }
    const actor = actorNew(loginOutcome.session.user.id, loginOutcome.session.shift.id);
    const product = catalog.createProduct(actor, first.db, {
      sku: null,
      barcode: null,
      name: 'Test Product',
      description: '',
      category_id: null,
      price_minor: 1_000,
      discount_price_minor: null,
      cost_minor: 500,
      initial_stock: 5,
      reorder_level: 1,
      is_active: true,
    });
    // Drift the cached stock so startup detects a ledger mismatch.
    first.db.run('UPDATE products SET stock_qty = 3 WHERE id = ?1', product.id);
    // Pretend the clock moved forward by 2 minutes since last seen.
    first.db.metaSet('last_seen_at', String(Date.now() + 120_000));
    expect(setupResult.user.role).toBe('admin');
    first.db.close();
    openServices.pop();

    const second = await start(paths);
    expect(second.startup.has_users).toBe(true);
    expect(second.startup.clock_anomaly).toContain('clock moved backwards by');
    expect(second.startup.ledger_mismatches).toHaveLength(1);
    expect(second.startup.ledger_mismatches[0].product_id).toBe(product.id);

    const openShift = second.db.get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM shifts WHERE is_open = 1',
    );
    expect(openShift?.count).toBe(0);
    const auditRows = second.db
      .all<{ action: string }>(
        "SELECT action FROM audit_events WHERE action IN ('clock_anomaly','shift_auto_closed','ledger_mismatch')",
      )
      .map((row) => row.action);
    expect(auditRows).toContain('clock_anomaly');
    expect(auditRows).toContain('shift_auto_closed');
    expect(auditRows).toContain('ledger_mismatch');
  });

  it('keeps a custom backup directory and writes the daily backup there', async () => {
    vi.stubEnv('HASEB_PASSWORD_PEPPER', '');
    vi.stubEnv('HASEB_DEV_SEED', '');
    const root = tempDir();
    const paths = makePaths(root);
    const customBackupDir = path.join(root, 'custom-backups');
    const first = await start(paths);
    first.db.run("UPDATE settings SET value = ?1 WHERE key = 'backup_dir'", customBackupDir);
    first.db.close();
    openServices.pop();

    const second = await start(paths);
    expect(second.startup.settings.backup_dir).toBe(customBackupDir);
    const backups = fs
      .readdirSync(customBackupDir)
      .filter((name) => name.endsWith('-daily.sqlite3'));
    expect(backups).toHaveLength(1);
  });
});
