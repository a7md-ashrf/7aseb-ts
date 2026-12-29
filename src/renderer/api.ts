import { AppError } from '@shared/domain/errors';
import type { IpcResponse } from '@shared/ipc';

/**
 * Typed entry point for renderer → main calls. Rejects with an AppError
 * carrying the stable i18n key and optional technical detail.
 */
export async function invoke<T>(group: string, method: string, args: unknown = null): Promise<T> {
  const response: IpcResponse = await window.haseb.invoke({ group, method, args });
  if (response.ok) {
    return response.value as T;
  }
  throw new AppError(response.error.key, response.error.detail);
}
