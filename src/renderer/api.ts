import { AppError } from '@shared/domain/errors';
import type { CommandArgs, CommandName, CommandResult, IpcResponse } from '@shared/ipc';

/**
 * Typed renderer → main call. Rejects with an AppError carrying the stable
 * i18n key and optional technical detail.
 */
export async function invoke<K extends CommandName>(
  command: K,
  args: CommandArgs<K>,
): Promise<CommandResult<K>> {
  const separator = command.indexOf('.');
  const group = command.slice(0, separator);
  const method = command.slice(separator + 1);
  const response: IpcResponse = await window.haseb.invoke({ group, method, args });
  if (response.ok) {
    return response.value as CommandResult<K>;
  }
  throw new AppError(response.error.key, response.error.detail);
}
