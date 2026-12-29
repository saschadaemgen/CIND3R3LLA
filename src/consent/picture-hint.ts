/**
 * Telling a member that nobody asked them about their picture (CCB-S6-056, D-320).
 *
 * `/publish` used to agree to words alone, and where the operator approves requests it did not
 * say so. Those members are told once, after their next public post, and only privately: the way
 * of the reaction hint. It asks nothing here; the question is the one in the group, with the yes
 * that belongs to it.
 */

import { sendPrivately, type PrivateSend } from './reaction-hint.js';
import { claimPictureHint, releasePictureHint } from '../db/member-pictures.js';
import type { Queryable } from '../db/pool.js';
import { privacyLine, type LegalPages } from '../interaction/legal-pages.js';
import { log } from '../log.js';

/** A post that reaches her long after it was written is history being handed over, not a next post. */
const NEXT_POST_MS = 60 * 60_000;

export function pictureHintText(wakeWord: string, lang: string, pages: LegalPages): string {
  const text = lang.toLowerCase().startsWith('de')
    ? `Deine Beiträge sind ohne dein Profilbild öffentlich, weil du nie danach gefragt wurdest. Möchtest du es neben deinen Beiträgen haben? Schreib in der Gruppe "${wakeWord}, veröffentliche mich" und antworte mit Ja auf meine Frage.`
    : `Your posts are public without your profile picture, because you were never asked about it. Would you like it beside your posts? Write "${wakeWord}, publish me" in the group and reply yes to my question.`;
  return [text, privacyLine(pages, lang)].filter((line) => line !== '').join('\n');
}

export interface PostedMessage {
  groupId: number;
  itemId: number;
  senderMemberId: string;
  senderGroupMemberId?: number | undefined;
  senderContactId?: number | undefined;
  /** What the member's profile shows now. Without a picture there is nothing to ask about. */
  senderPicture?: string | undefined;
  sentAt: string;
}

export async function hintAboutPicture(
  db: Queryable,
  msg: PostedMessage,
  text: string,
  send: PrivateSend,
  now = Date.now(),
): Promise<void> {
  const groupMemberId = msg.senderGroupMemberId;
  if (groupMemberId === undefined || msg.senderPicture === undefined) return;
  if (now - Date.parse(msg.sentAt) > NEXT_POST_MS) return;
  if (!(await claimPictureHint(db, msg.senderMemberId, msg.groupId, msg.itemId))) return;
  const to = { groupId: msg.groupId, groupMemberId, contactId: msg.senderContactId, text };
  if (await sendPrivately(to, send)) return;
  log.warn(`Consent: the private notice about the picture could not be delivered in group ${msg.groupId}.`);
  await releasePictureHint(db, msg.senderMemberId);
}
