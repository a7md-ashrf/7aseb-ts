/**
 * Port of 7aseb-rs/src/platform/clock.rs
 */
import { errDetail } from './domain/errors';
import { I64_MAX, I64_MIN, toBigInt } from './domain/money';

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_JUMP_LIMIT_MS = 5 * 60 * 1000;
const CLOCK_ANOMALY_BACKWARD_LIMIT_MS = 60_000;

/**
 * Wall/steady-time pair captured on first use. It lets the app notice a
 * forward wall-clock jump while it is running, which `last_seen_at` cannot
 * distinguish from ordinary elapsed time between launches.
 */
let sessionAnchor: { started: number; wallAtStart: number } | null = null;

/** Current UTC time in milliseconds. */
export function nowMs(): number {
  return Date.now();
}

export function localFromMs(ms: number): Date {
  return new Date(ms);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function pad3(value: number): string {
  return String(value).padStart(3, '0');
}

/** dd/MM/yyyy HH:mm in local time. */
export function formatDatetime(ms: number): string {
  const date = new Date(ms);
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Business date used for receipt numbering: local midnight mode (YYYYMMDD). */
export function businessDate(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
}

/** Local date key YYYY-MM-DD (used for log files and report defaults). */
export function localDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Timestamp used in backup file names: chrono "%Y%m%d-%H%M%S%.3f". */
export function timestampForFile(date: Date = new Date()): string {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}-${pad3(date.getMilliseconds())}`;
}

/**
 * First representable local instant of a calendar date.
 *
 * Some time zones skip midnight on a DST transition (for example Cairo on
 * 2026-04-24), so try the first few hours instead of assuming 00:00 exists.
 */
export function localDayStart(year: number, month: number, day: number): Date | null {
  for (let minutes = 0; minutes <= 180; minutes += 1) {
    const hours = Math.floor(minutes / 60);
    const minutesPart = minutes % 60;
    const candidate = new Date(year, month - 1, day, hours, minutesPart, 0, 0);
    if (
      candidate.getFullYear() === year &&
      candidate.getMonth() === month - 1 &&
      candidate.getDate() === day
    ) {
      return candidate;
    }
  }
  return null;
}

/**
 * UTC range for a local calendar day containing `ms`.
 *
 * The end is the first instant of the next calendar date, not a fixed
 * 24-hour offset, so 23- and 25-hour DST days are handled correctly.
 */
export function dayRangeUtc(ms: number): [number, number] {
  const local = new Date(ms);
  const year = local.getFullYear();
  const month = local.getMonth() + 1;
  const day = local.getDate();
  const start = localDayStart(year, month, day) ?? new Date(year, month - 1, day, 0, 0, 0, 0);
  const next = new Date(year, month - 1, day + 1);
  const endCandidate = localDayStart(next.getFullYear(), next.getMonth() + 1, next.getDate());
  const end =
    endCandidate && endCandidate.getTime() > start.getTime()
      ? endCandidate
      : new Date(start.getTime() + DAY_MS);
  return [start.getTime(), end.getTime()];
}

function saturatingNumber(value: bigint): bigint {
  if (value > I64_MAX) {
    return I64_MAX;
  }
  if (value < I64_MIN) {
    return I64_MIN;
  }
  return value;
}

export function returnDeadline(createdAt: number, days: number): number {
  const clampedDays = Math.min(Math.max(Math.trunc(days), 0), 3650);
  const windowMs = BigInt(clampedDays) * BigInt(DAY_MS);
  const sum = saturatingNumber(toBigInt(createdAt) + windowMs);
  return Number(sum);
}

/**
 * Report clock tampering at startup only when time moved backwards by more
 * than 60s. Forward elapsed time between launches is normal.
 */
export function detectClockAnomaly(lastSeen: number | null, now: number): string | null {
  if (lastSeen === null || lastSeen === undefined) {
    return null;
  }
  const delta = saturatingNumber(toBigInt(now) - toBigInt(lastSeen));
  if (delta < BigInt(-CLOCK_ANOMALY_BACKWARD_LIMIT_MS)) {
    const abs = delta < 0n ? -delta : delta;
    return `clock moved backwards by ${abs.toString()} ms since last recorded activity`;
  }
  return null;
}

/**
 * Compare wall time against a steady clock captured at first use. Returns a
 * description when wall time jumps more than 5 minutes in either direction
 * during a running session. Audit-only: throttles still use wall time.
 */
export function detectSessionClockJump(now: number): string | null {
  if (sessionAnchor === null) {
    sessionAnchor = { started: performance.now(), wallAtStart: now };
  }
  const elapsed = BigInt(Math.trunc(performance.now() - sessionAnchor.started));
  const expected = saturatingNumber(BigInt(Math.trunc(sessionAnchor.wallAtStart)) + elapsed);
  const delta = saturatingNumber(toBigInt(now) - expected);
  if (delta > BigInt(SESSION_JUMP_LIMIT_MS) || delta < BigInt(-SESSION_JUMP_LIMIT_MS)) {
    // Re-anchor so a sleep-induced wall/steady divergence on macOS logs once,
    // not on every tick, and doesn't cascade.
    sessionAnchor = { started: performance.now(), wallAtStart: now };
    return `wall clock jumped ${delta.toString()} ms relative to the steady clock during this session`;
  }
  return null;
}

/** Reset the in-session clock anchor (tests only). */
export function resetSessionClockAnchorForTests(): void {
  sessionAnchor = null;
}

export function parseDateStart(input: string): number {
  const trimmed = input.trim();
  let year: number;
  let month: number;
  let day: number;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
    if (!dmy) {
      throw errDetail('error.invalid_date', input);
    }
    day = Number(dmy[1]);
    month = Number(dmy[2]);
    year = Number(dmy[3]);
  }
  const check = new Date(year, month - 1, day);
  if (check.getFullYear() !== year || check.getMonth() !== month - 1 || check.getDate() !== day) {
    throw errDetail('error.invalid_date', input);
  }
  const start = localDayStart(year, month, day);
  if (!start) {
    throw errDetail('error.invalid_date', input);
  }
  return start.getTime();
}

/** Exclusive upper bound for a local calendar day. */
export function parseDateEnd(input: string): number {
  const start = parseDateStart(input);
  return dayRangeUtc(start)[1];
}
