/**
 * Write operations for the `messages` and `links` tables. All functions take a
 * `Queryable` so they run against the pool, a transaction client, or a test
 * engine interchangeably.
 */

import type { Queryable } from './pool.js';
import type { CapturedType } from '../capture/message.js';
import type { ChatItemId } from './ids.js';

export interface MessageRow {
  groupId: number;
  groupMsgId: number;
  sharedMsgId: string | null;
  senderMemberId: string;
  senderDisplayName: string;
  /** ISO 8601 timestamp. */
  sentAt: string;
  type: CapturedType;
  textBody: string | null;
  linksText: string | null;
  rawJson: unknown;
  memberCategory?: string | null;
}

export interface LinkInput {
  url: string;
  title: string | null;
  description: string | null;
}

export interface MediaInput {
  mediaPath: string;
  mediaMime: string;
  mediaSize: number;
}

/**
 * Inserts (or updates on re-delivery) a captured message. Idempotent on
 * (group_id, group_msg_id). Returns the message row id.
 *
 * Media columns are intentionally left untouched here — the file is downloaded
 * asynchronously and set later via {@link updateMedia}.
 */
export async function upsertMessage(db: Queryable, row: MessageRow): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO messages
       (group_id, group_msg_id, shared_msg_id, sender_member_id, sender_display_name,
        sent_at, type, text_body, links_text, raw_json, member_category)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)
     ON CONFLICT (group_id, group_msg_id) DO UPDATE SET
       shared_msg_id       = EXCLUDED.shared_msg_id,
       sender_member_id    = EXCLUDED.sender_member_id,
       sender_display_name = EXCLUDED.sender_display_name,
       sent_at             = EXCLUDED.sent_at,
       type                = EXCLUDED.type,
       text_body           = EXCLUDED.text_body,
       links_text          = EXCLUDED.links_text,
       raw_json            = EXCLUDED.raw_json,
       -- A RE-CAPTURE UN-TOMBSTONES THE ROW (CCB-S5-054, D-241). The row is the same chat
       -- item, so (group_id, group_msg_id) conflicts and this UPDATE runs; without
       -- clearing the mark it would write content onto a row still stamped as swept, which
       -- the 070 CHECK refuses - turning an edit or a re-delivery into an exception on the
       -- CAPTURE path, where D-190 says we fail TOWARDS capturing.
       -- Reviving it is also the honest answer rather than a workaround: the content is
       -- genuinely here again, and tonight's pass takes it again on the same terms, because
       -- sent_at is unchanged and the sender still consented to nothing.
       content_swept_at    = NULL
     RETURNING id`,
    [
      row.groupId,
      row.groupMsgId,
      row.sharedMsgId,
      row.senderMemberId,
      row.senderDisplayName,
      row.sentAt,
      row.type,
      row.textBody,
      row.linksText,
      JSON.stringify(row.rawJson),
      // Only on the first write: a later edit keeps what the message was found to be.
      row.memberCategory ?? null,
    ],
  );
  const first = rows[0];
  if (!first) throw new Error('upsertMessage: no id returned');
  return Number(first.id);
}

/**
 * Records what kind of instruction a member's message was (CCB-S3-009).
 * Separate from the insert because classification happens after the dialogue has
 * run, and the row must exist before she can answer it.
 */
export async function setMemberCategory(
  db: Queryable,
  groupId: number,
  groupMsgId: number,
  category: string | null,
): Promise<void> {
  await db.query(
    'UPDATE messages SET member_category = $3 WHERE group_id = $1 AND group_msg_id = $2',
    [groupId, groupMsgId, category],
  );
}

/** Replaces the links for a message (delete-then-insert). */
export async function replaceLinks(
  db: Queryable,
  messageId: number,
  links: readonly LinkInput[],
): Promise<void> {
  await db.query('DELETE FROM links WHERE message_id = $1', [messageId]);
  for (const link of links) {
    await db.query(
      `INSERT INTO links (message_id, url, title, preview_description)
       VALUES ($1, $2, $3, $4)`,
      [messageId, link.url, link.title, link.description],
    );
  }
}

/**
 * Marks messages deleted IN-GROUP (a SimpleX deletion event). Sets the
 * `group_deleted` flag, which the admin console can never clear — so a member's
 * in-group deletion can never be undone into publication (briefing §5/§10).
 * Idempotent. Returns the number of rows flipped.
 */
export async function markDeleted(
  db: Queryable,
  groupId: number,
  groupMsgIds: readonly number[],
): Promise<number> {
  if (groupMsgIds.length === 0) return 0;
  const { rowCount } = await db.query(
    `UPDATE messages
       SET group_deleted = TRUE
     WHERE group_id = $1 AND group_msg_id = ANY($2::bigint[])`,
    [groupId, [...groupMsgIds]],
  );
  return rowCount ?? 0;
}

/**
 * Records the media path/mime/size once a file has been received and stored.
 * Returns the number of rows updated (0 => the message row is missing, i.e. the
 * stored media would be orphaned).
 */
export async function updateMedia(
  db: Queryable,
  groupId: number,
  groupMsgId: number,
  media: MediaInput,
): Promise<number> {
  const { rowCount } = await db.query(
    // THE SAME REVIVAL AS THE CAPTURE WRITE (CCB-S5-054, D-241). The bytes are downloaded
    // and encrypted into MEDIA_ROOT before this runs, so a file that lands after its row was
    // swept would otherwise write a path onto a tombstone and be refused by the 070 CHECK -
    // leaving the bytes on disk with nothing pointing at them, which is the one media state
    // that cannot be repaired by retrying. Clearing the mark makes the row own its file
    // again, and tonight's pass removes both together.
    `UPDATE messages
       SET media_path = $3, media_mime = $4, media_size = $5, media_error = NULL,
           content_swept_at = NULL
     WHERE group_id = $1 AND group_msg_id = $2`,
    [groupId, groupMsgId, media.mediaPath, media.mediaMime, media.mediaSize],
  );
  return rowCount ?? 0;
}

/**
 * On startup, flags media-type messages whose file was never received (no path,
 * no recorded error) as interrupted, so the dashboard surfaces them. Any receipt
 * in-flight when the process last stopped is gone; XFTP relays may still have the
 * file (~48h), but the operator needs to know it wasn't captured. Returns the
 * number of rows flagged.
 */
export async function markInterruptedMediaReceipts(db: Queryable): Promise<number> {
  const { rowCount } = await db.query(
    // A TOMBSTONE IS NOT AN INTERRUPTED RECEIPT (CCB-S5-054, D-241). This reads "no path and
    // no error" as "the file never arrived", which is exactly what a retention sweep leaves
    // behind on purpose. Without this clause every restart stamped a fabricated fault across
    // the whole swept archive, and the fault then rode into the dashboard's failed-receipts
    // count. The sweep changed what these rows ARE; the things that describe them have to be
    // told (D-205).
    `UPDATE messages
       SET media_error = 'receipt interrupted (process restart) — not captured'
     WHERE type IN ('image', 'video', 'voice', 'file')
       AND media_path IS NULL
       AND media_error IS NULL
       AND content_swept_at IS NULL
       AND deleted = FALSE
       AND group_deleted = FALSE`,
  );
  return rowCount ?? 0;
}

/** Records a failed file receipt so the dashboard can surface it (§10.2). */
export async function recordMediaError(
  db: Queryable,
  groupId: number,
  groupMsgId: number,
  error: string,
): Promise<void> {
  await db.query(
    `UPDATE messages SET media_error = $3
     WHERE group_id = $1 AND group_msg_id = $2 AND media_path IS NULL`,
    [groupId, groupMsgId, error.slice(0, 500)],
  );
}

export type ModerationState = 'none' | 'pending' | 'approved' | 'rejected';

/**
 * Manual moderation (admin takedown/restore). 'rejected' removes the message
 * from the published set via the publish views. Returns true only if the value
 * ACTUALLY changed — the `IS DISTINCT FROM` guard means an idempotent re-apply
 * (double-submit, stale page) reports no change, so the caller neither writes a
 * spurious audit row nor shows a success banner. (A plain UPDATE ... WHERE id
 * matches the row and returns rowCount=1 even when the value is unchanged.)
 */
export async function setModerationState(
  db: Queryable,
  messageId: number,
  state: ModerationState,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE messages SET moderation_state = $2::moderation_state
     WHERE id = $1 AND moderation_state IS DISTINCT FROM $2::moderation_state`,
    [messageId, state],
  );
  return (rowCount ?? 0) > 0;
}

/** Admin "mark deleted" by message row id. Returns true only if it changed. */
export async function setDeletedById(
  db: Queryable,
  messageId: number,
  deleted: boolean,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE messages SET deleted = $2 WHERE id = $1 AND deleted IS DISTINCT FROM $2`,
    [messageId, deleted],
  );
  return (rowCount ?? 0) > 0;
}

/**
 * The recent group thread, for her conversational memory (CCB-S4-044, D-147).
 *
 * ── WHAT IS EXCLUDED, AND WHY EACH ONE ───────────────────────────────────────
 *
 * DESTROYED messages need no clause at all, and that is worth stating rather than leaving
 * to be noticed: destruction is a physical `DELETE FROM messages` (`src/archive/destroy.ts`),
 * so a destroyed message cannot be selected because the row is gone. The clause that IS
 * needed is `pending_destructions`: when an evidence hold defers a destruction the row is
 * still here with its text, and the member has already asked to be erased. The hold defers
 * the erasure, never the intent.
 *
 * DELETED, both kinds. `group_deleted` means the member removed it from the room and every
 * other client dropped it; putting it back in her context is a deletion that did not happen.
 * `deleted` is the operator's mark and is honoured for the same reason.
 *
 * REJECTED by moderation. Not published, and not fed to the model either.
 *
 * REVOKED members, which is the one that was a judgement call rather than an obvious
 * exclusion. See the console copy: a revocation is the strongest signal a member can send
 * about their own words, and honouring it in one place and not another is how a "no" stops
 * meaning anything. The cost is real and is stated: she can still see that member's CURRENT
 * message, because that is not history, so she can answer them; she cannot recall their
 * earlier lines.
 *
 * HER OWN replies are INCLUDED (`is_bot`), because following her own thread is half of what
 * this is for.
 *
 * ── WHY THE TEXT COMES FROM TWO COLUMNS ──────────────────────────────────────
 *
 * Her rows carry their text in `search_body` and members' rows in `text_body`, a split
 * migration 013 introduced so a bot row indexes only what it is allowed to. A single
 * `text_body` read would have returned her side of every conversation as blank.
 *
 * Oldest first, because that is a transcript. The LIMIT applies to the newest, which is why
 * the ordering is reversed in the subquery and restored outside it.
 */
export interface GroupHistoryRow {
  memberId: string;
  displayName: string;
  fromBot: boolean;
  sentAt: string;
  text: string;
  /** Said to her, or said by her in answer to somebody (CCB-S6-066). */
  withHer: boolean;
  /** The number the chat gave it. */
  itemId: number;
}

/**
 * May the words of a message somebody replied to be shown to her (CCB-S6-041)?
 *
 * They came with the reply, so nothing here fetches them. This asks what the history asks: not
 * deleted, not rejected, not waiting to be destroyed, and not by somebody who withdrew. A member
 * replying to their own message may always point at it, unless it is gone. A message the archive
 * does not hold is allowed: it was said here, and nobody took it back.
 */
export async function repliedToMayBeShown(
  db: Queryable,
  quoted: { groupId: number; itemId?: number | undefined; memberId?: string | undefined; askedBy: string },
): Promise<{ allowed: boolean; displayName: string | null; withHer?: boolean; at?: number }> {
  const { rows } = await db.query<{ gone: boolean; who: string; name: string; with_her: boolean; at: string | Date }>(
    `SELECT (m.deleted OR m.group_deleted OR m.moderation_state = 'rejected'
             OR EXISTS (SELECT 1 FROM pending_destructions pd WHERE pd.message_id = m.id)) AS gone,
            m.sender_member_id AS who, m.sender_display_name AS name, m.sent_at AS at,
            CASE WHEN m.is_bot THEN m.reply_to_id IS NOT NULL
                 ELSE EXISTS (SELECT 1 FROM messages a WHERE a.reply_to_id = m.id AND a.is_bot) END AS with_her
       FROM messages m
      WHERE m.group_id = $1 AND m.group_msg_id = $2::BIGINT`,
    [quoted.groupId, quoted.itemId ?? null],
  );
  const held = rows[0];
  if (held?.gone === true) return { allowed: false, displayName: null };
  const writer = held?.who ?? quoted.memberId;
  if (writer !== undefined && writer !== quoted.askedBy) {
    const withdrew = await db.query(
      'SELECT 1 FROM consent WHERE member_id = $1 AND revoked_at IS NOT NULL LIMIT 1',
      [writer],
    );
    if (withdrew.rows.length > 0) return { allowed: false, displayName: null };
  }
  return { allowed: true, displayName: held?.name || null, ...(held ? { withHer: held.with_her, at: new Date(held.at).getTime() } : {}) };
}

/** The question one of her messages answered, and when she answered it, or null (CCB-S6-041). */
export async function questionBehind(
  db: Queryable,
  groupId: number,
  itemId: number,
): Promise<{ asked: string; answeredAt: Date } | null> {
  const { rows } = await db.query<{ body: string | null; at: string | Date }>(
    `SELECT q.text_body AS body, b.sent_at AS at
       FROM messages b JOIN messages q ON q.id = b.reply_to_id
      WHERE b.group_id = $1 AND b.group_msg_id = $2::BIGINT AND b.is_bot AND NOT q.is_bot
        AND q.deleted = FALSE AND q.group_deleted = FALSE AND q.moderation_state <> 'rejected'
        AND NOT EXISTS (SELECT 1 FROM pending_destructions pd WHERE pd.message_id = q.id)
        AND NOT EXISTS (SELECT 1 FROM consent c WHERE c.member_id = q.sender_member_id AND c.revoked_at IS NOT NULL)`,
    [groupId, itemId],
  );
  const body = rows[0]?.body?.trim() ?? '';
  return body === '' || !rows[0] ? null : { asked: body, answeredAt: new Date(rows[0].at) };
}

export async function listGroupHistory(
  db: Queryable,
  groupId: number,
  /** `untilIso`: only what had been said by then, for a message that arrived late (CCB-S6-050). */
  /** `forMember`: whose own serious messages may be among them (CCB-S6-068). Nobody else's are. */
  opts: { limit: number; sinceIso: string; untilIso?: string | undefined; beforeChatItemId?: ChatItemId; forMember?: string },
): Promise<GroupHistoryRow[]> {
  if (opts.limit <= 0) return [];

  const { rows } = await db.query<{
    sender_member_id: string;
    sender_display_name: string;
    is_bot: boolean;
    sent_at: string;
    body: string | null;
    with_her: boolean;
    item_id: string | number;
  }>(
    `SELECT * FROM (
       SELECT m.id, m.group_msg_id AS item_id, m.sender_member_id, m.sender_display_name, m.is_bot, m.sent_at,
              -- Said to her: she answered it. Said by her to somebody: it is such an answer.
              CASE WHEN m.is_bot THEN m.reply_to_id IS NOT NULL
                   ELSE EXISTS (SELECT 1 FROM messages a WHERE a.reply_to_id = m.id AND a.is_bot) END AS with_her,
              CASE WHEN m.is_bot THEN m.search_body ELSE m.text_body END AS body
         FROM messages m
        WHERE m.group_id = $1
          AND m.sent_at >= $2
          AND ($5::timestamptz IS NULL OR m.sent_at <= $5::timestamptz)
          -- THE CHAT-ITEM ID, AGAINST THE CHAT-ITEM COLUMN (D-258). This compared the
          -- caller's itemId to m.id, the archive's own primary key: two unrelated
          -- sequences, both plain numbers, so the guard either never fired or removed
          -- real history depending on which sequence was ahead in that group. Both ids
          -- are branded now, so it cannot be got wrong again without failing to compile.
          AND ($3::BIGINT IS NULL OR m.group_msg_id < $3::BIGINT)
          AND m.deleted = FALSE
          AND m.group_deleted = FALSE
          AND m.moderation_state <> 'rejected'
          AND (COALESCE(m.member_category, m.bot_category, '') <> 'private'
               OR m.sender_member_id = $6
               OR EXISTS (SELECT 1 FROM messages q WHERE q.id = m.reply_to_id AND q.sender_member_id = $6))
          AND NOT EXISTS (
                SELECT 1 FROM pending_destructions pd WHERE pd.message_id = m.id
              )
          AND NOT EXISTS (
                SELECT 1 FROM consent c
                 WHERE c.member_id = m.sender_member_id
                   AND c.revoked_at IS NOT NULL
              )
        ORDER BY m.sent_at DESC, m.id DESC
        LIMIT $4
     ) recent
     -- By when it was SENT, never by when it arrived; two of one moment in the order they came.
     ORDER BY recent.sent_at ASC, recent.id ASC`,
    [groupId, opts.sinceIso, opts.beforeChatItemId ?? null, opts.limit, opts.untilIso ?? null, opts.forMember ?? null],
  );

  return rows
    .filter((row) => (row.body ?? '').trim() !== '')
    .map((row) => ({
      memberId: row.sender_member_id,
      displayName: row.sender_display_name,
      fromBot: row.is_bot,
      sentAt: new Date(row.sent_at).toISOString(),
      text: (row.body ?? '').trim(),
      withHer: row.with_her,
      itemId: Number(row.item_id),
    }));
}
