/**
 * Authentication routes (Addendum 4): passkey-first login page, WebAuthn
 * ceremonies (login / register / step-up), the admin-toggleable Argon2id
 * break-glass path (optional TOTP), logout. All security events are audited.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { AdminContext } from '../server.js';
import { PasswordLine, signInKey, verifyCredentials, verifyTotp } from '../auth.js';
import { writeAudit } from '../../db/audit.js';
import { countCredentials, getTotp } from '../../db/webauthn.js';
import { html, page, wordmark, type SafeHtml } from '../html.js';
import { clearSessionCookie, knownBrowser, setKnownBrowser, setSessionCookie, type AuthMethod } from '../session.js';
import {
  buildAuthenticationOptions,
  buildRegistrationOptions,
  completeAuthentication,
  completeRegistration,
} from './webauthn.js';
import { alertSecurityEvent } from './alert.js';

/** How long a passkey step-up stays valid for sensitive actions. */
export const STEP_UP_WINDOW_MS = 5 * 60 * 1000;

const WA_COOKIE = '__Host-cinderella_wa';
const LOGIN_CSRF_COOKIE = '__Host-cinderella_login_csrf';

function setChallengeCookie(reply: FastifyReply, id: string): void {
  reply.setCookie(WA_COOKIE, id, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    signed: true,
    maxAge: 300,
  });
}

function readChallengeCookie(req: FastifyRequest): string | null {
  const raw = req.cookies[WA_COOKIE];
  if (!raw) return null;
  const u = req.unsignCookie(raw);
  return u.valid && u.value ? u.value : null;
}

function setFreshLoginToken(reply: FastifyReply): string {
  const token = randomBytes(32).toString('hex');
  reply.setCookie(LOGIN_CSRF_COOKIE, token, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    signed: true,
    maxAge: 600,
  });
  return token;
}

function absoluteMaxMs(ctx: AdminContext): number {
  return ctx.security.get().session.absoluteMaxHours * 3600000;
}

function loginPage(ctx: AdminContext, csrfToken: string, error?: string): string {
  const breakGlass = ctx.security.get().breakGlass.enabled;
  const totpRequired = ctx.security.get().breakGlass.totpRequired;
  const body: SafeHtml = html`
    <div class="lg">
      <div class="brand">
        ${wordmark()}
        <span class="brand-sub">Admin Panel, sign in</span>
      </div>
      <div class="lg-b">
        ${error ? html`<div class="nb nb-warn" role="alert"><span class="nbt"><span class="dot" aria-hidden="true"></span><span>${error}</span></span></div>` : html``}
        <!-- Passkey status/errors are shown here by /assets/auth.js (CSP: no inline JS). -->
        <div id="passkey-status" class="hidden nb nb-warn" role="alert"></div>

        <button id="passkey-login" type="button" class="bt b1">Sign in with a passkey</button>
        <p class="mut sm" style="margin:0">Use your device biometric, PIN, or a security key.</p>
      </div>

      ${
        breakGlass
          ? html`
              <details>
                <summary>Break-glass: sign in with password</summary>
                <form method="post" action="/login" class="lg-b">
                  <input type="hidden" name="_csrf" value="${csrfToken}" />
                  <input name="username" autocomplete="username" placeholder="Username" aria-label="Username" required />
                  <input
                    name="password"
                    type="password"
                    autocomplete="current-password"
                    placeholder="Password"
                    aria-label="Password"
                    required
                  />
                  ${
                    totpRequired
                      ? html`<input
                          name="totp"
                          inputmode="numeric"
                          autocomplete="one-time-code"
                          placeholder="6-digit code"
                          aria-label="6-digit code"
                        />`
                      : html``
                  }
                  <button type="submit" class="bt b2">Sign in with password</button>
                </form>
              </details>
            `
          : html``
      }
    </div>
    <script src="/assets/webauthn-browser.js"></script>
    <script src="/assets/auth.js"></script>
  `;
  return page({ title: 'Sign in', body, chrome: false });
}

async function startSession(
  ctx: AdminContext,
  reply: FastifyReply,
  req: FastifyRequest,
  username: string,
  method: AuthMethod,
): Promise<void> {
  const { id } = await ctx.sessions.create(username, method);
  if (ctx.security.get().session.concurrent === 'single') {
    await ctx.sessions.destroyOthers(id);
  }
  setSessionCookie(reply, id, absoluteMaxMs(ctx));
  setKnownBrowser(req, reply);
  await writeAudit(ctx.db, username, 'auth.login', `method:${method}`, { ip: req.ip });
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AdminContext): void {
  const { db, adminCfg, security } = ctx;
  const passwords = new PasswordLine();

  // --- Login page ---
  app.get('/login', async (req, reply) => {
    if (req.session) return reply.redirect('/home');
    reply.type('text/html');
    // Reuse an existing valid login-CSRF token rather than always minting a new
    // one. Otherwise a concurrent/background GET /login — e.g. the browser's
    // /favicon.ico fetch, which the auth guard 302s here — would rotate the
    // cookie out from under the already-rendered form, so the eventual submit
    // fails with "Session expired". (The token stays per-browser, HttpOnly,
    // signed — reuse does not weaken the double-submit guarantee.)
    const existing = req.cookies[LOGIN_CSRF_COOKIE];
    const unsigned = existing ? req.unsignCookie(existing) : { valid: false as const, value: null };
    const token = unsigned.valid && unsigned.value ? unsigned.value : setFreshLoginToken(reply);
    return loginPage(ctx, token);
  });

  // --- WebAuthn: login ceremony (usernameless, discoverable) ---
  app.post('/webauthn/login/options', async (_req, reply) => {
    const options = await buildAuthenticationOptions(adminCfg, security.get());
    setChallengeCookie(reply, ctx.challenges.put(options.challenge, 'login'));
    return options;
  });

  app.post<{ Body: unknown }>('/webauthn/login/verify', async (req, reply) => {
    const client = signInKey('passkey', req.ip, knownBrowser(req));
    if (ctx.loginLimiter.isLocked(client)) {
      return reply.code(429).send({ error: 'Too many attempts. Try again later.' });
    }
    const challengeId = readChallengeCookie(req);
    const challenge = challengeId ? ctx.challenges.take(challengeId, 'login') : null;
    if (!challenge) return reply.code(400).send({ error: 'challenge expired — reload and retry' });
    reply.clearCookie(WA_COOKIE, { path: '/', secure: true });

    const result = await completeAuthentication(
      db,
      adminCfg,
      security.get(),
      challenge,
      req.body as AuthenticationResponseJSON,
    );
    if (!result.ok) {
      ctx.loginLimiter.recordFailure(client);
      await writeAudit(db, adminCfg.adminUsername, 'auth.login_failed', `method:passkey`, {
        ip: req.ip,
        reason: result.reason,
      });
      if (result.reason === 'counter-regression') {
        await alertSecurityEvent(security.get(), 'passkey.counter_regression', {
          ip: req.ip,
        });
        return reply.code(403).send({ error: 'This passkey was locked (security anomaly).' });
      }
      if (result.reason === 'locked') {
        return reply.code(403).send({ error: 'This passkey is locked.' });
      }
      return reply.code(401).send({ error: 'Passkey verification failed.' });
    }
    ctx.loginLimiter.recordSuccess(client);
    await startSession(ctx, reply, req, adminCfg.adminUsername, 'passkey');
    return reply.send({ ok: true, redirect: '/home' });
  });

  // --- Break-glass password path (gated by settings) ---
  app.post('/login', async (req, reply) => {
    reply.type('text/html');
    const known = knownBrowser(req);
    const client = signInKey('password', req.ip, known);
    const bg = security.get().breakGlass;

    if (!bg.enabled) {
      reply.code(403);
      return loginPage(
        ctx,
        setFreshLoginToken(reply),
        'The password path is disabled. Use a passkey.',
      );
    }
    if (ctx.loginLimiter.isLocked(client)) {
      reply.code(429);
      return loginPage(ctx, setFreshLoginToken(reply), 'Too many attempts. Try again later.');
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const username = typeof body['username'] === 'string' ? body['username'] : '';
    const password = typeof body['password'] === 'string' ? body['password'] : '';
    const totp = typeof body['totp'] === 'string' ? body['totp'] : '';
    const formToken = typeof body['_csrf'] === 'string' ? body['_csrf'] : '';

    const cookieRaw = req.cookies[LOGIN_CSRF_COOKIE];
    const unsigned = cookieRaw
      ? req.unsignCookie(cookieRaw)
      : { valid: false as const, value: null };
    const cookieToken = unsigned.valid && unsigned.value ? unsigned.value : '';
    const tokenOk =
      formToken.length > 0 &&
      cookieToken.length === formToken.length &&
      timingSafeEqual(Buffer.from(formToken), Buffer.from(cookieToken));
    if (!tokenOk) {
      reply.code(403);
      return loginPage(ctx, setFreshLoginToken(reply), 'Session expired. Please try again.');
    }

    const checked = await passwords.run(known !== null, () => verifyCredentials(adminCfg, username, password));
    if (checked === null) {
      reply.code(429);
      return loginPage(
        ctx,
        setFreshLoginToken(reply),
        'Too many people are signing in just now. Try again in a moment, or use a passkey.',
      );
    }
    const ok = checked;
    let totpOk = true;
    if (ok && bg.totpRequired) {
      const t = await getTotp(db);
      totpOk = Boolean(t?.enabled) && verifyTotp(t?.secret ?? '', totp);
    }

    if (!ok || !totpOk) {
      const locked = ctx.loginLimiter.recordFailure(client);
      await writeAudit(
        db,
        // Never what was typed: it is a stranger's text, or a password in the wrong field.
        username === adminCfg.adminUsername ? username : 'an unknown name',
        'auth.login_failed',
        'method:password',
        {
          ip: req.ip,
          totp: bg.totpRequired ? totpOk : undefined,
        },
      );
      if (locked) await alertSecurityEvent(security.get(), 'auth.lockout', { ip: req.ip });
      reply.code(401);
      const msg =
        ok && !totpOk ? 'Invalid or missing authentication code.' : 'Invalid credentials.';
      return loginPage(ctx, setFreshLoginToken(reply), msg);
    }

    ctx.loginLimiter.recordSuccess(client);
    reply.clearCookie(LOGIN_CSRF_COOKIE, { path: '/', secure: true });
    await startSession(ctx, reply, req, username, 'password');
    return reply.redirect('/home');
  });

  app.post('/logout', async (req, reply) => {
    if (req.session) await ctx.sessions.destroy(req.session.sessionId);
    clearSessionCookie(reply);
    return reply.redirect('/login');
  });

  // --- WebAuthn: register a new passkey (authenticated) ---
  app.post<{ Body: { name?: string } }>('/webauthn/register/options', async (req, reply) => {
    const options = await buildRegistrationOptions(db, adminCfg, security.get());
    setChallengeCookie(reply, ctx.challenges.put(options.challenge, 'register'));
    return options;
  });

  app.post<{ Body: { response?: RegistrationResponseJSON; name?: string } }>(
    '/webauthn/register/verify',
    async (req, reply) => {
      const challengeId = readChallengeCookie(req);
      const challenge = challengeId ? ctx.challenges.take(challengeId, 'register') : null;
      if (!challenge) return reply.code(400).send({ error: 'challenge expired — retry' });
      reply.clearCookie(WA_COOKIE, { path: '/', secure: true });
      const body = req.body ?? {};
      if (!body.response) return reply.code(400).send({ error: 'missing response' });
      const result = await completeRegistration(
        db,
        adminCfg,
        security.get(),
        challenge,
        body.response,
        body.name ?? 'passkey',
        req.session?.username ?? adminCfg.adminUsername,
      );
      if (!result.ok) return reply.code(400).send({ error: result.error ?? 'registration failed' });
      // Registering counts as a fresh step-up.
      if (req.session) await ctx.sessions.markStepUp(req.session.sessionId);
      return reply.send({ ok: true });
    },
  );

  // --- WebAuthn: step-up re-verification (authenticated) ---
  app.post('/webauthn/stepup/options', async (_req, reply) => {
    const options = await buildAuthenticationOptions(adminCfg, security.get());
    setChallengeCookie(reply, ctx.challenges.put(options.challenge, 'login'));
    return options;
  });

  app.post<{ Body: unknown }>('/webauthn/stepup/verify', async (req, reply) => {
    if (!req.session) return reply.code(401).send({ error: 'unauthorized' });
    const challengeId = readChallengeCookie(req);
    const challenge = challengeId ? ctx.challenges.take(challengeId, 'login') : null;
    if (!challenge) return reply.code(400).send({ error: 'challenge expired — retry' });
    reply.clearCookie(WA_COOKIE, { path: '/', secure: true });
    const result = await completeAuthentication(
      db,
      adminCfg,
      security.get(),
      challenge,
      req.body as AuthenticationResponseJSON,
    );
    if (!result.ok) return reply.code(401).send({ error: 'step-up failed' });
    await ctx.sessions.markStepUp(req.session.sessionId);
    await writeAudit(db, req.session.username, 'auth.stepup', 'passkey', { ip: req.ip });
    return reply.send({ ok: true });
  });

  // Expose a tiny bootstrap hint endpoint the login page uses (no secrets).
  app.get('/webauthn/state', async () => {
    return {
      credentials: await countCredentials(db),
      breakGlass: security.get().breakGlass.enabled,
    };
  });
}
