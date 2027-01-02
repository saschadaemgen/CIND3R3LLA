/**
 * Cinderella admin console server (A3, hardened per A4).
 *
 * Public, appless: served at the configured hostname over real TLS (nginx →
 * Fastify on 127.0.0.1). Primary auth is passkeys (WebAuthn); an admin-toggleable
 * Argon2id break-glass path remains. Every A4.5 control is enforced here and
 * configured in the console. Fastify never binds a public interface.
 */

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyFormbody from '@fastify/formbody';
import fastifyStatic from '@fastify/static';
import type { AdminConfig, Config } from '../config.js';
import type { Queryable } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import type { SettingsService } from '../settings/service.js';
import type { SecurityService } from '../security/settings.js';
import { ArchiveService } from '../archive/settings.js';
import { InteractionService } from '../interaction/settings.js';
import { PluginService } from '../plugins/service.js';
// Side-effect import: defining a plugin is what puts it in the registry.
import '../plugins/crypto-prices/plugin.js';
import { status } from './status.js';
import { log } from '../log.js';
import { GlobalRateLimiter, LoginRateLimiter } from './auth.js';
import {
  html,
  page,
  wordmark,
  reportBarHtml,
  approvalBarHtml,
  renderBotSwitcher,
  BOT_MARKER,
  LIVE_LINES_MARKER,
  LIVE_STATE_MARKER,
  REPORT_BAR_MARKER,
  type SafeHtml,
} from './html.js';
import { legacyTarget, withQuery } from './panel/structure.js';
import { resolveSelectedBot } from './selected-bot.js';
import { listBotOnboardingProfiles, type BotOnboardingProfile } from '../profiles/bot-onboarding.js';
import { registerPanelSearch, forgetSearchIndex } from './panel/search.js';
import { waitingPages } from './panel/attention.js';
import { RENEW_HEADER, RENEW_MARKER, botShown, isRenewal, markOf } from './panel/renew.js';
import { LIVE_PATH, liveLinesHtml, liveStateHtml, readLive } from './panel/live.js';
import { ZONE_COOKIE, inZone } from './panel/clock.js';
import { ACCENT_MARKER, accentCss, accentHref } from './panel/accent.js';
import { assetStamper } from './asset-version.js';
import { applySecurityHeaders, guardHeaders } from './security/headers.js';
import { failureLine, logFailure, refusedLine } from './failure.js';
import { keepSaid, restoreSaid } from './said.js';
import { ANSWER_HEADER, ASK_HEADER, askPage, byScript, inHead, lookedAt, outcomeOf, questionIn, samePage } from './panel/ask.js';
import { Kept } from './panel/kept.js';
import { counting, noteTime, timed } from './panel/timing.js';
import { pruneFailedSignIns } from '../db/audit.js';
import { removeUnusedAssets } from '../media/assets.js';
import { ipAllowed } from './security/access.js';
import { ChallengeStore } from './security/webauthn.js';
import { registerAuthRoutes, STEP_UP_WINDOW_MS } from './security/routes.js';
import { countCredentials } from '../db/webauthn.js';
import { SessionStore, csrfOk, readSession, type AuthedSession } from './session.js';
import { registerPublicEmbed, isPublicFront } from './front/embed.js';
import { plainPage, withLegalLinks } from './front/legal-links.js';
import { countOpenReports } from '../db/reports.js';
import { countPendingRequests } from '../db/publication.js';

declare module 'fastify' {
  interface FastifyRequest {
    session: AuthedSession | null;
  }
}

/** Everything routes/views need. Built once in buildServer. */
export interface AdminContext {
  db: Queryable;
  /** See {@link ViewContext.transaction}. */
  transaction: <R>(fn: (tx: Queryable) => Promise<R>) => Promise<R>;
  adminCfg: AdminConfig;
  cfg: Config;
  settings: SettingsService;
  security: SecurityService;
  archive: ArchiveService;
  interaction: InteractionService;
  plugins: PluginService;
  sessions: SessionStore;
  loginLimiter: LoginRateLimiter;
  challenges: ChallengeStore;
}

export interface ViewContext {
  db: Queryable;
  /**
   * A REAL transaction on a dedicated client (CCB-S5-054).
   *
   * Injected rather than imported so a route that must be atomic can be DRIVEN by the
   * offline harnesses, which run on an in-process Postgres and never reach the pool.
   * Retention is the first route that needs one: the media bytes and the rows they belong
   * to have to move together or not at all.
   */
  transaction: <R>(fn: (tx: Queryable) => Promise<R>) => Promise<R>;
  adminCfg: AdminConfig;
  cfg: Config;
  settings: SettingsService;
  security: SecurityService;
  archive: ArchiveService;
  interaction: InteractionService;
  plugins: PluginService;
  sessions: SessionStore;
}

export interface ServerDeps {
  db: Queryable;
  /** See {@link ViewContext.transaction}. Defaults to the pool's own. */
  transaction?: <R>(fn: (tx: Queryable) => Promise<R>) => Promise<R>;
  adminCfg: AdminConfig;
  cfg: Config;
  settings: SettingsService;
  security: SecurityService;
  /** Archive publication settings (CCB-S3-007). Optional — buildServer falls back
   * to the shipped defaults, which match the SQL view's own defaults. */
  archive?: ArchiveService;
  /** Interaction settings (CCB-S3-002). Optional — buildServer falls back to the
   * briefing defaults so harnesses need not seed an `interaction` row. */
  interaction?: InteractionService;
  /** Plugin state (CCB-S3-004). Optional; harnesses get defaults. */
  plugins?: PluginService;
  mediaRoot: string;
  registerViews?: (app: FastifyInstance, ctx: ViewContext) => void;
}

function isMutating(method: string): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
}

/** Sensitive = any state change except logout and the WebAuthn ceremonies. */
function isSensitive(method: string, path: string): boolean {
  if (!isMutating(method)) return false;
  if (path === '/logout') return false;
  if (path.startsWith('/webauthn/')) return false;
  // Reads what a pasted link is and changes nothing. It is a POST so that the link is in no address.
  if (path === '/bridge/look') return false;
  return true;
}

/** How long a request may take to arrive, and a connection may stand without a sign of life. */
const REQUEST_MS = 120_000;
const CONNECTION_MS = 310_000;

const LOOPBACK = /^(?:127\.|::1$|::ffff:127\.)/;

/** One plain page for a failure, for a browser. Everything else is told the same as JSON. */
function failurePage(line: string, front: boolean): string {
  // On the public front only the sentence: it may stand in the frame of somebody's website.
  if (front) return plainPage(line);
  return page({
    title: 'That did not work',
    chrome: false,
    body: html`<div class="lg">
      <div class="brand">${wordmark()}<span class="brand-sub">Admin Panel</span></div>
      <div class="lg-b">
        <div class="nb nb-warn" role="alert" data-error>
          <span class="nbt"><span class="dot" aria-hidden="true"></span><span>${line}</span></span>
        </div>
        <p class="mut sm" style="margin:0">Your browser's back button leads to the page you came from.</p>
        <a class="bt b2" href="/home">Go to Home</a>
      </div>
    </div>`,
  });
}

export function buildServer(deps: ServerDeps): FastifyInstance {
  const { adminCfg, cfg, settings, security } = deps;
  const db = counting(deps.db);
  const frame = new Kept();
  const archive = deps.archive ?? ArchiveService.withDefaults(db);
  const interaction = deps.interaction ?? InteractionService.withDefaults(db);
  const plugins = deps.plugins ?? PluginService.withDefaults(db);
  const app = Fastify({
    // ONE proxy is believed: the web server on this machine, about whom it is speaking to
    // (CCB-S6-040). What a visitor says about their own address stands further to the left in
    // the same line and is never read, whether or not the web server replaced it.
    trustProxy: (address: string, hop: number) => hop === 0 && LOOPBACK.test(address),
    logger: false,
    requestTimeout: REQUEST_MS,
    connectionTimeout: CONNECTION_MS,
  });

  const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

  const sessions = new SessionStore(db, () => {
    const s = security.get().session;
    return { idleMs: s.idleTimeoutMinutes * 60000, absoluteMs: s.absoluteMaxHours * 3600000 };
  });
  const loginLimiter = new LoginRateLimiter(() => {
    const r = security.get().rateLimit;
    return {
      maxAttempts: r.loginMaxAttempts,
      windowMs: r.loginWindowMinutes * 60000,
      lockoutMs: r.lockoutMinutes * 60000,
    };
  });
  const globalLimiter = new GlobalRateLimiter(() => security.get().rateLimit.globalPerMinute);
  const challenges = new ChallengeStore();

  const ctx: AdminContext = {
    db,
    // The pool's real transaction by default; a harness passes its own engine's.
    transaction: deps.transaction ?? withTransaction,
    adminCfg,
    cfg,
    settings,
    security,
    archive,
    interaction,
    plugins,
    sessions,
    loginLimiter,
    challenges,
  };

  void app.register(fastifyCookie, { secret: adminCfg.sessionSecret });
  void app.register(fastifyFormbody);

  const liveSources = { mediaRoot: cfg?.mediaRoot ?? '.', backupStatusPath: cfg?.backupStatusPath ?? '' };
  const stampAssets = assetStamper(join(projectRoot, 'public', 'assets'));
  void app.register(fastifyStatic, {
    root: join(projectRoot, 'public', 'assets'),
    prefix: '/assets/',
    index: false,
  });
  // The panel's accent colour, one address per colour (CCB-S6-042). Under /assets/ because the
  // sign-in page needs it too; it says nothing but the colour its own address names.
  app.get<{ Params: { hex: string } }>('/assets/accent-:hex.css', (req, reply) => {
    const css = accentCss(req.params.hex);
    if (css === null) return reply.code(404).send();
    return reply.type('text/css').send(css);
  });
  // THE MEDIA TREE IS NO LONGER MOUNTED (CCB-S3-013 §4).
  //
  // It used to be `@fastify/static` rooted at MEDIA_ROOT under `/media/`, which
  // served any file by path with no per-message check. That was fine while nothing
  // in the archive was meant to be inaccessible, and became a hole the moment
  // quarantine existed: an escalated or hash-matched item was undeletable but
  // still fully readable to any authenticated admin session.
  //
  // It is replaced by `/media/msg/:id` (registered with the admin views), which
  // resolves the path from the row and refuses anything quarantined. Knowing a
  // filename is no longer a way to fetch bytes, and quarantined files are not in
  // this tree at all any more - they are moved to QUARANTINE_ROOT, which nothing
  // serves.

  app.decorateRequest('session', null);

  // Security headers (configurable) on every response — EXCEPT the public archive
  // front, which must be embeddable + indexable and sets its own headers (the
  // admin strict headers are frame-DENY + noindex + no-store).
  app.addHook('onSend', async (req, reply, payload) => {
    const path = req.url.split('?')[0] ?? req.url;
    // The public archive front sets its own headers (it is indexable and
    // embeddable) — the admin strict set (frame-DENY + noindex + no-store) must not
    // apply to it. The marketing site used to be the second exemption here; it is a
    // separate service now (D-089).
    if (isPublicFront(path)) return payload;
    // Static assets (fonts, css, vendored js) are public immutable-ish files: cache
    // them instead of the admin no-store set (CCB-S3-001 — the site's webfonts would
    // otherwise re-download on every navigation).
    if (path.startsWith('/assets/') || path === '/favicon.ico') {
      reply.header('cache-control', 'public, max-age=86400');
      reply.header('x-content-type-options', 'nosniff');
      return payload;
    }
    // A member's file brings a policy of its own, stricter than the panel's and not a setting.
    const own = path.startsWith('/media/msg/') ? reply.getHeader('content-security-policy') : undefined;
    applySecurityHeaders(reply, security.get());
    if (own !== undefined) reply.header('content-security-policy', own);
    if (typeof payload === 'string' && String(reply.getHeader('content-type') ?? '').startsWith('text/html')) {
      payload = stampAssets(payload).replace(ACCENT_MARKER, accentHref(settings.get().panelAccent));
    }
    // Inject the open-report notification bar into authed admin HTML shells
    // (CCB-S2-009). The placeholder is a stable comment (not fragile class-string
    // surgery), replaced request-scoped here so every admin page shows the bar with
    // no per-view plumbing. Only GET HTML pages carrying the marker are touched.
    if (
      req.method === 'GET' &&
      req.session &&
      typeof payload === 'string' &&
      payload.includes(REPORT_BAR_MARKER)
    ) {
      const drawn = payload;
      const profiles = (): Promise<BotOnboardingProfile[]> => frame.get('bots', () => listBotOnboardingProfiles(db));
      // Beside each other: none of them needs another one's answer (CCB-S6-059).
      const [waiting, reports, pages, live, bots] = await Promise.all([
        countPendingRequests(db),
        countOpenReports(db),
        frame.get('waiting', () => waitingPages(db, cfg?.backupStatusPath)),
        drawn.includes(LIVE_LINES_MARKER) ? readLive(liveSources) : null,
        drawn.includes(BOT_MARKER)
          ? profiles().catch((err: unknown) => {
              log.warn(`Console: could not list the bots for the top bar: ${err instanceof Error ? err.message : String(err)}`);
              return null;
            })
          : null,
      ]);
      let out = payload.replace(REPORT_BAR_MARKER, approvalBarHtml(waiting) + reportBarHtml(reports));
      // What waits lights the dot beside the page that settles it, and beside its group, so what is waiting can be seen from any page without opening Home.
      const lit: string[] = [];
      if (waiting > 0) lit.push('publishing:approvals');
      if (reports > 0) lit.push('publishing:reports');
      lit.push(...pages);
      for (const id of new Set([...lit, ...lit.map((page) => page.split(':')[0] as string)])) {
        out = out.replace(`data-wd="${id}"`, `data-wd="${id}" data-on`);
      }
      if (live) {
        out = out
          .replace('class="pls"', live.state.trouble ? 'class="pls pls-bad"' : 'class="pls"')
          .replace(LIVE_STATE_MARKER, () => liveStateHtml(live).value)
          .replace(LIVE_LINES_MARKER, () => liveLinesHtml(live).value);
      }
      // The bot being edited, for every page whose view did not resolve one itself
      // (CCB-S6-035): the top bar names it on every page, from the session's selection.
      if (out.includes(BOT_MARKER)) {
        const selection = bots === null ? undefined : resolveSelectedBot(bots, undefined, req.session.selectedBotProfileId ?? null);
        out = out.replace(
          BOT_MARKER,
          renderBotSwitcher(selection && { ...selection, returnTo: req.url, scope: 'shared' }, req.session.csrfToken).value,
        );
      }
      // What the page says, in few letters. An open page asks with them, and hears nothing where nothing changed.
      if (out.includes(RENEW_MARKER)) {
        const mark = markOf(out);
        if (isRenewal(req) && req.headers[RENEW_HEADER] === mark) {
          reply.code(204).removeHeader('content-type').removeHeader('content-length');
          return '';
        }
        out = out.replace(RENEW_MARKER, `data-renew="${mark}"`);
      }
      return out;
    }
    return payload;
  });

  // Legal notice, privacy and disclaimer, wherever somebody is who has not signed in.
  app.addHook('onSend', async (req, reply, payload) => {
    const front = isPublicFront(req.url.split('?')[0] ?? req.url);
    if (typeof payload !== 'string' || (req.session && !front)) return payload;
    return withLegalLinks(req, reply, payload, interaction.get().legalPages);
  });

  /**
   * The page a step was pressed on, as it is now, drawn for the answer to that step (CCB-S6-059). It
   * goes through every hook a page goes through, with the cookies of whoever asks. Null when it
   * could not be drawn: the step is done all the same, and its answer says so without a page.
   */
  const drawAgain = async (req: FastifyRequest, url: string): Promise<string | null> => {
    const r = await app.inject({
      method: 'GET',
      url,
      headers: { accept: 'text/html', ...(req.headers.cookie === undefined ? {} : { cookie: req.headers.cookie }) },
      remoteAddress: req.ip,
    });
    return r.statusCode === 200 && String(r.headers['content-type'] ?? '').startsWith('text/html') ? r.body : null;
  };

  // What a form is answered with says it on the page and not in the address (CCB-S6-040), and
  // after that every header is looked at once more. The last hook on purpose.
  app.addHook('onSend', async (req, reply, payload) => {
    const location = reply.getHeader('location');
    let out = payload;
    // What was kept of the frame is from before this step, also what was read while it ran.
    if (isMutating(req.method)) frame.forget();
    if (req.session && isMutating(req.method) && typeof location === 'string') {
      const to = keepSaid(req.session.sessionId, location);
      if (byScript(req)) {
        // The script is told what became of the step, and gets the page as it is now with it.
        const outcome = { to, ...outcomeOf(location) };
        const here = outcome.refused === null ? samePage(location, req.headers[ASK_HEADER]) : null;
        const head = here === null ? null : inHead(outcome);
        const drawn = here === null || head === null ? null : await drawAgain(req, here);
        reply.code(200).removeHeader('location');
        if (drawn === null || head === null) {
          reply.type('application/json; charset=utf-8');
          out = JSON.stringify(outcome);
        } else {
          reply.type('text/html; charset=utf-8').header(ANSWER_HEADER, head);
          out = drawn;
        }
      } else reply.header('location', to);
    } else if (req.session && req.method === 'GET' && !isRenewal(req) && reply.statusCode === 200 && String(reply.getHeader('content-type') ?? '').startsWith('text/html')) {
      lookedAt(req.session.sessionId, req.url);
    }
    // Named by the route and not by the address, and told to nobody but who is signed in.
    const path = req.url.split('?')[0] ?? req.url;
    if (!path.startsWith('/assets/') && path !== LIVE_PATH && path !== '/healthz' && !isRenewal(req) && req.routeOptions.url !== undefined) {
      const took = noteTime(`${req.method} ${req.routeOptions.url}`);
      if (took !== null && req.session && !isPublicFront(path)) reply.header('server-timing', took);
    }
    guardHeaders(reply);
    return out;
  });

  // A page that breaks says so (CCB-S6-043). Three public streams answered with an error for a
  // night and no line of any log had it. Named by the route, not the address: an address holds
  // what a visitor searched for. On the dashboard once an hour for each route.
  const toldAt = new Map<string, number>();
  const failureOf = new WeakMap<FastifyRequest, string>();
  app.addHook('onError', async (req, _reply, error) => {
    if ((error.statusCode ?? 500) < 500) return;
    const route = `${req.method} ${req.routeOptions.url ?? '(no route)'}`;
    const number = logFailure(route, error);
    failureOf.set(req, number);
    if (Date.now() - (toldAt.get(route) ?? 0) < 3_600_000) return;
    toldAt.set(route, Date.now());
    status.error(`A page of the website failed (${route}), number ${number} in the log of the service. Visitors get an error there until it is repaired.`);
  });

  // What the person in front of it is told: a plain sentence and the number, never the error
  // itself, which can name a table, a file or a server (CCB-S6-040).
  app.setErrorHandler((error, req, reply) => {
    const given = (error as { statusCode?: unknown }).statusCode;
    const code = typeof given === 'number' && given >= 400 && given <= 599 ? given : 500;
    const number = code >= 500 ? (failureOf.get(req) ?? logFailure(`${req.method} ${req.routeOptions.url ?? '(no route)'}`, error)) : null;
    const line = number === null ? refusedLine(code) : failureLine(number);
    void reply.code(code).header('cache-control', 'no-store');
    if (String(req.headers['accept'] ?? '').includes('text/html')) {
      return reply.type('text/html; charset=utf-8').send(failurePage(line, isPublicFront(req.url.split('?')[0] ?? req.url)));
    }
    return reply.type('application/json; charset=utf-8').send({ statusCode: code, error: line });
  });

  // The times on a page are the browser's (CCB-S6-042). First of all hooks that wait for
  // something, and in the form that calls on, so that everything behind it runs inside.
  app.addHook('onRequest', (req, _reply, done) => {
    timed(() => inZone(req.cookies?.[ZONE_COOKIE], done));
  });

  // The web server in front has to say who is there. When it says "this machine" for a visitor,
  // every visitor is one address and the limits below hold for all of them together.
  let nobodyTold = true;
  const noteMissingAddress = (req: FastifyRequest): void => {
    if (!nobodyTold || req.headers['x-forwarded-for'] === undefined || !LOOPBACK.test(req.ip)) return;
    nobodyTold = false;
    const text = 'The web server in front does not pass on who is visiting: every visitor looks like this machine. Sign-in limits and the address list hold for all of them together until that is repaired.';
    log.error(`Web: ${text}`);
    status.error(text);
  };

  // Global rate limit + IP access policy + session read + auth guard.
  app.addHook('onRequest', async (req, reply) => {
    loginLimiter.prune();
    globalLimiter.prune();
    challenges.prune();

    noteMissingAddress(req);
    const path = req.url.split('?')[0] ?? req.url;

    // The public archive front is a public surface: exempt from the admin rate
    // limit, the admin IP allow/deny policy, and the auth guard. (A
    // public-appropriate rate limit + caching are the flagged follow-up.)
    const isPublicSurface = isPublicFront(path);

    // Optional IP allow/deny for the ADMIN surface only (health + assets + public
    // surfaces exempt — the archive and the site must reach everyone).
    if (path !== '/healthz' && path !== '/favicon.ico' && !path.startsWith('/assets/') && !isPublicSurface) {
      const { mode, list } = security.get().ipAccess;
      if (!ipAllowed(req.ip, mode, list)) {
        log.warn(`Blocked admin request from ${req.ip} by IP ${mode}list.`);
        return reply.code(403).send({ error: 'forbidden' });
      }
    }

    // What a page asks by itself is nobody being there.
    req.session = await readSession(req, sessions, path !== LIVE_PATH && !isRenewal(req));
    const shown = isRenewal(req) ? botShown(req) : null;
    if (req.session && shown !== null) req.session.selectedBotProfileId = shown;
    // Request-rate limit (assets + public surfaces excluded). For strangers only: whoever is
    // signed in passes and is not counted, or signing in again would find the limit used up.
    if (!req.session && !path.startsWith('/assets/') && !isPublicSurface && !globalLimiter.allow(req.ip)) {
      return reply.code(429).send({ error: 'rate limit exceeded' });
    }
    if (req.session && !isPublicSurface && req.query && typeof req.query === 'object') {
      restoreSaid(req.session.sessionId, req.query as Record<string, unknown>);
      const refused = (req.query as Record<string, unknown>)['error'];
      // For the page's own script, which sends a form and asks whether it was refused.
      if (typeof refused === 'string') reply.header('x-not-done', encodeURIComponent(refused.toWellFormed()));
    }

    const isPublic =
      isPublicSurface ||
      path === '/login' ||
      // ── THE LOCAL PREVIEW'S WAY IN (CCB-S5-036, D-194) ──────────────────
      //
      // A path that MINTS an ordinary session rather
      // than exempting anything behind it. It is gated on an environment variable that
      // ONLY `scripts/admin-preview.ts` sets, and the route itself is registered only by
      // that script - so on a deployment this matches a path that does not exist.
      //
      // It exists because D-178 requires a control to be OPERATED before it is called
      // verified, and the only door into the console was a password form. Three briefings
      // in a row reported the browser half undone for that reason.
      (path === '/preview-login' && process.env['CINDERELLA_PREVIEW'] === '1') ||
      path === '/healthz' ||
      path === '/favicon.ico' ||
      path.startsWith('/assets/') ||
      path.startsWith('/webauthn/login/');
    if (isPublic) return;

    if (req.session) {
      // ── EVERY OLD ADDRESS LEADS TO THE NEW PLACE OF THE SAME THING (CCB-S6-035) ──
      //
      // Reading only: a form still posts where it always posted. Done here, before routing,
      // so an old address cannot be answered by a route somebody left behind. And only when
      // the new address is a page that exists: a table entry with nothing behind it is
      // reported and falls through to the ordinary 404 instead of sending the operator there.
      if (req.method === 'GET') {
        const target = legacyTarget(path);
        if (target !== null) {
          const targetPath = target.split('#')[0] ?? target;
          if (app.findRoute({ method: 'GET', url: targetPath }) !== null) {
            const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : '';
            reply.header('cache-control', 'no-store');
            return reply.redirect(withQuery(target, query), 302);
          }
          log.warn(`Console: old address ${path} names ${targetPath}, which no route serves.`);
        }
      } else {
        // Anything that changes state may change what a page says, so the search's picture
        // of the pages is thrown away with it.
        forgetSearchIndex();
        frame.forget();
      }
      return;
    }

    if (req.method === 'GET' && !req.headers['hx-request'] && path !== LIVE_PATH && !isRenewal(req)) {
      return reply.redirect('/login');
    }
    return reply.code(401).send({ error: 'unauthorized' });
  });

  // CSRF + step-up guard on state-changing requests.
  app.addHook('preHandler', async (req, reply) => {
    if (!isMutating(req.method)) return;
    const path = req.url.split('?')[0] ?? req.url;
    // The public front is a deliberately-public surface with no session/cookie to
    // defend; its one mutating route (POST /embed/:id/report, CCB-S2-009) is
    // protected by a rate limit + the published-only gate + a dedup constraint.
    if (isPublicFront(path)) return;
    if (path === '/login' || path.startsWith('/webauthn/login/')) return; // own guards
    if (!req.session || !csrfOk(req, req.session)) {
      return reply.code(403).send({ error: 'invalid csrf token' });
    }
    // A step that asks first, pressed where no script runs: the question is a page of its own.
    const question = questionIn(req.body);
    if (question !== null) {
      return reply.type('text/html; charset=utf-8').send(askPage(req.session, req.url, req.body, question));
    }
    // Step-up: sensitive mutations require a fresh passkey re-verification when
    // enabled AND at least one passkey exists (else it would lock out bootstrap).
    if (isSensitive(req.method, path) && security.get().session.stepUpForSensitive) {
      const fresh = Date.now() - req.session.lastStepUpAt <= STEP_UP_WINDOW_MS;
      if (!fresh && (await countCredentials(db)) > 0) {
        reply.header('x-step-up-required', '1');
        return reply.code(403).send({ error: 'step-up required' });
      }
    }
  });

  app.get('/healthz', () => ({ ok: true }));
  // Answer the browser's favicon probe directly so it never 302s through /login
  // (which would rotate the login-CSRF cookie mid-login).
  app.get('/favicon.ico', async (_req, reply) => {
    const icon = await readFile(join(projectRoot, 'public', 'assets', 'favicon.ico'));
    return reply.type('image/x-icon').send(icon);
  });

  // The root belongs to the console again (D-089).
  //
  // It was the marketing site's from CCB-S2-012 until the site became its own
  // service. Without this the auth hook sends an unauthenticated visitor to
  // /login (right by accident) and an already-authenticated operator to a 404
  // (wrong, and only visible while logged in). Redirect rather than render, so
  // there is exactly one console landing page.
  app.get('/', (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return reply.redirect('/home', 302);
  });

  // What the menu shows about her right now (CCB-S6-042), asked for by every open page.
  app.get(LIVE_PATH, async () => readLive(liveSources));

  // The search over every page and setting (CCB-S6-035).
  registerPanelSearch(app);

  // Auth routes (login page, WebAuthn ceremonies, break-glass, logout, step-up).
  registerAuthRoutes(app, ctx);

  // Public archive front (CCB-S2-003) — no auth; consent-gated data + media.
  const viewCtx: ViewContext = {
    db,
    transaction: ctx.transaction,
    adminCfg,
    cfg,
    settings,
    security,
    archive,
    interaction,
    plugins,
    sessions,
  };
  registerPublicEmbed(app, viewCtx);

  if (deps.registerViews) {
    deps.registerViews(app, viewCtx);
  } else {
    // Minimal authed landing (used by the foundation harness; production always
    // registers the full views). Lives at /home, with '/' redirecting to it.
    app.get('/home', (req, reply) => {
      reply.type('text/html');
      return page({
        title: 'Home',
        active: 'home',
        csrfToken: req.session?.csrfToken ?? '',
        body: html`<h1 class="text-xl font-semibold">Welcome, ${req.session?.username}.</h1>`,
      });
    });
  }

  return app;
}

/**
 * Kept for the callers that still say it (every harness that builds a console).
 *
 * The sidebar used to be a tree this function registered at start. Since CCB-S6-035 it is
 * read from `panel/structure.ts`, which is data and needs no registering, so there is
 * nothing left to do here.
 */
export function registerNav(): void {
  /* the structure is static data */
}

/** Convenience re-export for callers that render inside the shell. */
export type { SafeHtml };
export type SecurityHeaderFn = (reply: FastifyReply, req: FastifyRequest) => void;

export async function startAdminServer(deps: ServerDeps): Promise<FastifyInstance> {
  registerNav();
  const app = buildServer(deps);
  // Housekeeping: sweep abandoned expired sessions periodically. get() already
  // evicts on access, so this only reaps sessions never touched again.
  const sweeper = new SessionStore(deps.db, () => {
    const s = deps.security.get().session;
    return { idleMs: s.idleTimeoutMinutes * 60000, absoluteMs: s.absoluteMaxHours * 3600000 };
  });
  const housekeeping = (): void => {
    sweeper.prune().catch((err: unknown) => log.warn(`Web: old sessions were not removed: ${String(err)}`));
    pruneFailedSignIns(deps.db).catch((err: unknown) => log.warn(`Web: old failed sign-ins were not removed: ${String(err)}`));
    removeUnusedAssets(deps.db, deps.cfg.assetRoot).catch((err: unknown) => log.warn(`Web: unused pictures were not removed: ${String(err)}`));
  };
  const pruneTimer = setInterval(housekeeping, 30 * 60 * 1000);
  if (typeof pruneTimer.unref === 'function') pruneTimer.unref();
  await app.listen({ host: '127.0.0.1', port: deps.adminCfg.adminPort });
  log.info(
    `Admin console listening on 127.0.0.1:${deps.adminCfg.adminPort} (public via nginx TLS).`,
  );
  // Log the effective WebAuthn RP ID / origin so a passkey-lockout diagnosis is a single
  // grep away (CCB-S2-011). These are public hostnames, not secrets.
  log.info(`WebAuthn RP ID "${deps.adminCfg.rpId}" @ origin "${deps.adminCfg.webauthnOrigin}".`);
  return app;
}
