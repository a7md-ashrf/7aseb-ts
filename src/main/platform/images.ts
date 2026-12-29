/**
 * Port of 7aseb-rs/src/platform/images.rs
 *
 * Decode, validate, resize and re-encode an uploaded image as JPEG.
 * Uses sharp (libvips) with the same limits and quality ladder as the Rust
 * `image` crate implementation.
 */
import fs from 'node:fs';
import sharp from 'sharp';
import { AppError, errDetail } from '@shared/domain/errors';

export const MAX_INPUT_BYTES = 5 * 1024 * 1024;
export const MAX_STORED_BYTES = 256 * 1024;

const MAX_DIMENSION = 512;
const INITIAL_QUALITY = 82;
const MIN_QUALITY = 40;
const QUALITY_STEP = 10;

export interface ProcessedImage {
  mime_type: string;
  bytes: Buffer;
  width: number;
  height: number;
}

const ALLOWED_FORMATS = new Set(['png', 'jpeg', 'webp']);

export async function processImage(bytes: Uint8Array): Promise<ProcessedImage> {
  if (bytes.length > MAX_INPUT_BYTES) {
    throw AppError.new('error.image_too_large');
  }

  let metadata: { format?: string; width?: number; height?: number };
  try {
    metadata = await sharp(bytes, { failOn: 'error' }).metadata();
  } catch (error) {
    throw errDetail('error.image_invalid', (error as Error).message);
  }
  if (!metadata.format || !ALLOWED_FORMATS.has(metadata.format)) {
    throw AppError.new('error.image_invalid');
  }

  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  const needsResize = width > MAX_DIMENSION || height > MAX_DIMENSION;

  let quality = INITIAL_QUALITY;
  for (;;) {
    try {
      let pipeline = sharp(bytes, { failOn: 'error' });
      if (needsResize) {
        pipeline = pipeline.resize({
          width: MAX_DIMENSION,
          height: MAX_DIMENSION,
          fit: 'inside',
          kernel: 'lanczos3',
        });
      }
      const { data, info } = await pipeline
        .removeAlpha()
        .toColorspace('srgb')
        .jpeg({ quality })
        .toBuffer({ resolveWithObject: true });

      if (info.size <= MAX_STORED_BYTES || quality <= MIN_QUALITY) {
        return {
          mime_type: 'image/jpeg',
          bytes: data,
          width: info.width,
          height: info.height,
        };
      }
    } catch (error) {
      throw errDetail('error.image_invalid', (error as Error).message);
    }
    quality = Math.max(quality - QUALITY_STEP, MIN_QUALITY);
  }
}

export function readImageFile(filePath: string): Uint8Array {
  let size: number;
  try {
    size = fs.statSync(filePath).size;
  } catch (error) {
    throw errDetail('error.image_read', `${filePath}: ${(error as Error).message}`);
  }
  if (size > MAX_INPUT_BYTES) {
    throw AppError.new('error.image_too_large');
  }
  try {
    return fs.readFileSync(filePath);
  } catch (error) {
    throw errDetail('error.image_read', `${filePath}: ${(error as Error).message}`);
  }
}

export function dataUrl(mime: string, bytes: Uint8Array): string {
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
}
