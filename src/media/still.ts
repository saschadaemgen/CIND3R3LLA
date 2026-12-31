/**
 * The first picture of a video, for a message that has none (CCB-S6-072).
 *
 * A video from a channel brings its own still. This is for one that came without.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegWrite, openFile, VIDEO_READERS } from './ffmpeg.js';

export async function stillOf(videoPath: string): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'cinderella-still-'));
  try {
    const out = join(dir, 'still.jpg');
    await ffmpegWrite(
      [...(await openFile(videoPath, VIDEO_READERS)), '-frames:v', '1', '-vf', 'scale=640:640:force_original_aspect_ratio=decrease', '-f', 'mjpeg'],
      out,
      4 * 1024 * 1024,
      30_000,
    );
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
