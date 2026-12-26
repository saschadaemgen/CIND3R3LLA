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
  takeBackPost,
  type PostRef,
} from './approval.js';
import { approvalLine } from './approval-copy.js';
import type { CapturedMessage } from '../capture/message.js';
import type { Queryable } from '../db/pool.js';
import {
  dropAsking,
  listRequests,
  updateAsking,
  type PublicationRequest,
} from '../db/publication.js';
import { log } from '../log.js';
import { status } from '../web/status.js';

export interface ApprovalTransport {
  /** Into an existing direct contact. */
  sendDirect(contactId: number, text: string): Promise<void>;
  /** Invites a group member to a direct chat with this first message; returns the contact. */
  openDirect(groupId: number, groupMemberId: number, text: string): Promise<number>;
}

export interface ApprovalChatDeps {
  db: Queryable;
  botProfileId: number;
  lang: () => string;
  /** Whether this message names her or replies to her. */
  addressed: (msg: CapturedMessage) => boolean;
  /** A line in the group, archived as consent talk. */
  sayInGroup: (msg: CapturedMessage, text: string) => Promise<void>;
  transport: ApprovalTransport;
}

const HERE = /^\s*(here|hier)\b/i;
const TAKE_BACK = /unpublish|take (it|this|that) back|zurückziehen|nimm .*zurück/i;

/** The words a member writes after her name, so "cind3r3lla, yes" is a yes. */
function withoutName(text: string): string {
  return text.replace(/^\s*@?[\p{L}\p{N}_'-]+\s*[,:]\s*/u, '');
}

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
    if (ref && ref.memberId === msg.senderMemberId && TAKE_BACK.test(msg.text)) {
      if (await takeBackPost(this.deps.db, msg.groupId, msg.senderMemberId, ref)) {
        this.open.delete(key(msg.groupId, msg.senderMemberId));
        await this.deps.sayInGroup(msg, approvalLine('singleTakenBack', this.deps.lang()));
        return true;
      }
    }

    const asking = await this.askingOf(msg.groupId, msg.senderMemberId);
    if (asking) {
      const text = withoutName(msg.text);
      if (asking.channel === 'direct' && HERE.test(text)) {
        await updateAsking(this.deps.db, asking.id, { channel: 'group' });
        await this.deps.sayInGroup(msg, await this.currentQuestion(asking));
        return true;
      }
      if (asking.channel === 'group') {
        const answer = await answerSingle(this.deps.db, asking, text, msg.sentAt, ref);
        if (answer !== undefined) {
          await this.refresh(msg.groupId, msg.senderMemberId);
          await this.deps.sayInGroup(msg, answer);
          return true;
        }
      }
    }

    // A new request. Replying to their own post is enough; otherwise they must address her.
    const ownReply = ref?.memberId === msg.senderMemberId;
    if (!asksForSinglePost(msg.text, ref !== undefined) || !(addressed || ownReply)) return false;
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

  /** Direct where it can be had; the group, step for step, where it cannot. */
  private async takeItPrivately(
    msg: CapturedMessage,
    request: PublicationRequest,
    text: string,
  ): Promise<void> {
    try {
      let contactId = msg.senderContactId;
      if (contactId !== undefined) {
        await this.deps.transport.sendDirect(contactId, text);
      } else {
        if (msg.senderGroupMemberId === undefined) throw new Error('no group member id');
        contactId = await this.deps.transport.openDirect(
          msg.groupId,
          msg.senderGroupMemberId,
          text,
        );
      }
      await updateAsking(this.deps.db, request.id, { channel: 'direct', contactId });
      await this.deps.sayInGroup(msg, approvalLine('directAnnounce', request.lang));
    } catch (err) {
      // Not a fault of hers: the group may not allow direct messages, or the member's app
      // cannot take one. The group is the fallback the member was promised.
      log.info(
        `Publication: no direct chat possible (${err instanceof Error ? err.message : String(err)}); ` +
          'continuing in the group.',
      );
      await this.deps.sayInGroup(msg, text);
    }
  }

  private async currentQuestion(r: PublicationRequest): Promise<string> {
    if (r.step === 'agree') return approvalLine('agree', r.lang);
    // Back to choosing: she shows the list again rather than guessing where they were.
    const posts = await answerSingle(this.deps.db, { ...r, step: 'confirm' }, 'no', r.requestedAt);
    return posts ?? approvalLine('noPosts', r.lang);
  }

  /** A text in a direct chat with a member who has something open. Anything else is ignored. */
  async handleDirect(contactId: number, text: string, at: string): Promise<void> {
    try {
      const known = await listRequests(this.deps.db, { contactId });
      if (known.length === 0) return;
      const last = known[known.length - 1]!;
      if (/^\s*\/?unpublish\b/i.test(text)) {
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
          approvalLine(open ? 'requestCancelled' : 'singleTakenBack', last.lang),
        );
        return;
      }
      const asking = known.find((r) => r.state === 'asking' && r.channel === 'direct');
      if (!asking) return;
      const answer = await answerSingle(this.deps.db, asking, text, at);
      if (answer === undefined) return;
      await this.refresh(asking.groupId, asking.memberId);
      await this.deps.transport.sendDirect(contactId, answer);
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
