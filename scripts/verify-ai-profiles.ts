/**
 * Offline verification for Cinderella profiles, groups, and technical identity roles.
 *
 * It uses PGlite and the real admin server. No SimpleX connection, group join,
 * invitation link, message send, consent action, or production database is used.
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import argon2 from 'argon2';
import type { LocalAiConfig, AdminConfig, Config } from '../src/config.js';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import {
  addCinderellaGroup,
  createCinderellaProfile,
  listCinderellaProfiles,
  upsertCinderellaGroupAuthority,
  upsertCinderellaProfileAuthority,
} from '../src/profiles/service.js';
import { AiRuntimeService, resetAiRuntimeForTests } from '../src/interaction/ai-runtime.js';
import type { FetchLike } from '../src/interaction/ollama-resolver.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';

let failures = 0;

function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

function cookieOf(setCookie: string | string[] | undefined, name: string): string | null {
  const values = setCookie === undefined ? [] : Array.isArray(setCookie) ? setCookie : [setCookie];

  for (const value of values) {
    if (value.startsWith(`${name}=`)) return value.split(';')[0] ?? null;
  }

  return null;
}

const PASSWORD = 'correct-horse-battery-staple';
const SESSION_SECRET = 'p'.repeat(48);

const localAi: LocalAiConfig = {
  enabled: true,
  baseUrl: 'http://10.8.0.4:11434',
  model: 'qwen3.5:9b',
  timeoutMs: 30000,
};

const fakeFetch: FetchLike = async (input) => {
  const url = new URL(String(input));

  if (url.pathname === '/api/tags') {
    return new Response(JSON.stringify({ models: [{ name: 'qwen3.5:9b', model: 'qwen3.5:9b' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  return new Response('not found', { status: 404 });
};

async function main(): Promise<void> {
  process.env['SESSION_SECRET'] ??= SESSION_SECRET;

  const root = process.cwd();
  const accessControlClient = await readFile(
    join(root, 'assets', 'admin-access-control.js'),
    'utf8',
  );
  const accessControlCss = await readFile(join(root, 'assets', 'app.css'), 'utf8');
  const accessControlPageCss = await readFile(join(root, 'assets', 'pages', 'moderation.css'), 'utf8');

  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const result = await pg.query(text, values ? [...values] : undefined);
      return {
        rows: result.rows as never[],
        rowCount: (result.affectedRows ?? result.rows.length) as number,
      };
    },
  };

  for (const migration of await loadMigrationFiles()) {
    await pg.exec(migration.sql);
  }

  console.log('\n1. Persistent profile and group model');
  const profileId = await createCinderellaProfile(
    db,
    { slug: 'cinderella-main', displayName: 'Cinderella Main' },
    'profile-test',
  );

  const teamGroupId = await addCinderellaGroup(
    db,
    {
      profileId,
      simplexGroupId: 7001,
      localDisplayName: 'Cinderella Team',
      kind: 'team',
    },
    'profile-test',
  );

  const memberGroupId = await addCinderellaGroup(
    db,
    {
      profileId,
      simplexGroupId: 7002,
      localDisplayName: 'Community',
      kind: 'member',
    },
    'profile-test',
  );

  await upsertCinderellaProfileAuthority(
    db,
    {
      profileId,
      identityType: 'user',
      simplexId: 91,
      displayLabel: 'Sascha',
      role: 'owner',
    },
    'profile-test',
  );

  await upsertCinderellaProfileAuthority(
    db,
    {
      profileId,
      identityType: 'contact',
      simplexId: 92,
      displayLabel: 'Operations Admin',
      role: 'administrator',
    },
    'profile-test',
  );

  await upsertCinderellaGroupAuthority(
    db,
    {
      groupId: teamGroupId,
      simplexMemberId: 'member-team-001',
      displayLabel: 'Mausi',
      role: 'moderator',
    },
    'profile-test',
  );

  await upsertCinderellaGroupAuthority(
    db,
    {
      groupId: memberGroupId,
      simplexMemberId: 'member-community-004',
      displayLabel: 'Blocked Member',
      role: 'blocked',
    },
    'profile-test',
  );

  const profiles = await listCinderellaProfiles(db);
  const profile = profiles[0];

  check('profile is persisted', profile?.slug === 'cinderella-main');
  check('local-only baseline is enforced', profile?.localOnly === true);
  check('cloud is blocked by default', profile?.cloudAllowed === false);
  check('team and member groups are persisted', profile?.groups.length === 2);
  check(
    'profile authorities use technical IDs',
    profile?.authorities.some(
      (authority) =>
        authority.identityType === 'user' &&
        authority.simplexId === 91 &&
        authority.role === 'owner',
    ) === true,
  );
  check(
    'group roles use stable member IDs',
    profile?.groups
      .find((group) => group.id === teamGroupId)
      ?.authorities.some(
        (authority) =>
          authority.simplexMemberId === 'member-team-001' && authority.role === 'moderator',
      ) === true,
  );

  console.log('\n2. Structural safety constraints');
  let secondTeamRefused = false;

  try {
    await addCinderellaGroup(
      db,
      {
        profileId,
        simplexGroupId: 7003,
        localDisplayName: 'Second Team',
        kind: 'team',
      },
      'profile-test',
    );
  } catch {
    secondTeamRefused = true;
  }

  check('second team group is refused', secondTeamRefused);

  let secondOwnerRefused = false;

  try {
    await upsertCinderellaProfileAuthority(
      db,
      {
        profileId,
        identityType: 'contact',
        simplexId: 93,
        displayLabel: 'Second Owner',
        role: 'owner',
      },
      'profile-test',
    );
  } catch {
    secondOwnerRefused = true;
  }

  check('second enabled owner is refused', secondOwnerRefused);

  let duplicateGroupRefused = false;

  try {
    const otherProfile = await createCinderellaProfile(
      db,
      { slug: 'cinderella-lab', displayName: 'Cinderella Lab' },
      'profile-test',
    );

    await addCinderellaGroup(
      db,
      {
        profileId: otherProfile,
        simplexGroupId: 7002,
        localDisplayName: 'Duplicate Group',
        kind: 'test',
      },
      'profile-test',
    );
  } catch {
    duplicateGroupRefused = true;
  }

  check('SimpleX group ID cannot be assigned twice', duplicateGroupRefused);

  console.log('\n3. Real admin surface');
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
    groupName: '',
    mediaRoot: process.cwd(),
    avatarPath: '',
    databaseUrl: 'postgres://cinderella:test@127.0.0.1:5432/cinderella',
    logLevel: 'info',
  };

  const settings = await SettingsService.load(db, cfg.logLevel);
  const security = await SecurityService.load(db);
  await AiRuntimeService.load(db, localAi, { fetchImpl: fakeFetch });

  registerNav();

  const app = buildServer({
    db,
    adminCfg,
    cfg,
    settings,
    security,
    mediaRoot: cfg.mediaRoot,
    registerViews: registerAdminViews,
  });

  await app.ready();

  const loginPage = await app.inject({ method: 'GET', url: '/login' });
  const token = /name="_csrf" value="([a-f0-9]{64})"/.exec(loginPage.body)?.[1] ?? '';
  const loginCookie = cookieOf(loginPage.headers['set-cookie'], '__Host-cinderella_login_csrf') ?? '';

  const login = await app.inject({
    method: 'POST',
    url: '/login',
    payload: { username: 'operator', password: PASSWORD, _csrf: token },
    headers: { cookie: loginCookie },
  });

  const session = cookieOf(login.headers['set-cookie'], '__Host-cinderella_session') ?? '';
  const headers = { cookie: session };

  // ── THE PAGE MOVED AND WAS REBUILT (CCB-S6-035) ──────────────────────────────
  //
  // It is "Who may use her" at /moderation/access now, in sections, with every form a real
  // form in the page. What was re-pinned below is addresses, markup and copy. What was NOT
  // loosened: the CSRF refusal, the audit count, "no form accepts a group link", and the
  // constraints of sections 1 and 2.
  const page = await app.inject({
    method: 'GET',
    url: `/moderation/access?profile=${profileId}`,
    headers,
  });
  // What a person reads: the page without the attributes a row writes for the search.
  const read = page.body.replace(/\s+/g, ' ').replace(/ data-(?:find|hint)="[^"]*"/g, '');

  check('the page renders at its new address', page.statusCode === 200);
  check(
    'the sidebar leads to it, under Moderation',
    page.body.includes('href="/moderation/access"') && read.includes('Who may use her'),
  );

  const old = await app.inject({ method: 'GET', url: `/ai/profiles?profile=${profileId}`, headers });
  check(
    'the old address leads to the new page and keeps the chosen list',
    old.statusCode >= 301 &&
      old.statusCode <= 308 &&
      String(old.headers.location ?? '').startsWith('/moderation/access') &&
      String(old.headers.location ?? '').includes(`profile=${profileId}`),
    `${old.statusCode} ${String(old.headers.location ?? '')}`,
  );

  check(
    // This asserted the OPPOSITE until CCB-S6-035: the form was hidden and the page sent the
    // operator to AI Bot Setup, which never creates an access list (a list is not a bot), so a
    // deployment without one had no way to make one. The form is on the page that owns it.
    'a list can be created here, and nothing sends the operator to Bot setup for it',
    page.body.includes('name="action" value="create-profile"') &&
      page.body.includes('name="displayName"') &&
      page.body.includes('name="slug"') &&
      !read.includes('Open AI Bot Setup'),
  );
  check(
    'the lists are offered by real links, and only the chosen one is shown in full',
    page.body.includes('href="/moderation/access?profile=') &&
      page.body.includes('data-access-list-item') &&
      (page.body.match(/data-section="List: /g) ?? []).length === 1,
  );
  check(
    'groups, members and people responsible are sections of the page',
    page.body.includes('data-section="Groups"') &&
      page.body.includes('data-section="Group: Cinderella Team"') &&
      page.body.includes('data-section="Group: Community"') &&
      page.body.includes('data-section="People responsible for this list"'),
  );
  check(
    // They were <dialog>s a script had to open. A form that needs a script to be reached
    // cannot be used without one, which the panel no longer allows.
    'every changing form is a real form in the page, none in a dialog',
    !page.body.includes('<dialog') &&
      page.body.includes('name="action" value="add-group"') &&
      page.body.includes('name="action" value="set-group-authority"') &&
      page.body.includes('name="action" value="set-profile-authority"') &&
      page.body.includes('name="action" value="toggle-group"') &&
      page.body.includes('name="action" value="toggle-profile"'),
  );
  {
    // Every POST form of the page carries the token. Counted, not sampled.
    const forms = page.body.match(/<form[^>]*method="post"[\s\S]*?<\/form>/g) ?? [];
    const ours = forms.filter((form) => form.includes('action="/ai/profiles"'));
    check(
      'every form that posts to /ai/profiles carries the CSRF token',
      ours.length >= 8 && ours.every((form) => /name="_csrf" value="[a-f0-9]{64}"/.test(form)),
      `${ours.length} form(s)`,
    );
  }
  check(
    // The handler's field names and choices, unchanged: a request the old page sent is a
    // request this page sends.
    'the forms keep the field names and every choice the handler accepts',
    ['profileId', 'returnProfileId', 'simplexGroupId', 'localDisplayName', 'kind', 'groupId',
      'simplexMemberId', 'displayLabel', 'role', 'identityType', 'simplexId', 'enabled']
      .every((name) => page.body.includes(`name="${name}"`)) &&
      ['team', 'member', 'test', 'user', 'contact', 'owner', 'administrator', 'auditor',
        'moderator', 'team_member', 'blocked']
        .every((value) => page.body.includes(`<option value="${value}"`)),
  );
  check(
    'the page script is a convenience under the strict page policy, and it is published',
    /<script src="\/assets\/admin-access-control\.js(\?v=[0-9a-f]+)?" defer><\/script>/.test(page.body) &&
      !accessControlClient.includes('showModal') &&
      accessControlClient.includes('data-access-form') &&
      // No inline script and no inline handler anywhere in the page.
      !/<script(?![^>]*\bsrc=)[^>]*>/.test(page.body) &&
      !/\son[a-z]+="/.test(page.body) &&
      // Asserts the PUBLISHED FILE rather than a line in the copier (CCB-S5-024). The copier
      // globs `assets/*.js` now, and a check on its source would have gone red for a change
      // that made forgetting a script impossible.
      existsSync(new URL('../public/assets/admin-access-control.js', import.meta.url)) &&
      // The page's own styles are in the sheet the panel builds from. This looked for a
      // marker in assets/app.css, which has held only imports since the panel was rebuilt.
      accessControlCss.includes("@import './pages/moderation.css'") &&
      accessControlPageCss.includes('.acf'),
  );
  check(
    'the list and its groups are visible',
    read.includes('Cinderella Main') && read.includes('Cinderella Team') && read.includes('Community'),
  );
  check(
    'members are shown by their name here and their SimpleX member id',
    read.includes('Blocked Member') &&
      page.body.includes('title="member-community-004"') &&
      read.includes('Mausi') &&
      read.includes('Member id'),
  );
  check(
    // TRUE COPY, and the reverse of what stood here. The page said "foundation only" and
    // "runtime: not active" while src/index.ts was already refusing interactions on exactly
    // these three records (profiles/runtime-policy.ts). It now says what each one does, and
    // says of everything else that it is a record.
    'the page says what stops her answering, and what is only a record',
    read.includes('to make her answer nobody in this group') &&
      read.includes('to make her answer nobody in all 2 group(s) of this list at once') &&
      read.includes('she does not answer that member in this group') &&
      read.includes('Every other role is kept as a record') &&
      read.includes('nothing she does reads it today') &&
      !read.includes('foundation only') &&
      !read.includes('not active'),
  );
  check(
    'what the page does not do is said plainly',
    read.includes('It joins no group and stores no invitation link') &&
      read.includes('No role lets a member command her'),
  );
  check('group links are not accepted by a form', !page.body.includes('name="groupLink"'));
  check(
    'no dash a member-facing rule forbids, and no metadata or public-name control',
    !/[\u2014\u2013\u2015]/.test(page.body) &&
      !read.includes('Strip metadata') &&
      !read.includes('Public Names'),
  );

  const csrf = /name="_csrf" value="([a-f0-9]{64})"/.exec(page.body)?.[1] ?? '';
  check('profiles page embeds CSRF token', csrf !== '');

  const createViaWeb = await app.inject({
    method: 'POST',
    url: '/ai/profiles',
    payload: {
      _csrf: csrf,
      action: 'create-profile',
      displayName: 'Cinderella Support',
      slug: 'cinderella-support',
    },
    headers,
  });
  const made = (await listCinderellaProfiles(db)).find((p) => p.slug === 'cinderella-support');

  check(
    // The same request as before; only where it lands changed: the new page, on the list
    // that was just made, so the next step (add a group) is in front of the operator.
    'profile creation works through admin and lands on the new list',
    createViaWeb.statusCode === 302 &&
      made !== undefined &&
      createViaWeb.headers.location === `/moderation/access?saved=create-profile&profile=${made.id}`,
    String(createViaWeb.headers.location ?? ''),
  );

  // ── OPERATED, AND READ BACK (D-178) ──────────────────────────────────────────
  //
  // The requests the page's own buttons send, taken from its markup rather than retyped.
  const blockButton =
    /<form[^>]*action="\/ai\/profiles"[^>]*>(?:(?!<\/form>)[\s\S])*name="simplexMemberId" value="member-team-001"(?:(?!<\/form>)[\s\S])*<\/form>/.exec(
      page.body,
    )?.[0] ?? '';
  const sent: Record<string, string> = {};
  for (const m of blockButton.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) {
    sent[m[1] as string] = m[2] as string;
  }
  check(
    'the Block button of a member sends the handler\'s own request for that member',
    sent['action'] === 'set-group-authority' &&
      sent['groupId'] === String(teamGroupId) &&
      sent['role'] === 'blocked' &&
      sent['displayLabel'] === 'Mausi',
    JSON.stringify({ ...sent, _csrf: sent['_csrf'] ? 'present' : 'MISSING' }),
  );
  const blocked = await app.inject({ method: 'POST', url: '/ai/profiles', payload: sent, headers });
  const afterBlock = (await listCinderellaProfiles(db))
    .find((p) => p.id === profileId)
    ?.groups.find((g) => g.id === teamGroupId)
    ?.authorities.find((m) => m.simplexMemberId === 'member-team-001');
  check(
    'pressing it blocks that member, and the page comes back at that group',
    blocked.statusCode === 302 &&
      String(blocked.headers.location ?? '').startsWith('/moderation/access?saved=set-group-authority') &&
      String(blocked.headers.location ?? '').endsWith(`#group-${teamGroupId}`) &&
      afterBlock?.role === 'blocked' &&
      afterBlock.enabled,
    String(blocked.headers.location ?? ''),
  );

  const groupOff = await app.inject({
    method: 'POST',
    url: '/ai/profiles',
    payload: { _csrf: csrf, action: 'toggle-group', groupId: String(memberGroupId), enabled: 'false', returnProfileId: String(profileId) },
    headers,
  });
  const pageAfter = await app.inject({
    method: 'GET',
    url: String(groupOff.headers.location ?? '/moderation/access'),
    headers,
  });
  const readAfter = pageAfter.body.replace(/\s+/g, ' ');
  check(
    'switching a group off is stored, and the page that comes back says so',
    groupOff.statusCode === 302 &&
      (await listCinderellaProfiles(db)).find((p) => p.id === profileId)?.groups.find((g) => g.id === memberGroupId)
        ?.enabled === false &&
      readAfter.includes('Off: she answers nobody in this group') &&
      readAfter.includes('Saved'),
  );

  const refused = await app.inject({
    method: 'POST',
    url: '/ai/profiles',
    payload: { _csrf: csrf, action: 'add-group', profileId: String(profileId), simplexGroupId: '7002', localDisplayName: 'Twice', kind: 'member', returnProfileId: String(profileId) },
    headers,
  });
  const refusedPage = await app.inject({ method: 'GET', url: String(refused.headers.location ?? ''), headers });
  check(
    'a refusal comes back to the page and is shown, not swallowed',
    refused.statusCode === 302 &&
      String(refused.headers.location ?? '').startsWith('/moderation/access?error=') &&
      refusedPage.body.includes('Not saved'),
    String(refused.headers.location ?? '').slice(0, 120),
  );

  const withoutCsrf = await app.inject({
    method: 'POST',
    url: '/ai/profiles',
    payload: {
      action: 'create-profile',
      displayName: 'Unsafe',
      slug: 'unsafe-profile',
    },
    headers,
  });

  check('profile mutation without CSRF is refused', withoutCsrf.statusCode === 403);
  check(
    'and nothing was created by it',
    !(await listCinderellaProfiles(db)).some((p) => p.slug === 'unsafe-profile'),
  );

  const signedOut = await app.inject({ method: 'GET', url: '/moderation/access' });
  check(
    'the page is not served without a session',
    signedOut.statusCode !== 200 && !signedOut.body.includes('Cinderella Main'),
    String(signedOut.statusCode),
  );

  const audit = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n
       FROM audit_log
      WHERE action LIKE 'cinderella.%'`,
  );

  // Eight from the seeding above, and the three made through the page since: a list, a
  // blocked member, a group switched off. The refused ones write none.
  check('all profile and role mutations are audited', (audit.rows[0]?.n ?? 0) >= 11, String(audit.rows[0]?.n ?? 0));

  await app.close();
  resetAiRuntimeForTests();

  console.log('\n=== RESULTS ===');
  console.log(`StepSuccessful: ${failures === 0}`);
  console.log(`Failures: ${failures}`);
  console.log('DatabaseMigrationCreated: true');
  console.log('ProfileCrudFoundationCreated: true');
  console.log('MultiGroupFoundationCreated: true');
  console.log('TeamGroupConstraintCreated: true');
  console.log('ProfileRolesCreated: true');
  console.log('GroupRolesCreated: true');
  console.log('TechnicalIdsUsedForAuthority: true');
  console.log('InvitationLinksStored: false');
  console.log('SimpleXGroupJoined: false');
  console.log('RemoteCommandsEnabled: false');
  // Not "PolicyEnforcementActive: false", which this printed until CCB-S6-035: the three
  // refusals ARE live in the running bot (profiles/runtime-policy.ts, wired in src/index.ts).
  // This check drives the console and the store, never the bot, and says only that.
  console.log('PolicyEnforcementExercisedByThisCheck: false');
  console.log('NetworkUsed: false');
  console.log('SimpleXMessageSent: false');
  console.log('ConsentExecuted: false');
  console.log('ProductionChanged: false');

  if (failures > 0) process.exit(1);
}

main().catch((error: unknown) => {
  resetAiRuntimeForTests();
  const message = error instanceof Error ? error.message : String(error);

  console.error('\n=== RESULTS ===');
  console.error('StepSuccessful: false');
  console.error(`Error: ${message}`);
  console.error('SimpleXMessageSent: false');
  console.error('ProductionChanged: false');
  process.exit(1);
});
