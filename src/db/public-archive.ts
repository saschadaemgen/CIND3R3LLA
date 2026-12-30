/**
 * Public archive data layer (CCB-S2-003) — consent-gated, read-only.
 *
 * SECURITY INVARIANT: every read here goes through the `published_messages` view,
 * which is the consent-first projection (opted-in sender, forward-only from
 * opt-in, not deleted, not group-deleted, not moderation-rejected). Nothing that
 * is not published is ever returned — including a message's media reference. The
 * public routes MUST resolve media through {@link getPublishedMedia}, never by raw
 * path, so an unpublished / re-unpublished / deleted item's media 404s.
 *
 * This is the DATA layer only; presentation (theme/HTML/SEO) lives in
 * `src/web/public/render.ts`, so later briefings (templates CCB-S2-005, design
 * editor CCB-S2-006) change rendering without touching consent logic.
 */

import { REACTIONS, type ReactionCount } from './reactions.js';
import { createHash } from 'node:crypto';
import type { Playable } from '../media/video-playable.js';
import type { Queryable } from './pool.js';
import type { MediaFrame } from '../web/front/media.js';
import type { PublicAnimation } from '../web/front/gifs.js';
import { isWebAddress } from '../capture/links.js';

/** Message types the archive understands (matches the `message_type` enum). */
export const ARCHIVE_TYPES = ['text', 'image', 'video', 'voice', 'link', 'file'] as const;
export type ArchiveType = (typeof ARCHIVE_TYPES)[number];

/**
 * Which of the two surfaces a read is for (CCB-S5-043, D-215).
 *
 * Both read the same records through the same consent gate. What differs is what a visitor
 * is SHOWN and what he is promised, which is why this is a parameter rather than two copies
 * of the query:
 *
 *   'stream'    the community's activity: members' messages, her replies, and channel
 *               announcements only where the operator has said they belong beside them
 *               (`in_stream`, from `categories.bridge`).
 *   'channels'  announcements and nothing else. A customer embedding this is buying "my
 *               announcements on my website", and a member's message appearing in it would
 *               be a consent surface he never asked for and does not know he has.
 */
export type PublicScope = 'stream' | 'channels';

export interface PublicFilters {
  /**
   * Visitor kind filter: one of ARCHIVE_TYPES, or 'music' for song posts (CCB-S6-006), which
   * are text rows that name a library track.
   */
  type?: ArchiveType | 'music';
  /** Inclusive lower bound on sent_at, interpreted as UTC (YYYY-MM-DD[THH:MM]). */
  since?: string;
  /** Inclusive upper bound on sent_at, interpreted as UTC. */
  until?: string;
  /** Full-text query (Postgres websearch syntax over the generated tsvector). */
  q?: string;
  /**
   * Channel public ids to restrict to (CCB-S5-043). Absent or empty means every channel.
   *
   * PUBLIC ids, never `channelKey`: the key is derived from the channel's join link, so
   * publishing it would let anybody holding that link confirm which channel an anonymised
   * post came from. These values reach URLs and embed snippets.
   */
  channels?: readonly string[];
  /**
   * The groups this embed instance is limited to (CCB-S6-001), as `messages.group_id`.
   * Absent or empty means every group.
   *
   * Set from the INSTANCE'S settings, never from a query string: a visitor cannot choose it
   * and cannot lift it.
   */
  groups?: readonly number[];
  /**
   * The channels this instance ticked (CCB-S6-038), as public ids. Their posts stand in the
   * stream once each. Absent or empty means the stream was given no channel. From the settings
   * too: what a visitor picks among them is `channels`.
   */
  channelPosts?: readonly string[];
  /**
   * The groups and channels a visitor chose (CCB-S6-043). It only narrows what the instance
   * shows. Given and empty, nothing is shown: what was asked for is not one of its sources.
   */
  from?: { src: readonly string[]; groups: readonly number[]; channels: readonly string[] } | undefined;
  /** Best rated first, over the posts of this period (CCB-S6-031). Absent: newest first. */
  rated?: RatedPeriod;
  /** Whose midnight `since` and `until` mean (CCB-S6-048). Absent: UTC. */
  zone?: string;
  page: number;
  pageSize: number;
}

/** Whose posts "Top rated" looks at: the last 24 hours, the last 7 days, or all of them. */
export type RatedPeriod = 'today' | 'week' | 'all';

/** What decides which posts a view holds and in which order, without a page. */
export type ViewFilters = Omit<PublicFilters, 'page' | 'pageSize'>;

/**
 * The rating of a post (CCB-S6-031): its counted reactions, thumbs down and the tear as minus
 * one, the others as plus one. Read from the same totals the stream shows, whenever it is
 * asked. Nothing of it is stored, so a reaction taken back or a consent withdrawn is out of
 * it at once.
 */
export const RATING_SQL = `(SELECT COALESCE(sum(CASE WHEN r.reaction IN ('👎', '😢') THEN -r.total ELSE r.total END), 0)::int
               FROM message_reaction_totals r WHERE r.message_id = m.id)`;

const RATED_SINCE: Record<RatedPeriod, string | null> = {
  today: "m.sent_at >= now() - interval '24 hours'",
  week: "m.sent_at >= now() - interval '7 days'",
  all: null,
};

/**
 * What an instance was limited to: its groups and its channels, each chosen without the other
 * (CCB-S6-038). `EmbedSettings` is one. Every read of a single post takes it, and it is
 * REQUIRED there, so that a new one cannot forget either half.
 */
export interface StreamSelection {
  /** Empty means every group. */
  groupIds: readonly number[];
  /** Empty means none. */
  channelIds: readonly string[];
}

/** No limit and no channel: what an instance that chose nothing shows. */
export const WHOLE_ARCHIVE: StreamSelection = { groupIds: [], channelIds: [] };

/** The same as filters of a list. */
export function selectionFilters(s: StreamSelection): Pick<PublicFilters, 'groups' | 'channelPosts'> {
  return {
    ...(s.groupIds.length > 0 ? { groups: s.groupIds } : {}),
    ...(s.channelIds.length > 0 ? { channelPosts: s.channelIds } : {}),
  };
}

export interface PublicLink {
  url: string;
  title: string | null;
}

/**
 * One formatting run of a message body (CCB-S3-025). SimpleX delivers the parsed
 * runs (`ChatItem.formattedText`); we store and render them so the archive shows
 * the same bold/italic/etc. the chat did. `f` is the SDK `Format.type` (e.g.
 * `bold`), or null for a plain run; `t` is that run's text. Rendered runs are
 * ONLY ever surfaced through `published_messages`, and the view nulls the whole
 * field when a bot message's mention-redaction could alter the text, so the
 * structured runs can never bypass name redaction (see migration 019).
 */
export interface FormattedRun {
  f: string | null;
  t: string;
}

export interface PublicItem {
  /** What the post itself holds, without its reactions: the live update compares it. */
  contentMarker: string;
  /** Reaction totals, in the fixed order (CCB-S6-011). Never who. */
  reactions: ReactionCount[];
  /** The box its file is shown in, and how far that file is (CCB-S6-009). */
  frame?: MediaFrame | undefined;
  /** The sender's picture address, when they agreed to one and the stream shows them. */
  picture?: string | undefined;
  /** "Metadata removed", under a voice message or a document that is a cleaned copy (D-298). */
  cleanedNote?: string | undefined;
  id: number;
  /**
   * The content marker this row was rendered from (CCB-S5-051 stage 4, D-237).
   *
   * SSR emits it as `data-marker` so the live poll has a baseline for a card it did not
   * fetch itself. Without it the first poll would SEED the marker rather than compare
   * against it, and a file that completed between render and first poll - which is exactly
   * the reported case - would never be noticed.
   */
  marker: string;
  senderDisplayName: string;
  /** ISO 8601 UTC. */
  sentAt: string;
  /** Opaque pagination cursor for this row — its exact `(sent_at, id)` sort key
   * (CCB-S2-007). SSR emits it as `data-cursor`; the client pages from it. */
  cursor: string;
  /** What the order "Top rated" sorts by (CCB-S6-031). Never shown as a number. */
  rating: number;
  type: ArchiveType;
  textBody: string | null;
  /** Parsed formatting runs for the body (CCB-S3-025), or null when the message
   * has no formatting or the view suppressed them for redaction safety. When
   * present, the runs' concatenated text equals `textBody`. */
  formatted: FormattedRun[] | null;
  /** The lines of `textBody` the application appended (CCB-S6-029), from 0. Hers only. */
  footLines: number[];
  links: PublicLink[];
  /** True when a downloadable/renderable media file is attached AND published. */
  hasMedia: boolean;
  mediaMime: string | null;
  /**
   * True when Cinderella wrote this, rather than a member (CCB-S3-007). The
   * public front marks her cards so a reader can tell whose voice they are
   * reading; it is presentation only — publication was already decided by the
   * view this row came out of.
   */
  isBot: boolean;
  /** The id of the message this one answers, when it is one (CCB-S3-009). */
  replyToId: number | null;
  /** A recognised video link (CCB-S3-014), or null. Drives the play card. */
  video: {
    provider: string;
    videoId: string;
    startSeconds: number;
    title: string | null;
    /** Whether it plays on other sites (CCB-S6-029), set by `decorateItems`. Null: not known. */
    playable?: Playable | null;
    /** Only a small still of it is stored (CCB-S6-055), set by `decorateItems`. */
    smallStill?: boolean;
  } | null;
  /**
   * The channel this announcement came from (CCB-S5-043, D-215), or null for everything
   * else in the archive.
   *
   * `name` is null when the operator publishes this channel WITHOUT naming it. The card is
   * not re-labelled from these: the announcement's own attribution line is part of its text
   * and the view has already replaced the name inside it, so rendering a second attribution
   * here would either duplicate it or contradict it. This is what the surfaces FILTER and
   * GROUP by, and what the standalone block names its selection with.
   */
  channel: { publicId: string; name: string | null } | null;
  /** True when this IS a channel's post and not her announcement of one (CCB-S6-038). */
  channelPost: boolean;
  /** The archive's own number of the group. Never written into a page. */
  groupId: number;
  /** On a channel's post, set by `decorateItems`: its picture's address, and where its name leads. */
  look?: { picture: boolean; link: string | null } | undefined;
  /** The name of the group a post is from, where a stream has several and visitors may choose. */
  fromGroup?: string | undefined;
  /**
   * Where the post is from, for the conversation look's lines (CCB-S6-053), set by
   * `decorateItems`. `key` tells one source from the next and is what a page carries; `name` is
   * null where the stream does not name it; `picture` is the id `/source/<id>` answers to.
   */
  source?: { key: string; channel: boolean; name: string | null; picture: string | null } | undefined;
  /** A channel's colour, from its picture (CCB-S6-053). */
  tint?: { dark: string; light: string } | null | undefined;
  /** A channel's picture that is itself a circle on an empty or black ground (CCB-S6-053). */
  round?: boolean | undefined;
  /**
   * The library track this post is (CCB-S6-004), or null. Cover and audio are served only
   * through the post, so they are public exactly when it is.
   */
  song: PublicSong | null;
  /** Pixel size of the picture (image or cover), so its space is reserved before it loads. */
  mediaSize?: { width: number; height: number } | null;
  /** Set when the picture is animated (CCB-S6-012). */
  animation?: PublicAnimation;
  /** The published message this one answers, for the quiet line of the seamless look. */
  replyTo?: { name: string; text: string } | null;
  /** The same message in full, for the conversation look (CCB-S6-048). Only while it is public. */
  asked?: PublicItem | undefined;
  /** The post before this one in its conversation (CCB-S6-058), in the conversation look. */
  up?: number | undefined;
}

export interface PublicSong {
  trackId: number;
  title: string;
  artist: string | null;
  hasCover: boolean;
  /** False where the instance shows no voice/audio. */
  hasAudio: boolean;
  /** The library's figure, so the player can show the length before anything loads. */
  durationSeconds: number | null;
}

export interface PublicPage {
  items: PublicItem[];
  total: number;
}

interface ItemRow {
  id: string;
  /** md5 over the published text + media path, carried to the card (CCB-S5-051 stage 4). */
  marker: string;
  sender_display_name: string;
  sent_at: string;
  rating: number;
  /** `sent_at::text` — full microsecond precision for the cursor (never the ms ISO). */
  sort_ts: string;
  type: string;
  text_body: string | null;
  formatted_text: unknown;
  foot_lines: number[] | null;
  content_marker: string;
  reactions: ReactionCount[] | null;
  has_media: boolean;
  media_mime: string | null;
  is_bot: boolean;
  reply_to_id: string | null;
  video_provider: string | null;
  video_id: string | null;
  video_start: number | null;
  video_title: string | null;
  bridge_channel_public_id: string | null;
  bridge_channel_name: string | null;
  channel_post: boolean;
  group_id: string | number;
  links: unknown;
  song: {
    id: number;
    title: string;
    artist: string | null;
    cover: boolean;
    duration: number | null;
  } | null;
}

/** Decoded pagination cursor: the exact `(sent_at, id)` sort key of a boundary row. */
export interface Cursor {
  /** Full-precision `sent_at::text`, e.g. `2026-07-18 09:00:00.123456+00`. */
  sentAt: string;
  id: number;
  /** In a list in rated order (CCB-S6-031), the place's rating. */
  rating?: number;
}

export type CursorDir = 'older' | 'newer';

/** Strict shape of a `timestamptz::text` value (space-separated, offset suffix). */
const CURSOR_TS_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}(:?\d{2})?$/;

/** Encodes a row's sort key as an opaque base64url cursor (public data only). */
export function encodeCursor(sentAt: string, id: number, rating?: number): string {
  const rank = rating === undefined ? '' : `${String(rating)}~`;
  return Buffer.from(`${rank}${sentAt}|${id}`, 'utf8').toString('base64url');
}

/**
 * Decodes an opaque cursor with STRICT validation — malformed input returns null
 * (the route maps that to 400, never a silent page-1 that would dupe cards, and the
 * raw string is never fed to SQL). The cursor is a sort key, not a security boundary.
 */
export function decodeCursor(s: string): Cursor | null {
  if (typeof s !== 'string' || s.length === 0 || s.length > 256) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(s, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const i = decoded.lastIndexOf('|');
  if (i <= 0) return null;
  const rank = /^(-?\d{1,9})~/.exec(decoded);
  const sentAt = decoded.slice(rank ? rank[0].length : 0, i);
  const idStr = decoded.slice(i + 1);
  if (!/^\d{1,19}$/.test(idStr)) return null;
  const id = Number.parseInt(idStr, 10);
  if (!Number.isInteger(id) || id < 1) return null;
  if (!CURSOR_TS_RE.test(sentAt)) return null;
  return rank ? { sentAt, id, rating: Number(rank[1]) } : { sentAt, id };
}

/* ── ONE INSTANCE, SOME GROUPS (CCB-S6-001) ─────────────────────────────────
 *
 * An embed instance may be limited to chosen groups. This only ever NARROWS a set the
 * published views already gated; consent is decided before any of it.
 *
 * Every public read of an instance takes the list, including the single-item ones: a filtered
 * list with an unfiltered permalink would leave every other group's posts one URL away. The
 * parameter is REQUIRED on those reads so that a new one cannot forget it without saying so.
 */

/** The channel's posts of the ticked channels. Never true without one. */
function tickedPosts(channelIds: readonly string[], params: unknown[], m: string): string {
  params.push([...channelIds]);
  return `(${m}channel_post AND ${m}bridge_channel_public_id = ANY($${params.length}::text[]))`;
}

function inGroups(groupIds: readonly number[], params: unknown[], m: string): string {
  if (groupIds.length === 0) return '';
  params.push([...groupIds]);
  return ` AND ${m}group_id = ANY($${params.length}::bigint[])`;
}

/**
 * What an instance lets a visitor reach by its address: everything of its groups, and the
 * posts of its channels. A channel post is reachable only through a stream that ticked it.
 */
function reachable(of: StreamSelection, params: unknown[], m = ''): string {
  const rest = `NOT ${m}channel_post${inGroups(of.groupIds, params, m)}`;
  if (of.channelIds.length === 0) return rest;
  return `((${rest}) OR ${tickedPosts(of.channelIds, params, m)})`;
}

/**
 * What stands in the STREAM (CCB-S6-038). Without a ticked channel it is what it always was:
 * the operator's switch puts announcements into a stream of every group, and a stream limited to
 * groups leaves them out. With one, the ticks alone decide: the posts of the ticked channels,
 * once each, and no announcement of any channel.
 */
function inThisStream(of: StreamSelection, params: unknown[], m = ''): string {
  const own = `${m}in_stream${inGroups(of.groupIds, params, m)}`;
  if (of.channelIds.length === 0) {
    return of.groupIds.length === 0 ? own : `${own} AND ${m}bridge_channel_public_id IS NULL`;
  }
  return `((${own} AND ${m}bridge_channel_public_id IS NULL) OR ${tickedPosts(of.channelIds, params, m)})`;
}

function orderedReactions(rows: ReactionCount[] | null): ReactionCount[] {
  return rows ? [...rows].sort((a, b) => REACTIONS.indexOf(a.reaction) - REACTIONS.indexOf(b.reaction)) : [];
}

/** Shared SELECT list for a public item row (includes the full-precision sort key). */
const ITEM_COLUMNS = `md5(concat_ws(':', m.text_body, m.media_path, m.media_derived_path, m.media_error, m.media_strip_skipped)) AS content_marker,
            (SELECT json_agg(json_build_object('reaction', r.reaction, 'total', r.total))
               FROM message_reaction_totals r WHERE r.message_id = m.id) AS reactions,
            m.id, m.sender_display_name, m.sent_at, m.sent_at::text AS sort_ts,
            ${RATING_SQL} AS rating,
            md5(concat_ws(':', m.text_body, m.media_path, m.media_derived_path, m.media_error, m.media_strip_skipped, ARRAY(SELECT r.reaction || r.total FROM message_reaction_totals r WHERE r.message_id = m.id ORDER BY r.reaction)::text)) AS marker,
            m.type::text AS type, m.text_body, m.formatted_text,
            (SELECT x.foot_lines FROM messages x WHERE x.id = m.id) AS foot_lines,
            (m.media_path IS NOT NULL AND m.media_strip_skipped IS NULL) AS has_media, m.media_mime, m.is_bot, m.reply_to_id,
            m.video_provider, m.video_id, m.video_start, m.video_title,
            m.bridge_channel_public_id, m.bridge_channel_name, m.channel_post, m.group_id,
            COALESCE(
              (SELECT json_agg(json_build_object('url', l.url, 'title', l.title) ORDER BY l.id)
               FROM links l WHERE l.message_id = m.id),
              '[]'::json
            ) AS links,
            (SELECT json_build_object('id', t.id, 'title', t.title, 'artist', t.artist,
                                      'cover', t.cover_path IS NOT NULL, 'duration', t.duration_seconds)
               FROM messages x JOIN cinderella_tracks t ON t.id = x.music_track_id
              WHERE x.id = m.id) AS song`;

/** Maps a DB row to a PublicItem (TIMESTAMPTZ → ISO for display; sort_ts → cursor). */
function mapItem(r: ItemRow): PublicItem {
  return mapRow(r, false);
}

/** The same for a list in rated order: its cursors say the rating too. */
function mapRated(r: ItemRow): PublicItem {
  return mapRow(r, true);
}

function mapRow(r: ItemRow, rated: boolean): PublicItem {
  return {
    id: Number(r.id),
    marker: r.marker,
    contentMarker: r.content_marker,
    reactions: orderedReactions(r.reactions),
    senderDisplayName: r.sender_display_name,
    // TIMESTAMPTZ comes back as a Date (pg/PGlite) — normalize to an ISO string
    // so it renders and serializes (JSON-LD) deterministically.
    sentAt: new Date(r.sent_at).toISOString(),
    cursor: encodeCursor(r.sort_ts, Number(r.id), rated ? Number(r.rating) : undefined),
    rating: Number(r.rating),
    type: r.type as ArchiveType,
    textBody: r.text_body,
    formatted: toFormatted(r.formatted_text),
    footLines: r.is_bot === true && !r.channel_post ? (r.foot_lines ?? []) : [],
    links: toLinks(r.links),
    hasMedia: r.has_media,
    mediaMime: r.media_mime,
    // She carried it; the channel wrote it.
    isBot: r.is_bot === true && !r.channel_post,
    replyToId: r.reply_to_id === null ? null : Number(r.reply_to_id),
    video: r.video_id
      ? {
          provider: r.video_provider ?? 'youtube',
          videoId: r.video_id,
          startSeconds: r.video_start ?? 0,
          title: r.video_title,
        }
      : null,
    channel:
      r.bridge_channel_public_id === null
        ? null
        : { publicId: r.bridge_channel_public_id, name: r.bridge_channel_name },
    channelPost: r.channel_post === true,
    groupId: Number(r.group_id),
    song: r.song
      ? {
          trackId: Number(r.song.id),
          title: r.song.title,
          artist: r.song.artist,
          hasCover: r.song.cover === true,
          hasAudio: true,
          durationSeconds: r.song.duration,
        }
      : null,
  };
}

/**
 * Parses the stored `formatted_text` JSONB into runs, defensively. Returns null
 * for anything not a non-empty array of `{t:string}` runs — so a plain message,
 * a redaction-suppressed field (the view emits null), or malformed data all fall
 * back to plain `textBody` rendering. `f` is kept as the raw SDK tag string (or
 * null); the renderer maps known tags to HTML and treats the rest as plain.
 */
function toFormatted(v: unknown): FormattedRun[] | null {
  if (!Array.isArray(v)) return null;
  const out: FormattedRun[] = [];
  for (const raw of v) {
    if (raw && typeof raw === 'object') {
      const t = (raw as { t?: unknown }).t;
      const f = (raw as { f?: unknown }).f;
      if (typeof t === 'string') out.push({ f: typeof f === 'string' ? f : null, t });
    }
  }
  return out.length > 0 ? out : null;
}

function toLinks(v: unknown): PublicLink[] {
  if (!Array.isArray(v)) return [];
  const out: PublicLink[] = [];
  for (const raw of v) {
    if (raw && typeof raw === 'object' && typeof (raw as { url?: unknown }).url === 'string') {
      const r = raw as { url: string; title?: unknown };
      // A link stored before the rule for it, or by another way in, is not published either.
      if (!isWebAddress(r.url)) continue;
      out.push({ url: r.url, title: typeof r.title === 'string' ? r.title : null });
    }
  }
  return out;
}

/**
 * Builds the shared consent-gated WHERE clause for `published_messages`: the
 * instance's enabled types (inlined whitelist) plus the visitor's validated
 * filters. Returned `params` are positional ($1…); a caller that appends its own
 * (LIMIT/OFFSET) starts numbering at `params.length + 1`.
 */
export function buildPublishedWhere(
  enabledTypes: readonly ArchiveType[],
  f: ViewFilters,
  scope: PublicScope = 'stream',
  /** Those of another clause of the same query, which this one goes on numbering. */
  params: unknown[] = [],
): { whereSql: string; params: unknown[] } {
  const where: string[] = [];
  const add = (clause: string, value: unknown): void => {
    params.push(value);
    where.push(clause.replace('?', `$${params.length}`));
  };

  // ── THE SCOPE (CCB-S5-043) ────────────────────────────────────────────────
  //
  // Applied FIRST and unconditionally, before any visitor input, because it is the
  // difference between the two promises rather than a filter a visitor chose. Both are
  // POSITIVE statements of what the surface contains, not exclusions of what it does not:
  // an announcement gains `in_stream` only when the operator said so, and the channel block
  // requires an origin rather than merely excluding members.
  //
  // The instance's groups and channels go with it (CCB-S6-001, CCB-S6-038). The channel block
  // holds announcements, those delivered into the chosen groups.
  if (scope === 'stream') {
    where.push(inThisStream({ groupIds: f.groups ?? [], channelIds: f.channelPosts ?? [] }, params, 'm.'));
  } else {
    where.push('m.bridge_channel_public_id IS NOT NULL AND NOT m.channel_post');
    if (f.groups !== undefined && f.groups.length > 0) add('m.group_id = ANY(?::bigint[])', [...f.groups]);
  }

  // Instance media visibility (always applied) — never show a disabled type.
  // enabledTypes is a subset of the fixed ARCHIVE_TYPES whitelist (never user
  // input), so the IN-list is safe to inline; keeps the query param-array-free.
  where.push(`m.type IN (${enabledTypes.map((t) => `'${t}'`).join(', ')})`);
  // The visitor's (or the embed's) channel selection. A bind parameter, never inlined: a
  // public id arrives from a query string and from an operator-pasted snippet.
  if (f.channels !== undefined && f.channels.length > 0) {
    add('m.bridge_channel_public_id = ANY(?::text[])', [...f.channels]);
  }
  // The groups and channels a visitor chose. A channel that is shown without its name cannot be
  // asked for: the view has no name for it, and the answer is the same as for one that is not here.
  if (f.from) {
    params.push([...f.from.groups], [...f.from.channels]);
    const n = params.length;
    where.push(
      `((m.bridge_channel_public_id IS NULL AND m.group_id = ANY($${n - 1}::bigint[]))` +
        ` OR (m.bridge_channel_public_id = ANY($${n}::text[]) AND m.bridge_channel_name IS NOT NULL))`,
    );
  }
  // Visitor type filter (must itself be an enabled type; the caller validates).
  const songs = 'SELECT id FROM messages WHERE music_track_id IS NOT NULL';
  if (f.type === 'music') where.push(`m.id IN (${songs})`);
  else if (f.type) add('m.type = ?::message_type', f.type);
  // A song is shown as a card, not as text, so "Text" does not list it.
  if (f.type === 'text') where.push(`m.id NOT IN (${songs})`);
  // Time window: the naive input is read in the stream's own zone, and in UTC without one.
  const zoned = (clause: string, value: string): void => {
    params.push(value, f.zone ?? 'UTC');
    where.push(clause.replace('?', `$${params.length - 1}`).replace('ZONE', `TIME ZONE $${params.length}::text`));
  };
  if (f.since) zoned('m.sent_at >= (?::timestamp AT ZONE)', f.since);
  // A day named as the end includes that whole day (CCB-S6-010: it used to stop at its start).
  if (f.until) {
    zoned(
      f.until.length === 10
        ? 'm.sent_at < ((?::date + 1)::timestamp AT ZONE)'
        : 'm.sent_at <= (?::timestamp AT ZONE)',
      f.until,
    );
  }
  // The period of "Top rated" (CCB-S6-031), beside whatever else the visitor chose.
  const since = f.rated ? RATED_SINCE[f.rated] : null;
  if (since) where.push(since);
  // Full-text search over the generated 'simple' tsvector (matches migration 001).
  if (f.q) {
    // Plain words also match as beginnings, so results come while a word is being typed
    // (CCB-S6-010). A query with quotes or a minus keeps its exact meaning.
    const words = /^[\p{L}\p{N}\s]+$/u.test(f.q) ? (f.q.match(/[\p{L}\p{N}]+/gu) ?? []) : [];
    params.push(f.q);
    const whole = `m.search @@ websearch_to_tsquery('simple', $${params.length})`;
    if (words.length === 0) where.push(whole);
    else {
      params.push(words.map((w) => `${w}:*`).join(' & '));
      where.push(`(${whole} OR m.search @@ to_tsquery('simple', $${params.length}))`);
    }
  }

  return { whereSql: `WHERE ${where.join(' AND ')}`, params };
}

/**
 * Lists published items for the public front, newest first, applying the
 * instance's enabled media types plus the visitor's URL-driven filters. All
 * filtering runs in SQL (server-side, crawlable) against `published_messages`.
 */
/** How many published posts the filters match, from the index alone (CCB-S6-010). */
export async function countPublished(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: PublicFilters,
): Promise<number> {
  if (enabledTypes.length === 0) return 0;
  const { whereSql, params } = buildPublishedWhere(enabledTypes, f, 'stream');
  const { rows } = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM published_message_index m ${whereSql}`,
    params,
  );
  return Number(rows[0]?.n ?? 0);
}

export async function listPublishedItems(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: PublicFilters,
  scope: PublicScope = 'stream',
): Promise<PublicPage> {
  // No enabled types → nothing is shown (and no query needed).
  if (enabledTypes.length === 0) return { items: [], total: 0 };

  const { whereSql, params } = buildPublishedWhere(enabledTypes, f, scope);
  // The number and the posts are asked for beside each other: a page waited for one, then the other.
  const counted = db.query<{ n: string }>(
    /*
       * READS THE INDEX, NOT THE CONTENT VIEW (CCB-S5-051, D-236). This wants a number, and
       * `published_messages` computes a `formatted` column from `raw_json`, which on the
       * operator's archive is 207 MB of TOAST it would detoast and discard. Measured on his
       * data: 2,323 ms through the content view, 194 ms through the index.
       * `verify:cheap-queries` fails if this is pointed back.
       */
      `SELECT count(*) AS n FROM published_message_index m ${whereSql}`,
    params,
  );

  const offset = Math.min((f.page - 1) * f.pageSize, Number.MAX_SAFE_INTEGER);
  const limitParam = `$${params.length + 1}`;
  const offsetParam = `$${params.length + 2}`;
  if (f.rated) {
    const [ranked, n] = await Promise.all([ratedItems(db, whereSql, params, { limit: f.pageSize, offset }), counted]);
    return { total: Number(n.rows[0]?.n ?? 0), items: ranked };
  }
  const listed = db.query<ItemRow>(
    `SELECT ${ITEM_COLUMNS}
     FROM published_messages m
     ${whereSql}
     ORDER BY m.sent_at DESC, m.id DESC
     LIMIT ${limitParam} OFFSET ${offsetParam}`,
    [...params, f.pageSize, offset],
  );
  const [countRes, rows] = await Promise.all([counted, listed]);

  return {
    total: Number(countRes.rows[0]?.n ?? 0),
    items: rows.rows.map(mapItem),
  };
}

/**
 * Fetches a SINGLE published item by id for its permalink page (CCB-S3-025).
 * Reads through `published_messages`, so an unpublished / recalled / deleted /
 * no-consent / unknown id returns null — the permalink 404s exactly like the media
 * route, with the same consent gate and no existence oracle beyond publication.
 */
export async function getPublishedItem(
  db: Queryable,
  messageId: number,
  of: StreamSelection,
): Promise<PublicItem | null> {
  // Upper bound too (CCB-S3-025 review): an id above the safe range cannot match a
  // real BIGINT row and would raise a bigint out-of-range error in the query, so
  // reject it here and let the caller 404 cleanly rather than surface a 500.
  if (!Number.isInteger(messageId) || messageId < 1 || messageId > Number.MAX_SAFE_INTEGER) {
    return null;
  }
  const params: unknown[] = [messageId];
  const { rows } = await db.query<ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM published_messages m WHERE m.id = $1 AND ${reachable(of, params, 'm.')}`,
    params,
  );
  return rows[0] ? mapItem(rows[0]) : null;
}

/**
 * Several published items by id in ONE query: the quoted parents of a page. Asking for them one
 * at a time made the seamless view take two seconds (CCB-S6-007). Same gate, same groups.
 */
export async function getPublishedItemsById(
  db: Queryable,
  messageIds: readonly number[],
  of: StreamSelection,
): Promise<Map<number, PublicItem>> {
  const ids = [...new Set(messageIds)].filter((id) => Number.isSafeInteger(id) && id > 0);
  if (ids.length === 0) return new Map();
  const params: unknown[] = [ids];
  const { rows } = await db.query<ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM published_messages m WHERE m.id = ANY($1::bigint[]) AND ${reachable(of, params, 'm.')}`,
    params,
  );
  return new Map(rows.map(mapItem).map((item) => [item.id, item]));
}

/** A cursor-paged slice of published items (CCB-S2-007). */
export interface CursorPage {
  items: PublicItem[];
  hasMore: boolean;
  /** Cursor to fetch the NEXT slice in the same direction; null when exhausted. */
  nextCursor: string | null;
}

/**
 * Which of the posts a page holds are still public under its filters, with the marker of each
 * (CCB-S6-058): the live check of the conversation look, whose posts lie in no span of time.
 */
export async function markersOf(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: ViewFilters,
  ids: readonly number[],
): Promise<{ id: number; marker: string }[]> {
  if (enabledTypes.length === 0 || ids.length === 0) return [];
  const { whereSql, params } = buildPublishedWhere(enabledTypes, f);
  params.push([...ids]);
  const { rows } = await db.query<StateRow>(
    `SELECT m.id,
            md5(concat_ws(':', m.text_body, m.media_path, m.media_derived_path, m.media_error, ARRAY(SELECT r.reaction || r.total FROM message_reaction_totals r WHERE r.message_id = m.id ORDER BY r.reaction)::text)) AS marker
       FROM published_messages m ${whereSql} AND m.id = ANY($${String(params.length)}::bigint[])`,
    params,
  );
  return rows.map((r) => ({ id: Number(r.id), marker: r.marker }));
}

/**
 * Cursor pagination over the published stream (CCB-S2-007) — stable across
 * publish/recall between loads (no offset drift). `older` pages down (DESC, strictly
 * older than the cursor); `newer` pages up (ASC then reversed to newest-first).
 * Reads ONLY `published_messages`; the cursor clause only NARROWS an already
 * consent-gated set, so it can never surface an unpublished/recalled id. Fetches
 * `step+1` to derive `hasMore` without a count query.
 */
export async function listPublishedItemsByCursor(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: ViewFilters,
  cursor: Cursor | null,
  dir: CursorDir,
  step: number,
  scope: PublicScope = 'stream',
): Promise<CursorPage> {
  if (enabledTypes.length === 0) return { items: [], hasMore: false, nextCursor: null };

  const { whereSql, params } = buildPublishedWhere(enabledTypes, f, scope);
  if (f.rated) {
    // Page two continues page one: strictly behind the last post's rating, time and id.
    const ranked = await ratedItems(db, whereSql, params, { limit: step + 1, from: cursor, dir });
    const more = ranked.length > step;
    const kept = more ? ranked.slice(0, step) : ranked;
    if (dir === 'newer') kept.reverse();
    const edge = dir === 'older' ? kept[kept.length - 1] : kept[0];
    return { items: kept, hasMore: more, nextCursor: more && edge ? edge.cursor : null };
  }
  let cursorClause = '';
  if (cursor) {
    const tsP = `$${params.length + 1}`;
    const idP = `$${params.length + 2}`;
    params.push(cursor.sentAt, cursor.id);
    // Expanded-OR form (NOT a row-value constructor — PGlite-unreliable); each value
    // bound once with an explicit cast, mirroring the existing timestamp posture.
    const cmp = dir === 'older' ? '<' : '>';
    cursorClause =
      ` AND (m.sent_at ${cmp} ${tsP}::timestamptz` +
      ` OR (m.sent_at = ${tsP}::timestamptz AND m.id ${cmp} ${idP}::bigint))`;
  }
  const order = dir === 'older' ? 'DESC' : 'ASC';
  const limitP = `$${params.length + 1}`;
  const rows = await db.query<ItemRow>(
    `SELECT ${ITEM_COLUMNS}
     FROM published_messages m
     ${whereSql}${cursorClause}
     ORDER BY m.sent_at ${order}, m.id ${order}
     LIMIT ${limitP}`,
    [...params, step + 1],
  );

  let items = rows.rows.map(mapItem);
  const hasMore = items.length > step;
  if (hasMore) items = items.slice(0, step);
  // `newer` fetched ascending (closest-to-cursor first) → flip to newest-first.
  if (dir === 'newer') items.reverse();
  const boundary = dir === 'older' ? items[items.length - 1] : items[0];
  return { items, hasMore, nextCursor: hasMore && boundary ? boundary.cursor : null };
}

/**
 * Published posts by rating, best first, ties by time, newest first (CCB-S6-031). The order is
 * decided over the light view alone; only the posts asked for are read in full. `where` is
 * `buildPublishedWhere`'s, so this orders a set the publication gate already decided.
 */
async function ratedItems(
  db: Queryable,
  where: string,
  params: readonly unknown[],
  page: {
    limit: number;
    offset?: number;
    from?: Cursor | null;
    dir?: CursorDir;
    /** A narrower set, over columns only the full view has. */
    only?: string;
  },
): Promise<PublicItem[]> {
  const bind = [...params];
  const p = (value: unknown): string => {
    bind.push(value);
    return `$${String(bind.length)}`;
  };
  const down = page.dir !== 'newer';
  const cmp = down ? '<' : '>';
  const order = down ? 'DESC' : 'ASC';
  let after = '';
  if (page.from) {
    const r = `${p(page.from.rating ?? 0)}::int`;
    const ts = `${p(page.from.sentAt)}::timestamptz`;
    const id = `${p(page.from.id)}::bigint`;
    after = `WHERE q.rating ${cmp} ${r}
        OR (q.rating = ${r} AND (q.sent_at ${cmp} ${ts} OR (q.sent_at = ${ts} AND q.id ${cmp} ${id})))`;
  }
  const limit = p(page.limit);
  const offset = p(page.offset ?? 0);
  const picked = await db.query<{ id: string }>(
    `SELECT q.id FROM (
       SELECT m.id, m.sent_at, ${RATING_SQL} AS rating
         FROM ${page.only ? 'published_messages' : 'published_message_index'} m
         ${where}${page.only ? ` AND ${page.only}` : ''}) q
      ${after}
      ORDER BY q.rating ${order}, q.sent_at ${order}, q.id ${order}
      LIMIT ${limit} OFFSET ${offset}`,
    bind,
  );
  if (picked.rows.length === 0) return [];
  // A second query and not a join: joined, the archive decided publication anew for every
  // single post, four seconds a page on the operator's data against a quarter of one.
  const ids = picked.rows.map((r) => Number(r.id));
  const { rows } = await db.query<ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM published_messages m WHERE m.id = ANY($1::bigint[])`,
    [ids],
  );
  return rows.map(mapRated).sort((x, y) => ids.indexOf(x.id) - ids.indexOf(y.id));
}

/** Cheap consent-gated fingerprint of a view (CCB-S2-006 live poll). */
export interface PublishedState {
  /** Published item ids for the view, newest first (same window as the page). */
  ids: number[];
  /**
   * The per-row content marker, parallel to {@link ids} (CCB-S5-051 stage 4, D-237).
   *
   * These were computed in SQL and then thrown away in the `.map()` below, which is why a
   * picture that finished uploading after its message was captured never appeared: the
   * marker moved, the hash moved, and the client could express "this id is gone" and "there
   * is something newer" but had no way to say "this card I already hold is now different".
   */
  markers: string[];
  /** Short version hash over the id list + per-item content marker + total. */
  hash: string;
  total: number;
}

interface StateRow {
  id: string;
  /** md5 over the published text + media path — changes on edit, never leaks. */
  marker: string;
}

/**
 * Version hash of a view: stable for an unchanged set, differs on add/remove/edit.
 * Hashes ONLY the ids + content markers of the given rows (NOT any archive-wide
 * count) so the SSR-seeded page-1 hash (listPublishedIds) and the live span hash
 * (listPublishedSpanState) agree for identical rows — the client's first poll is a
 * true no-op instead of a spurious reconcile (#S2-007 review).
 */
export function streamHash(rows: readonly { id: string | number; marker: string }[]): string {
  const h = createHash('sha256');
  for (const r of rows) {
    // Driver-dependent: PGlite returns `id` as a number, pg as a string — coerce.
    h.update(`\n${String(r.id)}:${String(r.marker)}`);
  }
  return h.digest('hex').slice(0, 16);
}

/**
 * Cheap consent-gated fingerprint of the current view (CCB-S2-006): the published
 * item ids for the instance's active filters (same order/window as
 * {@link listPublishedItems}) plus a version hash. Reads ONLY through
 * `published_messages`, so a recalled / unpublished / rejected id can never appear
 * here — when one leaves the set the hash changes, and the client drops the card.
 * Ids + an md5 content marker only — no bodies, no links, no media bytes: this is
 * the poll endpoint's hot path, kept as light as possible.
 */
export async function listPublishedIds(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: PublicFilters,
  scope: PublicScope = 'stream',
): Promise<PublishedState> {
  if (enabledTypes.length === 0) return { ids: [], markers: [], hash: streamHash([]), total: 0 };

  const { whereSql, params } = buildPublishedWhere(enabledTypes, f, scope);
  const countRes = await db.query<{ n: string }>(
    /*
       * READS THE INDEX, NOT THE CONTENT VIEW (CCB-S5-051, D-236). This wants a number, and
       * `published_messages` computes a `formatted` column from `raw_json`, which on the
       * operator's archive is 207 MB of TOAST it would detoast and discard. Measured on his
       * data: 2,323 ms through the content view, 194 ms through the index.
       * `verify:cheap-queries` fails if this is pointed back.
       */
      `SELECT count(*) AS n FROM published_message_index m ${whereSql}`,
    params,
  );

  const offset = Math.min((f.page - 1) * f.pageSize, Number.MAX_SAFE_INTEGER);
  const limitParam = `$${params.length + 1}`;
  const offsetParam = `$${params.length + 2}`;
  const res = await db.query<StateRow>(
    `SELECT m.id,
            md5(concat_ws(':', m.text_body, m.media_path, m.media_derived_path, m.media_error, ARRAY(SELECT r.reaction || r.total FROM message_reaction_totals r WHERE r.message_id = m.id ORDER BY r.reaction)::text)) AS marker
     FROM published_messages m
     ${whereSql}
     ORDER BY ${f.rated ? `${RATING_SQL} DESC, ` : ''}m.sent_at DESC, m.id DESC
     LIMIT ${limitParam} OFFSET ${offsetParam}`,
    [...params, f.pageSize, offset],
  );

  const total = Number(countRes.rows[0]?.n ?? 0);
  return {
    ids: res.rows.map((r) => Number(r.id)),
    markers: res.rows.map((r) => r.marker),
    hash: streamHash(res.rows),
    total,
  };
}

/**
 * The live check of a list in rated order (CCB-S6-031). It names the posts the page holds, in
 * the order it shows them, because a rating can move a post out of any span between two of them.
 *
 * `ids` are those still public under the visitor's filters; the period is left out, so a post
 * does not vanish from under the mouse for having grown a day old. `hasNewer` says the list
 * made afresh would be another one: a post the page does not hold now stands among its own, or
 * its own stand in another order. The page then offers to sort again and moves nothing itself.
 * `more`: the page has not loaded to the end, so what is missing below its last post is not news.
 */
export async function listRatedState(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: ViewFilters,
  shown: readonly number[],
  more: boolean,
): Promise<SpanState> {
  if (enabledTypes.length === 0) return { ids: [], markers: [], hash: streamHash([]), hasNewer: false };
  const { rated: _period, ...unbounded } = f;
  const held = buildPublishedWhere(enabledTypes, unbounded);
  held.params.push([...shown]);
  const { rows } = await db.query<StateRow & { rating: number; sort_ts: string }>(
    `SELECT m.id, ${RATING_SQL} AS rating, m.sent_at::text AS sort_ts,
            md5(concat_ws(':', m.text_body, m.media_path, m.media_derived_path, m.media_error, ARRAY(SELECT r.reaction || r.total FROM message_reaction_totals r WHERE r.message_id = m.id ORDER BY r.reaction)::text)) AS marker
       FROM published_messages m
       ${held.whereSql} AND m.id = ANY($${String(held.params.length)}::bigint[])
      ORDER BY rating DESC, m.sent_at DESC, m.id DESC`,
    held.params,
  );
  const ids = rows.map((r) => Number(r.id));
  const was = shown.filter((id) => ids.includes(id));
  let moved = was.some((id, i) => ids[i] !== id);
  if (!moved) {
    const all = buildPublishedWhere(enabledTypes, f);
    all.params.push([...shown]);
    const last = more ? rows[rows.length - 1] : undefined;
    const p = all.params.length;
    if (last) all.params.push(Number(last.rating), last.sort_ts, Number(last.id));
    const { rows: found } = await db.query<{ yes: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM (
          SELECT m.id, m.sent_at, ${RATING_SQL} AS rating
            FROM published_message_index m ${all.whereSql} AND NOT (m.id = ANY($${String(p)}::bigint[]))) q
        ${last ? `WHERE q.rating > $${String(p + 1)}::int OR (q.rating = $${String(p + 1)}::int AND (q.sent_at > $${String(p + 2)}::timestamptz OR (q.sent_at = $${String(p + 2)}::timestamptz AND q.id > $${String(p + 3)}::bigint)))` : ''}
        ) AS yes`,
      all.params,
    );
    moved = found[0]?.yes === true;
  }
  return { ids, markers: rows.map((r) => r.marker), hash: streamHash(rows), hasNewer: moved };
}

/** Consent-gated fingerprint of the loaded SPAN (CCB-S2-007 live reconcile). */
export interface SpanState {
  /** Published ids within the loaded band, newest-first. */
  ids: number[];
  /** The per-row content marker, parallel to {@link ids} (CCB-S5-051 stage 4, D-237). */
  markers: string[];
  /** Version hash over those ids + content markers. */
  hash: string;
  /** True when a published item exists NEWER than `top` (a new publish to prepend). */
  hasNewer: boolean;
}

/**
 * Fingerprints the client's currently-loaded band `[bottom, top]` (both inclusive)
 * for the infinite-scroll live reconcile (CCB-S2-007). The client always sends its
 * `top` (topmost rendered cursor), so the span is bounded to EXACTLY the loaded band
 * (≤ WINDOW_CAP) and the `cap` LIMIT never truncates — a head→bottom span would drop
 * the oldest loaded cards once the top is windowed off and wrongly sweep published
 * content. Reads ONLY `published_messages`: a recalled id simply leaves the set (the
 * client removes that card); `hasNewer` (a cheap EXISTS above `top`) tells an
 * at-top client to prepend new publishes. Ids + markers only — never bodies/media.
 */
export async function listPublishedSpanState(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: ViewFilters,
  bottom: Cursor,
  top: Cursor | null,
  cap: number,
  scope: PublicScope = 'stream',
): Promise<SpanState> {
  if (enabledTypes.length === 0) return { ids: [], markers: [], hash: streamHash([]), hasNewer: false };

  const { whereSql, params } = buildPublishedWhere(enabledTypes, f, scope);
  const bTs = `$${params.length + 1}`;
  const bId = `$${params.length + 2}`;
  params.push(bottom.sentAt, bottom.id);
  // Lower bound: newer-than-or-equal to `bottom`.
  let clause =
    ` AND (m.sent_at > ${bTs}::timestamptz` +
    ` OR (m.sent_at = ${bTs}::timestamptz AND m.id >= ${bId}::bigint))`;
  if (top) {
    const tTs = `$${params.length + 1}`;
    const tId = `$${params.length + 2}`;
    params.push(top.sentAt, top.id);
    // Upper bound: older-than-or-equal to `top`.
    clause +=
      ` AND (m.sent_at < ${tTs}::timestamptz` +
      ` OR (m.sent_at = ${tTs}::timestamptz AND m.id <= ${tId}::bigint))`;
  }
  const limitP = `$${params.length + 1}`;
  const res = await db.query<StateRow>(
    `SELECT m.id,
            md5(concat_ws(':', m.text_body, m.media_path, m.media_derived_path, m.media_error, ARRAY(SELECT r.reaction || r.total FROM message_reaction_totals r WHERE r.message_id = m.id ORDER BY r.reaction)::text)) AS marker
     FROM published_messages m
     ${whereSql}${clause}
     ORDER BY m.sent_at DESC, m.id DESC
     LIMIT ${limitP}`,
    [...params, cap],
  );

  let hasNewer = false;
  if (top) {
    const { whereSql: w2, params: p2 } = buildPublishedWhere(enabledTypes, f, scope);
    const nTs = `$${p2.length + 1}`;
    const nId = `$${p2.length + 2}`;
    p2.push(top.sentAt, top.id);
    const ex = await db.query<{ e: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM published_message_index m ${w2}
         AND (m.sent_at > ${nTs}::timestamptz
              OR (m.sent_at = ${nTs}::timestamptz AND m.id > ${nId}::bigint))
       ) AS e`,
      p2,
    );
    hasNewer = Boolean(ex.rows[0]?.e);
  }

  return {
    ids: res.rows.map((r) => Number(r.id)),
    markers: res.rows.map((r) => r.marker),
    hash: streamHash(res.rows),
    hasNewer,
  };
}

/**
 * True iff the message is CURRENTLY published — the consent gate for the public
 * report endpoint (CCB-S2-009). Reading through `published_messages` means an
 * unpublished / recalled / deleted / no-consent / unknown id is non-reportable,
 * with no existence oracle (the caller returns the same neutral confirmation).
 */
export async function isPublished(
  db: Queryable,
  messageId: number,
  of: StreamSelection,
): Promise<boolean> {
  const params: unknown[] = [messageId];
  const { rows } = await db.query<{ one: number }>(
    `SELECT 1 AS one FROM published_message_index WHERE id = $1 AND ${reachable(of, params)}`,
    params,
  );
  return rows.length > 0;
}

export interface PublishedMedia {
  /** The path to SERVE: always the cleaned copy, never the member's own file (D-298). */
  mediaPath: string;
  mediaMime: string | null;
  type: ArchiveType;
}

/**
 * Resolves a message's media ONLY if that message is currently published.
 * Returns null when the message is not published, does not exist, or has no
 * media — the consent gate for the public media route. Never returns a raw path
 * for an unpublished item.
 */
export async function getPublishedMedia(
  db: Queryable,
  messageId: number,
  of: StreamSelection,
): Promise<PublishedMedia | null> {
  const params: unknown[] = [messageId];
  const { rows } = await db.query<{
    media_derived_path: string | null;
    media_mime: string | null;
    type: string;
  }>(
    `SELECT media_derived_path, media_mime, type::text AS type
     FROM published_messages
     WHERE id = $1 AND ${reachable(of, params)}`,
    params,
  );
  const r = rows[0];
  // THE METADATA GATE (CCB-S3-011 §1, D-298). Only the cleaned copy is ever served. No
  // copy means the file is not published: never "publish the original".
  if (!r?.media_derived_path) return null;
  return {
    mediaPath: r.media_derived_path,
    mediaMime: r.media_mime,
    type: r.type as ArchiveType,
  };
}

/** Newest published item's `sent_at` (ISO), for sitemap/feed `lastmod`. Null when
 * nothing is published for the enabled types — the consent gate again.
 *
 * `in_stream` (CCB-S5-043): these artifacts describe the STREAM, which is the page they
 * point at. An announcement the operator kept out of the stream still has a working
 * permalink, because it is published; it must not move the stream's `lastmod`. */
export async function publishedLastmod(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  of: StreamSelection,
): Promise<string | null> {
  if (enabledTypes.length === 0) return null;
  const list = enabledTypes.map((t) => `'${t}'`).join(', ');
  const params: unknown[] = [];
  const { rows } = await db.query<{ ts: string | null }>(
    `SELECT max(sent_at) AS ts FROM published_message_index
      WHERE ${inThisStream(of, params)} AND type IN (${list})`,
    params,
  );
  const ts = rows[0]?.ts;
  return ts ? new Date(ts).toISOString() : null;
}

/**
 * How many posts a stream holds and when the newest was sent, for several streams from ONE question
 * (CCB-S6-059). Each asked for itself, twice, and every time the whole archive was judged again.
 */
export async function streamHoldings(
  db: Queryable,
  streams: readonly { kinds: readonly ArchiveType[]; filters: ViewFilters }[],
): Promise<{ posts: number; newest: string | null }[]> {
  const out = streams.map((): { posts: number; newest: string | null } => ({ posts: 0, newest: null }));
  const params: unknown[] = [];
  const parts = streams.flatMap((s, i) =>
    s.kinds.length === 0
      ? []
      : [`SELECT ${String(i)} AS i, count(*) AS n, max(m.sent_at) AS newest FROM shown m ${buildPublishedWhere(s.kinds, s.filters, 'stream', params).whereSql}`],
  );
  if (parts.length === 0) return out;
  const { rows } = await db.query<{ i: number; n: string | number; newest: string | null }>(
    `WITH shown AS MATERIALIZED (SELECT * FROM published_message_index) ${parts.join(' UNION ALL ')}`,
    params,
  );
  for (const r of rows) out[Number(r.i)] = { posts: Number(r.n), newest: r.newest === null ? null : new Date(r.newest).toISOString() };
  return out;
}

/**
 * How many PUBLISHED messages match a free-text query — the number behind
 * Cinderella's SEARCH answer in chat (CCB-S3-002 §5).
 *
 * It reads `published_messages`, so a member searching in the group is told only
 * about the archive as the public sees it: a count here can never reveal that an
 * unpublished, recalled or deleted message exists. The query goes through
 * `websearch_to_tsquery`, the same parser the public front uses, so it is a bind
 * parameter and never string-built SQL.
 *
 * ── THE SEARCH USED TO COUNT ITSELF (CCB-S5-027, D-181) ──────────────────────
 *
 * Observed live: two hosted bots answered one `/search` with 8 and 9. The difference was
 * not a race in the model or a stale cache, it was one row, and the row was the member's
 * own search request. `registerCapture` persists a message BEFORE the interaction layer
 * runs - deliberately, so her reply can be linked to it - and `message_publish_state`
 * publishes a member row on consent alone, with `member_category` consulted only when it is
 * set, which happens AFTER the reply. So at the moment of counting, the message asking the
 * question is a published message containing the query, and it matches. With two bots in
 * one group there are two such rows and the second bot to run counts both.
 *
 * Three exclusions, and each is a different sentence about what an archive search is:
 *
 *   THIS GROUP. `countPublishedMatching` had no group filter at all, so a member in one
 *   group was told how often a DIFFERENT group had used a word, under a sentence that says
 *   "this group". No consent is broken by that - everything counted is public either way -
 *   but it is not the question that was asked, and with a bot per group it is not even
 *   nearly it.
 *
 *   NOT HER. Her replies are derived from the archive rather than part of it: they quote
 *   the member's own query back, so every search plants a hit for the next one, and the
 *   count climbs with nobody having said anything. `archive/settings.ts` has recorded that
 *   effect since CCB-S3-007 and answered it by shipping the category excluded, which is a
 *   default an operator can turn off. This is the invariant underneath it.
 *
 *   NOT A SEARCH REQUEST. `member_category = 'search'` is a member asking the question, not
 *   the group discussing the subject, and the row being answered right now is excluded by
 *   its id because its category has not been written yet.
 *
 * What is left is what members said to each other, in this group, before the question was
 * asked. That also makes two co-tenant bots return the SAME number, which the co-tenancy
 * election (D-182) makes moot and which is worth having anyway: one of them was wrong.
 */
export async function countPublishedMatching(
  db: Queryable,
  q: string,
  scope: {
    /** The group the question was asked in. */
    groupId: number;
    /** The asking message's own `group_msg_id`, so the question is never its own answer. */
    excludeGroupMsgId: number;
  },
): Promise<number> {
  const term = q.trim();
  if (!term) return 0;
  const { rows } = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM published_message_index
     WHERE search @@ websearch_to_tsquery('simple', $1)
       AND group_id = $2
       AND group_msg_id <> $3
       AND is_bot = FALSE
       AND (member_category IS NULL OR member_category <> 'search')`,
    [term, scope.groupId, scope.excludeGroupMsgId],
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Published item refs (id + lastmod) for the per-instance sitemap (CCB-S3-025), so
 * each item's permalink is crawlable. Newest first, capped so a large archive never
 * produces an unbounded sitemap. Consent-gated via `published_messages`, so only
 * currently-published items are listed.
 */
export async function listPublishedItemRefs(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  limit: number,
  of: StreamSelection,
): Promise<{ id: number; lastmod: string }[]> {
  if (enabledTypes.length === 0) return [];
  const list = enabledTypes.map((t) => `'${t}'`).join(', ');
  const params: unknown[] = [Math.max(0, Math.floor(limit))];
  const { rows } = await db.query<{ id: string; ts: string }>(
    `SELECT id, sent_at::text AS ts FROM published_message_index
      WHERE ${inThisStream(of, params)} AND type IN (${list})
      ORDER BY sent_at DESC, id DESC
      LIMIT $1`,
    params,
  );
  return rows.map((r) => ({ id: Number(r.id), lastmod: new Date(r.ts).toISOString() }));
}

/** One channel a visitor can select, on either surface (CCB-S5-043, D-215). */
export interface PublicChannel {
  /** The only channel identifier that ever reaches a visitor. */
  publicId: string;
  /** Null when the operator publishes this channel without naming it. */
  name: string | null;
  /** Published announcements from this channel, within the scope asked for. */
  count: number;
}

/**
 * The channels that have actually posted into a surface, for its selector.
 *
 * DERIVED FROM THE PUBLISHED ROWS, never from the publication table: a channel switched on
 * with nothing archived yet would otherwise appear in the dropdown and select an empty page,
 * and a channel switched off would linger. The dropdown therefore lists exactly what
 * choosing an entry can find, which is the same rule the bridge console's own forward filter
 * follows.
 *
 * `scope` matters: the stream's dropdown must not offer a channel whose announcements the
 * operator kept out of the stream, because picking it would empty the page with nothing
 * saying why.
 */
export async function listPublishedChannels(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  scope: PublicScope,
  of: StreamSelection,
): Promise<PublicChannel[]> {
  if (enabledTypes.length === 0) return [];
  const list = enabledTypes.map((t) => `'${t}'`).join(', ');
  const params: unknown[] = [];
  const here =
    scope === 'stream'
      ? inThisStream(of, params)
      : `NOT channel_post${inGroups(of.groupIds, params, '')}`;
  const { rows } = await db.query<{ pid: string; name: string | null; n: string | number }>(
    `SELECT bridge_channel_public_id AS pid,
            max(bridge_channel_name) AS name,
            count(*) AS n
       FROM published_message_index
      WHERE bridge_channel_public_id IS NOT NULL
        AND type IN (${list})
        AND ${here}
      GROUP BY bridge_channel_public_id
      ORDER BY max(bridge_channel_name) NULLS LAST, bridge_channel_public_id`,
    params,
  );
  // `max(name)` rather than a name per row: the name is stamped per announcement, so a
  // channel renamed mid-life has several, and one label has to win. NULL throughout means
  // anonymised, and `max` of all-NULL is NULL, so the anonymous case survives intact.
  return rows.map((r) => ({ publicId: r.pid, name: r.name, count: Number(r.n) }));
}

/**
 * Where the posts of a stream come from: its groups, by the archive's number, and its channels
 * that are shown with their name (CCB-S6-043). Read off what a visitor can see, so a source with
 * nothing in the stream is not in here.
 */
export async function listStreamSources(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  of: StreamSelection,
): Promise<{ groups: number[]; channels: { publicId: string; name: string }[] }> {
  if (enabledTypes.length === 0) return { groups: [], channels: [] };
  const params: unknown[] = [];
  const { rows } = await db.query<{ gid: string | number | null; pid: string | null; name: string | null }>(
    `SELECT CASE WHEN bridge_channel_public_id IS NULL THEN group_id END AS gid,
            bridge_channel_public_id AS pid, max(bridge_channel_name) AS name
       FROM published_message_index
      WHERE ${inThisStream(of, params)} AND type IN (${enabledTypes.map((t) => `'${t}'`).join(', ')})
      GROUP BY 1, 2`,
    params,
  );
  return {
    groups: rows.flatMap((r) => (r.gid === null ? [] : [Number(r.gid)])),
    channels: rows.flatMap((r) => (r.pid !== null && r.name !== null ? [{ publicId: r.pid, name: r.name }] : [])),
  };
}

/** The most recent published image, for OG/Twitter/`ItemList` preview imagery. */
export async function latestPublishedImageId(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  of: StreamSelection,
): Promise<number | null> {
  if (!enabledTypes.includes('image')) return null;
  const params: unknown[] = [];
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM published_message_index
     WHERE ${inThisStream(of, params)} AND type = 'image'::message_type AND media_path IS NOT NULL
     ORDER BY sent_at DESC, id DESC
     LIMIT 1`,
    params,
  );
  return rows[0] ? Number(rows[0].id) : null;
}

/* ── THE FULL VIEW (CCB-S6-025) ─────────────────────────────────────────────
 *
 * A picture, a song cover or a video of the stream opened by itself, and the ones before and
 * after it. Both reads go through `buildPublishedWhere` with the 'stream' scope, so the full
 * view can reach exactly what the stream can: same publication gate, same groups, same
 * media types, same visitor filters. Neither read exists for anything the stream leaves out.
 */

/**
 * Posts that carry something the full view can open. A STATEMENT of what is allowed, and the
 * renderer decides again per item (`openableKind`), because whether a file has arrived is
 * not known here.
 */
const OPENABLE_SQL = `((m.media_path IS NOT NULL AND m.type IN ('image', 'video'))
  OR EXISTS (SELECT 1 FROM messages x JOIN cinderella_tracks t ON t.id = x.music_track_id
              WHERE x.id = m.id AND t.cover_path IS NOT NULL))`;

const PICTURE_SQL = `(m.media_path IS NOT NULL AND m.type = 'image')`;

/** A post that is only words (CCB-S6-030): no file, no linked video, no song. */
const WORDS_SQL = `(m.type = 'text' AND m.media_path IS NULL AND m.video_id IS NULL AND m.text_body ~ '\\S'
  AND NOT EXISTS (SELECT 1 FROM messages x WHERE x.id = m.id AND x.music_track_id IS NOT NULL))`;

/** What a walk through the stream stops at: everything that opens, the pictures of the
 * slideshow, or those and the posts of words. */
export type Walk = 'openable' | 'pictures' | 'words';

/** The first pictures of a stream in its order (the newest, or the best rated), for where its slideshow begins (CCB-S6-027). */
export async function listNewestPictures(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: ViewFilters,
  limit: number,
): Promise<PublicItem[]> {
  if (enabledTypes.length === 0) return [];
  const { whereSql, params } = buildPublishedWhere(enabledTypes, f, 'stream');
  if (f.rated) {
    return ratedItems(db, whereSql, params, { limit: Math.max(1, Math.min(limit, 12)), only: PICTURE_SQL });
  }
  const { rows } = await db.query<ItemRow>(
    `SELECT ${ITEM_COLUMNS}
       FROM published_messages m
       ${whereSql} AND ${PICTURE_SQL}
      ORDER BY m.sent_at DESC, m.id DESC
      LIMIT $${params.length + 1}`,
    [...params, Math.max(1, Math.min(limit, 12))],
  );
  return rows.map(mapItem);
}

/** One item of THIS instance's stream by id, or null. Unlike `getPublishedItem` it also
 * requires the stream scope and an enabled type: the full view is a view of the stream. */
export async function getStreamItem(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  of: StreamSelection,
  messageId: number,
): Promise<PublicItem | null> {
  if (enabledTypes.length === 0) return null;
  if (!Number.isSafeInteger(messageId) || messageId < 1) return null;
  const { whereSql, params } = buildPublishedWhere(enabledTypes, selectionFilters(of), 'stream');
  params.push(messageId);
  const { rows } = await db.query<ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM published_messages m ${whereSql} AND m.id = $${params.length}::bigint`,
    params,
  );
  return rows[0] ? mapItem(rows[0]) : null;
}

/**
 * The openable posts next to a place in the stream, NEAREST FIRST. `older` walks down the
 * stream, `newer` walks up. A few are returned, not one, because the caller may find the
 * nearest one's file has not arrived.
 */
export async function listOpenableNear(
  db: Queryable,
  enabledTypes: readonly ArchiveType[],
  f: ViewFilters,
  from: Cursor,
  dir: CursorDir,
  limit: number,
  walk: Walk = 'openable',
): Promise<PublicItem[]> {
  if (enabledTypes.length === 0) return [];
  const { whereSql, params } = buildPublishedWhere(enabledTypes, f, 'stream');
  const wanted =
    walk === 'openable' ? OPENABLE_SQL : walk === 'pictures' ? PICTURE_SQL : `(${PICTURE_SQL} OR ${WORDS_SQL})`;
  if (f.rated) {
    return ratedItems(db, whereSql, params, {
      limit: Math.max(1, Math.min(limit, 12)),
      from,
      dir,
      only: wanted,
    });
  }
  const tsP = `$${params.length + 1}`;
  const idP = `$${params.length + 2}`;
  const limitP = `$${params.length + 3}`;
  const cmp = dir === 'older' ? '<' : '>';
  const order = dir === 'older' ? 'DESC' : 'ASC';
  const { rows } = await db.query<ItemRow>(
    `SELECT ${ITEM_COLUMNS}
       FROM published_messages m
       ${whereSql} AND ${wanted}
        AND (m.sent_at ${cmp} ${tsP}::timestamptz
             OR (m.sent_at = ${tsP}::timestamptz AND m.id ${cmp} ${idP}::bigint))
      ORDER BY m.sent_at ${order}, m.id ${order}
      LIMIT ${limitP}`,
    [...params, from.sentAt, from.id, Math.max(1, Math.min(limit, 12))],
  );
  return rows.map(mapItem);
}
