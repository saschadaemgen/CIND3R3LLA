/**
 * Direct chats for the approval conversation and the notices (CCB-S6-023).
 *
 * How it works on the 7.2.0 core (read from its source): inviting a member needs the group to
 * allow direct messages for this bot's role, and the invitation carries the first message. A
 * member whose app does not accept member contacts on its own sees a request and has to accept
 * it before answering. Every command runs as the owning bot, through the scheduler.
 */

import type { T } from '@simplex-chat/types';
import type { api } from 'simplex-chat';
import type { ApprovalTransport } from '../consent/approval-chat.js';

export function makeApprovalTransport(deps: {
  chat: api.ChatApi;
  runScheduled: <R>(label: string, fn: () => Promise<R>) => Promise<R>;
  slug: string;
}): ApprovalTransport {
  const direct = 'direct' as T.ChatType;
  return {
    sendDirect: async (contactId, text) => {
      const sent = await deps.runScheduled(`approval-direct:${deps.slug}`, () =>
        deps.chat.apiSendTextMessage([direct, contactId], text),
      );
      const meta = sent[0]?.chatItem.meta;
      return meta ? { itemId: meta.itemId, sharedId: meta.itemSharedMsgId ?? null } : null;
    },
    openDirect: async (groupId, groupMemberId, text) => {
      // Two scheduled steps rather than one: a command may not schedule another from inside
      // itself, and nothing between them depends on who is active.
      const contact = await deps.runScheduled(`approval-contact:${deps.slug}`, () =>
        deps.chat.apiCreateMemberContact(groupId, groupMemberId),
      );
      await deps.runScheduled(`approval-invite:${deps.slug}`, () =>
        deps.chat.apiSendMemberContactInvitation(contact.contactId, text),
      );
      return contact.contactId;
    },
  };
}
