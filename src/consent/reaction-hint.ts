/**
 * Telling a member that their reaction was not counted (CCB-S6-014).
 *
 * Once, and only privately: a direct message where a connection exists, otherwise the member's
 * support thread inside the group. Never into the group.
 */

import { claimReactionHint, releaseReactionHint, type MemberReaction } from '../db/reactions.js';
import type { Queryable } from '../db/pool.js';
import { log } from '../log.js';

export function reactionHintText(wakeWord: string, lang: string): string {
  return lang.toLowerCase().startsWith('de')
    ? `Deine Reaktion wird auf der öffentlichen Website nicht gezählt. Soll sie mitzählen, als Zahl ohne deinen Namen, schreib in der Gruppe "${wakeWord}, publish me" und antworte mit ja. Ich sage das nur einmal.`
    : `Your reaction is not counted on the public website. To have your reactions counted there, as a number without your name, write "${wakeWord}, publish me" in the group and answer yes. I will only say this once.`;
}

/** Sends over one route; false when it could not be delivered. */
export type PrivateSend = (
  route: 'direct' | 'support',
  to: { groupId: number; groupMemberId: number; contactId?: number | undefined; text: string },
) => Promise<boolean>;

export async function hintAboutReactions(
  db: Queryable,
  reaction: MemberReaction,
  text: string,
  send: PrivateSend,
): Promise<void> {
  if (!reaction.added) return;
  const { memberId, groupId, groupMsgId, groupMemberId, contactId } = reaction;
  if (groupMemberId === undefined) return;
  if (!(await claimReactionHint(db, memberId, groupId, groupMsgId))) return;
  const to = { groupId, groupMemberId, contactId, text };
  if (contactId !== undefined && (await send('direct', to))) return;
  if (await send('support', to)) return;
  log.warn(`Reactions: the private notice could not be delivered in group ${groupId}.`);
  await releaseReactionHint(db, memberId);
}
