/**
 * Typed command registry behind the single `haseb:invoke` IPC channel.
 *
 * Each group/method mirrors a Rust service module/function. Keeping the
 * dispatch table pure (no Electron imports) lets Vitest exercise it directly.
 */
import { AppError, toAppError, type AppErrorPayload } from '@shared/domain/errors';
import type { IpcRequest, PathsInfo, SystemPingResult } from '@shared/ipc';
import { APP_VERSION } from '@shared/version';
import type { Services } from '../services';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- command args are validated per handler
type CommandHandler = (services: Services, args: any) => unknown | Promise<unknown>;

export type CommandRegistry = Record<string, Record<string, CommandHandler>>;

export type DispatchResult = { ok: true; value: unknown } | { ok: false; error: AppErrorPayload };

export function createRegistry(): CommandRegistry {
  return {
    system: {
      ping: (services): SystemPingResult => ({
        appVersion: APP_VERSION,
        electron: process.versions.electron ?? null,
        chrome: process.versions.chrome ?? null,
        node: process.versions.node,
        platform: process.platform,
        arch: process.arch,
        sqliteVersion: services.sqliteVersion,
      }),
      getPaths: (services): PathsInfo => ({ ...services.paths }),
    },
  };
}

export function createDispatch(
  services: Services,
  registry: CommandRegistry = createRegistry(),
): (request: IpcRequest) => Promise<DispatchResult> {
  return async (request: IpcRequest): Promise<DispatchResult> => {
    try {
      if (!request || typeof request.group !== 'string' || typeof request.method !== 'string') {
        throw AppError.withDetail('unexpected_error', 'malformed ipc request');
      }
      const handler = registry[request.group]?.[request.method];
      if (!handler) {
        throw AppError.withDetail(
          'unexpected_error',
          `unknown command ${request.group}.${request.method}`,
        );
      }
      const value = await handler(services, request.args);
      return { ok: true, value };
    } catch (error) {
      return { ok: false, error: toAppError(error).toPayload() };
    }
  };
}
