/**
 * Members' profile pictures in the public stream (CCB-S6-008, D-273).
 *
 * A picture is stored ONLY for a member whose consent names it (`consent.picture_consented_at`),
 * re-encoded small without metadata, and removed by /unpublish and by any undo of a consent
 * decision. Every read checks the consent again, so a stale row shows nothing.
 */

import { createHash, randomBytes } from 'node:crypto';
import { openPicture } from '../media/picture.js';
import type { Queryable } from './pool.js';
import { memberTerms } from './terms.js';

const SIZE = 96;
const MAX_URI = 400_000;
/** Raster formats only: an SVG handed to the image library would be rendered. */
const DATA_URI = /^data:image\/(?:jpe?g|png|webp);base64,([A-Za-z0-9+/=]+)$/;

/** A released post whose author said their name and picture go with it. */
const RELEASED_WITH_PICTURE = `EXISTS (SELECT 1 FROM publication_requests q
  WHERE q.message_id = m.id AND q.kind = 'single' AND q.state = 'approved'
    AND q.with_name AND q.with_picture)`;

const CONSENTED = 'c.revoked_at IS NULL AND c.approved_at IS NOT NULL AND c.picture_consented_at IS NOT NULL';

export async function hasPictureConsent(db: Queryable, memberId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM consent c WHERE c.member_id = $1 AND ${CONSENTED}`,
    [memberId],
  );
  return rows.length > 0;
}

/** Records that the member said yes to a question naming the picture. Needs an active consent. */
export async function grantPictureConsent(
  db: Queryable,
  memberId: string,
  at: string,
): Promise<void> {
  await db.query(
    'UPDATE consent SET picture_consented_at = $2 WHERE member_id = $1 AND revoked_at IS NULL',
    [memberId, at],
  );
}

/** A member who publishes said no to a question that named their picture. They are not asked again. */
export async function notePictureDeclined(db: Queryable, memberId: string): Promise<void> {
  await db.query(
    `UPDATE consent SET picture_asked_at = now()
      WHERE member_id = $1 AND revoked_at IS NULL AND approved_at IS NOT NULL
        AND picture_consented_at IS NULL`,
    [memberId],
  );
}

/**
 * Takes the one notice for a member who publishes, was never asked about their picture, and whose
 * post is public. True once. It gives no permission and nothing here can (CCB-S6-056).
 */
export async function claimPictureHint(
  db: Queryable,
  memberId: string,
  groupId: number,
  groupMsgId: number,
): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE consent c SET picture_asked_at = now()
      WHERE c.member_id = $1 AND c.revoked_at IS NULL AND c.approved_at IS NOT NULL
        AND c.picture_consented_at IS NULL AND c.picture_asked_at IS NULL
        AND EXISTS (SELECT 1 FROM published_messages m
                     WHERE m.group_id = $2 AND m.group_msg_id = $3 AND m.sender_member_id = c.member_id
                       AND m.sent_at >= c.opted_in_at)
      RETURNING c.member_id`,
    [memberId, groupId, groupMsgId],
  );
  return rows.length > 0;
}

/** It could not be delivered: the next post tries again. */
export async function releasePictureHint(db: Queryable, memberId: string): Promise<void> {
  await db.query('UPDATE consent SET picture_asked_at = NULL WHERE member_id = $1', [memberId]);
}

export async function removeMemberPicture(db: Queryable, memberId: string): Promise<void> {
  await db.query('DELETE FROM member_pictures WHERE member_id = $1', [memberId]);
}

/** Takes the picture and the permission back, leaving the consent for words as it is. */
export async function withdrawPictureConsent(db: Queryable, memberId: string): Promise<void> {
  await removeMemberPicture(db, memberId);
  await db.query('UPDATE consent SET picture_consented_at = NULL, extras_declared = NULL WHERE member_id = $1', [memberId]);
}

/**
 * What a member's profile picture is NOW, as their latest message showed it. Stores nothing
 * without the consent for it; a member who removed their picture has it removed here too.
 */
export async function noteMemberPicture(
  db: Queryable,
  memberId: string,
  dataUri: string | undefined,
): Promise<void> {
  if (!(await hasPictureConsent(db, memberId))) return;
  // A new picture is something new of theirs (CCB-S6-071). One they removed goes all the same.
  if (readPicture(dataUri) !== null && (await memberTerms(db, memberId))?.pausedFrom) return;
  await storePicture(db, memberId, dataUri);
}

/**
 * The picture that goes with one released post (CCB-S6-023). It shows only under that post:
 * every read checks the release or the standing consent again.
 */
export async function releaseMemberPicture(
  db: Queryable,
  memberId: string,
  dataUri: string,
): Promise<void> {
  await storePicture(db, memberId, dataUri);
}

/** The bytes of a profile picture as SimpleX carries it, and what tells it from another. */
export function readPicture(dataUri: string | undefined): { bytes: Buffer; sha: string } | null {
  const base64 =
    dataUri !== undefined && dataUri.length <= MAX_URI ? DATA_URI.exec(dataUri)?.[1] : undefined;
  if (base64 === undefined) return null;
  return { bytes: Buffer.from(base64, 'base64'), sha: createHash('sha256').update(base64).digest('hex') };
}

/** Drawn anew and small, so that nothing but the picture itself is left. */
export async function cleanPicture(bytes: Buffer): Promise<Buffer> {
  return openPicture(bytes, { pixels: 16_000_000 })
    .rotate()
    .resize(SIZE, SIZE, { fit: 'cover' })
    .jpeg({ quality: 82 })
    .toBuffer();
}

async function storePicture(
  db: Queryable,
  memberId: string,
  dataUri: string | undefined,
): Promise<void> {
  const read = readPicture(dataUri);
  if (read === null) {
    await removeMemberPicture(db, memberId);
    return;
  }
  const { sha } = read;
  const same = await db.query(
    'SELECT 1 FROM member_pictures WHERE member_id = $1 AND source_sha = $2',
    [memberId, sha],
  );
  if (same.rows.length > 0) return;
  const picture = await cleanPicture(read.bytes);
  await db.query(
    `INSERT INTO member_pictures (member_id, public_id, picture, source_sha)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (member_id) DO UPDATE SET
       picture = EXCLUDED.picture, source_sha = EXCLUDED.source_sha, updated_at = now()`,
    [memberId, randomBytes(16).toString('hex'), picture, sha],
  );
}

/** Which of these published items may carry their sender's picture: item id to address. */
export async function memberPictureIds(
  db: Queryable,
  itemIds: readonly number[],
): Promise<Map<number, string>> {
  if (itemIds.length === 0) return new Map();
  const { rows } = await db.query<{ id: string | number; public_id: string }>(
    `SELECT m.id, mp.public_id
       FROM published_messages m
       JOIN member_pictures mp ON mp.member_id = m.sender_member_id
      WHERE m.id = ANY($1::bigint[])
        AND (${RELEASED_WITH_PICTURE} OR EXISTS (SELECT 1 FROM consent c
             WHERE c.member_id = mp.member_id AND ${CONSENTED}))`,
    [[...itemIds]],
  );
  return new Map(rows.map((r) => [Number(r.id), r.public_id]));
}

/**
 * The bytes behind one address, only while that member has something published in the groups
 * this stream shows (none named means every group).
 */
export async function getMemberPicture(
  db: Queryable,
  publicId: string,
  groups: readonly number[],
): Promise<Buffer | null> {
  if (!/^[0-9a-f]{32}$/.test(publicId)) return null;
  const params: unknown[] = [publicId];
  let inGroups = '';
  if (groups.length > 0) {
    params.push([...groups]);
    inGroups = ' AND m.group_id = ANY($2::bigint[])';
  }
  const { rows } = await db.query<{ picture: Uint8Array }>(
    `SELECT mp.picture
       FROM member_pictures mp
      WHERE mp.public_id = $1
        AND EXISTS (SELECT 1 FROM published_messages m
                     WHERE m.sender_member_id = mp.member_id${inGroups}
                       AND (${RELEASED_WITH_PICTURE} OR EXISTS (SELECT 1 FROM consent c
                            WHERE c.member_id = mp.member_id AND ${CONSENTED})))`,
    params,
  );
  return rows[0] ? Buffer.from(rows[0].picture) : null;
}
