import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDateKey } from '../../../src/main/platform/clock';
import {
  initLogging,
  logDebug,
  logError,
  logInfo,
  logWarn,
  resetLoggingForTests,
} from '../../../src/main/platform/logging';

const tempDirs: string[] = [];

afterEach(() => {
  resetLoggingForTests();
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

describe('platform/logging (port of platform/logging.rs)', () => {
  it('writes daily rolling log files with fields', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), '7aseb-log-'));
    tempDirs.push(dir);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});

    initLogging(dir);
    logDebug('debug message', { a: 1 });
    logInfo('info message', { migration: '0001_init' });
    logWarn('warn message');
    logError('error message', { detail: 'boom' });

    const file = path.join(dir, `haseb.log.${localDateKey()}`);
    expect(fs.existsSync(file)).toBe(true);
    const contents = fs.readFileSync(file, 'utf8');
    expect(contents).toContain('DEBUG debug message a=1');
    expect(contents).toContain('INFO  info message migration=0001_init');
    expect(contents).toContain('WARN  warn message');
    expect(contents).toContain('ERROR error message detail=boom');
    expect(contents.trim().split('\n')).toHaveLength(4);
  });

  it('is silent before init and tolerates an unwritable log file', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    logInfo('ignored before init');
    expect(console.log).not.toHaveBeenCalled();

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), '7aseb-log-'));
    tempDirs.push(dir);
    // Create a directory where the log file would be so append fails.
    fs.mkdirSync(path.join(dir, `haseb.log.${localDateKey()}`));
    initLogging(dir);
    expect(() => logWarn('cannot write')).not.toThrow();
  });
});
