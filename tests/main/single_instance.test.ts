import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { acquireInstanceLock } from '../../src/main/platform/single_instance';

const tempDirs: string[] = [];

function tempLockPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '7aseb-lock-'));
  tempDirs.push(dir);
  return path.join(dir, '.haseb.lock');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

describe('platform/single_instance (port of platform/single_instance.rs)', () => {
  it('acquires, blocks a second instance, and releases', async () => {
    const lockPath = tempLockPath();
    const first = await acquireInstanceLock(lockPath);

    expect(fs.readFileSync(lockPath, 'utf8')).toBe(`pid=${process.pid}\n`);
    expect(fs.existsSync(`${lockPath}.d`)).toBe(true);

    await expect(acquireInstanceLock(lockPath)).rejects.toMatchObject({
      key: 'error.single_instance',
      detail: `another instance holds ${lockPath}`,
    });

    await first.release();
    expect(fs.existsSync(`${lockPath}.d`)).toBe(false);

    const again = await acquireInstanceLock(lockPath);
    await again.release();
  });

  it('reclaims a stale lock whose owner process no longer exists', async () => {
    const lockPath = tempLockPath();
    const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))']);
    const deadPid = Number(dead.stdout.toString());
    expect(deadPid).toBeGreaterThan(0);

    fs.mkdirSync(`${lockPath}.d`, { recursive: true });
    fs.writeFileSync(path.join(`${lockPath}.d`, 'pid'), String(deadPid));

    const lock = await acquireInstanceLock(lockPath);
    expect(fs.readFileSync(path.join(`${lockPath}.d`, 'pid'), 'utf8')).toBe(String(process.pid));
    await lock.release();
  });

  it('refuses to steal a lock owned by a live process', async () => {
    const lockPath = tempLockPath();
    fs.mkdirSync(`${lockPath}.d`, { recursive: true });
    fs.writeFileSync(path.join(`${lockPath}.d`, 'pid'), String(process.pid));

    await expect(acquireInstanceLock(lockPath)).rejects.toMatchObject({
      key: 'error.single_instance',
    });
    expect(fs.existsSync(`${lockPath}.d`)).toBe(true);
  });
});
