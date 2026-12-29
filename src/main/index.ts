/**
 * Port of 7aseb-rs/src/main.rs
 *
 * Bootstrap order matters:
 *   dotenv → paths → data dirs → Electron userData → single-instance lock →
 *   services → IPC → window.
 *
 * Electron's own profile/cache lives in `<dataDir>/electron` so the
 * Rust-compatible data directory stays clean.
 */
import { app, BrowserWindow, dialog, nativeImage } from 'electron';
import path from 'node:path';
import dotenv from 'dotenv';
import { toAppError } from '@shared/domain/errors';
import { t } from '@shared/i18n';
import { registerIpc } from './ipc/register';
import { initLogging } from './platform/logging';
import { ensureDirs, resolvePaths, type Paths } from './platform/paths';
import { acquireInstanceLock, type InstanceLock } from './platform/single_instance';
import { initServices, type Services } from './services';
import { APP_TITLE, createMainWindow, resolveAssetPath } from './window';

let instanceLock: InstanceLock | null = null;
let services: Services | null = null;
let quitting = false;

function loadDotenv(): void {
  const flag = process.env.HASEB_LOAD_DOTENV;
  const requested = flag === '1' || flag?.toLowerCase() === 'true';
  if (!app.isPackaged || requested) {
    dotenv.config({ quiet: true });
  }
}

function failStartup(error: unknown): void {
  const failure = toAppError(error);
  const message = `تعذر تشغيل حاسب:\n${t('ar', failure.key)}\n\n${failure.detail ?? ''}`;
  console.error(message);
  try {
    dialog.showErrorBox(APP_TITLE, message);
  } catch {
    // The console line above is the fallback if dialogs are unavailable.
  }
  app.exit(1);
}

function bootstrap(): void {
  loadDotenv();

  let paths: Paths;
  try {
    paths = resolvePaths();
    ensureDirs(paths);
    app.setPath('userData', path.join(paths.dataDir, 'electron'));
  } catch (error) {
    failStartup(error);
    return;
  }

  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window) {
      if (window.isMinimized()) {
        window.restore();
      }
      window.focus();
    }
  });

  void (async () => {
    try {
      instanceLock = await acquireInstanceLock(paths.lockPath);
      try {
        initLogging(paths.logDir);
      } catch (error) {
        console.error(`logging unavailable: ${toAppError(error).logDetail()}`);
      }
      services = await initServices(paths, { devBuild: !app.isPackaged });
      registerIpc(services);
      await app.whenReady();

      if (process.platform === 'darwin' && app.dock) {
        const icon = nativeImage.createFromPath(resolveAssetPath('7-logo.png'));
        if (!icon.isEmpty()) {
          app.dock.setIcon(icon);
        }
      }

      createMainWindow();
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createMainWindow();
        }
      });
    } catch (error) {
      failStartup(error);
    }
  })();
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (!instanceLock || quitting) {
    return;
  }
  const lock = instanceLock;
  event.preventDefault();
  quitting = true;
  void lock.release().finally(() => {
    instanceLock = null;
    app.quit();
  });
});

bootstrap();
