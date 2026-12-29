/**
 * Port of the window setup in 7aseb-rs/src/main.rs
 * (title `حاسب — 7aseb`, 1360×860, min 1024×700, `assets/7-logo.png` icon).
 */
import { app, BrowserWindow, nativeImage, shell } from 'electron';
import path from 'node:path';

export const APP_TITLE = 'حاسب — 7aseb';

const WINDOW_WIDTH = 1360;
const WINDOW_HEIGHT = 860;
const MIN_WIDTH = 1024;
const MIN_HEIGHT = 700;
const BACKGROUND_COLOR = '#f6f7fd';

/** Resolve a file under the verbatim-copied `assets/` directory. */
export function resolveAssetPath(...segments: string[]): string {
  const base = app.isPackaged ? process.resourcesPath : app.getAppPath();
  return path.join(base, 'assets', ...segments);
}

export function createMainWindow(): BrowserWindow {
  const icon = nativeImage.createFromPath(resolveAssetPath('7-logo.png'));
  const window = new BrowserWindow({
    title: APP_TITLE,
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    icon: icon.isEmpty() ? undefined : icon,
    show: false,
    backgroundColor: BACKGROUND_COLOR,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.once('ready-to-show', () => {
    window.show();
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Hash-based routing means in-app navigation never needs a real navigation.
  window.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devServerUrl) {
    void window.loadURL(devServerUrl);
  } else {
    void window.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  return window;
}
