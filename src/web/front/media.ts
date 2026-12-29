/**
 * What a card needs beyond its row (CCB-S6-004): the instance's media switches applied to a
 * song, a picture's size so its space is reserved, and, for the seamless look, the message a
 * reply answers. Reads only through the published views, with the instance's group list.
 */

import { playability, playableOf } from '../../media/video-playable.js';
import { cut } from './cut.js';
import { placeSources, tintSources } from './sources.js';
import { roundPicture } from './talk-art.js';
import { ARRIVAL_LIMIT_MINUTES, ARRIVAL_WORDS } from './arrive.js';
import { GIF_WORDS } from './gifs.js';
import { animationOf, tooLargeToPlay } from '../../media/animation.js';
import { hasGifVideo } from '../../media/gif-video.js';
import { memberPictureIds } from '../../db/member-pictures.js';
import { resolve, sep } from 'node:path';
import { openPicture, pictureKind } from '../../media/picture.js';
import {
  getPublishedItemsById,
  type PublicItem,
} from '../../db/public-archive.js';
import type { EmbedSettings } from '../../db/embeds.js';
import type { Queryable } from '../../db/pool.js';
import { readMediaFile } from '../../media/at-rest.js';
import { log } from '../../log.js';

type Size = { width: number; height: number; anim?: 'plays' | 'large' };

const sizes = new Map<string, Size | null>();
const SIZE_CACHE_MAX = 2000;

async function pictureSize(mediaRoot: string, mediaPath: string): Promise<Size | null> {
  const cached = sizes.get(mediaPath);
  if (cached !== undefined) return cached;
  const root = resolve(mediaRoot);
  const file = resolve(root, mediaPath);
  let size: Size | null = null;
  if (file.startsWith(root + sep)) {
    try {
      const bytes = await readMediaFile(file);
      const meta = await openPicture(bytes).metadata();
      if (meta.width && meta.height) {
        // Orientations 5 to 8 turn the picture a quarter, and the browser honours them.
        const turned = (meta.orientation ?? 1) >= 5;
        size = turned
          ? { width: meta.height, height: meta.width }
          : { width: meta.width, height: meta.height };
        const animation = animationOf(bytes);
        if (animation) size.anim = tooLargeToPlay(animation, bytes.length) ? 'large' : 'plays';
      }
    } catch (error) {
      // The picture still shows; only its space is not reserved. The media route reports a
      // file that cannot be served.
      log.debug(
        `Media: size of a published picture is unreadable (${
          error instanceof Error ? error.message : String(error)
        }).`,
      );
      return null;
    }
  }
  if (sizes.size >= SIZE_CACHE_MAX) sizes.clear();
  sizes.set(mediaPath, size);
  return size;
}

export async function decorateItems(
  db: Queryable,
  mediaRoot: string,
  items: PublicItem[],
  s: EmbedSettings,
  seamless: boolean,
  opts: { stripOn: boolean; lang?: unknown; live?: boolean; now?: number; asked?: boolean },
): Promise<PublicItem[]> {
  // In the conversation look a question that is on the page itself is not read a second time.
  const here = new Set(opts.asked === true ? items.map((i) => i.id) : []);
  const parentIds = seamless ? items.flatMap((i) => (i.replyToId === null || here.has(i.replyToId) ? [] : [i.replyToId])) : [];
  // Through the same gate as everything else: an unpublished parent is not quoted.
  const [parents, pictures] = await Promise.all([
    getPublishedItemsById(db, parentIds, s),
    seamless && s.memberPictures ? memberPictureIds(db, items.map((i) => i.id)) : new Map<number, string>(),
  ]);
  for (const it of items) {
    it.picture = pictures.get(it.id);
    if (!s.showReactions) it.reactions = [];
    if (it.song) {
      if (!s.media.image) it.song.hasCover = false;
      if (!s.media.voice) it.song.hasAudio = false;
    }
    if (seamless && it.replyToId !== null) {
      const parent = parents.get(it.replyToId);
      const text = parent?.textBody?.replace(/\s+/g, ' ').trim() || parent?.song?.title || '';
      it.replyTo = parent && s.media[parent.type]
        ? {
            name: parent.senderDisplayName,
            text: text.length > 80 ? `${cut(text, 79)}…` : text,
          }
        : null;
    }
  }
  if (opts.asked === true) {
    // The question above an answer is a whole message of its own, drawn like any other. One step
    // and no further: what the question itself answered is not asked for.
    const shown = [...parents.values()].filter((p) => s.media[p.type]);
    for (const p of shown) p.replyToId = null;
    const kept = await decorateItems(db, mediaRoot, shown, s, seamless, { ...opts, asked: false });
    for (const it of items) it.asked = it.replyToId === null ? undefined : kept.find((p) => p.id === it.replyToId);
  }
  await placeSources(db, items, s);
  // Only the conversation look colours a channel.
  if (opts.asked === true) await tintSources(db, items);
  const cards = items.flatMap((it) =>
    it.video && it.type === 'link' && s.video.embed && s.video.providers.includes(it.video.provider) ? [it.video] : [],
  );
  if (cards.length > 0) {
    const known = await playability(db, cards);
    for (const v of cards) v.playable = playableOf(known, v);
  }
  // In the conversation look, whose cards are wide, a small still is not stretched over one
  // (CCB-S6-055). The rows keep their cards as they were.
  if (cards.length > 0 && opts.asked === true) {
    const { rows } = await db.query<{ id: string | number; media_width: number | null }>(
      'SELECT id, media_width FROM messages WHERE id = ANY($1::bigint[])',
      [items.filter((it) => it.video && it.type === 'link').map((it) => it.id)],
    );
    for (const it of items) if (it.video && it.type === 'link') it.video.smallStill = (rows.find((r) => Number(r.id) === it.id)?.media_width ?? 0) < 1000;
  }
  await frameMedia(db, mediaRoot, items, s, opts);
  if (opts.asked === true) {
    for (const it of items) {
      const own = it.replyToId === null || !here.has(it.replyToId) ? undefined : items.find((p) => p.id === it.replyToId);
      if (own) it.asked = { ...own, replyToId: null, asked: undefined };
    }
  }
  return items;
}

/** The box a post's file is shown in (CCB-S6-009). */
export interface MediaFrame {
  kind: 'image' | 'video' | 'voice' | 'file';
  state: 'ready' | 'arriving' | 'failed' | 'gone';
  width: number;
  height: number;
  /** The real pixels of the file, where they are known. The box above is scaled from them. */
  own?: { width: number; height: number } | null;
  /** The preview that came with the message exists and may be asked for. */
  preview: boolean;
  /** Epoch ms after which an arriving file counts as not arrived. */
  until: number;
  note: string;
  failedNote: string;
}

const PREVIEW = /^data:image\/(?:jpe?g|png);base64,([A-Za-z0-9+/=]+)$/;

/** The preview a message carried, as bytes, or null. */
export function previewBytes(dataUri: unknown): Buffer | null {
  if (typeof dataUri !== 'string' || dataUri.length > 400_000) return null;
  const base64 = PREVIEW.exec(dataUri)?.[1];
  return base64 ? Buffer.from(base64, 'base64') : null;
}

export async function publishedPreview(
  db: Queryable,
  messageId: number,
): Promise<Buffer | null> {
  const { rows } = await db.query<{ preview: string | null }>(
    `SELECT raw_json #>> '{chatItem,content,msgContent,image}' AS preview FROM messages WHERE id = $1`,
    [messageId],
  );
  const bytes = previewBytes(rows[0]?.preview);
  if (!bytes) return null;
  try {
    // Re-encoded, which leaves every bit of metadata behind.
    return await openPicture(bytes, { pixels: 4_000_000 }).rotate().jpeg({ quality: 80 }).toBuffer();
  } catch {
    return null;
  }
}

/** Width over height from the preview, unless the file's own header plainly disagrees. */
function shape(
  preview: { width: number; height: number } | null,
  file: { width: number; height: number } | null,
): { width: number; height: number } | null {
  if (preview && file) {
    const off = Math.abs(preview.width / preview.height / (file.width / file.height) - 1);
    return off > 0.03 ? file : preview;
  }
  return preview ?? file;
}

async function frameMedia(
  db: Queryable,
  mediaRoot: string,
  items: PublicItem[],
  s: EmbedSettings,
  opts: { stripOn: boolean; lang?: unknown; live?: boolean; now?: number },
): Promise<void> {
  const wanted = items.filter(
    (i) => !i.song && ['image', 'video', 'voice', 'file'].includes(i.type) && s.media[i.type],
  );
  if (wanted.length === 0) return;
  const { rows } = await db.query<{
    id: string | number;
    preview: string | null;
    has_file: boolean;
    media_path: string | null;
    servable: boolean;
    media_error: string | null;
    captured_at: string | Date;
    media_width: number | null;
    media_height: number | null;
    media_derived_path: string | null;
    media_strip_skipped: string | null;
  }>(
    `SELECT m.id, m.raw_json #>> '{chatItem,content,msgContent,image}' AS preview,
            (m.raw_json #> '{chatItem,file}') IS NOT NULL AS has_file, m.media_path,
            (m.media_derived_path IS NOT NULL) AS servable,
            m.media_error, m.captured_at, m.media_width, m.media_height,
            m.media_derived_path, m.media_strip_skipped
       FROM messages m
       JOIN published_messages p ON p.id = m.id
      WHERE m.id = ANY($1::bigint[])`,
    [wanted.map((i) => i.id)],
  );
  const words = ARRIVAL_WORDS[opts.lang === 'de' ? 'de' : 'en'];
  const now = opts.now ?? Date.now();
  for (const row of rows) {
    const item = wanted.find((i) => i.id === Number(row.id));
    if (!item) continue;
    const kind = item.type as MediaFrame['kind'];
    const until = new Date(row.captured_at).getTime() + ARRIVAL_LIMIT_MINUTES * 60_000;
    const late = now > until;
    // A file stored before derivatives existed is made servable on request: after the limit
    // it is left to that, rather than called missing.
    let state: MediaFrame['state'];
    // An animation is never shown before its stripped copy exists: how it plays is read from
    // that copy, in this same pass.
    const moves = /\.(gif|webp)$/i.test(row.media_path ?? '');
    // Withheld for good (D-298): no box, no link, and no word that there was a file.
    if (row.media_strip_skipped !== null) state = 'gone';
    else if (row.media_path !== null && (row.servable || (late && !(moves && kind === 'image')))) {
      state = 'ready';
    }
    else if (row.media_path === null && (row.media_error !== null || late)) {
      state = opts.live === true && row.has_file ? 'failed' : 'gone';
    } else if (row.media_path === null && !row.has_file) continue;
    else state = 'arriving';
    const served = row.media_derived_path;
    // Said under a voice message and a document; a picture and a video say it in the full
    // view. The same test there: the switch is on and what is served is the cleaned copy.
    if (opts.stripOn && served !== null && (kind === 'voice' || kind === 'file')) {
      item.cleanedNote = opts.lang === 'de' ? 'Metadaten entfernt' : 'Metadata removed';
    }
    if (kind === 'image' && state === 'ready' && served !== null) {
      const picture = await pictureSize(mediaRoot, served);
      item.mediaSize = picture && { width: picture.width, height: picture.height };
      if (item.channelPost) item.round = await roundPicture(mediaRoot, served);
      if (picture?.anim) {
        const video =
          picture.anim === 'large' && (await hasGifVideo(resolve(mediaRoot, served)));
        item.animation = {
          mode: picture.anim === 'plays' ? 'plays' : video ? 'video' : 'too-large',
          words: GIF_WORDS[opts.lang === 'de' ? 'de' : 'en'],
        };
      }
    }
    const bytes = previewBytes(row.preview);
    const meta = bytes && pictureKind(bytes) !== null ? await openPicture(bytes).metadata().catch(() => null) : null;
    const size = shape(
      meta?.width && meta.height ? { width: meta.width, height: meta.height } : null,
      row.media_width && row.media_height
        ? { width: row.media_width, height: row.media_height }
        : (item.mediaSize ?? null),
    ) ?? (kind === 'video' ? { width: 16, height: 9 } : { width: 4, height: 3 });
    // Scaled up, so the column (or the height limit) decides and not the preview's few pixels.
    // A finished picture keeps its own size when it is smaller than that.
    const own = kind === 'image' && state === 'ready' ? item.mediaSize : null;
    const scale = (own ? Math.max(own.width, own.height) : 1600) / Math.max(size.width, size.height);
    item.frame = {
      kind,
      state,
      width: Math.round(size.width * scale),
      height: Math.round(size.height * scale),
      own:
        kind === 'image'
          ? (own ?? null)
          : kind === 'video' && row.media_width && row.media_height
            ? { width: row.media_width, height: row.media_height }
            : null,
      preview: bytes !== null,
      until,
      note: words[kind][0],
      failedNote: words[kind][1],
    };
  }
  // A post that was nothing but a file that never came is not shown at all on a fresh load.
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i] as PublicItem;
    if (item.frame?.state === 'gone' && !item.textBody && item.links.length === 0) items.splice(i, 1);
  }
}
