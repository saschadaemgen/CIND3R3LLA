/**
 * The two typefaces of the seamless stream (CCB-S6-006, D-271), self-hosted.
 *
 * Source Sans 3 (Adobe, release 3.052R) and JetBrains Mono (release v2.304), both under the
 * SIL Open Font License 1.1; the licence files sit beside them in `assets/fonts/`. The files
 * are the releases' own variable TrueType fonts, unmodified, and sent Brotli-compressed to
 * browsers that accept it.
 */

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';

/** The only names the font route serves: what a page asks for, and the file behind it. */
const FILES: ReadonlyMap<string, string> = new Map([
  ['source-sans-3.ttf', 'SourceSans3VF-Upright.ttf'],
  ['jetbrains-mono.ttf', 'JetBrainsMonoVF.ttf'],
]);

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'assets', 'fonts');

const cache = new Map<string, { plain: Buffer; br: Buffer }>();

/** The font's bytes, both encodings, or null for any other name. */
export async function loadFont(name: string): Promise<{ plain: Buffer; br: Buffer } | null> {
  const file = FILES.get(name);
  if (file === undefined) return null;
  const hit = cache.get(name);
  if (hit) return hit;
  const plain = await readFile(join(DIR, file));
  // Quality 9: the last two levels cost about a second for a few kilobytes, and this runs on a
  // visitor's request.
  const font = {
    plain,
    br: brotliCompressSync(plain, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }),
  };
  cache.set(name, font);
  return font;
}

export const FONT_FACE_CSS = `@font-face{font-family:'Source Sans 3';src:url(/embed/fonts/source-sans-3.ttf) format('truetype');font-weight:200 900;font-style:normal;font-display:swap}
@font-face{font-family:'JetBrains Mono';src:url(/embed/fonts/jetbrains-mono.ttf) format('truetype');font-weight:100 800;font-style:normal;font-display:swap}`;
