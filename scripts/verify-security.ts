/**
 * Addendum 4 verification harness — passkeys + max-security controls.
 *
 * Boots the REAL server + views against PGlite and exercises the parts that are
 * testable without a physical authenticator: WebAuthn ceremony endpoints, every
 * A4.5 control (persist + audit + enforced behaviour), break-glass gating,
 * rate-limit + lockout, IP access, configurable headers, TOTP, counter-regression
 * detection + lock, session lifetime, and concurrent-session policy.
 *
 * The full passkey crypto ceremony (register/login from a real biometric device)
 * is verified live on the deployed host by the operator.
 *
 *   npx tsx scripts/verify-security.ts
 */

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import argon2 from 'argon2';
import { authenticator } from 'otplib';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { SessionStore, readSession } from '../src/web/session.js';
import { completeAuthentication, isCounterRegression } from '../src/web/security/webauthn.js';
import {
  countCredentials,
  getCredentialById,
  insertCredential,
  lockCredential,
} from '../src/db/webauthn.js';
import type { Queryable } from '../src/db/pool.js';
import type { AdminConfig, Config } from '../src/config.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? ` — ${detail}` : ''}`);
}
function cookieOf(sc: string | string[] | undefined, name: string): string | null {
  const arr = sc === undefined ? [] : Array.isArray(sc) ? sc : [sc];
  for (const c of arr) if (c.startsWith(`${name}=`)) return c.split(';')[0] ?? null;
  return null;
}

const PASSWORD = 'correct-horse-battery-staple';

/** Where the Security page is READ since CCB-S6-035. Its forms still post to /security. */
const SECURITY_PAGE = '/system/security';

/** The opening tag of the form with this id, or of the form a hidden section field names. */
function formTag(body: string, id: string): string {
  return new RegExp(`<form\\b[^>]*\\sid="${id}"[^>]*>`).exec(body)?.[0] ?? '';
}

async function main(): Promise<void> {
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const res = await pg.query(text, values ? [...values] : undefined);
      return {
        rows: res.rows as never[],
        rowCount: (res.affectedRows ?? res.rows.length) as number,
      };
    },
  };
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);

  const adminCfg: AdminConfig = {
    adminPort: 0,
    adminUsername: 'operator',
    adminPasswordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
    sessionSecret: 'z'.repeat(48),
    publicOrigin: 'https://cinderella.example.org',
    rpId: 'cinderella.example.org',
    webauthnOrigin: 'https://cinderella.example.org',
    rpName: 'Cinderella Admin',
  };
  const cfg: Config = {
    botDisplayName: 'Cinderella',
    simplexDbPrefix: './x',
    simplexFilesFolder: './f',
    groupName: '',
    mediaRoot: process.cwd(),
    avatarPath: '',
    databaseUrl: 'postgres://cinderella:pw@127.0.0.1:5432/cinderella',
    logLevel: 'info',
  };
  const settings = await SettingsService.load(db, 'info');
  const security = await SecurityService.load(db);

  registerNav();
  const app = buildServer({
    db,
    adminCfg,
    cfg,
    settings,
    security,
    mediaRoot: process.cwd(),
    avatarPath: '',
    registerViews: registerAdminViews,
  });
  await app.ready();

  // Break-glass password login (enabled by default for bootstrap).
  async function login(): Promise<string> {
    const lp = await app.inject({ method: 'GET', url: '/login' });
    const token = /name="_csrf" value="([a-f0-9]{64})"/.exec(lp.body)?.[1] ?? '';
    const cp = cookieOf(lp.headers['set-cookie'], '__Host-cinderella_login_csrf') ?? '';
    const res = await app.inject({
      method: 'POST',
      url: '/login',
      payload: { username: 'operator', password: PASSWORD, _csrf: token },
      headers: { cookie: cp },
    });
    return cookieOf(res.headers['set-cookie'], '__Host-cinderella_session') ?? '';
  }

  let session = await login();
  check('break-glass password login works by default (bootstrap)', session !== '');
  const authed = { cookie: session };

  // --- Regression (premature-logout hotfix): sessions persist across a restart ---
  {
    const persisted = (
      await pg.query<{ n: number }>('SELECT count(*)::int AS n FROM admin_sessions')
    ).rows[0]?.n;
    check('session is persisted in admin_sessions (not in-memory)', (persisted ?? 0) >= 1);
    // Simulate a `systemctl restart`: a brand-new server on the SAME database.
    const app2 = buildServer({
      db,
      adminCfg,
      cfg,
      settings,
      security,
      mediaRoot: process.cwd(),
      avatarPath: '',
      registerViews: registerAdminViews,
    });
    await app2.ready();
    const afterRestart = await app2.inject({ method: 'GET', url: '/home', headers: authed });
    check(
      'session survives a simulated restart (new server instance, same DB)',
      afterRestart.statusCode === 200,
      `status=${afterRestart.statusCode}`,
    );
    // A fresh SessionStore (as a new process would build) still resolves it.
    const store2 = new SessionStore(db, () => ({ idleMs: 3600_000, absoluteMs: 86_400_000 }));
    const sid = (await pg.query<{ id: string }>('SELECT id FROM admin_sessions LIMIT 1')).rows[0]
      ?.id;
    check(
      'a new SessionStore reads the persisted session',
      sid !== undefined && (await store2.get(sid)) !== null,
    );
    await app2.close();
    void readSession; // (readSession is covered via the inject path above)
  }

  // --- Regression (login "Session expired" hotfix): a background 2nd GET /login
  // (e.g. the browser's favicon fetch, 302'd here) must NOT rotate the login-CSRF
  // cookie out from under the rendered form. ---
  {
    const g1 = await app.inject({ method: 'GET', url: '/login' });
    const tokA = /name="_csrf" value="([a-f0-9]{64})"/.exec(g1.body)?.[1] ?? '';
    const cookie1 = cookieOf(g1.headers['set-cookie'], '__Host-cinderella_login_csrf') ?? '';
    const g2 = await app.inject({ method: 'GET', url: '/login', headers: { cookie: cookie1 } });
    check(
      '2nd GET /login does NOT rotate the login-CSRF cookie',
      cookieOf(g2.headers['set-cookie'], '__Host-cinderella_login_csrf') === null,
    );
    const post = await app.inject({
      method: 'POST',
      url: '/login',
      payload: { username: 'operator', password: PASSWORD, _csrf: tokA },
      headers: { cookie: cookie1 },
    });
    check(
      'login succeeds after a background 2nd GET /login (no "Session expired")',
      post.statusCode === 302,
      `status=${post.statusCode}`,
    );
    const fav = await app.inject({ method: 'GET', url: '/favicon.ico' });
    check('favicon is a picture (no 302 to /login) and sets no cookie', fav.statusCode === 200 && fav.headers['content-type'] === 'image/x-icon' && fav.headers['set-cookie'] === undefined);
  }
  async function csrf(): Promise<string> {
    const p = await app.inject({ method: 'GET', url: SECURITY_PAGE, headers: authed });
    return /data-csrf="([a-f0-9]{64})"/.exec(p.body)?.[1] ?? '';
  }
  async function saveSection(fields: Record<string, string>): Promise<number> {
    const token = await csrf();
    const res = await app.inject({
      method: 'POST',
      url: '/security',
      payload: { _csrf: token, ...fields },
      headers: authed,
    });
    return res.statusCode;
  }

  // --- 0) The Security page at its new address (CCB-S6-035) ---
  //
  // The page moved and was rebuilt in sections. What it guards did not: these hold the new
  // page to every form, every field and every hook the old one had, and to the warnings a
  // lock-out needs. They are stated against the page as a browser gets it.
  {
    const old = await app.inject({ method: 'GET', url: '/security?saved=1', headers: authed });
    check(
      'the old address /security leads to the new page and carries its query',
      old.statusCode === 302 && old.headers.location === `${SECURITY_PAGE}?saved=1`,
      `status=${old.statusCode} location=${String(old.headers.location)}`,
    );
    const stranger = await app.inject({ method: 'GET', url: SECURITY_PAGE });
    check(
      'the new address is unreachable without a session (302 to /login)',
      stranger.statusCode === 302 && stranger.headers.location === '/login',
    );
    const strangerOld = await app.inject({ method: 'GET', url: '/security' });
    check(
      'the old address tells a stranger nothing either (302 to /login, not to the new page)',
      strangerOld.statusCode === 302 && strangerOld.headers.location === '/login',
    );

    const pageRes = await app.inject({ method: 'GET', url: SECURITY_PAGE, headers: authed });
    const body = pageRes.body;
    check('the Security page renders at its new address', pageRes.statusCode === 200);

    // Every form of the old page: the same address, the same discriminator, every field.
    // A control may stand outside its form and name it with the form attribute; both count.
    const forms = [...body.matchAll(/<form\b[^>]*>[\s\S]*?<\/form\s*>/g)].map((m) => m[0]);
    const open = (form: string): string => /^<form\b[^>]*>/.exec(form)?.[0] ?? '';
    const settingsForm = (sectionName: string): string =>
      forms.find(
        (form) =>
          /\saction="\/security"/.test(open(form)) &&
          form.includes(`name="section" value="${sectionName}"`),
      ) ?? '';
    const fieldOf = (form: string, name: string): boolean => {
      if (form === '') return false;
      if (new RegExp(`<(input|select|textarea)\\b[^>]*\\sname="${name}"`).test(form)) return true;
      const id = /\sid="([^"]+)"/.exec(open(form))?.[1];
      if (!id) return false;
      return [...body.matchAll(/<(input|select|textarea)\b[^>]*>/g)].some(
        (m) => m[0].includes(`name="${name}"`) && m[0].includes(`form="${id}"`),
      );
    };
    const WANTED: Record<string, string[]> = {
      passkey: ['userVerification', 'residentKey', 'attestation', 'allowedAaguids'],
      breakglass: ['enabled', 'totpRequired'],
      session: ['idleTimeoutMinutes', 'absoluteMaxHours', 'concurrent', 'stepUpForSensitive'],
      ratelimit: ['loginMaxAttempts', 'loginWindowMinutes', 'lockoutMinutes', 'globalPerMinute'],
      ipaccess: ['mode', 'list'],
      headers: [
        'csp',
        'hstsMaxAge',
        'hstsIncludeSubdomains',
        'hstsPreload',
        'referrerPolicy',
        'permissionsPolicy',
      ],
      alerting: ['webhookUrl'],
      'headers-reset': [],
    };
    const missing: string[] = [];
    for (const [sectionName, fields] of Object.entries(WANTED)) {
      const form = settingsForm(sectionName);
      if (form === '') missing.push(`form section=${sectionName}`);
      for (const name of fields) if (!fieldOf(form, name)) missing.push(`${sectionName}.${name}`);
    }
    check(
      'every form of the old page but the hashing numbers is offered: eight kinds of request, every field',
      missing.length === 0,
      missing.join(', '),
    );
    // The three Argon2 numbers have no control any more: nothing reads them, and a control
    // with nothing behind it is not shipped. The page states the fact instead. That the
    // handler still accepts the section is driven in 9b below.
    check(
      'the hashing numbers are gone from the page: no field, no form, no section',
      ['memoryCostKiB', 'timeCost', 'parallelism'].every((name) => !body.includes(`name="${name}"`)) &&
        !body.includes('name="section" value="argon2"') &&
        !body.includes('id="hashing"') &&
        settingsForm('argon2') === '',
    );
    check(
      'and "Fixed, not settings" says how the password is kept',
      /id="fixed"[\s\S]*?How the password is kept[\s\S]*?As an Argon2id hash[\s\S]*?written\s+into the hash itself[\s\S]*?scripts\/hash-password\.ts/.test(
        body,
      ),
    );
    // Positive control: the same lookup must be able to miss.
    check(
      'and that lookup can fail (a field that does not exist is reported missing)',
      !fieldOf(settingsForm('session'), 'noSuchField') && settingsForm('no-such-section') === '',
    );
    check(
      'a field is not offered twice: each setting stands in ONE form',
      Object.values(WANTED)
        .flat()
        .every((name) => (body.match(new RegExp(`\\sname="${name}"`, 'g')) ?? []).length === 1),
    );
    check(
      'every POST form on the page carries the CSRF token',
      forms.filter((form) => /\smethod="post"/.test(open(form))).length > 0 &&
        forms
          .filter((form) => /\smethod="post"/.test(open(form)))
          .every((form) => /name="_csrf" value="[a-f0-9]{64}"/.test(form)),
    );
    check(
      'the actions keep their addresses: sign out the others, set up the authenticator app',
      forms.some((form) => /\saction="\/security\/logout-others"/.test(open(form))) &&
        forms.some((form) => /\saction="\/security\/totp\/enroll"/.test(open(form))),
    );
    check(
      'the hooks of the passkey script are all there, once each',
      ['id="register-passkey"', 'id="passkey-name"', 'id="security-status"'].every(
        (hook) => body.split(hook).length === 2,
      ),
    );
    // One `section=` is one form. A settings form (one the save bar sends) holds every one
    // of its fields itself and its own button for use without a script, and no control that
    // belongs to another form stands inside it under a name the handler reads.
    const saveForms = forms.filter((form) => /\sdata-save[\s>=]/.test(open(form)));
    check(
      'the save bar sends seven settings forms, each with its own button for use without a script',
      saveForms.length === 7 && saveForms.every((form) => /<button\b[^>]*type="submit"(?![^>]*\sform=)/.test(form)),
      String(saveForms.length),
    );
    const NAMES = Object.values(WANTED).flat();
    check(
      'no setting stands inside one settings form while belonging to another',
      saveForms.every((form) =>
        [...form.matchAll(/<(input|select|textarea)\b[^>]*>/g)].every(
          (m) => !/\sform="/.test(m[0]) || !NAMES.some((name) => m[0].includes(`name="${name}"`)),
        ),
      ),
    );
    check(
      'a form that is an action is never sent by the save bar',
      forms
        .filter((form) => /\saction="\/security\/|headers-reset/.test(form))
        .every((form) => !/\sdata-save[\s>=]/.test(open(form))) &&
        forms.filter((form) => /\saction="\/security\/|headers-reset/.test(form)).length >= 3,
    );
    check(
      'the page loads the passkey script and no inline script',
      /src="\/assets\/auth\.js(\?v=[0-9a-f]+)?"/.test(body) && !/<script(?![^>]*\ssrc=)[^>]*>/.test(body),
    );
    check('no inline event handler anywhere on the page', !/\son[a-z]+="/.test(body));

    // The lock-out warnings. No passkey exists at this point of the run.
    check(
      'with no passkey, the password switch says beside it why it cannot be switched off',
      /id="password-sign-in"[\s\S]*?data-blocked[\s\S]*?<\/div>/.test(body) &&
        body.includes('href="#add-passkey"'),
    );
    check(
      'access by address says in amber that a rule can shut the operator out, and shows their address',
      /id="access-mode"[\s\S]{0,900}class="rwn"/.test(body) && /id="your-address"/.test(body),
    );
    check(
      'the page policy says in amber that it can leave the page unusable',
      /id="page-policy"[\s\S]{0,900}class="rwn"/.test(body),
    );
    check(
      'the shipped defaults come from the settings module (the page marks nothing as changed yet)',
      !/ data-changed/.test(body),
    );

    // Only the picture the enrol step made is ever put into the page.
    const forged = await app.inject({
      method: 'GET',
      url: `${SECURITY_PAGE}?totp=${encodeURIComponent('https://evil.example/x.png')}`,
      headers: authed,
    });
    check(
      'a ?totp= that is not the generated picture is not rendered',
      forged.statusCode === 200 && !forged.body.includes('evil.example') && !forged.body.includes('id="totp-confirm"'),
    );
  }

  // --- 1) Login page is passkey-first ---
  const loginPage = await app.inject({ method: 'GET', url: '/login' });
  check(
    'login page offers passkeys + break-glass',
    loginPage.body.includes('Sign in with a passkey') &&
      loginPage.body.includes('Break-glass') &&
      loginPage.body.includes('/assets/webauthn-browser.js'),
  );

  // --- 2) WebAuthn login-options endpoint (no auth needed) ---
  const opt = await app.inject({ method: 'POST', url: '/webauthn/login/options', payload: {} });
  const optJson = opt.json() as { challenge?: string; rpId?: string; allowCredentials?: unknown[] };
  check(
    'webauthn login options returns a challenge + rpId + usernameless allowCredentials',
    opt.statusCode === 200 &&
      typeof optJson.challenge === 'string' &&
      optJson.rpId === 'cinderella.example.org' &&
      Array.isArray(optJson.allowCredentials) &&
      optJson.allowCredentials.length === 0,
  );
  check(
    'webauthn login options sets a signed challenge cookie',
    cookieOf(opt.headers['set-cookie'], '__Host-cinderella_wa') !== null,
  );

  // --- 3) Security settings persist + audit (a representative sample) ---
  check(
    'save passkey policy',
    (await saveSection({
      section: 'passkey',
      userVerification: 'required',
      residentKey: 'required',
      attestation: 'direct',
      allowedAaguids: '00000000-0000-0000-0000-000000000000',
    })) === 302,
  );
  check(
    'save session policy',
    (await saveSection({
      section: 'session',
      idleTimeoutMinutes: '30',
      absoluteMaxHours: '8',
      concurrent: 'single',
    })) === 302,
  );
  check(
    'save rate limit',
    (await saveSection({
      section: 'ratelimit',
      loginMaxAttempts: '3',
      loginWindowMinutes: '15',
      lockoutMinutes: '15',
      globalPerMinute: '0',
    })) === 302,
  );
  const stored = (
    await pg.query<{ value: unknown }>(`SELECT value FROM settings WHERE key='security'`)
  ).rows[0]?.value as {
    passkey: { attestation: string; allowedAaguids: string[] };
    session: { concurrent: string; stepUpForSensitive: boolean; idleTimeoutMinutes: number };
    rateLimit: { loginMaxAttempts: number };
  };
  check(
    'security settings persisted with normalized values',
    stored.passkey.attestation === 'direct' &&
      stored.passkey.allowedAaguids.length === 1 &&
      stored.session.concurrent === 'single' &&
      stored.session.idleTimeoutMinutes === 30 &&
      stored.rateLimit.loginMaxAttempts === 3,
    JSON.stringify(stored.rateLimit),
  );
  const secAudit = (
    await pg.query<{ n: string }>(`SELECT count(*) n FROM audit_log WHERE action='security.update'`)
  ).rows[0];
  check('each security change wrote an audit entry', Number(secAudit?.n ?? 0) >= 3);

  // --- 4) Configurable headers actually apply ---
  const cspProbe = "default-src 'self'; img-src 'self'; script-src 'self'";
  await saveSection({
    section: 'headers',
    csp: cspProbe,
    hstsMaxAge: '31536000',
    referrerPolicy: 'no-referrer',
    permissionsPolicy: 'geolocation=()',
    hstsIncludeSubdomains: 'on',
    hstsPreload: 'on',
  });
  const hdrs = await app.inject({ method: 'GET', url: SECURITY_PAGE, headers: authed });
  check(
    'edited CSP is emitted on responses',
    hdrs.headers['content-security-policy'] === cspProbe,
    String(hdrs.headers['content-security-policy']),
  );
  check(
    'HSTS reflects settings (includeSubDomains + preload)',
    String(hdrs.headers['strict-transport-security']).includes('max-age=31536000') &&
      String(hdrs.headers['strict-transport-security']).includes('includeSubDomains') &&
      String(hdrs.headers['strict-transport-security']).includes('preload'),
  );
  check(
    'a changed page policy is marked as changed on the page, and the reset is offered',
    /id="page-policy"[^>]*data-changed/.test(hdrs.body) &&
      formTag(hdrs.body, 'csp-reset').includes('action="/security"') &&
      /<form[^>]*id="csp-reset"[^>]*>[\s\S]*?name="section" value="headers-reset"[\s\S]*?<\/form>/.test(hdrs.body),
  );
  // Reset CSP to secure default via the reset control.
  const rtoken = await csrf();
  await app.inject({
    method: 'POST',
    url: '/security',
    payload: { _csrf: rtoken, section: 'headers-reset' },
    headers: authed,
  });
  const afterReset = await app.inject({ method: 'GET', url: SECURITY_PAGE, headers: authed });
  check(
    'reset restores the strict default CSP',
    String(afterReset.headers['content-security-policy']).includes("frame-ancestors 'none'"),
  );

  // --- 5) Rate limit + lockout demonstrably fire (password path) ---
  await saveSection({
    section: 'ratelimit',
    loginMaxAttempts: '3',
    loginWindowMinutes: '15',
    lockoutMinutes: '15',
    globalPerMinute: '0',
  });
  async function badLogin(ip: string): Promise<number> {
    const lp = await app.inject({ method: 'GET', url: '/login', remoteAddress: ip });
    const t = /name="_csrf" value="([a-f0-9]{64})"/.exec(lp.body)?.[1] ?? '';
    const cp = cookieOf(lp.headers['set-cookie'], '__Host-cinderella_login_csrf') ?? '';
    const r = await app.inject({
      method: 'POST',
      url: '/login',
      payload: { username: 'operator', password: 'wrong', _csrf: t },
      headers: { cookie: cp },
      remoteAddress: ip,
    });
    return r.statusCode;
  }
  let lockoutFired = false;
  for (let i = 0; i < 5; i++) {
    if ((await badLogin('198.51.100.42')) === 429) {
      lockoutFired = true;
      break;
    }
  }
  check('configured lockout fires after loginMaxAttempts (429)', lockoutFired);

  // --- 6) Break-glass gating ---
  // Cannot disable break-glass while zero passkeys exist.
  const disallowed = await app.inject({
    method: 'POST',
    url: '/security',
    payload: { _csrf: await csrf(), section: 'breakglass' }, // enabled unchecked => disable
    headers: authed,
  });
  check(
    'refuses to disable break-glass with no passkeys (avoids lockout)',
    disallowed.statusCode === 302 &&
      String(disallowed.headers.location).startsWith(`${SECURITY_PAGE}?error=`),
    String(disallowed.headers.location),
  );
  check(
    'break-glass still enabled after refused disable',
    security.get().breakGlass.enabled === true,
  );

  // Register a fake credential so disabling is permitted, then disable + verify password refused.
  await insertCredential(db, {
    credentialId: 'fake-cred-1',
    publicKey: new Uint8Array([1, 2, 3]),
    counter: 5,
    transports: ['internal'],
    aaguid: '00000000-0000-0000-0000-000000000000',
    name: 'test',
    backedUp: true,
    deviceType: 'multiDevice',
  });
  await saveSection({ section: 'breakglass' }); // disable (enabled unchecked, now allowed)
  check('break-glass disabled once a passkey exists', security.get().breakGlass.enabled === false);
  // A proper login attempt is refused with a "disabled" message (the break-glass
  // check precedes credential/CSRF checks).
  const lp2 = await app.inject({ method: 'GET', url: '/login' });
  const t2 = /name="_csrf" value="([a-f0-9]{64})"/.exec(lp2.body)?.[1] ?? '';
  const cp2 = cookieOf(lp2.headers['set-cookie'], '__Host-cinderella_login_csrf') ?? '';
  const pwWhenOff = await app.inject({
    method: 'POST',
    url: '/login',
    payload: { username: 'operator', password: PASSWORD, _csrf: t2 },
    headers: { cookie: cp2 },
  });
  check(
    'password path refused when break-glass disabled (403 + message)',
    pwWhenOff.statusCode === 403 && /disabled/i.test(pwWhenOff.body),
  );
  await saveSection({ section: 'breakglass', enabled: 'on' }); // re-enable for later steps

  // --- 7) Counter-regression detection + lock ---
  check('regression predicate: 5 -> 4 is a regression', isCounterRegression(5, 4) === true);
  check('regression predicate: 5 -> 6 is NOT a regression', isCounterRegression(5, 6) === false);
  check('regression predicate: 0 -> 0 is NOT a regression', isCounterRegression(0, 0) === false);
  const before = await countCredentials(db);
  await lockCredential(db, 'fake-cred-1');
  const locked = await getCredentialById(db, 'fake-cred-1');
  check('lockCredential marks the credential locked', locked?.locked === true);
  check(
    'locked credential is excluded from the active count',
    (await countCredentials(db)) === before - 1,
  );
  const authLocked = await completeAuthentication(db, adminCfg, security.get(), 'challenge', {
    id: 'fake-cred-1',
    rawId: 'fake-cred-1',
    response: {} as never,
    type: 'public-key',
    clientExtensionResults: {},
  } as never);
  check(
    'login with a locked credential is refused (reason=locked)',
    authLocked.ok === false && authLocked.reason === 'locked',
  );
  const authUnknown = await completeAuthentication(db, adminCfg, security.get(), 'challenge', {
    id: 'nope',
    rawId: 'nope',
    response: {} as never,
    type: 'public-key',
    clientExtensionResults: {},
  } as never);
  check(
    'login with an unknown credential is refused',
    authUnknown.ok === false && authUnknown.reason === 'unknown-credential',
  );

  // --- 8) TOTP enroll + enable + verify ---
  await saveSection({ section: 'breakglass', enabled: 'on', totpRequired: 'on' });
  const enroll = await app.inject({
    method: 'POST',
    url: '/security/totp/enroll',
    payload: { _csrf: await csrf() },
    headers: authed,
  });
  check(
    'TOTP enroll returns a QR data URL',
    enroll.statusCode === 302 && String(enroll.headers.location).startsWith(`${SECURITY_PAGE}?totp=`),
  );
  const qrPage = await app.inject({
    method: 'GET',
    url: String(enroll.headers.location).split('#')[0] ?? '',
    headers: authed,
  });
  check(
    'the page then shows the picture and the form that confirms the code',
    qrPage.statusCode === 200 &&
      /<img[^>]*src="data:image\/png;base64,/.test(qrPage.body) &&
      formTag(qrPage.body, 'totp-enable').includes('action="/security/totp/enable"') &&
      /<input[^>]*name="token"[^>]*form="totp-enable"|<input[^>]*form="totp-enable"[^>]*name="token"/.test(
        qrPage.body,
      ),
  );
  const wrongCode = await app.inject({
    method: 'POST',
    url: '/security/totp/enable',
    payload: { _csrf: await csrf(), token: '000000x' },
    headers: authed,
  });
  check(
    'a wrong TOTP code is refused, says so on the new page, and enables nothing',
    wrongCode.statusCode === 302 &&
      String(wrongCode.headers.location).startsWith(`${SECURITY_PAGE}?error=`) &&
      (
        await pg.query<{ enabled: boolean }>(`SELECT enabled FROM admin_totp WHERE id=TRUE`)
      ).rows[0]?.enabled === false,
  );
  const totpRow = (
    await pg.query<{ secret: string; enabled: boolean }>(
      `SELECT secret, enabled FROM admin_totp WHERE id=TRUE`,
    )
  ).rows[0];
  check(
    'TOTP secret stored, not yet enabled',
    Boolean(totpRow?.secret) && totpRow?.enabled === false,
  );
  const goodCode = authenticator.generate(totpRow!.secret);
  const enable = await app.inject({
    method: 'POST',
    url: '/security/totp/enable',
    payload: { _csrf: await csrf(), token: goodCode },
    headers: authed,
  });
  const totpRow2 = (
    await pg.query<{ enabled: boolean }>(`SELECT enabled FROM admin_totp WHERE id=TRUE`)
  ).rows[0];
  check(
    'valid TOTP code enables the second factor',
    enable.statusCode === 302 && totpRow2?.enabled === true,
  );
  check(
    'and each TOTP step wrote its audit entry',
    Number(
      (
        await pg.query<{ n: string }>(
          `SELECT count(*) n FROM audit_log WHERE action IN ('security.totp_enroll','security.totp_enable')`,
        )
      ).rows[0]?.n ?? 0,
    ) === 2,
  );
  await saveSection({ section: 'breakglass', enabled: 'on', totpRequired: 'off' }); // relax for other tests

  // --- 9) IP access control blocks ---
  await saveSection({ section: 'ipaccess', mode: 'allow', list: '10.0.0.0/8' });
  const blocked = await app.inject({
    method: 'GET',
    url: SECURITY_PAGE,
    headers: authed,
    remoteAddress: '203.0.113.5',
  });
  check('IP allowlist blocks a non-listed client (403)', blocked.statusCode === 403);
  const allowed = await app.inject({
    method: 'GET',
    url: SECURITY_PAGE,
    headers: authed,
    remoteAddress: '10.1.2.3',
  });
  check('IP allowlist admits a listed client', allowed.statusCode === 200);
  // Turn it off from an allowed client.
  const offToken =
    /data-csrf="([a-f0-9]{64})"/.exec(
      (
        await app.inject({
          method: 'GET',
          url: SECURITY_PAGE,
          headers: authed,
          remoteAddress: '10.1.2.3',
        })
      ).body,
    )?.[1] ?? '';
  await app.inject({
    method: 'POST',
    url: '/security',
    payload: { _csrf: offToken, section: 'ipaccess', mode: 'off', list: '' },
    headers: authed,
    remoteAddress: '10.1.2.3',
  });
  check('IP access can be turned off again', security.get().ipAccess.mode === 'off');

  // --- 9b) A save moves its own section and no other (CCB-S6-035) ---
  // The page no longer offers the hashing numbers; the handler still accepts the section,
  // which is what the first check here drives.
  {
    const before = structuredClone(security.get());
    await saveSection({ section: 'argon2', memoryCostKiB: '131072', timeCost: '4', parallelism: '2' });
    const afterHash = security.get();
    check(
      'the handler still accepts section=argon2 and stores the three numbers',
      afterHash.argon2.memoryCostKiB === 131072 && afterHash.argon2.timeCost === 4 && afterHash.argon2.parallelism === 2,
    );
    check(
      'and moves nothing else',
      JSON.stringify({ ...afterHash, argon2: null }) === JSON.stringify({ ...before, argon2: null }),
    );
    // The password switches, sent as a browser sends that form: without the hashing numbers.
    await saveSection({ section: 'breakglass', enabled: 'on', totpRequired: 'on' });
    const afterSwitch = security.get();
    check(
      'saving the password switches moves them and leaves the hashing numbers where they were',
      afterSwitch.breakGlass.totpRequired === true &&
        JSON.stringify(afterSwitch.argon2) === JSON.stringify(afterHash.argon2),
      JSON.stringify(afterSwitch.argon2),
    );
    await saveSection({ section: 'breakglass', enabled: 'on' });
    await saveSection({
      section: 'argon2',
      memoryCostKiB: String(before.argon2.memoryCostKiB),
      timeCost: String(before.argon2.timeCost),
      parallelism: String(before.argon2.parallelism),
    });
    check(
      'both are back where they were',
      JSON.stringify(security.get()) === JSON.stringify(before),
    );
  }

  // --- 9c) The address to notify: refused in words when it would not be kept ---
  {
    const post = async (webhookUrl: string): Promise<string> => {
      const res = await app.inject({
        method: 'POST',
        url: '/security',
        payload: { _csrf: await csrf(), section: 'alerting', webhookUrl },
        headers: authed,
      });
      return String(res.headers.location);
    };
    const good = await post('https://alerts.example.org/hook');
    check(
      'an https address is saved',
      good === `${SECURITY_PAGE}?saved=1` && security.get().alerting.webhookUrl === 'https://alerts.example.org/hook',
      good,
    );
    const auditsBefore = Number(
      (await pg.query<{ n: string }>(`SELECT count(*) n FROM audit_log`)).rows[0]?.n ?? 0,
    );
    let refusedAt = '';
    for (const bad of ['check', 'http://alerts.example.org/hook', 'https://alerts.example.org/a b', 'javascript:alert(1)']) {
      const where = await post(bad);
      refusedAt = where;
      const said = await app.inject({ method: 'GET', url: where, headers: authed });
      check(
        `"${bad}" is refused in words and the address in use stays`,
        where.startsWith(`${SECURITY_PAGE}?error=`) &&
          said.body.includes('has to begin with https://, hold no space') &&
          security.get().alerting.webhookUrl === 'https://alerts.example.org/hook',
        where,
      );
    }
    check(
      'a refused address writes nothing to the record',
      Number((await pg.query<{ n: string }>(`SELECT count(*) n FROM audit_log`)).rows[0]?.n ?? 0) === auditsBefore,
    );
    const refusedPage = await app.inject({
      method: 'GET',
      url: refusedAt,
      headers: authed,
    });
    check(
      'the page says the refusal in amber and still shows the address in use',
      /role="alert"[\s\S]{0,400}has to begin with https:\/\//.test(refusedPage.body) &&
        refusedPage.body.includes('value="https://alerts.example.org/hook"'),
    );
    const cleared = await post('');
    check(
      'an empty address is saved as empty: nobody is told',
      cleared === `${SECURITY_PAGE}?saved=1` && security.get().alerting.webhookUrl === '',
    );
  }

  // --- 9d) A number field stops where the server does ---
  //
  // The settings module cuts a number down to its bound and the save still reads "saved".
  // So each field carries that bound as its `max`, and this proves the two are the same
  // number: one more than the field allows is sent, and the bound is what is stored.
  {
    const before = structuredClone(security.get());
    const pageNow = (await app.inject({ method: 'GET', url: SECURITY_PAGE, headers: authed })).body;
    const maxOf = (name: string): number =>
      Number(/\smax="(\d+)"/.exec(new RegExp(`<input\\b[^>]*\\sname="${name}"[^>]*>`).exec(pageNow)?.[0] ?? '')?.[1] ?? NaN);
    const whole = (): Record<string, Record<string, string>> => {
      const now = security.get();
      return {
        argon2: {
          memoryCostKiB: String(now.argon2.memoryCostKiB),
          timeCost: String(now.argon2.timeCost),
          parallelism: String(now.argon2.parallelism),
        },
        session: {
          idleTimeoutMinutes: String(now.session.idleTimeoutMinutes),
          absoluteMaxHours: String(now.session.absoluteMaxHours),
          concurrent: now.session.concurrent,
          ...(now.session.stepUpForSensitive ? { stepUpForSensitive: 'on' } : {}),
        },
        ratelimit: {
          loginMaxAttempts: String(now.rateLimit.loginMaxAttempts),
          loginWindowMinutes: String(now.rateLimit.loginWindowMinutes),
          lockoutMinutes: String(now.rateLimit.lockoutMinutes),
          globalPerMinute: String(now.rateLimit.globalPerMinute),
        },
        headers: {
          csp: now.headers.csp,
          hstsMaxAge: String(now.headers.hstsMaxAge),
          ...(now.headers.hstsIncludeSubdomains ? { hstsIncludeSubdomains: 'on' } : {}),
          ...(now.headers.hstsPreload ? { hstsPreload: 'on' } : {}),
          referrerPolicy: now.headers.referrerPolicy,
          permissionsPolicy: now.headers.permissionsPolicy,
        },
      };
    };
    const stored = (sectionName: string, name: string): number => {
      const now = security.get() as unknown as Record<string, Record<string, number>>;
      const key = sectionName === 'ratelimit' ? 'rateLimit' : sectionName;
      return now[key]?.[name] ?? NaN;
    };
    const BOUNDED: [string, string][] = [
      ['session', 'idleTimeoutMinutes'],
      ['session', 'absoluteMaxHours'],
      ['ratelimit', 'loginMaxAttempts'],
      ['ratelimit', 'loginWindowMinutes'],
      ['ratelimit', 'lockoutMinutes'],
      ['ratelimit', 'globalPerMinute'],
      ['headers', 'hstsMaxAge'],
    ];
    const wrong: string[] = [];
    for (const [sectionName, name] of BOUNDED) {
      const max = maxOf(name);
      if (!Number.isFinite(max)) {
        wrong.push(`${name}: the field has no max`);
        continue;
      }
      await saveSection({ section: sectionName, ...whole()[sectionName], [name]: String(max) });
      const atMax = stored(sectionName, name);
      await saveSection({ section: sectionName, ...whole()[sectionName], [name]: String(max + 1) });
      const pastMax = stored(sectionName, name);
      // At the bound it is stored as sent; one past it the server stores the bound.
      if (atMax !== max || pastMax !== max) wrong.push(`${name}: max="${String(max)}" stored ${String(atMax)} then ${String(pastMax)}`);
    }
    check(
      'every number field stops at the largest value the server keeps (7 fields)',
      wrong.length === 0 && BOUNDED.length === 7,
      wrong.join(' ; '),
    );
    // Positive control: the same probe must be able to find a field that stops too early.
    await saveSection({ section: 'argon2', ...whole()['argon2'], timeCost: '5' });
    await saveSection({ section: 'argon2', ...whole()['argon2'], timeCost: '6' });
    check(
      'and the probe can tell: one more than a value below the bound is stored as sent',
      security.get().argon2.timeCost === 6,
    );
    await security.save(before, 'harness');
    check('the settings are back where they were', JSON.stringify(security.get()) === JSON.stringify(before));
  }

  // --- 10) Step-up: with it on + an ACTIVE (unlocked) passkey, a sensitive mutation is blocked ---
  await insertCredential(db, {
    credentialId: 'fake-cred-2',
    publicKey: new Uint8Array([4, 5, 6]),
    counter: 0,
    transports: ['internal'],
    aaguid: '00000000-0000-0000-0000-000000000000',
    name: 'active',
    backedUp: true,
    deviceType: 'multiDevice',
  });
  await saveSection({
    section: 'session',
    idleTimeoutMinutes: '720',
    absoluteMaxHours: '24',
    concurrent: 'multiple',
    stepUpForSensitive: 'on',
  });
  // Fresh password login => no step-up freshness; a sensitive mutation must 403.
  const pwSession = await login();
  const secForm = await app.inject({
    method: 'GET',
    url: SECURITY_PAGE,
    headers: { cookie: pwSession },
  });
  const stepToken = /data-csrf="([a-f0-9]{64})"/.exec(secForm.body)?.[1] ?? '';
  const sensitive = await app.inject({
    method: 'POST',
    url: '/security',
    payload: { _csrf: stepToken, section: 'alerting', webhookUrl: '' },
    headers: { cookie: pwSession },
  });
  check(
    'step-up: sensitive mutation blocked (403 + X-Step-Up-Required) when required and unmet',
    sensitive.statusCode === 403 && sensitive.headers['x-step-up-required'] === '1',
  );
  check(
    'body advertises step-up requirement to the client',
    secForm.body.includes('data-stepup-required="1"'),
  );
  check(
    'and the page says in words that a change will ask for the passkey',
    secForm.body.includes('id="passkey-asked"'),
  );
  for (const [label, url, payload] of [
    ['rename a passkey', '/security/passkey/1/rename', { name: 'x' }],
    ['remove a passkey', '/security/passkey/1/delete', {}],
    ['sign out the others', '/security/logout-others', {}],
    ['set up the authenticator app', '/security/totp/enroll', {}],
    ['switch the authenticator app off', '/security/totp/disable', {}],
  ] as const) {
    const res = await app.inject({
      method: 'POST',
      url,
      payload: { _csrf: stepToken, ...payload },
      headers: { cookie: pwSession },
    });
    check(
      `step-up: "${label}" is held back the same way (403 + X-Step-Up-Required)`,
      res.statusCode === 403 && res.headers['x-step-up-required'] === '1',
      `status=${res.statusCode}`,
    );
  }

  // --- 11) The passkey and session actions, operated at their old addresses ---
  // Step-up off again, from a session that may: there is no authenticator in this harness.
  await pg.query(
    `UPDATE settings SET value = jsonb_set(value, '{session,stepUpForSensitive}', 'false') WHERE key='security'`,
  );
  const reloaded = await SecurityService.load(db);
  await security.save(reloaded.get(), 'harness');
  check('step-up is off again for the action checks', security.get().session.stepUpForSensitive === false);

  const credRows = await pg.query<{ id: string; name: string; credential_id: string }>(
    `SELECT id, name, credential_id FROM webauthn_credentials ORDER BY id`,
  );
  const active = credRows.rows.find((c) => c.credential_id === 'fake-cred-2');
  const actionPage = await app.inject({ method: 'GET', url: SECURITY_PAGE, headers: authed });
  check(
    'each passkey has its rename and remove form on the page, with the token',
    active !== undefined &&
      formTag(actionPage.body, `pk-rename-${active.id}`).includes(`action="/security/passkey/${active.id}/rename"`) &&
      formTag(actionPage.body, `pk-delete-${active.id}`).includes(`action="/security/passkey/${active.id}/delete"`) &&
      new RegExp(`<input[^>]*name="name"[^>]*form="pk-rename-${active.id}"`).test(actionPage.body),
  );
  check(
    'the locked passkey says in amber that it is locked',
    /Locked: a sign-in looked as if this passkey had been copied/.test(actionPage.body),
  );
  const renameNoCsrf = await app.inject({
    method: 'POST',
    url: `/security/passkey/${active?.id ?? '0'}/rename`,
    payload: { name: 'stolen' },
    headers: authed,
  });
  check('rename without the CSRF token is refused (403)', renameNoCsrf.statusCode === 403);
  const rename = await app.inject({
    method: 'POST',
    url: `/security/passkey/${active?.id ?? '0'}/rename`,
    payload: { _csrf: await csrf(), name: 'Desk key <b>' },
    headers: authed,
  });
  const renamed = (
    await pg.query<{ name: string }>(`SELECT name FROM webauthn_credentials WHERE credential_id='fake-cred-2'`)
  ).rows[0]?.name;
  check(
    'rename changes the name, audits it, and returns to the new page',
    rename.statusCode === 302 &&
      String(rename.headers.location).startsWith(SECURITY_PAGE) &&
      renamed === 'Desk key <b>' &&
      Number(
        (await pg.query<{ n: string }>(`SELECT count(*) n FROM audit_log WHERE action='passkey.rename'`)).rows[0]?.n ?? 0,
      ) === 1,
  );
  const renamedPage = await app.inject({ method: 'GET', url: SECURITY_PAGE, headers: authed });
  check(
    'a passkey name is escaped wherever the page shows it',
    renamedPage.body.includes('Desk key &lt;b&gt;') && !renamedPage.body.includes('Desk key <b>'),
  );

  // A second session, then "sign out the others" from the first.
  const second = await login();
  const twoPage = await app.inject({ method: 'GET', url: SECURITY_PAGE, headers: authed });
  check(
    'the page lists who is signed in and marks this session',
    (twoPage.body.match(/id="session-\d+"/g) ?? []).length >= 2 && twoPage.body.includes('this session'),
  );
  check(
    'and shows no session id or token of another session',
    !twoPage.body.includes(second.split('=')[1]?.split('.')[0] ?? 'none'),
  );
  const out = await app.inject({
    method: 'POST',
    url: '/security/logout-others',
    payload: { _csrf: await csrf() },
    headers: authed,
  });
  const secondAfter = await app.inject({ method: 'GET', url: '/home', headers: { cookie: second } });
  const firstAfter = await app.inject({ method: 'GET', url: SECURITY_PAGE, headers: authed });
  check(
    'sign out the others ends every other session, keeps this one, and audits the count',
    out.statusCode === 302 &&
      String(out.headers.location).startsWith(SECURITY_PAGE) &&
      secondAfter.statusCode === 302 &&
      secondAfter.headers.location === '/login' &&
      firstAfter.statusCode === 200 &&
      Number(
        (await pg.query<{ n: string }>(`SELECT count(*) n FROM audit_log WHERE action='security.logout_others'`)).rows[0]?.n ?? 0,
      ) === 1,
  );

  const remove = await app.inject({
    method: 'POST',
    url: `/security/passkey/${active?.id ?? '0'}/delete`,
    payload: { _csrf: await csrf() },
    headers: authed,
  });
  check(
    'remove deletes the passkey, audits it, and returns to the new page',
    remove.statusCode === 302 &&
      String(remove.headers.location).startsWith(SECURITY_PAGE) &&
      (await getCredentialById(db, 'fake-cred-2')) === null &&
      Number(
        (await pg.query<{ n: string }>(`SELECT count(*) n FROM audit_log WHERE action='passkey.revoke'`)).rows[0]?.n ?? 0,
      ) === 1,
  );
  // The one passkey left is the locked one, so none is usable: the guard holds again.
  const afterRemove = await app.inject({
    method: 'POST',
    url: '/security',
    payload: { _csrf: await csrf(), section: 'breakglass' },
    headers: authed,
  });
  check(
    'with the last usable passkey gone, switching the password sign-in off is refused again',
    afterRemove.statusCode === 302 &&
      String(afterRemove.headers.location).startsWith(`${SECURITY_PAGE}?error=`) &&
      security.get().breakGlass.enabled === true,
  );

  await app.close();
  await pg.close();
  console.log('');
  if (failures === 0) console.log('ALL CHECKS PASSED ✓');
  else {
    console.log(`${failures} CHECK(S) FAILED ✗`);
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error('verify-security crashed:', err);
  process.exit(1);
});
