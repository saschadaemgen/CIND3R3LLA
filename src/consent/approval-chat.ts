/**
 * The conversation about one post, in a direct chat where one can be had and in the group
 * where it cannot (CCB-S6-023, D-284).
 *
 * One per hosted bot. She never opens a direct chat on her own: only after the member asked in
 * the group. The whole exchange is consent talk. Group lines go out under the `consent`
 * category, which no setting publishes, and a direct chat is never captured at all.
 */

import { applyConsentChange } from './apply.js';
import {
  answerSingle,
  asksForSinglePost,
  beginSingle,
  soundsLikeAnAnswer,
  takeBackPost,
  type PostRef,
} from './approval.js';
import { approvalLine, questionStarts } from './approval-copy.js';
import type { DirectText } from '../bot/parse.js';
import type { CapturedMessage } from '../capture/message.js';
import { isPlainMatter, openFor, yesAndRest, type SentRef } from '../interaction/her-messages.js';
import { withPrivacyLine, type LegalPages } from '../interaction/legal-pages.js';
import { isSomebodysWords, plainlyDeletes, plainlyTakesBack } from '../interaction/wishes.js';
import type { Queryable } from '../db/pool.js';
import {
  dropAsking,
  listRequests,
  updateAsking,
  type PublicationRequest,
} from '../db/publication.js';
import { currentTerms } from '../db/terms.js';
import { termsForOnePost } from './terms.js';
import { log } from '../log.js';
import { status } from '../web/status.js';

export interface ApprovalTransport {
  /** Into an existing direct contact. */
  sendDirect(contactId: number, text: string): Promise<SentRef | null>;
  /** Invites a group member to a direct chat with this first message; returns the contact. */
  openDirect(groupId: number, groupMemberId: number, text: string): Promise<number>;
}

export interface ApprovalChatDeps {
  db: Queryable;
  botProfileId: number;
  lang: () => string;
  /** What the operator named as the legal pages, read at each use. */
  legalPages: () => LegalPages;
  /** Her clock, for the day the terms are from. */
  timeZone?: () => string;
  /** Whether this message names her or replies to her. */
  addressed: (msg: CapturedMessage) => boolean;
  /** What this message says after her name, or null when it does not begin with it. */
  afterHerName: (msg: CapturedMessage) => string | null;
  /** A line in the group, archived as consent talk. `asks`: it is a question about a post. */
  sayInGroup: (msg: CapturedMessage, text: string, asks?: boolean) => Promise<SentRef | null>;
  /** An answer that was said to nobody: she may say once how to go on. */
  hint?: (msg: CapturedMessage) => Promise<void>;
  transport: ApprovalTransport;
}

const HERE = /^\s*(here|hier)\b/i;
const TAKE_BACK = /unpublish|take (it|this|that) back|zurückziehen|nimm .*zurück/i;

/** Said in a direct chat, where nobody else can be meant and nothing else is talked about. */
const wantsItBack = (text: string): boolean =>
  !isSomebodysWords(text) && (plainlyTakesBack(text) || plainlyDeletes(text) || (text.length <= 80 && !text.includes('?') && TAKE_BACK.test(text)));

/** Words that say it is about publishing a post, for a yes that is no reply. */
const THE_MATTER = /publish|veröffentlich|veroeffentlich|\b(post|beitrag)\b/iu;
const YES_WORD = /^(yes|yeah|yep|sure|ok|okay|ja|jo|klar|gern|gerne)\b/i;
const NO_WORD = /^(no|nope|nein|nee)\b/i;

/**
 * To which question is this said (CCB-S6-050)? `open`: the one that waits now. `older`: another
 * message of hers. `none`: it replies to nothing of hers.
 *
 * Exactly the one it replies to. A second yes that was still on its way must not agree to the
 * next question, which is the one that publishes.
 */
function saidTo(
  r: PublicationRequest,
  msg: Pick<CapturedMessage, 'quoted' | 'quotedText' | 'quotedFromBot'>,
): 'open' | 'older' | 'none' {
  if (!msg.quotedFromBot) return 'none';
  const { itemId, sharedId } = msg.quoted ?? {};
  if (r.questionItemId === null && r.questionSharedId === null) {
    return r.step !== null && (msg.quotedText ?? '').startsWith(questionStarts(r.step, r.lang)) ? 'open' : 'older';
  }
  const same =
    (itemId !== undefined && itemId === r.questionItemId) || (sharedId !== undefined && sharedId === r.questionSharedId);
  return same ? 'open' : 'older';
}

/** "Yes, publish this" says what it is about, and "no, leave that post" too. */
function yesWithMatter(text: string): string | null {
  const said = yesAndRest(text, { yes: (w) => YES_WORD.test(w), no: (w) => NO_WORD.test(w) });
  if (!said || !THE_MATTER.test(said.rest)) return null;
  if (!said.yes) return 'no';
  return isPlainMatter(said.rest) ? text : null;
}

const isOver = (r: PublicationRequest, at: string): boolean =>
  Date.parse(at) - Date.parse(r.questionAt ?? r.updatedAt) > openFor('approval');

function refOf(msg: CapturedMessage): PostRef | undefined {
  return msg.quoted && !msg.quotedFromBot ? msg.quoted : undefined;
}

export class ApprovalChat {
  /** Members with an open conversation, so the capture path can ask synchronously. */
  private readonly open = new Set<string>();

  constructor(private readonly deps: ApprovalChatDeps) {}

  async load(): Promise<void> {
    for (const r of await listRequests(this.deps.db, { state: 'asking' })) {
      if (r.botProfileId === this.deps.botProfileId) this.open.add(key(r.groupId, r.memberId));
    }
  }

  /** Might this group message belong to such a conversation? It is held until she knows. */
  mayBeConsent(msg: CapturedMessage): boolean {
    return (
      this.open.has(key(msg.groupId, msg.senderMemberId)) ||
      asksForSinglePost(msg.text, msg.quoted !== undefined)
    );
  }

  /** True when the message was part of the conversation and nothing else should answer it. */
  async handleGroup(msg: CapturedMessage): Promise<boolean> {
    if (msg.type !== 'text' || msg.file) return false;
    try {
      return await this.group(msg);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      status.error(`A publication request could not be handled; nothing was published: ${message}`);
      log.error(`Publication: handling a group message failed: ${message}`);
      await this.deps.sayInGroup(msg, approvalLine('failed', this.deps.lang()));
      return true;
    }
  }

  private async group(msg: CapturedMessage): Promise<boolean> {
    const ref = refOf(msg);
    const addressed = this.deps.addressed(msg);

    // Taking ONE post back by replying to it. Without a release there is nothing to take, and
    // the ordinary withdrawal answers.
    if (TAKE_BACK.test(msg.text) && (await this.takeOneBack(msg))) return true;

    const asking = await this.askingOf(msg.groupId, msg.senderMemberId);
    if (asking) {
      const named = this.deps.afterHerName(msg);
      const text = named ?? msg.text;
      if (asking.channel === 'direct' && HERE.test(text) && (msg.quotedFromBot || named !== null)) {
        await updateAsking(this.deps.db, asking.id, { channel: 'group' });
        await this.askInGroup(msg, asking, await this.currentQuestion(asking));
        return true;
      }
      if (asking.channel === 'group') {
        const to = saidTo(asking, msg);
        const sounds = soundsLikeAnAnswer(asking.step, text);
        // Without a reply a yes has to say what about. A number only chooses, and is asked about.
        const byName = to !== 'none' || named === null || ref ? null
          : asking.step === 'which' && sounds ? named : yesWithMatter(named);
        if (to === 'open' || byName !== null) {
          if (sounds && isOver(asking, msg.sentAt)) {
            await dropAsking(this.deps.db, asking.memberId);
            this.open.delete(key(msg.groupId, msg.senderMemberId));
            await this.deps.sayInGroup(msg, approvalLine('ended', asking.lang));
            return true;
          }
          const answer = await answerSingle(this.deps.db, asking, byName ?? text, msg.sentAt);
          if (answer !== undefined) {
            await this.askInGroup(msg, asking, answer);
            return true;
          }
        } else if (to === 'older' && sounds) {
          await this.deps.sayInGroup(msg, approvalLine('questionOver', asking.lang));
          return true;
        } else if (to === 'none' && named === null && !ref && sounds) {
          // Said to nobody. It does nothing, and it stays out of the public stream like the rest.
          await this.deps.hint?.(msg);
          return true;
        }
      }
    }

    // A new request. Replying to their own post is enough; otherwise they must address her.
    const ownReply = ref?.memberId === msg.senderMemberId;
    if (!asksForSinglePost(msg.text, ref !== undefined) || !(addressed || ownReply)) return false;
    return this.begin(msg, ref);
  }

  /** The released post this message replies to, private again. False where it replies to none of theirs. */
  async takeOneBack(msg: CapturedMessage): Promise<boolean> {
    const ref = refOf(msg);
    if (!ref || ref.memberId !== msg.senderMemberId || !(await takeBackPost(this.deps.db, msg.groupId, msg.senderMemberId, ref))) return false;
    this.open.delete(key(msg.groupId, msg.senderMemberId));
    await this.deps.sayInGroup(msg, await this.withRules(approvalLine('singleTakenBack', this.deps.lang()), this.deps.lang()));
    return true;
  }

  /**
   * The same conversation, where the wish for one post was heard in other words (CCB-S6-078). Nothing is
   * decided by that: which post it is, and the yes to it, are asked for as always.
   */
  async askAbout(msg: CapturedMessage): Promise<boolean> {
    if (msg.type !== 'text' || msg.file || msg.forwarded) return false;
    return this.begin(msg, refOf(msg));
  }

  private async begin(msg: CapturedMessage, ref: PostRef | undefined): Promise<boolean> {
    const opened = await beginSingle(this.deps.db, {
      memberId: msg.senderMemberId,
      groupId: msg.groupId,
      groupMemberId: msg.senderGroupMemberId,
      contactId: msg.senderContactId,
      botProfileId: this.deps.botProfileId,
      displayName: msg.senderDisplayName,
      at: msg.sentAt,
      lang: this.deps.lang(),
      ...(ref ? { ref } : {}),
      picture: msg.senderPicture,
    });
    if (!opened.request) {
      await this.deps.sayInGroup(msg, opened.text);
      return true;
    }
    this.open.add(key(msg.groupId, msg.senderMemberId));
    await this.takeItPrivately(msg, opened.request, opened.text);
    return true;
  }

  /**
   * The rules of publishing under the question that asks for the yes, and under the answer that a
   * post is public or private again (CCB-S6-056). The question also says which terms it is about.
   */
  private async withRules(text: string, lang: string): Promise<string> {
    const about = (['agree', 'singlePublishedDirectly', 'singleTakenBack', 'requestCancelled'] as const).some(
      (key) => approvalLine(key, lang) === text,
    );
    const terms = text === approvalLine('agree', lang)
      ? termsForOnePost(await currentTerms(this.deps.db), lang, this.deps.timeZone?.() ?? 'UTC')
      : '';
    return about ? withPrivacyLine(terms === '' ? text : `${text}\n${terms}`, this.deps.legalPages(), lang) : text;
  }

  /** Says it in the group, and keeps which message the question stands in while one is open. */
  private async askInGroup(msg: CapturedMessage, request: PublicationRequest, text: string): Promise<void> {
    await this.refresh(msg.groupId, msg.senderMemberId);
    const asks = this.open.has(key(msg.groupId, msg.senderMemberId));
    const sent = await this.deps.sayInGroup(msg, await this.withRules(text, request.lang), asks);
    if (asks) await this.standsIn(request.id, sent);
  }

  private async standsIn(requestId: number, sent: SentRef | null): Promise<void> {
    await updateAsking(this.deps.db, requestId, {
      question: { itemId: sent?.itemId ?? null, sharedId: sent?.sharedId ?? null, at: new Date() },
    });
  }

  /** Direct where it can be had; the group, step for step, where it cannot. */
  private async takeItPrivately(
    msg: CapturedMessage,
    request: PublicationRequest,
    text: string,
  ): Promise<void> {
    try {
      let contactId = msg.senderContactId;
      let sent: SentRef | null = null;
      if (contactId !== undefined) {
        sent = await this.deps.transport.sendDirect(contactId, text);
      } else {
        if (msg.senderGroupMemberId === undefined) throw new Error('no group member id');
        contactId = await this.deps.transport.openDirect(
          msg.groupId,
          msg.senderGroupMemberId,
          text,
        );
      }
      await updateAsking(this.deps.db, request.id, { channel: 'direct', contactId });
      await this.standsIn(request.id, sent);
      await this.deps.sayInGroup(msg, approvalLine('directAnnounce', request.lang));
    } catch (err) {
      // Not a fault of hers: the group may not allow direct messages, or the member's app
      // cannot take one. The group is the fallback the member was promised.
      log.info(
        `Publication: no direct chat possible (${err instanceof Error ? err.message : String(err)}); ` +
          'continuing in the group.',
      );
      await this.askInGroup(msg, request, text);
    }
  }

  private async currentQuestion(r: PublicationRequest): Promise<string> {
    if (r.step === 'agree') return approvalLine('agree', r.lang);
    // Back to choosing: she shows the list again rather than guessing where they were.
    const posts = await answerSingle(this.deps.db, { ...r, step: 'confirm' }, 'no', r.requestedAt);
    return posts ?? approvalLine('noPosts', r.lang);
  }

  /** A text in a direct chat with a member who has something open. Anything else is ignored. */
  async handleDirect(said: DirectText): Promise<void> {
    const { contactId, text, at } = said;
    try {
      const known = await listRequests(this.deps.db, { contactId });
      if (known.length === 0) return;
      const last = known[known.length - 1]!;
      // In words as well as with the word: she tells them here that they only have to say so (CCB-S6-078).
      if (/^\s*\/?unpublish\b/i.test(text) || wantsItBack(text)) {
        const open = known.some((r) => r.state === 'asking' || r.state === 'pending');
        await applyConsentChange(this.deps.db, {
          memberId: last.memberId,
          at,
          action: 'opt_out',
          source: 'slash',
        });
        this.open.delete(key(last.groupId, last.memberId));
        await this.deps.transport.sendDirect(
          contactId,
          await this.withRules(approvalLine(open ? 'requestCancelled' : 'singleTakenBack', last.lang), last.lang),
        );
        return;
      }
      const asking = known.find((r) => r.state === 'asking' && r.channel === 'direct');
      if (!asking) return;
      const to = saidTo(asking, said);
      const byMatter = to === 'none' ? yesWithMatter(text) : null;
      if (to !== 'open' && byMatter === null) {
        // There is nobody else here who could be meant, so she says it each time.
        if (soundsLikeAnAnswer(asking.step, text)) {
          await this.deps.transport.sendDirect(contactId, approvalLine(to === 'older' ? 'questionOver' : 'replyToQuestion', asking.lang));
        }
        return;
      }
      if (soundsLikeAnAnswer(asking.step, text) && isOver(asking, at)) {
        await dropAsking(this.deps.db, asking.memberId);
        this.open.delete(key(asking.groupId, asking.memberId));
        await this.deps.transport.sendDirect(contactId, approvalLine('ended', asking.lang));
        return;
      }
      const answer = await answerSingle(this.deps.db, asking, byMatter ?? text, at);
      if (answer === undefined) return;
      await this.refresh(asking.groupId, asking.memberId);
      const sent = await this.deps.transport.sendDirect(contactId, await this.withRules(answer, asking.lang));
      if (this.open.has(key(asking.groupId, asking.memberId))) await this.standsIn(asking.id, sent);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      status.error(`A direct answer about publication could not be handled: ${message}`);
      log.error(`Publication: handling a direct message failed: ${message}`);
    }
  }

  /** A member who left has nothing left to answer. */
  async drop(memberId: string): Promise<void> {
    await dropAsking(this.deps.db, memberId);
  }

  private async askingOf(groupId: number, memberId: string): Promise<PublicationRequest | undefined> {
    if (!this.open.has(key(groupId, memberId))) return undefined;
    const rows = await listRequests(this.deps.db, { memberId, state: 'asking' });
    const found = rows.find((r) => r.groupId === groupId);
    if (!found) this.open.delete(key(groupId, memberId));
    return found;
  }

  private async refresh(groupId: number, memberId: string): Promise<void> {
    const rows = await listRequests(this.deps.db, { memberId, state: 'asking' });
    if (!rows.some((r) => r.groupId === groupId)) this.open.delete(key(groupId, memberId));
  }
}

const key = (groupId: number, memberId: string): string => `${groupId}:${memberId}`;
