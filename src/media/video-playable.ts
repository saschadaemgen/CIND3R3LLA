/**
 * Does a linked video play outside its own site (CCB-S6-029, D-291)?
 *
 * YouTube answers that beforehand, on its published oEmbed address: 200 for a video other sites
 * may play, 401 for one whose owner forbids it, 403 for a private or removed one, 404 for one
 * that never was. Measured on 2026-12-26 against one video of each kind. What it does NOT say is
 * an age limit: that answers 200, and the player then explains it itself.
 *
 * WHO ASKS. This server, once per video that stands in a public stream, and again after a week.
 * Never the visitor's browser: nothing of YouTube's is requested there before the press, and
 * this does not change that. YouTube learns this server's address and the id of a video that is
 * already public here.
 *
 * WHEN. The first time the card is about to be drawn, and the page waits for the answer, briefly,
 * so that no visitor is shown a Play that cannot work. An answer that does not come leaves the
 * card as it always was.
 */

import type { Queryable } from '../db/pool.js';
import { log } from '../log.js';

export type Playable = 'plays' | 'blocked' | 'gone';

interface VideoRef {
  provider: string;
  videoId: string;
}

const RECHECK_MS = 7 * 24 * 3_600_000;
/** How long a page waits for the first answer, and how long a failed one is not repeated. */
const WAIT_MS = 1_500;
const RETRY_MS = 3_600_000;

/** Asks YouTube. Null when it did not say, which is not the same as "no". */
export async function askYouTube(
  videoId: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 6_000,
): Promise<Playable | null> {
  const page = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  try {
    const res = await fetchImpl(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(page)}`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
    });
    await res.body?.cancel();
    if (res.status === 200) return 'plays';
    if (res.status === 401) return 'blocked';
    if (res.status === 403 || res.status === 404) return 'gone';
    log.info(`Video: YouTube did not say whether a video plays elsewhere (HTTP ${String(res.status)}).`);
    return null;
  } catch (error) {
    log.info(`Video: YouTube could not be asked about a video (${error instanceof Error ? error.message : String(error)}).`);
    return null;
  }
}

type Ask = (videoId: string) => Promise<Playable | null>;
/** Set by the running bot. Unset, as in a check, nothing is ever asked. */
let ask: Ask | null = null;
export function setVideoAsk(fn: Ask | null): void {
  ask = fn;
  asking.clear();
  silent.clear();
}

/** Questions on their way, shared by everybody who draws the same card at once. */
const asking = new Map<string, Promise<Playable | null>>();
/** Videos YouTube gave no answer for, and when. */
const silent = new Map<string, number>();
const key = (v: VideoRef): string => `${v.provider} ${v.videoId}`;

function question(db: Queryable, v: VideoRef): Promise<Playable | null> {
  const k = key(v);
  const running = asking.get(k);
  if (running) return running;
  const run = (async (): Promise<Playable | null> => {
    try {
      const state = (await ask?.(v.videoId)) ?? null;
      if (state === null) {
        silent.set(k, Date.now());
        return null;
      }
      silent.delete(k);
      await db.query(
        `INSERT INTO video_playability (provider, video_id, state) VALUES ($1, $2, $3)
         ON CONFLICT (provider, video_id) DO UPDATE SET state = $3, checked_at = now()`,
        [v.provider, v.videoId, state],
      );
      await db.query(
        `DELETE FROM video_playability p
          WHERE NOT EXISTS (SELECT 1 FROM messages m WHERE m.video_provider = p.provider AND m.video_id = p.video_id)`,
      );
      return state;
    } catch (error) {
      log.warn(`Video: what YouTube said could not be kept (${error instanceof Error ? error.message : String(error)}).`);
      return null;
    } finally {
      asking.delete(k);
    }
  })();
  asking.set(k, run);
  return run;
}

/** What is known of these videos, asking for the ones nobody has asked about. */
export async function playability(db: Queryable, videos: readonly VideoRef[]): Promise<Map<string, Playable>> {
  const out = new Map<string, Playable>();
  const wanted = [...new Map(videos.filter((v) => v.provider === 'youtube').map((v) => [key(v), v])).values()];
  if (wanted.length === 0) return out;
  const { rows } = await db.query<{ provider: string; video_id: string; state: Playable; checked_at: string | Date }>(
    'SELECT provider, video_id, state, checked_at FROM video_playability WHERE video_id = ANY($1)',
    [wanted.map((v) => v.videoId)],
  );
  const now = Date.now();
  const waiting: Promise<void>[] = [];
  for (const v of wanted) {
    const known = rows.find((r) => r.provider === v.provider && r.video_id === v.videoId);
    if (known) out.set(key(v), known.state);
    if (ask === null || now - (silent.get(key(v)) ?? -Infinity) < RETRY_MS) continue;
    if (known) {
      // Owners change their minds. The page does not wait for that.
      if (now - new Date(known.checked_at).getTime() > RECHECK_MS) void question(db, v);
      continue;
    }
    waiting.push(
      Promise.race([
        question(db, v),
        new Promise<null>((done) => setTimeout(() => done(null), WAIT_MS).unref()),
      ]).then((state) => {
        if (state !== null) out.set(key(v), state);
      }),
    );
  }
  await Promise.all(waiting);
  return out;
}

export function playableOf(known: ReadonlyMap<string, Playable>, v: VideoRef): Playable | null {
  return known.get(key(v)) ?? null;
}
