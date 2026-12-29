import { afterEach, describe, expect, it } from 'vitest';
import { I64_MAX_NUMBER } from '../../../src/shared/domain/money';
import {
  businessDate,
  dayRangeUtc,
  detectClockAnomaly,
  detectSessionClockJump,
  formatDatetime,
  localDayStart,
  nowMs,
  parseDateEnd,
  parseDateStart,
  resetSessionClockAnchorForTests,
  returnDeadline,
  timestampForFile,
} from '../../../src/main/platform/clock';

const originalTz = process.env.TZ;

afterEach(() => {
  process.env.TZ = originalTz;
  resetSessionClockAnchorForTests();
});

describe('platform/clock (port of platform/clock.rs)', () => {
  it('date end uses calendar days and deadline saturates', () => {
    const start = parseDateStart('2026-11-30');
    expect(parseDateEnd('2026-11-30')).toBe(dayRangeUtc(start)[1]);
    expect(returnDeadline(I64_MAX_NUMBER, 3)).toBe(I64_MAX_NUMBER);
  });

  it('accepts both YYYY-MM-DD and DD/MM/YYYY dates', () => {
    expect(parseDateStart('30/11/2026')).toBe(parseDateStart('2026-11-30'));
    expect(() => parseDateStart('2026-02-30')).toThrowError(
      expect.objectContaining({ key: 'error.invalid_date' }),
    );
    expect(() => parseDateStart('not a date')).toThrowError(
      expect.objectContaining({ key: 'error.invalid_date' }),
    );
  });

  it('formats local datetimes, business dates and backup timestamps', () => {
    const ms = new Date(2026, 0, 5, 9, 7, 3, 42).getTime();
    expect(formatDatetime(ms)).toBe('05/01/2026 09:07');
    expect(businessDate(ms)).toBe('20260105');
    expect(timestampForFile(new Date(2026, 0, 5, 9, 7, 3, 42))).toBe('20260105-090703-042');
  });

  it('detects 23-hour Cairo DST days', () => {
    process.env.TZ = 'Africa/Cairo';
    // Cairo skips 00:00 on 2026-04-24 (clocks jump to 01:00).
    const start = localDayStart(2026, 4, 24);
    expect(start).not.toBeNull();
    expect(start?.getHours()).toBe(1);
    expect(start?.getMinutes()).toBe(0);
    const [dayStart, dayEnd] = dayRangeUtc(new Date(2026, 3, 24, 12, 0, 0).getTime());
    expect(dayEnd - dayStart).toBe(23 * 60 * 60 * 1000);
  });

  it('clock anomaly ignores forward time and detects backward jumps', () => {
    const t0 = 1_700_000_000_000;
    expect(detectClockAnomaly(null, t0)).toBeNull();
    // Forward elapsed time between launches is normal, never an anomaly.
    expect(detectClockAnomaly(t0, t0 + 10 * 60 * 1000)).toBeNull();
    expect(detectClockAnomaly(t0, t0 + 86_400_000)).toBeNull();
    // Small backward jitter within 60s is tolerated.
    expect(detectClockAnomaly(t0, t0 - 30_000)).toBeNull();
    // Backward jumps beyond 60s are flagged.
    expect(detectClockAnomaly(t0, t0 - 2 * 60 * 1000)).toBe(
      'clock moved backwards by 120000 ms since last recorded activity',
    );
  });

  it('session clock jump detects a forward step and re-anchors', () => {
    resetSessionClockAnchorForTests();
    const base = 1_700_000_000_000;
    // First call anchors the steady clock; small drift is not an anomaly.
    expect(detectSessionClockJump(base)).toBeNull();
    expect(detectSessionClockJump(base + 30_000)).toBeNull();
    expect(detectSessionClockJump(base + 6 * 60 * 1000)).toContain('wall clock jumped');
    // Re-anchored: immediately after the jump there is no second anomaly.
    expect(detectSessionClockJump(base + 6 * 60 * 1000)).toBeNull();
  });

  it('nowMs is close to Date.now', () => {
    expect(Math.abs(nowMs() - Date.now())).toBeLessThan(1000);
  });
});
