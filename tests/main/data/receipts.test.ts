import { describe, expect, it } from 'vitest';
import { Db } from '../../../src/main/data/db';
import { nextNumber } from '../../../src/main/data/receipts';

describe('data/receipts (port of data/receipts.rs)', () => {
  it('sequences increment without gaps', () => {
    const db = Db.openInMemory();
    try {
      expect(nextNumber(db, '20260101', 'sale', 'INV')).toBe('INV-20260101-0001');
      expect(nextNumber(db, '20260101', 'sale', 'INV')).toBe('INV-20260101-0002');
      expect(nextNumber(db, '20260101', 'return', 'RET')).toBe('RET-20260101-0001');
    } finally {
      db.close();
    }
  });
});
