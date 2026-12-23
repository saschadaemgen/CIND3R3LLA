/**
 * Animated GIF and WebP (CCB-S6-012).
 *
 * The published copy is made by KEEPING named blocks of the file and dropping everything else,
 * so every frame and its timing stay byte for byte and nothing is decoded and re-encoded. An
 * allow-list: a block nobody named (a comment, XMP, EXIF, an application's private data, bytes
 * after the end) is left behind.
 *
 * Recognised by content, never by name: the iPhone app names every animation `.gif`, and
 * Android keeps `.webp`.
 */

export interface Animation {
  kind: 'gif' | 'webp';
  frames: number;
  width: number;
  height: number;
}

/**
 * Above any of these the stream shows the first frame and does not play it. A browser holds
 * decoded frames, so bytes alone do not bound what one post costs the visitor's page.
 */
export const ANIMATION_LIMITS = {
  /** What a phone fetches in a few seconds. */
  bytes: 8 * 1024 * 1024,
  /** Half a minute at 16 frames a second. */
  frames: 500,
  /** 1000 x 1000; the stream's column is at most 640 wide. */
  pixels: 1_000_000,
} as const;

export function tooLargeToPlay(a: Animation, bytes: number): boolean {
  return (
    bytes > ANIMATION_LIMITS.bytes ||
    a.frames > ANIMATION_LIMITS.frames ||
    a.width * a.height > ANIMATION_LIMITS.pixels
  );
}

function sniff(b: Buffer): 'gif' | 'webp' | null {
  const head = b.toString('latin1', 0, 12);
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'gif';
  if (head.startsWith('RIFF') && head.endsWith('WEBP')) return 'webp';
  return null;
}

function need(b: Buffer, end: number): void {
  if (end > b.length) throw new Error('the picture file is cut off');
}

/** The offset after a chain of GIF data sub-blocks, terminator included. */
function subBlocksEnd(b: Buffer, at: number): number {
  for (;;) {
    need(b, at + 1);
    const size = b[at] as number;
    at += size + 1;
    if (size === 0) return at;
  }
}

function colourTable(flags: number): number {
  return flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0;
}

function gif(b: Buffer): { out: Buffer; info: Animation } {
  need(b, 13);
  const width = b.readUInt16LE(6);
  const height = b.readUInt16LE(8);
  let at = 13 + colourTable(b[10] as number);
  need(b, at);
  const keep: Buffer[] = [b.subarray(0, at)];
  let frames = 0;
  // A file that simply ends after a whole block is common and every browser shows it.
  while (at < b.length && b[at] !== 0x3b) {
    const start = at;
    if (b[at] === 0x2c) {
      need(b, at + 10);
      at += 10 + colourTable(b[at + 9] as number) + 1;
      at = subBlocksEnd(b, at);
      frames += 1;
      keep.push(b.subarray(start, at));
    } else if (b[at] === 0x21) {
      need(b, at + 2);
      const label = b[at + 1] as number;
      at = subBlocksEnd(b, at + 2);
      if (label === 0xf9 && b[start + 2] === 4 && at - start === 8) {
        // Timing, disposal and transparency of the next frame.
        keep.push(b.subarray(start, at));
      } else if (label === 0xff && b[start + 2] === 11) {
        const app = b.toString('latin1', start + 3, start + 14);
        const loops = start + 14;
        if (
          (app === 'NETSCAPE2.0' || app === 'ANIMEXTS1.0') &&
          b[loops] === 3 &&
          b[loops + 1] === 1
        ) {
          // Rebuilt, so only the loop count comes along.
          keep.push(b.subarray(start, loops + 4), Buffer.from([0]));
        }
      }
    } else {
      throw new Error('the GIF has a block that is not one');
    }
  }
  keep.push(Buffer.from([0x3b]));
  return { out: Buffer.concat(keep), info: { kind: 'gif', frames, width, height } };
}

function chunks(b: Buffer, from: number, to: number): { name: string; all: Buffer; data: Buffer }[] {
  const list: { name: string; all: Buffer; data: Buffer }[] = [];
  let at = from;
  while (at + 8 <= to) {
    const size = b.readUInt32LE(at + 4);
    const end = at + 8 + size;
    if (end > to) throw new Error('the picture file is cut off');
    const padded = Buffer.alloc(8 + size + (size % 2));
    b.copy(padded, 0, at, end);
    list.push({ name: b.toString('latin1', at, at + 4), all: padded, data: b.subarray(at + 8, end) });
    at = end + (size % 2);
  }
  return list;
}

function chunk(name: string, data: Buffer): Buffer {
  const out = Buffer.alloc(8 + data.length + (data.length % 2));
  out.write(name, 0, 'latin1');
  out.writeUInt32LE(data.length, 4);
  data.copy(out, 8);
  return out;
}

/** Orientation from a WebP EXIF chunk; 1 when it says nothing. */
function orientation(exif: Buffer): number {
  const t = exif.toString('latin1', 0, 4) === 'Exif' ? exif.subarray(6) : exif;
  if (t.length < 8) return 1;
  const le = t[0] === 0x49;
  const u16 = (o: number): number => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const ifd = le ? t.readUInt32LE(4) : t.readUInt32BE(4);
  if (ifd + 2 > t.length) return 1;
  for (let i = 0; i < u16(ifd); i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > t.length) break;
    if (u16(entry) === 0x0112) return u16(entry + 8);
  }
  return 1;
}

function webp(b: Buffer): { out: Buffer; info: Animation } {
  const end = 8 + b.readUInt32LE(4);
  need(b, end);
  const keep: Buffer[] = [];
  let frames = 0;
  let width = 0;
  let height = 0;
  for (const c of chunks(b, 12, end)) {
    if (c.name === 'VP8X') {
      const data = Buffer.from(c.data);
      if (data.length < 10) throw new Error('the WebP header is too short');
      // Only animation and alpha stay announced: no profile, EXIF or XMP follows.
      data[0] = (data[0] as number) & 0x12;
      width = data.readUIntLE(4, 3) + 1;
      height = data.readUIntLE(7, 3) + 1;
      keep.push(chunk('VP8X', data));
    } else if (c.name === 'ANIM') {
      keep.push(c.all);
    } else if (c.name === 'ANMF') {
      if (c.data.length < 16) throw new Error('the WebP frame is too short');
      const inner = chunks(c.data, 16, c.data.length).filter((i) =>
        ['ALPH', 'VP8 ', 'VP8L'].includes(i.name),
      );
      keep.push(chunk('ANMF', Buffer.concat([c.data.subarray(0, 16), ...inner.map((i) => i.all)])));
      frames += 1;
    } else if (c.name === 'EXIF' && orientation(c.data) > 1) {
      // Dropping it would turn the picture; the caller publishes an upright still instead.
      throw new Error('the animation is stored turned');
    }
  }
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...keep]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return { out: Buffer.concat([head, body]), info: { kind: 'webp', frames, width, height } };
}

/**
 * The stripped copy of an animation, or null when the file is not a GIF or WebP with more than
 * one frame. Throws when it is one of those formats and cannot be read to the end.
 */
export function stripAnimation(source: Buffer): { out: Buffer; info: Animation } | null {
  const kind = sniff(source);
  if (!kind) return null;
  const result = kind === 'gif' ? gif(source) : webp(source);
  return result.info.frames > 1 ? result : null;
}

/** The same question about a file that is only looked at. Unreadable counts as not animated. */
export function animationOf(bytes: Buffer): Animation | null {
  try {
    return stripAnimation(bytes)?.info ?? null;
  } catch {
    return null;
  }
}
