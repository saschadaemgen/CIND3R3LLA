/**
 * A large animated GIF is served as a silent video (CCB-S6-014).
 *
 * The video sits beside the stripped GIF as `<same name>.mp4`, under `derived/` and named after
 * the message, so deletion, quarantine and retention take it with the rest (`owned-files.ts`).
 * It is made BEFORE the post's derivative is recorded, so a page never shows the picture and
 * then changes its mind.
 */

import { execFile } from 'node:child_process';
import { rename, rm, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { log } from '../log.js';
import type { Animation } from './animation.js';

const run = promisify(execFile);

/** Above any of these no video is made: the first frame and a label, as before. */
export const VIDEO_LIMITS = {
  bytes: 64 * 1024 * 1024,
  frames: 3000,
  pixels: 16_000_000,
} as const;

/** ffmpeg reads animated GIF; it cannot read animated WebP. */
export function canBecomeVideo(a: Animation, bytes: number): boolean {
  return (
    a.kind === 'gif' &&
    bytes <= VIDEO_LIMITS.bytes &&
    a.frames <= VIDEO_LIMITS.frames &&
    a.width * a.height <= VIDEO_LIMITS.pixels
  );
}

export function gifVideoPath(gifPath: string): string {
  return `${gifPath.replace(/\.[^./\\]*$/, '')}.mp4`;
}

export async function hasGifVideo(gifPath: string): Promise<boolean> {
  try {
    return (await stat(gifVideoPath(gifPath))).isFile();
  } catch {
    return false;
  }
}

/** Makes the video beside a stripped GIF. False, and logged, when it cannot be made. */
export async function makeGifVideo(absGif: string, messageId: number): Promise<boolean> {
  const out = gifVideoPath(absGif);
  const tmp = `${out}.tmp`;
  const started = Date.now();
  try {
    const binary: unknown = ffmpegPath;
    if (typeof binary !== 'string' || binary.length === 0) {
      throw new Error('ffmpeg-static resolved no binary');
    }
    await run(
      binary,
      [
        '-y',
        '-nostdin',
        '-i', absGif,
        '-an',
        '-map_metadata', '-1',
        '-vf',
        "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
        '-fps_mode', 'vfr',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '23',
        '-fflags', '+bitexact',
        '-movflags', '+faststart',
        '-f', 'mp4',
        tmp,
      ],
      { timeout: 120_000, windowsHide: true },
    );
    await rename(tmp, out);
    log.info(`Media: made the video for message ${messageId} in ${Date.now() - started} ms.`);
    return true;
  } catch (error) {
    await rm(tmp, { force: true });
    // The command line carries the file path, which can hold the member's file name.
    const code = (error as { code?: unknown }).code;
    log.warn(
      `Media: no video for message ${messageId}, its first frame is shown instead ` +
        `(ffmpeg ${typeof code === 'number' ? `exit ${code}` : 'did not run'}).`,
    );
    return false;
  }
}
