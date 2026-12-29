import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  type OpenDialogOptions,
  type SaveDialogOptions,
} from 'electron';
import { IPC_CHANNEL, type IpcRequest } from '@shared/ipc';
import type { Services } from '../services';
import { buildRegistry, createDispatch, type AppControls } from './commands';

function parentWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
}

async function showOpenDialog(options: OpenDialogOptions): Promise<string | null> {
  const parent = parentWindow();
  const result = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0];
}

async function showSaveDialog(options: SaveDialogOptions): Promise<string | null> {
  const parent = parentWindow();
  const result = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) {
    return null;
  }
  return result.filePath;
}

export function createElectronControls(): AppControls {
  return {
    quit: () => {
      app.quit();
    },
    pickImageFile: () =>
      showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      }),
    pickBackupFile: () =>
      showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'SQLite backup', extensions: ['sqlite3', 'sqlite', 'db'] }],
      }),
    saveCsvFile: (defaultName) =>
      showSaveDialog({
        defaultPath: defaultName,
        filters: [{ name: 'CSV', extensions: ['csv'] }],
      }),
  };
}

export function registerIpc(services: Services): void {
  const registry = buildRegistry(createElectronControls());
  const dispatch = createDispatch(services, registry);
  ipcMain.handle(IPC_CHANNEL, (_event, request: IpcRequest) => dispatch(request));
}
