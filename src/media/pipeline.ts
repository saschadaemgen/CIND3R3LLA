/**
 * The one place a stripped derivative is produced and recorded (CCB-S3-011 §1).
 *
 * Both callers go through here — the capture path, which strips as soon as a file
 * lands, and the remediation script, which strips what was captured before this
 * existed. One function, so the two can never disagree about what "stripped"
 * means or about what gets written down.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { log } from '../log.js';
import { animationOf, tooLargeToPlay } from './animation.js';
import { canBecomeVideo, hasGifVideo, makeGifVideo } from './gif-video.js';
import { isQuarantined } from '../db/holds.js';
import type { Queryable } from '../db/pool.js';
import { isStrippable, stripToDerivative } from './strip.js';
import { sweepCleanScratch } from './video-clean.js';
import { recordMediaFailure } from './failures.js';
import type { ExifSummary } from './exif.js';

/**
 * Ensures a servable derivative exists for one message, generating it on demand.
 *
 * Called from the public media route when the derivative is missing
 * (CCB-S3-011 Addendum A). Without this, ANY transient fault in generation — a
 * permission, a full disk, a crash mid-write — became permanent invisibility for
 * that image, because nothing ever tried again.
 *
 * It stays FAIL-CLOSED: it returns null when stripping cannot be performed, and
 * the caller serves nothing. Self-healing means retrying the strip, never
 * falling back to the unstripped original.
 */
export function ensureDerivative(
  db: Queryable,
  mediaRoot: string,
  messageId: number,
  relPath: string,
  mime: string | null,
): Promise<string | null> {
  // A player asks for one video in several pieces at once. They wait for ONE copy (D-288).
  const key = `${mediaRoot}|${String(messageId)}`;
  const running = making.get(key);
  if (running) return running;
  const job = makeDerivative(db, mediaRoot, messageId, relPath, mime).finally(() => making.delete(key));
  making.set(key, job);
  return job;
}

const making = new Map<string, Promise<string | null>>();

async function makeDerivative(
  db: Queryable,
  mediaRoot: string,
  messageId: number,
  relPath: string,
  mime: string | null,
): Promise<string | null> {
  try {
    const out = await stripAndRecord(db, mediaRoot, messageId, relPath, mime);
    if (out.stripped) {
      log.info(`Media: generated a missing derivative for message ${messageId} on demand.`);
      const { rows } = await db.query<{ media_derived_path: string | null }>(
        'SELECT media_derived_path FROM messages WHERE id = $1',
        [messageId],
      );
      return rows[0]?.media_derived_path ?? null;
    }
    // A file that is withheld for good has been reported with its reason already.
    if (out.skipped === null) {
      recordMediaFailure({
        messageId,
        reason: 'no-derivative',
        detail: 'stripping produced no derivative; the file is withheld',
      });
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    recordMediaFailure({ messageId, reason: 'strip-failed', detail: detail.slice(0, 160) });
    log.warn(`Media: on-demand strip failed for message ${messageId} (${detail}).`);
  }
  return null;
}

/**
 * Boot check (CCB-S3-011 Addendum A): has every published file, and every voice message and
 * document held, been cleaned or refused? And what is published and withheld, the operator
 * is told again, because the list of failures does not outlive a restart.
 *
 * The fail-closed gate turns any generation fault into an invisible image, so
 * the operator has to be told at startup rather than finding out from an empty
 * stream. It tries to heal what it finds, because the commonest cause is
 * transient, and reports whatever it could not.
 */
export async function checkPublishedMedia(
  db: Queryable,
  mediaRoot: string,
): Promise<{ checked: number; healed: number; broken: number; withheld: number }> {
  const left = await sweepCleanScratch();
  if (left > 0) log.warn(`Media: removed ${String(left)} plain copies an interrupted cleaning left behind.`);
  const { rows } = await db.query<{
    id: string;
    media_path: string;
    media_mime: string | null;
  }>(
    `SELECT m.id::text, m.media_path, m.media_mime
       FROM messages m
      WHERE m.media_path IS NOT NULL
        AND m.media_derived_path IS NULL
        AND m.media_strip_skipped IS NULL
        AND (m.type::text IN ('voice', 'file')
             OR m.id IN (SELECT id FROM published_messages))`,
  );
  let healed = 0;
  let broken = 0;
  for (const r of rows) {
    const made = await ensureDerivative(db, mediaRoot, Number(r.id), r.media_path, r.media_mime);
    if (made) healed++;
    else broken++;
  }
  const refused = await db.query<{ id: string; media_strip_skipped: string }>(
    `SELECT id::text, media_strip_skipped
       FROM published_messages
      WHERE media_path IS NOT NULL AND media_strip_skipped IS NOT NULL`,
  );
  for (const r of refused.rows) {
    recordMediaFailure({ messageId: Number(r.id), reason: 'withheld', detail: r.media_strip_skipped });
  }
  // One that was refused for what it is counts as withheld, not as a fault.
  const marked = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM messages
      WHERE id = ANY($1::bigint[]) AND media_strip_skipped IS NOT NULL`,
    [rows.map((r) => Number(r.id))],
  );
  broken -= marked.rows[0]?.n ?? 0;
  await makeMissingGifVideos(db, mediaRoot);
  return { checked: rows.length, healed, broken, withheld: refused.rows.length };
}

/** Large GIFs published before they were turned into videos (CCB-S6-014). */
async function makeMissingGifVideos(db: Queryable, mediaRoot: string): Promise<void> {
  const { rows } = await db.query<{ id: string; media_derived_path: string }>(
    `SELECT m.id::text, m.media_derived_path
       FROM messages m JOIN published_messages p ON p.id = m.id
      WHERE m.media_derived_path ILIKE '%.gif'`,
  );
  for (const r of rows) {
    const file = join(mediaRoot, r.media_derived_path);
    try {
      if (await hasGifVideo(file)) continue;
      const bytes = await readFile(file);
      const info = animationOf(bytes);
      if (info && tooLargeToPlay(info, bytes.length) && canBecomeVideo(info, bytes.length)) {
        await makeGifVideo(file, Number(r.id));
      }
    } catch (err) {
      log.warn(
        `Media: could not check the animation of message ${r.id} (${
          (err as NodeJS.ErrnoException).code ?? 'unreadable'
        }).`,
      );
    }
  }
}

/** Resolves a captured (group, item) to its archive row id. */
export async function messageIdFor(
  db: Queryable,
  groupId: number,
  groupMsgId: number,
): Promise<number | null> {
  const { rows } = await db.query<{ id: string }>(
    'SELECT id FROM messages WHERE group_id = $1 AND group_msg_id = $2',
    [groupId, groupMsgId],
  );
  const id = rows[0]?.id;
  return id === undefined ? null : Number(id);
}

/** Only the flags — never a coordinate, a serial, or a name. */
function foundFlags(f: ExifSummary): Record<string, boolean> {
  return {
    exif: f.hasExif,
    gps: f.hasGps,
    camera: f.hasCamera,
    serial: f.hasSerial,
    owner: f.hasOwner,
    timestamp: f.hasTimestamp,
    software: f.hasSoftware,
    xmp: f.hasXmp,
    iptc: f.hasIptc,
    containerTags: f.hasContainerTags,
  };
}

export interface StripRecord {
  stripped: boolean;
  hadMetadata: boolean;
  hadGps: boolean;
  skipped: string | null;
}

/**
 * Strips one message's media and records the outcome.
 *
 * The serving gate serves a derivative and nothing else, so a file without one is not
 * published. A file that is refused for what it is carries the reason in
 * `media_strip_skipped` and is not tried again; a fault leaves it NULL and is (D-298).
 */
export async function stripAndRecord(
  db: Queryable,
  mediaRoot: string,
  messageId: number,
  relPath: string,
  mime: string | null,
): Promise<StripRecord> {
  // QUARANTINED ITEMS NEVER GET A DERIVATIVE (CCB-S3-012 §4). "No preview,
  // thumbnail or derivative generated for a quarantined item, ever."
  //
  // Checked HERE rather than only at the call sites because this is the single
  // funnel every derivative producer goes through: capture, the boot check, the
  // public heal path, and the remediation script. A gate at any one caller would
  // leave the others open, and the heal path in particular runs on a public
  // request, which is exactly when it must not fire.
  //
  // Screening is asynchronous, so a match can land after capture already made a
  // derivative. That case is covered separately: quarantining MOVES every file the
  // message owns, the derivative included, out of the served tree.
  if (await isQuarantined(db, messageId)) {
    log.warn(`Media: refusing to derive a preview for quarantined message ${messageId}.`);
    return { stripped: false, hadMetadata: false, hadGps: false, skipped: 'quarantined' };
  }
  const result = await stripToDerivative(mediaRoot, relPath, messageId, mime);
  const hadMetadata =
    result.found.hasExif ||
    result.found.hasXmp ||
    result.found.hasIptc ||
    result.found.hasContainerTags;

  const skipped = result.stripped
    ? null
    : result.reason === 'refused'
      ? (result.refused ?? 'cannot be cleaned')
      : isStrippable(mime)
        ? // A strippable format that would not strip is a fault, not a policy. It
          // stays unpublishable until someone looks at it.
          null
        : 'is of a format that cannot be cleaned';

  await db.query(
    `UPDATE messages
        SET media_derived_path  = $2,
            media_meta_found    = $3::jsonb,
            media_strip_skipped = $4
      WHERE id = $1`,
    [messageId, result.derivedPath ?? null, JSON.stringify(foundFlags(result.found)), skipped],
  );

  if (skipped !== null) {
    recordMediaFailure({ messageId, reason: 'withheld', detail: skipped });
  } else if (!result.stripped) {
    // A strippable format that would not strip is a FAULT, not a policy, and the
    // gate will withhold it. Say so where the operator can see it.
    recordMediaFailure({
      messageId,
      reason: 'strip-failed',
      detail: result.reason ?? 'unknown',
    });
  }

  if (result.found.hasGps) {
    // Worth a line of its own: this is the disclosure the feature exists to
    // prevent, and the operator should be able to see that it happened.
    log.warn(`Media: message ${messageId} carried GPS coordinates; the published copy does not.`);
  }
  return {
    stripped: result.stripped,
    hadMetadata,
    hadGps: result.found.hasGps,
    skipped,
  };
}
