/**
 * The music transport (CCB-S5-044, D-216): the two proven send shapes, and
 * nothing else.
 *
 * ── THE COVER DECIDES THE SHAPE (the Stage-0 proof, as a contract) ───────────
 *
 * WITH a cover: ONE message, `MsgContent.Video` carrying the static-image MP4,
 * the title as its caption, the cover as the embedded preview (the still the
 * client draws before the file is fetched), and the duration the player shows.
 *
 * WITHOUT one: the title as its OWN message first, then the bare voice player -
 * `MsgContent.Voice` with `text: ""`, because an empty caption is what produces
 * the bare player rather than a framed one (measured in Stage 0, not inferred).
 *
 * A track without a cover is a normal state that changes the shape, never an
 * error that blocks the send.
 *
 * ── DEGRADATION, THE D-214 RULE ──────────────────────────────────────────────
 *
 * A new branch's failure must cost no more than the branch added. A video send
 * that fails retries as a plain FILE attachment (the always-worked shape), and
 * only then does the title go alone; a voice send does the same. Each step is
 * logged through `describeChatError`, because the fallback hides the fault by
 * design and the log line is the only record the player was lost.
 *
 * The recital-port pattern throughout: sends are BY GROUP ID, the port is a
 * module singleton the host sets and clears, and null means nothing is hosting.
 */

import type { T } from '@simplex-chat/types';
import { buildCoverPreview } from './avatar.js';
import { describeChatError } from './runtime/chat-error.js';
import { log } from '../log.js';
import { status } from '../web/status.js';
import { readFile } from 'node:fs/promises';

export interface MusicSentMessage {
  itemId: number | null;
  sharedMsgId: string | null;
  raw: unknown;
}

export interface MusicSendPort {
  /** The one-message video shape: encoded MP4, caption, preview, duration. */
  sendVideo(
    groupId: number,
    mp4Path: string,
    caption: string,
    coverPath: string,
    durationSeconds: number,
    /** The message this song answers (CCB-S6-050). Absent when nobody asked. */
    inReplyTo?: number,
  ): Promise<MusicSentMessage>;
  /** The coverless shape's second half: the bare player (empty caption). */
  sendVoice(groupId: number, audioPath: string, durationSeconds: number, inReplyTo?: number): Promise<MusicSentMessage>;
  /** The coverless shape's first half, and every refusal line. */
  sendText(groupId: number, text: string, inReplyTo?: number): Promise<MusicSentMessage>;
}

let port: MusicSendPort | null = null;

export function setMusicSendPort(p: MusicSendPort | null): void {
  port = p;
}

/** Null means nothing is hosting; callers decline and log, never guess. */
export function musicSendPort(): MusicSendPort | null {
  return port;
}

/** What the port needs from the runtime; the bridge-port subset. */
export interface MusicRuntimePort {
  sendGroupTextAsOwner(groupId: number, text: string, inReplyTo?: number): Promise<T.AChatItem[]>;
  sendGroupComposedAsOwner(groupId: number, composed: T.ComposedMessage[]): Promise<T.AChatItem[]>;
}

function firstSent(items: T.AChatItem[]): MusicSentMessage {
  const item = items[0];
  if (item === undefined) return { itemId: null, sharedMsgId: null, raw: null };
  return {
    itemId: item.chatItem.meta.itemId,
    sharedMsgId: item.chatItem.meta.itemSharedMsgId ?? null,
    raw: item,
  };
}

export function sdkMusicPort(runtime: MusicRuntimePort): MusicSendPort {
  const composedSend = async (
    groupId: number,
    filePath: string,
    msgContent: T.MsgContent,
    inReplyTo: number | undefined,
  ): Promise<MusicSentMessage> =>
    firstSent(
      await runtime.sendGroupComposedAsOwner(groupId, [
        { fileSource: { filePath }, msgContent, mentions: {}, ...(inReplyTo === undefined ? {} : { quotedItemId: inReplyTo }) },
      ]),
    );

  const degradeToFile = async (
    groupId: number,
    filePath: string,
    caption: string,
    error: unknown,
    what: string,
    inReplyTo: number | undefined,
  ): Promise<MusicSentMessage> => {
    // The message it answers was deleted. There is nothing wrong with the file, and no more to try.
    if (inReplyTo !== undefined && /invalidQuote/i.test(describeChatError(error))) throw error;
    log.error(
      `music: sending group ${String(groupId)} ${what} failed (${describeChatError(error)}); retrying as a plain attachment.`,
    );
    status.error(
      `Music: ${what} for group ${String(groupId)} degraded to a plain attachment: ${describeChatError(error)}`,
    );
    try {
      return await composedSend(groupId, filePath, { type: 'file', text: caption }, inReplyTo);
    } catch (fileError) {
      // D-223: the caption-as-text last resort is deliberately GONE. It sent
      // a line that read as success over a play that never played - the worst
      // possible outcome, the operator's words - and the fourth live test got
      // exactly that line, twice. Total failure now throws; the music lane
      // catches it and says so in a locked line naming the failure.
      log.error(
        `music: the attachment retry for group ${String(groupId)} failed too (${describeChatError(fileError)}); the play FAILED and the lane will say so.`,
      );
      status.error(
        `Music: ${what} for group ${String(groupId)} could not be delivered at all: ${describeChatError(fileError)}`,
      );
      throw fileError instanceof Error ? fileError : new Error(describeChatError(fileError));
    }
  };

  return {
    async sendVideo(groupId, mp4Path, caption, coverPath, durationSeconds, inReplyTo) {
      // The preview keeps the cover's shape (buildCoverPreview, D-214) - a
      // sleeve is not round, and it is not square either.
      let preview: string | null = null;
      try {
        preview = await buildCoverPreview(await readFile(coverPath));
      } catch (error) {
        log.warn(
          `music: cover preview for group ${String(groupId)} failed (${String(error)}); the video goes without one.`,
        );
      }
      const msgContent: T.MsgContent = {
        type: 'video',
        text: caption,
        image: preview ?? '',
        duration: durationSeconds,
      };
      try {
        return await composedSend(groupId, mp4Path, msgContent, inReplyTo);
      } catch (error) {
        return await degradeToFile(groupId, mp4Path, caption, error, 'a music video', inReplyTo);
      }
    },
    async sendVoice(groupId, audioPath, durationSeconds, inReplyTo) {
      // `text: ""` IS the bare player (Stage 0, measured). The title travelled
      // in its own message already, so a failure here degrades with an empty
      // caption too - the title must not arrive twice.
      const msgContent: T.MsgContent = { type: 'voice', text: '', duration: durationSeconds };
      try {
        return await composedSend(groupId, audioPath, msgContent, inReplyTo);
      } catch (error) {
        return await degradeToFile(groupId, audioPath, '', error, 'a voice player', inReplyTo);
      }
    },
    async sendText(groupId, text, inReplyTo) {
      return firstSent(await runtime.sendGroupTextAsOwner(groupId, text, inReplyTo));
    },
  };
}
