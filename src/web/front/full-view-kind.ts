/**
 * What a full-view token is and which rows carry one (CCB-S6-025, D-286).
 *
 * Apart from `full-view.ts` because the row's markup (`render.ts`) and the view's answer
 * must decide "may this open" with ONE function, and those two files import each other.
 */

import type { PublicItem } from '../../db/public-archive.js';

/** The whole vocabulary of a token on the wire. Nothing else is ever accepted as one. */
export const VIEW_TOKEN = /^[A-Za-z0-9_-]{1,64}$/;

/** A post's token. It names a post of the stream and carries no address. */
export function viewToken(messageId: number): string {
  return `m${String(messageId)}`;
}

/** The post a token names, or null. An allow-list: `m` and a plain positive integer. */
export function viewMessageId(token: string): number | null {
  const m = /^m([1-9][0-9]{0,15})$/.exec(token);
  if (!m) return null;
  const id = Number.parseInt(m[1] ?? '', 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export type ViewKind = 'picture' | 'animated' | 'video' | 'cover';

/**
 * What of a DECORATED item opens in the full view, or null. Pictures, animated pictures,
 * song covers and videos; never a voice message, a file or an outside provider's video card.
 */
export function openableKind(it: PublicItem): ViewKind | null {
  if (it.song) return it.song.hasCover ? 'cover' : null;
  if (it.video && it.type === 'link') return null;
  const frame = it.frame;
  if (frame) {
    if (frame.state !== 'ready') return null;
    if (frame.kind === 'video') return 'video';
    if (frame.kind !== 'image') return null;
    return it.animation && it.animation.mode !== 'too-large' ? 'animated' : 'picture';
  }
  return it.type === 'image' && it.hasMedia ? 'picture' : null;
}

/** The attribute a row's picture, cover or video carries when it opens, or nothing. */
export function viewAttr(it: PublicItem): string {
  return openableKind(it) ? ` data-view="${viewToken(it.id)}"` : '';
}
