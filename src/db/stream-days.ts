/**
 * What the conversation look reads beyond the posts themselves (CCB-S6-048, D-314): how many
 * posts each day had, the best rated of a day that ended, the latest exchange with her, and
 * whether a post that is shown a second time on a page is still public.
 *
 * Every read goes through the published views with the stream's own selection, like all others.
 * A day begins and ends at midnight in the STREAM's time zone.
 */

import type { Queryable } from './pool.js';
import {
  buildPublishedWhere,
  getPublishedItemsById,
  RATING_SQL,
  type ArchiveType,
  type PublicItem,
  type StreamSelection,
  type ViewFilters,
} from './public-archive.js';

/** How many days the page shows as bars. */
export const DAY_BARS = 60;

/** One day of the stream, `YYYY-MM-DD` in its zone. */
export interface StreamDay {
  day: string;
  posts: number;
}

/** The day a moment lies in, in a zone. */
export function dayIn(at: Date, zone: string): string {
  const p = new Map(
    new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return `${p.get('year') ?? ''}-${p.get('month') ?? ''}-${p.get('day') ?? ''}`;
}

/** A calendar day some days before another. No zone is in it. */
export function daysBefore(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
}

/** The visitor's choices without the time: a bar says what pressing it would show. */
function anyDay(f: ViewFilters): ViewFilters {
  const { since: _s, until: _u, rated: _r, ...rest } = f;
  return rest;
}

/** Posts per day, the oldest first, with the empty days in between. */
export async function postsPerDay(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: ViewFilters,
  zone: string,
  now = new Date(),
): Promise<StreamDay[]> {
  const today = dayIn(now, zone);
  const days = Array.from({ length: DAY_BARS }, (_, i) => daysBefore(today, DAY_BARS - 1 - i));
  const found = new Map<string, number>();
  if (enabledTypes.length > 0) {
    const { whereSql, params } = buildPublishedWhere(enabledTypes, { ...anyDay(f), since: days[0] ?? today, zone });
    params.push(zone);
    const { rows } = await db.query<{ day: string; n: string | number }>(
      `SELECT to_char(m.sent_at AT TIME ZONE $${String(params.length)}::text, 'YYYY-MM-DD') AS day, count(*) AS n
         FROM published_message_index m ${whereSql}
        GROUP BY 1`,
      params,
    );
    for (const r of rows) found.set(r.day, Number(r.n));
  }
  return days.map((day) => ({ day, posts: found.get(day) ?? 0 }));
}

/**
 * The three best rated posts of each of these days, best first, by the counting of "Top rated"
 * (CCB-S6-031). A post nobody rated, or that was rated down, is not among them.
 */
export async function bestOfDays(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: ViewFilters,
  of: StreamSelection,
  zone: string,
  days: readonly string[],
  /** Posts the page holds already: they are not read a second time. */
  held: readonly PublicItem[] = [],
): Promise<Map<string, PublicItem[]>> {
  const out = new Map<string, PublicItem[]>(days.map((d) => [d, []]));
  const sorted = [...days].sort();
  const from = sorted[0];
  const to = sorted[sorted.length - 1];
  if (enabledTypes.length === 0 || from === undefined || to === undefined) return out;
  const { whereSql, params } = buildPublishedWhere(enabledTypes, { ...anyDay(f), since: from, until: to, zone });
  params.push(zone, sorted);
  const n = params.length;
  const { rows } = await db.query<{ id: string | number; day: string }>(
    `SELECT id, day FROM (
       SELECT q.*, row_number() OVER (PARTITION BY q.day ORDER BY q.rating DESC, q.sent_at DESC, q.id DESC) AS place
         FROM (SELECT m.id, m.sent_at, ${RATING_SQL} AS rating,
                      to_char(m.sent_at AT TIME ZONE $${String(n - 1)}::text, 'YYYY-MM-DD') AS day
                 FROM published_message_index m ${whereSql}
                  AND EXISTS (SELECT 1 FROM message_reaction_totals t WHERE t.message_id = m.id)) q
        WHERE q.rating > 0 AND q.day = ANY($${String(n)}::text[])) p
      WHERE place <= 3 ORDER BY day, place`,
    params,
  );
  const here = new Map(held.map((it) => [it.id, it]));
  const items = await getPublishedItemsById(db, rows.map((r) => Number(r.id)).filter((id) => !here.has(id)), of);
  for (const r of rows) {
    const it = here.get(Number(r.id)) ?? items.get(Number(r.id));
    if (it) out.get(r.day)?.push(it);
  }
  return out;
}

/**
 * Her newest answers of words, newest first: where "right now" looks when the first page of the
 * stream holds none.
 */
export async function herNewest(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: ViewFilters,
  of: StreamSelection,
): Promise<PublicItem[]> {
  if (!enabledTypes.includes('text')) return [];
  const { whereSql, params } = buildPublishedWhere(enabledTypes, anyDay(f));
  const { rows } = await db.query<{ id: string | number }>(
    `SELECT m.id FROM published_message_index m JOIN messages x ON x.id = m.id
      ${whereSql} AND m.is_bot AND m.type = 'text' AND m.bridge_channel_public_id IS NULL
        AND x.music_track_id IS NULL AND x.reply_to_id IS NOT NULL
      ORDER BY m.sent_at DESC, m.id DESC LIMIT 8`,
    params,
  );
  const ids = rows.map((r) => Number(r.id));
  const items = await getPublishedItemsById(db, ids, of);
  return ids.flatMap((id) => items.get(id) ?? []);
}

/**
 * Which of these posts a visitor may still see here, with the mark of what each one holds. For
 * what a page shows a second time: the question above an answer, "right now", the best of a day.
 * An id that is missing from the answer has to leave the page.
 */
export async function stillThere(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  ids: readonly number[],
  of: StreamSelection,
): Promise<Record<string, string>> {
  const items = await getPublishedItemsById(db, ids, of);
  const out: Record<string, string> = {};
  for (const it of items.values()) if (enabledTypes.includes(it.type)) out[String(it.id)] = it.contentMarker;
  return out;
}
