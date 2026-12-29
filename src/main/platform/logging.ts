/**
 * Port of 7aseb-rs/src/platform/logging.rs
 *
 * Daily rolling file logging into `<log_dir>/haseb.log.YYYY-MM-DD` plus
 * console output. Before `initLogging` is called, log calls are no-ops (like
 * `tracing` without an installed subscriber in Rust tests).
 */
import fs from 'node:fs';
import path from 'node:path';
import { errDetail } from '@shared/domain/errors';
import { localDateKey } from './clock';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface LogState {
  logDir: string;
  minLevel: LogLevel;
}

let state: LogState | null = null;

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function configuredLevel(): LogLevel {
  const raw = (process.env.HASEB_LOG_LEVEL || '').trim().toLowerCase();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') {
    return raw;
  }
  // Rust default filter: "info,haseb=debug".
  return 'debug';
}

/** Configure stdout + rolling daily file logging. Throws AppError('error.logging'). */
export function initLogging(logDir: string): void {
  try {
    fs.mkdirSync(logDir, { recursive: true });
  } catch (error) {
    throw errDetail(
      'error.logging',
      `could not create log dir ${logDir}: ${(error as Error).message}`,
    );
  }
  state = { logDir, minLevel: configuredLevel() };
}

export function isLoggingInitialized(): boolean {
  return state !== null;
}

function formatFields(fields?: Record<string, unknown>): string {
  if (!fields) {
    return '';
  }
  const entries = Object.entries(fields);
  if (entries.length === 0) {
    return '';
  }
  const parts = entries.map(([key, value]) => {
    const rendered = typeof value === 'string' ? value : JSON.stringify(value);
    return `${key}=${rendered}`;
  });
  return ` ${parts.join(' ')}`;
}

function write(level: LogLevel, message: string, fields?: Record<string, unknown>): void {
  if (state === null) {
    return;
  }
  if (LEVEL_ORDER[level] < LEVEL_ORDER[state.minLevel]) {
    return;
  }
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${message}${formatFields(fields)}`;
  const filePath = path.join(state.logDir, `haseb.log.${localDateKey()}`);
  try {
    fs.appendFileSync(filePath, `${line}\n`);
  } catch (error) {
    process.stderr.write(`logging unavailable: ${(error as Error).message}\n`);
  }
  if (level === 'warn' || level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
}

export function logDebug(message: string, fields?: Record<string, unknown>): void {
  write('debug', message, fields);
}

export function logInfo(message: string, fields?: Record<string, unknown>): void {
  write('info', message, fields);
}

export function logWarn(message: string, fields?: Record<string, unknown>): void {
  write('warn', message, fields);
}

export function logError(message: string, fields?: Record<string, unknown>): void {
  write('error', message, fields);
}

/** Reset logger state (tests only). */
export function resetLoggingForTests(): void {
  state = null;
}
