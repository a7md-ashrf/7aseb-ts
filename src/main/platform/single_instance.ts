/**
 * Port of 7aseb-rs/src/platform/single_instance.rs
 *
 * Holds an exclusive single-instance lock for the lifetime of the app. The
 * Rust app uses an OS advisory flock on `<data_dir>/.haseb.lock`; Node has no
 * flock, so this uses an atomic `mkdir` lock directory next to it plus the
 * owner PID. Stale locks left by a crashed process are reclaimed immediately
 * after confirming the owning PID is no longer alive.
 */
import fs from 'node:fs';
import path from 'node:path';
import { errDetail } from '@shared/domain/errors';

export interface InstanceLock {
  release(): Promise<void>;
}

const LOCK_DIR_SUFFIX = '.d';
const PID_WRITE_WAIT_MS = 100;

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function readLockPid(pidFile: string): number | null {
  try {
    const raw = fs.readFileSync(pidFile, 'utf8').trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function acquireInstanceLock(lockPath: string): Promise<InstanceLock> {
  try {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  } catch (error) {
    throw errDetail(
      'error.create_data_dir',
      `could not create ${path.dirname(lockPath)}: ${(error as Error).message}`,
    );
  }

  const lockDir = `${lockPath}${LOCK_DIR_SUFFIX}`;
  const pidFile = path.join(lockDir, 'pid');

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.mkdirSync(lockDir);
      fs.writeFileSync(pidFile, String(process.pid));
      try {
        fs.writeFileSync(lockPath, `pid=${process.pid}\n`);
      } catch {
        // Mirror Rust's best-effort pid write; the lock dir is authoritative.
      }
      return {
        async release(): Promise<void> {
          try {
            fs.rmSync(lockDir, { recursive: true, force: true });
          } catch {
            // Best effort on shutdown.
          }
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw errDetail(
          'error.single_instance',
          `could not open lock file ${lockPath}: ${(error as Error).message}`,
        );
      }

      let owner = readLockPid(pidFile);
      if (owner === null) {
        // The creator may be between mkdir and writing its pid file.
        await sleep(PID_WRITE_WAIT_MS);
        owner = readLockPid(pidFile);
      }
      if (owner !== null && isProcessAlive(owner)) {
        throw errDetail('error.single_instance', `another instance holds ${lockPath}`);
      }
      // Stale lock from a crashed process: clear it and retry once.
      try {
        fs.rmSync(lockDir, { recursive: true, force: true });
      } catch {
        // If removal fails the next mkdir reports the real error.
      }
    }
  }

  throw errDetail('error.single_instance', `another instance holds ${lockPath}`);
}
