import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { csvAmount, csvEscape, csvNumber, writeExport } from '../../../src/main/services/reports';

describe('services/reports CSV (port of services/reports.rs)', () => {
  it('csv escapes commas and quotes', () => {
    expect(csvEscape('hello')).toBe('hello');
    expect(csvEscape('hello,world')).toBe('"hello,world"');
    expect(csvEscape('a"b')).toBe('"a""b"');
    expect(csvEscape('=1+1')).toBe("'=1+1");
    expect(csvEscape('-2.50')).toBe("'-2.50");
    // Numeric fields keep their numeric meaning, including negatives.
    expect(csvNumber('-2.50')).toBe('-2.50');
    expect(csvAmount(-250)).toBe('-3');
    expect(csvNumber('1,234.56')).toBe('"1,234.56"');
  });

  it('writeExport writes the file or maps failures to error.export_failed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), '7aseb-export-'));
    try {
      const file = path.join(dir, 'report.csv');
      writeExport(file, '\uFEFFa,b\n');
      expect(fs.readFileSync(file, 'utf8')).toBe('\uFEFFa,b\n');
      expect(() => writeExport(path.join(dir, 'missing-dir', 'x.csv'), 'x')).toThrowError(
        expect.objectContaining({ key: 'error.export_failed' }),
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
