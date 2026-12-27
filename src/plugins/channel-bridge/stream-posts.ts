/**
 * A channel post as a post of the stream (CCB-S6-038, D-299).
 *
 * The group hears a post as an announcement, up to several times and sometimes several posts in
 * one message. A stream that ticked the channel shows the POST: one row in `messages`, written
 * when it was first carried into a group, following every change and deletion in the channel.
 * From there it is a post like any other. Its file goes through the same store, the same
 * screening and the same cleaning as a member's, and nothing uncleaned is served.
 *
 * It is stored whether or not the channel is public. What publishes it is the channel's own
 * switch, asked on every read by `message_publish_state`, and a stream's tick.
 */

import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Queryable } from '../../db/pool.js';
import { replaceLinks } from '../../db/messages.js';
import { extractLinks, linksToSearchText } from '../../capture/links.js';
import { dateBucket, mimeForFileName } from '../../capture/media.js';
import type { CapturedMessage, CapturedType } from '../../capture/message.js';
import { captureVideoLink } from '../../capture/video.js';
import { readVideoSize } from '../../capture/video-size.js';
import { writeMediaFile } from '../../media/at-rest.js';
import { stripAndRecord } from '../../media/pipeline.js';
import { enqueueScreeningScan } from '../../queue/index.js';
import { log } from '../../log.js';
import { status } from '../../web/status.js';

export interface StreamPostDeps {
  db: Queryable;
  /** Where the archive keeps files. Null when nothing is hosting: then no post gets a row. */
  archiveMediaRoot?: string | null;
  /** For a linked video's still, as for a member's link. */
  fetchImpl?: typeof fetch;
}

interface PostRow {
  id: string | number;
  source_group_id: string | number;
  item_id: string | number;
  shared_msg_id: string | null;
  text_body: string;
  formatted: unknown;
  posted_at: string | Date;
  deleted_at: string | Date | null;
  media_path: string | null;
  media_state: string;
  channel_key: string;
  channel_name: string;
}

/** What identifies a post wherever it is heard. An old one without a shared id has only its item. */
const refOf = (p: Pick<PostRow, 'shared_msg_id' | 'source_group_id' | 'item_id'>): string =>
  p.shared_msg_id ?? `item:${String(p.source_group_id)}:${String(p.item_id)}`;

async function loadPost(db: Queryable, postId: number): Promise<PostRow | null> {
  const { rows } = await db.query<PostRow>(
    `SELECT p.*, c.channel_key, c.channel_name
       FROM cinderella_bridge_posts p
       JOIN cinderella_bridge_channels c
         ON c.bot_profile_id = p.bot_profile_id AND c.source_group_id = p.source_group_id
      WHERE p.id = $1`,
    [postId],
  );
  return rows[0] ?? null;
}

/** The post as the link and video readers of capture take it. They read these fields only. */
const asCaptured = (p: PostRow, at: string): CapturedMessage =>
  ({ text: p.text_body, sentAt: at, linkPreview: undefined }) as CapturedMessage;

function typeOf(mime: string | null, hasLinks: boolean): CapturedType {
  if (mime === null) return hasLinks ? 'link' : 'text';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  return mime.startsWith('audio/') ? 'voice' : 'file';
}

/**
 * Makes the archive's row say what the post says now. With `create` a missing row is written;
 * without, a post that was never carried stays out. Returns the row's id, or null for none.
 */
export async function syncStreamPost(
  deps: StreamPostDeps,
  postId: number,
  opts: { create: boolean },
): Promise<number | null> {
  const { db } = deps;
  const post = await loadPost(db, postId);
  if (post === null) return null;
  const ref = refOf(post);
  const find = async (): Promise<{ id: number; text: string | null; media: string | null } | null> => {
    const { rows } = await db.query<{ id: string; text_body: string | null; media_path: string | null }>(
      `SELECT id, text_body, media_path FROM messages
        WHERE channel_post AND bridge_channel_key = $1 AND channel_post_ref = $2`,
      [post.channel_key, ref],
    );
    return rows[0] ? { id: Number(rows[0].id), text: rows[0].text_body, media: rows[0].media_path } : null;
  };

  let row = await find();
  if (post.deleted_at !== null) {
    if (row) await db.query('UPDATE messages SET group_deleted = TRUE WHERE id = $1', [row.id]);
    return row?.id ?? null;
  }
  if (row === null && (!opts.create || !deps.archiveMediaRoot)) return null;

  const file = post.media_state === 'stored' ? post.media_path : null;
  const text = post.text_body.trimEnd();
  // Nothing to show: a file that was too large or never came, with no word beside it.
  if (row === null && text === '' && file === null) return null;

  const at = new Date(post.posted_at).toISOString();
  const captured = asCaptured(post, at);
  const links = extractLinks(captured);
  const linksText = linksToSearchText(links);
  const mime = file === null ? null : mimeForFileName(basename(file));
  const type = typeOf(mime, links.length > 0);
  const searchBody = [text, linksText].filter(Boolean).join(' ');
  const rawJson = JSON.stringify({
    channelPost: true,
    ...(Array.isArray(post.formatted) ? { chatItem: { formattedText: post.formatted as unknown[] } } : {}),
  });

  const fresh = row === null;
  if (row === null) {
    // The channel is a group of the core and the post an item in it, so the row has a real
    // address of its own and stands in no group that members talk in.
    await db.query(
      `INSERT INTO messages
         (group_id, group_msg_id, shared_msg_id, sender_member_id, sender_display_name, sent_at,
          type, text_body, links_text, raw_json, is_bot, bot_category, bot_lang, search_body,
          mentions_scanned, bridge_channel_key, bridge_channel_name, channel_post, channel_post_ref)
       VALUES ($1, $2, $3, $4, $5, $6, $7::message_type, $8, $9, $10::jsonb, TRUE, 'bridge', 'en',
               $11, TRUE, $12, $5, TRUE, $13)
       ON CONFLICT DO NOTHING`,
      [
        Number(post.source_group_id),
        Number(post.item_id),
        post.shared_msg_id,
        `channel:${post.channel_key}`,
        post.channel_name,
        at,
        type,
        text === '' ? null : text,
        linksText,
        rawJson,
        searchBody,
        post.channel_key,
        ref,
      ],
    );
    row = await find();
    if (row === null) {
      throw new Error(
        `channel post ${String(postId)} got no row: group ${String(post.source_group_id)}, item ` +
          `${String(post.item_id)} is already another message of the archive`,
      );
    }
    await db.query('UPDATE cinderella_bridge_posts SET archive_message_id = $2 WHERE id = $1', [postId, row.id]);
  } else {
    await db.query(
      `UPDATE messages
          SET text_body = $2, links_text = $3, search_body = $4, raw_json = $5::jsonb,
              sender_display_name = $6, bridge_channel_name = $6,
              type = CASE WHEN media_path IS NULL OR $8 THEN $7::message_type ELSE type END
        WHERE id = $1`,
      [row.id, text === '' ? null : text, linksText, searchBody, rawJson, post.channel_name, type, file !== null],
    );
  }
  if (fresh || (row.text ?? '') !== text) await replaceLinks(db, row.id, links.map((l) => ({
    url: l.url,
    title: l.title ?? null,
    description: l.description ?? null,
  })));

  if (deps.archiveMediaRoot) {
    if (file !== null && row.media === null) {
      await storeFile(deps, deps.archiveMediaRoot, row.id, postId, file, mime ?? '', at);
    } else if (
      // Its own picture, whose first copy may have been swept meanwhile, stays its picture.
      (row.media === null || basename(row.media).startsWith('thumb-')) &&
      file === null &&
      links.length > 0 &&
      (fresh || (row.text ?? '') !== text)
    ) {
      await captureVideoLink(db, deps.archiveMediaRoot, row.id, captured, deps.fetchImpl);
    }
  }
  return row.id;
}

/** The archive's own copy: encrypted, screened and cleaned like a member's file. */
async function storeFile(
  deps: StreamPostDeps,
  root: string,
  messageId: number,
  postId: number,
  file: string,
  mime: string,
  at: string,
): Promise<void> {
  const { db } = deps;
  const dir = dateBucket(at);
  const rel = `${dir}/channel-${basename(file)}`;
  try {
    const size = mime.startsWith('video/') ? await readVideoSize(file) : null;
    await mkdir(join(root, dir), { recursive: true });
    await writeMediaFile(join(root, rel), await readFile(file));
    await db.query(
      `UPDATE messages SET media_path = $2, media_mime = $3, media_size = $4, media_error = NULL,
              media_width = $5, media_height = $6 WHERE id = $1`,
      [messageId, rel, mime, (await stat(join(root, rel))).size, size?.width ?? null, size?.height ?? null],
    );
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    await db.query('UPDATE messages SET media_error = $2 WHERE id = $1 AND media_path IS NULL', [messageId, why.slice(0, 500)]);
    status.error(`Channel bridge: the file of post ${String(postId)} could not be put into the archive (${why}). The stream shows the post without it.`);
    return;
  }
  try {
    await enqueueScreeningScan(db, messageId);
  } catch (err) {
    status.error(`Could not queue hash screening for message ${String(messageId)}: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    await stripAndRecord(db, root, messageId, rel, mime);
  } catch (err) {
    log.error(
      `bridge: the file of channel post ${String(postId)} could not be cleaned (${err instanceof Error ? err.message : String(err)}); it is not published until it is.`,
    );
  }
}

/**
 * Gives every post that was carried into a group and has no row yet its row, oldest first. Run
 * after each pass of the bridge, so a write that failed once is made up for on the next.
 */
export async function archiveCarriedPosts(deps: StreamPostDeps): Promise<{ made: number; failed: string[] }> {
  if (!deps.archiveMediaRoot) return { made: 0, failed: [] };
  const { rows } = await deps.db.query<{ id: string }>(
    `SELECT id FROM cinderella_bridge_posts
      WHERE repeats_done > 0 AND deleted_at IS NULL AND archive_message_id IS NULL
        AND (btrim(text_body, E' \\n\\t\\r') <> '' OR media_state = 'stored')
      ORDER BY posted_at LIMIT 50`,
  );
  let made = 0;
  const failed: string[] = [];
  for (const r of rows) {
    try {
      const id = await syncStreamPost(deps, Number(r.id), { create: true });
      if (id === null) continue;
      made += 1;
      // The row may be one that another bot's copy of the post already made.
      await deps.db.query('UPDATE cinderella_bridge_posts SET archive_message_id = $2 WHERE id = $1', [Number(r.id), id]);
    } catch (err) {
      failed.push(err instanceof Error ? err.message : String(err));
    }
  }
  return { made, failed };
}

/**
 * Posts deleted in the channel leave every stream at once. Asked by the item and by what the
 * bridge remembers of it, and NOT behind the bridge's switch: a bridge that was switched off
 * must not keep a deleted post public.
 */
export async function withdrawStreamPosts(
  db: Queryable,
  botProfileId: number,
  sourceGroupId: number,
  itemIds: readonly number[],
): Promise<number> {
  if (itemIds.length === 0) return 0;
  const { rowCount } = await db.query(
    `UPDATE messages m SET group_deleted = TRUE
      WHERE m.channel_post AND NOT m.group_deleted
        AND ((m.group_id = $2 AND m.group_msg_id = ANY($3::bigint[]))
             OR EXISTS (
               SELECT 1 FROM cinderella_bridge_posts p
                 JOIN cinderella_bridge_channels c
                   ON c.bot_profile_id = p.bot_profile_id AND c.source_group_id = p.source_group_id
                WHERE p.bot_profile_id = $1 AND p.source_group_id = $2 AND p.item_id = ANY($3::bigint[])
                  AND c.channel_key = m.bridge_channel_key AND p.shared_msg_id = m.channel_post_ref))`,
    [botProfileId, sourceGroupId, [...itemIds]],
  );
  return rowCount ?? 0;
}
