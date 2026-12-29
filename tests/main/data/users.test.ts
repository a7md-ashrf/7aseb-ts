import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '../../../src/main/data/db';
import {
  THROTTLE_DECAY_MS,
  recordThrottleFailure,
  resetThrottle,
  throttle,
} from '../../../src/main/data/users';

const openDbs: Db[] = [];

afterEach(() => {
  while (openDbs.length > 0) {
    try {
      openDbs.pop()?.close();
    } catch {
      // Already closed.
    }
  }
});

describe('data/users throttle (port of data/users.rs)', () => {
  it('failed count decays after window', () => {
    const db = Db.openInMemory();
    openDbs.push(db);
    const now = 1_000_000_000_000;
    // 4 failures recorded "long ago"
    for (let i = 0; i < 4; i += 1) {
      recordThrottleFailure(db, 'login:u', now, 5, 300);
    }
    const state = throttle(db, 'login:u');
    expect(state?.failed_count).toBe(4);
    expect(state?.last_attempt_at ?? 0).toBeGreaterThan(0);
    // still not locked? no (4 < 5). But a 5th failure right after locks.
    const locked = recordThrottleFailure(db, 'login:u', now + 1_000, 5, 300);
    expect(locked).not.toBeNull();
    resetThrottle(db, 'login:u');

    // 4 failures long ago, then a fresh failure after decay window -> count=1
    for (let i = 0; i < 4; i += 1) {
      recordThrottleFailure(db, 'login:u', now, 5, 300);
    }
    const after = recordThrottleFailure(db, 'login:u', now + THROTTLE_DECAY_MS + 1, 5, 300);
    expect(after).toBeNull();
    expect(throttle(db, 'login:u')?.failed_count).toBe(1);
  });
});
