/**
 * Node's Buffer for the demo's engine, as far as the panel uses it: a Uint8Array that knows a few
 * encodings. Written here because a browser has none and nothing may be fetched.
 */

export type Encoding = 'utf8' | 'utf-8' | 'hex' | 'base64' | 'base64url' | 'latin1' | 'binary' | 'ascii';

const enc = new TextEncoder();
const dec = new TextDecoder();

const fromLatin1 = (s: string): Uint8Array => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
  return out;
};

function encode(text: string, encoding: string): Uint8Array {
  switch (encoding.toLowerCase()) {
    case 'hex': {
      const clean = /^(?:[0-9a-f]{2})*/i.exec(text)?.[0] ?? '';
      const out = new Uint8Array(clean.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
      return out;
    }
    case 'base64':
    case 'base64url': {
      const clean = text.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
      return fromLatin1(atob(clean.length % 4 === 1 ? clean.slice(0, -1) : clean));
    }
    case 'latin1':
    case 'binary':
    case 'ascii':
      return fromLatin1(text);
    default:
      return enc.encode(text);
  }
}

function latin1(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return out;
}

export class Buffer extends Uint8Array {
  static override from(value: unknown, encodingOrOffset?: unknown, length?: unknown): Buffer {
    if (typeof value === 'string') return Buffer.wrap(encode(value, typeof encodingOrOffset === 'string' ? encodingOrOffset : 'utf8'));
    if (value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer)) {
      return new Buffer(value as ArrayBuffer, encodingOrOffset as number | undefined, length as number | undefined);
    }
    if (ArrayBuffer.isView(value)) {
      const copy = new Buffer(value.byteLength);
      copy.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      return copy;
    }
    const list = (value as { data?: number[] }).data ?? (value as number[]);
    const out = new Buffer(list.length);
    out.set(list);
    return out;
  }
  static wrap(b: Uint8Array): Buffer {
    return new Buffer(b.buffer as ArrayBuffer, b.byteOffset, b.byteLength);
  }
  static alloc(size: number, fill: number | string = 0): Buffer {
    const out = new Buffer(size);
    if (fill !== 0) out.fill(typeof fill === 'number' ? fill : fill.charCodeAt(0));
    return out;
  }
  static allocUnsafe(size: number): Buffer {
    return new Buffer(size);
  }
  static isBuffer(value: unknown): value is Buffer {
    return value instanceof Buffer;
  }
  static byteLength(value: string | ArrayBufferView, encoding = 'utf8'): number {
    return typeof value === 'string' ? encode(value, encoding).length : value.byteLength;
  }
  static concat(list: readonly Uint8Array[], total?: number): Buffer {
    const out = new Buffer(total ?? list.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of list) {
      out.set(b.subarray(0, out.length - at), at);
      at += b.length;
    }
    return out;
  }
  static compare(a: Uint8Array, b: Uint8Array): number {
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return (a[i] as number) < (b[i] as number) ? -1 : 1;
    return Math.sign(a.length - b.length);
  }

  private view(): DataView {
    return new DataView(this.buffer, this.byteOffset, this.byteLength);
  }
  override toString(encoding = 'utf8', from = 0, to = this.length): string {
    const b = Uint8Array.prototype.subarray.call(this, from, to);
    switch (encoding.toLowerCase()) {
      case 'hex':
        return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
      case 'base64':
        return btoa(latin1(b));
      case 'base64url':
        return btoa(latin1(b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      case 'latin1':
      case 'binary':
      case 'ascii':
        return latin1(b);
      default:
        return dec.decode(b);
    }
  }
  toJSON(): { type: 'Buffer'; data: number[] } {
    return { type: 'Buffer', data: Array.from(this) };
  }
  override subarray(from?: number, to?: number): Buffer {
    return Buffer.wrap(Uint8Array.prototype.subarray.call(this, from, to));
  }
  override slice(from?: number, to?: number): Buffer {
    return this.subarray(from, to);
  }
  equals(other: Uint8Array): boolean {
    return this.length === other.length && Buffer.compare(this, other) === 0;
  }
  copy(target: Uint8Array, at = 0, from = 0, to = this.length): number {
    const part = this.subarray(from, Math.min(to, from + target.length - at));
    target.set(part, at);
    return part.length;
  }
  write(text: string, at = 0, _length?: number, encoding = 'utf8'): number {
    const b = encode(text, encoding);
    this.set(b.subarray(0, this.length - at), at);
    return b.length;
  }
  override indexOf(value: number | string | Uint8Array, from = 0): number {
    if (typeof value === 'number') return Uint8Array.prototype.indexOf.call(this, value, from);
    const want = typeof value === 'string' ? enc.encode(value) : value;
    outer: for (let i = from; i <= this.length - want.length; i++) {
      for (let j = 0; j < want.length; j++) if (this[i + j] !== want[j]) continue outer;
      return i;
    }
    return -1;
  }
  override includes(value: number | string | Uint8Array, from = 0): boolean {
    return this.indexOf(value, from) !== -1;
  }
  readUInt8(at = 0): number { return this.view().getUint8(at); }
  readUInt16LE(at = 0): number { return this.view().getUint16(at, true); }
  readUInt16BE(at = 0): number { return this.view().getUint16(at); }
  readUInt32LE(at = 0): number { return this.view().getUint32(at, true); }
  readUInt32BE(at = 0): number { return this.view().getUint32(at); }
  readInt32BE(at = 0): number { return this.view().getInt32(at); }
  readInt32LE(at = 0): number { return this.view().getInt32(at, true); }
  readBigUInt64BE(at = 0): bigint { return this.view().getBigUint64(at); }
  readUIntLE(at: number, n: number): number {
    let out = 0;
    for (let i = n - 1; i >= 0; i--) out = out * 256 + (this[at + i] ?? 0);
    return out;
  }
  readUIntBE(at: number, n: number): number {
    let out = 0;
    for (let i = 0; i < n; i++) out = out * 256 + (this[at + i] ?? 0);
    return out;
  }
  readFloatLE(at = 0): number { return this.view().getFloat32(at, true); }
  writeUInt8(v: number, at = 0): number { this.view().setUint8(at, v); return at + 1; }
  writeUInt16LE(v: number, at = 0): number { this.view().setUint16(at, v, true); return at + 2; }
  writeUInt16BE(v: number, at = 0): number { this.view().setUint16(at, v); return at + 2; }
  writeUInt32LE(v: number, at = 0): number { this.view().setUint32(at, v, true); return at + 4; }
  writeUInt32BE(v: number, at = 0): number { this.view().setUint32(at, v); return at + 4; }
}
