/**
 * `embed_instances` — the widget-config data model (A4). Each instance maps an
 * instance-id to the design/theme/filter settings the future public
 * `/embed/<instance-id>` route will resolve server-side. The widget rendering
 * itself is a later season; Season 0 owns the model, admin UI, and snippet
 * generator.
 */

import { randomBytes } from 'node:crypto';
import type { Queryable } from './pool.js';
import { VIDEO_PROVIDERS } from '../media/video.js';

/** Widget design/behaviour settings — all centralized, nothing on the host page. */
export interface EmbedSettings {
  theme: {
    mode: 'light' | 'dark' | 'auto';
    /** Hex colors, e.g. "#0f172a". */
    colorAccent: string;
    colorBackground: string;
    colorText: string;
  };
  layout: 'list' | 'grid';
  /**
   * How the posts look (CCB-S6-048): 'rows', one under the other as they always stood, or
   * 'conversation', bubbles with the days between them. `?look=new` shows the second one
   * whatever is stored here, so that it can be looked at first.
   */
  look: 'rows' | 'conversation';
  /** Where this stream's days begin and end, as an IANA name (CCB-S6-048). */
  timeZone: string;
  /**
   * Up to `PORTRAITS_MAX` other pictures of her (CCB-S6-053): names of files under the asset
   * root, which now and then stand in her portrait for a moment. Only the conversation look
   * shows them. Added and removed by their own steps, never by saving the stream's settings.
   */
  portraits: string[];
  /**
   * The seamless appearance (CCB-S6-004): inside a frame the stream has no chrome of its own
   * and reads as part of the host page. Off by default.
   */
  seamless: boolean;
  /** Offer "Listen along": the stream plays what she plays (CCB-S6-005). Off by default. */
  listenAlong: boolean;
  /**
   * The slideshow of the full view (CCB-S6-027, D-289). `trackId` is a track of the Music
   * Library or null for a silent show; whether it may be played is asked again on every read
   * (`getPlayableTrack`), never stored here.
   */
  slideshow: {
    enabled: boolean;
    /** Seconds per picture, `SLIDESHOW_SECONDS`. */
    seconds: number;
    trackId: number | null;
  };
  /** Show the profile pictures of members who agreed to it (CCB-S6-008). */
  memberPictures: boolean;
  /**
   * The size of the stream's group above it (CCB-S6-032). Off by default: a new public figure
   * is switched on and never arrives with an update. `roles` only together with `show`; `bots`
   * (CCB-S6-053) is on unless switched off, and is said only by the conversation look.
   */
  groupSize: { show: boolean; roles: boolean; bots: boolean };
  /** Show reaction totals under published posts (CCB-S6-011). */
  showReactions: boolean;
  /**
   * The groups this stream shows (CCB-S6-001), as the archive's own `messages.group_id`
   * values. EMPTY means every group, which is what every instance stored before this field
   * existed gets. Ids rather than names, because groups are renamed.
   */
  groupIds: number[];
  /**
   * The channels whose posts stand in this stream (CCB-S6-038), as the public ids of
   * `cinderella_bridge_channel_publication`: that id outlives a rejoin, which gives a channel a
   * new group id. EMPTY means none, so an instance stored before this field shows what it showed.
   */
  channelIds: string[];
  /**
   * "Visitors may choose groups and channels" (CCB-S6-043). Off by default, because with it the
   * NAME of a group is public. So a group is offered only under a name the operator saved here:
   * one that came later has none and is not offered. `id` is made here and is the only thing about
   * a group that stands in an address. `channels` holds only names that differ from the real one.
   */
  sources: {
    choose: boolean;
    groups: { id: string; ids: number[]; name: string }[];
    channels: Record<string, string>;
  };
  filters: {
    byType: boolean;
    byTime: boolean;
    search: boolean;
    /** The visitor may sort by rating (CCB-S6-031). Offered only while reactions are shown. */
    byRating: boolean;
  };
  /** Which media types the widget shows. */
  media: {
    text: boolean;
    image: boolean;
    video: boolean;
    voice: boolean;
    file: boolean;
    link: boolean;
  };
  /** Media player behaviour (CCB-S2-008). Governs all downloadable media so it
   * extends from video (today) to images later without a schema change. */
  player: {
    /** Show a download button on media (and keep the native player's download
     * control). Default ON. When off: button hidden + `controlsList=nodownload`. */
    showDownload: boolean;
  };
  /**
   * Video-link cards (CCB-S3-014). When `embed` is off, a video link renders as a
   * plain link. `providers` is the subset of known matchers that are enabled.
   * `showNotice` toggles the "playing loads content from …" line on the card.
   */
  video: {
    embed: boolean;
    providers: string[];
    showNotice: boolean;
  };
  /**
   * Per-card share bar (CCB-S3-025). Script-free links (built in src/web/share.ts)
   * plus a copy-link action; loads no third-party code. Default ON.
   */
  share: {
    enabled: boolean;
    /** Ordered network keys offered (subset of SHARE_NETWORKS). Copy-link is always shown. */
    networks: string[];
    /** Bar permanently visible instead of hover-revealed (mobile is always permanent). */
    alwaysVisible: boolean;
  };
  /**
   * Attribution on Cinderella's OWN stream cards (CCB-S3-025). Her name plus the
   * label link to the identity URL. `label` blank → no label; `url` blank → not a
   * link. Default ON, labelled "(SimpleX AI Bot)", pointing at the repo — an
   * operator running their own instance can blank or change both.
   */
  attribution: {
    enabled: boolean;
    label: string;
    url: string;
  };
  /** Full SEO & marketing suite (CCB-S2-004) — all admin-configurable. */
  seo: SeoSettings;
}

/**
 * Per-instance SEO / marketing configuration (CCB-S2-004). Every field is
 * admin-editable with a sensible default (D-015). Nothing here relaxes the
 * consent gate: the artifacts that consume it (structured data, sitemap, feed,
 * previews) still emit only published content (D-016).
 */
export interface SeoSettings {
  /** Title template; tokens `{instance}`, `{section}` (search/type context). */
  titleTemplate: string;
  /** Meta description (empty → a sensible generated default). */
  description: string;
  /** Comma-separated keywords (empty → omitted). */
  keywords: string;
  /** Robots meta directive for the public front, e.g. `index, follow`. */
  robots: string;
  /** Canonical base URL override (empty → the deployment origin). */
  canonicalBase: string;
  og: {
    siteName: string;
    locale: string;
    type: string;
    /** Operator-set absolute image URL (empty → auto/none). */
    imageUrl: string;
    /** Serve an auto-generated OG preview image per instance. */
    autoImage: boolean;
    /** Twitter @handle for `twitter:site` (empty → omitted). */
    twitterSite: string;
  };
  org: {
    name: string;
    url: string;
    logoUrl: string;
    /** Newline-separated profile URLs for schema.org `sameAs`. */
    sameAs: string;
  };
  /** schema.org type toggles for the JSON-LD `@graph`. */
  jsonld: {
    website: boolean;
    organization: boolean;
    itemList: boolean;
    postings: boolean;
    postingType: 'DiscussionForumPosting' | 'Article' | 'SocialMediaPosting';
    media: boolean;
  };
  feed: { enabled: boolean };
}

/** Bounds of the time one picture of the slideshow is shown. */
export const SLIDESHOW_SECONDS = { min: 3, max: 15, default: 5 } as const;

export const DEFAULT_EMBED_SETTINGS: EmbedSettings = {
  theme: {
    mode: 'auto',
    colorAccent: '#0f766e',
    colorBackground: '#ffffff',
    colorText: '#0f172a',
  },
  layout: 'list',
  look: 'rows',
  timeZone: 'UTC',
  portraits: [],
  seamless: false,
  listenAlong: false,
  slideshow: { enabled: true, seconds: SLIDESHOW_SECONDS.default, trackId: null },
  memberPictures: true,
  showReactions: true,
  groupSize: { show: false, roles: false, bots: true },
  groupIds: [],
  channelIds: [],
  sources: { choose: false, groups: [], channels: {} },
  filters: { byType: true, byTime: true, search: true, byRating: true },
  media: { text: true, image: true, video: true, voice: true, file: true, link: true },
  player: { showDownload: true },
  video: { embed: true, providers: ['youtube'], showNotice: true },
  share: {
    enabled: true,
    networks: ['x', 'facebook', 'reddit', 'whatsapp', 'telegram'],
    alwaysVisible: false,
  },
  attribution: {
    enabled: true,
    label: '(SimpleX AI Bot)',
    url: 'https://github.com/saschadaemgen/CIND3R3LLA',
  },
  seo: {
    titleTemplate: '{instance}{section}',
    description: '',
    keywords: '',
    robots: 'index, follow',
    canonicalBase: '',
    og: {
      siteName: 'CIND3R3LLA Archive',
      locale: 'en_US',
      type: 'website',
      imageUrl: '',
      autoImage: false,
      twitterSite: '',
    },
    org: { name: 'CIND3R3LLA', url: '', logoUrl: '', sameAs: '' },
    jsonld: {
      website: true,
      organization: true,
      itemList: true,
      postings: true,
      postingType: 'DiscussionForumPosting',
      media: true,
    },
    feed: { enabled: true },
  },
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function color(v: unknown, fallback: string): string {
  return typeof v === 'string' && HEX_COLOR_RE.test(v) ? v.toLowerCase() : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (v === 'on' || v === 'true') return true;
  if (v === 'off' || v === 'false') return false;
  return fallback;
}

function str(v: unknown, fallback: string, max = 300): string {
  return typeof v === 'string' ? v.slice(0, max) : fallback;
}

/** Validates an https URL (returns fallback for anything else) — used for every
 * operator-supplied URL so a stored/posted value can never inject javascript: etc. */
function httpsUrl(v: unknown, fallback: string): string {
  if (typeof v !== 'string' || v.trim() === '') return fallback;
  try {
    const u = new URL(v.trim());
    return u.protocol === 'https:' ? u.toString() : fallback;
  } catch {
    return fallback;
  }
}

/** Like {@link httpsUrl} but an EMPTY input stays empty (a blankable URL), while an
 * invalid non-empty value also becomes '' — never a javascript:/http: scheme. */
function optionalHttpsUrl(v: unknown): string {
  if (typeof v !== 'string') return '';
  const t = v.trim();
  if (t === '') return '';
  try {
    return new URL(t).protocol === 'https:' ? t : '';
  } catch {
    return '';
  }
}

/** Recognised share network keys (kept in step with src/web/share.ts). */
const SHARE_KEYS = ['x', 'facebook', 'reddit', 'whatsapp', 'telegram', 'linkedin', 'email'];

function normalizeShare(input: unknown, d: EmbedSettings['share']): EmbedSettings['share'] {
  const o = asRecord(input);
  const raw = o['networks'];
  // A present array (even empty) is honoured, so "offer none" is possible; absent
  // (a stored settings blob predating this field) falls back to the default set.
  const networks = Array.isArray(raw)
    ? [...new Set(raw.map((x) => String(x).trim().toLowerCase()).filter((x) => SHARE_KEYS.includes(x)))]
    : [...d.networks];
  return {
    enabled: bool(o['enabled'], d.enabled),
    networks,
    alwaysVisible: bool(o['alwaysVisible'], d.alwaysVisible),
  };
}

function normalizeAttribution(
  input: unknown,
  d: EmbedSettings['attribution'],
): EmbedSettings['attribution'] {
  // A stored blob predating this field → all defaults (label + repo link on).
  if (input == null || typeof input !== 'object') return { ...d };
  const o = asRecord(input);
  return {
    enabled: bool(o['enabled'], d.enabled),
    label: str(o['label'], d.label, 60).trim(),
    // Present (even empty) is honoured, so the operator can blank the link; absent
    // keeps the default repo URL.
    // The repository was renamed (CCB-S6-024). A stored copy of the old default follows
    // it; any other address is the operator's and is left alone.
    url: 'url' in o ? currentRepositoryUrl(optionalHttpsUrl(o['url']), d.url) : d.url,
  };
}

/** The address the project repository had before it was renamed. */
const FORMER_REPOSITORY_URL = 'https://github.com/saschadaemgen/cinderella';

function currentRepositoryUrl(stored: string, shipped: string): string {
  return stored.replace(/\/+$/, '') === FORMER_REPOSITORY_URL ? shipped : stored;
}

function normalizeRobots(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  const t = v.trim().slice(0, 80);
  return t.length > 0 && /^[a-z, :-]+$/i.test(t) ? t : fallback;
}

function normalizeHandle(v: unknown): string {
  if (typeof v !== 'string') return '';
  const m = v
    .trim()
    .replace(/^@/, '')
    .match(/^[A-Za-z0-9_]{1,15}$/);
  return m ? `@${m[0]}` : '';
}

/** Normalizes untrusted SEO settings (form/JSON) — unknown dropped, invalid → defaults. */
export function normalizeSeo(input: unknown): SeoSettings {
  const d = DEFAULT_EMBED_SETTINGS.seo;
  const o = asRecord(input);
  const og = asRecord(o['og']);
  const org = asRecord(o['org']);
  const jl = asRecord(o['jsonld']);
  const feed = asRecord(o['feed']);
  const pt = jl['postingType'];
  const locale = typeof og['locale'] === 'string' ? og['locale'] : '';
  return {
    titleTemplate: str(o['titleTemplate'], d.titleTemplate, 200) || d.titleTemplate,
    description: str(o['description'], d.description, 500),
    keywords: str(o['keywords'], d.keywords, 400),
    robots: normalizeRobots(o['robots'], d.robots),
    canonicalBase: httpsUrl(o['canonicalBase'], d.canonicalBase),
    og: {
      siteName: str(og['siteName'], d.og.siteName, 120),
      locale: /^[a-z]{2}_[A-Z]{2}$/.test(locale) ? locale : d.og.locale,
      type: str(og['type'], d.og.type, 40),
      imageUrl: httpsUrl(og['imageUrl'], d.og.imageUrl),
      autoImage: bool(og['autoImage'], d.og.autoImage),
      twitterSite: normalizeHandle(og['twitterSite']),
    },
    org: {
      name: str(org['name'], d.org.name, 120),
      url: httpsUrl(org['url'], d.org.url),
      logoUrl: httpsUrl(org['logoUrl'], d.org.logoUrl),
      sameAs: str(org['sameAs'], d.org.sameAs, 1000),
    },
    jsonld: {
      website: bool(jl['website'], d.jsonld.website),
      organization: bool(jl['organization'], d.jsonld.organization),
      itemList: bool(jl['itemList'], d.jsonld.itemList),
      postings: bool(jl['postings'], d.jsonld.postings),
      postingType:
        pt === 'Article' || pt === 'SocialMediaPosting' || pt === 'DiscussionForumPosting'
          ? pt
          : d.jsonld.postingType,
      media: bool(jl['media'], d.jsonld.media),
    },
    feed: { enabled: bool(feed['enabled'], d.feed.enabled) },
  };
}

/**
 * Normalizes untrusted input (form posts, stored JSON) into a valid
 * EmbedSettings — unknown fields dropped, invalid values replaced by defaults.
 */
/** Normalizes the video-card group; unknown provider keys are dropped. */
function normalizeVideo(
  input: unknown,
  d: EmbedSettings['video'],
): EmbedSettings['video'] {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const known = new Set(VIDEO_PROVIDERS.map((p) => p.key));
  const raw = o['providers'];
  const list = Array.isArray(raw)
    ? raw.map((x) => String(x))
    : typeof raw === 'object' && raw
      ? Object.keys(raw) // checkbox map { youtube: 'on' }
      : [...d.providers];
  const providers = [...new Set(list.map((x) => x.trim().toLowerCase()).filter((x) => known.has(x)))];
  return {
    embed: bool(o['embed'], d.embed),
    providers: 'providers' in o ? providers : [...d.providers],
    showNotice: bool(o['showNotice'], d.showNotice),
  };
}

/** Whole positive numbers only; anything else is dropped (CCB-S6-001). */
function normalizeGroupSize(v: unknown): EmbedSettings['groupSize'] {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const show = bool(o['show'], false);
  return { show, roles: show && bool(o['roles'], false), bots: bool(o['bots'], true) };
}

function normalizeGroupIds(input: unknown): number[] {
  if (!Array.isArray(input)) return [];
  const ids = (input as unknown[])
    .map((v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v))
    .filter((v): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0);
  return [...new Set(ids)].sort((a, b) => a - b);
}

/** The shape `mintChannelPublicId` makes and the database allows, and nothing else. */
function normalizeChannelIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const ids = (input as unknown[]).filter(
    (v): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(v),
  );
  return [...new Set(ids)].sort();
}

/** How many other pictures of her a stream may hold. */
export const PORTRAITS_MAX = 4;

/** The names `storeChapterImage` gives a portrait, and nothing else. */
function normalizePortraits(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const names = (input as unknown[]).filter((v): v is string => typeof v === 'string' && /^portrait-[0-9a-f]{16}\.jpg$/.test(v));
  return [...new Set(names)].slice(0, PORTRAITS_MAX);
}

/** The longest name of a source. */
export const SOURCE_NAME_MAX = 60;

function normalizeSources(input: unknown): EmbedSettings['sources'] {
  const o = asRecord(input);
  const name = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, SOURCE_NAME_MAX) : '');
  const groups: EmbedSettings['sources']['groups'] = [];
  for (const g of Array.isArray(o['groups']) ? (o['groups'] as unknown[]) : []) {
    const e = asRecord(g);
    const ids = normalizeGroupIds(e['ids']).filter((id) => !groups.some((x) => x.ids.includes(id)));
    const said = name(e['name']);
    if (ids.length === 0 || said === '') continue;
    const id = normalizeChannelIds([e['id']])[0];
    groups.push({ id: id !== undefined && !groups.some((x) => x.id === id) ? id : randomBytes(12).toString('base64url'), ids, name: said });
  }
  const channels: Record<string, string> = {};
  for (const [id, v] of Object.entries(asRecord(o['channels']))) {
    if (normalizeChannelIds([id]).length === 1 && name(v) !== '') channels[id] = name(v);
  }
  return { choose: bool(o['choose'], false), groups, channels };
}

function wholeNumber(v: unknown): number | null {
  const n = typeof v === 'string' && /^\d{1,15}$/.test(v.trim()) ? Number(v.trim()) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) ? n : null;
}

function normalizeSlideshow(
  input: unknown,
  d: EmbedSettings['slideshow'],
): EmbedSettings['slideshow'] {
  const o = asRecord(input);
  const seconds = wholeNumber(o['seconds']) ?? d.seconds;
  const track = wholeNumber(o['trackId']);
  return {
    enabled: bool(o['enabled'], d.enabled),
    seconds: Math.min(SLIDESHOW_SECONDS.max, Math.max(SLIDESHOW_SECONDS.min, seconds)),
    trackId: track !== null && track > 0 ? track : null,
  };
}

/** A zone this server knows. Kept as it was written: the database knows some names by one spelling only. */
export function isZone(v: unknown): v is string {
  if (typeof v !== 'string' || !/^[A-Za-z][A-Za-z0-9_+/-]{1,63}$/.test(v)) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

export function normalizeEmbedSettings(input: unknown): EmbedSettings {
  const d = DEFAULT_EMBED_SETTINGS;
  const o = asRecord(input);
  const theme = asRecord(o['theme']);
  const filters = asRecord(o['filters']);
  const media = asRecord(o['media']);
  const player = asRecord(o['player']);

  const modeRaw = theme['mode'];
  const mode =
    modeRaw === 'light' || modeRaw === 'dark' || modeRaw === 'auto' ? modeRaw : d.theme.mode;
  const layout = o['layout'] === 'grid' ? 'grid' : 'list';

  return {
    theme: {
      mode,
      colorAccent: color(theme['colorAccent'], d.theme.colorAccent),
      colorBackground: color(theme['colorBackground'], d.theme.colorBackground),
      colorText: color(theme['colorText'], d.theme.colorText),
    },
    layout,
    look: o['look'] === 'conversation' ? 'conversation' : 'rows',
    timeZone: isZone(o['timeZone']) ? o['timeZone'] : d.timeZone,
    portraits: normalizePortraits(o['portraits']),
    seamless: bool(o['seamless'], d.seamless),
    listenAlong: bool(o['listenAlong'], d.listenAlong),
    slideshow: normalizeSlideshow(o['slideshow'], d.slideshow),
    memberPictures: bool(o['memberPictures'], d.memberPictures),
    showReactions: bool(o['showReactions'], d.showReactions),
    groupSize: normalizeGroupSize(o['groupSize']),
    groupIds: normalizeGroupIds(o['groupIds']),
    channelIds: normalizeChannelIds(o['channelIds']),
    sources: normalizeSources(o['sources']),
    filters: {
      byType: bool(filters['byType'], d.filters.byType),
      byTime: bool(filters['byTime'], d.filters.byTime),
      search: bool(filters['search'], d.filters.search),
      byRating: bool(filters['byRating'], d.filters.byRating),
    },
    media: {
      text: bool(media['text'], d.media.text),
      image: bool(media['image'], d.media.image),
      video: bool(media['video'], d.media.video),
      voice: bool(media['voice'], d.media.voice),
      file: bool(media['file'], d.media.file),
      link: bool(media['link'], d.media.link),
    },
    player: { showDownload: bool(player['showDownload'], d.player.showDownload) },
    video: normalizeVideo(o['video'], d.video),
    share: normalizeShare(o['share'], d.share),
    attribution: normalizeAttribution(o['attribution'], d.attribution),
    seo: normalizeSeo(o['seo']),
  };
}

export interface EmbedInstance {
  id: string;
  name: string;
  settings: EmbedSettings;
  createdAt: string;
  updatedAt: string;
  /** The last day somebody opened it (YYYY-MM-DD), or null: not since `visitsSince`. */
  lastVisitedOn: string | null;
  /** The day from which a missing visit means anything. */
  visitsSince: string;
}

/** URL-safe random instance id (not guessable, but NOT a secret — it appears in host pages). */
export function newEmbedId(): string {
  return randomBytes(9).toString('base64url');
}

interface EmbedRow {
  id: string;
  name: string;
  settings: unknown;
  created_at: string;
  updated_at: string;
  last_visited_on: string | null;
  visits_since: string;
}

/** A day is read as text, so that no time zone can move it. */
const COLUMNS =
  "id, name, settings, created_at, updated_at, to_char(last_visited_on, 'YYYY-MM-DD') AS last_visited_on, to_char(visits_since, 'YYYY-MM-DD') AS visits_since";

function toInstance(r: EmbedRow): EmbedInstance {
  return {
    id: r.id,
    name: r.name,
    settings: normalizeEmbedSettings(r.settings),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastVisitedOn: r.last_visited_on,
    visitsSince: r.visits_since,
  };
}

export async function listEmbedInstances(db: Queryable): Promise<EmbedInstance[]> {
  const { rows } = await db.query<EmbedRow>(
    `SELECT ${COLUMNS} FROM embed_instances ORDER BY created_at`,
  );
  return rows.map(toInstance);
}

export async function getEmbedInstance(db: Queryable, id: string): Promise<EmbedInstance | null> {
  const { rows } = await db.query<EmbedRow>(
    `SELECT ${COLUMNS} FROM embed_instances WHERE id = $1`,
    [id],
  );
  return rows[0] ? toInstance(rows[0]) : null;
}

export async function createEmbedInstance(
  db: Queryable,
  name: string,
  settings: EmbedSettings = DEFAULT_EMBED_SETTINGS,
): Promise<EmbedInstance> {
  const id = newEmbedId();
  const { rows } = await db.query<EmbedRow>(
    `INSERT INTO embed_instances (id, name, settings)
     VALUES ($1, $2, $3::jsonb)
     RETURNING ${COLUMNS}`,
    [id, name, JSON.stringify(settings)],
  );
  const row = rows[0];
  if (!row) throw new Error('createEmbedInstance: no row returned');
  return toInstance(row);
}

export async function updateEmbedInstance(
  db: Queryable,
  id: string,
  name: string,
  settings: EmbedSettings,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE embed_instances SET name = $2, settings = $3::jsonb, updated_at = now() WHERE id = $1`,
    [id, name, JSON.stringify(settings)],
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Somebody opened a stream today (CCB-S6-035). One day per stream, for the operator's question
 * "is this one still in use?". Nothing about who, from where, or how often.
 */
export async function noteStreamVisit(db: Queryable, id: string): Promise<void> {
  await db.query(
    `UPDATE embed_instances SET last_visited_on = CURRENT_DATE
      WHERE id = $1 AND last_visited_on IS DISTINCT FROM CURRENT_DATE`,
    [id],
  );
}

export async function deleteEmbedInstance(db: Queryable, id: string): Promise<boolean> {
  const { rowCount } = await db.query('DELETE FROM embed_instances WHERE id = $1', [id]);
  return (rowCount ?? 0) > 0;
}
