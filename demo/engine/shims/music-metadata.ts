/** The tags of a sound file a visitor chose, read by the real reader; of a sample, off its list. */
import { parseBuffer } from '../../../node_modules/music-metadata/lib/core.js';
import { nameInMark, readFileSync } from './files.js';
import { sample } from '../samples.js';

export async function parseFile(path: string): Promise<unknown> {
  const bytes: Uint8Array = readFileSync(path);
  const of = sample(nameInMark(bytes) ?? '');
  if (of) return { common: {}, format: { duration: of.seconds } };
  return (parseBuffer as (b: Uint8Array, m?: unknown, o?: unknown) => Promise<unknown>)(new Uint8Array(bytes), undefined, { duration: true });
}
