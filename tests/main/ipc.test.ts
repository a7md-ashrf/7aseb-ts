import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/shared/domain/errors';
import { createDispatch, createRegistry } from '../../src/main/ipc/commands';
import type { Services } from '../../src/main/services';
import { APP_VERSION } from '../../src/shared/version';

const services: Services = {
  paths: {
    dataDir: '/tmp/data',
    dbPath: '/tmp/data/haseb.sqlite3',
    backupDir: '/tmp/data/backups',
    logDir: '/tmp/data/logs',
    lockPath: '/tmp/data/.haseb.lock',
  },
  sqliteVersion: '3.50.4',
};

describe('ipc dispatch', () => {
  it('dispatches system.ping with the app version and SQLite version', async () => {
    const dispatch = createDispatch(services);
    const result = await dispatch({ group: 'system', method: 'ping', args: null });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        appVersion: APP_VERSION,
        node: process.versions.node,
        sqliteVersion: '3.50.4',
      });
    }
  });

  it('dispatches system.getPaths', async () => {
    const dispatch = createDispatch(services);
    const result = await dispatch({ group: 'system', method: 'getPaths', args: null });

    expect(result).toEqual({ ok: true, value: services.paths });
  });

  it('serializes AppError key and detail', async () => {
    const registry = createRegistry();
    registry.system.failing = () => {
      throw AppError.withDetail('error.database', 'boom');
    };
    const dispatch = createDispatch(services, registry);
    const result = await dispatch({ group: 'system', method: 'failing', args: null });

    expect(result).toEqual({
      ok: false,
      error: { key: 'error.database', detail: 'boom' },
    });
  });

  it('maps unknown commands to an unexpected_error response', async () => {
    const dispatch = createDispatch(services);
    const result = await dispatch({ group: 'nope', method: 'missing', args: null });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.key).toBe('unexpected_error');
      expect(result.error.detail).toContain('nope.missing');
    }
  });

  it('maps plain thrown errors to unexpected_error', async () => {
    const registry = createRegistry();
    registry.system.crash = () => {
      throw new Error('kaboom');
    };
    const dispatch = createDispatch(services, registry);
    const result = await dispatch({ group: 'system', method: 'crash', args: null });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toEqual({ key: 'unexpected_error', detail: 'kaboom' });
    }
  });

  it('awaits async handlers', async () => {
    const registry = createRegistry();
    registry.system.echo = async (_services, args) => ({ echoed: args });
    const dispatch = createDispatch(services, registry);
    const result = await dispatch({ group: 'system', method: 'echo', args: { a: 1 } });

    expect(result).toEqual({ ok: true, value: { echoed: { a: 1 } } });
  });
});
