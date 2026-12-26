/**
 * Cinderella admin console server (A3, hardened per A4).
 *
 * Public, appless: served at the configured hostname over real TLS (nginx →
 * Fastify on 127.0.0.1). Primary auth is passkeys (WebAuthn); an admin-toggleable
 * Argon2id break-glass path remains. Every A4.5 control is enforced here and
 * configured in the console. Fastify never binds a public interface.
 */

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
import { listPlugins } from '../plugins/registry.js';
// Side-effect import: defining a plugin is what puts it in the registry, and the
// sidebar is built from the registry.
import '../plugins/crypto-prices/plugin.js';
import { log } from '../log.js';
import { GlobalRateLimiter, LoginRateLimiter } from './auth.js';
import {
  html,
  page,
  setNavItems,
  reportBarHtml,
  approvalBarHtml,
  REPORT_BAR_MARKER,
  type SafeHtml,
} from './html.js';
import { icon } from './icons.js';
import { applySecurityHeaders } from './security/headers.js';
import { ipAllowed } from './security/access.js';
import { ChallengeStore } from './security/webauthn.js';
import { registerAuthRoutes, STEP_UP_WINDOW_MS } from './security/routes.js';
import { countCredentials } from '../db/webauthn.js';
import { SessionStore, csrfOk, readSession, type AuthedSession } from './session.js';
import { registerPublicEmbed, isPublicFront } from './front/embed.js';
import { countOpenReports } from '../db/reports.js';
import { countPendingRequests } from '../db/publication.js';
import { demoEnabled } from '../demo/guard.js';
import { registerDemo } from '../demo/routes.js';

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
  return true;
}

export function buildServer(deps: ServerDeps): FastifyInstance {
  const { db, adminCfg, cfg, settings, security } = deps;
  const archive = deps.archive ?? ArchiveService.withDefaults(db);
  const interaction = deps.interaction ?? InteractionService.withDefaults(db);
  const plugins = deps.plugins ?? PluginService.withDefaults(db);
  const app = Fastify({ trustProxy: 'loopback', logger: false });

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

  void app.register(fastifyStatic, {
    root: join(projectRoot, 'public', 'assets'),
    prefix: '/assets/',
    index: false,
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
    if (path.startsWith('/assets/')) {
      reply.header('cache-control', 'public, max-age=86400');
      reply.header('x-content-type-options', 'nosniff');
      return payload;
    }
    applySecurityHeaders(reply, security.get());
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
      return payload.replace(
        REPORT_BAR_MARKER,
        approvalBarHtml(await countPendingRequests(db)) + reportBarHtml(await countOpenReports(db)),
      );
    }
    return payload;
  });

  // Global rate limit + IP access policy + session read + auth guard.
  app.addHook('onRequest', async (req, reply) => {
    loginLimiter.prune();
    globalLimiter.prune();
    challenges.prune();

    const path = req.url.split('?')[0] ?? req.url;

    // The public archive front is a public surface: exempt from the admin rate
    // limit, the admin IP allow/deny policy, and the auth guard. (A
    // public-appropriate rate limit + caching are the flagged follow-up.)
    const isPublicSurface = isPublicFront(path);

    // Global request-rate limit (assets + public surfaces excluded).
    if (!path.startsWith('/assets/') && !isPublicSurface && !globalLimiter.allow(req.ip)) {
      return reply.code(429).send({ error: 'rate limit exceeded' });
    }

    // Optional IP allow/deny for the ADMIN surface only (health + assets + public
    // surfaces exempt — the archive and the site must reach everyone).
    if (path !== '/healthz' && !path.startsWith('/assets/') && !isPublicSurface) {
      const { mode, list } = security.get().ipAccess;
      if (!ipAllowed(req.ip, mode, list)) {
        log.warn(`Blocked admin request from ${req.ip} by IP ${mode}list.`);
        return reply.code(403).send({ error: 'forbidden' });
      }
    }

    req.session = await readSession(req, sessions);

    const isPublic =
      isPublicSurface ||
      path === '/login' ||
      // The demo's front door (CCB-S4-001). It MINTS an ordinary session rather
      // than exempting anything, so only this one path is public; /demo/chat and
      // /demo/reset stay behind the same session check as every admin route.
      // Registered only on a demo instance, so on production this matches nothing.
      path === '/demo/enter' ||
      // ── THE LOCAL PREVIEW'S WAY IN (CCB-S5-036, D-194) ──────────────────
      //
      // Same shape as `/demo/enter` above: a path that MINTS an ordinary session rather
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
    if (isPublic || req.session) return;

    if (req.method === 'GET' && !req.headers['hx-request']) {
      return reply.redirect('/login');
    }
    return reply.code(401).send({ error: 'unauthorized' });
  });

  // CSRF + step-up guard on state-changing requests.
  app.addHook('preHandler', async (req, reply) => {
    if (!isMutating(req.method)) return;
    // The demo endpoints (CCB-S4-001). They are served from the marketing page,
    // which carries no admin CSRF token, and they can only ever read or reset a
    // database that holds nothing but synthetic data. They are registered only on
    // a demo instance; on production this prefix has no routes behind it.
    if (req.url.split('?')[0]?.startsWith('/demo/')) return;
    const path = req.url.split('?')[0] ?? req.url;
    // The public front is a deliberately-public surface with no session/cookie to
    // defend; its one mutating route (POST /embed/:id/report, CCB-S2-009) is
    // protected by a rate limit + the published-only gate + a dedup constraint.
    if (isPublicFront(path)) return;
    if (path === '/login' || path.startsWith('/webauthn/login/')) return; // own guards
    if (!req.session || !csrfOk(req, req.session)) {
      return reply.code(403).send({ error: 'invalid csrf token' });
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
  app.get('/favicon.ico', (_req, reply) => reply.code(204).send());

  // The root belongs to the console again (D-089).
  //
  // It was the marketing site's from CCB-S2-012 until the site became its own
  // service. Without this the auth hook sends an unauthenticated visitor to
  // /login (right by accident) and an already-authenticated operator to a 404
  // (wrong, and only visible while logged in). Redirect rather than render, so
  // there is exactly one console landing page.
  app.get('/', (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return reply.redirect('/dashboard', 302);
  });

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

  // The public demo (CCB-S4-001). Registered ONLY when the environment flag and
  // the database marker agree; see `src/demo/guard.ts` for why one flag is not
  // enough. `void` because route registration must not block startup, and the
  // guard logs loudly on any disagreement.
  void demoEnabled(db).then((on) => {
    if (on) registerDemo(app, viewCtx);
  });

  if (deps.registerViews) {
    deps.registerViews(app, viewCtx);
  } else {
    // Minimal authed landing (used by the foundation harness; production always
    // registers the full views). Lives at /dashboard, with '/' redirecting to it.
    app.get('/dashboard', (req, reply) => {
      reply.type('text/html');
      return page({
        title: 'Home',
        active: 'dashboard',
        csrfToken: req.session?.csrfToken ?? '',
        body: html`<h1 class="text-xl font-semibold">Welcome, ${req.session?.username}.</h1>`,
      });
    });
  }

  return app;
}

/**
 * One nav entry per admin page (CCB-S5-044): the two music plugins share
 * /music, and two menu rows opening one page reads as a defect. First
 * registration wins, which is the library plugin - the page both belong to.
 */
function dedupeByAdminPath<T extends { adminPath?: string; intents?: readonly unknown[] }>(
  plugins: readonly T[],
): T[] {
  // When several plugins share one page, the nav entry should wear the name of
  // the one that IS the page - the intent-bearing capability - not whichever
  // sorts first: the first render of this labelled /music "Member Uploads
  // (play back)" because 'Me' < 'Mu' (D-212, found by looking).
  const byPath = new Map<string, T>();
  const noPath: T[] = [];
  for (const p of plugins) {
    if (!p.adminPath) {
      noPath.push(p);
      continue;
    }
    const held = byPath.get(p.adminPath);
    if (held === undefined || ((held.intents?.length ?? 0) === 0 && (p.intents?.length ?? 0) > 0)) {
      byPath.set(p.adminPath, p);
    }
  }
  return [...noPath, ...byPath.values()];
}

/**
 * Which plugins are SECTIONS rather than single pages (D-225, the operator's sidebar rule).
 *
 * ── WHY THIS IS DATA AND NOT A CONDITIONAL ───────────────────────────────────
 *
 * The music section was a `plugin.id === 'music'` ternary in the middle of the nav builder.
 * That worked, and the moment a SECOND plugin needed the same shape it would have become a
 * second branch, and the third a third. The sidebar rule is console-wide, so the thing that
 * decides which plugins have sub-pages is a table anybody can add a row to.
 *
 * ── AND WHY DECLARING THEM IS THE WHOLE FIX ──────────────────────────────────
 *
 * `deepestSectionFor` in html.ts already implements the rule correctly and generically: it
 * returns the deepest OPENED node that has children, and the sidebar renders that node's
 * children. A page whose nav entry has no children therefore cannot be that node, so the
 * sidebar falls back to its parent and shows the sibling menu - which is exactly what the
 * operator saw twice and found himself both times. The rule was never wrong; the DATA was
 * missing. So a section is created by adding a row here and serving one route per row.
 */
const PLUGIN_SUB_PAGES: Record<string, { key: string; href: string; label: string }[] | undefined> = {
  music: [
    { key: 'library', href: '/music', label: 'Library' },
    { key: 'playlists', href: '/music/playlists', label: 'Playlists' },
    { key: 'assignments', href: '/music/assignments', label: 'Assignments' },
    { key: 'storage', href: '/music/storage', label: 'Storage' },
  ],
  // CCB-S5-058: one page you scrolled for a kilometre, split along the seams that were
  // already there as cards.
  'channel-bridge': [
    { key: 'channels', href: '/bridge', label: 'Channels' },
    { key: 'mappings', href: '/bridge/mappings', label: 'Mappings' },
    { key: 'publishing', href: '/bridge/publishing', label: 'Publishing' },
    { key: 'log', href: '/bridge/log', label: 'Forward log' },
    { key: 'diagnostics', href: '/bridge/diagnostics', label: 'Diagnostics' },
    { key: 'retention', href: '/bridge/retention', label: 'Retention' },
  ],
};

export function registerNav(): void {
  setNavItems([
    {
      key: 'dashboard',
      href: '/dashboard',
      label: 'Dashboard',
      icon: icon('dashboard'),
    },
    {
      key: 'content',
      href: '/messages',
      label: 'Content',
      icon: icon('messages'),
      children: [
        {
          key: 'messages',
          href: '/messages',
          label: 'Messages',
          icon: icon('messages'),
        },
        {
          key: 'capture',
          href: '/capture',
          label: 'Capture',
          icon: icon('messages'),
        },
        {
          key: 'consent',
          href: '/consent',
          label: 'Consent',
          icon: icon('consent'),
        },
        {
          key: 'retention',
          href: '/retention',
          label: 'Retention',
          icon: icon('shield'),
        },
        {
          key: 'approvals',
          href: '/approvals',
          label: 'Approvals',
          icon: icon('consent'),
        },
        {
          key: 'reports',
          href: '/reports',
          label: 'Reports',
          icon: icon('alert'),
        },
        {
          key: 'holds',
          href: '/holds',
          label: 'Evidence holds',
          icon: icon('shield'),
        },
        {
          key: 'screening',
          href: '/screening',
          label: 'Screening',
          icon: icon('shield'),
        },
      ],
    },
    {
      key: 'interaction',
      href: '/interaction/addressing',
      label: 'Interaction',
      icon: icon('interaction'),
      children: [
        {
          key: 'interaction:addressing',
          href: '/interaction/addressing',
          label: 'Addressing',
          icon: icon('interaction'),
        },
        {
          key: 'interaction:guards',
          href: '/interaction/guards',
          label: 'Guards',
          icon: icon('interaction'),
        },
        {
          key: 'interaction:followup',
          href: '/interaction/followup',
          label: 'Follow-up',
          icon: icon('interaction'),
        },
        {
          // The greeting is interaction behaviour, and the operator looks for
          // it beside the other member-facing settings, not in the plugin
          // list (the console queue, with the knowledge base as precedent).
          key: 'interaction:welcome',
          href: '/interaction/welcome',
          label: 'Welcome',
          icon: icon('interaction'),
        },
        {
          key: 'interaction:language',
          href: '/interaction/language',
          label: 'Language',
          icon: icon('interaction'),
        },
        {
          // Was missing while the section table had it (found by the D-212 look for
          // D-228): two surfaces listing the same sections, one of them stale.
          key: 'interaction:memory',
          href: '/interaction/memory',
          label: 'Memory',
          icon: icon('interaction'),
        },
        {
          key: 'interaction:replies',
          href: '/interaction/replies',
          label: 'Replies',
          icon: icon('interaction'),
        },
        {
          key: 'interaction:nicknames',
          href: '/interaction/nicknames',
          label: 'Nicknames',
          icon: icon('interaction'),
        },
        {
          key: 'interaction:consent',
          href: '/interaction/consent',
          label: 'Consent',
          icon: icon('interaction'),
        },
        {
          key: 'interaction:voice',
          href: '/interaction/voice',
          label: 'Voice',
          icon: icon('interaction'),
        },
        {
          key: 'interaction:archiving',
          href: '/interaction/archiving',
          label: 'Archiving',
          icon: icon('interaction'),
        },
        {
          key: 'interaction:diagnostics',
          href: '/interaction/diagnostics',
          label: 'Diagnostics',
          icon: icon('interaction'),
        },
      ],
    },
    {
      key: 'moderation',
      href: '/moderation/rules',
      label: 'Moderation',
      icon: icon('shield'),
      children: [
        {
          key: 'moderation:rules',
          href: '/moderation/rules',
          label: 'Rules',
          icon: icon('shield'),
        },
        {
          key: 'moderation:active',
          href: '/moderation/active',
          label: 'Active',
          icon: icon('shield'),
        },
        {
          key: 'moderation:log',
          href: '/moderation/log',
          label: 'Log',
          icon: icon('shield'),
        },
      ],
    },
    {
      key: 'book',
      href: '/book',
      label: 'Book of Eli',
      icon: icon('shield'),
      children: [
        {
          key: 'book:rules',
          href: '/book',
          label: 'The Book',
          icon: icon('shield'),
        },
        {
          key: 'book:recital',
          href: '/book/recital',
          label: 'The Recital',
          icon: icon('shield'),
        },
        {
          key: 'book:assembled',
          href: '/book/assembled',
          label: 'The Assembled Word',
          icon: icon('shield'),
        },
        {
          key: 'book:history',
          href: '/book/history',
          label: 'History',
          icon: icon('shield'),
        },
      ],
    },
    {
      key: 'ai',
      href: '/ai/overview',
      label: 'AI Control',
      icon: icon('interaction'),
      children: [
        {
          key: 'ai:overview',
          href: '/ai/overview',
          label: 'Overview',
          icon: icon('interaction'),
        },
        {
          key: 'ai:onboarding',
          href: '/ai/onboarding',
          label: 'AI Bot Setup',
          icon: icon('interaction'),
        },
        {
          key: 'ai:profiles',
          href: '/ai/profiles',
          label: 'Access Control',
          icon: icon('interaction'),
        },
        {
          key: 'ai:runtime',
          href: '/ai/runtime',
          label: 'Runtime',
          icon: icon('interaction'),
        },
        {
          key: 'ai:models',
          href: '/ai/models',
          label: 'Models',
          icon: icon('interaction'),
        },
        {
          key: 'ai:routing',
          href: '/ai/routing',
          label: 'Routing',
          icon: icon('interaction'),
        },
        {
          key: 'ai:hardware',
          href: '/ai/hardware',
          label: 'Hardware',
          icon: icon('interaction'),
        },
        {
          key: 'ai:telemetry',
          href: '/ai/telemetry',
          label: 'Telemetry',
          icon: icon('interaction'),
        },
        {
          key: 'ai:personality',
          href: '/ai/personality',
          label: 'Personality',
          icon: icon('interaction'),
        },
        {
          key: 'ai:privacy',
          href: '/ai/privacy',
          label: 'Privacy & Safety',
          icon: icon('interaction'),
        },
        {
          key: 'ai:providers',
          href: '/ai/providers',
          label: 'Providers',
          icon: icon('interaction'),
        },
        {
          key: 'ai:knowledge',
          href: '/ai/knowledge',
          label: 'Knowledge & RAG',
          icon: icon('interaction'),
        },
        {
          key: 'ai:testing',
          href: '/ai/testing',
          label: 'Testing & Compare',
          icon: icon('interaction'),
        },
        {
          key: 'ai:audit',
          href: '/ai/audit',
          label: 'Audit',
          icon: icon('interaction'),
        },
      ],
    },
    {
      key: 'plugins',
      href: '/plugins',
      label: 'Plugins',
      icon: icon('plugin'),
      children: [
        {
          key: 'plugins',
          href: '/plugins',
          label: 'Overview',
          icon: icon('plugin'),
        },
        // A plugin whose page lives elsewhere in the nav is NOT listed again here
        // (CCB-S5-024). The knowledge base is a plugin because that is how it inherited the
        // per-bot mechanism; an operator looks for it under AI Control, and two entries
        // pointing at one page is the console following the implementation instead of the
        // use. It still appears on the Plugins LIST, with its switch, linking here.
        ...dedupeByAdminPath(listPlugins())
          .filter((plugin) => plugin.livesUnderNav === undefined)
          .map((plugin) => {
            const sub = PLUGIN_SUB_PAGES[plugin.id];
            return {
              key: `plugin:${plugin.id}`,
              href: plugin.adminPath,
              label: plugin.name,
              icon: icon('plugin'),
              ...(sub
                ? {
                    children: sub.map((page) => ({
                      key: `${plugin.id}:${page.key}`,
                      href: page.href,
                      label: page.label,
                      icon: icon('plugin'),
                    })),
                  }
                : {}),
            };
          }),
      ],
    },
    {
      key: 'system',
      href: '/settings',
      label: 'System',
      icon: icon('settings'),
      children: [
        {
          key: 'settings',
          href: '/settings',
          label: 'Settings',
          icon: icon('settings'),
        },
        {
          key: 'security',
          href: '/security',
          label: 'Security',
          icon: icon('shield'),
        },
        {
          key: 'embeds',
          href: '/embeds',
          label: 'Embeds',
          icon: icon('embed'),
        },
        {
          key: 'backups',
          href: '/backup',
          label: 'Backups',
          icon: icon('shield'),
        },
      ],
    },
  ]);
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
  const pruneTimer = setInterval(() => void sweeper.prune().catch(() => undefined), 30 * 60 * 1000);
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
