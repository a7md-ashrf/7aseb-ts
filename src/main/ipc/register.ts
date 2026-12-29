import { ipcMain } from 'electron';
import { IPC_CHANNEL, type IpcRequest } from '@shared/ipc';
import type { Services } from '../services';
import { createDispatch, createRegistry, type CommandRegistry } from './commands';

export function registerIpc(
  services: Services,
  registry: CommandRegistry = createRegistry(),
): void {
  const dispatch = createDispatch(services, registry);
  ipcMain.handle(IPC_CHANNEL, (_event, request: IpcRequest) => dispatch(request));
}
