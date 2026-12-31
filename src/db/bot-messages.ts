/**
 * Writes for Cinderella's OWN messages (CCB-S3-007).
 *
 * Kept apart from `upsertMessage` on purpose. That function is the member-capture
 * write path, and it never sets `is_bot`; if the two shared one function, a change
 * to the member path could start marking member messages as hers, or an
 * ON CONFLICT update could blank a category and quietly unpublish her side of a
 * conversation. Two call sites, two functions, no shared mutation.
 *
 * Nothing here touches the `consent` table. Her publication is decided by the
 * operator's `archive` settings through the SQL views; consent stays what it was.
 */

import type { Queryable } from './pool.js';
import { wholeMarksOf } from '../members/name-marks.js';
import { escapeRegex } from '../archive/redact.js';
import type { ReplyCategory } from '../archive/settings.js';

/** A member named inside one of her messages. */
export interface BotMention {
  /**
   * The member the name refers to, or null when it could not be resolved — an
   * unidentifiable name is treated as NOT publishable, because there is no
   * consent to point at.
   */
  memberId: string | null;
  /** Exactly the text embedded in the message, so redaction can find it. */
  displayName: string;
}

export interface BotMessageRow {
  groupId: number;
  groupMsgId: number;
  sharedMsgId: string | null;
  /** The bot's own stable group-member id (never a sentinel string). */
  senderMemberId: string;
  senderDisplayName: string;
  /** ISO 8601 timestamp of the sent item. */
  sentAt: string;
  text: string;
  /** Null when no handler classified this reply — such a row never publishes. */
  category: ReplyCategory | null;
  /** The language she answered in, for the localised redaction placeholder. */
  lang: string;
  /**
   * The text as it should be INDEXED: every named member already replaced. Never
   * null for a bot row — it is the ONLY thing her messages are searched by, so a
   * null would silently make a reply unfindable (and migration 013 rejects it).
   */
  searchBody: string;
  mentions: readonly BotMention[];
  /** The member message this answers, when there is one (CCB-S3-009). */
  replyToId?: number | null;
  /**
   * The channel this announcement came from, for a `bridge` row (CCB-S5-043, D-215).
   *
   * WRITTEN HERE AND NOWHERE ELSE, which is the whole point: the origin used to live only
   * on `cinderella_bridge_forwards`, and that table is operational state a console action
   * cascades away, so clearing a channel record stripped a PUBLISHED item of its
   * provenance while it was still readable. On the record it is a claim about, nothing can
   * take it away.
   *
   * The `key` is what publication and filtering derive from, and it is stable across a
   * rename and a rejoin because it comes from the channel's link (`channelKeyFor`). The
   * `name` is what renders. Migration 062 makes a half-filled pair unrepresentable, and
   * refuses either on a row that is not a bridge row of hers.
   */
  bridgeChannelKey?: string | null;
  bridgeChannelName?: string | null;
  /** The shared id of the post an announcement leads with (CCB-S6-038): a reaction finds it. */
  channelPostRef?: string | null;
  /** The library track, for a `music` row that is a song (CCB-S6-004, migration 079). */
  musicTrackId?: number | null;
  /**
   * The lines of `text` the application appended, counted from 0 (CCB-S6-029, migration 093).
   * Known to whoever composed the text and to nobody later.
   */
  footLines?: readonly number[];
  rawJson: unknown;
}

/**
 * Records one of her messages. Idempotent on (group_id, group_msg_id) like the
 * member path, so a retry cannot produce a duplicate; mentions are replaced
 * wholesale rather than appended, so a retry cannot accumulate them either.
 *
 * CALL THIS INSIDE A TRANSACTION (see {@link recordBotReply}). The message row
 * and its mention rows must land together: a row that exists with its mentions
 * missing is indistinguishable from a reply that named nobody, and under the
 * default `redact` guard it would publish the name in the clear. The failure
 * mode of a half-written pair is a breach, not a gap.
 */
export async function insertBotMessage(db: Queryable, row: BotMessageRow): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO messages
       (group_id, group_msg_id, shared_msg_id, sender_member_id, sender_display_name,
        sent_at, type, text_body, links_text, raw_json,
        is_bot, bot_category, bot_lang, search_body, mentions_scanned, reply_to_id,
        bridge_channel_key, bridge_channel_name, music_track_id, foot_lines, channel_post_ref)
     VALUES ($1, $2, $3, $4, $5, $6, 'text', $7, NULL, $8::jsonb, TRUE, $9, $10, $11, TRUE, $12,
             $13, $14, $15, $16::int[], $17)
     ON CONFLICT (group_id, group_msg_id) DO NOTHING
     RETURNING id`,
    [
      row.groupId,
      row.groupMsgId,
      row.sharedMsgId,
      row.senderMemberId,
      row.senderDisplayName,
      row.sentAt,
      row.text,
      JSON.stringify(row.rawJson),
      row.category,
      row.lang,
      row.searchBody,
      row.replyToId ?? null,
      row.bridgeChannelKey ?? null,
      row.bridgeChannelName ?? null,
      row.musicTrackId ?? null,
      row.footLines && row.footLines.length > 0 ? [...row.footLines] : null,
      row.channelPostRef ?? null,
    ],
  );
  // DO NOTHING rather than DO UPDATE, deliberately: an UPDATE here could set
  // `is_bot` on a row that is already in the table, and `is_bot` is what makes
  // the derivation skip the consent check entirely. Nothing should be able to
  // turn a member's message into one of hers. A conflict therefore means the send
  // was already recorded, and the existing row — with its existing mentions — is
  // left exactly as it is.
  const first = rows[0];
  if (!first) {
    const { rows: existing } = await db.query<{ id: string }>(
      'SELECT id FROM messages WHERE group_id = $1 AND group_msg_id = $2',
      [row.groupId, row.groupMsgId],
    );
    const id = existing[0]?.id;
    if (id === undefined) throw new Error('insertBotMessage: no id returned');
    return Number(id);
  }
  const id = Number(first.id);

  for (const m of row.mentions) {
    if (!m.displayName) continue; // an empty name is not a mention (and would break redaction)
    await db.query(
      `INSERT INTO message_mentions (message_id, member_id, display_name, display_pattern)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [id, m.memberId, m.displayName, escapeRegex(m.displayName)],
    );
  }
  return id;
}

/**
 * An announcement that was changed in the group (CCB-S6-038): its archived row says the same
 * from then on. The formatting belonged to the old words and goes.
 */
export async function rewriteAnnouncement(
  db: Queryable,
  groupId: number,
  groupMsgId: number,
  text: string,
  footLines: readonly number[],
): Promise<void> {
  await db.query(
    `UPDATE messages
        SET text_body = $3, search_body = $3, foot_lines = $4::int[],
            raw_json = raw_json #- '{chatItem,formattedText}'
      WHERE group_id = $1 AND group_msg_id = $2 AND is_bot AND bot_category = 'bridge'`,
    [groupId, groupMsgId, text, footLines.length > 0 ? [...footLines] : null],
  );
}

/**
 * Resolves a display name typed by a member to the member id behind it, using the
 * archive's own record of who has posted under that name.
 *
 * Returns null when the name matches nobody OR more than one member. Both are
 * deliberate: the caller treats an unresolved mention as non-publishable, so an
 * ambiguous name is redacted rather than gambled on. A wrong resolution would
 * publish one member's name on the strength of another member's consent.
 */
export async function resolveMemberByDisplayName(
  db: Queryable,
  displayName: string,
): Promise<string | null> {
  const name = displayName.trim();
  if (!name) return null;
  const { rows } = await db.query<{ sender_member_id: string }>(
    `SELECT DISTINCT sender_member_id
       FROM messages
      WHERE is_bot = FALSE
        AND (lower(sender_display_name) = lower($1) OR sender_name_marks && $2::text[])
      LIMIT 2`,
    // Somebody whose name is only known by its fingerprint still makes a name ambiguous.
    [name, wholeMarksOf(name)],
  );
  return rows.length === 1 ? (rows[0]?.sender_member_id ?? null) : null;
}
