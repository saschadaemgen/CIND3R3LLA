/**
 * Public archive front — the `/embed/<id>` routes + SEO artifacts (CCB-S2-003/004).
 *
 * PUBLIC, no auth (registered outside the admin auth guard; see server.ts). Routes:
 *   GET /embed/:id                 — SSR HTML page of published content.
 *   GET /embed/:id/media/:msgId    — a single published item's media file.
 *   GET /embed/:id/sitemap.xml     — per-instance sitemap (published URLs).
 *   GET /embed/:id/feed.xml        — RSS feed (published items).
 *   GET /embed/:id/og.png          — auto social-preview image (from the title).
 *   GET /robots.txt                — allow the front, disallow admin, ref sitemap.
 *   GET /sitemap.xml               — sitemap index over all instances.
 *
 * CONSENT INVARIANT (D-016): every route reads only through `published_messages`.
 * No sitemap, feed, structured-data, or preview ever references unpublished content.
 * These responses carry their OWN headers (embeddable, indexable, no-store) — the
 * admin strict headers are skipped for the public front in the server onSend hook.
 */

import { filterKinds } from './filters.js';
import { publicFileName } from './file-name.js';
import { resolveAssetPath } from '../../media/assets.js';
import { groupSize, shownSize, type ShownSize } from '../../capture/group-size.js';
import { buildShowStart, buildViewItem, renderViewPage, VIEW_TOKEN } from './full-view.js';
import { getMemberPicture } from '../../db/member-pictures.js';
import { open, readFile, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { drawOwnSvg, openPicture } from '../../media/picture.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { songLevels } from '../../plugins/music/levels.js';
import { getPlayableTrack, getTrack } from '../../plugins/music/store.js';
import type { Track } from '../../plugins/music/store.js';
import { DEFAULT_EMBED_SETTINGS, getEmbedInstance, listEmbedInstances, noteStreamVisit, type EmbedSettings } from '../../db/embeds.js';
import { listTalkByCursor, listTalkPage, talkHash, talkState, upOf, type TalkPage } from '../../db/conversations.js';
import { bestOfDays, dayIn, herNewest, postsPerDay, stillThere } from '../../db/stream-days.js';
import { VIDEO_FRAME_ORIGIN } from '../../media/video.js';
import { ensureDerivative } from '../../media/pipeline.js';
import { recordMediaFailure } from '../../media/failures.js';
import { mediaPlaintextSize, readMediaFile, readMediaRange } from '../../media/at-rest.js';
import { log } from '../../log.js';
import {
  ARCHIVE_TYPES,
  decodeCursor,
  getPublishedItem,
  getPublishedItemsById,
  getPublishedMedia,
  isPublished,
  latestPublishedImageId,
  listPublishedChannels,
  listPublishedIds,
  listPublishedItemRefs,
  countPublished,
  listPublishedItems,
  listPublishedItemsByCursor,
  listPublishedSpanState,
  listRatedState,
  markersOf,
  publishedLastmod,
  selectionFilters,
  streamHash as hashOfItems,
  type PublicItem,
  type StreamSelection,
  type ArchiveType,
  type CursorDir,
  type RatedPeriod,
  type PublicFilters,
} from '../../db/public-archive.js';
import {
  createReport,
  reporterHash,
  reporterSourceToken,
  REPORT_REASONS,
  type ReportReason,
} from '../../db/reports.js';
import { placeHold, sourceIsSuppressed } from '../../db/holds.js';
import { enqueueHoldExpiry } from '../../queue/index.js';
import { status } from '../status.js';
import {
  renderCards,
  renderChannelBlockPage,
  renderEmbedPage,
  renderItemPage,
  type CardOpts,
  type PresentationConfig,
  type RenderContext,
} from './render.js';
import { GlobalRateLimiter } from '../auth.js';
import { decorateItems, publishedPreview } from './media.js';
import { gifVideoPath, hasGifVideo } from '../../media/gif-video.js';
import { SILENCE_WAV } from './player.js';
import { loadFont } from './fonts.js';
import { cut } from './cut.js';
import { chosenSources, offeredSources, pictureOfSource } from './sources.js';
import {
  TEASER_SIZE,
  renderSeamlessCards,
  renderSeamlessPage,
  type SeamlessView,
} from './seamless.js';
import { nightTemplates, renderTalkCards, renderTalkPage, speaks, TALK_TEASER_SIZE, type BubbleOpts } from './talk.js';
import {
  buildFeedXml,
  buildOgSvg,
  buildRobotsTxt,
  buildSitemapIndexXml,
  buildSitemapXml,
  itemSeoHead,
  resolveSeoHead,
  type SeoContext,
} from './seo.js';
import type { ViewContext } from '../server.js';

const PAGE_SIZE = 30;
const FEED_SIZE = 40;
/** Cap on per-item permalink entries in a sitemap (CCB-S3-025) — bounds the file. */
const SITEMAP_ITEM_CAP = 5000;
const MAX_PAGE = 1_000_000;
const MAX_Q = 200;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Per-IP ceiling for the live-update poll endpoints (CCB-S2-006). A normal viewer
 * polls state every ~18s (~3/min) and fetches a fragment only on a real change, so
 * this leaves generous headroom for shared NATs while capping a script that hammers
 * the endpoints. These routes are otherwise exempt from the admin rate limit.
 */
const POLL_RATE_PER_MIN = 120;
/** Cursor page size for infinite scroll (CCB-S2-007) — 30–50 band; server-fixed so
 * a client can never request a huge chunk. Distinct from the SSR `PAGE_SIZE` (30);
 * the cursor is an exact row boundary, so mixing sizes never dupes/skips. */
const CURSOR_PAGE_SIZE = 40;
/** The seamless view's chunk (CCB-S6-007): putting 40 cards in at once cost a slow phone a
 * visible hitch, and it loads by itself anyway. */
const SEAMLESS_PAGE_SIZE = 16;
/** DOM windowing cap the client enforces + the span-state LIMIT ceiling. */
const WINDOW_CAP = 200;
/** `/state` span LIMIT — WINDOW_CAP plus margin. The client always sends `top`, so
 * the span is bounded to the loaded band (≤ WINDOW_CAP) and this never truncates. */
const SPAN_CAP = WINDOW_CAP + 50;
/** The same where posts are named and conversations stay whole, which can hold a few more. */
const TALK_IDS = WINDOW_CAP * 2;
/** Per-IP ceiling for the cursor `/page` endpoint. Its OWN bucket (not the poll's),
 * so a scroll burst can't 429 the consent-critical `/state` poll. */
const PAGE_RATE_PER_MIN = 240;
/** Per-IP ceiling for the public report endpoint (CCB-S2-009) — far stricter than the
 * poll, since a report is a rare deliberate action and the surface is abuse-prone. */
const REPORT_RATE_PER_MIN = 10;
/** As many posts as one report may name: the pictures of one fan. */
const REPORT_POSTS = 12;
/** As many posts as a live check may ask about beside its list. */
const ALSO_CAP = 120;

/** True for any path the public front owns (skip admin headers/auth/IP/rate-limit). */
export function isPublicFront(path: string): boolean {
  return (
    path === '/embed' ||
    path.startsWith('/embed/') ||
    path === '/robots.txt' ||
    path === '/sitemap.xml'
  );
}

function validDate(v: string): boolean {
  if (!DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

interface EmbedQuery {
  type?: string;
  since?: string;
  until?: string;
  q?: string;
  /**
   * Channel public ids (CCB-S5-043). Repeatable, so Fastify hands over a string for one and
   * an array for several; `resolveView` normalises both and validates every element.
   */
  c?: string | string[];
  /** The groups and channels a visitor chose (CCB-S6-043), by the ids of their tags. Repeatable. */
  src?: string | string[];
  page?: string;
  /** Cursor pagination (CCB-S2-007). */
  cursor?: string;
  /** `/state` upper-bound cursor (topmost loaded card). */
  top?: string;
  /** `/page` direction: 'older' (default) or 'newer'. */
  dir?: string;
  /** The seamless look's two forms, 'frame' or 'teaser' (CCB-S6-004), or 'lightbox': the
   * full view's own document (CCB-S6-025). */
  view?: string;
  /** From the view itself: what the item's neighbours are. '1' the pictures of a running
   * slideshow, '2' those and the posts of words, '0' what opens by hand (CCB-S6-027, S6-030). */
  show?: string;
  /** With `view=lightbox`: the item the view opens by itself. */
  item?: string;
  /** 'new': the conversation look, before the stream itself has it (CCB-S6-048). */
  look?: string;
  /** '1': the website left room beside the frame, so that what glows is not cut off. In the
   * window of a home page the frame leaves the margin itself (CCB-S6-055). */
  room?: string;
  /** '1' with `view=frame`: the page's own heading stands beside the bars (CCB-S6-055). */
  head?: string;
  /** '1': the page around the frame shows its own sky, so the stream draws no background (S6-053). */
  sky?: string;
  /** `/state`: posts the page shows a second time, by id (CCB-S6-048). */
  also?: string;
  /** 'top-today', 'top-week' or 'top-all': best rated first, over that period (CCB-S6-031). */
  sort?: string;
  /** `/state` of such a list: the posts the page holds, in the order it shows them. */
  ids?: string;
  /** With `ids`: '1' while the page has not loaded to the end. */
  more?: string;
  /** Set to '1' after a report is filed (renders the confirmation banner). */
  reported?: string;
}

/**
 * The embed page headers: embeddable anywhere, indexable, consent-fresh. The only script that
 * runs is the page's own, by its nonce: these pages share their origin with the Admin Panel, so
 * no setting may add another (CCB-S6-040).
 */
function applyEmbedHeaders(
  reply: FastifyReply,
  nonce: string,
  playsVideos = false,
  ownFonts = false,
  ownFrames = true,
): void {
  // frame-src names the nocookie player origin and nothing else (CCB-S3-014 §4), on a page that
  // contains a video card, and on a STREAM page whenever its instance embeds videos (CCB-S6-029):
  // that page loads more posts by itself, and a card that arrived later was drawn, pressed and
  // then refused by the policy of the first response. This is the second line. The first is
  // that nothing of the provider's is requested before the press. No script-src or img-src
  // widening: the player brings its own context in an iframe, and thumbnails are
  // served from 'self'. Absent this line, `default-src 'none'` blocks all frames.
  // 'self' is the full view (CCB-S6-025): where no host answers, a stream page shows its own
  // view document in a frame of its own. The view document itself frames nothing.
  const frameSrc = !ownFrames
    ? "frame-src 'none'"
    : playsVideos
      ? `frame-src 'self' ${VIDEO_FRAME_ORIGIN}`
      : "frame-src 'self'";
  // 'self' is required for the live-update client's same-origin poll (CCB-S2-006):
  // fetch() to /embed/:id/state and /fragment.
  reply.header(
    'content-security-policy',
    [
      "default-src 'none'",
      "img-src 'self'",
      // Inline <video>/<audio> playback (CCB-S2-008) — own consent-gated media only.
      "media-src 'self'",
      // The seamless look's two typefaces, from this origin only (CCB-S6-006).
      ...(ownFonts ? ["font-src 'self'"] : []),
      frameSrc,
      `style-src 'nonce-${nonce}'`,
      `script-src 'nonce-${nonce}'`,
      'frame-ancestors *',
      "base-uri 'none'",
      "form-action 'self'",
      "connect-src 'self'",
    ].join('; '),
  );
  reply.header('x-content-type-options', 'nosniff');
  reply.header('referrer-policy', 'no-referrer');
  reply.header('cache-control', 'no-store');
}

export function registerPublicEmbed(app: FastifyInstance, ctx: ViewContext): void {
  const origin = ctx.adminCfg.publicOrigin.replace(/\/+$/, '');

  // Per-IP limiters for the visitor-driven public endpoints. The `/state` poll and
  // the `/page` cursor endpoint get SEPARATE buckets (CCB-S2-007) so a scroll burst
  // on `/page` can never 429 the consent-critical `/state` poll. Both are otherwise
  // exempt from the admin rate limit.
  const pollLimiter = new GlobalRateLimiter(() => POLL_RATE_PER_MIN);
  const pageLimiter = new GlobalRateLimiter(() => PAGE_RATE_PER_MIN);
  const reportLimiter = new GlobalRateLimiter(() => REPORT_RATE_PER_MIN);
  let sincePrune = 0;
  const limited = (reply: FastifyReply, ip: string, limiter: GlobalRateLimiter): boolean => {
    if (++sincePrune >= 200) {
      sincePrune = 0;
      pollLimiter.prune();
      pageLimiter.prune();
      reportLimiter.prune();
    }
    if (limiter.allow(ip)) return true;
    reply.code(429).header('cache-control', 'no-store').header('retry-after', '30');
    return false;
  };
  const pollAllowed = (reply: FastifyReply, ip: string): boolean => limited(reply, ip, pollLimiter);
  const pageAllowed = (reply: FastifyReply, ip: string): boolean => limited(reply, ip, pageLimiter);
  const reportAllowed = (reply: FastifyReply, ip: string): boolean =>
    limited(reply, ip, reportLimiter);

  // --- When a stream was last opened, by day (CCB-S6-035) ---
  //
  // Asked of the database once a day for each stream, never per visit. A program that names
  // itself as one is not somebody visiting: a search engine calls on a stream nobody uses.
  const visited = new Map<string, string>();
  const noteVisit = (id: string, agent: string | undefined): void => {
    if (/bot\b|crawl|spider|slurp|preview|monitor|curl|wget/i.test(agent ?? '')) return;
    const day = new Date().toISOString().slice(0, 10);
    if (visited.get(id) === day) return;
    visited.set(id, day);
    noteStreamVisit(ctx.db, id).catch((err: unknown) => {
      visited.delete(id);
      log.warn(`Stream ${id}: the day of its last visit could not be written: ${String(err)}`);
    });
  };

  // --- The SSR page ---
  app.get<{ Params: { id: string }; Querystring: EmbedQuery }>('/embed/:id', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance) return reply.code(404).type('text/plain').send('Not found');

    noteVisit(instance.id, req.headers['user-agent']);
    const s = instance.settings;
    const basePath = `${origin}/embed/${instance.id}`;
    // The full view's own document (CCB-S6-025). Not a stream page: it lists nothing.
    if (req.query.view === 'lightbox') return await sendViewDocument(req, reply, s, basePath);
    // Seamless only where the setting is on AND the page is framed or asks for it: the
    // instance's own address opened directly stays a complete page (CCB-S6-004).
    const view = seamlessView(s, req.query, req.headers['sec-fetch-dest']);
    if (talks(s, req.query)) return await sendTalkPage(req, reply, instance, view, basePath);
    const resolved = resolveView(s, req.query);
    const enabledTypes = resolved.enabledTypes;
    // The teaser is the newest five and nothing else: a visitor's filters do not apply.
    const filters: PublicFilters =
      view === 'teaser'
        ? {
            page: 1,
            pageSize: TEASER_SIZE,
            ...selectionFilters(s),
          }
        : resolved.filters;
    const page = filters.page;

    const { items, total } = await listPublishedItems(ctx.db, enabledTypes, filters);
    await decorateItems(ctx.db, ctx.cfg.mediaRoot, items, s, view !== null, {
      lang: (req.query as { lang?: string }).lang,
      stripOn: ctx.archive.get().stripMediaMetadata,
    });
    const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
    // Initial version hash so the live-update client's first poll is a no-op unless
    // the set genuinely changed since render (CCB-S2-006). Same value the state
    // endpoint returns; a cheap ids+hash query, not a re-render.
    const { hash: streamHash } = await listPublishedIds(ctx.db, enabledTypes, filters);
    const ogImageId = await latestPublishedImageId(ctx.db, enabledTypes, s);
    const sources = view === 'teaser' ? [] : await offeredSources(ctx.db, s, enabledTypes);

    const seoCtx: SeoContext = {
      instance,
      seo: s.seo,
      filters,
      items,
      total,
      origin,
      basePath,
      canonicalUrl: `${basePath}${canonicalQuery(filters)}`,
      ogImageId,
      page,
      pageCount,
    };
    const seo = resolveSeoHead(seoCtx);

    const presentation: PresentationConfig = {
      template: 'default',
      theme: s.theme,
      layout: s.layout,
    };
    const nonce = randomBytes(16).toString('base64');
    const videoOpts = {
      embed: s.video.embed,
      providers: s.video.providers,
      showNotice: s.video.showNotice,
    };
    // This page grows, so it is asked what the instance may show and not what is here now.
    const playsVideos = videoOpts.embed && videoOpts.providers.includes('youtube') && s.media.link;

    const renderCtx: RenderContext = {
      presentation,
      enabledFilters: s.filters,
      filters,
      items,
      total,
      page,
      pageCount,
      basePath,
      origin,
      seo,
      nonce,
      showDownload: s.player.showDownload,
      video: videoOpts,
      share: s.share,
      attribution: s.attribution,
      streamHash,
      nextCursor: items.length > 0 ? (items[items.length - 1]?.cursor ?? '') : '',
      hasMore: (page - 1) * PAGE_SIZE + items.length < total,
      windowCap: WINDOW_CAP,
      cursorPageSize: CURSOR_PAGE_SIZE,
      reported: req.query.reported === '1',
      sources,
      scope: 'stream',
      lang: (req.query as { lang?: string }).lang === 'de' ? 'de' : 'en',
      kinds: filterKinds(s.media),
      sort: sortOffered(s),
      ...(s.groupSize.show && view !== 'teaser' ? { size: await sizeNow(s) } : {}),
      listenAlong: s.listenAlong && view !== 'teaser',
      ...(s.slideshow.enabled && view !== 'teaser'
        ? { slideshow: (await buildShowStart(viewRequest(s, basePath, req.query))) !== null }
        : {}),
    };

    applyEmbedHeaders(reply, nonce, playsVideos, view !== null);
    reply.type('text/html; charset=utf-8');
    if (s.seamless) reply.header('vary', 'sec-fetch-dest');
    return view ? renderSeamlessPage(renderCtx, view) : renderEmbedPage(renderCtx);
  });

  // --- The standalone channel block (CCB-S5-043, D-215) ---
  //
  // Announcements and nothing else, embeddable without the stream: one channel, several, or
  // all, chosen with repeated `?c=<public id>`. A customer who wants his announcements on a
  // website buys this and carries none of the consent machinery he does not need.
  //
  // It reads the SAME records through the SAME view as the stream. What differs is the
  // scope (`'channels'`) and therefore what a visitor is shown and what he is promised: no
  // member's message can reach this page, because a row with no channel origin cannot
  // satisfy the scope, and migration 062 refuses a channel origin on anything but one of
  // her bridge rows.
  app.get<{ Params: { id: string }; Querystring: EmbedQuery }>(
    '/embed/:id/channels',
    async (req, reply) => {
      const instance = await getEmbedInstance(ctx.db, req.params.id);
      if (!instance) return reply.code(404).type('text/plain').send('Not found');

      noteVisit(instance.id, req.headers['user-agent']);
      const s = instance.settings;
      const basePath = `${origin}/embed/${instance.id}/channels`;
      // Announcements carry no reactions of their own page, so this block is never sorted.
      const { enabledTypes, filters } = resolveView(s, { ...req.query, sort: '' });
      const page = filters.page;

      const { items, total } = await listPublishedItems(ctx.db, enabledTypes, filters, 'channels');
      await decorateItems(ctx.db, ctx.cfg.mediaRoot, items, s, false, {
      stripOn: ctx.archive.get().stripMediaMetadata,
    });
      const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
      const channels = await listPublishedChannels(ctx.db, enabledTypes, 'channels', s);

      const seo = resolveSeoHead({
        instance,
        seo: s.seo,
        filters,
        items,
        total,
        origin,
        basePath,
        itemBase: `${origin}/embed/${instance.id}`,
        canonicalUrl: `${basePath}${canonicalQuery(filters)}`,
        // No OG image: the stream's preview is the newest published IMAGE anywhere in the
        // archive, which on this page would advertise a member's photograph on a block that
        // deliberately contains no member content. The instance's own configured image (or
        // the auto one drawn from the title) still applies.
        ogImageId: null,
        page,
        pageCount,
        section: 'Announcements',
      });

      const nonce = randomBytes(16).toString('base64');
      const videoOpts = {
        embed: s.video.embed,
        providers: s.video.providers,
        showNotice: s.video.showNotice,
      };
      const hasVideoCard =
        videoOpts.embed &&
        items.some(
          (it) => it.video && it.type === 'link' && videoOpts.providers.includes(it.video.provider),
        );

      const renderCtx: RenderContext = {
        presentation: { template: 'default', theme: s.theme, layout: s.layout },
        enabledFilters: s.filters,
        filters,
        items,
        total,
        page,
        pageCount,
        basePath,
        itemBase: `${origin}/embed/${instance.id}`,
        origin,
        // The feed is the stream's, so this page names none.
        seo: { ...seo, feedUrl: '' },
        nonce,
        showDownload: s.player.showDownload,
        video: videoOpts,
        share: s.share,
        attribution: s.attribution,
        // No live reconcile on this surface, so no cursor seed and no stream hash: the
        // renderer emits neither `#stream-list` nor the client, and shipping the attributes
        // without the script that reads them would be dead markup pretending to be a feature.
        nextCursor: '',
        hasMore: false,
        windowCap: WINDOW_CAP,
        cursorPageSize: CURSOR_PAGE_SIZE,
        channels,
        scope: 'channels',
      };

      applyEmbedHeaders(reply, nonce, hasVideoCard);
      reply.type('text/html; charset=utf-8');
      return renderChannelBlockPage(renderCtx);
    },
  );

  // --- Item permalink page (CCB-S3-025): a stable, crawlable, canonical URL per item ---
  // One published message on its own page, so a shared link resolves cleanly and gets
  // its own OG/canonical. Consent-gated through getPublishedItem: an unpublished /
  // recalled / deleted / no-consent / unknown id 404s exactly like the media route,
  // and this instance's media-type visibility is honoured too.
  /**
   * ONE card's markup, for a card the client already holds whose content changed
   * (CCB-S5-051 stage 4, D-237).
   *
   * The reported case: the operator posts an image, the file uploads AFTER the message row
   * exists, and the card renders with no picture. The live poll then notices nothing,
   * because it could only ever say "this id is gone" or "there is something newer", and the
   * id was neither.
   *
   * Consent-gated exactly like the permalink beside it: `getPublishedItem` reads through
   * `published_messages`, so an unpublished, recalled, deleted or unknown id is a 404 with
   * no existence oracle. A member who revoked between render and poll therefore gets their
   * card removed by the id pass rather than refreshed by this one.
   *
   * Deliberately NOT a band re-fetch. Re-fetching the loaded span to repair one picture
   * would re-render every card the visitor is reading, and the whole point of the live
   * update is that it does not do that.
   */
  app.get<{ Params: { id: string; msgId: string } }>('/embed/:id/card/:msgId', async (req, reply) => {
    if (!pageAllowed(reply, req.ip)) return { error: 'rate_limited' };
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance) return reply.code(404).type('application/json').send({ error: 'not_found' });

    const messageId = Number(req.params.msgId);
    const item = Number.isSafeInteger(messageId)
      ? await getPublishedItem(ctx.db, messageId, instance.settings)
      : null;
    if (!item) return reply.code(404).type('application/json').send({ error: 'not_found' });

    const { enabledTypes } = resolveView(instance.settings, req.query as EmbedQuery);
    // A type the operator switched off must not come back through this door.
    if (!enabledTypes.includes(item.type)) {
      return reply.code(404).type('application/json').send({ error: 'not_found' });
    }

    const cardOpts: CardOpts = {
      showDownload: instance.settings.player.showDownload,
      video: {
        embed: instance.settings.video.embed,
        providers: instance.settings.video.providers,
        showNotice: instance.settings.video.showNotice,
      },
      share: instance.settings.share,
      attribution: instance.settings.attribution,
      lang: (req.query as { lang?: string }).lang === 'de' ? 'de' : 'en',
    };
    const talk = talks(instance.settings, req.query as EmbedQuery);
    const seamless =
      talk || seamlessView(instance.settings, req.query as EmbedQuery, undefined) !== null;
    await decorateItems(ctx.db, ctx.cfg.mediaRoot, [item], instance.settings, seamless, {
      asked: talk,
      lang: (req.query as { lang?: string }).lang,
      stripOn: ctx.archive.get().stripMediaMetadata,
      live: true,
    });
    const render = seamless ? renderSeamlessCards : renderCards;
    if (talk) {
      const s = instance.settings;
      const { filters } = resolveView(s, req.query as EmbedQuery);
      const own = decodeCursor(item.cursor);
      if (own && joins(filters)) item.up = (await upOf(ctx.db, enabledTypes, filters, own)) ?? undefined;
      const o = bubbleOpts(s, req.query as EmbedQuery, `${origin}/embed/${instance.id}`);
      reply.header('cache-control', 'no-store');
      reply.header('x-content-type-options', 'nosniff');
      reply.type('application/json; charset=utf-8');
      return { html: renderTalkCards([item], o).toString() };
    }
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    reply.type('application/json; charset=utf-8');
    return { html: render([item], `${origin}/embed/${instance.id}`, cardOpts).toString() };
  });

  app.get<{ Params: { id: string; msgId: string } }>('/embed/:id/m/:msgId', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance) return reply.code(404).type('text/plain').send('Not found');
    const messageId = Number.parseInt(req.params.msgId, 10);
    if (!Number.isInteger(messageId) || messageId < 1 || messageId > Number.MAX_SAFE_INTEGER) {
      return reply.code(404).type('text/plain').send('Not found');
    }
    const item = await getPublishedItem(ctx.db, messageId, instance.settings);
    if (!item) return reply.code(404).type('text/plain').send('Not found');
    const s = instance.settings;
    if (!s.media[item.type]) return reply.code(404).type('text/plain').send('Not found');

    await decorateItems(ctx.db, ctx.cfg.mediaRoot, [item], s, false, {
      stripOn: ctx.archive.get().stripMediaMetadata,
    });
    const basePath = `${origin}/embed/${instance.id}`;
    const enabledTypes = ARCHIVE_TYPES.filter((t) => s.media[t]);
    const ogFallbackImageId = await latestPublishedImageId(ctx.db, enabledTypes, s);
    const seo = itemSeoHead({
      instance,
      seo: s.seo,
      item,
      origin,
      basePath,
      canonicalUrl: `${basePath}/m/${item.id}`,
      ogFallbackImageId,
    });
    const nonce = randomBytes(16).toString('base64');
    const videoOpts = {
      embed: s.video.embed,
      providers: s.video.providers,
      showNotice: s.video.showNotice,
    };
    const hasVideoCard =
      videoOpts.embed &&
      !!item.video &&
      item.type === 'link' &&
      videoOpts.providers.includes(item.video.provider);

    applyEmbedHeaders(reply, nonce, hasVideoCard);
    reply.type('text/html; charset=utf-8');
    return renderItemPage({
      item,
      presentation: { template: 'default', theme: s.theme, layout: s.layout },
      basePath,
      seo,
      nonce,
      showDownload: s.player.showDownload,
      video: videoOpts,
      share: s.share,
      attribution: s.attribution,
    });
  });

  // --- Live-update state (CCB-S2-006/007): consent-gated ids + version hash ---
  // The poll hot path. With a `cursor` (client bottom) + `top` it fingerprints the
  // client's EXACT loaded band (CCB-S2-007 infinite scroll) and reports `hasNewer`;
  // without a cursor it keeps the legacy page-1 window (empty-view fallback). Reads
  // ONLY published_messages, so a recalled/unpublished id can never appear.
  app.get<{ Params: { id: string }; Querystring: EmbedQuery }>(
    '/embed/:id/state',
    async (req, reply) => {
      if (!pollAllowed(reply, req.ip)) return { error: 'rate_limited' };
      const instance = await getEmbedInstance(ctx.db, req.params.id);
      if (!instance) return reply.code(404).type('application/json').send({ error: 'not_found' });
      const { enabledTypes, filters } = resolveView(instance.settings, req.query);
      // Short TTL: cache-friendly yet consent-fresh within the poll interval. The
      // payload carries ids + hash only — never content — so a briefly stale hash
      // can at most delay a card's removal by the TTL, never leak anything.
      reply.header('cache-control', 'public, max-age=5');
      reply.header('x-content-type-options', 'nosniff');
      reply.type('application/json; charset=utf-8');

      // What the page shows a second time is asked about under the same rules (CCB-S6-048).
      const asked = typeof req.query.also === 'string' ? shownIds(req.query.also).slice(0, ALSO_CAP) : [];
      const also = asked.length > 0 ? { also: await stillThere(ctx.db, enabledTypes, asked, instance.settings) } : {};
      if (filters.rated && typeof req.query.ids === 'string') {
        return { ...(await listRatedState(ctx.db, enabledTypes, filters, shownIds(req.query.ids), req.query.more === '1')), ...also };
      }
      const bottom = typeof req.query.cursor === 'string' ? decodeCursor(req.query.cursor) : null;
      if (bottom) {
        const top = typeof req.query.top === 'string' ? decodeCursor(req.query.top) : null;
        // The conversation look names the posts it holds: a conversation reaches beyond the span
        // between two posts, and one that goes on moves to the top as a whole (CCB-S6-058).
        if (top && typeof req.query.ids === 'string' && talks(instance.settings, req.query) && joins(filters)) {
          const held = shownIds(req.query.ids, TALK_IDS);
          const [rows, talk] = await Promise.all([
            markersOf(ctx.db, enabledTypes, filters, held),
            talkState(ctx.db, enabledTypes, filters, held, bottom, top),
          ]);
          const up = new Map(Object.entries(talk.up).map(([id, to]) => [Number(id), to]));
          return {
            hash: talkHash([...rows, ...talk.missing.map((id) => ({ id, marker: '' }))], up),
            ids: [...rows.map((r) => r.id), ...talk.missing],
            markers: rows.map((r) => r.marker),
            hasNewer: talk.hasNewer,
            up: talk.up,
            ...also,
          };
        }
        const span = await listPublishedSpanState(
          ctx.db,
          enabledTypes,
          filters,
          bottom,
          top,
          SPAN_CAP,
        );
        return { hash: span.hash, ids: span.ids, markers: span.markers, hasNewer: span.hasNewer, ...also };
      }
      const state = await listPublishedIds(ctx.db, enabledTypes, filters);
      return { hash: state.hash, ids: state.ids, markers: state.markers, hasNewer: false, ...also };
    },
  );

  // --- Cursor page (CCB-S2-007): the next infinite-scroll chunk of cards ---
  // JSON envelope { html, nextCursor, hasMore }. `html` is the bare <li> card
  // sequence (reuses renderCards, byte-identical to SSR) for insertAdjacentHTML.
  // Consent-gated through published_messages; a malformed cursor is a 400, never a
  // silent page-1 (which would dupe cards). Its own per-IP rate limit.
  app.get<{ Params: { id: string }; Querystring: EmbedQuery }>(
    '/embed/:id/page',
    async (req, reply) => {
      if (!pageAllowed(reply, req.ip)) return { error: 'rate_limited' };
      const instance = await getEmbedInstance(ctx.db, req.params.id);
      if (!instance) return reply.code(404).type('application/json').send({ error: 'not_found' });
      const { enabledTypes, filters } = resolveView(instance.settings, req.query);
      let cursor = null;
      if (typeof req.query.cursor === 'string' && req.query.cursor.length > 0) {
        cursor = decodeCursor(req.query.cursor);
        // A place in one order is no place in the other.
        if (!cursor || (cursor.rating !== undefined) !== (filters.rated !== undefined))
          return reply.code(400).type('application/json').send({ error: 'bad_cursor' });
      }
      const dir: CursorDir = req.query.dir === 'newer' ? 'newer' : 'older';
      const joined = talks(instance.settings, req.query) && joins(filters);
      const size =
        !talks(instance.settings, req.query) && seamlessView(instance.settings, req.query, undefined) === null
          ? CURSOR_PAGE_SIZE
          : SEAMLESS_PAGE_SIZE;
      const chunk = joined
        ? await wholeTalks(
            instance.settings,
            cursor === null
              ? await listTalkPage(ctx.db, enabledTypes, filters, 1, size)
              : await listTalkByCursor(ctx.db, enabledTypes, filters, cursor, dir, size),
          )
        : { total: undefined, ...(await listPublishedItemsByCursor(ctx.db, enabledTypes, filters, cursor, dir, size)) };
      reply.header('cache-control', 'no-store');
      reply.header('x-content-type-options', 'nosniff');
      reply.type('application/json; charset=utf-8');
      const cardOpts: CardOpts = {
        showDownload: instance.settings.player.showDownload,
        video: {
          embed: instance.settings.video.embed,
          providers: instance.settings.video.providers,
          showNotice: instance.settings.video.showNotice,
        },
        share: instance.settings.share,
        attribution: instance.settings.attribution,
        lang: (req.query as { lang?: string }).lang === 'de' ? 'de' : 'en',
      };
      if (talks(instance.settings, req.query)) {
        const s = instance.settings;
        const o = { ...bubbleOpts(s, req.query, `${origin}/embed/${instance.id}`), joined };
        const posts = [...chunk.items];
        const [, nights] = await Promise.all([
          decorateItems(ctx.db, ctx.cfg.mediaRoot, chunk.items, s, true, { asked: true, lang: o.lang, stripOn: ctx.archive.get().stripMediaMetadata }),
          isChosen(filters) ? new Map<string, PublicItem[]>() : nightsOf(s, enabledTypes, filters, posts, o.lang),
        ]);
        withoutDropped(nights, posts, chunk.items);
        return {
          ...(cursor === null ? { total: chunk.total ?? (await countPublished(ctx.db, enabledTypes, filters)) } : {}),
          joined,
          html: `${renderTalkCards(chunk.items, o).toString()}${nightTemplates(nights, o).toString()}`,
          nextCursor: chunk.nextCursor,
          hasMore: chunk.hasMore,
        };
      }
      const seamless = seamlessView(instance.settings, req.query, undefined) !== null;
      await decorateItems(ctx.db, ctx.cfg.mediaRoot, chunk.items, instance.settings, seamless, {
        lang: (req.query as { lang?: string }).lang,
      stripOn: ctx.archive.get().stripMediaMetadata,
      });
      const render = seamless ? renderSeamlessCards : renderCards;
      return {
        // The first chunk of a new filter also says how many posts match.
        ...(cursor === null ? { total: await countPublished(ctx.db, enabledTypes, filters) } : {}),
        html: render(chunk.items, `${origin}/embed/${instance.id}`, cardOpts).toString(),
        nextCursor: chunk.nextCursor,
        hasMore: chunk.hasMore,
      };
    },
  );

  // --- The conversation look (CCB-S6-048, D-314) ---

  /** The posts of a page in full, the newest first. Through the published view like every read. */
  const wholeTalks = async (s: EmbedSettings, page: TalkPage): Promise<TalkPage & { items: PublicItem[] }> => {
    const found = await getPublishedItemsById(ctx.db, page.ids, s);
    const items = [...found.values()].sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt) || b.id - a.id);
    for (const it of items) it.up = page.up.get(it.id);
    return { ...page, items };
  };

  /** The best rated posts of the days these moments lie in, without today's, which is not over. */
  const nightsOf = async (
    s: EmbedSettings,
    enabledTypes: readonly ArchiveType[],
    f: PublicFilters,
    posts: readonly PublicItem[],
    lang: string | undefined,
  ): Promise<Map<string, PublicItem[]>> => {
    const today = dayIn(new Date(), s.timeZone);
    const days = [...new Set(posts.map((it) => dayIn(new Date(it.sentAt), s.timeZone)))].filter((d) => d !== today);
    const nights = s.showReactions
      ? await bestOfDays(ctx.db, enabledTypes, f, s, s.timeZone, days, posts)
      : new Map<string, PublicItem[]>(days.map((d) => [d, []]));
    // What the page holds is decorated with the page; only the others are done here.
    const others = [...nights.values()].flat().filter((it) => !posts.includes(it));
    const kept = await decorateItems(ctx.db, ctx.cfg.mediaRoot, [...others], s, true, { lang, stripOn: ctx.archive.get().stripMediaMetadata });
    for (const [day, best] of nights) nights.set(day, best.filter((it) => posts.includes(it) || kept.includes(it)));
    return nights;
  };

  async function sendTalkPage(
    req: FastifyRequest<{ Querystring: EmbedQuery }>,
    reply: FastifyReply,
    instance: NonNullable<Awaited<ReturnType<typeof getEmbedInstance>>>,
    seamless: SeamlessView | null,
    basePath: string,
  ): Promise<unknown> {
    const s = instance.settings;
    const view = seamless ?? 'page';
    const teaser = view === 'teaser';
    const { enabledTypes, filters: asked } = resolveView(s, req.query);
    const filters: PublicFilters = teaser ? { page: 1, pageSize: TALK_TEASER_SIZE, ...selectionFilters(s), zone: s.timeZone } : { ...asked, pageSize: view === 'frame' ? SEAMLESS_PAGE_SIZE : asked.pageSize };
    const o = { ...bubbleOpts(s, req.query, basePath), labelled: view === 'page' };
    const stripOn = ctx.archive.get().stripMediaMetadata;
    const chosen = isChosen(filters);
    const joined = joins(filters);

    // Three lanes beside each other and not eight questions one after the other: a page waits for
    // the longest and leaves most of the database's connections to everybody else.
    const posts = (async () => {
      const talk = joined ? await wholeTalks(s, await listTalkPage(ctx.db, enabledTypes, filters, filters.page, filters.pageSize)) : null;
      const { items, total } = talk ?? (await listPublishedItems(ctx.db, enabledTypes, filters));
      // The same value the live check gives for these rows, without asking for them again.
      const hash = talk ? talkHash(items, talk.up) : hashOfItems(items);
      const all = [...items];
      const last = talk ? (talk.nextCursor ?? '') : (items[items.length - 1]?.cursor ?? '');
      const hasMore = talk ? talk.hasMore : (filters.page - 1) * filters.pageSize + items.length < total;
      const plain = !teaser && !chosen;
      const [, nights] = await Promise.all([
        decorateItems(ctx.db, ctx.cfg.mediaRoot, items, s, true, { asked: true, lang: o.lang, stripOn }),
        plain ? nightsOf(s, enabledTypes, filters, all, o.lang) : new Map<string, PublicItem[]>(),
      ]);
      withoutDropped(nights, all, items);
      let now: PublicItem | null = null;
      if (!teaser && filters.page === 1) {
        now = (plain ? items.find(speaks) : undefined) ?? null;
        if (now === null) {
          const older = await herNewest(ctx.db, enabledTypes, selectionFilters(s), s);
          await decorateItems(ctx.db, ctx.cfg.mediaRoot, older, s, true, { asked: true, lang: o.lang, stripOn });
          now = older.find(speaks) ?? null;
        }
      }
      return { items, total, hash, last, hasMore, nights, now };
    })();
    const chooser = (async () => ({
      sources: teaser ? [] : await offeredSources(ctx.db, s, enabledTypes),
      days: teaser || !s.filters.byTime ? [] : await postsPerDay(ctx.db, enabledTypes, filters, s.timeZone),
    }))();
    const rest = (async () => ({
      ogImageId: await latestPublishedImageId(ctx.db, enabledTypes, s),
      show: s.slideshow.enabled && !teaser ? { slideshow: (await buildShowStart(viewRequest(s, basePath, req.query))) !== null } : {},
      size: s.groupSize.show ? { size: await sizeNow(s) } : {},
    }))();
    const [p, c, r] = await Promise.all([posts, chooser, rest]);

    const pageCount = Math.max(1, Math.ceil(p.total / filters.pageSize));
    const nonce = randomBytes(16).toString('base64');
    const video = { embed: s.video.embed, providers: s.video.providers, showNotice: s.video.showNotice };
    const preview = s.look !== 'conversation';
    applyEmbedHeaders(reply, nonce, video.embed && video.providers.includes('youtube') && s.media.link, true);
    reply.type('text/html; charset=utf-8');
    if (s.seamless) reply.header('vary', 'sec-fetch-dest');
    return renderTalkPage(
      {
        presentation: { template: 'default', theme: s.theme, layout: s.layout },
        enabledFilters: s.filters,
        filters,
        items: p.items,
        total: p.total,
        page: filters.page,
        pageCount,
        basePath,
        origin,
        seo: resolveSeoHead({
          instance, seo: s.seo, filters, items: p.items, total: p.total, origin, basePath,
          canonicalUrl: `${basePath}${canonicalQuery(filters)}`, ogImageId: r.ogImageId, page: filters.page, pageCount,
        }),
        nonce,
        showDownload: s.player.showDownload,
        video,
        share: s.share,
        attribution: s.attribution,
        streamHash: p.hash,
        nextCursor: p.last,
        hasMore: p.hasMore,
        windowCap: WINDOW_CAP,
        cursorPageSize: SEAMLESS_PAGE_SIZE,
        reported: req.query.reported === '1',
        sources: c.sources,
        scope: 'stream',
        lang: o.lang,
        kinds: filterKinds(s.media),
        sort: sortOffered(s),
        listenAlong: s.listenAlong && !teaser,
        ...(preview || (req.query.head === '1' && view === 'frame') ? { carry: { ...(preview ? { look: 'new' } : {}), ...(req.query.head === '1' && view === 'frame' ? { head: '1' } : {}) } } : {}),
        ...r.show,
        ...r.size,
      },
      {
        view,
        zone: s.timeZone,
        days: c.days,
        nights: p.nights,
        now: p.now,
        chosen,
        joined,
        preview,
        room: req.query.room === '1' && view !== 'page',
        head: req.query.head === '1' && view === 'frame',
        sky: req.query.sky === '1',
        alwaysActs: s.share.alwaysVisible,
        portraits: s.portraits.length,
      },
      DEFAULT_EMBED_SETTINGS.theme,
      o.chat === true,
    );
  }

  // How many posts each day has under what is chosen, for the bars. Numbers of what is public.
  app.get<{ Params: { id: string }; Querystring: EmbedQuery }>('/embed/:id/days', async (req, reply) => {
    if (!pageAllowed(reply, req.ip)) return { error: 'rate_limited' };
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    reply.type('application/json; charset=utf-8');
    const s = (await getEmbedInstance(ctx.db, req.params.id))?.settings;
    if (!s?.filters.byTime || !talks(s, req.query)) return reply.code(404).send({ error: 'not_found' });
    const { enabledTypes, filters } = resolveView(s, req.query);
    return { days: await postsPerDay(ctx.db, enabledTypes, filters, s.timeZone) };
  });

  // --- The full view (CCB-S6-025, D-286) ---
  //
  // One item of the stream by itself, for the view document. The token names a post and
  // nothing else; everything it leads to is read here through the stream's own scope, so a
  // post that is not public, belongs to another group of a limited instance, or is of a kind
  // this instance does not show is a 404, and so is every neighbour that would be.
  const viewRequest = (s: EmbedSettings, basePath: string, qs: EmbedQuery): Parameters<typeof buildViewItem>[0] => {
    const { enabledTypes, filters } = resolveView(s, qs);
    return {
      db: ctx.db,
      mediaRoot: ctx.cfg.mediaRoot,
      settings: s,
      basePath,
      enabledTypes,
      filters,
      lang: (qs as { lang?: string }).lang === 'de' ? 'de' : 'en',
      stripOn: ctx.archive.get().stripMediaMetadata,
    };
  };

  /** The instance's chosen song while it may be played to the public, or null. */
  const slideshowTrack = async (s: EmbedSettings) =>
    s.slideshow.enabled && s.slideshow.trackId !== null
      ? await getPlayableTrack(ctx.db, s.slideshow.trackId)
      : null;

  async function sendViewDocument(
    req: FastifyRequest<{ Querystring: EmbedQuery }>,
    reply: FastifyReply,
    s: EmbedSettings,
    basePath: string,
  ): Promise<unknown> {
    const nonce = randomBytes(16).toString('base64');
    // As strict as the stream and no wider: own origin only, no frames of its
    // own, and framed wherever the stream may be framed.
    applyEmbedHeaders(reply, nonce, false, true, false);
    reply.header('x-robots-tag', 'noindex');
    const token = req.query.item;
    let direct = null;
    if (token !== undefined) {
      // Only the visitor-independent part of the view: a direct open walks the whole stream.
      direct =
        typeof token === 'string' && VIEW_TOKEN.test(token)
          ? await buildViewItem(viewRequest(s, basePath, { view: 'lightbox' }), token)
          : null;
      if (!direct) return reply.code(404).type('text/plain').send('Not found');
    }
    reply.type('text/html; charset=utf-8');
    return renderViewPage({
      nonce,
      basePath,
      theme: s.theme,
      lang: (req.query as { lang?: string }).lang === 'de' ? 'de' : 'en',
      direct,
      slideshow: { seconds: s.slideshow.seconds, song: (await slideshowTrack(s)) !== null },
    });
  }

  app.get<{ Params: { id: string; token: string }; Querystring: EmbedQuery }>(
    '/embed/:id/view/:token',
    async (req, reply) => {
      if (!pageAllowed(reply, req.ip)) return { error: 'rate_limited' };
      reply.header('cache-control', 'no-store');
      reply.header('x-content-type-options', 'nosniff');
      reply.header('x-robots-tag', 'noindex');
      reply.type('application/json; charset=utf-8');
      const gone = (): unknown => reply.code(404).send({ error: 'not_found' });
      const instance = await getEmbedInstance(ctx.db, req.params.id);
      if (!instance || !VIEW_TOKEN.test(req.params.token)) return gone();
      const basePath = `${origin}/embed/${instance.id}`;
      const item = await buildViewItem(
        {
          ...viewRequest(instance.settings, basePath, req.query),
          walk: req.query.show === '2' ? 'words' : req.query.show === '1' ? 'pictures' : 'openable',
          words: req.query.show !== undefined,
        },
        req.params.token,
      );
      return item ?? gone();
    },
  );

  // --- How many members the group has (CCB-S6-032, D-297). Numbers, and only while switched on ---
  //
  // `size` is null where there is nothing to show; a 503 means "not known right now", and a page
  // that shows a number keeps it then.
  app.get<{ Params: { id: string } }>('/embed/:id/members', async (req, reply) => {
    if (!pollAllowed(reply, req.ip)) return { error: 'rate_limited' };
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    reply.type('application/json; charset=utf-8');
    const s = (await getEmbedInstance(ctx.db, req.params.id))?.settings;
    if (!s?.groupSize.show) return reply.code(404).send({ error: 'not_found' });
    try {
      return { size: shownSize(await groupSize(s.groupIds), s.groupSize.roles, s.groupSize.bots) };
    } catch {
      return reply.code(503).send({ error: 'not_known_now' });
    }
  });

  // --- The slideshow (CCB-S6-027, D-289): where it begins, and its song ---
  app.get<{ Params: { id: string }; Querystring: EmbedQuery }>(
    '/embed/:id/slideshow',
    async (req, reply) => {
      if (!pageAllowed(reply, req.ip)) return { error: 'rate_limited' };
      reply.header('cache-control', 'no-store');
      reply.header('x-content-type-options', 'nosniff');
      reply.type('application/json; charset=utf-8');
      const instance = await getEmbedInstance(ctx.db, req.params.id);
      if (!instance) return reply.code(404).send({ error: 'not_found' });
      const basePath = `${origin}/embed/${instance.id}`;
      return { first: await buildShowStart(viewRequest(instance.settings, basePath, req.query)) };
    },
  );

  // Named by the instance and never by a track id, so nothing else in the library can be
  // asked for here. Whether it may be played is decided on this request.
  app.get<{ Params: { id: string } }>('/embed/:id/slideshow/song', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    const track = instance ? await slideshowTrack(instance.settings) : null;
    if (!track) return reply.code(404).type('text/plain').send('Not found');
    return await sendTrackFile(req, reply, track, 'audio', `slideshow of ${req.params.id}`);
  });

  // How loud that song's bass and treble are, sixty times a second, for the light behind the
  // picture (CCB-S6-030). Under the song's own condition, and nothing of the song is in it.
  app.get<{ Params: { id: string } }>('/embed/:id/slideshow/levels', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    const track = instance ? await slideshowTrack(instance.settings) : null;
    const levels = track ? await songLevels(ctx.db, ctx.cfg.musicRoot, track) : null;
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    reply.type('application/json; charset=utf-8');
    return levels ?? reply.code(404).send({ error: 'not_found' });
  });

  // --- Public content report (CCB-S2-009): flag a published item for operator review ---
  // The ONE mutating public-front route (exempt from the admin CSRF/auth preHandler in
  // server.ts — a public surface with no session to defend). It NEVER changes publication
  // (visible-until-review): it only writes the reports table. Protections: a strict rate
  // limit, the published-only gate (no existence oracle), a per-item-per-day dedup, and
  // enum/length validation. Same-origin plain <form> POST (CSP form-action 'self').
  app.post<{
    Params: { id: string };
    Body: { msg?: string | string[]; reason?: string; note?: string; view?: string };
  }>(
    '/embed/:id/report',
    async (req, reply) => {
      if (!reportAllowed(reply, req.ip)) return 'Too many reports. Please try again shortly.';
      // Reject cross-SITE auto-submissions (CCB-S2-009 review): the report form is always
      // served from THIS origin — even when the archive runs inside a third-party iframe —
      // so a legitimate submit is same-origin. A malicious third-party page auto-POSTing
      // here is cross-site; blocking it stops the queue from being flooded via drive-by
      // forms. Modern browsers send Sec-Fetch-Site; absent (older clients) → fall through
      // (the rate limit still applies). No item lookup happens first, so no oracle.
      if (String(req.headers['sec-fetch-site'] ?? '') === 'cross-site') {
        return reply.code(403).type('text/plain').send('Cross-site reports are not accepted.');
      }
      const instance = await getEmbedInstance(ctx.db, req.params.id);
      if (!instance) return reply.code(404).type('text/plain').send('Not found');
      const basePath = `${origin}/embed/${instance.id}`;
      // PRG: identical neutral confirmation whether or not a row was stored — a reporter
      // (or an attacker) can never tell published from unpublished/nonexistent/deduped.
      const back = req.body?.view === 'teaser' ? '?view=teaser&reported=1' : '?reported=1';
      const confirm = (): FastifyReply => reply.redirect(`${basePath}${back}`, 303);

      const body = req.body ?? {};
      const reason = typeof body.reason === 'string' ? body.reason : '';
      if (!(REPORT_REASONS as readonly string[]).includes(reason)) {
        return reply.code(400).type('text/plain').send('Invalid reason');
      }
      // Pictures sent together stand as one, so a report of them names each (CCB-S6-048).
      const [first, ...others] = [body.msg].flat().filter((v): v is string => typeof v === 'string').slice(0, REPORT_POSTS);
      for (const other of others) await fileReport(instance.settings, req.ip, other, reason as ReportReason, body.note);
      await fileReport(instance.settings, req.ip, first ?? '', reason as ReportReason, body.note);
      return confirm();
    },
  );

  async function fileReport(
    s: EmbedSettings,
    ip: string,
    msg: string,
    reason: ReportReason,
    said: unknown,
  ): Promise<void> {
      const msgId = Number.parseInt(msg, 10);
      // Upper bound too (CCB-S3-021 follow-up): an out-of-BIGINT-range id would raise
      // in isPublished's query; the neutral confirm keeps it from being a 500 oracle.
      if (!Number.isInteger(msgId) || msgId < 1 || msgId > Number.MAX_SAFE_INTEGER) return;
      // Consent gate: only currently-published items are reportable (D-016), and only
      // those this instance shows (CCB-S6-001).
      if (!(await isPublished(ctx.db, msgId, s))) return;

      const noteRaw = typeof said === 'string' ? said.trim().slice(0, 1000) : '';
      const note = noteRaw.length > 0 ? noteRaw : null;
      const nowIso = new Date().toISOString();
      const utcDate = nowIso.slice(0, 10);
      const hash = reporterHash(ctx.adminCfg.sessionSecret, ip, msgId, utcDate);
      const source = reporterSourceToken(ctx.adminCfg.sessionSecret, ip, nowIso.slice(0, 7));
      const created = await createReport(ctx.db, {
        messageId: msgId,
        reason,
        note,
        reporterHash: hash,
        reporterSource: source,
      });
      // An illegal-content report places an EVIDENCE HOLD: the item must survive
      // long enough to be reviewed, even if its author asks for deletion meanwhile
      // (CCB-S3-013 Part B). Spam, copyright and other never do - a spam report
      // must not interfere with anyone's ability to delete their own data.
      //
      // A hold defers DESTRUCTION only. It does not change publication (this route's
      // standing invariant) and it does not stop the author hiding the item, which
      // stays instant.
      //
      // `created` is the do-not-compound signal: a repeat from the same client and
      // day is absorbed by the dedup constraint and returns false, so re-reporting
      // cannot extend a hold or stack another behind it. The one-live-hold index
      // makes that structural even across different reporters.
      if (created && reason === 'illegal') {
        await placeEvidenceHold(ctx, msgId, source);
      }
      // Nothing is returned: anything that varied with whether a report was stored or a hold
      // was placed would turn this form into a probe for which items are held.
  }

  /**
   * Places an evidence hold for an illegal-content report (CCB-S3-013 Part B).
   *
   * Never throws into the request. The reporter must get the same neutral
   * confirmation whatever happens here, and a failure to place a hold must not
   * turn into a 500 that reveals the item exists. It is surfaced instead: a hold
   * that silently failed to attach would let content be destroyed that the
   * operator was supposed to review, which is a real loss, not a display bug.
   */
  async function placeEvidenceHold(
    c: ViewContext,
    messageId: number,
    reporterSource: string,
  ): Promise<void> {
    try {
      const live = c.settings.get();
      if (await sourceIsSuppressed(c.db, reporterSource, live.holdAbuseThreshold)) return;
      const expiresAt = new Date(Date.now() + live.holdDays * 24 * 60 * 60 * 1000);
      const { hold, created } = await placeHold(c.db, messageId, 'report', expiresAt);
      // Only the FIRST qualifying report schedules the lapse. A repeat finds the
      // incumbent hold and leaves its clock exactly where it was.
      if (created) await enqueueHoldExpiry(c.db, hold.id, expiresAt);
    } catch (err) {
      status.error(
        `An illegal-content report did not place an evidence hold (message ${messageId}). The report ` +
          `was recorded, but that item is not protected from deletion: ` +
          `${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // --- Media (consent-gated per request) ---
  app.get<{ Params: { id: string; msgId: string } }>(
    '/embed/:id/media/:msgId',
    async (req, reply) => {
      const instance = await getEmbedInstance(ctx.db, req.params.id);
      if (!instance) return reply.code(404).type('text/plain').send('Not found');
      const messageId = Number.parseInt(req.params.msgId, 10);
      // Upper bound too (CCB-S3-021 follow-up): an id above the safe range cannot
      // match a real BIGINT row and would raise a bigint out-of-range error in the
      // query, so 404 cleanly rather than surface a 500 + DB-error log noise.
      if (!Number.isInteger(messageId) || messageId < 1 || messageId > Number.MAX_SAFE_INTEGER) {
        return reply.code(404).type('text/plain').send('Not found');
      }
      const of: StreamSelection = instance.settings;
      const part = (req.query as { part?: string }).part;
      if (part === 'cover' || part === 'audio') {
        return await sendSongPart(req, reply, instance.settings, messageId, part);
      }
      // The preview the message carried (CCB-S6-009): behind the same gate as the post.
      if (part === 'preview') {
        const item = await getPublishedItem(ctx.db, messageId, of);
        const preview =
          item && instance.settings.media[item.type] ? await publishedPreview(ctx.db, messageId) : null;
        reply.header('cache-control', 'no-store');
        reply.header('x-content-type-options', 'nosniff');
        if (!preview) return reply.code(404).type('text/plain').send('Not found');
        return reply.type('image/jpeg').send(preview);
      }
      let media = await getPublishedMedia(ctx.db, messageId, of);
      if (!media) {
        // SELF-HEAL (CCB-S3-011 Addendum A). A missing derivative used to be a
        // permanent 404: the gate withheld the image and nothing ever tried
        // again, so one transient fault — a permission, a full disk — made a
        // photograph invisible forever while the stream just looked empty.
        // Retrying the STRIP is the fix; falling back to the original is not,
        // so this stays fail-closed when stripping genuinely cannot be done.
        const healed = await healMissingDerivative(ctx, messageId, of);
        if (!healed) return reply.code(404).type('text/plain').send('Not found');
        media = healed;
      }
      if (!instance.settings.media[media.type]) {
        return reply.code(404).type('text/plain').send('Not found');
      }
      const root = resolve(ctx.cfg.mediaRoot);
      const filePath = resolve(root, media.mediaPath);
      if (filePath !== root && !filePath.startsWith(root + sep)) {
        return reply.code(404).type('text/plain').send('Not found');
      }
      // The video made of a large GIF (CCB-S6-014), behind the same gate as the file.
      if (part === 'video') {
        const video = media.type === 'image' ? gifVideoPath(filePath) : null;
        const length = video && (await hasGifVideo(filePath)) ? (await stat(video)).size : null;
        reply.header('cache-control', 'no-store');
        reply.header('x-content-type-options', 'nosniff');
        if (!video || length === null) return reply.code(404).type('text/plain').send('Not found');
        reply.header('content-type', 'video/mp4');
        reply.header('content-disposition', 'inline');
        return await sendFileRange(req, reply, video, 0, length);
      }
      // The first frame of an animation (CCB-S6-012), behind the same gate as the file.
      if (part === 'still') {
        const still = media.type === 'image' ? await firstFrame(filePath, messageId) : null;
        reply.header('cache-control', 'no-store');
        reply.header('x-content-type-options', 'nosniff');
        if (!still) return reply.code(404).type('text/plain').send('Not found');
        return reply.type('image/png').send(still);
      }
      let size: number;
      // The PLAINTEXT size, not the on-disk size (CCB-S3-012). An encrypted
      // original is 34 bytes longer than the image it holds, so serving
      // content-length or content-range from `stat().size` would overstate every
      // file and put every seek off by the envelope. This is also the only place
      // that has to know encryption exists at all: everything below works on
      // plaintext lengths.
      try {
        const st = await stat(filePath);
        if (!st.isFile()) throw new Error('not a file');
        size = await mediaPlaintextSize(filePath);
      } catch (err) {
        // The consent gate already confirmed this published item HAS a media path,
        // so a stat failure here is a real disk/permission fault on a committed
        // file, not an absent one. Record it (the 'derivative-unreadable' reason
        // exists precisely for this) and log with the id, so a published-but-
        // unserveable file is discoverable instead of a silent 404 (CCB-S3-023).
        // The recorded detail is generic (never a member filename); the path goes
        // only to the operator log.
        recordMediaFailure({
          messageId,
          reason: 'derivative-unreadable',
          detail: 'a published media file is not readable on disk',
        });
        log.warn(
          `Media: published item ${messageId} is unserveable on disk (${err instanceof Error ? err.message : String(err)}).`,
        );
        return reply.code(404).type('text/plain').send('Not found');
      }
      const mime = media.mediaMime ?? 'application/octet-stream';
      reply.header('content-type', mime === 'text/plain' ? 'text/plain; charset=utf-8' : mime);
      reply.header(
        'content-disposition',
        `${dispositionFor(media.type)}; filename="${publicFileName(media.type, messageId, media.mediaMime)}"`,
      );
      // The consent gate (getPublishedMedia) and the path-containment guard already ran
      // above, so a recalled/unpublished id still 404s before any bytes.
      return await sendFileRange(req, reply, filePath, 0, size);
    },
  );

  /**
   * A song's cover or audio (CCB-S6-004). Public exactly when the post is: the track is
   * looked up through the published item and the instance's groups, never by track id.
   */
  async function sendSongPart(
    req: FastifyRequest,
    reply: FastifyReply,
    s: EmbedSettings,
    messageId: number,
    part: 'cover' | 'audio',
  ): Promise<unknown> {
    const gone = (): unknown => reply.code(404).type('text/plain').send('Not found');
    const item = await getPublishedItem(ctx.db, messageId, s);
    if (!item?.song || !s.media[item.type]) return gone();
    if (part === 'cover' ? !s.media.image : !s.media.voice) return gone();
    const track = await getTrack(ctx.db, item.song.trackId);
    if (!track) return gone();
    return await sendTrackFile(req, reply, track, part, `message ${messageId}`);
  }

  /** The bytes of a track's cover or sound. Whether they may go out was decided before. */
  async function sendTrackFile(
    req: FastifyRequest,
    reply: FastifyReply,
    track: Track,
    part: 'cover' | 'audio',
    what: string,
  ): Promise<unknown> {
    const gone = (): unknown => reply.code(404).type('text/plain').send('Not found');
    const stored = part === 'cover' ? track.coverPath : track.filePath;
    if (!stored) return gone();
    const root = resolve(ctx.cfg.musicRoot);
    const filePath = resolve(root, stored);
    if (!filePath.startsWith(root + sep)) return gone();
    let size: number;
    let skip = 0;
    try {
      size = (await stat(filePath)).size;
      // An MP3's tags carry whatever the source file carried; only the sound is served.
      if (part === 'audio' && track.mime === 'audio/mpeg') {
        const span = await mp3AudioSpan(filePath, size);
        skip = span.start;
        size = span.length;
      }
    } catch (error) {
      log.warn(
        `Media: a published song is unserveable on disk (${what}: ${
          error instanceof Error ? error.message : String(error)
        }).`,
      );
      return gone();
    }
    reply.header('content-type', part === 'cover' ? 'image/jpeg' : (track.mime ?? 'audio/mpeg'));
    reply.header('content-disposition', 'inline');
    return await sendFileRange(req, reply, filePath, skip, size);
  }

  // The stream's typefaces (CCB-S6-006). Public files under an open licence, by exact name.
  app.get<{ Params: { name: string } }>('/embed/fonts/:name', async (req, reply) => {
    const font = await loadFont(req.params.name);
    if (!font) return reply.code(404).type('text/plain').send('Not found');
    const br = /\bbr\b/.test(String(req.headers['accept-encoding'] ?? ''));
    reply.header('cache-control', 'public, max-age=31536000, immutable');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('vary', 'accept-encoding');
    if (br) reply.header('content-encoding', 'br');
    reply.type('font/ttf');
    return reply.send(br ? font.br : font.plain);
  });

  // The silence a press on "Listen along" plays, which is what lets later songs sound.
  app.get<{ Params: { id: string } }>('/embed/:id/silence.wav', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance?.settings.listenAlong) {
      return reply.code(404).type('text/plain').send('Not found');
    }
    reply.header('cache-control', 'public, max-age=86400');
    reply.header('x-content-type-options', 'nosniff');
    reply.type('audio/wav');
    return reply.send(SILENCE_WAV);
  });

  // Her face, for the seamless look (CCB-S6-004): the picture the group already sees.
  // A member's picture, only with their consent for it and something of theirs on this stream
  // (CCB-S6-008). Never cached, so /unpublish takes it away at once.
  app.get<{ Params: { id: string; publicId: string } }>(
    '/embed/:id/picture/:publicId',
    async (req, reply) => {
      const instance = await getEmbedInstance(ctx.db, req.params.id);
      const picture =
        instance && (instance.settings.seamless || talks(instance.settings, req.query as EmbedQuery)) && instance.settings.memberPictures
          ? await getMemberPicture(ctx.db, req.params.publicId, instance.settings.groupIds)
          : null;
      reply.header('cache-control', 'no-store');
      reply.header('x-content-type-options', 'nosniff');
      if (!picture) return reply.code(404).type('text/plain').send('Not found');
      return reply.type('image/jpeg').send(picture);
    },
  );

  // The picture of a channel, or of a group visitors may choose (CCB-S6-043). Asked again on every
  // request, so a channel that is switched off or loses its name loses the picture at once.
  app.get<{ Params: { id: string; source: string } }>('/embed/:id/source/:source', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    const picture = instance
      ? await pictureOfSource(ctx.db, instance.settings, req.params.source, ctx.archive.get().categories.bridge)
      : null;
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    if (!picture) return reply.code(404).type('text/plain').send('Not found');
    return reply.type('image/jpeg').send(picture);
  });

  app.get<{ Params: { id: string } }>('/embed/:id/avatar', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    const gone = (): unknown => reply.code(404).type('text/plain').send('Not found');
    if (!instance || !(instance.settings.seamless || talks(instance.settings, req.query as EmbedQuery))) return gone();
    // 'large': her portrait beside "right now". 'mid': her face at a bubble, which is drawn
    // up to 57 px and so needs 114 of them on a fine screen (CCB-S6-053).
    const size = (req.query as { size?: string }).size;
    const px = size === 'large' ? 760 : size === 'mid' ? 192 : 96;
    const { rows } = await ctx.db.query<{ avatar_path: string | null }>(
      'SELECT avatar_path FROM cinderella_bot_profiles WHERE enabled ORDER BY id LIMIT 1',
    );
    const own = rows[0]?.avatar_path;
    const file = own ? resolve(ctx.cfg.assetRoot, own) : ctx.cfg.avatarPath;
    try {
      const png = await openPicture(await readFile(file)).rotate().resize(px, px, { fit: 'cover' })[px === 96 ? 'png' : 'webp']().toBuffer();
      reply.header('content-type', px === 96 ? 'image/png' : 'image/webp');
      reply.header('x-content-type-options', 'nosniff');
      reply.header('cache-control', 'public, max-age=300');
      return reply.send(png);
    } catch (error) {
      log.warn(
        `Media: the bot picture for the public stream is unreadable (${
          error instanceof Error ? error.message : String(error)
        }).`,
      );
      return gone();
    }
  });

  // The other pictures of her (CCB-S6-053), by their number in the stream's settings and never
  // by a file name. They are the operator's own and stand only in the conversation look.
  app.get<{ Params: { id: string; n: string } }>('/embed/:id/portrait/:n', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    const name = instance && talks(instance.settings, req.query as EmbedQuery) ? instance.settings.portraits[Number(req.params.n) - 1] : undefined;
    const gone = (): unknown => reply.code(404).type('text/plain').send('Not found');
    if (name === undefined) return gone();
    try {
      const picture = await openPicture(await readFile(resolveAssetPath(ctx.cfg.assetRoot, name)))
        .resize(760, 760, { fit: 'inside', withoutEnlargement: true })
        .webp()
        .toBuffer();
      reply.header('x-content-type-options', 'nosniff');
      reply.header('cache-control', 'public, max-age=300');
      return reply.type('image/webp').send(picture);
    } catch (error) {
      log.warn(`Media: a picture of her for the public stream is unreadable (${error instanceof Error ? error.message : String(error)}).`);
      return gone();
    }
  });

  // --- Per-instance sitemap (published URLs only) ---
  app.get<{ Params: { id: string } }>('/embed/:id/sitemap.xml', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance) return reply.code(404).type('text/plain').send('Not found');
    const s = instance.settings;
    const enabledTypes = ARCHIVE_TYPES.filter((t) => s.media[t]);
    const { total } = await listPublishedItems(ctx.db, enabledTypes, {
      page: 1,
      pageSize: PAGE_SIZE,
      ...selectionFilters(s),
    });
    const lastmod = await publishedLastmod(ctx.db, enabledTypes, s);
    const items = await listPublishedItemRefs(ctx.db, enabledTypes, SITEMAP_ITEM_CAP, s);
    const canonicalBase = (s.seo.canonicalBase || origin).replace(/\/+$/, '');
    const xml = buildSitemapXml({
      seo: s.seo,
      basePath: `${origin}/embed/${instance.id}`,
      canonicalBasePath: `${canonicalBase}/embed/${instance.id}`,
      total,
      pageSize: PAGE_SIZE,
      enabledTypes,
      enabledFilters: { byType: s.filters.byType },
      lastmod,
      items,
    });
    reply.header('cache-control', 'no-store');
    reply.type('application/xml; charset=utf-8');
    return xml;
  });

  // --- Per-instance RSS feed (published items only) ---
  app.get<{ Params: { id: string } }>('/embed/:id/feed.xml', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance) return reply.code(404).type('text/plain').send('Not found');
    const s = instance.settings;
    if (!s.seo.feed.enabled) return reply.code(404).type('text/plain').send('Not found');
    const enabledTypes = ARCHIVE_TYPES.filter((t) => s.media[t]);
    const basePath = `${origin}/embed/${instance.id}`;
    const { items } = await listPublishedItems(ctx.db, enabledTypes, {
      page: 1,
      pageSize: FEED_SIZE,
      ...selectionFilters(s),
    });
    const lastmod = await publishedLastmod(ctx.db, enabledTypes, s);
    const title = (s.seo.titleTemplate || '{instance}')
      .replaceAll('{instance}', instance.name)
      .replaceAll('{section}', '');
    const xml = buildFeedXml({
      instance,
      items,
      basePath,
      title: title || instance.name,
      description: s.seo.description || `Published archive of ${instance.name}`,
      lastmod,
    });
    reply.header('cache-control', 'no-store');
    reply.type('application/rss+xml; charset=utf-8');
    return xml;
  });

  // --- Auto OG preview image (from the instance title; not consent-sensitive) ---
  app.get<{ Params: { id: string } }>('/embed/:id/og.png', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance || !instance.settings.seo.og.autoImage) {
      return reply.code(404).type('text/plain').send('Not found');
    }
    const svg = buildOgSvg(
      instance.name || 'Community Archive',
      instance.settings.seo.og.siteName,
      instance.settings.theme.colorAccent,
    );
    const png = await drawOwnSvg(svg);
    reply.header('content-type', 'image/png');
    reply.header('cache-control', 'public, max-age=3600');
    return reply.send(png);
  });

  // --- Origin robots.txt ---
  app.get('/robots.txt', async (_req, reply) => {
    reply.header('cache-control', 'public, max-age=3600');
    reply.type('text/plain; charset=utf-8');
    return buildRobotsTxt(origin);
  });

  // --- Origin sitemap index (all instances) ---
  app.get('/sitemap.xml', async (_req, reply) => {
    const instances = await listEmbedInstances(ctx.db);
    reply.header('cache-control', 'no-store');
    reply.type('application/xml; charset=utf-8');
    return buildSitemapIndexXml(
      instances.map((i) => i.id),
      origin,
    );
  });
}

/**
 * Which seamless form a request is for, or null for the ordinary page (CCB-S6-004).
 *
 * `view=teaser` and `view=frame` ask for it; otherwise the browser says whether this is a
 * frame (`Sec-Fetch-Dest`). Never with the setting off.
 */
function seamlessView(
  s: EmbedSettings,
  qs: EmbedQuery,
  fetchDest: string | string[] | undefined,
): SeamlessView | null {
  if (!s.seamless) return null;
  if (qs.view === 'teaser') return 'teaser';
  if (qs.view === 'frame') return 'frame';
  return fetchDest === 'iframe' || fetchDest === 'frame' ? 'frame' : null;
}

/** Whether a request gets the conversation look: the stream has it, or its address asks to see it. */
function talks(s: EmbedSettings, qs: EmbedQuery): boolean {
  return s.look === 'conversation' || qs.look === 'new';
}

/**
 * Whether posts that hang together stand as a conversation (CCB-S6-058): not where a visitor asked
 * for the best rated first or for the hits of a search.
 */
function joins(f: PublicFilters): boolean {
  return f.rated === undefined && f.q === undefined;
}

/** Whether a visitor narrowed or reordered the stream. */
function isChosen(f: PublicFilters): boolean {
  return !!(f.type ?? f.since ?? f.until ?? f.q ?? f.rated ?? f.from) || (f.channels?.length ?? 0) > 0;
}

/** A post the page let go, because its file never came, is not named at midnight either. */
function withoutDropped(nights: Map<string, PublicItem[]>, before: readonly PublicItem[], after: readonly PublicItem[]): void {
  for (const [day, best] of nights) nights.set(day, best.filter((it) => !before.includes(it) || after.includes(it)));
}

function bubbleOpts(s: EmbedSettings, qs: EmbedQuery, basePath: string): BubbleOpts {
  return {
    basePath,
    zone: s.timeZone,
    showDownload: s.player.showDownload,
    video: { embed: s.video.embed, providers: s.video.providers, showNotice: s.video.showNotice },
    share: s.share,
    attribution: s.attribution,
    lang: (qs as { lang?: string }).lang === 'de' ? 'de' : 'en',
    preview: s.look !== 'conversation',
    labelled: qs.view === 'page',
    teaser: s.seamless && qs.view === 'teaser',
    // One group is "the chat" of this stream; among several, each is a group (CCB-S6-053).
    chat: s.groupIds.length === 1,
  };
}

/** Sends one file, honouring a byte range (WebKit needs it to play and seek). */
async function sendFileRange(
  req: FastifyRequest,
  reply: FastifyReply,
  filePath: string,
  offset: number,
  size: number,
): Promise<unknown> {
  reply.header('x-content-type-options', 'nosniff');
  reply.header('cache-control', 'no-store');
  reply.header('accept-ranges', 'bytes');
  const rangeHeader = req.headers.range;
  const m =
    typeof rangeHeader === 'string' ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim()) : null;
  if (m && (m[1] || m[2])) {
    let start: number;
    let end: number;
    if (m[1]) {
      start = Number.parseInt(m[1], 10);
      end = m[2] ? Number.parseInt(m[2], 10) : size - 1;
    } else {
      // Suffix range `bytes=-N` → the last N bytes.
      start = Math.max(0, size - Number.parseInt(m[2] as string, 10));
      end = size - 1;
    }
    end = Math.min(end, size - 1);
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= size) {
      return reply.code(416).header('content-range', `bytes */${size}`).send();
    }
    reply.code(206);
    reply.header('content-range', `bytes ${start}-${end}/${size}`);
    reply.header('content-length', String(end - start + 1));
    return reply.send(await readMediaRange(filePath, offset + start, offset + end));
  }
  reply.header('content-length', String(size));
  return reply.send(
    offset === 0 && size === (await mediaPlaintextSize(filePath))
      ? await readMediaRange(filePath)
      : await readMediaRange(filePath, offset, offset + size - 1),
  );
}

/** Where the sound of an MP3 lies: past a leading ID3v2 tag, before a trailing ID3v1 one. */
async function mp3AudioSpan(path: string, size: number): Promise<{ start: number; length: number }> {
  const file = await open(path, 'r');
  try {
    const head = Buffer.alloc(10);
    await file.read(head, 0, 10, 0);
    let start = 0;
    if (head.toString('latin1', 0, 3) === 'ID3') {
      const n = (i: number): number => (head[i] ?? 0) & 0x7f;
      start = 10 + (n(6) << 21) + (n(7) << 14) + (n(8) << 7) + n(9) + ((head[5] ?? 0) & 0x10 ? 10 : 0);
    }
    let end = size;
    if (size >= 128) {
      const tail = Buffer.alloc(3);
      await file.read(tail, 0, 3, size - 128);
      if (tail.toString('latin1') === 'TAG') end = size - 128;
    }
    return start < end ? { start, length: end - start } : { start: 0, length: size };
  } finally {
    await file.close();
  }
}

/**
 * Resolves the enabled media types + the validated visitor filters for a request.
 * Shared by the page, state, and fragment routes so all three read the IDENTICAL
 * consent-gated view — the poll's ids/hash always match what the page renders.
 */
/** The size for a page being built. A page never waits long for a number: it asks again itself. */
async function sizeNow(s: EmbedSettings): Promise<ShownSize | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), 400)));
  // A failure was reported where it happened.
  const size = await Promise.race([groupSize(s.groupIds).catch(() => null), late]);
  clearTimeout(timer);
  return shownSize(size, s.groupSize.roles, s.groupSize.bots);
}

/** The values of `sort=`. Anything else is the ordinary order. */
const RATED_SORTS: Partial<Record<string, RatedPeriod>> = { 'top-today': 'today', 'top-week': 'week', 'top-all': 'all' };

/** Whether a visitor may sort by rating: the instance's switch, and there is a rating at all. */
function sortOffered(s: EmbedSettings): boolean {
  return s.filters.byRating && s.showReactions;
}

/** The ids a page names, in its order: up to one page window, whole numbers only. */
function shownIds(raw: string, most = SPAN_CAP): number[] {
  return [...new Set(raw.split(',').slice(0, most).filter((v) => /^\d{1,15}$/.test(v)).map(Number))];
}

function resolveView(
  s: EmbedSettings,
  qs: EmbedQuery,
): { enabledTypes: ArchiveType[]; filters: PublicFilters } {
  const enabledTypes = ARCHIVE_TYPES.filter((t) => s.media[t]);
  // The teaser is the newest posts and nothing else, in every request it makes (CCB-S6-014).
  if (qs.view === 'teaser') qs = { view: 'teaser', ...(qs.look === undefined ? {} : { look: qs.look }) };
  const zone = talks(s, qs) ? s.timeZone : undefined;
  const rawType = typeof qs.type === 'string' ? qs.type : '';
  // 'music' is a kind of its own (CCB-S6-006): song posts, which are text rows.
  const type: ArchiveType | 'music' | undefined = !s.filters.byType
    ? undefined
    : rawType === 'music'
      ? s.media.text
        ? 'music'
        : undefined
      : (ARCHIVE_TYPES as readonly string[]).includes(rawType)
        ? (rawType as ArchiveType)
        : undefined;
  const since = s.filters.byTime && qs.since && validDate(qs.since) ? qs.since : undefined;
  const until = s.filters.byTime && qs.until && validDate(qs.until) ? qs.until : undefined;
  const q =
    s.filters.search && typeof qs.q === 'string' && qs.q.trim().length > 0
      ? cut(qs.q.trim(), MAX_Q)
      : undefined;
  const page = Math.min(MAX_PAGE, Math.max(1, Number.parseInt(qs.page ?? '1', 10) || 1));
  const channels = resolveChannelSelection(qs.c);
  const from = chosenSources(s, qs.src);
  const rated = sortOffered(s) && typeof qs.sort === 'string' ? RATED_SORTS[qs.sort] : undefined;
  const filters: PublicFilters = {
    page,
    pageSize: PAGE_SIZE,
    // The instance's own limit (CCB-S6-001), from settings and never from the query.
    ...selectionFilters(s),
    ...(type ? { type } : {}),
    ...(zone === undefined ? {} : { zone }),
    ...(since ? { since } : {}),
    ...(until ? { until } : {}),
    ...(q ? { q } : {}),
    ...(rated ? { rated } : {}),
    ...(channels.length > 0 ? { channels } : {}),
    ...(from ? { from } : {}),
  };
  return { enabledTypes, filters };
}

/**
 * The channel selection from a query string, validated as an ALLOW-LIST (CCB-S5-043, D-201).
 *
 * A public id is `[A-Za-z0-9_-]`, which is what migration 062's CHECK permits and what
 * `mintChannelPublicId` produces, so anything else cannot name a real channel and is
 * dropped. Stating the permitted shape rather than filtering out the shapes that look
 * dangerous means an id form somebody adds later fails loudly here instead of widening the
 * filter silently.
 *
 * A dropped id is NOT the same as no selection, which is why an entirely invalid `?c=` still
 * yields an empty list and therefore every channel: the value reaching SQL is a bind
 * parameter either way, and refusing the request would turn a mangled bookmark into an error
 * page on somebody's website.
 */
const CHANNEL_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
/** Bounds the selection so a hand-built URL cannot ask for an unbounded ANY() array. */
const MAX_CHANNEL_SELECTION = 50;

function resolveChannelSelection(raw: string | string[] | undefined): string[] {
  if (raw === undefined) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const out: string[] = [];
  for (const v of list) {
    if (typeof v !== 'string' || !CHANNEL_ID_RE.test(v)) continue;
    if (!out.includes(v)) out.push(v);
    if (out.length >= MAX_CHANNEL_SELECTION) break;
  }
  return out;
}

async function firstFrame(filePath: string, messageId: number): Promise<Buffer | null> {
  try {
    return await openPicture(await readMediaFile(filePath)).png().toBuffer();
  } catch (error) {
    log.warn(
      `Media: no still for published item ${messageId} (${
        error instanceof Error ? error.message : String(error)
      }).`,
    );
    return null;
  }
}

/** Images render inline; everything else downloads. */
/**
 * Tries to make the derivative a published image is missing, and returns the
 * media record once it exists. Null when it still cannot be served.
 */
async function healMissingDerivative(
  ctx: ViewContext,
  messageId: number,
  of: StreamSelection,
): Promise<Awaited<ReturnType<typeof getPublishedMedia>>> {
  // Never do work for a message this instance does not show (CCB-S6-001).
  if (!(await isPublished(ctx.db, messageId, of))) return null;
  const { rows } = await ctx.db.query<{
    media_path: string | null;
    media_mime: string | null;
    media_derived_path: string | null;
    media_strip_skipped: string | null;
  }>(
    `SELECT media_path, media_mime, media_derived_path, media_strip_skipped
       FROM published_messages WHERE id = $1`,
    [messageId],
  );
  const r = rows[0];
  // Not published, nothing to strip, or refused for good (D-298): the gate said no for a
  // real reason.
  if (!r?.media_path || r.media_derived_path || r.media_strip_skipped) return null;
  const made = await ensureDerivative(
    ctx.db,
    ctx.cfg.mediaRoot,
    messageId,
    r.media_path,
    r.media_mime,
  );
  if (!made) return null;
  return getPublishedMedia(ctx.db, messageId, of);
}

function dispositionFor(type: ArchiveType): string {
  return type === 'image' || type === 'video' || type === 'voice' ? 'inline' : 'attachment';
}

/** Canonical query — the active filters, sans defaults, deterministic order. */
function canonicalQuery(f: PublicFilters): string {
  const parts: string[] = [];
  if (f.type) parts.push(`type=${encodeURIComponent(f.type)}`);
  if (f.since) parts.push(`since=${encodeURIComponent(f.since)}`);
  if (f.until) parts.push(`until=${encodeURIComponent(f.until)}`);
  if (f.q) parts.push(`q=${encodeURIComponent(f.q)}`);
  // A channel-filtered view is a different set of content, so it is its own canonical URL
  // (CCB-S5-043). Dropping it here would point every channel's block at the unfiltered one.
  for (const c of f.channels ?? []) parts.push(`c=${encodeURIComponent(c)}`);
  for (const c of f.from?.src ?? []) parts.push(`src=${encodeURIComponent(c)}`);
  // A sorted view holds the same posts in another order, so it points at the unsorted one.
  if (f.page > 1 && !f.rated) parts.push(`page=${f.page}`);
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}
