import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { settingsDefault } from '../../src/shared/domain/settings';
import { cartAdd, cartDefault, lineFor } from '../../src/shared/domain/sale';
import type { Actor, User } from '../../src/shared/domain/user';
import type { Product } from '../../src/shared/domain/product';
import { COMMAND_NAMES, COMMAND_NAMES_COMPLETE } from '../../src/shared/ipc';
import { Db } from '../../src/main/data/db';
import * as auditRepo from '../../src/main/data/audit';
import * as settingsRepo from '../../src/main/data/settings';
import * as usersRepo from '../../src/main/data/users';
import {
  buildRegistry,
  createDispatch,
  defaultAppControls,
  type AppControls,
  type CommandRegistry,
} from '../../src/main/ipc/commands';
import { PasswordHasher } from '../../src/main/services/password';
import type { Services } from '../../src/main/services';
import { APP_VERSION } from '../../src/shared/version';

const openedDbs: Db[] = [];
const tempDirs: string[] = [];

function tempDir(prefix = '7aseb-ipc-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeServices(): Services {
  const db = Db.openInMemory();
  openedDbs.push(db);
  return {
    db,
    paths: {
      dataDir: '/tmp/data',
      dbPath: '/tmp/data/haseb.sqlite3',
      backupDir: '/tmp/data/backups',
      logDir: '/tmp/data/logs',
      lockPath: '/tmp/data/.haseb.lock',
    },
    hasher: new PasswordHasher(null),
    sqliteVersion: '3.50.4',
    startup: {
      has_users: false,
      role_review_pending: false,
      treasury_initialized: false,
      settings: settingsDefault(),
      clock_anomaly: null,
      ledger_mismatches: [],
    },
    settings: () => settingsRepo.load(db),
    hasUsers: () => usersRepo.countUsers(db) > 0,
    diagnostics: () => {
      throw new Error('not used');
    },
  };
}

function fakeControls(overrides: Partial<AppControls> = {}): AppControls {
  return { ...defaultAppControls(), ...overrides };
}

afterEach(() => {
  while (openedDbs.length > 0) {
    try {
      openedDbs.pop()?.close();
    } catch {
      // Already closed.
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

describe('ipc command registry and dispatch', () => {
  it('covers every declared command name with a handler', () => {
    const registry = buildRegistry();
    expect(COMMAND_NAMES_COMPLETE).toBe(true);
    expect(new Set(COMMAND_NAMES).size).toBe(COMMAND_NAMES.length);
    expect(registry.names()).toEqual([...COMMAND_NAMES].sort());
  });

  it('dispatches system commands with the app version and SQLite version', async () => {
    const services = makeServices();
    const dispatch = createDispatch(services, buildRegistry());

    const ping = await dispatch({ group: 'system', method: 'ping', args: null });
    expect(ping.ok).toBe(true);
    if (ping.ok) {
      expect(ping.value).toMatchObject({
        appVersion: APP_VERSION,
        node: process.versions.node,
        sqliteVersion: '3.50.4',
        schemaVersion: '0015_sale_offer_discounts',
      });
    }

    const paths = await dispatch({ group: 'system', method: 'getPaths', args: null });
    expect(paths).toEqual({ ok: true, value: services.paths });

    const startup = await dispatch({ group: 'system', method: 'startup', args: null });
    expect(startup.ok).toBe(true);
    if (startup.ok) {
      expect(startup.value).toMatchObject({
        has_users: false,
        role_review_pending: false,
        treasury_initialized: false,
      });
    }

    const hasUsers = await dispatch({ group: 'system', method: 'hasUsers', args: null });
    expect(hasUsers).toEqual({ ok: true, value: false });
  });

  it('serializes service AppErrors with stable keys', async () => {
    const services = makeServices();
    const dispatch = createDispatch(services, buildRegistry());

    const missingProduct = await dispatch({
      group: 'catalog',
      method: 'findProduct',
      args: { id: 999 },
    });
    expect(missingProduct).toEqual({
      ok: false,
      error: { key: 'error.product_missing', detail: null },
    });

    const bogusActor: Actor = { user_id: 12345, shift_id: null };
    const noUser = await dispatch({
      group: 'users',
      method: 'list',
      args: { actor: bogusActor },
    });
    expect(noUser.ok).toBe(false);
    if (!noUser.ok) {
      expect(noUser.error.key).toBe('error.user_missing');
    }
  });

  it('maps plain thrown errors to unexpected_error', async () => {
    const services = makeServices();
    const registry = buildRegistry();
    registry.add('system.hasUsers', () => {
      throw new Error('kaboom');
    });
    const dispatch = createDispatch(services, registry);
    const result = await dispatch({ group: 'system', method: 'hasUsers', args: null });
    expect(result).toEqual({
      ok: false,
      error: { key: 'unexpected_error', detail: 'kaboom' },
    });
  });

  it('rejects unknown commands and malformed requests', async () => {
    const dispatch = createDispatch(makeServices(), buildRegistry());

    const unknown = await dispatch({ group: 'nope', method: 'missing', args: null });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.error.key).toBe('unexpected_error');
      expect(unknown.error.detail).toContain('nope.missing');
    }

    const malformed = await dispatch(null as never);
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.error.detail).toBe('malformed ipc request');
    }
  });

  it('rejects non-object arguments for commands that take an object', async () => {
    const dispatch = createDispatch(makeServices(), buildRegistry());
    const result = await dispatch({
      group: 'system',
      method: 'logClockAnomaly',
      args: null,
    });
    expect(result).toEqual({
      ok: false,
      error: { key: 'unexpected_error', detail: 'invalid command arguments' },
    });
  });

  it('awaits async handlers and processes a picked image', async () => {
    const dir = tempDir();
    const file = path.join(dir, 'product.png');
    await sharp({
      create: { width: 600, height: 400, channels: 3, background: { r: 30, g: 60, b: 90 } },
    })
      .png()
      .toFile(file);

    const services = makeServices();
    const controls = fakeControls({ pickImageFile: async () => file });
    const dispatch = createDispatch(services, buildRegistry(controls));

    const result = await dispatch({ group: 'dialog', method: 'pickImage', args: null });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const value = result.value as { data_url: string; bytes_base64: string };
      expect(value.data_url.startsWith('data:image/jpeg;base64,')).toBe(true);
      const bytes = Buffer.from(value.bytes_base64, 'base64');
      expect(bytes[0]).toBe(0xff);
      expect(bytes[1]).toBe(0xd8);
      expect(bytes.length).toBeLessThanOrEqual(256 * 1024);
    }
  });

  it('returns null from pickImage and pickBackupFile when the dialog is canceled', async () => {
    const dispatch = createDispatch(
      makeServices(),
      buildRegistry(
        fakeControls({ pickImageFile: async () => null, pickBackupFile: async () => null }),
      ),
    );
    expect(await dispatch({ group: 'dialog', method: 'pickImage', args: null })).toEqual({
      ok: true,
      value: null,
    });
    expect(await dispatch({ group: 'dialog', method: 'pickBackupFile', args: null })).toEqual({
      ok: true,
      value: null,
    });
  });

  it('returns the selected backup path', async () => {
    const dispatch = createDispatch(
      makeServices(),
      buildRegistry(fakeControls({ pickBackupFile: async () => '/tmp/x/backup.sqlite3' })),
    );
    const result = await dispatch({ group: 'dialog', method: 'pickBackupFile', args: null });
    expect(result).toEqual({ ok: true, value: '/tmp/x/backup.sqlite3' });
  });

  it('saveCsv dialog writes the file, appends .csv when missing, and reports cancel', async () => {
    const dir = tempDir();
    const chosen = path.join(dir, 'report-without-ext');

    const withSave = createDispatch(
      makeServices(),
      buildRegistry(fakeControls({ saveCsvFile: async () => chosen })),
    );
    const saved = await withSave({
      group: 'dialog',
      method: 'saveCsv',
      args: { file_name: 'report.csv', contents: '\uFEFFa,b\n' },
    });
    expect(saved).toEqual({ ok: true, value: true });
    expect(fs.readFileSync(`${chosen}.csv`, 'utf8')).toBe('\uFEFFa,b\n');

    const withExtension = path.join(dir, 'exact.csv');
    const withSaveExt = createDispatch(
      makeServices(),
      buildRegistry(fakeControls({ saveCsvFile: async () => withExtension })),
    );
    expect(
      await withSaveExt({
        group: 'dialog',
        method: 'saveCsv',
        args: { file_name: 'exact.csv', contents: 'x' },
      }),
    ).toEqual({ ok: true, value: true });
    expect(fs.readFileSync(withExtension, 'utf8')).toBe('x');

    const canceled = createDispatch(
      makeServices(),
      buildRegistry(fakeControls({ saveCsvFile: async () => null })),
    );
    expect(
      await canceled({
        group: 'dialog',
        method: 'saveCsv',
        args: { file_name: 'report.csv', contents: 'x' },
      }),
    ).toEqual({ ok: true, value: false });
  });

  it('system.quit calls the quit control', async () => {
    let quitCalls = 0;
    const dispatch = createDispatch(
      makeServices(),
      buildRegistry(
        fakeControls({
          quit: () => {
            quitCalls += 1;
          },
        }),
      ),
    );
    const result = await dispatch({ group: 'system', method: 'quit', args: null });
    expect(result).toEqual({ ok: true, value: undefined });
    expect(quitCalls).toBe(1);
  });

  it('round-trips setup, login, catalog, reports, settings, backup and audit commands', async () => {
    const services = makeServices();
    const dir = tempDir();
    services.paths = {
      dataDir: dir,
      dbPath: path.join(dir, 'haseb.sqlite3'),
      backupDir: path.join(dir, 'backups'),
      logDir: path.join(dir, 'logs'),
      lockPath: path.join(dir, '.haseb.lock'),
    };
    const dispatch = createDispatch(services, buildRegistry());

    // auth
    const setup = await dispatch({
      group: 'auth',
      method: 'setupFirstUser',
      args: {
        username: 'ahmed',
        display_name: 'Ahmed Ashraf',
        password: 'UserPass123',
        confirm: 'UserPass123',
        with_recovery: true,
      },
    });
    expect(setup.ok).toBe(true);
    if (!setup.ok) {
      throw new Error('setup failed');
    }
    const setupValue = setup.value as { user: User; recovery_code: string | null };
    expect(setupValue.user.role).toBe('admin');
    expect(setupValue.recovery_code).not.toBeNull();

    const secondSetup = await dispatch({
      group: 'auth',
      method: 'setupFirstUser',
      args: {
        username: 'other',
        display_name: 'Other',
        password: 'UserPass123',
        confirm: 'UserPass123',
        with_recovery: false,
      },
    });
    expect(secondSetup.ok).toBe(false);
    if (!secondSetup.ok) {
      expect(secondSetup.error.key).toBe('error.setup_completed');
    }

    const wrongLogin = await dispatch({
      group: 'auth',
      method: 'login',
      args: { username: 'ahmed', password: 'WrongPass123', opening_float_minor: 0 },
    });
    expect(wrongLogin.ok).toBe(false);
    if (!wrongLogin.ok) {
      expect(wrongLogin.error.key).toBe('auth.invalid_credentials');
    }

    const login = await dispatch({
      group: 'auth',
      method: 'login',
      args: { username: 'ahmed', password: 'UserPass123', opening_float_minor: 0 },
    });
    expect(login.ok).toBe(true);
    if (!login.ok) {
      throw new Error('login failed');
    }
    const loginValue = login.value as {
      type: string;
      session?: { user: User; shift: { id: number } | null };
    };
    expect(loginValue.type).toBe('LoggedIn');
    const session = loginValue.session;
    if (!session || !session.shift) {
      throw new Error('expected session with shift');
    }
    const actor: Actor = { user_id: session.user.id, shift_id: session.shift.id };

    // startup flags update
    expect(await dispatch({ group: 'system', method: 'hasUsers', args: null })).toEqual({
      ok: true,
      value: true,
    });

    // catalog
    const category = await dispatch({
      group: 'catalog',
      method: 'createCategory',
      args: { actor, name: 'Drinks' },
    });
    expect(category.ok).toBe(true);
    if (!category.ok) {
      throw new Error('category failed');
    }
    const categoryId = (category.value as { id: number }).id;

    const created = await dispatch({
      group: 'catalog',
      method: 'createProduct',
      args: {
        actor,
        new_product: {
          sku: null,
          barcode: null,
          name: 'Tea',
          description: 'Black tea',
          category_id: categoryId,
          price_minor: 3500,
          discount_price_minor: null,
          cost_minor: 2200,
          initial_stock: 10,
          reorder_level: 2,
          is_active: true,
        },
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) {
      throw new Error('product failed');
    }
    expect((created.value as { sku: string }).sku).toMatch(/^P\d{6}$/);

    const listed = await dispatch({
      group: 'catalog',
      method: 'listProducts',
      args: {
        actor,
        filter: {
          query: '',
          category_id: null,
          only_active: true,
          low_stock: false,
          limit: 100,
          offset: 0,
        },
      },
    });
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect((listed.value as unknown[]).length).toBe(1);
    }

    // reports
    const dashboard = await dispatch({
      group: 'reports',
      method: 'dashboard',
      args: { actor },
    });
    expect(dashboard.ok).toBe(true);
    if (dashboard.ok) {
      expect((dashboard.value as { total_products: number }).total_products).toBe(1);
      expect((dashboard.value as { low_stock_count: number }).low_stock_count).toBe(0);
    }

    // settings
    const loaded = await dispatch({ group: 'settings', method: 'load', args: null });
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) {
      throw new Error('settings load failed');
    }
    const currentSettings = loaded.value as ReturnType<typeof settingsDefault>;
    const updated = await dispatch({
      group: 'settings',
      method: 'update',
      args: { actor, settings: { ...currentSettings, store_name: 'متجر الاختبار' } },
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect((updated.value as { store_name: string }).store_name).toBe('متجر الاختبار');
    }

    // backup
    const backupDir = await dispatch({
      group: 'backup',
      method: 'backupDir',
      args: { settings: currentSettings },
    });
    expect(backupDir).toEqual({ ok: true, value: path.join(dir, 'backups') });

    const createdBackup = await dispatch({
      group: 'backup',
      method: 'createBackup',
      args: { reason: 'manual', actor_id: actor.user_id, shift_id: actor.shift_id },
    });
    expect(createdBackup.ok).toBe(true);
    if (!createdBackup.ok) {
      throw new Error('backup failed');
    }
    const backupPath = createdBackup.value as string;
    expect(fs.existsSync(backupPath)).toBe(true);

    const backupList = await dispatch({ group: 'backup', method: 'list', args: null });
    expect(backupList.ok).toBe(true);
    if (backupList.ok) {
      expect((backupList.value as Array<{ path: string }>).some((b) => b.path === backupPath)).toBe(
        true,
      );
    }
    const validate = await dispatch({
      group: 'backup',
      method: 'validate',
      args: { path: backupPath },
    });
    expect(validate.ok).toBe(true);
    const size = await dispatch({
      group: 'backup',
      method: 'formatSize',
      args: { bytes: 1024 },
    });
    expect(size).toEqual({ ok: true, value: '1 KB' });

    // clock anomaly audit
    const now = Date.now();
    const clock = await dispatch({
      group: 'system',
      method: 'logClockAnomaly',
      args: { detail: 'test jump', now },
    });
    expect(clock.ok).toBe(true);
    const rows = auditRepo.list(services.db, {
      actor_id: null,
      action: 'clock_anomaly',
      from: null,
      to: null,
      limit: 10,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].details_json).toContain('test jump');
  });

  it('routes checkout and report summary through the registry', async () => {
    const services = makeServices();
    const dispatch = createDispatch(services, buildRegistry());

    await dispatch({
      group: 'auth',
      method: 'setupFirstUser',
      args: {
        username: 'ahmed',
        display_name: 'Ahmed Ashraf',
        password: 'UserPass123',
        confirm: 'UserPass123',
        with_recovery: false,
      },
    });
    const login = await dispatch({
      group: 'auth',
      method: 'login',
      args: { username: 'ahmed', password: 'UserPass123', opening_float_minor: 0 },
    });
    if (!login.ok) {
      throw new Error('login failed');
    }
    const session = (
      login.value as {
        session: { user: { id: number }; shift: { id: number } };
      }
    ).session;
    const actor: Actor = { user_id: session.user.id, shift_id: session.shift.id };

    const created = await dispatch({
      group: 'catalog',
      method: 'createProduct',
      args: {
        actor,
        new_product: {
          sku: null,
          barcode: null,
          name: 'Tea',
          description: '',
          category_id: null,
          price_minor: 3500,
          discount_price_minor: null,
          cost_minor: 2200,
          initial_stock: 5,
          reorder_level: 1,
          is_active: true,
        },
      },
    });
    if (!created.ok) {
      throw new Error('create product failed');
    }
    const product = created.value as Product;

    const cart = cartDefault();
    cartAdd(cart, lineFor(product, 1));
    const sale = await dispatch({
      group: 'checkout',
      method: 'checkout',
      args: {
        actor,
        request: {
          cart,
          payment_method: 'cash',
          cash_received_minor: 5000,
          credit: null,
          offer_discount_minor: 0,
          offer_note: null,
        },
      },
    });
    expect(sale.ok).toBe(true);
    if (sale.ok) {
      expect((sale.value as { sale: { total_minor: number } }).sale.total_minor).toBe(3500);
      expect((sale.value as { sale: { change_minor: number } }).sale.change_minor).toBe(1500);
    }

    const change = await dispatch({
      group: 'checkout',
      method: 'changeFor',
      args: { total_minor: 3500, received_minor: 5000 },
    });
    expect(change).toEqual({ ok: true, value: 1500 });

    const summary = await dispatch({
      group: 'reports',
      method: 'reportSummary',
      args: { actor, from: 0, to: Number(9223372036854775807n), cashier_id: null },
    });
    expect(summary).toEqual({
      ok: true,
      value: {
        profit_minor: 1300,
        gross_minor: 3500,
        refunds_minor: 0,
        net_minor: 3500,
      },
    });
  });

  it('maps registry runtime validation errors to unexpected_error', () => {
    const registry: CommandRegistry = buildRegistry();
    expect(registry.get('system.ping')).toBeTypeOf('function');
    const dispatch = createDispatch(makeServices(), registry);
    return expect(
      dispatch({ group: 'auth', method: 'login', args: 'not-an-object' }),
    ).resolves.toEqual({
      ok: false,
      error: { key: 'unexpected_error', detail: 'invalid command arguments' },
    });
  });
});
