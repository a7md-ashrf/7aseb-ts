import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

test('electron app boots with node:sqlite, argon2 and sharp', async () => {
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

  try {
    const window = await electronApp.firstWindow();
    await expect(window).toHaveTitle('حاسب — 7aseb');
    await expect(window.getByTestId('app-shell')).toBeVisible();
    await expect(window.getByTestId('ping-result')).toContainText('SQLite:');

    const mainProbe = await electronApp.evaluate(async ({ app, BrowserWindow }) => {
      const getBuiltin = process.getBuiltinModule as (id: string) => unknown;
      const nodeModule = getBuiltin('node:module') as typeof import('node:module');
      const nodePath = getBuiltin('node:path') as typeof import('node:path');
      const requireFromApp = nodeModule.createRequire(
        nodePath.join(app.getAppPath(), 'package.json'),
      );

      const argon2 = requireFromApp('argon2') as typeof import('argon2');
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

    const ping = await window.getByTestId('ping-result').innerText();
    expect(ping).toContain('0.1.0');
    expect(ping).toContain('SQLite: 3.');
  } finally {
    await electronApp.close();
  }

  // The single-instance lock is released on quit.
  expect(fs.existsSync(path.join(dataDir, '.haseb.lock.d'))).toBe(false);
  expect(fs.existsSync(path.join(dataDir, '.haseb.lock'))).toBe(true);
  fs.rmSync(dataDir, { recursive: true, force: true });
});
