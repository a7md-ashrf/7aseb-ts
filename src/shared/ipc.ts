import type { AppErrorPayload } from './domain/errors';

/** The single IPC channel between the renderer and the main process. */
export const IPC_CHANNEL = 'haseb:invoke';

export interface IpcRequest {
  group: string;
  method: string;
  args: unknown;
}

export type IpcResponse = { ok: true; value: unknown } | { ok: false; error: AppErrorPayload };

/** API exposed on `window.haseb` by the preload script. */
export interface HasebBridge {
  invoke(request: IpcRequest): Promise<IpcResponse>;
}

export interface SystemPingResult {
  appVersion: string;
  electron: string | null;
  chrome: string | null;
  node: string;
  platform: string;
  arch: string;
  sqliteVersion: string;
}

export interface PathsInfo {
  dataDir: string;
  dbPath: string;
  backupDir: string;
  logDir: string;
  lockPath: string;
}
