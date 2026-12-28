/**
 * Metadata stripping for published media (CCB-S3-011 §1).
 *
 * A member consenting to publish their words is not consenting to publish the
 * coordinates of the room they were standing in. Consent covers the content; the
 * hidden payload was never part of the bargain.
 *
 * THREE RULES HOLD THIS TOGETHER.
 *
 * 1. The original is never touched. Stripping produces a DERIVATIVE, and only the
 *    derivative is ever served publicly. The archived original stays intact for
 *    the operator, for moderation, and for any preserve-and-report obligation —
 *    destroying evidence in the name of privacy helps nobody.
 *
 * 2. Orientation is applied to the PIXELS before the tag is discarded. `sharp`'s
 *    `.rotate()` with no argument does exactly this. Skip it and every photo that
 *    relied on the tag appears sideways — a "privacy fix" that visibly breaks the
 *    archive gets switched off, and then nothing is stripped at all.
 *
 * 3. What cannot be cleaned is NOT PUBLISHED, and the operator is told (D-298). Pictures,
 *    videos (D-288), sound, PDF and plain text have a cleaner. No other format reaches a
 *    visitor, and no file is served as the member sent it.
 */

import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { log } from '../log.js';
import { stripAnimation, tooLargeToPlay } from './animation.js';
import { canBecomeVideo, makeGifVideo } from './gif-video.js';
import { readMediaFile } from './at-rest.js';
import { openPicture } from './picture.js';
import { readExifSummary, type ExifSummary } from './exif.js';
import { cleanVideo, isCleanableVideo } from './video-clean.js';
import { cleanAudio, isCleanableAudio } from './audio-clean.js';
import { cleanPdf } from './pdf-clean.js';
import { cleanText } from './text-clean.js';
import { Refusal } from './clean-refusal.js';

export interface StripResult {
  /** True when a derivative was written. */
  stripped: boolean;
  /** Path of the derivative relative to MEDIA_ROOT, when one was written. */
  derivedPath?: string;
  /** What the ORIGINAL contained, for the aggregate audit. Never values. */
  found: ExifSummary;
  /** Why nothing was written, when nothing was. */
  reason?: 'not-strippable-format' | 'decode-failed' | 'nothing-to-strip' | 'refused';
  /** Why this file is never published, for 'refused'. Names no file, quotes nothing. */
  refused?: string;
}

/** Formats this instance can actually strip. */
const STRIPPABLE_IMAGE = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/tiff',
  'image/avif',
]);

/** The cleaners that write a new file beside the original, by type. Pictures are below. */
function writerFor(mime: string): ((source: Buffer, out: string) => Promise<void>) | null {
  if (isCleanableVideo(mime)) return (source, out) => cleanVideo(source, mime, out);
  if (isCleanableAudio(mime)) return (source, out) => cleanAudio(source, mime, out);
  if (mime.toLowerCase() === 'application/pdf') return cleanPdf;
  if (mime.toLowerCase() === 'text/plain') return cleanText;
  return null;
}

/**
 * Can we strip this at all?
 *
 * Deliberately a positive list. "Anything not known to be dangerous" is the wrong
 * default for a privacy control: an unrecognised container gets declared
 * unstrippable and surfaces in the admin, instead of quietly being treated as
 * clean.
 */
export function isStrippable(mime: string | null): boolean {
  return mime !== null && (STRIPPABLE_IMAGE.has(mime.toLowerCase()) || writerFor(mime) !== null);
}

/** Where a message's stripped derivative lives, relative to MEDIA_ROOT. */
export function derivedPathFor(messageId: number, originalRelPath: string): string {
  // Mirrors the original's date bucket so the tree stays navigable, but the name
  // is the message id — the same opaque identifier the public URL already uses,
  // so nothing about the member's own filename survives into the derived tree.
  const dir = dirname(originalRelPath);
  const ext = extname(originalRelPath).toLowerCase() || '.bin';
  return `derived/${dir}/${messageId}${ext}`;
}

/**
 * Writes a metadata-free copy of `relPath` for public serving.
 *
 * Returns what the original contained either way, so the caller can report the
 * aggregate without ever reading a value itself.
 */
export async function stripToDerivative(
  mediaRoot: string,
  relPath: string,
  messageId: number,
  mime: string | null,
): Promise<StripResult> {
  const absSource = join(mediaRoot, relPath);
  let source: Buffer;
  try {
    // Through the at-rest layer (CCB-S3-012). Originals are encrypted; this is the
    // one function that reads one in order to PRODUCE the plaintext public
    // derivative, so it is also the only place the two representations meet.
    source = await readMediaFile(absSource);
  } catch (err) {
    // The message id, not the stored path: the path embeds the member's own file name
    // (`<fileId>-<name>`), and a member's file name in the journal is member content in an
    // ordinary log line (CCB-S5-062). The id resolves it in the console, which is gated.
    log.warn(
      `Media strip: could not read the original of message ${messageId} (${
        err instanceof Error ? err.message : String(err)
      }).`,
    );
    return { stripped: false, found: readExifSummary(Buffer.alloc(0)), reason: 'decode-failed' };
  }
  const found = readExifSummary(source);

  if (!isStrippable(mime)) {
    return { stripped: false, found, reason: 'not-strippable-format' };
  }

  const derivedRel = derivedPathFor(messageId, relPath);
  const absDest = join(mediaRoot, derivedRel);
  try {
    await mkdir(dirname(absDest), { recursive: true });
    const writer = mime === null ? null : writerFor(mime);
    if (writer) {
      const partial = `${absDest}.tmp`;
      await writer(source, partial);
      await rename(partial, absDest);
      return { stripped: true, derivedPath: derivedRel, found };
    }
    // `.rotate()` with no argument bakes the EXIF orientation into the pixels.
    // Re-encoding without `withMetadata()` is what drops EXIF, IPTC and XMP —
    // sharp keeps metadata only when explicitly asked to.
    // An animation is filtered block by block instead (CCB-S6-012): sharp would keep only
    // its first frame. One that cannot be read that way still gets the re-encode, a clean
    // still, and says so.
    let animated: ReturnType<typeof stripAnimation> = null;
    try {
      animated = stripAnimation(source);
    } catch (err) {
      log.warn(
        `Media strip: message ${messageId} is published as a still, its animation could not be ` +
          `read (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
    const out = animated?.out ?? (await openPicture(source, { failOn: 'none' }).rotate().toBuffer());
    // Written to a temporary name and renamed, so a crash midway cannot leave a
    // truncated derivative that would then be served as though it were complete.
    const tmp = `${absDest}.tmp`;
    await writeFile(tmp, out);
    await rename(tmp, absDest);
    // Before the path is recorded: the post is not ready until its way of playing is settled.
    if (
      animated &&
      tooLargeToPlay(animated.info, out.length) &&
      canBecomeVideo(animated.info, out.length)
    ) {
      await makeGifVideo(absDest, messageId);
    }
    return { stripped: true, derivedPath: derivedRel, found };
  } catch (err) {
    if (err instanceof Refusal) {
      log.warn(`Media: the file of message ${messageId} ${err.message}; it is not published.`);
      return { stripped: false, found, reason: 'refused', refused: err.message };
    }
    // Same redaction as the read failure above: the id, never the name-bearing path.
    log.warn(
      `Media strip: could not clean the original of message ${messageId} (${
        err instanceof Error ? err.message : String(err)
      }); the original will not be published.`,
    );
    return { stripped: false, found, reason: 'decode-failed' };
  }
}
