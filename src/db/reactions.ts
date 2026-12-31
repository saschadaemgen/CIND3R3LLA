/**
 * Reactions under published posts (CCB-S6-013, D-278).
 *
 * Only those of members whose consent names reactions, given from that moment on. For anybody
 * else no statement here writes a row, and nothing is logged. Pages read numbers only, from the
 * `message_reaction_totals` view.
 */

import type { Queryable } from './pool.js';

/** The eight SimpleX reactions, in the order they are shown. */
export const REACTIONS = ['👍', '👎', '😀', '😂', '😢', '❤', '🚀', '✅'] as const;
export type Reaction = (typeof REACTIONS)[number];

export interface ReactionCount {
  reaction: Reaction;
  total: number;
}

/** One of the eight, without the variation selector some apps add, or null. */
export function knownReaction(reaction: { type: string; emoji?: string }): Reaction | null {
  const emoji = reaction.type === 'emoji' ? reaction.emoji?.replace(/\uFE0F/g, '') : undefined;
  return REACTIONS.find((r) => r === emoji) ?? null;
}

export interface MemberReaction {
  groupId: number;
  groupMsgId: number;
  memberId: string;
  reaction: Reaction;
  /** When it was given (ISO 8601). */
  at: string;
  added: boolean;
  /** How to reach the member privately, as this bot knows them. */
  groupMemberId?: number | undefined;
  contactId?: number | undefined;
}

/**
 * What was reacted to: the message, and where it is her announcement of a channel post, that
 * post too (CCB-S6-038). A stream shows the post once, so whoever reacts to two repeats of it
 * counts once.
 */
const REACTED = `SELECT x.id, x.group_id FROM messages x WHERE x.group_id = $1 AND x.group_msg_id = $2
      UNION
     SELECT t.id, t.group_id FROM messages a
       JOIN messages t ON t.channel_post AND t.bridge_channel_key = a.bridge_channel_key
        AND t.channel_post_ref = a.channel_post_ref
      WHERE a.group_id = $1 AND a.group_msg_id = $2 AND NOT a.channel_post`;

/**
 * A reaction given or taken back in the group. It is stored only when the post is public, some
 * stream instance that would show it has reactions on, and the member who gave it had already
 * said yes to being counted, under the terms in force (CCB-S6-071). One statement, so the consent cannot change in between.
 */
export async function applyReaction(db: Queryable, r: MemberReaction): Promise<void> {
  if (!r.added) {
    await db.query(
      `DELETE FROM message_reactions
        WHERE member_id = $3 AND reaction = $4
          AND message_id IN (SELECT id FROM (${REACTED}) m)`,
      [r.groupId, r.groupMsgId, r.memberId, r.reaction],
    );
    return;
  }
  await db.query(
    `INSERT INTO message_reactions (message_id, member_id, reaction)
     SELECT m.id, c.member_id, $4
       FROM (${REACTED}) m
       JOIN published_message_index p ON p.id = m.id
       JOIN consent_now c ON c.member_id = $3 AND c.revoked_at IS NULL AND c.approved_at IS NOT NULL
        AND c.paused_from IS NULL AND c.reactions_consented_at <= $5::timestamptz
      WHERE EXISTS (
          SELECT 1 FROM embed_instances e
           WHERE coalesce((e.settings->>'showReactions')::boolean, TRUE)
             AND CASE WHEN p.channel_post
                      THEN coalesce(e.settings->'channelIds', '[]') @> to_jsonb(p.bridge_channel_public_id)
                      ELSE coalesce(jsonb_array_length(e.settings->'groupIds'), 0) = 0
                           OR e.settings->'groupIds' @> to_jsonb(m.group_id) END)
     ON CONFLICT DO NOTHING`,
    [r.groupId, r.groupMsgId, r.memberId, r.reaction, r.at],
  );
}

export async function hasReactionConsent(db: Queryable, memberId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM consent
      WHERE member_id = $1 AND revoked_at IS NULL AND reactions_consented_at IS NOT NULL`,
    [memberId],
  );
  return rows.length > 0;
}

/** The member said yes to a question naming reactions. The first yes keeps its time. */
export async function grantReactionConsent(
  db: Queryable,
  memberId: string,
  at: string,
): Promise<void> {
  await db.query(
    `UPDATE consent SET reactions_consented_at = coalesce(reactions_consented_at, $2)
      WHERE member_id = $1 AND revoked_at IS NULL`,
    [memberId, at],
  );
}

/** The member left the group or was removed: their reactions leave every count. */
export async function dropReactionsBy(db: Queryable, memberId: string): Promise<void> {
  await db.query('DELETE FROM message_reactions WHERE member_id = $1', [memberId]);
}

/**
 * Withdrawal, or an undone consent: the member's reactions go from every post, the counts under
 * their own posts go with the posts, and the permission is asked for again.
 */
export async function withdrawReactionConsent(db: Queryable, memberId: string): Promise<void> {
  await db.query(
    `DELETE FROM message_reactions
      WHERE member_id = $1
         OR message_id IN (SELECT id FROM messages WHERE sender_member_id = $1)`,
    [memberId],
  );
  await db.query('UPDATE consent SET reactions_consented_at = NULL, extras_declared = NULL WHERE member_id = $1', [memberId]);
}

/**
 * Takes the one notice for a member who publishes, has not confirmed reactions, and has just
 * reacted to a public post. True once; a member without a consent row is never written to.
 */
export async function claimReactionHint(
  db: Queryable,
  memberId: string,
  groupId: number,
  groupMsgId: number,
): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE consent c SET reactions_hint_at = now()
      WHERE c.member_id = $1 AND c.revoked_at IS NULL
        AND c.reactions_consented_at IS NULL AND c.reactions_hint_at IS NULL
        AND EXISTS (
          SELECT 1 FROM messages m
            JOIN published_message_index p ON p.id = m.id
            JOIN embed_instances e
              ON coalesce((e.settings->>'showReactions')::boolean, TRUE)
             AND (coalesce(jsonb_array_length(e.settings->'groupIds'), 0) = 0
                  OR e.settings->'groupIds' @> to_jsonb(m.group_id))
           WHERE m.group_id = $2 AND m.group_msg_id = $3)
      RETURNING c.member_id`,
    [memberId, groupId, groupMsgId],
  );
  return rows.length > 0;
}

/** The notice could not be delivered: the next reaction tries again. */
export async function releaseReactionHint(db: Queryable, memberId: string): Promise<void> {
  await db.query('UPDATE consent SET reactions_hint_at = NULL WHERE member_id = $1', [memberId]);
}
