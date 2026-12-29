/**
 * Node's crypto for the demo's engine. The digests are the real ones, because names and addresses
 * are made from them. Nothing here protects anything: there is nothing to protect, everything is
 * sample data in the visitor's own tab. The "encryption" therefore only moves bytes about.
 */

import { Buffer } from './buffer.js';

type Bytes = Uint8Array;
const bytesOf = (v: string | Bytes, encoding?: string): Bytes => (typeof v === 'string' ? Buffer.from(v, encoding ?? 'utf8') : v);

const K = new Uint32Array(64);
const H0 = new Uint32Array(8);
{
  let n = 0;
  for (let p = 2; n < 64; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) if (p % d === 0) prime = false;
    if (!prime) continue;
    if (n < 8) H0[n] = (Math.pow(p, 1 / 2) * 2 ** 32) | 0;
    K[n++] = (Math.pow(p, 1 / 3) * 2 ** 32) | 0;
  }
}

function padded(data: Bytes): DataView {
  const size = ((data.length + 8) >> 6) + 1;
  const all = new Uint8Array(size * 64);
  all.set(data);
  all[data.length] = 0x80;
  const view = new DataView(all.buffer);
  view.setUint32(all.length - 8, Math.floor(data.length / 0x20000000));
  view.setUint32(all.length - 4, (data.length << 3) >>> 0);
  return view;
}

function sha256(data: Bytes): Bytes {
  const h = Uint32Array.from(H0);
  const w = new Uint32Array(64);
  const view = padded(data);
  const rot = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
  for (let at = 0; at < view.byteLength; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15] as number;
      const b = w[i - 2] as number;
      w[i] = ((w[i - 16] as number) + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + (w[i - 7] as number) + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10))) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + (K[i] as number) + (w[i] as number)) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((x, i) => { h[i] = ((h[i] as number) + x) | 0; });
  }
  const out = new Uint8Array(32);
  h.forEach((x, i) => new DataView(out.buffer).setUint32(i * 4, x));
  return out;
}

function sha1(data: Bytes): Bytes {
  const h = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]);
  const w = new Uint32Array(80);
  const view = padded(data);
  const rot = (x: number, n: number): number => (x << n) | (x >>> (32 - n));
  for (let at = 0; at < view.byteLength; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rot((w[i - 3] as number) ^ (w[i - 8] as number) ^ (w[i - 14] as number) ^ (w[i - 16] as number), 1);
    let [a, b, c, d, e] = h as unknown as [number, number, number, number, number];
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (rot(a, 5) + f + e + k + (w[i] as number)) | 0;
      e = d; d = c; c = rot(b, 30); b = a; a = t;
    }
    [a, b, c, d, e].forEach((x, i) => { h[i] = ((h[i] as number) + x) | 0; });
  }
  const out = new Uint8Array(20);
  h.forEach((x, i) => new DataView(out.buffer).setUint32(i * 4, x));
  return out;
}

const ALGORITHMS: Record<string, (d: Bytes) => Bytes> = { sha256, sha1 };
function algorithm(name: string): (d: Bytes) => Bytes {
  const f = ALGORITHMS[name.toLowerCase().replace('-', '')];
  if (!f) throw new Error(`The demo's engine has no digest "${name}".`);
  return f;
}

class Digest {
  private parts: Bytes[] = [];
  constructor(private readonly end: (all: Bytes) => Bytes) {}
  update(v: string | Bytes, encoding?: string): this {
    this.parts.push(bytesOf(v, encoding));
    return this;
  }
  digest(): Buffer;
  digest(encoding: string): string;
  digest(encoding?: string): Buffer | string {
    const out = Buffer.wrap(this.end(Buffer.concat(this.parts)));
    return encoding === undefined ? out : out.toString(encoding);
  }
}

export const createHash = (name: string): Digest => new Digest(algorithm(name));

export function createHmac(name: string, key: string | Bytes): Digest {
  const f = algorithm(name);
  const raw = bytesOf(key);
  const k = Buffer.alloc(64);
  k.set(raw.length > 64 ? f(raw) : raw);
  return new Digest((all) => f(Buffer.concat([k.map((x) => x ^ 0x5c), f(Buffer.concat([k.map((x) => x ^ 0x36), all]))])));
}

/** Seeded by the engine for each request, so that a tab that is reloaded finds the same numbers again. */
let state: number | null = null;
export function seedRandom(seed: number | null): void {
  state = seed;
}
export function randomBytes(n: number): Buffer {
  const out = Buffer.alloc(n);
  if (state === null) {
    for (let i = 0; i < n; i += 65536) globalThis.crypto.getRandomValues(out.subarray(i, i + 65536));
    return out;
  }
  for (let i = 0; i < n; i++) {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    out[i] = (t ^ (t >>> 14)) & 255;
  }
  return out;
}
export const randomInt = (a: number, b?: number): number => {
  const [from, to] = b === undefined ? [0, a] : [a, b];
  return from + (randomBytes(4).readUInt32BE(0) % (to - from));
};
export function randomUUID(): string {
  const b = randomBytes(16);
  b[6] = ((b[6] as number) & 15) | 64;
  b[8] = ((b[8] as number) & 63) | 128;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export function timingSafeEqual(a: Bytes, b: Bytes): boolean {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length');
  return a.every((x, i) => x === b[i]);
}
export const scryptSync = (secret: string, salt: string, n: number): Buffer => createHmac('sha256', secret).update(salt).digest().subarray(0, n);

class NoCipher {
  update(v: string | Bytes, encoding?: string): Buffer { return Buffer.from(bytesOf(v, encoding)); }
  final(): Buffer { return Buffer.alloc(0); }
  getAuthTag(): Buffer { return Buffer.alloc(16); }
  setAuthTag(): this { return this; }
}
export const createCipheriv = (): NoCipher => new NoCipher();
export const createDecipheriv = (): NoCipher => new NoCipher();
export default { createHash, createHmac, randomBytes, randomUUID, randomInt, timingSafeEqual, scryptSync, createCipheriv, createDecipheriv };
