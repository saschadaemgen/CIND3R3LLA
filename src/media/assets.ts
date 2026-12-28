/**
 * Operator-supplied chapter images (CCB-S4-047, D-149).
 *
 * ── WHY AN UPLOAD IS RE-ENCODED AND NEVER STORED AS SENT ─────────────────────
 *
 * The admin console is hostile-facing. Bytes arriving there are bytes somebody chose, and an
 * image file is a container that can carry a great deal that is not an image: EXIF with the
 * operator's home coordinates, a payload appended after the end marker, a polyglot that is a
 * valid PNG and a valid script.
 *
 * So nothing is stored as uploaded. Every file is decoded and RE-ENCODED by `sharp`, which
 * produces a new file from the decoded pixels: metadata is gone because it is not carried
 * over, trailing data is gone because it was never pixels, and a file `sharp` cannot decode
 * is rejected rather than saved. That is the same treatment member media already gets in
 * `strip.ts`, for the same reason, and it means the stored file is one this process wrote.
 *
 * The name is derived from the content hash rather than from the upload, because an
 * attacker-chosen filename is the other half of this class of problem and a hash cannot
 * traverse, collide with a system name, or carry an extension the operator did not intend.
 */

import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, normalize, resolve, sep } from 'node:path';
import type { Queryable } from '../db/pool.js';
import { log } from '../log.js';
import { openPicture } from './picture.js';

/** Beyond this an upload is refused rather than resized: it is not a chapter illustration. */
export const ASSET_MAX_BYTES = 8 * 1024 * 1024;

/** What a stored chapter image is bounded to. Large enough to look composed, small enough to send. */
const ASSET_MAX_EDGE = 1280;
const ASSET_QUALITY = 82;

/**
 * The inline preview SimpleX carries beside the file.
 *
 * Kept well under the message envelope. The real bytes travel over XFTP; this is what a
 * client shows before the transfer completes, so it is a thumbnail and not a copy.
 */
const PREVIEW_EDGE = 320;
const PREVIEW_MAX_CHARS = 12000;

export class AssetError extends Error {}

/**
 * Resolves a stored asset's relative path against the asset root, refusing anything that
 * escapes it.
 *
 * The paths here are ones this module wrote, and the column has a CHECK that rejects absolute
 * and dot-dot values. This is the third layer, and it is here because it is the one that runs
 * at the moment the bytes are actually read.
 */
export function resolveAssetPath(assetRoot: string, relative: string): string {
  if (isAbsolute(relative) || normalize(relative).startsWith('..')) {
    throw new AssetError(`Asset path "${relative}" is not inside the asset root.`);
  }
  const root = resolve(assetRoot);
  const full = resolve(root, relative);
  if (full !== root && !full.startsWith(root + sep)) {
    throw new AssetError(`Asset path "${relative}" resolves outside the asset root.`);
  }
  return full;
}

/**
 * Stores an uploaded image and returns its path relative to the asset root.
 *
 * Throws on anything `sharp` cannot decode as an image, which is the point: a rejected upload
 * is an operator seeing an error, and an accepted one is a file this process encoded.
 */
export async function storeChapterImage(
  assetRoot: string,
  upload: Buffer,
  /**
   * The filename prefix, so a second kind of asset reuses this whole path rather than
   * getting its own (CCB-S5-007). The re-encode, the size limit, the honest error on a file
   * that is not an image and the asset root are all the same problem for a bot avatar as for
   * a chapter image; only the name differs.
   */
  prefix = 'chapter',
): Promise<{ relativePath: string; bytes: number; width: number; height: number }> {
  if (upload.length === 0) throw new AssetError('The uploaded file was empty.');
  if (upload.length > ASSET_MAX_BYTES) {
    throw new AssetError(
      `The uploaded file is ${String(Math.round(upload.length / 1024))} kB, over the ${String(
        ASSET_MAX_BYTES / 1024 / 1024,
      )} MB limit.`,
    );
  }

  let encoded: Buffer;
  let width = 0;
  let height = 0;
  try {
    const pipeline = openPicture(upload, { failOn: 'error' })
      .rotate()
      .resize(ASSET_MAX_EDGE, ASSET_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: ASSET_QUALITY });
    const result = await pipeline.toBuffer({ resolveWithObject: true });
    encoded = result.data;
    width = result.info.width;
    height = result.info.height;
  } catch (err) {
    // Not swallowed into a generic failure: an operator needs to know their file was not an
    // image this process could read, rather than that "something went wrong".
    log.warn(`An uploaded ${prefix} image could not be read: ${err instanceof Error ? err.message : String(err)}`);
    throw new AssetError('That file could not be read as an image. A JPEG, PNG, WebP, GIF, TIFF or AVIF picture is needed.');
  }

  const name = `${prefix}-${createHash('sha256').update(encoded).digest('hex').slice(0, 16)}.jpg`;
  const root = resolve(assetRoot);
  await mkdir(root, { recursive: true });
  await writeFile(join(root, name), encoded);
  log.info(`Stored ${prefix} image ${name} (${String(encoded.length)} bytes, ${String(width)}x${String(height)}).`);
  return { relativePath: name, bytes: encoded.length, width, height };
}

/** The names {@link storeChapterImage} gives. Nothing else in the folder is ever removed. */
const OUR_NAME = /^(?:chapter|bot-avatar|portrait)-[0-9a-f]{16}\.jpg$/;
/** A picture just stored has no row for a moment, and one just sent is still being read. */
const UNUSED_FOR_MS = 60 * 60_000;

/**
 * Removes the pictures no bot, no chapter and no stream uses any more (CCB-S6-040).
 *
 * "Clear" used to empty the row and leave the file. Two rows can name one file, because the name
 * is made from the picture, so a file goes with its LAST use and not with the first.
 */
export async function removeUnusedAssets(db: Queryable, assetRoot: string, olderThanMs = UNUSED_FOR_MS): Promise<number> {
  const root = resolve(assetRoot);
  const names = (await readdir(root).catch(() => [] as string[])).filter((n) => OUR_NAME.test(n));
  if (names.length === 0) return 0;
  const old: string[] = [];
  for (const name of names) {
    const info = await stat(join(root, name)).catch(() => null);
    if (info?.isFile() && Date.now() - info.mtimeMs >= olderThanMs) old.push(name);
  }
  // Read after the files, so a picture that was taken into use meanwhile is seen as used.
  const { rows } = await db.query<{ path: string }>(
    `SELECT avatar_path AS path FROM cinderella_bot_profiles WHERE avatar_path IS NOT NULL
     UNION SELECT image_path FROM cinderella_recital_chapters WHERE image_path IS NOT NULL
     UNION SELECT jsonb_array_elements_text(settings -> 'portraits') FROM embed_instances
       WHERE jsonb_typeof(settings -> 'portraits') = 'array'`,
  );
  const used = new Set(rows.map((r) => r.path));
  let removed = 0;
  for (const name of old) {
    if (used.has(name)) continue;
    await rm(join(root, name), { force: true });
    removed++;
  }
  if (removed > 0) log.info(`Removed ${String(removed)} picture(s) that nothing uses.`);
  return removed;
}

/**
 * The inline preview for a stored asset, as SimpleX wants it.
 *
 * Returns `null` rather than throwing when the file is missing or unreadable. A chapter whose
 * image has gone is a chapter that ships as text, which the briefing is explicit about: a
 * missing image never blocks a chapter. It is logged, because a configured-but-failing image
 * is a fault and not a choice.
 */
export async function chapterImagePreview(
  assetRoot: string,
  relativePath: string,
): Promise<string | null> {
  try {
    const source = await readFile(resolveAssetPath(assetRoot, relativePath));
    for (const quality of [70, 60, 50, 40, 30]) {
      const buf = await openPicture(source)
        .resize(PREVIEW_EDGE, PREVIEW_EDGE, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality })
        .toBuffer();
      const uri = `data:image/jpg;base64,${buf.toString('base64')}`;
      if (uri.length <= PREVIEW_MAX_CHARS) return uri;
    }
    log.warn(`Chapter image ${relativePath} would not fit the preview budget; sending without one.`);
    return null;
  } catch (err) {
    log.warn(
      `Chapter image ${relativePath} could not be read (${
        err instanceof Error ? err.message : String(err)
      }); the chapter will ship as text.`,
    );
    return null;
  }
}
