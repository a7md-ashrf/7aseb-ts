import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron, expect, test } from '@playwright/test';

test('first launch setup, login, treasury, product creation, cash sale and lock/unlock', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), '7aseb-e2e-'));
  const electronApp = await electron.launch({
    args: [path.resolve(__dirname, '../..')],
    env: {
      ...process.env,
      HASEB_DATA_DIR: dataDir,
      HASEB_DB_PATH: '',
      HASEB_LOG_DIR: '',
      HASEB_LOAD_DOTENV: '0',
    },
  });

  const consoleErrors: string[] = [];
  try {
    const window = await electronApp.firstWindow();
    window.on('console', (message) => {
      if (message.type() === 'error') {
        consoleErrors.push(message.text());
      }
    });
    window.on('pageerror', (error) => {
      consoleErrors.push(String(error));
    });

    await expect(window).toHaveTitle('حاسب — 7aseb');

    // Main-process runtime probe.
    const mainProbe = await electronApp.evaluate(async ({ app, BrowserWindow }) => {
      const getBuiltin = process.getBuiltinModule as (id: string) => unknown;
      const nodeModule = getBuiltin('node:module') as typeof import('node:module');
      const nodePath = getBuiltin('node:path') as typeof import('node:path');
      const requireFromApp = nodeModule.createRequire(
        nodePath.join(app.getAppPath(), 'package.json'),
      );

      interface Argon2Like {
        argon2id: number;
        hash(password: string, options: unknown): Promise<string>;
        verify(hash: string, password: string, options: unknown): Promise<boolean>;
      }
      const argon2 = requireFromApp('@node-rs/argon2') as Argon2Like;
      const secret = Buffer.from('pepper-pepper-pepper');
      const hash = await argon2.hash('UserPass123', {
        type: argon2.argon2id,
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1,
        hashLength: 32,
        secret,
      });
      const verified = await argon2.verify(hash, 'UserPass123', { secret });

      interface SharpInstance {
        resize(width: number, height: number, options: unknown): SharpInstance;
        jpeg(options: unknown): SharpInstance;
        toBuffer(): Promise<Buffer>;
        metadata(): Promise<{ width?: number; height?: number }>;
      }
      interface SharpLike {
        (input: unknown): SharpInstance;
      }
      const sharp = requireFromApp('sharp') as SharpLike;
      const jpeg = await sharp({
        create: { width: 600, height: 400, channels: 3, background: { r: 10, g: 20, b: 30 } },
      })
        .resize(512, 512, { fit: 'inside', kernel: 'lanczos3' })
        .jpeg({ quality: 82 })
        .toBuffer();
      const meta = await sharp(jpeg).metadata();

      const win = BrowserWindow.getAllWindows()[0];
      return {
        node: process.versions.node,
        electron: process.versions.electron,
        hashPrefix: hash.startsWith('$argon2id$'),
        verified,
        sharpWidth: meta.width,
        sharpHeight: meta.height,
        windowTitle: win ? win.getTitle() : null,
        windowSize: win ? win.getSize() : null,
        minimumSize: win ? win.getMinimumSize() : null,
        userData: app.getPath('userData'),
      };
    });

    expect(mainProbe.electron).toBe('45.8.2');
    expect(mainProbe.hashPrefix).toBe(true);
    expect(mainProbe.verified).toBe(true);
    expect(mainProbe.sharpWidth).toBe(512);
    expect(mainProbe.sharpHeight).toBe(341);
    expect(mainProbe.windowTitle).toBe('حاسب — 7aseb');
    expect(mainProbe.windowSize).toEqual([1360, 860]);
    expect(mainProbe.minimumSize).toEqual([1024, 700]);
    expect(mainProbe.userData).toBe(path.join(path.resolve(dataDir), 'electron'));

    // Fresh database: setup screen.
    const setupForm = window.getByTestId('setup-form');
    await expect(setupForm).toBeVisible();
    await expect(window.getByTestId('auth-split-title')).toHaveText('مرحباً بك في حاسب');

    const setupTextInputs = setupForm.locator('input[type="text"]');
    await setupTextInputs.nth(0).fill('أحمد أشرف');
    await setupTextInputs.nth(1).fill('ahmed');
    const setupPasswords = setupForm.locator('input[type="password"]');
    await setupPasswords.nth(0).fill('UserPass123');
    await setupPasswords.nth(1).fill('UserPass123');
    await setupForm.locator('button[type="submit"]').click();

    // One-time recovery code; setup stays until continue is pressed.
    const recoveryCard = window.locator('.recovery-card');
    await expect(recoveryCard).toBeVisible();
    const recoveryCode = (await recoveryCard.locator('.recovery-code').innerText()).trim();
    expect(recoveryCode).toHaveLength(32);
    await recoveryCard.getByRole('button', { name: 'متابعة' }).click();

    // Login form.
    const loginForm = window.getByTestId('login-form');
    await expect(loginForm).toBeVisible();
    await loginForm.locator('input[type="text"]').fill('ahmed');
    await loginForm.locator('input[type="password"]').fill('UserPass123');
    await loginForm.locator('button[type="submit"]').click();

    // Treasury setup is forced before the app shell appears.
    await expect(
      window.getByRole('heading', { name: 'خزينة نقاط البيع', exact: true }),
    ).toBeVisible();
    await window.locator('.compact-form-card input[type="text"]').fill('5000');
    await window.locator('.compact-form-card button.btn-primary').click();

    // App shell: login lands on the dashboard after treasury setup.
    await expect(window.getByTestId('app-frame')).toBeVisible();
    await expect(window.getByRole('heading', { name: 'لوحة التحكم', exact: true })).toBeVisible();

    // Create a product through the UI.
    await window.getByRole('button', { name: 'المنتجات' }).click();
    await window.getByRole('link', { name: 'منتج جديد' }).click();
    const productForm = window.locator('.form-card');
    await expect(productForm).toBeVisible();
    const productTextInputs = productForm.locator('input[type="text"]');
    await productTextInputs.nth(0).fill('شاي');
    await productTextInputs.nth(3).fill('35');
    await productTextInputs.nth(5).fill('20');
    await productForm.locator('input[type="number"]').nth(1).fill('10');
    await productForm.locator('.form-actions .btn-primary').click();
    await expect(window.locator('table.products-table')).toContainText('شاي');

    // Sell it for cash.
    await window.getByRole('button', { name: 'نقطة البيع' }).click();
    const productCard = window.locator('button.product-card', { hasText: 'شاي' });
    await expect(productCard).toBeVisible();
    await productCard.click();
    await expect(window.locator('.cart-lines')).toContainText('شاي');
    await window.getByTestId('pay-btn').click();
    await expect(window.locator('.payment-body')).toBeVisible();
    await window.locator('.modal-footer .btn-primary').click();
    const receiptView = window.getByTestId('receipt-view');
    await expect(receiptView).toBeVisible();
    await expect(receiptView).toContainText('شاي');
    await expect(receiptView).toContainText('35');
    await window.locator('.modal-footer .btn-secondary').click();

    // Lock screen and unlock with the password.
    await window.locator('button[aria-label="قفل الشاشة"]').click();
    const lockOverlay = window.getByTestId('lock-overlay');
    await expect(lockOverlay).toBeVisible();
    await lockOverlay.locator('input[type="password"]').fill('UserPass123');
    await window.getByTestId('lock-unlock-btn').click();
    await expect(lockOverlay).toHaveCount(0);
    await expect(window.getByTestId('app-frame')).toBeVisible();

    expect(consoleErrors).toEqual([]);
  } finally {
    await electronApp.close();
  }

  // Inspect the database written by the UI flow.
  const db = new DatabaseSync(path.join(dataDir, 'haseb.sqlite3'), { readOnly: true });
  try {
    const one = (sql: string) => (db.prepare(sql).get() as { v: number }).v;
    expect(one('SELECT COUNT(*) AS v FROM users')).toBe(1);
    expect(one("SELECT COUNT(*) AS v FROM products WHERE name = 'شاي' AND stock_qty = 9")).toBe(1);
    expect(
      one("SELECT COUNT(*) AS v FROM sales WHERE total_minor = 3500 AND payment_method = 'cash'"),
    ).toBe(1);
    expect(
      one('SELECT COUNT(*) AS v FROM sale_items WHERE quantity = 1 AND final_amount_minor = 3500'),
    ).toBe(1);
    expect(
      one(
        "SELECT COUNT(*) AS v FROM treasury_ledger_entries WHERE entry_type = 'initial' AND delta_minor = 500000",
      ),
    ).toBe(1);
    expect(
      one(
        "SELECT COUNT(*) AS v FROM treasury_ledger_entries WHERE entry_type = 'stock_purchase' AND delta_minor = -20000",
      ),
    ).toBe(1);
    expect(
      one(
        "SELECT COUNT(*) AS v FROM treasury_ledger_entries WHERE entry_type = 'sale' AND delta_minor = 3500",
      ),
    ).toBe(1);
    expect(one("SELECT COUNT(*) AS v FROM audit_events WHERE action = 'sale_completed'")).toBe(1);
    expect(one("SELECT COUNT(*) AS v FROM auth_events WHERE event_type = 'unlock'")).toBe(1);
    expect(one("SELECT COUNT(*) AS v FROM auth_events WHERE event_type = 'lock'")).toBe(1);
  } finally {
    db.close();
  }

  // The single-instance lock is released on quit.
  expect(fs.existsSync(path.join(dataDir, '.haseb.lock.d'))).toBe(false);
  expect(fs.existsSync(path.join(dataDir, '.haseb.lock'))).toBe(true);

  // The startup sequence created the daily backup.
  const dailyBackups = fs
    .readdirSync(path.join(dataDir, 'backups'))
    .filter((name) => name.endsWith('-daily.sqlite3'));
  expect(dailyBackups).toHaveLength(1);

  // Logging initialized and recorded the migrations and startup completion.
  const logDir = path.join(dataDir, 'logs');
  const logFiles = fs.readdirSync(logDir).filter((name) => name.startsWith('haseb.log.'));
  expect(logFiles.length).toBeGreaterThanOrEqual(1);
  const logText = fs.readFileSync(path.join(logDir, logFiles[0]), 'utf8');
  expect(logText).toContain('applied migration');
  expect(logText).toContain('migration=0001_init');
  expect(logText).toContain('startup complete');

  fs.rmSync(dataDir, { recursive: true, force: true });
});
