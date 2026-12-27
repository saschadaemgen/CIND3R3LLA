/**
 * A video without its hidden details (D-288).
 *
 * Until this existed a published video was the member's own file, byte for byte. A phone
 * writes the place, the device and the moment into it, in more spots than one:
 *
 *   - tags of the container: `udta`, `meta`, Windows' `Xtra`, `uuid` boxes, cover art;
 *   - times in the headers of the film and of every track;
 *   - whole tracks beside picture and sound: timed positions of action cameras and phones;
 *   - messages INSIDE the picture stream (SEI in H.264 and HEVC, metadata OBU in AV1), where
 *     some dash cameras write coordinates for every frame.
 *
 * The picture and the sound are COPIED, not encoded again: no quality is lost and a hundred
 * megabytes take a second. Which way up the video is stands in the track header and stays.
 *
 * NOTHING IS TAKEN ON TRUST. The finished file is read back by {@link videoTraces}, which
 * states what a clean file may contain and reports everything else. A file that still holds
 * something is not published: the serving gate finds no derivative and withholds it.
 *
 * What it cannot remove is what the picture shows and what the sound says.
 */

import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';

const run = promisify(execFile);
const TIMEOUT_MS = 180_000;
const SCRATCH = 'cinderella-clean-';

/** The containers this can write, by the type a video is stored under. */
const CONTAINER: Readonly<Record<string, string>> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'matroska',
  'video/x-msvideo': 'avi',
};

export function isCleanableVideo(mime: string | null): boolean {
  return mime !== null && Object.hasOwn(CONTAINER, mime.toLowerCase());
}

/** The units of a picture stream that carry messages and no picture. */
const MESSAGE_UNITS: Readonly<Record<string, string>> = {
  h264: '6',
  hevc: '39|40',
  av1: '5',
};

function binary(): string {
  const resolved: unknown = ffmpegPath;
  if (typeof resolved !== 'string' || resolved.length === 0) {
    throw new Error('ffmpeg-static resolved no binary');
  }
  return resolved;
}

/** Runs ffmpeg. Its command line and its words can hold a member's file name, so an error
 * from here says only how it ended. */
export async function ffmpeg(args: string[]): Promise<{ stdout: string; stderr: string }> {
  try {
    return await run(binary(), ['-hide_banner', '-nostdin', ...args], {
      timeout: TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    const e = error as { code?: unknown; killed?: boolean; stderr?: string };
    // `ffmpeg -i file` alone always "fails": it was asked for no output. Its words are the answer.
    if (args.length === 2 && args[0] === '-i') return { stdout: '', stderr: e.stderr ?? '' };
    throw new Error(e.killed ? 'ffmpeg took too long' : `ffmpeg exit ${typeof e.code === 'number' ? String(e.code) : 'unknown'}`);
  }
}

const codecOf = (words: string): string => /Stream #\d+:\d+[^\n]*?: Video: (\w+)/.exec(words)?.[1] ?? '';

/** One at a time: a boot that finds many must not run many. */
let queue: Promise<unknown> = Promise.resolve();

/** Writes a cleaned copy of `source` to `out`. Throws when there is none to be had. */
export function cleanVideo(source: Buffer, mime: string, out: string): Promise<void> {
  const job = queue.then(() => clean(source, mime, out));
  queue = job.catch(() => undefined);
  return job;
}

async function clean(source: Buffer, mime: string, out: string): Promise<void> {
  const format = CONTAINER[mime.toLowerCase()];
  if (!format) throw new Error('no container for this type');
  // The original is encrypted at rest and ffmpeg has to be able to jump about in it, so a
  // plain copy exists for as long as this takes, in a directory only this process can open.
  const dir = await mkdtemp(join(tmpdir(), SCRATCH));
  try {
    const plain = join(dir, 'source');
    await writeFile(plain, source, { mode: 0o600 });
    const { stderr } = await ffmpeg(['-i', plain]);
    const units = MESSAGE_UNITS[codecOf(stderr)];
    await ffmpeg([
      '-y',
      '-i', plain,
      // The picture and the first sound. Not `0`: that would carry every track there is.
      '-map', '0:V:0',
      '-map', '0:a:0?',
      '-dn', '-sn',
      '-c', 'copy',
      '-map_metadata', '-1',
      '-map_metadata:s', '-1',
      '-map_chapters', '-1',
      ...(units ? ['-bsf:v', `filter_units=remove_types=${units}`] : []),
      // Without these the program signs the file and dates it.
      '-fflags', '+bitexact',
      '-flags:v', '+bitexact',
      '-flags:a', '+bitexact',
      ...(format === 'mp4' || format === 'mov'
        ? ['-write_tmcd', '0', '-movflags', '+faststart']
        : []),
      '-f', format,
      out,
    ]);
    await finishHeader(out);
    const left = await videoTraces(out);
    if (left.length > 0) throw new Error(`the copy still holds ${left.join(', ')}`);
  } catch (error) {
    await rm(out, { force: true });
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Two things the writer leaves in the header of a finished file, taken out in place. Both are
 * filled with free space of the same length, because everything behind them is addressed by
 * its position in the file.
 *
 *   - a tag box of its own, which it adds even when it has no tag to put there;
 *   - messages in the HEVC configuration (`hvcC`), a second home for what the stream filter
 *     removed from the picture data and does not look at here.
 */
export async function finishHeader(file: string): Promise<void> {
  const b = await readFile(file);
  if (b.toString('latin1', 4, 8) !== 'ftyp') return;
  let changed = false;
  const visit = (from: number, to: number): void => {
    for (let at = from; at + 8 <= to; ) {
      const size = b.readUInt32BE(at);
      // A 64 bit size is used by nothing but the picture data, which holds no boxes.
      if (size === 1) {
        at += Number(b.readBigUInt64BE(at + 8));
        continue;
      }
      if (size < 8 || at + size > to) return;
      const type = b.toString('latin1', at + 4, at + 8);
      if (type === 'udta') {
        b.write('free', at + 4, 'latin1');
        b.fill(0, at + 8, at + size);
        changed = true;
      } else if (type === 'hvcC') {
        const kept = withoutMessages(b.subarray(at + 8, at + size));
        if (kept !== null) {
          const spare = size - 8 - kept.length;
          b.writeUInt32BE(8 + kept.length, at);
          kept.copy(b, at + 8);
          b.fill(0, at + 8 + kept.length, at + size);
          b.writeUInt32BE(spare, at + 8 + kept.length);
          b.write('free', at + 12 + kept.length, 'latin1');
          changed = true;
        }
      } else if (type in INNER) visit(at + 8 + (INNER[type] ?? 0), at + size);
      at += size;
    }
  };
  visit(0, b.length);
  if (changed) await writeFile(file, b);
}

/** Boxes with boxes inside, and how many bytes of their own stand before those. */
const INNER: Readonly<Record<string, number>> = {
  moov: 0, trak: 0, mdia: 0, minf: 0, stbl: 0, stsd: 8, hvc1: 78, hev1: 78, dvh1: 78, dvhe: 78,
};

/** An HEVC configuration without its message units, or null when it has none. */
function withoutMessages(config: Buffer): Buffer | null {
  const HEAD = 23;
  if (config.length < HEAD) return null;
  const keep: Buffer[] = [];
  let at = HEAD;
  let dropped = 0;
  for (let n = config[HEAD - 1] ?? 0; n > 0; n--) {
    const start = at;
    if (at + 3 > config.length) return null;
    const type = (config[at] ?? 0) & 0x3f;
    const units = config.readUInt16BE(at + 1);
    at += 3;
    for (let u = 0; u < units; u++) {
      if (at + 2 > config.length) return null;
      at += 2 + config.readUInt16BE(at);
    }
    if (at > config.length) return null;
    if (type === 39 || type === 40) dropped++;
    else keep.push(config.subarray(start, at));
  }
  if (dropped === 0) return null;
  const head = Buffer.from(config.subarray(0, HEAD));
  head[HEAD - 1] = keep.length;
  return Buffer.concat([head, ...keep]);
}

/** Removes the plain copies a crash left behind. Run at boot, before anything is cleaned. */
export async function sweepCleanScratch(olderThanMs = 60 * 60_000): Promise<number> {
  let removed = 0;
  for (const name of await readdir(tmpdir()).catch(() => [] as string[])) {
    if (!name.startsWith(SCRATCH)) continue;
    const dir = join(tmpdir(), name);
    const info = await stat(dir).catch(() => null);
    if (!info || Date.now() - info.mtimeMs < olderThanMs) continue;
    await rm(dir, { recursive: true, force: true });
    removed++;
  }
  return removed;
}

/* ── Reading the result back ─────────────────────────────────────────────── */

/** Tags a clean file may carry: how it is built, never who made it, where or when. */
const PLAIN_TAGS = new Set([
  'major_brand', 'minor_version', 'compatible_brands', 'handler_name', 'vendor_id', 'language', 'duration',
  'encoder',
]);
const PLAIN_VALUES: Readonly<Record<string, RegExp>> = {
  handler_name: /^(?:VideoHandler|SoundHandler|DataHandler)?$/,
  // The name of the program that writes THIS copy. Any other maker's name is a trace.
  encoder: /^Lavf[\d.]*$/,
  vendor_id: /^(?:\[0\]\[0\]\[0\]\[0\]|FFMP)?$/,
};

/** Boxes a clean ISO file is made of, by where they stand. Anything else is a trace. */
const BOXES: Readonly<Record<string, readonly string[]>> = {
  '': ['ftyp', 'wide', 'free', 'mdat', 'moov'],
  moov: ['mvhd', 'trak', 'free'],
  trak: ['tkhd', 'edts', 'mdia', 'tref', 'free'],
  mdia: ['mdhd', 'hdlr', 'minf'],
};

/** What is still in this file besides picture and sound. Empty for a clean one. */
export async function videoTraces(file: string): Promise<string[]> {
  const found = new Set<string>();
  const { stderr } = await ffmpeg(['-i', file]);
  for (const m of stderr.matchAll(/^\s*Stream #\d+:\d+[^\n]*?: (Data|Subtitle|Attachment|Unknown)\b/gm)) {
    found.add(`a ${(m[1] ?? '').toLowerCase()} track`);
  }
  if (/^\s*Chapters?:?\s*$/m.test(stderr) || /Chapter #\d/.test(stderr)) found.add('chapters');
  const { stdout } = await ffmpeg(['-i', file, '-map', '0', '-c', 'copy', '-f', 'ffmetadata', '-']);
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^([^=;[][^=]*)=(.*)$/.exec(line);
    if (!m) continue;
    const key = (m[1] ?? '').toLowerCase();
    if (!PLAIN_TAGS.has(key)) found.add(`the tag ${key}`);
    else if (PLAIN_VALUES[key] && !PLAIN_VALUES[key].test(m[2] ?? '')) found.add(`a named ${key}`);
  }
  const units = MESSAGE_UNITS[codecOf(stderr)];
  if (units) {
    // Only the messages are let through, and there must be none.
    const { stdout: messages } = await ffmpeg([
      '-i', file, '-map', '0:V:0', '-c', 'copy', '-bsf:v', `filter_units=pass_types=${units}`, '-f', 'framecrc', '-',
    ]);
    if (messages.split(/\r?\n/).some((l) => l !== '' && !l.startsWith('#'))) {
      found.add('a message inside the picture stream');
    }
  }
  const bytes = await readFile(file);
  // The configuration of an HEVC picture, wherever a container keeps it: a box in one, an
  // element in the other. Both begin with a version of 1.
  for (const [mark, skip] of [['hvcC', 4], ['\x63\xa2', 2]] as const) {
    const at = bytes.indexOf(Buffer.from(mark, 'latin1'));
    if (at < 0 || !/Video: hevc/.test(stderr)) continue;
    let from = at + skip;
    let length = bytes.length - from;
    if (skip === 4) length = bytes.readUInt32BE(at - 4) - 8;
    else {
      const first = bytes[from] ?? 0x80;
      const width = Math.clz32(first) - 23;
      length = first & (0xff >> width);
      for (let i = 1; i < width; i++) length = length * 256 + (bytes[from + i] ?? 0);
      from += width;
    }
    if (withoutMessages(bytes.subarray(from, from + length)) !== null) {
      found.add('a message in the picture configuration');
    }
  }
  if (bytes.length > 8 && bytes.toString('latin1', 4, 8) === 'ftyp') walk(bytes, 0, bytes.length, '', found);
  return [...found];
}

function walk(b: Buffer, from: number, to: number, parent: string, found: Set<string>): void {
  for (let at = from; at + 8 <= to; ) {
    let size = b.readUInt32BE(at);
    const type = b.toString('latin1', at + 4, at + 8);
    let head = 8;
    if (size === 1 && at + 16 <= to) {
      size = Number(b.readBigUInt64BE(at + 8));
      head = 16;
    } else if (size === 0) size = to - at;
    if (size < head || at + size > to) {
      found.add('a damaged box');
      return;
    }
    const body = at + head;
    const end = at + size;
    if (!(BOXES[parent] ?? []).includes(type)) {
      found.add(`a ${/^[\x20-\x7e]{4}$/.test(type) ? type : 'nameless'} box`);
    } else if (type === 'free' && b.subarray(body, end).some((v) => v !== 0)) {
      found.add('something in the free space');
    } else if (type === 'mvhd' || type === 'tkhd' || type === 'mdhd') {
      const wide = b[body] === 1 ? 16 : 8;
      if (b.subarray(body + 4, body + 4 + wide).some((v) => v !== 0)) found.add('a date');
    } else if (Object.hasOwn(BOXES, type)) walk(b, body, end, type, found);
    at = end;
  }
}
