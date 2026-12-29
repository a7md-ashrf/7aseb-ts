import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Db,
  MIGRATIONS,
  checkAppInvariants,
  touchLastSeen,
  validateBackupFile,
} from '../../../src/main/data/db';
import { nowMs } from '../../../src/main/platform/clock';

const tempDirs: string[] = [];
const openDbs: Db[] = [];

function tempDir(prefix = '7aseb-db-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function testDb(): Db {
  const db = Db.openInMemory();
  openDbs.push(db);
  return db;
}

afterEach(() => {
  while (openDbs.length > 0) {
    try {
      openDbs.pop()?.close();
    } catch {
      // Already closed by the test.
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

describe('data/db (port of data/db.rs)', () => {
  it('migrates and seeds', () => {
    const db = testDb();
    const settings = db.get<{ count: number }>('SELECT COUNT(*) AS count FROM settings');
    expect(settings?.count ?? 0).toBeGreaterThanOrEqual(23);

    const dead = db.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM settings WHERE key IN (
          'allow_cashier_returns', 'refund_admin_threshold_minor',
          'manager_override_enabled', 'require_receipt_for_cashier_return',
          'business_day_mode')`,
    );
    expect(dead?.count).toBe(0);

    const fts = db.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE name='product_fts'",
    );
    expect(fts?.count).toBe(1);
    expect(db.schemaVersion()).toBe('0015_sale_offer_discounts');
    expect(MIGRATIONS).toHaveLength(15);
  });

  it('populated pre-receivables database migrates without losing history', () => {
    const conn = new DatabaseSync(':memory:');
    try {
      conn.exec('PRAGMA foreign_keys = ON;');
      for (const [version, sql] of MIGRATIONS.slice(0, 6)) {
        try {
          conn.exec(sql);
        } catch (error) {
          throw new Error(`${version}: ${(error as Error).message}`, { cause: error });
        }
      }
      conn.exec(`
        INSERT INTO users(username, display_name, password_hash, role, created_at, updated_at)
            VALUES ('u', 'User', 'hash', 'admin', 1, 1);
        INSERT INTO shifts(user_id, started_at, is_open, opening_float_minor)
            VALUES (1, 1, 1, 0);
        INSERT INTO categories(name, normalized_name, created_at, updated_at)
            VALUES ('Cat', 'cat', 1, 1);
        INSERT INTO products(sku, name, category_id, price_minor, stock_qty, created_at, updated_at)
            VALUES ('P1', 'Product', 1, 100, 5, 1, 1);
        INSERT INTO product_images(product_id, mime_type, bytes, width, height, updated_at)
            VALUES (1, 'image/jpeg', X'00', 1, 1, 1);
        INSERT INTO sales(receipt_no, shift_id, cashier_id, subtotal_minor,
            discount_total_minor, tax_total_minor, total_minor, payment_method, status,
            return_window_days, tax_rate_bps, tax_inclusive, created_at)
            VALUES ('INV-1', 1, 1, 100, 0, 0, 100, 'cash', 'completed', 3, 0, 1, 1);
        INSERT INTO sale_items(sale_id, product_id, name_snapshot, sku_snapshot,
            unit_snapshot, unit_price_minor, discount_minor, quantity, tax_minor,
            final_amount_minor, cost_snapshot_minor)
            VALUES (1, 1, 'Product', 'P1', '', 100, 0, 1, 0, 100, 50);
        INSERT INTO returns(return_no, sale_id, shift_id, processed_by, reason,
            total_minor, payment_method, created_at)
            VALUES ('RET-1', 1, 1, 1, 'reason', 100, 'cash', 1);
        INSERT INTO return_items(return_id, sale_item_id, quantity, refund_amount_minor)
            VALUES (1, 1, 1, 100);
        INSERT INTO stock_movements(product_id, delta, balance_after, movement_type,
            actor_id, created_at)
            VALUES (1, 5, 5, 'initial', 1, 1);
      `);

      conn.exec('PRAGMA foreign_keys=OFF;');
      conn.exec(MIGRATIONS[6][1]);
      const fkViolations = conn.prepare('PRAGMA foreign_key_check').all();
      expect(fkViolations).toHaveLength(0);
      conn.exec(MIGRATIONS[7][1]);
      conn.exec('PRAGMA foreign_keys=ON;');

      const item = conn
        .prepare('SELECT original_product_id, product_id, final_amount_minor FROM sale_items')
        .get() as {
        original_product_id: number;
        product_id: number | null;
        final_amount_minor: number;
      };
      expect([item.original_product_id, item.product_id, item.final_amount_minor]).toEqual([
        1, 1, 100,
      ]);

      const movement = conn
        .prepare(
          'SELECT product_name_snapshot, product_sku_snapshot, product_id FROM stock_movements',
        )
        .get() as {
        product_name_snapshot: string;
        product_sku_snapshot: string;
        product_id: number | null;
      };
      expect([
        movement.product_name_snapshot,
        movement.product_sku_snapshot,
        movement.product_id,
      ]).toEqual(['Product', 'P1', 1]);

      const settlement = conn
        .prepare('SELECT kind, amount_minor FROM return_settlements')
        .get() as { kind: string; amount_minor: number };
      expect([settlement.kind, settlement.amount_minor]).toEqual(['cash', 100]);

      expect(() => conn.exec('DELETE FROM products WHERE id = 1')).toThrow();
    } finally {
      conn.close();
    }
  });

  it('backup and startup reject unknown schema and validate all core tables', async () => {
    const db = testDb();
    const dir = tempDir();
    const backupPath = path.join(dir, 'schema-validation.sqlite3');

    await db.backupTo(backupPath);
    expect(() => validateBackupFile(backupPath)).not.toThrow();

    {
      const conn = new DatabaseSync(backupPath);
      conn.exec("INSERT INTO schema_migrations(version, applied_at) VALUES ('9999_future', 1)");
      conn.close();
    }
    expect(() => validateBackupFile(backupPath)).toThrowError(
      expect.objectContaining({ key: 'error.schema_unsupported' }),
    );
    await expect(Db.open(backupPath, dir)).rejects.toMatchObject({
      key: 'error.schema_unsupported',
    });

    {
      const conn = new DatabaseSync(backupPath);
      conn.exec("DELETE FROM schema_migrations WHERE version = '9999_future'");
      conn.exec('DROP TABLE product_fts');
      conn.close();
    }
    expect(() => validateBackupFile(backupPath)).toThrowError(
      expect.objectContaining({ key: 'error.backup_invalid' }),
    );
  });

  it('backup rejects empty schema_migrations', async () => {
    const db = testDb();
    const dir = tempDir();
    const backupPath = path.join(dir, 'schema-empty-migrations.sqlite3');

    await db.backupTo(backupPath);
    expect(() => validateBackupFile(backupPath)).not.toThrow();

    {
      const conn = new DatabaseSync(backupPath);
      conn.exec('DELETE FROM schema_migrations');
      conn.close();
    }
    expect(() => validateBackupFile(backupPath)).toThrowError(
      expect.objectContaining({ key: 'error.schema_unsupported' }),
    );
  });

  it('cleanup migration guards invariants', () => {
    const db = testDb();
    const now = nowMs();

    const columns = db.all<{ name: string }>('PRAGMA table_info(users)').map((row) => row.name);
    expect(columns).not.toContain('failed_login_count');
    expect(columns).not.toContain('locked_until');

    db.run(
      `INSERT INTO users(username, display_name, password_hash, role, created_at, updated_at)
       VALUES ('u', 'U', 'h', 'admin', ?1, ?1)`,
      now,
    );
    expect(() =>
      db.run(
        `INSERT INTO products(sku, name, price_minor, created_at, updated_at)
         VALUES ('', 'Bad', 100, ?1, ?1)`,
        now,
      ),
    ).toThrow();
    db.run(
      `INSERT INTO products(sku, name, price_minor, created_at, updated_at)
       VALUES ('P1', 'Test', 100, ?1, ?1)`,
      now,
    );

    expect(() =>
      db.run(
        `INSERT INTO shifts(user_id, started_at, is_open, opening_float_minor)
         VALUES (1, ?1, 1, -1)`,
        now,
      ),
    ).toThrow();
    db.run(
      `INSERT INTO shifts(user_id, started_at, is_open, opening_float_minor)
       VALUES (1, ?1, 1, 0)`,
      now,
    );

    db.run(
      `INSERT INTO sales(receipt_no, shift_id, cashier_id, subtotal_minor,
          discount_total_minor, tax_total_minor, total_minor, payment_method,
          status, return_window_days, tax_rate_bps, tax_inclusive, created_at)
       VALUES ('R1', 1, 1, 100, 0, 0, 100, 'cash', 'completed', 3, 0, 1, ?1)`,
      now,
    );
    db.run(
      `INSERT INTO sale_items(sale_id, original_product_id, product_id, name_snapshot, sku_snapshot,
          unit_snapshot, unit_price_minor, discount_minor, quantity, tax_minor,
          final_amount_minor, cost_snapshot_minor)
       VALUES (1, 1, 1, 'Test', 'P1', '', 100, 0, 2, 0, 100, 0)`,
    );
    expect(() => db.run('UPDATE sale_items SET refunded_quantity = 3 WHERE id = 1')).toThrow();
    expect(() =>
      db.run(
        'UPDATE sale_items SET refunded_quantity = 1, refunded_amount_minor = 101 WHERE id = 1',
      ),
    ).toThrow();

    db.run(
      `INSERT INTO categories(name, normalized_name, created_at, updated_at)
       VALUES ('A', 'a', ?1, ?1)`,
      now,
    );
    expect(() =>
      db.run(
        `INSERT INTO categories(name, normalized_name, created_at, updated_at)
         VALUES ('a', 'a', ?1, ?1)`,
        now,
      ),
    ).toThrow();

    expect(checkAppInvariants(db)).toEqual([]);
  });

  it('stock movements are append only', () => {
    const db = testDb();
    const now = nowMs();
    db.run(
      `INSERT INTO users(username, display_name, password_hash, role, created_at, updated_at)
       VALUES ('admin', 'Admin', 'hash', 'admin', ?1, ?1)`,
      now,
    );
    db.run(
      `INSERT INTO products(sku, name, price_minor, created_at, updated_at)
       VALUES ('P1', 'Test', 100, ?1, ?1)`,
      now,
    );
    db.run(
      `INSERT INTO stock_movements(original_product_id, product_id, product_name_snapshot,
          product_sku_snapshot, delta, balance_after, movement_type, actor_id, created_at)
       VALUES (1, 1, 'Test', 'P1', 5, 5, 'initial', 1, ?1)`,
      now,
    );
    expect(() => db.run('UPDATE stock_movements SET delta = 10 WHERE id = 1')).toThrow();
    expect(() => db.run('DELETE FROM stock_movements WHERE id = 1')).toThrow();
  });

  it('rejects unknown and non-contiguous schema_migrations', async () => {
    const dir = tempDir();
    const unknownPath = path.join(dir, 'unknown.sqlite3');
    {
      const conn = new DatabaseSync(unknownPath);
      conn.exec(
        `CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);
         INSERT INTO schema_migrations(version, applied_at) VALUES ('9999_future', 1);`,
      );
      conn.close();
    }
    await expect(Db.open(unknownPath, dir)).rejects.toMatchObject({
      key: 'error.schema_unsupported',
      detail: 'unsupported schema migration 9999_future',
    });

    const gapPath = path.join(dir, 'gap.sqlite3');
    {
      const conn = new DatabaseSync(gapPath);
      conn.exec(
        `CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);
         INSERT INTO schema_migrations(version, applied_at) VALUES ('0002_seed_settings', 1);`,
      );
      conn.close();
    }
    await expect(Db.open(gapPath, dir)).rejects.toMatchObject({
      key: 'error.schema_unsupported',
      detail: 'non-contiguous schema migrations',
    });
  });

  it('rejects empty schema_migrations on an existing schema', async () => {
    const dir = tempDir();
    const dbPath = path.join(dir, 'existing.sqlite3');
    {
      const conn = new DatabaseSync(dbPath);
      conn.exec(
        `CREATE TABLE users(id INTEGER PRIMARY KEY);
         CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);`,
      );
      conn.close();
    }
    await expect(Db.open(dbPath, dir)).rejects.toMatchObject({
      key: 'error.schema_unsupported',
      detail: 'empty schema_migrations on existing schema',
    });
  });

  it('creates a pre-migration backup before applying pending migrations', async () => {
    const dir = tempDir();
    const dbPath = path.join(dir, 'haseb.sqlite3');
    const backupDir = path.join(dir, 'backups');
    {
      const conn = new DatabaseSync(dbPath);
      conn.exec('PRAGMA foreign_keys = ON;');
      for (const [, sql] of MIGRATIONS.slice(0, 6)) {
        conn.exec(sql);
      }
      conn.exec(`CREATE TABLE schema_migrations (
          version TEXT PRIMARY KEY,
          applied_at INTEGER NOT NULL
      );`);
      for (const [version] of MIGRATIONS.slice(0, 6)) {
        conn
          .prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)')
          .run(version, 1);
      }
      conn.close();
    }

    const db = await Db.open(dbPath, backupDir);
    openDbs.push(db);
    expect(db.schemaVersion()).toBe('0015_sale_offer_discounts');

    const files = fs.readdirSync(backupDir);
    const preMigration = files.filter((name) => name.startsWith('pre-migration-'));
    expect(preMigration).toHaveLength(1);
    expect(() => validateBackupFile(path.join(backupDir, preMigration[0]))).not.toThrow();

    if (process.platform !== 'win32') {
      const mode = fs.statSync(path.join(backupDir, preMigration[0])).mode & 0o777;
      expect(mode).toBe(0o600);
    }
  });

  it('backs up an in-memory database and writes a delete-journal backup file', async () => {
    const db = testDb();
    const dir = tempDir();
    const destination = path.join(dir, 'nested', 'in-memory.sqlite3');

    await db.backupTo(destination);
    expect(fs.existsSync(destination)).toBe(true);
    expect(() => validateBackupFile(destination)).not.toThrow();

    if (process.platform !== 'win32') {
      expect(fs.statSync(destination).mode & 0o777).toBe(0o600);
    }
    const conn = new DatabaseSync(destination, { readOnly: true });
    try {
      const mode = conn.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
      expect(mode.journal_mode).toBe('delete');
    } finally {
      conn.close();
    }
  });

  it('restores a file database from a backup and reopens the connection', async () => {
    const dir = tempDir();
    const dbPath = path.join(dir, 'haseb.sqlite3');
    const backupPath = path.join(dir, 'backups', 'before-change.sqlite3');
    const db = await Db.open(dbPath, path.join(dir, 'backups'));
    openDbs.push(db);

    const now = nowMs();
    db.run(
      `INSERT INTO users(username, display_name, password_hash, role, created_at, updated_at)
       VALUES ('admin', 'Admin', 'hash', 'admin', ?1, ?1)`,
      now,
    );
    db.run(
      `INSERT INTO products(sku, name, price_minor, stock_qty, created_at, updated_at)
       VALUES ('P1', 'Test', 1000, 5, ?1, ?1)`,
      now,
    );
    await db.backupTo(backupPath);

    db.run('UPDATE products SET stock_qty = 99 WHERE sku = ?', 'P1');
    expect(
      db.get<{ stock_qty: number }>('SELECT stock_qty FROM products WHERE sku = ?', 'P1')
        ?.stock_qty,
    ).toBe(99);

    db.restoreFrom(backupPath);

    expect(
      db.get<{ stock_qty: number }>('SELECT stock_qty FROM products WHERE sku = ?', 'P1')
        ?.stock_qty,
    ).toBe(5);
    // The reopened connection is fully usable.
    db.run(
      `INSERT INTO products(sku, name, price_minor, stock_qty, created_at, updated_at)
       VALUES ('P2', 'After restore', 2000, 3, ?1, ?1)`,
      now,
    );
    const count = db.get<{ count: number }>('SELECT COUNT(*) AS count FROM products');
    expect(count?.count).toBe(2);
  });

  it('maps unique constraint failures to stable error keys', () => {
    const db = testDb();
    const now = nowMs();
    db.run(
      `INSERT INTO users(username, display_name, password_hash, role, created_at, updated_at)
       VALUES ('admin', 'Admin', 'hash', 'admin', ?1, ?1)`,
      now,
    );
    db.run(
      `INSERT INTO products(sku, name, price_minor, created_at, updated_at)
       VALUES ('P1', 'Test', 100, ?1, ?1)`,
      now,
    );
    expect(() =>
      db.run(
        `INSERT INTO products(sku, name, price_minor, created_at, updated_at)
         VALUES ('P1', 'Duplicate', 100, ?1, ?1)`,
        now,
      ),
    ).toThrowError(expect.objectContaining({ key: 'error.sku_taken' }));
  });

  it('touchLastSeen never moves backwards', () => {
    const db = testDb();
    touchLastSeen(db, 1000);
    expect(db.metaGet('last_seen_at')).toBe('1000');
    touchLastSeen(db, 500);
    expect(db.metaGet('last_seen_at')).toBe('1000');
    touchLastSeen(db, 2000);
    expect(db.metaGet('last_seen_at')).toBe('2000');
  });

  it('metaSet upserts and schemaVersion reads the max migration', () => {
    const db = testDb();
    db.metaSet('installed_at', '123');
    db.metaSet('installed_at', '456');
    expect(db.metaGet('installed_at')).toBe('456');
    expect(db.metaGet('missing')).toBeNull();
    expect(db.schemaVersion()).toBe('0015_sale_offer_discounts');
  });
});
