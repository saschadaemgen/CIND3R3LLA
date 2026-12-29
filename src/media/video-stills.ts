/**
 * The small stills of linked videos are renewed once (CCB-S6-055).
 *
 * A still stored as `hqdefault` (480 by 360, with black bars) or as the small preview a sender's
 * app made looks soft in a wide card. YouTube has larger ones for most videos.
 *
 * WHO IS ASKED ABOUT. Only videos that stand in a public stream, the same ones this server already
 * asks YouTube about (`video-playable.ts`): a message that nobody published is never named to
 * anybody. One after the other with a pause, and each once: what was looked at has its size stored.
 * Where YouTube cannot be reached the post is left for the next round.
 *
 * WHAT IS NOT TOUCHED. A post under an evidence hold keeps its file as it is, and a post that was
 * withdrawn while its still was being fetched keeps what it had.
 */

import { rm } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import type { Queryable } from '../db/pool.js';
import { log } from '../log.js';
import { readMediaFile, writeMediaFile } from './at-rest.js';
import { openPicture } from './picture.js';
import { stripAndRecord } from './pipeline.js';
import { fetchStill } from './thumbnail.js';
import { matchVideoUrl } from './video.js';

const FIRST_AFTER_MS = 60_000;
const EVERY_MS = 15 * 60_000;
const PAUSE_MS = 4_000;

export interface StillRenewal {
  /** Videos looked at in this round, and how many got a larger still. */
  looked: number;
  renewed: number;
}

interface Row {
  id: string | number;
  video_id: string;
  media_path: string;
  media_derived_path: string | null;
}

async function sizeOf(path: string): Promise<{ width: number; height: number }> {
  try {
    const meta = await openPicture(await readMediaFile(path)).metadata();
    return { width: meta.width ?? 0, height: meta.height ?? 0 };
  } catch {
    // A still that cannot be read counts as none at all: any real one is larger.
    return { width: 0, height: 0 };
  }
}

/** One round over every public video whose still has not been looked at. */
export async function renewStills(
  db: Queryable,
  mediaRoot: string,
  opts: { fetchImpl?: typeof fetch; pauseMs?: number } = {},
): Promise<StillRenewal> {
  const out: StillRenewal = { looked: 0, renewed: 0 };
  const { rows } = await db.query<Row>(
    `SELECT m.id, m.video_id, m.media_path, m.media_derived_path
       FROM messages m
       JOIN published_messages p ON p.id = m.id
      WHERE m.video_provider = 'youtube' AND m.video_id IS NOT NULL AND m.media_width IS NULL
        AND m.media_path LIKE '%/thumb-%'
        AND NOT EXISTS (SELECT 1 FROM evidence_holds h WHERE h.message_id = m.id AND h.state IN ('active', 'escalated'))
      ORDER BY m.sent_at DESC`,
  );
  for (const row of rows) {
    const id = Number(row.id);
    const match = matchVideoUrl(`https://www.youtube.com/watch?v=${row.video_id}`);
    if (!match) continue;
    try {
      const have = await sizeOf(join(mediaRoot, row.media_path));
      const got = await fetchStill(match.stills, opts.fetchImpl);
      if (got.kind === 'unreachable') continue;
      // Asked again: it may have been withdrawn, deleted or held in the meantime.
      const { rows: still } = await db.query(
        `SELECT 1 FROM published_messages p JOIN messages m ON m.id = p.id
          WHERE p.id = $1 AND m.media_path = $2
            AND NOT EXISTS (SELECT 1 FROM evidence_holds h WHERE h.message_id = m.id AND h.state IN ('active', 'escalated'))`,
        [id, row.media_path],
      );
      if (still.length === 0) continue;
      out.looked += 1;
      if (got.kind === 'got' && got.width > have.width) {
        const rel = posix.join(dirname(row.media_path).replaceAll('\\', '/'), `thumb-${String(id)}${got.thumb.ext}`);
        await writeMediaFile(join(mediaRoot, rel), got.thumb.data);
        const mime = got.thumb.ext === '.png' ? 'image/png' : got.thumb.ext === '.webp' ? 'image/webp' : 'image/jpeg';
        await db.query(
          'UPDATE messages SET media_path = $2, media_mime = $3, media_size = $4, media_width = $5, media_height = $6 WHERE id = $1',
          [id, rel, mime, got.thumb.data.length, got.width, got.height],
        );
        const made = await stripAndRecord(db, mediaRoot, id, rel, mime);
        if (rel !== row.media_path) await rm(join(mediaRoot, row.media_path), { force: true });
        if (row.media_derived_path !== null && made.stripped) {
          const { rows: now } = await db.query<{ media_derived_path: string | null }>('SELECT media_derived_path FROM messages WHERE id = $1', [id]);
          if (now[0]?.media_derived_path !== row.media_derived_path) await rm(join(mediaRoot, row.media_derived_path), { force: true });
        }
        out.renewed += 1;
      } else {
        await db.query('UPDATE messages SET media_width = $2, media_height = $3 WHERE id = $1', [id, have.width, have.height]);
      }
    } catch (err) {
      log.warn(`Video stills: message ${String(id)} could not be renewed (${err instanceof Error ? err.message : String(err)}).`);
    }
    await new Promise<void>((done) => setTimeout(done, opts.pauseMs ?? PAUSE_MS).unref());
  }
  return out;
}

/** A round a minute after the start and then every quarter of an hour, never two at once. */
export function startStillRenewal(db: Queryable, mediaRoot: string): void {
  let running = false;
  const round = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const done = await renewStills(db, mediaRoot);
      if (done.looked > 0) log.info(`Video stills: ${String(done.renewed)} of ${String(done.looked)} now have a larger picture.`);
    } catch (err) {
      log.warn(`Video stills: the round failed (${err instanceof Error ? err.message : String(err)}).`);
    } finally {
      running = false;
    }
  };
  setTimeout(() => void round(), FIRST_AFTER_MS).unref();
  setInterval(() => void round(), EVERY_MS).unref();
}
