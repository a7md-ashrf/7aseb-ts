import { describe, expect, it } from 'vitest';
import { PRINT_JS } from '../../../src/main/platform/print';

describe('platform/print (port of platform/print.rs)', () => {
  it('waits for mount and uses the rendered paper width', () => {
    expect(PRINT_JS).toContain('receipt.style.width');
    expect(PRINT_JS).toContain('@page { size: ${width} auto');
    expect(PRINT_JS.split('requestAnimationFrame').length - 1).toBe(2);
  });
});
