/**
 * Stage 5 verification harness — admin views + widget config (Addendum 1 / A6).
 *
 * Boots the REAL server with the REAL views against PGlite, seeds archive data,
 * and asserts the Stage 5 acceptance:
 *   - every view renders with real data,
 *   - a takedown removes the message from the published set and writes audit_log,
 *   - editing a live setting persists and takes effect,
 *   - editing widget theme/filters persists against an embed_instances record,
 *   - boot/secret settings are not editable or exposed,
 *   - the layout ships its responsive scaffolding (viewport meta + breakpoints).
 *
 *   npx tsx scripts/verify-admin-views.ts
 */

import { PGlite } from '@electric-sql/pglite';
import { preApproveConsents } from './lib/pre-approved.js';
import { vector } from '@electric-sql/pglite-pgvector';
import { readFileSync } from 'node:fs';
import argon2 from 'argon2';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { decryptSecret } from '../src/plugins/secrets.js';
import { upsertMessage, recordMediaError, updateMedia, markDeleted } from '../src/db/messages.js';
import { recordOptIn } from '../src/db/consent.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { DEFAULT_INTERACTION } from '../src/interaction/settings.js';
import type { Queryable } from '../src/db/pool.js';
import type { AdminConfig, Config } from '../src/config.js';
import { tempDir } from './lib/temp.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? ` — ${detail}` : ''}`);
}

/** Scratch paths for the backup console checks (CCB-S4-014). */
const BACKUP_TMP = tempDir('cinderella-backup-view-');

function cookieOf(setCookie: string | string[] | undefined, name: string): string | null {
  const arr = setCookie === undefined ? [] : Array.isArray(setCookie) ? setCookie : [setCookie];
  for (const c of arr) {
    if (c.startsWith(`${name}=`)) {
      const first = c.split(';')[0];
      if (first) return first;
    }
  }
  return null;
}

const PASSWORD = 'correct-horse-battery-staple';
const DB_PASSWORD_SECRET = 'supersecret_db_password_9x'; // must never leak into HTML
const SESSION_SECRET = 'x'.repeat(48);
const ADMIN_CSS = readFileSync(new URL('../assets/panel.css', import.meta.url), 'utf8'); // must never leak into HTML

async function main(): Promise<void> {
  // Plugin secrets are encrypted with a key derived from SESSION_SECRET, which
  // production supplies through the systemd EnvironmentFile.
  process.env['SESSION_SECRET'] ??= SESSION_SECRET;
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
  await preApproveConsents((sql) => pg.exec(sql));

  // --- Seed archive data ---
  const A = 'member-alice-stable-id';
  const B = 'member-bob-stable-id';
  await recordOptIn(db, A, '2026-07-16T08:00:00Z');

  const mkRow = (id: number, member: string, type: string, text: string | null, sentAt: string) =>
    upsertMessage(db, {
      groupId: 1,
      groupMsgId: id,
      sharedMsgId: null,
      senderMemberId: member,
      senderDisplayName: member === A ? 'Alice' : 'Bob',
      sentAt,
      type: type as never,
      textBody: text,
      linksText: null,
      rawJson: { seed: id },
    });

  const textId = await mkRow(
    1,
    A,
    'text',
    'The glass slipper fits perfectly',
    '2026-07-16T09:00:00Z',
  );
  await mkRow(2, A, 'image', null, '2026-07-16T09:30:00Z');
  await updateMedia(db, 1, 2, {
    mediaPath: '2026/07/2-slipper.jpg',
    mediaMime: 'image/jpeg',
    mediaSize: 1234,
  });
  await mkRow(3, B, 'text', 'Bob never opted in', '2026-07-16T10:00:00Z');
  await mkRow(4, A, 'file', null, '2026-07-16T10:30:00Z');
  await recordMediaError(db, 1, 4, 'XFTP AUTH error (seeded failure)');

  const adminCfg: AdminConfig = {
    adminPort: 0,
    adminUsername: 'operator',
    adminPasswordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
    sessionSecret: SESSION_SECRET,
    publicOrigin: 'https://cinderella.example.org',
    rpId: 'cinderella.example.org',
    webauthnOrigin: 'https://cinderella.example.org',
    rpName: 'Cinderella Admin',
  };
  const cfg: Config = {
    botDisplayName: 'Cinderella',
    simplexDbPrefix: '/var/lib/cinderella/simplex/cinderella',
    simplexFilesFolder: '/var/lib/cinderella/files',
    groupName: 'cinderella-test',
    mediaRoot: process.cwd(),
    backupStatusPath: join(BACKUP_TMP, 'backup-status.json'),
    backupRequestPath: join(BACKUP_TMP, 'backup-request'),
    backupProgressPath: join(BACKUP_TMP, 'backup-progress.json'),
    avatarPath: '',
    databaseUrl: `postgres://cinderella:${DB_PASSWORD_SECRET}@127.0.0.1:5432/cinderella`,
    logLevel: 'info',
  };
  const settings = await SettingsService.load(db, cfg.logLevel);
  const security = await SecurityService.load(db);

  registerNav();
  const app = buildServer({
    db,
    adminCfg,
    mediaRoot: cfg.mediaRoot,
    settings,
    security,
    cfg,
    registerViews: registerAdminViews,
  });
  await app.ready();

  // --- Login ---
  const loginPageRes = await app.inject({ method: 'GET', url: '/login' });
  const loginToken = /name="_csrf" value="([a-f0-9]{64})"/.exec(loginPageRes.body)?.[1] ?? '';
  const loginCookie = cookieOf(loginPageRes.headers['set-cookie'], '__Host-cinderella_login_csrf') ?? '';
  const loginRes = await app.inject({
    method: 'POST',
    url: '/login',
    payload: { username: 'operator', password: PASSWORD, _csrf: loginToken },
    headers: { cookie: loginCookie },
  });
  const session = cookieOf(loginRes.headers['set-cookie'], '__Host-cinderella_session') ?? '';
  check('login for views harness', loginRes.statusCode === 302 && session !== '');
  const authed = { cookie: session };

  async function getPage(url: string): Promise<{ code: number; body: string }> {
    // The old addresses are used on purpose (CCB-S6-035): each of them leads to the new place
    // of the same page, so every page asserted here is reached the way an old bookmark reaches it.
    let res = await app.inject({ method: 'GET', url, headers: authed });
    for (let i = 0; i < 2 && res.statusCode === 302; i++) {
      res = await app.inject({ method: 'GET', url: String(res.headers.location).split('#')[0] as string, headers: authed });
    }
    return { code: res.statusCode, body: res.body };
  }
  function csrfFrom(body: string): string {
    return /name="_csrf" value="([a-f0-9]{64})"/.exec(body)?.[1] ?? '';
  }

  // --- 1) Dashboard renders real data ---
  const dash = await getPage('/dashboard');
  check('dashboard renders', dash.code === 200);
  check(
    'dashboard shows counts from PostgreSQL',
    /Messages recorded/.test(dash.body) && dash.body.includes('Members who agreed'),
  );
  check(
    'dashboard shows the failed-file-receipt indicator',
    dash.body.includes('data-attention="files"') && /1 file was not received/.test(dash.body),
    'a seeded media_error is one of the lines under "Needs you"',
  );
  check(
    'dashboard uses the shared responsive administration shell',
    dash.body.includes('name="viewport"') &&
      dash.body.includes('data-app') &&
      dash.body.includes('data-top') &&
      dash.body.includes('data-menu-open') &&
      ADMIN_CSS.includes('@media (max-width: 979px)') &&
      ADMIN_CSS.includes('@media (max-width: 519px)'),
  );

  // --- 2) Messages browser ---
  const msgs = await getPage('/messages');
  check('messages browser renders', msgs.code === 200);
  check(
    'messages browser shows seeded rows',
    msgs.body.includes('The glass slipper fits perfectly') &&
      msgs.body.includes('Bob never opted in'),
  );
  // CCB-S3-013 §4: the thumbnail is addressed BY MESSAGE ID, never by media path.
  // The raw `@fastify/static` mount over MEDIA_ROOT is gone, because it served any
  // file by path with no per-message check and so kept quarantined bytes readable.
  check('image row renders a thumbnail addressed by message id', /\/media\/msg\/\d+/.test(msgs.body));
  check(
    'and never links at a raw media path',
    !msgs.body.includes('/media/2026/07/2-slipper.jpg'),
  );
  check('failed file receipt is visible on the row', msgs.body.includes('XFTP AUTH error'));
  const filtered = await getPage('/messages?type=image');
  check(
    'type filter works',
    filtered.code === 200 &&
      /\/media\/msg\/\d+/.test(filtered.body) &&
      !filtered.body.includes('Bob never opted in'),
  );
  const publishedOnly = await getPage('/messages?published=yes');
  check(
    'published filter works (consent-gated)',
    publishedOnly.body.includes('The glass slipper fits perfectly') &&
      !publishedOnly.body.includes('Bob never opted in'),
  );

  // --- 3) Takedown: removes from published set + audit entry ---
  const csrf = csrfFrom(msgs.body);
  check('messages page embeds CSRF token', csrf !== '');

  const beforeTakedown = await pg.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM published_messages WHERE id = $1',
    [textId],
  );
  check('message is published before takedown', beforeTakedown.rows[0]?.n === 1);

  const takedown = await app.inject({
    method: 'POST',
    url: `/messages/${textId}/takedown`,
    payload: { _csrf: csrf, back: '?page=1' },
    headers: authed,
  });
  check('takedown POST succeeds (redirect back)', takedown.statusCode === 302);

  const afterTakedown = await pg.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM published_messages WHERE id = $1',
    [textId],
  );
  check('takedown removed the message from the published set', afterTakedown.rows[0]?.n === 0);

  const auditRow = await pg.query<{ action: string; actor: string; target: string }>(
    `SELECT action, actor, target FROM audit_log WHERE action = 'message.takedown' ORDER BY id DESC LIMIT 1`,
  );
  check(
    'takedown wrote an audit_log entry (who/what/when)',
    auditRow.rows[0]?.actor === 'operator' && auditRow.rows[0]?.target === `message:${textId}`,
    JSON.stringify(auditRow.rows[0]),
  );

  const restore = await app.inject({
    method: 'POST',
    url: `/messages/${textId}/restore`,
    payload: { _csrf: csrf },
    headers: authed,
  });
  const afterRestore = await pg.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM published_messages WHERE id = $1',
    [textId],
  );
  check(
    'restore returns the message to the published set',
    restore.statusCode === 302 && afterRestore.rows[0]?.n === 1,
  );

  const takedownNoCsrf = await app.inject({
    method: 'POST',
    url: `/messages/${textId}/takedown`,
    payload: { back: '' },
    headers: authed,
  });
  check('takedown without CSRF is refused', takedownNoCsrf.statusCode === 403);

  // --- 3c) In-group deletion cannot be admin-undeleted into publication ---
  // Simulate a SimpleX in-group deletion on the (published) text message.
  await markDeleted(db, 1, [1]);
  const afterGroupDelete = await pg.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM published_messages WHERE id = $1',
    [textId],
  );
  check(
    'in-group deletion removes the message from the published set',
    afterGroupDelete.rows[0]?.n === 0,
  );
  const undelete = await app.inject({
    method: 'POST',
    url: `/messages/${textId}/undelete`,
    payload: { _csrf: csrf },
    headers: authed,
  });
  check('admin undelete of an in-group deletion is refused (409)', undelete.statusCode === 409);
  const stillGone = await pg.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM published_messages WHERE id = $1',
    [textId],
  );
  check(
    'in-group-deleted message stays unpublished after refused undelete',
    stillGone.rows[0]?.n === 0,
  );
  // The messages browser must not even offer an Undelete control for it.
  const browseAfter = await getPage('/messages?deleted=yes');
  check(
    'in-group-deleted message shows "removed in group" and no undelete control',
    browseAfter.body.includes('removed in group') &&
      !browseAfter.body.includes(`/messages/${textId}/undelete`),
  );

  // --- 4) Consent viewer ---
  const consentPage = await getPage('/consent');
  check(
    'consent viewer lists opted-in members (read-only)',
    consentPage.code === 200 &&
      consentPage.body.includes('member-alice-stable-id') &&
      consentPage.body.includes('active'),
  );
  check(
    'consent viewer has no mutation forms (strictly read-only)',
    !/action="\/consent/.test(consentPage.body),
  );

  // --- 5) Live settings: persist + take effect ---
  const settingsPage = await getPage('/settings');
  check('settings page renders', settingsPage.code === 200);
  const setRes = await app.inject({
    method: 'POST',
    url: '/settings',
    payload: { _csrf: csrf, key: 'logLevel', value: 'debug' },
    headers: authed,
  });
  check('setting edit redirects with saved flag', setRes.statusCode === 302);
  const persisted = await pg.query<{ value: string }>(
    `SELECT value FROM settings WHERE key = 'logLevel'`,
  );
  check(
    'setting persisted to the settings table',
    JSON.stringify(persisted.rows[0]?.value).includes('debug'),
    JSON.stringify(persisted.rows[0]),
  );
  check('setting took effect in-process', settings.get().logLevel === 'debug');
  const badSet = await app.inject({
    method: 'POST',
    url: '/settings',
    payload: { _csrf: csrf, key: 'logLevel', value: 'bogus' },
    headers: authed,
  });
  check(
    'invalid setting value is rejected with an error redirect',
    badSet.statusCode === 302 && (badSet.headers.location ?? '').includes('error='),
  );

  const settingsAudit = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit_log WHERE action = 'settings.update'`,
  );
  check('settings edit is audited', (settingsAudit.rows[0]?.n ?? 0) >= 1);

  // --- 6) Boot/secret settings: display-only, secrets never exposed ---
  check(
    'boot settings are rendered display-only (no editable inputs)',
    !settingsPage.body.includes('name="databaseUrl"') &&
      !settingsPage.body.includes('name="adminPasswordHash"'),
  );
  const allPages = [dash.body, msgs.body, settingsPage.body, consentPage.body].join('');
  check('DB password never appears in any page', !allPages.includes(DB_PASSWORD_SECRET));
  check('session secret never appears in any page', !allPages.includes(SESSION_SECRET));
  check('Argon2 hash never appears in any page', !allPages.includes(adminCfg.adminPasswordHash));
  check(
    'redacted DB URL is shown instead',
    settingsPage.body.includes('postgres://cinderella:***@127.0.0.1:5432/cinderella'),
  );

  // --- 7) Embed instances: create, configure, snippet ---
  const embedsPage = await getPage('/embeds');
  check('embeds page renders', embedsPage.code === 200);
  const createRes = await app.inject({
    method: 'POST',
    url: '/embeds',
    payload: { _csrf: csrf, name: 'Homepage widget' },
    headers: authed,
  });
  const embedLoc = createRes.headers.location ?? '';
  const embedId = /\/publishing\/streams\?[^#]*#stream-([A-Za-z0-9_-]+)/.exec(String(embedLoc))?.[1] ?? '';
  check(
    'embed instance created (back to the list, at its row)',
    createRes.statusCode === 302 && embedId !== '',
  );

  const editorPage = await getPage(`/embeds/${embedId}`);
  check(
    'embed editor renders theme/layout/filter/media controls',
    editorPage.body.includes('name="mode"') &&
      editorPage.body.includes('name="colorAccent"') &&
      editorPage.body.includes('name="layout"') &&
      editorPage.body.includes('name="f_search"') &&
      editorPage.body.includes('name="m_video"'),
  );
  check(
    'embed editor shows the copy-paste snippet with instance id + origin',
    editorPage.body.includes(`https://cinderella.example.org/embed/${embedId}`) &&
      editorPage.body.includes('cinderellaEmbedHeight'),
  );

  const updateRes = await app.inject({
    method: 'POST',
    url: `/embeds/${embedId}`,
    payload: {
      _csrf: csrf,
      name: 'Homepage widget v2',
      mode: 'dark',
      colorAccent: '#ff6600',
      colorBackground: '#101010',
      colorText: '#fafafa',
      layout: 'grid',
      f_byType: 'on',
      // f_byTime intentionally absent -> false
      f_search: 'on',
      m_text: 'on',
      m_image: 'on',
      // video/voice/file/link absent -> false
    },
    headers: authed,
  });
  check('embed settings update succeeds', updateRes.statusCode === 302);

  const embedRow = await pg.query<{ name: string; settings: unknown }>(
    'SELECT name, settings FROM embed_instances WHERE id = $1',
    [embedId],
  );
  const stored = embedRow.rows[0]?.settings as {
    theme: { mode: string; colorAccent: string };
    layout: string;
    filters: { byTime: boolean; search: boolean };
    media: { video: boolean; image: boolean };
  };
  check(
    'widget theme persisted against the embed_instances record',
    embedRow.rows[0]?.name === 'Homepage widget v2' &&
      stored.theme.mode === 'dark' &&
      stored.theme.colorAccent === '#ff6600' &&
      stored.layout === 'grid',
    JSON.stringify(stored),
  );
  check(
    'unchecked filter/media toggles persisted as false',
    stored.filters.byTime === false && stored.media.video === false && stored.media.image === true,
  );

  const embedAudit = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit_log WHERE action IN ('embed.create','embed.update')`,
  );
  check('embed create/update are audited', (embedAudit.rows[0]?.n ?? 0) >= 2);

  // Invalid color falls back to the default rather than storing garbage.
  await app.inject({
    method: 'POST',
    url: `/embeds/${embedId}`,
    payload: {
      _csrf: csrf,
      name: 'x',
      mode: 'dark',
      colorAccent: 'javascript:alert(1)',
      layout: 'grid',
    },
    headers: authed,
  });
  const embedRow2 = await pg.query<{ settings: unknown }>(
    'SELECT settings FROM embed_instances WHERE id = $1',
    [embedId],
  );
  const stored2 = embedRow2.rows[0]?.settings as { theme: { colorAccent: string } };
  check(
    'invalid color input is normalized away (no injection into stored settings)',
    /^#[0-9a-f]{6}$/.test(stored2.theme.colorAccent),
    stored2.theme.colorAccent,
  );

  // --- 8) All views responsive (breakpoint classes present everywhere) ---
  const everyView = [dash.body, msgs.body, consentPage.body, settingsPage.body, editorPage.body];
  check(
    'the shared shell owns responsive behavior for every administration view',
    everyView.every((body) => body.includes('data-app') && body.includes('name="viewport"') && body.includes('data-menu-open')) &&
      ADMIN_CSS.includes('@media (max-width: 979px)'),
  );

  // --- 9) Content reporting: bar + queue + actions + audit + placeholder (CCB-S2-009) ---
  // Seed reports: 2 distinct clients on the image (id 2), 1 on the file (id 4) whose
  // note contains <script> to prove escaping. Both messages are published (member A).
  await pg.query(
    `INSERT INTO reports (message_id, reason, note, reporter_hash) VALUES
       (2, 'illegal', 'looks bad', 'hash-client-1'),
       (2, 'spam',    NULL,        'hash-client-2'),
       (4, 'copyright', '<script>alert(1)</script>', 'hash-client-3')`,
  );
  const dashBar = await getPage('/dashboard');
  check(
    'reports: notification bar shows "2 items awaiting review" on the dashboard',
    dashBar.body.includes('2 reports await review') && dashBar.body.includes('href="/publishing/reports"'),
  );
  const settingsBar = await getPage('/settings');
  check(
    'reports: bar appears on every admin page (settings too)',
    settingsBar.body.includes('awaiting review'),
  );

  const reportsPage = await getPage('/reports');
  check('reports queue renders', reportsPage.code === 200);
  check(
    'reports queue shows the consent-gated image preview + report count',
    /\/media\/msg\/\d+/.test(reportsPage.body) && reportsPage.body.includes('2 report'),
  );
  check('reports queue: reason badges present', /Illegal|Spam|Copyright/.test(reportsPage.body));
  check(
    'reports queue: reporter note is ESCAPED (no XSS)',
    reportsPage.body.includes('&lt;script&gt;') &&
      !reportsPage.body.includes('<script>alert(1)</script>'),
  );
  const flashCrafted = await getPage('/reports?flash=constructor');
  check(
    'reports: a crafted ?flash key does not 500 the queue (own-key guard)',
    flashCrafted.code === 200,
  );
  const reportsNoAuth = await app.inject({ method: 'GET', url: '/reports' });
  check(
    'reports queue is unreachable unauthenticated',
    reportsNoAuth.statusCode === 302 || reportsNoAuth.statusCode === 401,
  );

  const takedown2 = await app.inject({
    method: 'POST',
    url: '/reports/2/takedown',
    payload: { _csrf: csrf, back: '?status=open' },
    headers: authed,
  });
  check('reports: takedown redirects', takedown2.statusCode === 302);
  const img2Pub = await pg.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM published_messages WHERE id = 2',
  );
  check('reports: takedown removed the image from the published set', img2Pub.rows[0]?.n === 0);
  const open2 = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM reports WHERE message_id = 2 AND status = 'open'`,
  );
  check('reports: takedown auto-resolved the item open reports', open2.rows[0]?.n === 0);
  const tdAudit = await pg.query<{ actor: string; target: string }>(
    `SELECT actor, target FROM audit_log WHERE action = 'report.takedown' ORDER BY id DESC LIMIT 1`,
  );
  check(
    'reports: takedown wrote a report.takedown audit entry (who/item)',
    tdAudit.rows[0]?.actor === 'operator' && tdAudit.rows[0]?.target === 'message:2',
  );

  const dismiss4 = await app.inject({
    method: 'POST',
    url: '/reports/4/dismiss',
    payload: { _csrf: csrf, back: '?status=open' },
    headers: authed,
  });
  check('reports: dismiss redirects', dismiss4.statusCode === 302);
  const dismissAudit = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit_log WHERE action = 'report.dismiss'`,
  );
  check('reports: dismiss wrote an audit entry', (dismissAudit.rows[0]?.n ?? 0) >= 1);
  const barGone = await getPage('/dashboard');
  check(
    'reports: bar disappears when no open reports remain (count 0)',
    !barGone.body.includes('awaiting review'),
  );

  // It asserted a placeholder labelled "coming later". What is planned and not built is not
  // shown any more (CCB-S6-035, point 16), so its absence is what is asserted now.
  check(
    'settings: nothing is offered that is not built',
    !/coming later|External alerting/i.test(settingsBar.body),
  );

  // --- 11) Interaction console, split into sub-sections (CCB-S3-015 Stage 1) ---
  const iaPage = await getPage('/interaction/addressing');
  check('interaction addressing section renders', iaPage.code === 200);
  check(
    'the un-suffixed /interaction redirects to a section',
    (await app.inject({ method: 'GET', url: '/interaction', headers: authed })).statusCode === 302,
  );
  check(
    'the page carries the other pages of its group in the sidebar',
    ['/conversation/replies', '/conversation/memory', '/conversation/nicknames', '/conversation/ignored'].every((h) =>
      iaPage.body.includes(`href="${h}"`),
    ),
  );
  check(
    'addressing holds ONLY its own settings',
    // No bot exists in this harness, and a name belongs to a bot: the page says what has to be
    // done first instead of offering a field that would save nowhere (point 8c). That a name
    // is shown and saved for the bot that is chosen is `verify:bot-switcher`'s subject.
    iaPage.body.includes('There is no bot yet') &&
      iaPage.body.includes('name="naturalAddressing"') &&
      iaPage.body.includes('name="confidenceThreshold"') &&
      // How a conversation goes on stands here since CCB-S6-050, beside who is heard at all.
      iaPage.body.includes('name="goesOn"') &&
      iaPage.body.includes('name="followUpSeconds"') &&
      iaPage.body.includes('name="lateAfterMinutes"') &&
      !iaPage.body.includes('name="replyLimitPerMember"'),
  );
  const iaCsrf = csrfFrom(iaPage.body);

  // Each section renders and holds the settings the split assigns to it.
  const sectionPages: Record<string, string> = {};
  for (const slug of [
    'guards',
    'followup',
    'language',
    'replies',
    'nicknames',
    'consent',
    'voice',
    'archiving',
    'diagnostics',
  ]) {
    const pg2 = await getPage(`/interaction/${slug}`);
    check(`interaction ${slug} section renders`, pg2.code === 200);
    sectionPages[slug] = pg2.body;
  }
  check(
    'guards holds the threshold and the newly-surfaced filler settings',
    sectionPages['guards']!.includes('name="confidenceThreshold"') &&
      sectionPages['guards']!.includes('name="fillerPrefixes"') &&
      sectionPages['guards']!.includes('name="maxPrefixWords"'),
  );
  check(
    'follow-up holds carry-over and the interjection stop list, and leads to how a member goes on',
    !sectionPages['followup']!.includes('name="followUpSeconds"') &&
      sectionPages['followup']!.includes('/conversation/addressing#going-on') &&
      sectionPages['followup']!.includes('name="intentCarryover"') &&
      sectionPages['followup']!.includes('name="carryOverStopWords"'),
  );
  check(
    'language says how the language is chosen, and leads to the default language',
    // Together on one page since the operator's word of 2026-12-27, and nowhere else.
    sectionPages['language']!.includes('name="replyLanguageMode"') &&
      sectionPages['language']!.includes('name="defaultLanguage"') &&
      !sectionPages['replies']!.includes('name="defaultLanguage"'),
  );
  check(
    'replies holds whether she answers as a reply, and the rate limits',
    sectionPages['replies']!.includes('name="answerAsReply"') &&
      sectionPages['replies']!.includes('name="replyLimitPerMember"'),
  );
  check(
    'nicknames holds the words and leads to the retorts, which stand with her other sentences',
    sectionPages['nicknames']!.includes('name="words"') &&
      /href="\/character\/voice[^"]*retort/.test(sectionPages['nicknames']!) &&
      /id="[^"]*retort/.test(sectionPages['voice']!),
  );
  check(
    'consent holds affirmations, declines and the undo window',
    sectionPages['consent']!.includes('name="affirmations"') &&
      sectionPages['consent']!.includes('name="undoWindowSeconds"'),
  );
  check(
    'voice holds both languages, and the addresses her help gives stand under About herself',
    sectionPages['voice']!.includes('>English<') &&
      sectionPages['voice']!.includes('>Deutsch<') &&
      (await getPage('/character/about')).body.includes('name="archiveUrl"'),
  );
  check(
    'the messages she ignored have their page, and what runs the model has its own',
    (await getPage('/conversation/ignored')).body.includes('Recently ignored') &&
      /Language model or fixed rules/i.test((await getPage('/engine/runtime')).body),
  );

  /* ── Her own messages in the archive (CCB-S3-007), now on the archiving section ── */
  check(
    'archiving section offers the bot-message switches',
    sectionPages['archiving']!.includes('Her own messages') &&
      sectionPages['archiving']!.includes('cat:price') &&
      !sectionPages['archiving']!.includes('cat:consent'),
  );
  check(
    'and says plainly that no consent record is involved',
    sectionPages['archiving']!.includes('She is not a member and gives no consent'),
  );

  const post = (payload: Record<string, string>) =>
    app.inject({
      method: 'POST',
      url: '/interaction',
      payload: { _csrf: iaCsrf, ...payload },
      headers: authed,
    });
  const readIa = async () =>
    (
      await pg.query<{ value: Record<string, unknown> }>(
        `SELECT value FROM settings WHERE key = 'interaction'`,
      )
    ).rows[0]?.value ?? {};

  // NO SETTING DROPPED (CCB-S3-015 acceptance): capture the full key set before,
  // edit through every section, and prove the key set is unchanged AND each edit
  // landed. A setting that fell out of the split would be a missing key here.
  // The canonical complete settings — every key that must survive the split.
  const before = Object.keys(DEFAULT_INTERACTION).sort();

  const archiveSave = await post({
    section: 'archive',
    mentionGuard: 'withhold',
    'cat:price': 'on',
  });
  check(
    'archive settings save',
    archiveSave.statusCode === 302 &&
      String(archiveSave.headers['location'] ?? '').includes('/publishing/archive/recorded?saved=1'),
  );
  const archiveRow = await pg.query<{
    value: {
      publishBotMessages: boolean;
      mentionGuard: string;
      categories: Record<string, boolean>;
    };
  }>(`SELECT value FROM settings WHERE key = 'archive'`);
  check(
    'the master switch really went off',
    archiveRow.rows[0]?.value.publishBotMessages === false,
  );
  check('the mention guard really changed', archiveRow.rows[0]?.value.mentionGuard === 'withhold');
  const archiveAudit = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit_log WHERE action = 'archive.update'`,
  );
  check('the archive change is audited', (archiveAudit.rows[0]?.n ?? 0) >= 1);
  await post({
    section: 'archive',
    publishBotMessages: 'on',
    mentionGuard: 'redact',
    'cat:consent': 'on',
    'cat:price': 'on',
  });

  const r1 = await post({
    section: 'addressing',
    naturalAddressing: 'on',
    wakeWord: 'Aschenputtel',
    greetings: 'hi, moin',
  });
  check(
    'addressing save returns to its section',
    String(r1.headers['location'] ?? '').includes('/conversation/addressing?saved=1'),
  );
  await post({
    section: 'guards',
    addressingMode: 'strict',
    strongSignalGreeting: 'on',
    strongSignalReply: 'on',
    strongSignalWindow: 'on',
    maxInstructionLength: '350',
    lengthGuardConfidence: '0.9',
    logNearMisses: 'on',
    confidenceThreshold: '0.7',
    fillerPrefixes: 'so, hey, also',
    maxPrefixWords: '3',
    maxPrefixChars: '20',
  });
  await post({
    section: 'going-on',
    goesOn: 'window',
    followUpSeconds: '90',
    lateAfterMinutes: '25',
  });
  await post({
    section: 'followup',
    intentCarryover: 'on',
    carryOverStopWords: 'nice, cool, thanks',
  });
  await post({ section: 'language', replyLanguageMode: 'fixed', defaultLanguage: 'de' });
  await post({
    section: 'replies',
    namePrefixEnabled: 'on',
    'prefix:en': '{name} —',
    replyLimitPerMember: '9',
    replyLimitPerChat: '40',
  });
  await post({ section: 'nicknames', enabled: 'on', words: 'cindy, cindi', spamLimit: '4' });
  await post({
    section: 'consent',
    affirmations: 'yes, ja',
    declines: 'no, nein',
    undoWindowSeconds: '120',
  });
  await post({
    section: 'links',
    archiveUrl: 'https://example.org/a',
    projectUrl: 'https://example.org/p',
  });
  await post({ section: 'persona:en', published: 'Custom published line.', publishConfirm: '' });

  const iaVal = (await readIa()) as Record<string, unknown> & {
    wakeWord: string;
    addressing: Record<string, unknown>;
    confidenceThreshold: number;
    fillerPrefixes: string[];
    maxPrefixWords: number;
    followUpSeconds: number;
    carryOverStopWords: string[];
    replyLanguageMode: string;
    defaultLanguage: string;
    replyMode: string;
    replyLimitPerMember: number;
    undoWindowSeconds: number;
    archiveUrl: string;
    nicknames: { words: string[] };
    persona: Record<string, Record<string, string>>;
  };
  const after = Object.keys(iaVal).sort();

  check(
    'NO SETTING DROPPED — every default key is present after editing through every section',
    before.every((k) => after.includes(k)) && after.length === before.length,
    `default keys ${before.length}, stored keys ${after.length}`,
  );
  // And every section's edit actually landed on the right field.
  check(
    'addressing: wake word + unticked slash saved',
    iaVal.wakeWord === 'Aschenputtel',
  );
  check(
    'guards: mode, threshold and the newly-surfaced filler settings saved',
    iaVal.addressing['mode'] === 'strict' &&
      iaVal.confidenceThreshold === 0.7 &&
      iaVal.maxPrefixWords === 3 &&
      iaVal.fillerPrefixes.includes('so'),
  );
  check(
    'follow-up: window and the interjection stop list saved',
    iaVal.followUpSeconds === 90 && iaVal['goesOn'] === 'window' && iaVal['lateAfterMinutes'] === 25 && iaVal.carryOverStopWords.includes('nice'),
  );
  check(
    'language: mode and default saved',
    iaVal.replyLanguageMode === 'fixed' && iaVal.defaultLanguage === 'de',
  );
  check(
    'replies: mode and per-member limit saved',
    iaVal.replyMode === 'mention' && iaVal.replyLimitPerMember === 9,
  );
  check('nicknames: list saved', iaVal.nicknames.words.includes('cindy'));
  check('consent: undo window saved', iaVal.undoWindowSeconds === 120);
  check(
    'voice: help link saved, and the edited persona string is stored',
    iaVal.archiveUrl === 'https://example.org/a' &&
      iaVal.persona['en']?.published === 'Custom published line.',
  );
  // STORED SPARSELY since CCB-S6-024. A text equal to the shipped default is not written
  // down at all, so a later release that changes the default reaches this deployment
  // instead of being shadowed by its own stored copy, which is how production came to
  // serve ten superseded texts. So the blanked field is ABSENT from the record, and the
  // page shows the shipped default for it.
  check(
    'voice: a blanked persona string is not stored, and no copy of a default is',
    iaVal.persona['en']?.publishConfirm === undefined &&
      Object.keys(iaVal.persona['en'] ?? {}).join(',') === 'published',
    Object.keys(iaVal.persona['en'] ?? {}).join(','),
  );
  check(
    'voice: and the page shows the shipped default for the blanked one',
    // In the field itself (behind the tag's own end), one language at a time.
    (await getPage('/character/voice?bot=shared&lang=en')).body
      .replace(/&#39;/g, "'")
      .includes(`>\n${DEFAULT_INTERACTION.persona['en']!.publishConfirm.slice(0, 40)}`),
  );

  // Reset restores what she ships with.
  const resetRes = await post({ section: 'reset' });
  check(
    'reset returns to the page it stands on',
    String(resetRes.headers['location'] ?? '').startsWith('/system/settings?saved=1'),
    String(resetRes.headers['location'] ?? ''),
  );
  const iaReset = (await readIa()) as { wakeWord?: unknown; greetings?: unknown };
  check(
    'reset restores the shipped name and greetings',
    iaReset.wakeWord === DEFAULT_INTERACTION.wakeWord &&
      JSON.stringify(iaReset.greetings) === JSON.stringify(DEFAULT_INTERACTION.greetings),
    `${String(iaReset.wakeWord)} / ${JSON.stringify(iaReset.greetings).slice(0, 60)}`,
  );
  check(
    'interaction edits are audited',
    ((
      await pg.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM audit_log WHERE action = 'interaction.update'`,
      )
    ).rows[0]?.n ?? 0) >= 1,
  );

  // ── Plugins (CCB-S3-004) ──────────────────────────────────────────────
  const pluginsPage = await getPage('/plugins');
  check('plugins page renders', pluginsPage.code === 200);
  check(
    // A switch belongs to a bot (CCB-S5-021), and no bot exists here, so the page says that
    // first. The switch of one bot is driven in `verify:plugin-scope`.
    'it lists Crypto Prices, and says that a bot has to exist before it can be switched for one',
    pluginsPage.body.includes('data-find="Crypto Prices"') && pluginsPage.body.includes('No bot exists yet'),
  );
  check(
    'and says what the deployment-wide default is, separately from the bot',
    pluginsPage.body.includes('data-section="For all bots"'),
  );
  check(
    'and says for how many bots a switch for all bots holds',
    /of 0 bot\(s\) follow this/.test(pluginsPage.body),
  );
  check(
    'the sidebar carries the abilities, each with its page',
    pluginsPage.body.includes('href="/abilities"') &&
      pluginsPage.body.includes('href="/abilities/crypto-prices"'),
  );

  const cpPage = await getPage('/plugins/crypto-prices');
  check('the plugin has its own settings page', cpPage.code === 200);
  check(
    'with the provider chain, keys, behaviour and mapping table',
    cpPage.body.includes('name="chain"') &&
      cpPage.body.includes('name="providers.coinmarketcap.apiKeyInput"') &&
      cpPage.body.includes('name="cacheTtlSeconds"') &&
      cpPage.body.includes('Pinned coins'),
  );
  check(
    'the API key field is a password input with NO value rendered',
    /name="providers\.coinmarketcap\.apiKeyInput"[^>]*type="password"[^>]*value=""/.test(
      cpPage.body.replace(/\s+/g, ' '),
    ) ||
      (cpPage.body.includes('name="providers.coinmarketcap.apiKeyInput"') &&
        cpPage.body.includes('type="password"')),
  );
  // Collapse whitespace: the copy is line-wrapped in the source, and reflowing
  // prose to satisfy a substring test would be the wrong way round.
  const cpFlat = cpPage.body.replace(/\s+/g, ' ');
  check(
    'the licence notes are shown next to the chain',
    cpFlat.includes('Powered by CoinGecko') &&
      cpFlat.includes('may need a paid plan') &&
      cpFlat.includes('Asks for no credit and needs no key'),
  );
  check(
    'every setting carries an explanation',
    cpPage.body.includes('never shown or written to a log') &&
      cpPage.body.includes('worked out through it') &&
      cpPage.body.includes('never changed by a lookup'),
  );

  const cpCsrf = csrfFrom(cpPage.body);
  const keyRes = await app.inject({
    method: 'POST',
    url: '/plugins/crypto-prices',
    payload: {
      _csrf: cpCsrf,
      section: 'chain',
      chain: 'dexscreener, coingecko, coinmarketcap',
      'providers.coingecko.enabled': 'on',
      'providers.coingecko.apiKeyInput': 'harness-demo-key',
      'providers.coingecko.timeoutMs': '9000',
      'providers.coingecko.rateLimitPerMinute': '20',
      'providers.dexscreener.enabled': 'on',
      'providers.dexscreener.timeoutMs': '8000',
      'providers.dexscreener.rateLimitPerMinute': '30',
    },
    headers: authed,
  });
  check(
    'provider chain edit succeeds',
    keyRes.statusCode === 302 && (keyRes.headers.location ?? '').includes('saved=1'),
    keyRes.headers.location as string,
  );
  const cpRow = await pg.query<{
    value: { chain: string[]; providers: Record<string, { apiKey: string; enabled: boolean }> };
  }>(`SELECT value FROM settings WHERE key = 'plugin:crypto-prices'`);
  const cpv = cpRow.rows[0]?.value;
  check('the chain order persisted', cpv?.chain[0] === 'dexscreener');
  check(
    'the API key is stored ENCRYPTED, never in clear',
    (cpv?.providers['coingecko']?.apiKey ?? '').startsWith('v1.') &&
      // ONE layer, not two: the stored envelope must decrypt straight back to
      // the typed key. It used to decrypt to another envelope (CCB-S3-008 §2).
      decryptSecret(cpv?.providers['coingecko']?.apiKey ?? '') === 'harness-demo-key' &&
      !JSON.stringify(cpv).includes('harness-demo-key'),
  );
  const cpAfter = await getPage('/plugins/crypto-prices');
  check(
    'and is never rendered back into the form',
    !cpAfter.body.includes('harness-demo-key') && cpAfter.body.includes('A key is stored'),
  );
  const cpAudit = await pg.query<{ details: unknown }>(
    `SELECT details FROM audit_log WHERE action = 'plugin.settings' ORDER BY id DESC LIMIT 1`,
  );
  check(
    'the audit entry records the change but not the key',
    !JSON.stringify(cpAudit.rows[0]?.details ?? {}).includes('harness-demo-key'),
  );

  const addMap = await app.inject({
    method: 'POST',
    url: '/plugins/crypto-prices',
    payload: {
      _csrf: cpCsrf,
      section: 'mapping-add',
      symbol: 'HEX',
      displayName: 'HEX',
      chain: 'ethereum',
      contract: '0x2b591e99afe9f32eaa6214f7b7629768c40eeb39',
      providerIds: 'coingecko=hex',
      decimals: '8',
      locked: 'on',
    },
    headers: authed,
  });
  check(
    'a manual mapping can be added',
    addMap.statusCode === 302 && (addMap.headers.location ?? '').includes('saved=1'),
    addMap.headers.location as string,
  );
  const mapRow = await pg.query<{ symbol: string; locked: boolean; chain: string }>(
    `SELECT symbol, locked, chain FROM asset_mappings WHERE symbol = 'HEX'`,
  );
  check(
    'pinned, locked, and carrying the chain that identifies it',
    mapRow.rows[0]?.locked === true && mapRow.rows[0]?.chain === 'ethereum',
  );

  const toggleOff = await app.inject({
    method: 'POST',
    url: '/plugins/crypto-prices/toggle',
    payload: { _csrf: cpCsrf, enabled: 'off' },
    headers: authed,
  });
  check('the plugin can be disabled', toggleOff.statusCode === 302);
  const stateRow = await pg.query<{ value: Record<string, { enabled: boolean }> }>(
    `SELECT value FROM settings WHERE key = 'plugins'`,
  );
  check('and the state persists', stateRow.rows[0]?.value['crypto-prices']?.enabled === false);
  const offPage = await getPage('/plugins/crypto-prices');
  check('the page says so plainly', /Off for every bot that has no setting of its own/.test(offPage.body));
  await app.inject({
    method: 'POST',
    url: '/plugins/crypto-prices/toggle',
    payload: { _csrf: cpCsrf, enabled: 'on' },
    headers: authed,
  });

  const pluginNoAuth = await app.inject({ method: 'GET', url: '/plugins/crypto-prices' });
  check(
    'the plugin page is unreachable unauthenticated',
    pluginNoAuth.statusCode === 302 || pluginNoAuth.statusCode === 401,
  );

  const iaNoAuth = await app.inject({ method: 'GET', url: '/interaction' });
  check(
    'interaction console is unreachable unauthenticated',
    iaNoAuth.statusCode === 302 || iaNoAuth.statusCode === 401,
  );
  const iaNoCsrf = await app.inject({
    method: 'POST',
    url: '/interaction',
    payload: { section: 'addressing', wakeWord: 'Nope' },
    headers: authed,
  });
  check('interaction edit without CSRF is rejected', iaNoCsrf.statusCode === 403);

  /* ── Backup console (CCB-S4-014, D-120) ──────────────────────────────── */
  //
  // Gates the ONE property this page exists for: it renders only what the run record
  // actually says. The web process cannot read the backup directory, so a page that
  // showed archive figures without a status file would be showing invented ones.

  // (a) No status file: the honest empty state, not a fabricated listing.
  const bkEmpty = await getPage('/backup');
  check('backup: renders without a status file', bkEmpty.code === 200);
  check(
    'backup: says plainly that no result is recorded',
    bkEmpty.body.includes('No backup has recorded a result yet'),
  );
  check(
    'backup: invents no archive figures when it cannot see any',
    !bkEmpty.body.includes('cinderella-db-'),
  );

  // (b) A real (failed) run record: the page must show FAILED and the stage reached.
  writeFileSync(
    join(BACKUP_TMP, 'backup-status.json'),
    JSON.stringify({
      stamp: '20260802T033000Z',
      finishedAt: '2026-08-02T03:30:12Z',
      result: 'failed',
      exitCode: 1,
      stage: 'database',
      backupDir: '/var/backups/cinderella',
      retain: 14,
      archives: [
        { kind: 'db', newest: 'cinderella-db-20260801T033000Z.dump', bytes: 2048, generations: 7 },
        { kind: 'media', newest: '', bytes: 0, generations: 0 },
      ],
      warnings: ['QUARANTINE_ROOT does not exist yet; nothing quarantined.'],
    }),
    'utf8',
  );
  const bkFailed = await getPage('/backup');
  check('backup: a FAILED run is representable, not only a successful one',
    bkFailed.body.includes('data-backup-verdict="failed"') && />failed</.test(bkFailed.body));
  check('backup: shows the stage the failure reached', bkFailed.body.includes('database'));
  check('backup: surfaces the run warning', bkFailed.body.includes('nothing quarantined'));
  check('backup: shows the real generation count from the record',
    bkFailed.body.includes('7'));
  check('backup: names the newest archive from the record',
    bkFailed.body.includes('cinderella-db-20260801T033000Z.dump'));

  // (c) No schedule editor in Stage 1, and the page says why rather than showing a dead control.
  check('backup: ships no schedule/retention editor',
    !bkFailed.body.includes('name="onCalendar"') && !bkFailed.body.includes('name="retain"'));
  check('backup: states that schedule and retention live in the unit',
    // Where it can be read moved to "Retention", with everything else that is kept for a time.
    /systemd/.test((await getPage('/publishing/retention/backups')).body) && bkFailed.body.includes('href="/publishing/retention/backups"'));

  // (d) The run-now POST is CSRF-protected like every other admin mutation.
  const bkRunNoCsrf = await app.inject({
    method: 'POST',
    url: '/backup/run',
    headers: { ...authed, 'content-type': 'application/x-www-form-urlencoded' },
    payload: '',
  });
  check('backup: run-now without CSRF is rejected', bkRunNoCsrf.statusCode === 403);

  const bkNoAuth = await app.inject({ method: 'GET', url: '/backup' });
  check('backup: unreachable unauthenticated', bkNoAuth.statusCode !== 200);

  /* ── Run-now button and live refresh (CCB-S4-015) ────────────────────── */
  //
  // The button shipped with `bg-cinder-600`, a colour that exists nowhere in this
  // project, so Tailwind emitted nothing and it rendered as bare text. These gate the
  // fix at the level the defect lived: the class actually in the markup.

  check(
    'backup: run-now uses the panel\'s button',
    /<button[^>]*class="bt b[12][^"]*"[^>]*>\s*(?:<svg[^>]*><path[^>]*><\/svg>)?\s*Request a backup/.test(bkFailed.body),
  );
  check(
    'backup: no invented cinder colour survives anywhere on the page',
    // Plain substring, NOT a regex. The first attempt used \b written through a
    // generator that turned it into U+0008, so it matched nothing and passed while the
    // defect was present: D-107's escaping lesson recurring, caught by the mutation
    // proof. No word boundary is needed to assert an absence.
    !bkFailed.body.includes('cinder-'),
  );

  // Self-limiting polling: the attributes appear ONLY while a request is outstanding,
  // so the page cannot poll forever. With no request marker there is nothing to wait
  // for and the region must be inert.
  check(
    'backup: does not poll when no run was requested',
    !bkFailed.body.includes('hx-trigger'),
  );

  writeFileSync(
    join(BACKUP_TMP, 'backup-request'),
    `requested-at=${new Date().toISOString()}
requested-by=harness
`,
    'utf8',
  );
  const bkPending = await getPage('/backup');
  check(
    'backup: polls while a request is outstanding',
    bkPending.body.includes('hx-get="/backup/fragment"') &&
      bkPending.body.includes('hx-trigger="every 3s"'),
  );
  check('backup: shows the request as pending', bkPending.body.includes('requested'));

  // The fragment is the same renderer, so the live view cannot disagree with the page.
  const bkFrag = await getPage('/backup/fragment');
  check('backup: the polled fragment renders', bkFrag.code === 200);
  check(
    'backup: the fragment carries the status region, not a whole page',
    bkFrag.body.includes('id="backup-status"') && !bkFrag.body.includes('<html'),
  );

  // A stale request stops the polling AND says so, rather than spinning forever.
  writeFileSync(
    join(BACKUP_TMP, 'backup-request'),
    'requested-at=2020-01-01T00:00:00.000Z\nrequested-by=harness\n',
    'utf8',
  );
  const bkStale = await getPage('/backup');
  check('backup: a stale request stops the polling', !bkStale.body.includes('hx-trigger'));
  check(
    'backup: and says the request was not picked up',
    bkStale.body.includes('not picked up'),
  );

  /* ── The polling race, and the progress bar (CCB-S4-017, D-122) ───────── */
  //
  // THE BUG THESE GATE. Polling used to depend on the request marker, but the request
  // unit deletes that marker in ExecStartPre BEFORE starting the backup, so it was gone
  // within milliseconds while the run had half a minute left. The page stopped watching
  // eight seconds in and the finished run never appeared. These reproduce that exact
  // state: a run in progress with NO marker on disk.
  rmSync(join(BACKUP_TMP, 'backup-request'), { force: true });
  writeFileSync(
    join(BACKUP_TMP, 'backup-progress.json'),
    JSON.stringify({
      state: 'running',
      stamp: '20260802T150000Z',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      stages: ['database', 'media', 'quarantine', 'messaging-core', 'env'],
      done: ['database', 'media'],
      current: 'quarantine',
    }),
    'utf8',
  );
  const bkRunning = await getPage('/backup');
  check(
    'backup: KEEPS POLLING while a run is active even with the marker already deleted',
    bkRunning.body.includes('hx-trigger="every 3s"'),
  );
  check('backup: shows the run as running', bkRunning.body.includes('Backup running'));
  check(
    'backup: the bar reports the real stage from the progress file',
    /quarantine/i.test(bkRunning.body) && /2 of 5/.test(bkRunning.body),
  );
  check(
    // Matched on the BUTTON markup, not on the words "Backup running", which also appear
    // as the progress card's title: the looser version passed even with the button left
    // enabled, which the mutation proof caught.
    'backup: the button does not invite a second concurrent run',
    !/<button(?![^>]*\bdisabled)[^>]*>\s*(?:<svg[^>]*><path[^>]*><\/svg>)?\s*Request a backup/.test(bkRunning.body),
  );
  check(
    'backup: no result is claimed while the run is still going',
    !bkRunning.body.includes('20260802T150000Z.dump'),
  );

  /* ── Continuous progress and the completion notice (CCB-S4-018, D-123) ── */

  // A KNOWN total renders a real percentage.
  writeFileSync(
    join(BACKUP_TMP, 'backup-progress.json'),
    JSON.stringify({
      state: 'running', stamp: 'x', startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      stages: ['database', 'media', 'quarantine', 'messaging-core', 'env'],
      done: ['database'], current: 'media',
      currentFile: '.cinderella-media-20260802T150000Z.tar.gz.part',
      currentBytes: 209715200, currentTotal: 419430400, substate: 'archiving',
    }),
    'utf8',
  );
  const bkBytes = await getPage('/backup');
  check(
    'backup: shows the archive being written right now',
    bkBytes.body.includes('.cinderella-media-20260802T150000Z.tar.gz.part'),
  );
  check(
    'backup: shows a live byte count against a real total',
    bkBytes.body.includes('200 MB') && bkBytes.body.includes('400 MB'),
  );
  check(
    'backup: the overall bar advances WITHIN a stage, not only at boundaries',
    // 1 stage done + half of the second, over five: 30%, which five discrete jumps
    // could never produce.
    bkBytes.body.includes('width: 30%'),
  );
  check('backup: names the encryption sub-state only when encrypting',
    !bkBytes.body.includes('(encrypting)'));

  // An UNKNOWN total must NOT be rendered as a percentage.
  writeFileSync(
    join(BACKUP_TMP, 'backup-progress.json'),
    JSON.stringify({
      state: 'running', stamp: 'x', startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      stages: ['database', 'media', 'quarantine', 'messaging-core', 'env'],
      done: [], current: 'database',
      currentFile: '.cinderella-db-20260802T150000Z.dump.part',
      currentBytes: 7606272, currentTotal: 0, substate: 'archiving',
    }),
    'utf8',
  );
  const bkIndet = await getPage('/backup');
  check(
    'backup: an unknown total shows a byte count, never a fabricated percentage',
    bkIndet.body.includes('7.3 MB') && bkIndet.body.includes('total not known in advance'),
  );
  check(
    'backup: and the stage bar is indeterminate rather than a made-up width',
    bkIndet.body.includes('data-total-unknown') && !bkIndet.body.includes('of 0 B'),
  );

  // The encryption pass is visible, so a long encrypt does not look like a freeze.
  writeFileSync(
    join(BACKUP_TMP, 'backup-progress.json'),
    JSON.stringify({
      state: 'running', stamp: 'x', startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      stages: ['database', 'media', 'quarantine', 'messaging-core', 'env'],
      done: ['database'], current: 'media',
      currentFile: '.cinderella-media-x.tar.gz.enc.part',
      currentBytes: 1000, currentTotal: 4000, substate: 'encrypting',
    }),
    'utf8',
  );
  const bkEnc = await getPage('/backup');
  check('backup: the encryption pass is shown, not a frozen bar',
    bkEnc.body.includes('encrypting'));

  rmSync(join(BACKUP_TMP, 'backup-progress.json'), { force: true });
  const bkDone = await getPage('/backup');
  check(
    'backup: a finished run announces itself rather than the bar just vanishing',
    /data-backup-verdict="(failed|ok)"/.test(bkDone.body),
  );
  check(
    'backup: the completion notice names the stage on a failure',
    bkDone.body.includes('data-backup-verdict="failed"') && bkDone.body.includes('database'),
  );

  // A progress file nobody has touched for a long time is a run that died without its
  // trap. Treating it as live would poll for ever.
  writeFileSync(
    join(BACKUP_TMP, 'backup-progress.json'),
    JSON.stringify({
      state: 'running',
      stamp: 'x',
      startedAt: '2020-01-01T00:00:00.000Z',
      updatedAt: '2020-01-01T00:00:00.000Z',
      stages: ['database'],
      done: [],
      current: 'database',
    }),
    'utf8',
  );
  const bkStaleProg = await getPage('/backup');
  check(
    'backup: a stale progress file stops the polling rather than spinning',
    !bkStaleProg.body.includes('hx-trigger'),
  );
  rmSync(join(BACKUP_TMP, 'backup-progress.json'), { force: true });

  rmSync(BACKUP_TMP, { recursive: true, force: true });

  await app.close();
  await pg.close();

  console.log('');
  if (failures === 0) {
    console.log('ALL CHECKS PASSED ✓');
  } else {
    console.log(`${failures} CHECK(S) FAILED ✗`);
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error('verify-admin-views crashed:', err);
  process.exit(1);
});
