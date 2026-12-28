/**
 * The one way a picture somebody sent is decoded (CCB-S6-040).
 *
 * Only the kinds named here, told by their first bytes: no drawing in SVG, which is a document
 * that can name other files. Bounded in the picture it may unpack to and in time, because a
 * small file can say it is an enormous picture.
 */

import sharp, { type Sharp } from 'sharp';

/** More than the largest picture a phone takes (108 million points), less than a trap. */
export const MOST_PIXELS = 120_000_000;
const SECONDS = 30;

export type PictureKind = 'jpeg' | 'png' | 'gif' | 'webp' | 'tiff' | 'avif';

export function pictureKind(b: Buffer): PictureKind | null {
  const word = (from: number, to: number): string => b.toString('latin1', from, to);
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (word(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (word(0, 6) === 'GIF87a' || word(0, 6) === 'GIF89a') return 'gif';
  if (word(0, 4) === 'RIFF' && word(8, 12) === 'WEBP') return 'webp';
  if (word(0, 4) === 'II*\0' || word(0, 4) === 'MM\0*') return 'tiff';
  if (word(4, 8) === 'ftyp' && /avi[fs]/.test(word(8, Math.min(b.length, 64)))) return 'avif';
  return null;
}

export function openPicture(bytes: Buffer, o: { pixels?: number; failOn?: 'none' | 'error' | 'warning' } = {}): Sharp {
  if (pictureKind(bytes) === null) throw new Error('the file is not a picture of a kind that is read here');
  return sharp(bytes, { limitInputPixels: o.pixels ?? MOST_PIXELS, failOn: o.failOn ?? 'warning' }).timeout({ seconds: SECONDS });
}

/** Turns a drawing this program wrote itself into a picture. Never for anything that was sent. */
export function drawOwnSvg(svg: string): Promise<Buffer> {
  return sharp(Buffer.from(svg), { limitInputPixels: 4_000_000 }).timeout({ seconds: SECONDS }).png().toBuffer();
}
