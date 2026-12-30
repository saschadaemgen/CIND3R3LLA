/**
 * The full view (CCB-S6-025, D-286): a picture, a song cover or a video of the stream opened
 * by itself over the darkened page.
 *
 * The stream sits in a frame of another origin that is as tall as its content, and the host
 * page loads nothing from here except frames. So the full view is a SECOND SMALL DOCUMENT of
 * this stream, which the host shows in a second, transparent frame that covers the screen.
 * Everything a visitor sees is drawn by that document; the host gives it a stage and
 * geometry. The contract between the three windows is in `docs/wire-format.md`.
 *
 * This file is the server's half: what a token is, what may open, the data of one item, and
 * the view document. The two client scripts are in `full-view-client.ts`.
 *
 * THE RULE THIS FILE HOLDS: the view can reach exactly what the stream can. An item is read
 * through the stream's own scope (`getStreamItem`), its neighbours through the stream's own
 * filters (`listOpenableNear`), and whether a row may open is decided by the SAME function
 * (`openableKind`) for the row's markup and for the view's answer, so the two cannot drift.
 */

import { html, raw, type SafeHtml } from '../html.js';
import { ICON_LINKS } from '../tab-icon.js';
import type { EmbedSettings } from '../../db/embeds.js';
import {
  decodeCursor,
  getPublishedMedia,
  getStreamItem,
  listNewestPictures,
  listOpenableNear,
  type ArchiveType,
  type PublicFilters,
  type PublicItem,
  type Walk,
} from '../../db/public-archive.js';
import type { Queryable } from '../../db/pool.js';
import { FONT_FACE_CSS } from './fonts.js';
import { decorateItems } from './media.js';
import { CHANNEL_LABEL, messageBlocks, shortText } from './message-text.js';
import { sourceUrl } from './sources.js';
import { fmtTime, shareTitle } from './render.js';
import { sharePanel } from './share-panel.js';
import { VIEW_CSS, VIEW_SCRIPT, VIEW_WORDS } from './full-view-client.js';
import { VIEW_TOKEN, openableKind, viewMessageId, viewToken, type ViewKind } from './full-view-kind.js';

export { VIEW_TOKEN, openableKind, viewMessageId, viewToken, type ViewKind } from './full-view-kind.js';

/** One item as the view document shows it. Read from this origin only, never from a message. */
export interface ViewItem {
  item: string;
  /** 'text': a post of words, a slide of the slideshow and nothing that opens by itself. */
  kind: ViewKind | 'text';
  /** What plays or shows. */
  src: string;
  /** The picture shown before a video has a frame of its own. */
  poster: string | null;
  /** Pixels as far as the server knows them; the view corrects them from the file. */
  w: number;
  h: number;
  alt: string;
  /** What the post says, as text and links, and under it what the application appended. */
  say: { t: string; href?: string }[];
  foot: { t: string; href?: string }[][];
  name: string;
  initial: string;
  avatar: string | null;
  bot: boolean;
  /** The word "Channel" on a channel's post, and where its name leads when it leads anywhere. */
  channel: string | null;
  link: string | null;
  /** The group it is from, where the stream says so. */
  group: string | null;
  time: string;
  timeText: string;
  reactions: { r: string; n: number }[];
  /** True ONLY when the public file is the cleaned copy and stripping is switched on. */
  cleaned: boolean;
  format: string;
  download: { href: string; name: string } | null;
  /** The stream's own share panel for this post, as markup, or ''. */
  share: string;
  /** The openable post above it in the stream, and the one below. */
  prev: string | null;
  next: string | null;
  /** A slideshow can start here: it is switched on, this is a picture, and there is another. */
  show: boolean;
}

const FORMATS: Record<string, [label: string, ext: string]> = {
  'image/jpeg': ['JPEG', 'jpg'],
  'image/png': ['PNG', 'png'],
  'image/webp': ['WebP', 'webp'],
  'image/gif': ['GIF', 'gif'],
  'image/avif': ['AVIF', 'avif'],
  'image/tiff': ['TIFF', 'tiff'],
  'video/mp4': ['MP4', 'mp4'],
  'video/webm': ['WebM', 'webm'],
  'video/quicktime': ['MOV', 'mov'],
  'video/ogg': ['OGV', 'ogv'],
  'video/x-matroska': ['MKV', 'mkv'],
};

function initial(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? '?';
}

export interface ViewRequest {
  db: Queryable;
  mediaRoot: string;
  settings: EmbedSettings;
  /** `<origin>/embed/<instance id>`. */
  basePath: string;
  enabledTypes: readonly ArchiveType[];
  /** The stream's filters for this request: the instance's groups and the visitor's own. */
  filters: PublicFilters;
  lang: 'en' | 'de';
  /** "Strip metadata from published media", as it stands now. */
  stripOn: boolean;
  /** What `prev` and `next` walk; a running slideshow asks for its own (CCB-S6-027, S6-030). */
  walk?: Walk;
  /** Asked by the view itself, which may stand on a post of words. */
  words?: boolean;
}

/** What takes part in the slideshow: pictures and animated pictures. A video's own sound
 * would fight the song, and a song's cover is not a picture of the stream. */
export function takesPart(kind: ViewKind | 'text' | null): boolean {
  return kind === 'picture' || kind === 'animated';
}

/** A post that is only words: a slide of the slideshow. Her small print alone is none. */
function isWords(it: PublicItem): boolean {
  return (
    it.type === 'text' && !it.hasMedia && !it.song && !it.video && shortText(messageBlocks(it), 1).say.length > 0
  );
}

async function neighbour(
  req: ViewRequest,
  anchor: PublicItem,
  dir: 'older' | 'newer',
  walk: Walk = 'openable',
): Promise<string | null> {
  const from = decodeCursor(anchor.cursor);
  if (!from) return null;
  // Its place in either order: a list by rating goes on from its rating (CCB-S6-031).
  from.rating = anchor.rating;
  const near = await listOpenableNear(
    req.db,
    req.enabledTypes,
    req.filters,
    from,
    dir,
    walk === 'openable' ? 4 : 8,
    walk,
  );
  if (near.length === 0) return null;
  // Decorated in their own order; `decorateItems` may drop one whose file never came.
  const decorated = await decorateItems(req.db, req.mediaRoot, [...near], req.settings, false, {
    lang: req.lang,
    stripOn: req.stripOn,
  });
  for (const candidate of near) {
    if (!decorated.includes(candidate)) continue;
    const kind = openableKind(candidate);
    if (walk === 'openable' ? kind : takesPart(kind) || (walk === 'words' && isWords(candidate))) {
      return viewToken(candidate.id);
    }
  }
  return null;
}

/**
 * Where the stream's own "Slideshow" button begins: its newest picture, or null while fewer
 * than two can take part or the instance has the slideshow switched off.
 */
export async function buildShowStart(req: ViewRequest): Promise<string | null> {
  if (!req.settings.slideshow.enabled) return null;
  const newest = await listNewestPictures(req.db, req.enabledTypes, req.filters, 8);
  if (newest.length < 2) return null;
  const kept = await decorateItems(req.db, req.mediaRoot, [...newest], req.settings, false, {
    lang: req.lang,
    stripOn: req.stripOn,
  });
  const part = newest.filter((it) => kept.includes(it) && takesPart(openableKind(it)));
  return part.length > 1 && part[0] ? viewToken(part[0].id) : null;
}

/**
 * The data of one item, or null. Null is the 404: an unknown token, a post that is not
 * public, a post of another group on a limited instance, a kind this instance does not show,
 * or a post that carries nothing the full view opens.
 */
export async function buildViewItem(req: ViewRequest, token: string): Promise<ViewItem | null> {
  if (!VIEW_TOKEN.test(token)) return null;
  const id = viewMessageId(token);
  if (id === null) return null;
  const s = req.settings;
  const it = await getStreamItem(req.db, req.enabledTypes, s, id);
  if (!it) return null;
  const kept = await decorateItems(req.db, req.mediaRoot, [it], s, s.seamless, { lang: req.lang, stripOn: req.stripOn });
  if (!kept.includes(it)) return null;
  const kind = openableKind(it) ?? (req.words === true && s.slideshow.enabled && isWords(it) ? 'text' : null);
  if (!kind) return null;

  const mediaUrl = `${req.basePath}/media/${String(it.id)}`;
  // The file the public route would serve. A picture or a video with none is not openable.
  const media = kind === 'cover' || kind === 'text' ? null : await getPublishedMedia(req.db, it.id, s);
  if (kind !== 'cover' && kind !== 'text' && !media) return null;

  const by = it.song?.artist ? ` by ${it.song.artist}` : '';
  const mode = it.animation?.mode;
  const size = it.mediaSize ?? (it.frame ? { width: it.frame.width, height: it.frame.height } : null);
  const format = kind === 'cover' || kind === 'text' ? null : FORMATS[it.mediaMime ?? ''];
  const words = it.song
    ? { say: [{ t: `${it.song.title}${by}` }], foot: [] }
    : // A slide of words shows up to sixty of them.
      shortText(messageBlocks(it), kind === 'text' ? 1200 : 400);
  const walk: Walk = s.slideshow.enabled ? (req.walk ?? 'openable') : 'openable';
  const walking = walk !== 'openable';
  const [prev, next] = await Promise.all([
    neighbour(req, it, 'newer', walk),
    neighbour(req, it, 'older', walk),
  ]);
  const show =
    s.slideshow.enabled &&
    (kind === 'text' || takesPart(kind)) &&
    (walking
      ? (prev ?? next) !== null
      : (await neighbour(req, it, 'older', 'pictures')) !== null ||
        (await neighbour(req, it, 'newer', 'pictures')) !== null);

  return {
    item: token,
    kind,
    src:
      kind === 'text'
        ? ''
        : kind === 'cover'
        ? `${mediaUrl}?part=cover`
        : mode === 'video'
          ? `${mediaUrl}?part=video`
          : mode === 'too-large'
            ? `${mediaUrl}?part=still`
            : mediaUrl,
    poster:
      mode === 'video'
        ? `${mediaUrl}?part=still`
        : kind === 'video' && it.frame?.preview
          ? `${mediaUrl}?part=preview`
          : null,
    w: size?.width ?? (kind === 'video' ? 1600 : 1200),
    h: size?.height ?? (kind === 'video' ? 900 : kind === 'cover' ? 1200 : 900),
    alt:
      kind === 'text'
        ? `Words from ${it.senderDisplayName}`
        : kind === 'cover'
        ? `Cover of ${it.song?.title ?? ''}${by}`
        : `${kind === 'video' ? 'Video' : 'Image'} from ${it.senderDisplayName}`,
    ...words,
    name: it.senderDisplayName,
    initial: initial(it.senderDisplayName),
    avatar: it.isBot
      ? `${req.basePath}/avatar`
      : it.picture
        ? `${req.basePath}/picture/${it.picture}`
        : it.look?.picture && it.channel
          ? sourceUrl(req.basePath, it.channel.publicId)
          : null,
    bot: it.isBot,
    channel: it.channelPost ? CHANNEL_LABEL[req.lang] : null,
    link: it.look?.link ?? null,
    group: it.fromGroup ?? null,
    time: it.sentAt,
    timeText: fmtTime(it.sentAt),
    reactions: it.reactions.map((r) => ({ r: r.reaction === '❤' ? '❤\uFE0F' : r.reaction, n: r.total })),
    // TRUE OR ABSENT. A cover is the operator's own file and is never labelled; a picture or a
    // video is labelled only while what the route serves is the cleaned copy (videos since
    // D-288) AND the operator has stripping switched on.
    cleaned: req.stripOn && media !== null && kind !== 'cover',
    format: format?.[0] ?? '',
    download:
      s.player.showDownload && kind !== 'cover' && kind !== 'text'
        ? {
            href: mediaUrl,
            name: `cinderella-${it.type}-${String(it.id)}.${format?.[1] ?? 'bin'}`,
          }
        : null,
    share: s.share.enabled
      ? sharePanel(
          `${req.basePath}/m/${String(it.id)}`,
          shareTitle(it),
          { ...s.share, alwaysVisible: false },
          req.lang,
        ).action.toString()
      : '',
    prev,
    next,
    show,
  };
}

/** JSON inside a script element: no `<` can end the element or open a comment. */
function inert(value: unknown): SafeHtml {
  return raw(JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ''));
}

export interface ViewPage {
  nonce: string;
  basePath: string;
  theme: EmbedSettings['theme'];
  lang: 'en' | 'de';
  /** The item to open by itself (`&item=`), already read; null for the waiting view. */
  direct: ViewItem | null;
  /** The slideshow's settings, and whether it has a song that may be played right now. */
  slideshow: { seconds: number; song: boolean };
}

/**
 * The view document. Empty it is TRANSPARENT and waits for its host; with an item it opens
 * that item by itself.
 *
 * It declares `light dark` and nothing narrower: a frame is given an opaque canvas when its
 * document's colour scheme differs from the embedding element's, and a document that accepts
 * both takes the embedder's. It paints every colour it shows itself.
 */
export function renderViewPage(page: ViewPage): string {
  const words = VIEW_WORDS[page.lang];
  const cfg = { base: page.basePath, lang: page.lang, words, direct: page.direct, show: page.slideshow };
  return html`<!doctype html>
    <html lang="${page.lang}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="robots" content="noindex, nofollow" />
        <meta name="color-scheme" content="light dark" />
        <title>${words.title}</title>
        ${raw(ICON_LINKS)}
        <style nonce="${page.nonce}">
          ${raw(FONT_FACE_CSS)}
          ${raw(`:root{--bg:${page.theme.colorBackground};--fg:${page.theme.colorText};--accent:${page.theme.colorAccent}}`)}
          ${raw(VIEW_CSS)}
        </style>
      </head>
      <body>
        ${raw(VIEW_MARKUP(words))}
        <script type="application/json" id="lb-cfg" nonce="${page.nonce}">
          ${inert(cfg)}
        </script>
        <script nonce="${page.nonce}">
          ${raw(VIEW_SCRIPT)};
        </script>
      </body>
    </html>`.toString();
}

const ICONS = {
  full: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  share:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5"/></svg>',
  download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  go: '<svg class="i-go" viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M8 5l11 7-11 7z"/></svg>',
  stop: '<svg class="i-stop" viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M7 7h10v10H7z"/></svg>',
  texts: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h9"/></svg>',
  hold: '<svg class="i-hold" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6v12M15 6v12"/></svg><svg class="i-go" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>',
  speaker: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3l5-4v13l-5-4H4z"/><path class="w1" d="M15.5 9.5a3.5 3.5 0 0 1 0 5"/><path class="w2" d="M18 7a7 7 0 0 1 0 10"/><path class="x" d="M16 9.5l5 5M21 9.5l-5 5"/></svg>',
  play: '<svg class="i-play" viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M8 5l11 7-11 7z"/></svg><svg class="i-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>',
  sound:
    '<svg class="i-on" viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg><svg class="i-off" viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9.5l5 5M22 9.5l-5 5"/></svg>',
} as const;

/** The view's fixed parts. Everything about an item is filled in by the script, as text. */
function VIEW_MARKUP(w: (typeof VIEW_WORDS)[keyof typeof VIEW_WORDS]): string {
  return `<div class="lb" id="lb" role="dialog" aria-modal="true" aria-label="${w.title}" tabindex="-1" hidden>
<div class="lb-dim" id="lbDim"></div>
<canvas class="lb-light" id="lbLight" aria-hidden="true"></canvas>
<div class="lb-aura" id="lbAura" aria-hidden="true"><canvas width="40" height="40"></canvas></div>
<div class="lb-aura lb-flare" id="lbFlare" aria-hidden="true"><canvas width="40" height="40"></canvas></div>
<figure class="lb-frame" id="lbFrame">
<div class="lb-tilt" id="lbTilt">
<div class="lb-shade" id="lbShade" aria-hidden="true"></div>
<div class="lb-slide" id="lbSlide">
<div class="lb-media" id="lbMedia"></div>
<div class="lb-glare" id="lbGlare" aria-hidden="true"><i></i></div>
<div class="lb-shine" id="lbShine" aria-hidden="true"></div>
<div class="lb-edge" id="lbEdge" aria-hidden="true"><i></i></div>
<div class="lb-ui" id="lbUi">
<div class="lb-top"><span class="lb-tools">
<button class="lb-btn" type="button" id="lbShow" aria-label="${w.showStart}" title="${w.showStart}" hidden>${ICONS.go}${ICONS.stop}<span id="lbShowWord">${w.show}</span></button>
<button class="lb-btn" type="button" id="lbTexts" aria-label="${w.texts}" title="${w.textsOn}" aria-pressed="true" hidden>${ICONS.texts}</button>
<button class="lb-btn" type="button" id="lbFull" aria-label="${w.full}" title="${w.full}" aria-pressed="false" hidden>${ICONS.full}</button>
<button class="lb-btn" type="button" id="lbShare" aria-label="${w.share}" title="${w.share}" aria-expanded="false" hidden>${ICONS.share}</button>
<a class="lb-btn" id="lbDown" aria-label="${w.download}" title="${w.download}" hidden>${ICONS.download}</a>
<button class="lb-btn" type="button" id="lbClose" aria-label="${w.close}" title="${w.close}">${ICONS.close}</button>
</span></div>
<button class="lb-btn lb-nav lb-prev" type="button" id="lbPrev" aria-label="${w.prev}" title="${w.prev}" hidden>${ICONS.prev}</button>
<button class="lb-btn lb-nav lb-next" type="button" id="lbNext" aria-label="${w.next}" title="${w.next}" hidden>${ICONS.next}</button>
<div class="lb-dock" id="lbDock">
<div class="lb-video">
<button class="lb-btn lb-play" type="button" id="lbPlay" aria-label="${w.play}">${ICONS.play}</button>
<div class="lb-bar" id="lbBar" role="slider" aria-label="${w.position}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0"><i><b id="lbFill"></b></i></div>
<span class="lb-clock" id="lbClock">0:00 / 0:00</span>
<button class="lb-btn lb-sound" type="button" id="lbSound" aria-label="${w.sound}" aria-pressed="false">${ICONS.sound}</button>
</div>
<p class="lb-text" id="lbText"></p>
<div class="lb-foot" id="lbFoot" hidden></div>
<div class="lb-row"><div class="lb-author" id="lbAuthor"></div><div class="lb-chips" id="lbChips"></div></div>
</div>
</div>
</div>
<div class="cap" id="lbCap" aria-hidden="true"></div>
<div class="lb-under" id="lbUnder"></div>
</div>
</figure>
<canvas class="lb-blur" id="lbBlur" aria-hidden="true"></canvas>
<div class="sb off" id="lbBarShow" role="group" aria-label="${w.instrument}" aria-hidden="true">
<button class="sb-btn" type="button" id="lbHold" aria-label="${w.pause}" title="${w.pause}">${ICONS.hold}</button>
<div class="sb-str"><canvas id="lbStr" role="slider" tabindex="0" aria-label="${w.volume}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="60"></canvas><span class="sb-num" id="lbNum" aria-hidden="true">60</span></div>
<button class="sb-btn" type="button" id="lbSpk" aria-label="${w.sound}" aria-pressed="false">${ICONS.speaker}</button>
</div>
<div class="lb-pop" id="lbPop" hidden></div>
<div class="lb-read" id="lbRead" hidden></div>
</div>`;
}
