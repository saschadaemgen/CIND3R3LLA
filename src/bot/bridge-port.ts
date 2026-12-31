/**
 * The bridge's transport (CCB-S5-032, D-187), on the recital-port pattern.
 *
 * The bridge sends by GROUP ID from a queue job, long after any triggering
 * event object is gone, so it cannot ride the reply path; and every command
 * resolves the OWNING bot through the runtime (D-171, ownership.ts), because an
 * announcement issued as the wrong profile lands in the wrong world or nowhere.
 *
 * A module-level singleton set once at startup. Null is a real state meaning
 * nothing is hosting (the admin preview's permanent state, and every boot's
 * first seconds): the tick then does nothing and says so in its log line,
 * rather than half-working.
 *
 * The SEND returns the raw sent items, unlike the recital port, because the
 * bridge needs two things from them the recital never did: the sent item id
 * (what edit and withdrawal propagation act through) and the shared message id
 * (the loop guard's readback).
 *
 * ── A POST ARRIVES AS WHAT IT IS (D-214, CCB-S6-072) ─────────────────────────
 *
 * The type of the message decides how an app shows it: a picture is a picture, a video plays,
 * a voice message has its player. It is the type the channel used, with the still and the length
 * that came with it. And an edit must carry the same type again: an edit that says "text" takes
 * the picture out of the message on every phone.
 */

import type { T } from '@simplex-chat/types';
import { readFile } from 'node:fs/promises';
import { log } from '../log.js';
import { stillOf } from '../media/still.js';
import { probeMedia } from '../media/encode.js';
import { buildCoverPreview } from './avatar.js';
import type { PostMedia } from './parse.js';
import { describeChatError } from './runtime/chat-error.js';

/** What a message holds beside its words. Stored with the forward, for a later change of the words. */
export type SentContent =
  | { type: 'text' | 'file' }
  | { type: 'image'; image: string }
  | { type: 'video'; image: string; duration: number }
  | { type: 'voice'; duration: number };

export interface BridgeSentMessage {
  itemId: number | null;
  sharedMsgId: string | null;
  /** The raw item, for the send-site capture of her own message. */
  raw: unknown;
  content?: SentContent;
  /** Set when the file did not go as it should have: why, in words for the operator. */
  fileNote?: string | null;
}

export interface BridgeSendPort {
  sendText(groupId: number, text: string): Promise<BridgeSentMessage>;
  /** A file with its caption, arriving as ONE message of the kind it had in the channel. */
  sendFile(groupId: number, filePath: string, caption: string, media: PostMedia): Promise<BridgeSentMessage>;
  /** Change the words of one of her sent messages. What else it holds is said again, or it goes. */
  updateText(groupId: number, itemId: number, text: string, content: SentContent): Promise<void>;
  /** Delete her sent messages for everyone, not only locally. */
  deleteBroadcast(groupId: number, itemIds: readonly number[]): Promise<void>;
}

let port: BridgeSendPort | null = null;

export function setBridgeSendPort(next: BridgeSendPort | null): void {
  port = next;
}

/** Null means nothing is hosting; the tick declines and logs, never guesses. */
export function bridgeSendPort(): BridgeSendPort | null {
  return port;
}

/** What the port needs from the runtime; shaped for `MultiProfileRuntime`. */
export interface BridgeRuntimePort {
  sendGroupTextAsOwner(groupId: number, text: string): Promise<T.AChatItem[]>;
  sendGroupComposedAsOwner(groupId: number, composed: T.ComposedMessage[]): Promise<T.AChatItem[]>;
  updateGroupItemAsOwner(groupId: number, itemId: number, msgContent: T.MsgContent): Promise<void>;
  deleteGroupItemsBroadcastAsOwner(groupId: number, itemIds: readonly number[]): Promise<void>;
}

/** The still travels inside the message. This much of it still fits beside a very long text. */
const SMALL_PREVIEW_CHARS = 4000;
const TOO_LARGE = /largeMsg/i;

/** For the panel. The core's own answer is in the log line beside it. */
const inWords = (fault: string): string => (TOO_LARGE.test(fault) ? 'the message would have been too large' : 'SimpleX refused it, and its answer is in the server log');

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The still: the channel's own, or one made from the file. A message without one is still sent. */
async function previewFor(filePath: string, media: PostMedia): Promise<string> {
  if (media.preview) return media.preview;
  try {
    const picture = media.kind === 'video' ? await stillOf(filePath) : await readFile(filePath);
    return (await buildCoverPreview(picture)) ?? '';
  } catch (err) {
    log.warn(`bridge: no still could be made for a ${media.kind} (${reason(err)}); sending it without one.`);
    return '';
  }
}

async function smaller(preview: string): Promise<string> {
  try {
    const bytes = Buffer.from(preview.slice(preview.indexOf(',') + 1), 'base64');
    return (await buildCoverPreview(bytes, SMALL_PREVIEW_CHARS)) ?? '';
  } catch {
    return '';
  }
}

async function contentFor(filePath: string, media: PostMedia): Promise<SentContent> {
  if (media.kind === 'file') return { type: 'file' };
  if (media.kind === 'image') return { type: 'image', image: await previewFor(filePath, media) };
  const seconds = Math.round(media.seconds ?? (await probeMedia(filePath)).durationSeconds ?? 0);
  if (media.kind === 'voice') return { type: 'voice', duration: seconds };
  return { type: 'video', image: await previewFor(filePath, media), duration: seconds };
}

function firstSent(items: T.AChatItem[], content: SentContent, fileNote: string | null): BridgeSentMessage {
  const item = items[0];
  if (item === undefined) return { itemId: null, sharedMsgId: null, raw: null, content, fileNote };
  return {
    itemId: item.chatItem.meta.itemId,
    sharedMsgId: item.chatItem.meta.itemSharedMsgId ?? null,
    raw: item,
    content,
    fileNote,
  };
}

export function sdkBridgePort(runtime: BridgeRuntimePort): BridgeSendPort {
  return {
    async sendText(groupId, text) {
      return firstSent(await runtime.sendGroupTextAsOwner(groupId, text), { type: 'text' }, null);
    },
    async sendFile(groupId, filePath, caption, media) {
      const attempt = async (content: SentContent, note: string | null): Promise<BridgeSentMessage> =>
        firstSent(
          await runtime.sendGroupComposedAsOwner(groupId, [
            { fileSource: { filePath }, msgContent: { ...content, text: caption }, mentions: {} },
          ]),
          content,
          note,
        );
      const content = await contentFor(filePath, media);
      let fault: string;
      try {
        return await attempt(content, null);
      } catch (error) {
        fault = describeChatError(error);
      }
      // A still that does not fit beside the words makes the core refuse the whole message.
      if ('image' in content && content.image !== '' && TOO_LARGE.test(fault)) {
        try {
          return await attempt({ ...content, image: await smaller(content.image) }, null);
        } catch (error) {
          fault = describeChatError(error);
        }
      }
      // ── TO THE ATTACHMENT, NOT TO NOTHING (D-214) ───────────────────────────
      //
      // The file as a plain attachment keeps it reachable, and only if that fails too do the words
      // go alone: an announcement without its file is a smaller loss than none. Both are said in
      // the panel's log, because a fallback hides the fault it stands in for.
      log.error(`bridge: sending group ${String(groupId)} a ${content.type} failed (${fault}); retrying as a plain attachment.`);
      if (content.type !== 'file') {
        try {
          return await attempt({ type: 'file' }, `It arrived as a file to download and not as a ${content.type}: ${inWords(fault)}.`);
        } catch (error) {
          fault = describeChatError(error);
        }
      }
      log.error(`bridge: the attachment for group ${String(groupId)} failed too (${fault}); forwarding the text without it.`);
      return firstSent(await runtime.sendGroupTextAsOwner(groupId, caption), { type: 'text' }, `The file could not be sent: ${inWords(fault)}.`);
    },
    async updateText(groupId, itemId, text, content) {
      try {
        await runtime.updateGroupItemAsOwner(groupId, itemId, { ...content, text });
      } catch (error) {
        if (!('image' in content) || content.image === '' || !TOO_LARGE.test(describeChatError(error))) throw error;
        // As above: longer words can leave no room for the still.
        await runtime.updateGroupItemAsOwner(groupId, itemId, { ...content, image: await smaller(content.image), text });
      }
    },
    async deleteBroadcast(groupId, itemIds) {
      await runtime.deleteGroupItemsBroadcastAsOwner(groupId, itemIds);
    },
  };
}
