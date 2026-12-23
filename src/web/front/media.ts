/**
 * What a card needs beyond its row (CCB-S6-004): the instance's media switches applied to a
 * song, a picture's size so its space is reserved, and, for the seamless look, the message a
 * reply answers. Reads only through the published views, with the instance's group list.
 */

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

type Size = { width: number; height: number };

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
      const meta = await sharp(await readMediaFile(file)).metadata();
      if (meta.width && meta.height) {
        // Orientations 5 to 8 turn the picture a quarter, and the browser honours them.
        const turned = (meta.orientation ?? 1) >= 5;
        size = turned
          ? { width: meta.height, height: meta.width }
          : { width: meta.width, height: meta.height };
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
    if (it.song) {
      if (!s.media.image) it.song.hasCover = false;
      if (!s.media.voice) it.song.hasAudio = false;
    }
    if (it.type === 'image' && it.hasMedia && s.media.image) {
      const media = await getPublishedMedia(db, it.id, s.groupIds);
      it.mediaSize = media ? await pictureSize(mediaRoot, media.mediaPath) : null;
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
  return items;
}
