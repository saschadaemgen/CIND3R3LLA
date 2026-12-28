/**
 * The one way a sound or a video file is given to ffmpeg (CCB-S6-040).
 *
 * WHICH PART OF FFMPEG READS A FILE IS DECIDED HERE, from the file's first bytes and out of a
 * short list, and ffmpeg is told. Left alone it guesses, and its guesses include kinds of file
 * that are lists of other files. The reader may open the file it was given and nothing else:
 * no network, no address inside the file. Every run has an end in time, in memory and in what
 * it may write.
 */

import { execFile } from 'node:child_process';
import { open, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';

const run = promisify(execFile);
const TIMEOUT_MS = 180_000;
/** The largest single piece of memory it may ask for. A picture of a 8K video is 50 MB. */
const MAX_ALLOC = 512 * 1024 * 1024;

/** The readers a file may be given to. */
export type Reader = 'mp3' | 'aac' | 'flac' | 'ogg' | 'wav' | 'aiff' | 'mov' | 'matroska' | 'avi' | 'gif';
export const VIDEO_READERS: readonly Reader[] = ['mov', 'matroska', 'avi'];
export const SOUND_READERS: readonly Reader[] = ['mp3', 'aac', 'flac', 'ogg', 'wav', 'aiff', 'mov', 'matroska'];

/** The kind of file these bytes begin, or null for one that is not on the list. */
export function readerOf(b: Buffer): Reader | null {
  const word = (at: number, n = 4): string => b.toString('latin1', at, at + n);
  if (b.length < 12) return null;
  if (word(0) === 'OggS') return 'ogg';
  if (word(0) === 'fLaC') return 'flac';
  if (word(0) === 'GIF8') return 'gif';
  if (word(0) === 'RIFF') return word(8) === 'WAVE' ? 'wav' : word(8) === 'AVI ' ? 'avi' : null;
  if (word(0) === 'FORM') return word(8).startsWith('AIF') ? 'aiff' : null;
  if (b.readUInt32BE(0) === 0x1a45dfa3) return 'matroska';
  if (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(word(4))) return 'mov';
  if (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0) return ((b[1] ?? 0) & 0x06) === 0 ? 'aac' : 'mp3';
  return null;
}

/** The same for a file on disk, past the tags that may stand in front of the sound. */
export async function readerOfFile(path: string): Promise<Reader | null> {
  const file = await open(path, 'r');
  try {
    let at = 0;
    for (let tags = 0; tags < 4; tags++) {
      const head = Buffer.alloc(16);
      const { bytesRead } = await file.read(head, 0, 16, at);
      const b = head.subarray(0, bytesRead);
      if (b.toString('latin1', 0, 3) !== 'ID3' || b.length < 10) {
        // Filling between the tag and the first frame is common, and it is an MP3 all the same.
        return readerOf(b) ?? (at > 0 ? 'mp3' : null);
      }
      const size = ((b[6] ?? 0) & 127) * 2 ** 21 + ((b[7] ?? 0) & 127) * 2 ** 14 + ((b[8] ?? 0) & 127) * 128 + ((b[9] ?? 0) & 127);
      at += 10 + size + ((b[5] ?? 0) & 0x10 ? 10 : 0);
    }
    return 'mp3';
  } finally {
    await file.close();
  }
}

/** The arguments that open this file with this reader. */
export function openAs(reader: Reader, path: string): string[] {
  return ['-protocol_whitelist', 'file', '-f', reader, '-i', path];
}

/** The same, the reader read off the file. Throws for a file that is of no listed kind. */
export async function openFile(path: string, allowed: readonly Reader[]): Promise<string[]> {
  const reader = await readerOfFile(path);
  if (reader === null || !allowed.includes(reader)) throw new Error('the file is not of a kind that is read here');
  return openAs(reader, path);
}

export function ffmpegBinary(): string {
  // ffmpeg-static types its export as `string`, but a broken install resolves
  // null at runtime; widen before checking rather than trusting the annotation.
  const resolved: unknown = ffmpegPath;
  if (typeof resolved !== 'string' || resolved.length === 0) {
    throw new Error('ffmpeg-static resolved no binary');
  }
  return resolved;
}

/** What stands in front of every command line. */
export const FFMPEG_ALWAYS: readonly string[] = ['-hide_banner', '-nostdin', '-max_alloc', String(MAX_ALLOC)];

/** Runs ffmpeg. Its command line and its words can hold a member's file name, so an error
 * from here says only how it ended. */
export async function ffmpeg(args: readonly string[], timeout = TIMEOUT_MS): Promise<{ stdout: string; stderr: string }> {
  try {
    return await run(ffmpegBinary(), [...FFMPEG_ALWAYS, ...args], {
      timeout,
      killSignal: 'SIGKILL',
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    const e = error as { code?: unknown; killed?: boolean };
    throw new Error(e.killed ? 'ffmpeg took too long' : `ffmpeg exit ${typeof e.code === 'number' ? String(e.code) : 'unknown'}`);
  }
}

/** What ffmpeg says a file holds. Asked for no output it always "fails"; its words are the answer. */
export async function describeFile(input: readonly string[]): Promise<string> {
  try {
    return (await run(ffmpegBinary(), [...FFMPEG_ALWAYS, ...input], { timeout: 30_000, killSignal: 'SIGKILL', windowsHide: true, maxBuffer: 4 * 1024 * 1024 })).stderr;
  } catch (error) {
    return (error as { stderr?: string }).stderr ?? '';
  }
}

/** Writes a file of at most `most` bytes. One that reached the bound was cut off and is refused. */
export async function ffmpegWrite(args: readonly string[], out: string, most: number, timeout = TIMEOUT_MS): Promise<void> {
  await ffmpeg(['-y', ...args, '-fs', String(most), out], timeout);
  if ((await stat(out)).size >= most) throw new Error('the result would be larger than it can rightly be');
}
