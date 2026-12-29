import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNEL, type HasebBridge, type IpcRequest, type IpcResponse } from '@shared/ipc';

const bridge: HasebBridge = {
  invoke(request: IpcRequest): Promise<IpcResponse> {
    return ipcRenderer.invoke(IPC_CHANNEL, request) as Promise<IpcResponse>;
  },
};

contextBridge.exposeInMainWorld('haseb', bridge);
