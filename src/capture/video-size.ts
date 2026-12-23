/**
 * Width and height of an MP4 or QuickTime video, from its own header (CCB-S6-009).
 *
 * Reads only the box table and the movie header, never the picture data. A portrait video from
 * a phone is often stored sideways with a rotation in the header, which is applied here. Any
 * other format, or a damaged file, answers null and the message's preview gives the shape.
 */

import { open, type FileHandle } from 'node:fs/promises';

export interface VideoSize {
  width: number;
  height: number;
}

const MAX_MOOV = 16 * 1024 * 1024;

async function at(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

/** The boxes inside `data` from `start`, as name and body. */
function boxes(data: Buffer): { name: string; body: Buffer }[] {
  const out: { name: string; body: Buffer }[] = [];
  for (let p = 0; p + 8 <= data.length; ) {
    const size = data.readUInt32BE(p);
    if (size < 8 || p + size > data.length) break;
    out.push({ name: data.toString('latin1', p + 4, p + 8), body: data.subarray(p + 8, p + size) });
    p += size;
  }
  return out;
}

function trackSize(tkhd: Buffer): VideoSize | null {
  // The matrix (36 bytes) and then width and height (16.16) end the box in both versions.
  if (tkhd.length < 84) return null;
  const end = tkhd.length;
  const width = tkhd.readUInt32BE(end - 8) >>> 16;
  const height = tkhd.readUInt32BE(end - 4) >>> 16;
  if (width === 0 || height === 0) return null;
  const a = tkhd.readInt32BE(end - 44);
  const b = tkhd.readInt32BE(end - 40);
  return a === 0 && b !== 0 ? { width: height, height: width } : { width, height };
}

export async function readVideoSize(path: string): Promise<VideoSize | null> {
  let file: FileHandle | undefined;
  try {
    file = await open(path, 'r');
    const { size: total } = await file.stat();
    for (let p = 0, seen = 0; p + 8 <= total && seen < 64; seen++) {
      const head = await at(file, p, 16);
      let size = head.readUInt32BE(0);
      let header = 8;
      if (size === 1) {
        size = Number(head.readBigUInt64BE(8));
        header = 16;
      } else if (size === 0) size = total - p;
      if (size < header) return null;
      if (head.toString('latin1', 4, 8) === 'moov') {
        if (size > MAX_MOOV) return null;
        const moov = await at(file, p + header, size - header);
        for (const trak of boxes(moov).filter((box) => box.name === 'trak')) {
          const tkhd = boxes(trak.body).find((box) => box.name === 'tkhd');
          const found = tkhd ? trackSize(tkhd.body) : null;
          if (found) return found;
        }
        return null;
      }
      p += size;
    }
    return null;
  } catch {
    return null;
  } finally {
    await file?.close();
  }
}
