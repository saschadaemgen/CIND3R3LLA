/**
 * How the announcement of new terms reaches a group, and how it is found again (CCB-S6-071, D-347).
 */

import type { RawItem } from '../adapter/types.js';
import type { Found, TermsPort } from '../consent/terms-announce.js';

/** How far back the chat is read. */
const LAST_ITEMS = 100;
/** Both times are of this machine, one of the database and one of the core. */
const CLOCKS_MS = 5_000;

export interface TermsRuntime {
  ready(botProfileId: number): boolean;
  sendGroupText(botProfileId: number, groupId: number, text: string): Promise<readonly RawItem[]>;
  /** The SDK's untyped answer, newest items included. */
  readGroupItems(groupId: number, count: number): Promise<unknown>;
}

interface Entry {
  chatDir?: { type?: string };
  meta?: { itemTs?: string; itemText?: string };
  content?: { msgContent?: { text?: string } };
}

/** Her own message with these words in what was read of a chat. Exported for its check. */
export function findOwnText(read: unknown, text: string, since: string, count = LAST_ITEMS): Found {
  const answer = (read ?? {}) as { chatInfo?: unknown; chatItems?: unknown[]; chat?: { chatInfo?: unknown; chatItems?: unknown[] } };
  const chat = answer.chat ?? answer;
  if (!Array.isArray(chat.chatItems)) return 'unknown';
  const from = Date.parse(since) - CLOCKS_MS;
  const items = chat.chatItems.map((e) => ((e ?? {}) as { chatItem?: Entry }).chatItem ?? ((e ?? {}) as Entry));
  const times = items.map((i) => Date.parse(i.meta?.itemTs ?? '')).filter((t) => Number.isFinite(t));
  const found = items.find(
    (i) =>
      i.chatDir?.type === 'groupSnd' &&
      Date.parse(i.meta?.itemTs ?? '') >= from &&
      (i.content?.msgContent?.text ?? i.meta?.itemText) === text,
  );
  if (found) return { item: { chatInfo: chat.chatInfo, chatItem: found } };
  // So much was written since that what was read does not reach back to it.
  return items.length >= count && Math.min(...times) > from ? 'unknown' : 'no';
}

export function sdkTermsPort(runtime: TermsRuntime): TermsPort {
  return {
    ready: (bot) => runtime.ready(bot),
    send: (bot, groupId, text) => runtime.sendGroupText(bot, groupId, text),
    find: async (_bot, groupId, text, since) => findOwnText(await runtime.readGroupItems(groupId, LAST_ITEMS), text, since),
  };
}
