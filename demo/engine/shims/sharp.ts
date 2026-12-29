/**
 * In the place of `sharp`. A picture goes through as it came: whoever chose it sees it unchanged,
 * and nobody else ever does. Only its size is read, off the first bytes of the file.
 */

import { Buffer } from './buffer.js';
import { nameInMark } from './files.js';
import { sample } from '../samples.js';

export interface Size { width: number; height: number; format: string }
export function sizeOf(b: Buffer): Size {
  const of = sample(nameInMark(b) ?? '');
  if (of) return { width: of.width ?? 0, height: of.height ?? 0, format: 'jpeg' };
  const word = (a: number, z: number): string => b.toString('latin1', a, z);
  if (word(1, 4) === 'PNG') return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), format: 'png' };
  if (word(0, 3) === 'GIF') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8), format: 'gif' };
  if (word(8, 12) === 'WEBP') {
    const kind = word(12, 16);
    if (kind === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3), format: 'webp' };
    if (kind === 'VP8L') { const n = b.readUInt32LE(21); return { width: 1 + (n & 0x3fff), height: 1 + ((n >>> 14) & 0x3fff), format: 'webp' }; }
    return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff, format: 'webp' };
  }
  for (let at = 2; at + 9 < b.length; ) {
    if (b[at] !== 0xff) { at++; continue; }
    const mark = b[at + 1] as number;
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return { width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5), format: 'jpeg' };
    at += 2 + (mark === 0xff || (mark >= 0xd0 && mark <= 0xd9) ? 0 : b.readUInt16BE(at + 2));
  }
  return { width: 800, height: 600, format: 'jpeg' };
}

class Picture {
  private pixels: { width: number; height: number; channels: number } | null = null;
  private asRaw = false;
  constructor(private readonly bytes: Buffer) {}
  resize(width?: number, height?: number): this { this.pixels = { width: width ?? 1, height: height ?? width ?? 1, channels: this.pixels?.channels ?? 3 }; return this; }
  raw(): this { this.asRaw = true; return this; }
  ensureAlpha(): this { this.pixels = { width: 1, height: 1, ...this.pixels, channels: 4 }; return this; }
  timeout(): this { return this; }
  rotate(): this { return this; }
  flatten(): this { return this; }
  removeAlpha(): this { return this; }
  toColourspace(): this { return this; }
  extract(): this { return this; }
  png(): this { return this; }
  jpeg(): this { return this; }
  webp(): this { return this; }
  metadata(): Promise<Size & { hasAlpha: boolean; pages: number }> { return Promise.resolve({ ...sizeOf(this.bytes), hasAlpha: false, pages: 1 }); }
  toBuffer(o?: { resolveWithObject?: boolean }): Promise<unknown> {
    let data = this.bytes;
    let info: object = { ...sizeOf(this.bytes), size: this.bytes.length, channels: 3 };
    if (this.asRaw) {
      const p = this.pixels ?? { width: 1, height: 1, channels: 3 };
      const c = sample(nameInMark(this.bytes) ?? '')?.colour ?? [150, 150, 160];
      data = Buffer.alloc(p.width * p.height * p.channels, 255);
      for (let i = 0; i < p.width * p.height; i++) for (let k = 0; k < 3; k++) data[i * p.channels + k] = c[k] as number;
      info = { ...p, format: 'raw', size: data.length };
    }
    return Promise.resolve(o?.resolveWithObject ? { data, info } : data);
  }
}
export default function sharp(bytes: Uint8Array): Picture {
  return new Picture(Buffer.from(bytes));
}
