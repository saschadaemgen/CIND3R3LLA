/**
 * Reaction totals (CCB-S6-011, D-276). Counts only: nothing here takes or keeps who reacted.
 *
 * Stored only for a post the public stream may show, and only while some stream instance that
 * would show it has reactions switched on.
 */

import type { Queryable } from './pool.js';

/** The eight SimpleX reactions, in the order they are shown. */
export const REACTIONS = ['👍', '👎', '😀', '😂', '😢', '❤', '🚀', '✅'] as const;
export type Reaction = (typeof REACTIONS)[number];

export interface ReactionCount {
  reaction: Reaction;
  total: number;
}

/** The totals of one item as the core reports them, limited to the eight. */
export function reactionTotals(
  counts: readonly { reaction: { type: string; emoji?: string }; totalReacted: number }[],
): ReactionCount[] {
  const totals = new Map<string, number>();
  for (const c of counts) {
    const emoji = c.reaction.type === 'emoji' ? c.reaction.emoji?.replace(/\uFE0F/g, '') : undefined;
    if (emoji && c.totalReacted > 0) totals.set(emoji, Math.floor(c.totalReacted));
  }
  return REACTIONS.filter((r) => totals.has(r)).map((r) => ({
    reaction: r,
    total: totals.get(r) as number,
  }));
}

/**
 * Replaces the totals of one message. A post that is not published, or that no stream instance
 * with reactions on would show, is left with none.
 */
export async function setReactionTotals(
  db: Queryable,
  groupId: number,
  groupMsgId: number,
  totals: readonly ReactionCount[],
): Promise<void> {
  const { rows } = await db.query<{ id: string | number }>(
    `SELECT m.id
       FROM messages m
       JOIN published_message_index p ON p.id = m.id
      WHERE m.group_id = $1 AND m.group_msg_id = $2
        AND EXISTS (
          SELECT 1 FROM embed_instances e
           WHERE coalesce((e.settings->>'showReactions')::boolean, TRUE)
             AND (coalesce(jsonb_array_length(e.settings->'groupIds'), 0) = 0
                  OR e.settings->'groupIds' @> to_jsonb(m.group_id)))`,
    [groupId, groupMsgId],
  );
  const id = rows[0] ? Number(rows[0].id) : null;
  if (id === null) return;
  // One statement, so two events for the same message cannot interleave.
  await db.query(
    `WITH wanted AS (
       SELECT reaction, total FROM unnest($2::text[], $3::int[]) AS t(reaction, total)
     ), gone AS (
       DELETE FROM message_reactions
        WHERE message_id = $1 AND reaction NOT IN (SELECT reaction FROM wanted)
     )
     INSERT INTO message_reactions (message_id, reaction, total)
     SELECT $1, reaction, total FROM wanted
     ON CONFLICT (message_id, reaction) DO UPDATE SET total = EXCLUDED.total`,
    [id, totals.map((t) => t.reaction), totals.map((t) => t.total)],
  );
}

/** A member withdrew: the counts on their messages go at once. */
export async function dropReactionsOfMember(db: Queryable, memberId: string): Promise<void> {
  await db.query(
    `DELETE FROM message_reactions
      WHERE message_id IN (SELECT id FROM messages WHERE sender_member_id = $1)`,
    [memberId],
  );
}
