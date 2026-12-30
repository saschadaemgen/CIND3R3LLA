/**
 * Telling the member the decision, and telling the operator that somebody is waiting
 * (CCB-S6-023, D-284).
 *
 * A tick over the request table rather than a call from the console: a decision is durable the
 * moment it is made, and a message that could not be sent is simply still unsent next time.
 */

import { approvalLine } from './approval-copy.js';
import type { ApprovalTransport } from './approval-chat.js';
import type { Queryable } from '../db/pool.js';
import { withPrivacyLine, type LegalPages } from '../interaction/legal-pages.js';
import {
  markMemberNotified,
  markOperatorNotified,
  sweepRequests,
  unannouncedRequests,
  undeliveredDecisions,
  type PublicationRequest,
} from '../db/publication.js';
import { getSetting } from '../db/settings.js';
import { log } from '../log.js';
import { status } from '../web/status.js';

/** Where the operator asked to be told, chosen on the Approvals page. */
export interface NotifyTarget {
  botProfileId: number;
  groupId: number;
  groupMemberId: number;
  contactId?: number;
  name: string;
}

export const NOTIFY_SETTING = 'publication_notify';

export interface NoticeChannel {
  transport: ApprovalTransport;
  sendGroup: (groupId: number, text: string) => Promise<unknown>;
}

export interface NoticeDeps {
  db: Queryable;
  channel: (botProfileId: number | null) => NoticeChannel | undefined;
  /** Remembers the contact an invitation created, so it is invited once. */
  saveTarget: (target: NotifyTarget) => Promise<void>;
  /** What the operator named as the legal pages. */
  legalPages: () => LegalPages;
}

async function tellMember(channel: NoticeChannel, r: PublicationRequest, pages: LegalPages): Promise<void> {
  const key =
    r.kind === 'standing'
      ? r.state === 'approved'
        ? 'standingApproved'
        : 'standingRefused'
      : r.state === 'approved'
        ? 'singleApproved'
        : 'singleRefused';
  let text = approvalLine(key, r.lang);
  if (r.state === 'refused' && r.reason !== null && r.reason !== '') {
    text += approvalLine('reason', r.lang, { reason: r.reason });
  }
  if (r.state === 'approved') text = withPrivacyLine(text, pages, r.lang);
  if (r.channel === 'direct' && r.contactId !== null) {
    try {
      await channel.transport.sendDirect(r.contactId, `${r.displayName}, ${text}`);
      return;
    } catch (err) {
      log.info(
        `Publication: the decision could not go out directly (${err instanceof Error ? err.message : String(err)}); ` +
          'saying it in the group.',
      );
    }
  }
  await channel.sendGroup(r.groupId, `${r.displayName}, ${text}`);
}

export async function runNotices(deps: NoticeDeps): Promise<void> {
  for (const r of await undeliveredDecisions(deps.db)) {
    // Decided by the switch itself, and already answered in the conversation.
    if (r.decidedBy === 'approval-off') {
      await markMemberNotified(deps.db, r.id);
      continue;
    }
    const channel = deps.channel(r.botProfileId);
    if (!channel) continue;
    try {
      await tellMember(channel, r, deps.legalPages());
      await markMemberNotified(deps.db, r.id);
    } catch (err) {
      status.error(
        `A member could not be told the decision on publication request ${r.id}; it will be ` +
          `tried again: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const waiting = await unannouncedRequests(deps.db);
  if (waiting.length > 0) await tellOperator(deps, waiting);
  await sweepRequests(deps.db);
}

/**
 * Writes privately to the operator, to the person chosen on the Approvals page. False when nobody
 * is chosen or that bot is not running; throws when the message did not go out.
 */
export async function writeToOperator(
  deps: Pick<NoticeDeps, 'db' | 'channel' | 'saveTarget'>,
  text: string,
): Promise<boolean> {
  const target = (await getSetting(deps.db, NOTIFY_SETTING)) as NotifyTarget | null | undefined;
  if (!target) return false;
  const channel = deps.channel(target.botProfileId);
  if (!channel) return false;
  if (target.contactId !== undefined) {
    await channel.transport.sendDirect(target.contactId, text);
  } else {
    const contactId = await channel.transport.openDirect(target.groupId, target.groupMemberId, text);
    await deps.saveTarget({ ...target, contactId });
  }
  return true;
}

async function tellOperator(deps: NoticeDeps, waiting: PublicationRequest[]): Promise<void> {
  try {
    if (!(await writeToOperator(deps, approvalLine('operatorWaiting', 'en', { n: String(waiting.length) })))) return;
    await markOperatorNotified(deps.db, waiting.map((r) => r.id));
  } catch (err) {
    status.error(
      `You could not be told about ${waiting.length} waiting publication request(s) by message: ` +
        `${err instanceof Error ? err.message : String(err)}. They are under Publishing, Approvals.`,
    );
  }
}
