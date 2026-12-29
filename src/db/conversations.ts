/**
 * What hangs together as a conversation, and which conversations a page of the stream holds
 * (CCB-S6-058, D-321). For the conversation look only.
 *
 * Two posts of one chat and one day hang together
 *
 *   - when one replies to the other, or
 *   - when the same member speaks to her again without a reply, at most ten minutes after the
 *     last word between them, and nothing else was posted in that chat meanwhile. That a member
 *     spoke to her is read off her answer.
 *
 * ONLY WHAT THE STREAM SHOWS TAKES PART. A message that is not public breaks nothing, joins
 * nothing and is counted nowhere, so nothing on a page tells of it. A channel's post, and her
 * announcement of one, are never part of a conversation.
 *
 * Every rule looks at one day only, midnight to midnight in the stream's zone. A conversation
 * therefore never runs across midnight, and whichever days a request happens to read, each day
 * comes out the same.
 *
 * {@link arrange} is written a second time in the page's script (`talk-client.ts`), because what
 * a page holds changes while it is open. `verify:conversation` runs both over the same posts.
 */

import type { Queryable } from './pool.js';
import {
  buildPublishedWhere,
  encodeCursor,
  streamHash,
  type ArchiveType,
  type Cursor,
  type CursorDir,
  type ViewFilters,
} from './public-archive.js';

/** Between two words of the same member to her, without a reply. */
export const AGAIN_WITHIN_MS = 10 * 60_000;
/** A page takes a long conversation in pieces of this many exchanges. */
export const PIECE = 12;

/** One post, with what decides where it stands and nothing of what it says. */
export interface Place {
  id: number;
  /** Microseconds, as exact as the database is. */
  at: number;
  cursor: string;
  day: string;
  chat: number;
  who: string;
  hers: boolean;
  /** From a channel, or her announcement of a channel's post. */
  channel: boolean;
  /** A channel's own post, which was not said in a chat at all. */
  elsewhere: boolean;
  replyTo: number | null;
  shared: string | null;
  quotes: string | null;
  /** What the visitor chose shows it. */
  hit: boolean;
  /** The post before it in its conversation, set by {@link linkUp}. */
  up: number | null;
}

/** Sets `up` on every post. The posts have to come oldest first and in whole days. */
export function linkUp(places: readonly Place[]): void {
  const byId = new Map(places.map((p) => [p.id, p]));
  const byShared = new Map(places.flatMap((p) => (p.shared === null ? [] : [[`${String(p.chat)}|${p.shared}`, p] as const])));
  const together = (a: Place, b: Place): boolean => a.chat === b.chat && a.day === b.day && !a.channel && !b.channel;
  const answered = new Map<number, string>();
  for (const p of places) {
    p.up = null;
    if (p.channel) continue;
    const to = (p.replyTo === null ? undefined : byId.get(p.replyTo)) ?? (p.quotes === null ? undefined : byShared.get(`${String(p.chat)}|${p.quotes}`));
    if (!to || to === p || !together(p, to)) continue;
    p.up = to.id;
    if (p.hers && !to.hers && !answered.has(to.id)) answered.set(to.id, p.who);
  }
  // Who is talking with her in each chat, while nothing else is said there.
  const talking = new Map<number, { who: string; her: string; day: string; last: Place; at: number }>();
  for (const p of places) {
    if (p.elsewhere) continue;
    const now = talking.get(p.chat);
    const to = p.up === null ? undefined : byId.get(p.up);
    if (p.hers) {
      if (now && to && !to.hers && to.who === now.who) now.at = p.at;
      else talking.delete(p.chat);
      continue;
    }
    const her = answered.get(p.id) ?? (to?.hers ? to.who : undefined);
    if (her === undefined || p.channel) {
      talking.delete(p.chat);
      continue;
    }
    if (!to && now?.who === p.who && now.her === her && now.day === p.day && p.at - now.at <= AGAIN_WITHIN_MS * 1000) p.up = now.last.id;
    talking.set(p.chat, { who: p.who, her, day: p.day, last: p, at: p.at });
  }
}

/** What {@link arrange} needs of a post. */
export interface Standing {
  id: number;
  at: number;
  up: number | null;
  hers: boolean;
}

/** One word and her answers to it. */
export type Exchange<T> = T[];

/**
 * The conversations among these posts, the one with the newest post first. Inside, the exchanges
 * run oldest first and her answer stands right under what it answers, so whatever is answered
 * stands above its answer, also where somebody's clock was wrong.
 */
export function arrange<T extends Standing>(posts: readonly T[]): Exchange<T>[][] {
  const byId = new Map(posts.map((p) => [p.id, p]));
  const above = (p: T): T | undefined => (p.up === null || p.up === p.id ? undefined : byId.get(p.up));
  const time = new Map<number, number>();
  const when = (p: T, depth = 0): number => {
    const known = time.get(p.id);
    if (known !== undefined) return known;
    time.set(p.id, p.at);
    const to = depth > 400 ? undefined : above(p);
    const t = to ? Math.max(p.at, when(to, depth + 1) + 0.001) : p.at;
    time.set(p.id, t);
    return t;
  };
  const roots = new Map<number, number>();
  const root = (id: number): number => {
    let r = id;
    for (let next = roots.get(r); next !== undefined && next !== r; next = roots.get(r)) r = next;
    roots.set(id, r);
    return r;
  };
  for (const p of posts) roots.set(p.id, p.id);
  for (const p of posts) {
    when(p);
    const to = above(p);
    if (to) roots.set(root(p.id), root(to.id));
  }
  const earlier = (a: T, b: T): number => (time.get(a.id) ?? 0) - (time.get(b.id) ?? 0) || a.id - b.id;
  const groups = new Map<number, { heads: Map<number, T[]>; at: number; id: number }>();
  for (const p of [...posts].sort(earlier)) {
    const g = groups.get(root(p.id)) ?? { heads: new Map<number, T[]>(), at: -Infinity, id: 0 };
    groups.set(root(p.id), g);
    if (p.at > g.at || (p.at === g.at && p.id > g.id)) [g.at, g.id] = [p.at, p.id];
    const to = above(p);
    const under = p.hers && to && !to.hers ? g.heads.get(to.id) : undefined;
    if (under) under.push(p);
    else g.heads.set(p.id, [p]);
  }
  return [...groups.values()].sort((a, b) => b.at - a.at || b.id - a.id).map((g) => [...g.heads.values()]);
}

/** A piece of a conversation, at most {@link PIECE} exchanges, and the place it has in the list. */
interface Piece {
  at: number;
  id: number;
  cursor: string;
  ids: number[];
}

/**
 * The conversations in pieces, newest first. The pieces are counted from the beginning, so a new
 * word at the end changes only the last one and no post moves from one piece into another.
 */
function pieces(places: readonly Place[]): Piece[] {
  const out: Piece[] = [];
  for (const talk of arrange(places.filter((p) => p.hit))) {
    for (let i = 0; i < talk.length; i += PIECE) {
      const posts = talk.slice(i, i + PIECE).flat();
      const last = posts.reduce((a, b) => (later(b, a) ? b : a));
      out.push({ at: last.at, id: last.id, cursor: last.cursor, ids: posts.map((p) => p.id) });
    }
  }
  return out.sort((a, b) => b.at - a.at || b.id - a.id);
}

const later = (a: { at: number; id: number }, b: { at: number; id: number }): boolean => a.at > b.at || (a.at === b.at && a.id > b.id);

interface Read {
  /** Whole days, oldest first, already linked. */
  places: Place[];
  /** How many posts the visitor's choice holds in all. */
  total: number;
  /** There are such posts before, and after, what was read. */
  before: boolean;
  after: boolean;
  /** The cursors asked about, as {@link Place.at}. */
  from: number;
  to: number;
}

/** Which days to read: those of the next posts from a place, or those between two places. */
type Span =
  | { skip: number; take: number }
  | { from: Cursor; dir: CursorDir; take: number }
  | { bottom: Cursor; top: Cursor };

/** One read of the light view. It decides publication for the whole archive anyway, once. */
async function read(db: Queryable, types: readonly ArchiveType[], f: ViewFilters, span: Span): Promise<Read> {
  const base = buildPublishedWhere(types, {
    ...(f.groups ? { groups: f.groups } : {}),
    ...(f.channelPosts ? { channelPosts: f.channelPosts } : {}),
  });
  const { params } = base;
  const chosen = f.type ?? f.since ?? f.until ?? f.from ?? ((f.channels?.length ?? 0) > 0 ? 'c' : undefined);
  const hit = chosen === undefined ? 'TRUE' : `(${buildPublishedWhere(types, f, 'stream', params).whereSql.replace(/^WHERE /, '')})`;
  const p = (value: unknown, type: string): string => {
    params.push(value);
    return `$${String(params.length)}::${type}`;
  };
  const zone = p(f.zone ?? 'UTC', 'text');
  const midnight = (t: string, days: number): string => `((date_trunc('day', ${t} AT TIME ZONE ${zone}) + interval '${String(days)} day') AT TIME ZONE ${zone})`;
  const micro = (t: string): string => `(extract(epoch FROM ${t}) * 1000000)::bigint`;
  let near = '';
  let lo: string;
  let hi = 'NULL::timestamptz';
  let from = 'NULL';
  let to = 'NULL';
  if ('skip' in span) {
    near = `WHERE hit ORDER BY sent_at DESC, id DESC LIMIT ${p(span.skip + span.take, 'int')}`;
    lo = midnight('(SELECT min(sent_at) FROM near)', 0);
  } else if ('from' in span) {
    const ts = p(span.from.sentAt, 'timestamptz');
    const id = p(span.from.id, 'bigint');
    const [cmp, order] = span.dir === 'older' ? ['<', 'DESC'] : ['>', 'ASC'];
    near = `WHERE hit AND (sent_at ${cmp} ${ts} OR (sent_at = ${ts} AND id ${cmp} ${id})) ORDER BY sent_at ${order}, id ${order} LIMIT ${p(span.take, 'int')}`;
    lo = midnight(span.dir === 'older' ? '(SELECT min(sent_at) FROM near)' : ts, 0);
    hi = midnight(span.dir === 'older' ? ts : '(SELECT max(sent_at) FROM near)', 1);
    from = micro(ts);
  } else {
    const [bottom, top] = [p(span.bottom.sentAt, 'timestamptz'), p(span.top.sentAt, 'timestamptz')];
    near = 'WHERE FALSE';
    lo = midnight(bottom, 0);
    hi = midnight(top, 1);
    from = micro(bottom);
    to = micro(top);
  }
  const { rows } = await db.query<{
    id: string | number | null; at: string | number; ts: string; day: string; chat: string | number; who: string; hers: boolean;
    channel: boolean; elsewhere: boolean; reply_to: string | number | null; shared: string | null; quotes: string | null; hit: boolean;
    total: string | number; before: boolean | null; after: boolean | null; c_from: string | number | null; c_to: string | number | null;
  }>(
    `WITH s AS MATERIALIZED (
       SELECT m.id, m.sent_at, m.group_id, m.channel_post, m.bridge_channel_public_id IS NOT NULL AS channel, ${hit} AS hit
         FROM published_message_index m ${base.whereSql}),
     near AS (SELECT sent_at FROM s ${near}),
     span AS (SELECT ${lo} AS lo, ${hi} AS hi)
     SELECT s.id, ${micro('s.sent_at')} AS at, s.sent_at::text AS ts, to_char(s.sent_at AT TIME ZONE ${zone}, 'YYYY-MM-DD') AS day,
            s.group_id AS chat, x.sender_member_id AS who, (x.is_bot AND NOT s.channel_post) AS hers, s.channel, s.channel_post AS elsewhere,
            x.reply_to_id AS reply_to, x.shared_msg_id AS shared, x.quoted_shared_id AS quotes, s.hit,
            (SELECT count(*) FROM s WHERE hit) AS total,
            EXISTS (SELECT 1 FROM s WHERE hit AND sent_at < span.lo) AS before,
            EXISTS (SELECT 1 FROM s WHERE hit AND sent_at >= span.hi) AS after,
            ${from} AS c_from, ${to} AS c_to
       FROM span
       LEFT JOIN (s JOIN messages x ON x.id = s.id) ON s.sent_at >= span.lo AND (span.hi IS NULL OR s.sent_at < span.hi)
      ORDER BY s.sent_at, s.id`,
    params,
  );
  const places = rows.flatMap((r): Place[] =>
    r.id === null
      ? []
      : [{
          id: Number(r.id), at: Number(r.at), cursor: encodeCursor(r.ts, Number(r.id)), day: r.day, chat: Number(r.chat), who: r.who,
          hers: r.hers, channel: r.channel, elsewhere: r.elsewhere, replyTo: r.reply_to === null ? null : Number(r.reply_to),
          shared: r.shared, quotes: r.quotes, hit: r.hit, up: null,
        }],
  );
  linkUp(places);
  const first = rows[0];
  return {
    places,
    total: Number(first?.total ?? 0),
    before: first?.before === true,
    after: first?.after === true,
    from: Number(first?.c_from ?? 0),
    to: Number(first?.c_to ?? 0),
  };
}

const links = (places: readonly Place[], ids: ReadonlySet<number>): Map<number, number> =>
  new Map(places.flatMap((p) => (p.up !== null && ids.has(p.id) ? [[p.id, p.up] as const] : [])));

/** Which posts a page holds, whole conversations or pieces of long ones. */
export interface TalkPage {
  ids: number[];
  up: Map<number, number>;
  total: number;
  hasMore: boolean;
  nextCursor: string | null;
}

const NOTHING: TalkPage = { ids: [], up: new Map(), total: 0, hasMore: false, nextCursor: null };

function pageOf(taken: readonly Piece[], r: Read, hasMore: boolean, nextCursor: string | null): TalkPage {
  const ids = taken.flatMap((x) => x.ids);
  return { ids, up: links(r.places, new Set(ids)), total: r.total, hasMore, nextCursor: hasMore ? nextCursor : null };
}

/**
 * The n-th page of the list, for an address with a page number: every conversation whose last post
 * is among the posts of that page counted by time. Each belongs to exactly one page.
 */
export async function listTalkPage(db: Queryable, types: readonly ArchiveType[], f: ViewFilters, page: number, size: number): Promise<TalkPage> {
  if (types.length === 0) return NOTHING;
  const skip = Math.min((page - 1) * size, 1_000_000);
  const r = await read(db, types, f, { skip, take: size });
  const byTime = r.places.filter((p) => p.hit).reverse();
  // What was read begins with the newest post, so a post's rank is its place in it.
  const first = byTime[skip];
  const last = byTime[Math.min(skip + size, byTime.length) - 1];
  if (!first || !last) return { ...NOTHING, total: r.total };
  return pageOf(pieces(r.places).filter((x) => !later(x, first) && !later(last, x)), r, skip + size < r.total, last.cursor);
}

/** The conversations before or after a place in the list. */
export async function listTalkByCursor(db: Queryable, types: readonly ArchiveType[], f: ViewFilters, cursor: Cursor, dir: CursorDir, size: number): Promise<TalkPage> {
  if (types.length === 0) return NOTHING;
  const take = size * 3;
  const r = await read(db, types, f, { from: cursor, dir, take });
  const place = { at: r.from, id: cursor.id };
  const all = pieces(r.places);
  const wanted = dir === 'older' ? all.filter((x) => later(place, x)) : all.filter((x) => later(x, place)).reverse();
  const taken: Piece[] = [];
  let posts = 0;
  for (const x of wanted) {
    if (posts >= size) break;
    taken.push(x);
    posts += x.ids.length;
  }
  const rest = taken.length < wanted.length;
  const beyond = dir === 'older' ? r.before : r.after;
  // With nothing left of these days the next page begins before the oldest post of them.
  const oldest = r.places.find((p) => p.hit);
  const edge = rest || !oldest ? taken[taken.length - 1]?.cursor : oldest.cursor;
  return pageOf(taken, r, rest || beyond, edge ?? null);
}

/** What the live check of a page answers beside which of its posts are still public. */
export interface TalkState {
  /** Posts that belong between those the page holds and are not on it. */
  missing: number[];
  hasNewer: boolean;
  up: Record<string, number>;
}

export async function talkState(db: Queryable, types: readonly ArchiveType[], f: ViewFilters, held: readonly number[], bottom: Cursor, top: Cursor): Promise<TalkState> {
  if (types.length === 0) return { missing: [], hasNewer: false, up: {} };
  const r = await read(db, types, f, { bottom, top });
  const here = new Set(held);
  const lowest = { at: r.from, id: bottom.id };
  const highest = { at: r.to, id: top.id };
  const missing: number[] = [];
  let hasNewer = r.after;
  for (const x of pieces(r.places)) {
    const not = x.ids.filter((id) => !here.has(id));
    if (not.length === 0 || later(lowest, x)) continue;
    if (later(x, highest)) hasNewer = true;
    else missing.push(...not);
  }
  return { missing, hasNewer, up: Object.fromEntries(links(r.places, new Set([...held, ...missing]))) };
}

/** The post before this one in its conversation, for a card that is asked for by itself. */
export async function upOf(db: Queryable, types: readonly ArchiveType[], f: ViewFilters, cursor: Cursor): Promise<number | null> {
  const { places } = await read(db, types, f, { bottom: cursor, top: cursor });
  return places.find((p) => p.id === cursor.id)?.up ?? null;
}

/** The mark of what a page holds and how it hangs together, the same for a page and its live check. */
export function talkHash(rows: readonly { id: number; marker: string }[], up: ReadonlyMap<number, number>): string {
  return streamHash([...rows].sort((a, b) => a.id - b.id).map((r) => ({ id: r.id, marker: `${r.marker}:${String(up.get(r.id) ?? '')}` })));
}
