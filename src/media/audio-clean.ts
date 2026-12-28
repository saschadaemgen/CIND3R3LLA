/**
 * A voice message, or other sound, without its hidden data (D-298).
 *
 * The sound is COPIED, not encoded again, as video is (D-288), and the copy decodes to the
 * same samples or it is not published. What may stand in a finished file is stated per
 * container by {@link audioTraces}; anything else refuses it.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Refusal } from './clean-refusal.js';
import { ffmpeg, ffmpegWrite, openAs, type Reader } from './ffmpeg.js';
import { finishHeader, videoTraces } from './video-clean.js';

interface Kind {
  read: Reader;
  write: string[];
}

/** By the type a file is stored under. The reader is named: no file chooses its own. */
const KINDS: Readonly<Record<string, Kind>> = {
  'audio/mpeg': { read: 'mp3', write: ['-id3v2_version', '0', '-write_id3v1', '0', '-f', 'mp3'] },
  'audio/mp4': { read: 'mov', write: ['-movflags', '+faststart', '-f', 'ipod'] },
  'audio/ogg': { read: 'ogg', write: ['-f', 'ogg'] },
  'audio/opus': { read: 'ogg', write: ['-f', 'ogg'] },
  'audio/wav': { read: 'wav', write: ['-f', 'wav'] },
};

export function isCleanableAudio(mime: string | null): boolean {
  return mime !== null && Object.hasOwn(KINDS, mime.toLowerCase());
}

const decoded = async (file: string, read: Reader): Promise<string> =>
  (await ffmpeg(['-v', 'error', ...openAs(read, file), '-map', '0:a:0', '-f', 'md5', '-'])).stdout.trim();

export async function cleanAudio(source: Buffer, mime: string, out: string): Promise<void> {
  const type = mime.toLowerCase();
  const kind = KINDS[type];
  if (!kind) throw new Refusal('is a kind of sound that cannot be cleaned');
  // The same scratch name as the video cleaner, so a crash's leftovers are swept at boot.
  const dir = await mkdtemp(join(tmpdir(), 'cinderella-clean-'));
  try {
    const plain = join(dir, 'source');
    await writeFile(plain, source, { mode: 0o600 });
    const input = openAs(kind.read, plain);
    const streams = await streamsOf(input);
    if (streams.sound !== 1) throw new Refusal(streams.sound === 0 ? 'holds no sound that can be read' : 'holds more than one sound track');
    // A cover is a picture tag and goes. A film under a sound's name would be lost, so it stays unpublished.
    if (streams.film) throw new Refusal('holds pictures besides the sound');
    await ffmpegWrite([
      ...input,
      '-map', '0:a:0', '-vn', '-sn', '-dn',
      '-c', 'copy',
      '-map_metadata', '-1',
      '-map_metadata:s', '-1',
      '-map_chapters', '-1',
      '-fflags', '+bitexact',
      '-flags:a', '+bitexact',
      ...kind.write,
    ], out, source.length * 2 + 1024 * 1024);
    if (type === 'audio/mp4') await finishHeader(out);
    const left = await audioTraces(out, type);
    if (left.length > 0) throw new Refusal(`still holds ${left.join(', ')} after cleaning`);
    if ((await decoded(plain, kind.read)) !== (await decoded(out, kind.read))) {
      throw new Refusal('would not sound the same without its hidden data');
    }
  } catch (error) {
    await rm(out, { force: true });
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** What streams the file holds, read from ffmpeg's own list of them. */
async function streamsOf(input: string[]): Promise<{ sound: number; film: boolean }> {
  // Asked for a null output, ffmpeg lists the input and reads one frame: a damaged file fails here.
  const { stderr } = await ffmpeg([...input, '-map', '0:a?', '-frames:a', '1', '-f', 'null', '-']);
  const before = stderr.split(/^Output #/m)[0] ?? '';
  const lines = before.split(/\r?\n/).filter((l) => /^\s*Stream #\d/.test(l));
  return {
    sound: lines.filter((l) => /: Audio: /.test(l)).length,
    film: lines.some((l) => /: Video: /.test(l) && !/\(attached pic\)/.test(l)),
  };
}

/** What is still in this file besides sound. Empty for a clean one. */
export async function audioTraces(file: string, mime: string): Promise<string[]> {
  const type = mime.toLowerCase();
  if (type === 'audio/mp4') return videoTraces(file);
  const b = await readFile(file);
  if (type === 'audio/mpeg') return mp3Traces(b);
  if (type === 'audio/wav') return wavTraces(b);
  return oggTraces(b);
}

/** An MP3 is frames of sound, one after the other, from the first byte to the last. */
function mp3Traces(b: Buffer): string[] {
  const rates = [44100, 48000, 32000];
  const kbps1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const kbps2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  let at = 0;
  while (at < b.length) {
    const h = at + 4 <= b.length ? b.readUInt32BE(at) : 0;
    const version = (h >>> 19) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = 2.5
    const layer = (h >>> 17) & 3; // 1 = layer III
    const bit = (h >>> 12) & 15;
    const rate = rates[(h >>> 10) & 3];
    const kbps = (version === 3 ? kbps1 : kbps2)[bit];
    if (h >>> 21 !== 0x7ff || version === 1 || layer !== 1 || !rate || !kbps) return ['something that is not sound'];
    const hz = version === 3 ? rate : version === 2 ? rate / 2 : rate / 4;
    at += Math.floor(((version === 3 ? 144 : 72) * kbps * 1000) / hz) + ((h >>> 9) & 1);
  }
  return [];
}

function wavTraces(b: Buffer): string[] {
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return ['a damaged header'];
  if (b.readUInt32LE(4) + 8 !== b.length) return ['something after the sound'];
  for (let at = 12; at < b.length; ) {
    if (at + 8 > b.length) return ['a damaged part'];
    const id = b.toString('latin1', at, at + 4);
    if (!['fmt ', 'fact', 'data'].includes(id)) return [`a ${/^[\x20-\x7e]{4}$/.test(id) ? id.trim() : 'nameless'} part`];
    const size = b.readUInt32LE(at + 4);
    at += 8 + size + (size % 2);
  }
  return [];
}

/** One stream, and the only words in it the name of the program that wrote this copy. */
function oggTraces(b: Buffer): string[] {
  const serials = new Set<number>();
  const packets: Buffer[] = [];
  let open: Buffer[] = [];
  for (let at = 0; at < b.length; ) {
    if (b.toString('latin1', at, at + 4) !== 'OggS' || at + 27 > b.length) return ['something that is not sound'];
    serials.add(b.readUInt32LE(at + 14));
    const segments = b[at + 26] ?? 0;
    let from = at + 27 + segments;
    for (let i = 0; i < segments; i++) {
      const size = b[at + 27 + i] ?? 0;
      if (packets.length < 2) open.push(b.subarray(from, from + size));
      from += size;
      if (size < 255 && packets.length < 2) {
        packets.push(Buffer.concat(open));
        open = [];
      }
    }
    if (from > b.length) return ['a damaged page'];
    at = from;
  }
  if (serials.size !== 1) return ['more than one stream'];
  const comments = packets[1];
  if (!comments) return ['a damaged header'];
  const skip = comments.toString('latin1', 0, 8) === 'OpusTags' ? 8 : comments.toString('latin1', 0, 7) === '\x03vorbis' ? 7 : 0;
  if (skip === 0) return ['a header of an unknown kind'];
  let at = skip;
  const next = (): string | null => {
    if (at + 4 > comments.length) return null;
    const size = comments.readUInt32LE(at);
    const text = comments.toString('utf8', at + 4, at + 4 + size);
    at += 4 + size;
    return at <= comments.length ? text : null;
  };
  const vendor = next();
  if (vendor === null || !/^(?:ffmpeg|Lavf[\d.]*)$/.test(vendor)) return ['the name of a program'];
  if (at + 4 > comments.length) return ['a damaged header'];
  const count = comments.readUInt32LE(at);
  at += 4;
  for (let i = 0; i < count; i++) {
    const c = next();
    if (c === null || !/^encoder=Lavf?c?[\d. a-z]*$/i.test(c)) return ['a comment'];
  }
  // What may follow is one framing bit (Vorbis) or nothing (Opus).
  return comments.subarray(at).some((v, i) => !(skip === 7 && i === 0 && v === 1) && v !== 0) ? ['something after the header'] : [];
}
