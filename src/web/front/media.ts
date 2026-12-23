/**
 * What a card needs beyond its row (CCB-S6-004): the instance's media switches applied to a
 * song, a picture's size so its space is reserved, and, for the seamless look, the message a
 * reply answers. Reads only through the published views, with the instance's group list.
 */

import { ARRIVAL_LIMIT_MINUTES, ARRIVAL_WORDS } from './arrive.js';
import { GIF_WORDS } from './gifs.js';
import { animationOf, tooLargeToPlay } from '../../media/animation.js';
import { memberPictureIds } from '../../db/member-pictures.js';
import { resolve, sep } from 'node:path';
import sharp from 'sharp';
import {
  getPublishedItemsById,
  getPublishedMedia,
  type PublicItem,
} from '../../db/public-archive.js';
import type { EmbedSettings } from '../../db/embeds.js';
import type { Queryable } from '../../db/pool.js';
import { readMediaFile } from '../../media/at-rest.js';
import { log } from '../../log.js';

type Size = { width: number; height: number; tooLarge?: boolean };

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
      const meta = await sharp(bytes).metadata();
      if (meta.width && meta.height) {
        // Orientations 5 to 8 turn the picture a quarter, and the browser honours them.
        const turned = (meta.orientation ?? 1) >= 5;
        size = turned
          ? { width: meta.height, height: meta.width }
          : { width: meta.width, height: meta.height };
        const animation = animationOf(bytes);
        if (animation) size.tooLarge = tooLargeToPlay(animation, bytes.length);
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
  opts: { lang?: unknown; live?: boolean; now?: number } = {},
): Promise<PublicItem[]> {
  const parentIds = seamless ? items.flatMap((i) => (i.replyToId === null ? [] : [i.replyToId])) : [];
  // Through the same gate as everything else: an unpublished parent is not quoted.
  const parents = await getPublishedItemsById(db, parentIds, s.groupIds);
  const pictures =
    seamless && s.memberPictures
      ? await memberPictureIds(db, items.map((i) => i.id))
      : new Map<number, string>();
  for (const it of items) {
    it.picture = pictures.get(it.id);
    if (!s.showReactions) it.reactions = [];
    if (it.song) {
      if (!s.media.image) it.song.hasCover = false;
      if (!s.media.voice) it.song.hasAudio = false;
    }
    if (it.type === 'image' && it.hasMedia && s.media.image) {
      const media = await getPublishedMedia(db, it.id, s.groupIds);
      const size = media ? await pictureSize(mediaRoot, media.mediaPath) : null;
      it.mediaSize = size && { width: size.width, height: size.height };
      if (size?.tooLarge !== undefined) {
        it.animation = {
          tooLarge: size.tooLarge,
          words: GIF_WORDS[opts.lang === 'de' ? 'de' : 'en'],
        };
      }
    }
    if (seamless && it.replyToId !== null) {
      const parent = parents.get(it.replyToId);
      const text = parent?.textBody?.replace(/\s+/g, ' ').trim() || parent?.song?.title || '';
      it.replyTo = parent && s.media[parent.type]
        ? {
            name: parent.senderDisplayName,
            text: text.length > 80 ? `${text.slice(0, 79)}…` : text,
          }
        : null;
    }
  }
  await frameMedia(db, items, s, opts);
  return items;
}

/** The box a post's file is shown in (CCB-S6-009). */
export interface MediaFrame {
  kind: 'image' | 'video' | 'voice' | 'file';
  state: 'ready' | 'arriving' | 'failed' | 'gone';
  width: number;
  height: number;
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
    return await sharp(bytes, { limitInputPixels: 4_000_000 }).rotate().jpeg({ quality: 80 }).toBuffer();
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
  items: PublicItem[],
  s: EmbedSettings,
  opts: { lang?: unknown; live?: boolean; now?: number },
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
  }>(
    `SELECT m.id, m.raw_json #>> '{chatItem,content,msgContent,image}' AS preview,
            (m.raw_json #> '{chatItem,file}') IS NOT NULL AS has_file, m.media_path,
            (m.media_derived_path IS NOT NULL OR m.media_strip_skipped IS NOT NULL) AS servable,
            m.media_error, m.captured_at, m.media_width, m.media_height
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
    if (row.media_path !== null && (row.servable || late)) state = 'ready';
    else if (row.media_path === null && (row.media_error !== null || late)) {
      state = opts.live === true && row.has_file ? 'failed' : 'gone';
    } else if (row.media_path === null && !row.has_file) continue;
    else state = 'arriving';
    const bytes = previewBytes(row.preview);
    const meta = bytes ? await sharp(bytes).metadata().catch(() => null) : null;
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
