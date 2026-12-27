/**
 * A plain text file (D-298). It has no hidden data: everything in it is what a reader reads.
 * So it is published as it is, and only if it really is plain text.
 */

import { writeFile } from 'node:fs/promises';
import { Refusal } from './clean-refusal.js';

const MAX_BYTES = 20 * 1024 * 1024;

export async function cleanText(source: Buffer, out: string): Promise<void> {
  if (source.length > MAX_BYTES) throw new Refusal('is too large to be checked');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(source);
  } catch {
    throw new Refusal('is not plain text');
  }
  // Control characters are what a file of another kind is full of.
  // eslint-disable-next-line no-control-regex
  if (/[\0-\x08\x0B\x0E-\x1F\x7F]/.test(text) || text.startsWith('%PDF-')) throw new Refusal('is not plain text');
  await writeFile(out, source);
}
