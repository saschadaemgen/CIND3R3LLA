/**
 * What holds since CCB-S6-040, each with the case that went wrong before.
 *
 * A REAL SERVER ON A REAL SOCKET where the matter is what Node does with a header or who is on
 * the other end: those two are the ones an in-process request does not show. Every refusal has
 * something beside it that must still pass, because a rule that refuses everything keeps every
 * promise about refusing.
 *
 *   npm run verify:hardening
 */

import { createServer, request as httpRequest } from 'node:http';
import { mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import argon2 from 'argon2';
import sharp from 'sharp';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { getPool, type Queryable } from '../src/db/pool.js';
import { SettingsService } from '../src/settings/service.js';
import { DEFAULT_SECURITY, SecurityService } from '../src/security/settings.js';
import { isPublicAddress, postOutside, webhookProblem } from '../src/security/outbound.js';
import { PasswordLine, signInKey } from '../src/web/auth.js';
import { status } from '../src/web/status.js';
import { createEmbedInstance } from '../src/db/embeds.js';
import { upsertMessage } from '../src/db/messages.js';
import { pruneFailedSignIns, writeAudit } from '../src/db/audit.js';
import { extractLinks } from '../src/capture/links.js';
import { failureText } from '../src/web/failure.js';
import { describeFile, ffmpeg, FFMPEG_ALWAYS, ffmpegBinary, ffmpegWrite, openFile, readerOfFile, SOUND_READERS, VIDEO_READERS } from '../src/media/ffmpeg.js';
import { cleanVideo } from '../src/media/video-clean.js';
import { cleanAudio } from '../src/media/audio-clean.js';
import { makeGifVideo } from '../src/media/gif-video.js';
import { encodeMusicVideo, probeMedia } from '../src/media/encode.js';
import { songLevels } from '../src/plugins/music/levels.js';
import { openPicture } from '../src/media/picture.js';
import { removeUnusedAssets, storeChapterImage } from '../src/media/assets.js';
import type { AdminConfig, Config } from '../src/config.js';
import { tempDir } from './lib/temp.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? ` (${detail})` : ''}`);
}
const section = (name: string): void => console.log(`\n${name}`);
const refused = async (work: () => Promise<unknown>): Promise<string | null> => {
  try {
    await work();
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
};

const PASSWORD = 'correct-horse-battery-staple';
const ROOT = tempDir('hardening-');
const mediaRoot = join(ROOT, 'media');
const assetRoot = join(ROOT, 'assets');
mkdirSync(mediaRoot);
mkdirSync(assetRoot);

/** What the service wrote to its log while `work` ran. */
async function logOf(work: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const real = console.error;
  console.error = (...a: unknown[]) => void lines.push(a.map(String).join(' '));
  try {
    await work();
  } finally {
    console.error = real;
  }
  return lines.join('\n');
}

interface Said {
  status: number;
  headers: Headers;
  body: string;
}

/** A browser on a socket: keeps cookies, does not follow an answer that points elsewhere. */
class Visitor {
  private readonly jar = new Map<string, string>();
  constructor(
    private readonly base: string,
    private readonly extra: Record<string, string> = {},
  ) {}

  async ask(path: string, form?: Record<string, string>, extra: Record<string, string> = {}): Promise<Said> {
    const res = await fetch(this.base + path, {
      method: form ? 'POST' : 'GET',
      redirect: 'manual',
      headers: {
        accept: 'text/html',
        cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '),
        ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
        ...this.extra,
        ...extra,
      },
      ...(form ? { body: new URLSearchParams(form).toString() } : {}),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair = ''] = c.split(';');
      const at = pair.indexOf('=');
      if (/max-age=0|1970/i.test(c)) this.jar.delete(pair.slice(0, at));
      else this.jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return { status: res.status, headers: res.headers, body: await res.text() };
  }

  async tryPassword(password: string, username = 'operator'): Promise<Said> {
    const page = await this.ask('/login');
    const r = await this.ask('/login', { username, password, _csrf: /name="_csrf" value="([a-f0-9]{64})"/.exec(page.body)?.[1] ?? '' });
    if (r.status === 302) this.csrf = /name="_csrf" value="([a-f0-9]{64})"/.exec((await this.ask('/home')).body)?.[1] ?? '';
    return r;
  }

  csrf = '';
  async signIn(): Promise<this> {
    const r = await this.tryPassword(PASSWORD);
    if (r.status !== 302) throw new Error(`the sign-in answered ${String(r.status)}`);
    return this;
  }
  send(path: string, form: Record<string, string>): Promise<Said> {
    return this.ask(path, { _csrf: this.csrf, ...form });
  }
}

async function main(): Promise<void> {
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const res = await pg.query(text, values ? [...values] : undefined);
      return { rows: res.rows as never[], rowCount: (res.affectedRows ?? res.rows.length) as number };
    },
  };
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);

  const adminCfg: AdminConfig = {
    adminPort: 0,
    adminUsername: 'operator',
    adminPasswordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id, memoryCost: 8192, timeCost: 1 }),
    sessionSecret: 'z'.repeat(48),
    publicOrigin: 'https://cinderella.example.org',
    rpId: 'cinderella.example.org',
    webauthnOrigin: 'https://cinderella.example.org',
    rpName: 'Cinderella Admin',
  };
  const cfg = {
    botDisplayName: 'Cinderella',
    simplexDbPrefix: './x',
    simplexFilesFolder: './f',
    groupName: '',
    mediaRoot,
    quarantineRoot: join(ROOT, 'quarantine'),
    musicRoot: join(ROOT, 'music'),
    assetRoot,
    avatarPath: '',
    databaseUrl: 'postgres://cinderella:pw@127.0.0.1:5432/cinderella',
    logLevel: 'info',
  } as unknown as Config;
  const settings = await SettingsService.load(db, 'error');

  const open: FastifyInstance[] = [];
  /** A server as after a restart: the settings read anew from the database. */
  async function start(before?: (app: FastifyInstance) => void): Promise<{ base: string; security: SecurityService; app: FastifyInstance }> {
    const security = await SecurityService.load(db);
    const app = buildServer({ db, adminCfg, cfg, settings, security, mediaRoot, registerViews: registerAdminViews });
    before?.(app);
    await app.listen({ host: '127.0.0.1', port: 0 });
    open.push(app);
    return { base: `http://127.0.0.1:${String((app.server.address() as AddressInfo).port)}`, security, app };
  }

  /* ── P1 ─────────────────────────────────────────────────────────────── */
  section('A header that cannot be sent');
  const first = await start((app) => {
    app.get('/healthz/bad-header', (_req, reply) => reply.header('x-probe', 'one\ntwo').send({ ok: true }));
  });
  const me = await new Visitor(first.base).signIn();
  const headerForm = {
    section: 'headers',
    csp: DEFAULT_SECURITY.headers.csp,
    hstsMaxAge: '63072000',
    hstsIncludeSubdomains: 'on',
    referrerPolicy: 'no-referrer',
    permissionsPolicy: DEFAULT_SECURITY.headers.permissionsPolicy,
  };
  for (const [name, change] of [
    ['a line break in the page policy', { csp: "default-src 'self';\nscript-src 'self'" }],
    ['a sign outside ASCII', { permissionsPolicy: 'camera=()→' }],
    ['a line break in the referrer line', { referrerPolicy: 'no-referrer\r\nx: y' }],
  ] as const) {
    const r = await me.send('/security', { ...headerForm, ...change });
    const page = await me.ask(r.headers.get('location') ?? '/');
    check(`${name} is refused in words`, r.status === 302 && page.body.includes('without a line break. Nothing was changed.'), String(r.status));
  }
  check('nothing of it was stored', JSON.stringify(first.security.get().headers) === JSON.stringify(DEFAULT_SECURITY.headers));
  const good = await me.send('/security', { ...headerForm, referrerPolicy: 'same-origin' });
  check('a good value is saved', good.status === 302 && first.security.get().headers.referrerPolicy === 'same-origin');

  for (const back of ['/\n', '/home?a=\u2028b', '/säule', '/\ud83d']) {
    const r = await me.send('/console/select-bot', { botProfileId: '1', returnTo: back });
    check(`going back to ${JSON.stringify(back)} is answered`, r.status === 302 && /^[\x21-\x7e]+$/.test(r.headers.get('location') ?? ''));
  }
  const probe = await me.ask('/healthz/bad-header');
  check('a header any route got wrong is left out and the page is sent', probe.status === 200 && !probe.headers.has('x-probe') && probe.body.includes('true'));

  await db.query(`INSERT INTO settings (key, value) VALUES ('security', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = $1::jsonb`, [
    JSON.stringify({ ...DEFAULT_SECURITY, headers: { ...DEFAULT_SECURITY.headers, csp: "default-src 'self';\nscript-src 'self'", referrerPolicy: 'same-origin' } }),
  ]);
  const errorsBefore = status.recentErrors.length;
  let after = first;
  const loadLog = await logOf(async () => {
    after = await start();
  });
  const login = await new Visitor(after.base).ask('/login');
  check('a bad value already stored: the panel opens, with the shipped policy', login.status === 200 && login.headers.get('content-security-policy') === DEFAULT_SECURITY.headers.csp);
  check('the good value beside it still holds', after.security.get().headers.referrerPolicy === 'same-origin');
  check('and it is reported, in the log and on Home', /stored page policy cannot be used/.test(loadLog) && status.recentErrors.length > errorsBefore);
  await db.query(`DELETE FROM settings WHERE key = 'security'`);

  /* ── P2 ─────────────────────────────────────────────────────────────── */
  section('Who is visiting');
  const door = await start();
  await door.security.save({ ...DEFAULT_SECURITY, ipAccess: { mode: 'deny', list: ['198.51.100.7'] } }, 'check');
  const from = async (line: string): Promise<number> => (await new Visitor(door.base, { 'x-forwarded-for': line }).ask('/login')).status;
  check('the address the web server names is the one that counts', (await from('198.51.100.7')) === 403 && (await from('198.51.100.9')) === 200);
  check('what the visitor wrote in front of it changes nothing, blocked', (await from('203.0.113.50, 198.51.100.7')) === 403);
  check('nor when the web server is on this machine twice', (await from('198.51.100.9, 127.0.0.1, 198.51.100.7')) === 403);
  let namelessStatus = 0;
  const nameless = await logOf(async () => {
    namelessStatus = await from('198.51.100.7, 127.0.0.1');
  });
  check('a web server that names itself: the visitor cannot choose an address', namelessStatus === 200 && /does not pass on who is visiting/.test(nameless), `${String(namelessStatus)} ${nameless}`);
  const nginx = readFileSync('deploy/nginx-admin.conf', 'utf8').replace(/^\s*#.*$/gm, '');
  const passes = (nginx.match(/proxy_pass /g) ?? []).length;
  check(
    'nginx sets the address and never adds to what came in, in every location',
    passes >= 4 && (nginx.match(/X-Forwarded-For \$remote_addr;/g) ?? []).length === passes && !nginx.includes('$proxy_add_x_forwarded_for'),
  );

  /* ── P10, P12 ───────────────────────────────────────────────────────── */
  section('Signing in');
  await door.security.save(DEFAULT_SECURITY, 'check');
  const operator = await new Visitor(door.base, { 'x-forwarded-for': '192.0.2.10' }).signIn();
  const stranger = new Visitor(door.base, { 'x-forwarded-for': '192.0.2.10' });
  const codes: number[] = [];
  for (let i = 0; i < 7; i++) codes.push((await stranger.tryPassword('wrong', `<b>someone ${String(i)}</b>`)).status);
  check('a stranger at the same address is shut out', codes[0] === 401 && codes[6] === 429, codes.join());
  check('with the right password too', (await stranger.tryPassword(PASSWORD)).status === 429);
  await operator.send('/logout', {});
  check('the browser the operator signed in with before is not', (await operator.tryPassword(PASSWORD)).status === 302);
  check('a mistyped password does not close the passkey', signInKey('password', '1.2.3.4', null) !== signInKey('passkey', '1.2.3.4', null));
  check(
    'an IPv6 visitor is counted by network',
    signInKey('password', '2001:db8:1:2::1', null) === signInKey('password', '2001:db8:1:2:ffff::9', null) &&
      signInKey('password', '2001:db8:1:2::1', null) !== signInKey('password', '2001:db8:1:3::1', null),
  );
  const audit = await db.query<{ actor: string; n: number }>(`SELECT actor, count(*)::int AS n FROM audit_log WHERE action = 'auth.login_failed' GROUP BY 1`);
  check('what a stranger typed as a name is not kept', audit.rows.length === 1 && audit.rows[0]?.actor === 'an unknown name', JSON.stringify(audit.rows));
  await db.query(`UPDATE audit_log SET at = now() - interval '100 days' WHERE action = 'auth.login_failed'`);
  await writeAudit(db, 'operator', 'settings.update', 'x');
  await db.query(`UPDATE audit_log SET at = now() - interval '900 days' WHERE action = 'settings.update'`);
  await pruneFailedSignIns(db);
  const leftOver = await db.query<{ action: string }>(`SELECT DISTINCT action FROM audit_log WHERE action IN ('auth.login_failed', 'settings.update')`);
  check('old failed sign-ins go, what the operator did stays', leftOver.rows.length === 1 && leftOver.rows[0]?.action === 'settings.update');

  const line = new PasswordLine(2);
  let running = 0;
  let most = 0;
  const work = async (): Promise<boolean> => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 20));
    running--;
    return true;
  };
  const crowd = await Promise.all([line.run(false, work), line.run(false, work), line.run(false, work), line.run(false, work)]);
  check('of a crowd one password is checked at a time and the rest is turned away', most === 1 && crowd.filter((x) => x === null).length === 2);
  const [, mine] = await Promise.all([Promise.all([line.run(false, work), line.run(false, work)]), line.run(true, work)]);
  check('and a browser that has signed in before has a line of its own', mine === true);

  await door.security.save({ ...DEFAULT_SECURITY, rateLimit: { ...DEFAULT_SECURITY.rateLimit, globalPerMinute: 5 } }, 'check');
  const fast = new Visitor(door.base, { 'x-forwarded-for': '192.0.2.77' });
  const many: number[] = [];
  for (let i = 0; i < 8; i++) many.push((await fast.ask('/login')).status);
  check('who is not signed in may ask so often and no more', many[0] === 200 && many[7] === 429);
  const inside: number[] = [];
  for (let i = 0; i < 12; i++) inside.push((await operator.ask('/home')).status);
  check('who is signed in is never held up by it', inside.every((c) => c === 200), inside.join());
  const busy = await new Visitor(door.base, { 'x-forwarded-for': '192.0.2.88' }).signIn();
  for (let i = 0; i < 8; i++) await busy.ask('/home');
  await busy.send('/logout', {});
  const again = await busy.tryPassword(PASSWORD);
  check('nor does it use the limit up for signing in again', again.status === 302, String(again.status));
  check('a limit is on as shipped', DEFAULT_SECURITY.rateLimit.globalPerMinute > 0);
  await door.security.save(DEFAULT_SECURITY, 'check');

  const loginPage = await fetch(`${door.base}/login`);
  const loginOk = await (async () => {
    const cookie = loginPage.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const token = /name="_csrf" value="([a-f0-9]{64})"/.exec(await loginPage.text())?.[1] ?? '';
    return fetch(`${door.base}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'operator', password: PASSWORD, _csrf: token }).toString(),
    });
  })();
  const options = await fetch(`${door.base}/webauthn/login/options`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const cookies = [...loginPage.headers.getSetCookie(), ...loginOk.headers.getSetCookie(), ...options.headers.getSetCookie()];
  check(
    'every sign-in cookie is one only this host can have set',
    cookies.length >= 4 && cookies.every((c) => c.startsWith('__Host-') && /; Secure/i.test(c) && /; Path=\/(;|$)/i.test(c) && !/domain=/i.test(c)),
    cookies.join(' | '),
  );

  /* ── P3 ─────────────────────────────────────────────────────────────── */
  section('Scripts on a public page');
  const stream = await createEmbedInstance(db, 'Probe');
  await db.query(
    `UPDATE embed_instances SET settings = jsonb_set(settings, '{seo,analytics}', '{"scriptUrl":"https://scripts.example.invalid/a.js"}'::jsonb) WHERE id = $1`,
    [stream.id],
  );
  const pagePath = `/embed/${stream.id}`;
  await operator.send(`/embeds/${stream.id}`, { name: 'Probe', seo_analytics_scriptUrl: 'https://scripts.example.invalid/b.js' });
  const front = await new Visitor(door.base).ask(pagePath);
  const policy = front.headers.get('content-security-policy') ?? '';
  check('the stream opens', front.status === 200 && front.body.includes('<script'));
  check('a script address stored before is on no page and in no policy', !front.body.includes('scripts.example.invalid') && !policy.includes('scripts.example.invalid'));
  check('only the page itself may run a script', /script-src 'nonce-[^' ]+'(;|$)/.test(policy) && [...front.body.matchAll(/<script\b[^>]*>/g)].every((m) => / nonce="/.test(m[0]) && !/ src=/.test(m[0])));

  /* ── P4 ─────────────────────────────────────────────────────────────── */
  section('The address that is told about sign-ins');
  const inside4 = ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::ffff:127.0.0.1', 'fe80::1', 'fd00::1', '64:ff9b::7f00:1', '2002:7f00:1::'];
  check('no address of this host or its network counts as outside', inside4.every((a) => !isPublicAddress(a)), inside4.filter(isPublicAddress).join());
  check('and addresses outside do', ['1.1.1.1', '172.32.0.1', '2606:4700::1111'].every(isPublicAddress));
  const bad = ['https://127.0.0.1/x', 'https://[::1]/x', 'https://2130706433/', 'https://0x7f.1/', 'https://localhost/', 'https://box.local/', 'https://10.0.0.8:8443/', 'http://example.org/', 'https://exa mple.org/'];
  check('such an address is not stored', bad.every((u) => webhookProblem(u) !== null), bad.filter((u) => webhookProblem(u) === null).join());
  check('an address outside is, and so is none', webhookProblem('https://hooks.example.org/a?b=1') === null && webhookProblem('') === null);
  const told = await operator.send('/security', { section: 'alerting', webhookUrl: 'https://192.168.0.1/hook' });
  check('the page says why', (await operator.ask(told.headers.get('location') ?? '/')).body.includes('leads to this server or its own network'));

  const got: string[] = [];
  const hook = createServer((req, res) => {
    got.push(req.url ?? '');
    if (req.url === '/away') res.writeHead(307, { location: '/landed' }).end();
    else res.writeHead(204).end();
  });
  await new Promise<void>((r) => hook.listen(0, '127.0.0.1', r));
  const hookPort = String((hook.address() as AddressInfo).port);
  const plain = { request: httpRequest as never };
  const here = (_h: string, _o: unknown, done: (e: null, a: { address: string; family: number }[]) => void): void => done(null, [{ address: '127.0.0.1', family: 4 }]);
  check('a name that leads into this network is not called', /network of this server/.test((await refused(() => postOutside(`http://hooks.example.org:${hookPort}/in`, {}, { ...plain, resolve: here }))) ?? ''));
  check('nor one that leads there among other places', (await refused(() => postOutside(`http://hooks.example.org:${hookPort}/in`, {}, { ...plain, resolve: (_h, _o, done) => done(null, [{ address: '1.1.1.1', family: 4 }, { address: '127.0.0.1', family: 4 }]) }))) !== null);
  check('nor an address of this network as it stands', (await refused(() => postOutside(`http://127.0.0.1:${hookPort}/in`, {}, plain))) !== null && got.length === 0, got.join());
  const allowed = { ...plain, resolve: here, allowed: () => true };
  check('an answer that points elsewhere is not followed', /not followed/.test((await refused(() => postOutside(`http://hooks.example.org:${hookPort}/away`, {}, allowed))) ?? '') && !got.includes('/landed'));
  check('and an address that may be called is', (await refused(() => postOutside(`http://hooks.example.org:${hookPort}/ok`, { a: 1 }, allowed))) === null && got.includes('/ok'));
  hook.close();

  /* ── P5, P6 ─────────────────────────────────────────────────────────── */
  section('What is said when something fails');
  let broke: Said = { status: 0, headers: new Headers(), body: '' };
  const log = await logOf(async () => {
    broke = await operator.send('/music/tracks/99999999999999999999/meta', { title: 'x' });
  });
  const number = /number ([0-9A-F]{8})/.exec(broke.body)?.[1] ?? 'none';
  check('a page that breaks says a number', broke.status === 500 && number !== 'none', broke.body.slice(0, 200));
  check('and nothing of the database', !/bigint|22003|out of range/.test(broke.body));
  check('which stands in the log beside the reason', log.includes(number) && /bigint/.test(log));
  const asJson = await operator.ask('/music/tracks/99999999999999999999/meta', { _csrf: operator.csrf }, { accept: 'application/json' });
  check('a script gets the same as JSON', asJson.status === 500 && /number [0-9A-F]{8}/.test((JSON.parse(asJson.body) as { error: string }).error) && !/bigint/.test(asJson.body));

  class DatabaseError extends Error {
    code = '23505';
  }
  let mute = '';
  await logOf(async () => {
    mute = [new DatabaseError('duplicate key value'), new TypeError('x is not a function'), new Error('ours, around another', { cause: new Error('x') }), 'a word']
      .map((e) => failureText('a probe', e))
      .join('|');
    const outside = await refused(async () => sharp(Buffer.from('nothing at all')).toBuffer());
    mute += `|${outside === null ? 'none' : ''}`;
    await sharp(Buffer.from('nothing at all')).toBuffer().catch((e: unknown) => (mute += failureText('a probe', e)));
  });
  check('an error that is not ours becomes a number', (mute.match(/under number/g) ?? []).length === 5 && !/duplicate|function|around|unsupported/.test(mute), mute);
  check('a refusal of ours is said as it is', failureText('a probe', new Error('A law needs a text.')) === 'A law needs a text.');

  const no = await operator.send('/system/settings', {}).then((r) => (r.status === 302 ? r : operator.send('/security', { section: 'nonsense' })));
  const where = no.headers.get('location') ?? '';
  check('the reason is not in the address', no.status === 302 && /[?&]error=~[0-9a-f]{16}(&|#|$)/.test(where), where);
  const shown = await operator.ask(where);
  check('it is on the page, and told to the page\'s own script', shown.body.includes('data-error') && (shown.headers.get('x-not-done') ?? '') !== '');
  const other = await new Visitor(door.base).signIn();
  check('nobody else can read it', !(await other.ask(where)).headers.has('x-not-done'));
  const madeUp = await operator.ask('/system/security?error=Call+this+number&ok=Send+money&saved=Pay+here');
  check('a sentence somebody put into an address is not shown', madeUp.status === 200 && !/Call this number|Send money|Pay here/.test(madeUp.body));
  check('a plain "saved" still is', (await operator.ask('/system/security?saved=1')).body.includes('nb-ok'));

  const enrol = await operator.send('/security/totp/enroll', {});
  const enrolAt = enrol.headers.get('location') ?? '';
  check('the picture of a sign-in secret is not in the address', enrol.status === 302 && !/data:|base64|otpauth/i.test(decodeURIComponent(enrolAt)) && enrolAt.length < 100, enrolAt.slice(0, 80));
  check('it is on the page once', (await operator.ask(enrolAt)).body.includes('src="data:image/png;base64,') && !(await operator.ask(enrolAt)).body.includes('src="data:image/png;base64,'));

  // Every parameter a route puts words into is one of those that are kept back, or a code.
  const CODES = new Set(['saved', 'done', 'confirm', 'q', 'profile', 'returnTo', 'bot', 'rule', 'view', 'flash', 'type', 'since', 'until', 'sort']);
  const KEPT = new Set(['error', 'notice', 'problem', 'note', 'groupLink', 'totp', 'ok']);
  const unknown = new Set<string>();
  for (const file of readdirSync('src/web/views').filter((f) => f.endsWith('.ts'))) {
    const text = readFileSync(join('src/web/views', file), 'utf8');
    for (const m of text.matchAll(/redirect\([\s\S]{0,400}?\);/g)) {
      for (const p of m[0].matchAll(/([A-Za-z]+)=(?:\$\{encodeURIComponent|['`] *\+\s*encodeURIComponent)/g)) {
        if (!CODES.has(p[1] ?? '') && !KEPT.has(p[1] ?? '')) unknown.add(`${file}: ${p[1] ?? ''}`);
      }
    }
  }
  check('no route puts words under a name nobody keeps back', unknown.size === 0, [...unknown].join(', '));

  /* ── P7 ─────────────────────────────────────────────────────────────── */
  section('Sound and video that is something else');
  const work7 = join(ROOT, 'sounds');
  mkdirSync(work7);
  const make = async (name: string, ...args: string[]): Promise<string> => {
    const file = join(work7, name);
    await ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', ...args, file]);
    return file;
  };
  const film = ['-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=5:duration=2', '-shortest', '-pix_fmt', 'yuv420p'];
  const wav = await make('a.wav');
  const secret = wav.replace(/\\/g, '/');
  const lists = {
    m3u8: `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n${secret}\n#EXT-X-ENDLIST\n`,
    concat: `ffconcat version 1.0\nfile '${secret}'\n`,
  };
  const listFile = join(work7, 'list.mp3');
  writeFileSync(listFile, lists.concat);
  // The proof that there is something to refuse: left to guess, it opens the other file.
  const guess = await describeFile(['-safe', '0', '-i', listFile]);
  check('left to guess, ffmpeg opens the file a list names', /Audio: pcm_s16le/.test(guess), guess.slice(-200));
  for (const [kind, text] of Object.entries(lists)) {
    writeFileSync(listFile, text);
    const bytes = Buffer.from(text);
    const out = join(work7, 'out.bin');
    const results = {
      probe: (await probeMedia(listFile)).durationSeconds === null,
      video: (await refused(() => cleanVideo(bytes, 'video/mp4', out))) !== null,
      sound: (await refused(() => cleanAudio(bytes, 'audio/mpeg', out))) !== null,
      encode: (await refused(() => encodeMusicVideo({ coverPath: listFile, audioPath: listFile, outPath: out }))) !== null,
      gif: !(await makeGifVideo(listFile, 1)),
    };
    check(`a ${kind} list under a sound's name is opened nowhere`, Object.values(results).every(Boolean), JSON.stringify(results));
  }
  mkdirSync(join(ROOT, 'music'), { recursive: true });
  writeFileSync(join(ROOT, 'music', 'list.mp3'), lists.concat);
  const trackRow = await db.query<{ id: string }>(
    `INSERT INTO cinderella_tracks (kind, title, file_path, file_size, mime) VALUES ('music', 'x', 'list.mp3', 10, 'audio/mpeg') RETURNING id`,
  );
  await logOf(async () => {
    check('nor for the light behind the slideshow', (await songLevels(db, join(ROOT, 'music'), { id: Number(trackRow.rows[0]?.id), filePath: 'list.mp3' } as never)) === null);
  });

  const real: [string, string][] = [
    ['mp3', await make('b.mp3')],
    ['mp3', await make('c.mp3', '-metadata', 'title=x', '-id3v2_version', '3')],
    ['aac', await make('d.aac')],
    ['mov', await make('e.m4a')],
    ['ogg', await make('f.ogg', '-c:a', 'libopus')],
    ['flac', await make('g.flac')],
    ['wav', wav],
    ['aiff', await make('h.aiff')],
    ['mov', await make('i.mp4', ...film)],
    ['mov', await make('j.mov', ...film)],
    ['matroska', await make('k.webm', ...film, '-c:v', 'libvpx', '-c:a', 'libopus')],
    ['matroska', await make('l.mkv', ...film)],
    ['avi', await make('m.avi', ...film)],
  ];
  const wrong: string[] = [];
  for (const [reader, file] of real) {
    const seen = await readerOfFile(file);
    const length = (await probeMedia(file)).durationSeconds ?? 0;
    // A bare AAC stream holds no length; it is estimated.
    if (seen !== reader || (reader !== 'aac' && Math.abs(length - 2) > 0.3) || length === 0) wrong.push(`${file.slice(work7.length + 1)}: ${String(seen)} ${String(length)}`);
  }
  check('every kind of sound and video in use is still read', wrong.length === 0, wrong.join('; '));
  check(
    'the reader opens this one file and nothing else',
    (await openFile(wav, SOUND_READERS)).join(' ').startsWith('-protocol_whitelist file -f wav -i ') && (await refused(() => openFile(wav, VIDEO_READERS))) !== null,
  );
  const tooLarge = await refused(async () => ffmpegWrite([...(await openFile(wav, SOUND_READERS)), '-f', 'wav'], join(work7, 'n.bin'), 2000));
  const written = statSync(join(work7, 'n.bin')).size;
  check('a result that grows beyond its bound is stopped there and refused', /larger than/.test(tooLarge ?? '') && written < 20_000, `${String(tooLarge)}, ${String(written)} bytes`);
  check('memory is bounded in every run', FFMPEG_ALWAYS.includes('-max_alloc') && ffmpegBinary().length > 0);
  const users: string[] = [];
  const pictures: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.ts$/.test(name)) {
        const text = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
        if (/ffmpeg-static/.test(text.replace(/'ffmpeg-static resolved[^']*'/g, ''))) users.push(name);
        if (/\bfrom 'sharp'|import\('sharp'\)/.test(text)) pictures.push(name);
      }
    }
  };
  walk('src');
  check('there is one door to ffmpeg and one to pictures', users.join() === 'ffmpeg.ts' && pictures.join() === 'picture.ts', `${users.join()} / ${pictures.join()}`);

  /* ── P9 ─────────────────────────────────────────────────────────────── */
  section('Pictures');
  const small = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#808080' } }).png().toBuffer();
  const huge = Buffer.from(small);
  huge.writeUInt32BE(60000, 16);
  huge.writeUInt32BE(60000, 20);
  huge.writeUInt32BE(crc(huge.subarray(12, 29)), 29);
  check('a small file that says it is enormous is not unpacked', /pixel limit/i.test((await refused(() => openPicture(huge).toBuffer())) ?? ''), String(await refused(() => openPicture(huge).toBuffer())));
  check('an SVG is not a picture here', (await refused(async () => openPicture(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')).toBuffer())) !== null);
  const kinds = await Promise.all((['jpeg', 'png', 'webp', 'gif', 'tiff', 'avif'] as const).map(async (f) => openPicture(await sharp(small).toFormat(f).toBuffer()).metadata()));
  check('every kind in use is still read', kinds.every((m) => m.width === 40 && m.height === 30));

  /* ── P8 ─────────────────────────────────────────────────────────────── */
  section("A member's file in the panel");
  const put = async (id: number, name: string, mime: string, bytes: Buffer): Promise<number> => {
    writeFileSync(join(mediaRoot, name), bytes);
    const row = await upsertMessage(db, {
      groupId: 1, groupMsgId: id, sharedMsgId: null, senderMemberId: 'm', senderDisplayName: 'M', sentAt: '2026-07-10T08:00:00Z',
      type: 'image', textBody: null, linksText: null, rawJson: {},
    });
    await db.query('UPDATE messages SET media_path = $2, media_mime = $3 WHERE id = $1', [row, name, mime]);
    return row;
  };
  const svg = await operator.ask(`/media/msg/${String(await put(1, 'a.svg', 'image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')))}`);
  check(
    'an SVG is a file to keep and never a page',
    svg.status === 200 && (svg.headers.get('content-disposition') ?? '').startsWith('attachment') && svg.headers.get('content-type') === 'application/octet-stream',
  );
  const png = await operator.ask(`/media/msg/${String(await put(2, 'b.png', 'image/png', small))}`);
  check('a picture still opens', png.headers.get('content-type') === 'image/png' && png.headers.get('content-disposition') === 'inline');
  check('neither may run or load anything', [svg, png].every((r) => /default-src 'none'.*sandbox/.test(r.headers.get('content-security-policy') ?? '')));
  check('and the list does not draw the SVG', !(await operator.ask('/publishing/posts')).body.includes(`src="/media/msg/1"`));
  const link = (url: string): number => extractLinks({ text: '', linkPreview: { url, title: 't', description: 'd' } } as never).length;
  check('a preview leads to the web or nowhere', ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'simplex:/x'].every((u) => link(u) === 0) && link('https://example.org/a') === 1 && link('http://example.org/') === 1);

  /* ── P11 ────────────────────────────────────────────────────────────── */
  section('Limits');
  const unit = readFileSync('deploy/cinderella.service', 'utf8');
  check('the service has a limit for memory, processor and processes', /^MemoryMax=\d+G$/m.test(unit) && /^CPUQuota=\d+%$/m.test(unit) && /^TasksMax=\d+$/m.test(unit));
  check('a request has to arrive in time', door.app.server.requestTimeout > 0 && door.app.server.requestTimeout <= 300_000 && door.app.server.timeout > 0);
  process.env['DATABASE_URL'] ??= 'postgres://u:p@127.0.0.1:1/none';
  const poolOptions = (getPool() as unknown as { options: { statement_timeout?: number; connectionTimeoutMillis?: number } }).options;
  check('a question to the database has an end', (poolOptions.statement_timeout ?? 0) > 0 && (poolOptions.connectionTimeoutMillis ?? 0) > 0);
  // The routes that take a file, read from the code, against the places nginx lets a large body through.
  const large = new Set<string>();
  for (const file of readdirSync('src/web/views').filter((f) => f.endsWith('.ts'))) {
    const text = readFileSync(join('src/web/views', file), 'utf8');
    for (const m of text.matchAll(/bodyLimit:/g)) {
      const route = [...text.slice(0, m.index).matchAll(/app\.post(?:<[\s\S]*?>)?\(\s*'([^']+)'/g)].pop()?.[1];
      if (route) large.add(route.replace(/:\w+/g, '7'));
    }
  }
  const blocks = [...nginx.matchAll(/location (~ |= )?(\S+) \{[\s\S]*?client_max_body_size (\d+)m;/g)].map((m) => ({
    fits: (p: string): boolean => (m[1] === '~ ' ? new RegExp(m[2] ?? '').test(p) : m[1] === '= ' ? m[2] === p : false),
    size: Number(m[3]),
    path: m[2],
  }));
  const missed = [...large].filter((p) => !blocks.some((b) => b.fits(p) && b.size >= 12));
  check('nginx lets a large body through where a file is sent', large.size >= 5 && missed.length === 0, `${missed.join()} of ${[...large].join()}`);
  check('and nowhere else', (blocks.find((b) => b.path === '/')?.size ?? 999) <= 2);

  /* ── P13 ────────────────────────────────────────────────────────────── */
  section('A picture that is cleared');
  const chapter = (await db.query<{ id: string }>('SELECT id FROM cinderella_recital_chapters ORDER BY ord')).rows;
  const stored = await storeChapterImage(assetRoot, small);
  const file = resolve(assetRoot, stored.relativePath);
  for (const c of chapter.slice(0, 2)) await db.query('UPDATE cinderella_recital_chapters SET image_path = $2 WHERE id = $1', [c.id, stored.relativePath]);
  const notOurs = join(assetRoot, 'something-else.jpg');
  writeFileSync(notOurs, 'x');
  const there = (p: string): boolean => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  };
  const old = new Date(Date.now() - 3 * 3600_000);
  utimesSync(file, old, old);
  utimesSync(notOurs, old, old);
  await operator.send(`/book/recital/chapter/${encodeURIComponent(chapter[0]?.id ?? '')}/image/clear`, {});
  await removeUnusedAssets(db, assetRoot);
  check('it stays while another chapter uses it', there(file));
  await operator.send(`/book/recital/chapter/${encodeURIComponent(chapter[1]?.id ?? '')}/image/clear`, {});
  utimesSync(file, new Date(), new Date());
  await removeUnusedAssets(db, assetRoot);
  check('and for an hour after it was stored', there(file));
  utimesSync(file, old, old);
  await removeUnusedAssets(db, assetRoot);
  check('and is gone with its last use', !there(file));
  check('nothing else in the folder is touched', there(notOurs));

  for (const app of open) await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nALL CHECKS PASSED ✓' : `\n${String(failures)} CHECK(S) FAILED ✗`);
  process.exit(failures === 0 ? 0 : 1);
}

function crc(b: Buffer): number {
  let c = 0xffffffff;
  for (const v of b) {
    c ^= v;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

main().catch((err: unknown) => {
  console.error('verify-hardening crashed:', err);
  process.exit(1);
});
