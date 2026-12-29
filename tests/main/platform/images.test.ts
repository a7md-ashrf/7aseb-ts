import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_INPUT_BYTES,
  MAX_STORED_BYTES,
  dataUrl,
  processImage,
  readImageFile,
} from '../../../src/main/platform/images';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

async function makeImage(width: number, height: number, format: 'png' | 'jpeg' | 'webp' | 'gif') {
  const image = sharp({
    create: { width, height, channels: 3, background: { r: 20, g: 120, b: 200 } },
  });
  switch (format) {
    case 'png':
      return image.png().toBuffer();
    case 'jpeg':
      return image.jpeg().toBuffer();
    case 'webp':
      return image.webp().toBuffer();
    default:
      return image.gif().toBuffer();
  }
}

describe('platform/images (port of platform/images.rs)', () => {
  it('resizes large PNGs to fit 512 and re-encodes as JPEG', async () => {
    const png = await makeImage(600, 400, 'png');
    const processed = await processImage(png);

    expect(processed.mime_type).toBe('image/jpeg');
    expect(processed.width).toBe(512);
    expect(processed.height).toBe(341);
    expect(processed.bytes.length).toBeLessThanOrEqual(MAX_STORED_BYTES);
    expect(processed.bytes[0]).toBe(0xff);
    expect(processed.bytes[1]).toBe(0xd8);
    expect(processed.bytes.length).toBeGreaterThan(2);
  });

  it('keeps small images at their original size', async () => {
    const jpeg = await makeImage(100, 80, 'jpeg');
    const processed = await processImage(jpeg);
    expect(processed.mime_type).toBe('image/jpeg');
    expect(processed.width).toBe(100);
    expect(processed.height).toBe(80);
  });

  it('accepts webp input', async () => {
    const webp = await makeImage(300, 200, 'webp');
    const processed = await processImage(webp);
    expect(processed.mime_type).toBe('image/jpeg');
    expect(processed.width).toBe(300);
    expect(processed.height).toBe(200);
  });

  it('lowers JPEG quality until noisy images fit under the stored size limit', async () => {
    const random = randomBytes(512 * 512 * 3);
    const noisy = await sharp(random, { raw: { width: 512, height: 512, channels: 3 } })
      .png()
      .toBuffer();
    const processed = await processImage(noisy);
    expect(processed.mime_type).toBe('image/jpeg');
    expect(processed.width).toBe(512);
    expect(processed.height).toBe(512);
    expect(processed.bytes.length).toBeLessThanOrEqual(MAX_STORED_BYTES);
  });

  it('rejects oversized input with error.image_too_large', async () => {
    const tooLarge = new Uint8Array(MAX_INPUT_BYTES + 1);
    await expect(processImage(tooLarge)).rejects.toMatchObject({
      key: 'error.image_too_large',
    });
  });

  it('rejects invalid data and unsupported formats with error.image_invalid', async () => {
    await expect(processImage(Buffer.from('not an image'))).rejects.toMatchObject({
      key: 'error.image_invalid',
    });
    const gif = await makeImage(10, 10, 'gif');
    await expect(processImage(gif)).rejects.toMatchObject({ key: 'error.image_invalid' });
  });

  it('reads image files with the same size limits and error keys', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), '7aseb-img-'));
    tempDirs.push(dir);
    const png = await makeImage(20, 20, 'png');
    const good = path.join(dir, 'good.png');
    fs.writeFileSync(good, png);
    expect(Buffer.from(readImageFile(good)).equals(png)).toBe(true);

    expect(() => readImageFile(path.join(dir, 'missing.png'))).toThrowError(
      expect.objectContaining({ key: 'error.image_read' }),
    );

    const big = path.join(dir, 'big.png');
    fs.writeFileSync(big, Buffer.alloc(MAX_INPUT_BYTES + 1));
    expect(() => readImageFile(big)).toThrowError(
      expect.objectContaining({ key: 'error.image_too_large' }),
    );
  });

  it('builds data URLs', () => {
    expect(dataUrl('image/jpeg', Buffer.from([0xff, 0xd8]))).toBe('data:image/jpeg;base64,/9g=');
  });
});
