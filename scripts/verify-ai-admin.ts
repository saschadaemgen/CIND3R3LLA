/**
 * Offline verification for the Engine pages of the Admin Panel (the AI control center before
 * CCB-S6-035, when every address began with `/ai`).
 *
 * It boots the real admin server against PGlite, uses a fake Ollama endpoint,
 * and never sends a SimpleX message or touches production.
 *
 * The pages are read at their new addresses (`/engine/...`); every old address is asserted
 * to lead to the new page of the same thing. The forms still post where they always posted
 * (`/ai/...`), and that is asserted too, because a form that moved is a setting that can be
 * lost.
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
  AiRuntimeService,
  aiRuntimeSnapshot,
  resetAiRuntimeForTests,
} from '../src/interaction/ai-runtime.js';
import type { FetchLike } from '../src/interaction/ollama-resolver.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { legacyTarget } from '../src/web/panel/structure.js';

let failures = 0;

function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures += 1;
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
const SESSION_SECRET = 's'.repeat(48);
const DB_SECRET = 'ai-admin-db-secret';

const localAi: LocalAiConfig = {
  enabled: true,
  baseUrl: 'http://10.8.0.4:11434',
  model: 'qwen3.5:9b',
  timeoutMs: 30000,
};

const fakeFetch: FetchLike = async (input) => {
  const url = new URL(String(input));

  if (url.pathname === '/api/tags') {
    return new Response(
      JSON.stringify({
        models: [
          {
            name: 'qwen3.5:9b',
            model: 'qwen3.5:9b',
            modified_at: '2026-07-25T15:00:00Z',
            size: 6700000000,
            details: {
              family: 'qwen35',
              parameter_size: '9.7B',
              quantization_level: 'Q4_K_M',
            },
          },
          {
            name: 'qwen3.5:4b',
            model: 'qwen3.5:4b',
            modified_at: '2026-07-25T16:00:00Z',
            size: 3100000000,
            details: {
              family: 'qwen35',
              parameter_size: '4B',
              quantization_level: 'Q4_K_M',
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }

  // The check asks each chosen model for one word since CCB-S6-057.
  if (url.pathname === '/api/chat') return new Response(JSON.stringify({ message: { role: 'assistant', content: 'yes' }, done: true }), { status: 200 });

  return new Response('not found', { status: 404 });
};

/** Every address the AI pages had before the new structure, and the page each one became. */
const OLD_ADDRESSES: [from: string, to: string][] = [
  ['/ai', '/engine/telemetry'],
  ['/ai/overview', '/engine/telemetry'],
  ['/ai/telemetry', '/engine/telemetry'],
  ['/ai/models', '/engine/models'],
  ['/ai/runtime', '/engine/runtime'],
  ['/ai/routing', '/engine/routing'],
  ['/ai/providers', '/engine/providers'],
  ['/ai/hardware', '/engine/hardware'],
  ['/ai/testing', '/engine/testing'],
  ['/ai/privacy', '/engine/privacy'],
  ['/ai/audit', '/engine/audit'],
];

async function main(): Promise<void> {
  process.env['SESSION_SECRET'] ??= SESSION_SECRET;

  const projectRoot = process.cwd();
  const modelCatalogClient = await readFile(
    join(projectRoot, 'assets', 'admin-model-catalog.js'),
    'utf8',
  );
  const engineCss = await readFile(join(projectRoot, 'assets', 'pages', 'engine.css'), 'utf8');
  const appCss = await readFile(join(projectRoot, 'assets', 'app.css'), 'utf8');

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
    avatarPath: '',
    databaseUrl: `postgres://cinderella:${DB_SECRET}@127.0.0.1:5432/cinderella`,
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
  const loginToken = /name="_csrf" value="([a-f0-9]{64})"/.exec(loginPage.body)?.[1] ?? '';
  const loginCookie = cookieOf(loginPage.headers['set-cookie'], '__Host-cinderella_login_csrf') ?? '';

  const login = await app.inject({
    method: 'POST',
    url: '/login',
    payload: { username: 'operator', password: PASSWORD, _csrf: loginToken },
    headers: { cookie: loginCookie },
  });

  const session = cookieOf(login.headers['set-cookie'], '__Host-cinderella_session') ?? '';
  const authed = { cookie: session };
  const get = (url: string) => app.inject({ method: 'GET', url, headers: authed });

  check('admin login succeeds', login.statusCode === 302 && session !== '');

  /* ── Every old address leads to the new page of the same thing ──────────── */

  for (const [from, to] of OLD_ADDRESSES) {
    const old = await get(from);
    const landed = old.statusCode === 302 ? await get(String(old.headers.location)) : old;
    check(
      `old address ${from} leads to ${to}`,
      old.statusCode === 302 && old.headers.location === to && landed.statusCode === 200,
      `status ${String(old.statusCode)}, location ${String(old.headers.location ?? '')}, then ${String(landed.statusCode)}`,
    );
    check(`  and the table of old addresses says the same`, legacyTarget(from) === to, String(legacyTarget(from)));
  }
  const oldWithQuery = await get('/ai/models?refreshed=1');
  check(
    'an old address carries its query over',
    oldWithQuery.headers.location === '/engine/models?refreshed=1',
    String(oldWithQuery.headers.location ?? ''),
  );
  const signedOut = await app.inject({ method: 'GET', url: '/engine/telemetry' });
  check(
    'an Engine page is not served without a session',
    signedOut.statusCode === 302 && signedOut.headers.location === '/login',
    `status ${String(signedOut.statusCode)}`,
  );

  /* ── Telemetry: today's Telemetry and today's Overview, one page ────────── */

  const telemetry = await get('/engine/telemetry');
  check('Telemetry renders', telemetry.statusCode === 200);
  check(
    'the sidebar is the navigation: the Engine pages and the pages that left AI Control',
    telemetry.body.includes('href="/engine/runtime"') &&
      telemetry.body.includes('href="/character/personality"') &&
      telemetry.body.includes('href="/engine/privacy"') &&
      telemetry.body.includes('href="/abilities/knowledge"'),
  );
  check(
    'the AI Control tab strip is gone: no page links to an old address',
    !/href="\/ai(\/[a-z]+)?"/.test(telemetry.body),
    /href="\/ai(\/[a-z]+)?"/.exec(telemetry.body)?.[0] ?? '',
  );
  check(
    'Telemetry answers "why she answers slowly" in its name, its first lines and one section',
    telemetry.body.includes('Why she answers slowly') &&
      telemetry.body.includes('data-section="Why she answers slowly"') &&
      telemetry.body.includes('data-find="Waiting for another reply"') &&
      telemetry.body.includes('data-find="Writing the reply"') &&
      telemetry.body.includes('data-find="Replies that failed"'),
  );
  check(
    '  and leads to Runtime, where the limit is explained',
    telemetry.body.includes('href="/engine/runtime#time-limit"'),
  );
  check(
    'Telemetry holds the per-bot table, the counts and the last calls',
    telemetry.body.includes('data-section="Per bot"') &&
      telemetry.body.includes('data-section="Calls to the model since start"') &&
      telemetry.body.includes('data-section="The last calls"') &&
      telemetry.body.includes('action="/ai/telemetry/reset"'),
  );
  check(
    'Telemetry says what it never keeps',
    telemetry.body.includes('what the model was told and what it wrote are never kept here'),
  );

  /* ── Runtime ────────────────────────────────────────────────────────────── */

  const runtimePage = await get('/engine/runtime');
  const csrf = /name="_csrf" value="([a-f0-9]{64})"/.exec(runtimePage.body)?.[1] ?? '';
  check('runtime page embeds CSRF token', csrf !== '');
  check(
    'Runtime separates what was chosen from what is in use',
    runtimePage.body.includes('data-runtime-stored') &&
      runtimePage.body.includes('data-runtime-effective') &&
      runtimePage.body.includes('Your choice') &&
      runtimePage.body.includes('In use now'),
  );
  // The mode that is in use is a statement ("In use"), not a button that cannot be pressed;
  // the other one is the form. So each form is asserted in the state that offers it: this one
  // here, the other after the switch below. Both post where they always posted.
  const modeForms = (body: string): string[] =>
    [...body.matchAll(/<form method="post" action="\/ai\/runtime"[^>]*>\s*<input type="hidden" name="_csrf" value="[a-f0-9]{64}"[^>]*>\s*<input type="hidden" name="mode" value="([a-z]+)"/g)].map(
      (m) => m[1] ?? '',
    );
  const allModeForms = (body: string): number => (body.match(/action="\/ai\/runtime"/g) ?? []).length;
  check(
    'with the language model in use, the form offered is the switch to fixed rules, with its CSRF token',
    aiRuntimeSnapshot().enabled === true &&
      modeForms(runtimePage.body).join() === 'rules' &&
      allModeForms(runtimePage.body) === 1 &&
      runtimePage.body.includes('data-mode-current="local"'),
    `in use: ${String(aiRuntimeSnapshot().enabled)}, forms: ${modeForms(runtimePage.body).join()} of ${String(allModeForms(runtimePage.body))}`,
  );
  check(
    'no control on the Runtime page is rendered switched off without its reason in the same row',
    [...runtimePage.body.matchAll(/<div class="rw[^"]*"[^>]*>[\s\S]*?(?=<div class="rw|<\/section>)/g)].every(
      (m) => !/<(button|select|input)[^>]*\sdisabled/.test(m[0]) || m[0].includes('data-blocked'),
    ),
  );
  check(
    'Runtime says that switching on is checked first and changes nothing when the check fails',
    runtimePage.body.includes('If the check fails, nothing changes and the fixed rules keep answering'),
  );
  check(
    'Runtime states the time limit, its unit and where it is set',
    runtimePage.body.includes('data-find="Longest wait for one answer from the model"') &&
      runtimePage.body.includes('30 seconds') &&
      runtimePage.body.includes('LOCAL_AI_TIMEOUT_MS'),
  );
  check(
    'Runtime states thinking, the context size and the variation, each with its technical name',
    runtimePage.body.includes('data-reasoning-state') &&
      runtimePage.body.includes('think: false') &&
      runtimePage.body.includes('OLLAMA_CONTEXT_LENGTH') &&
      runtimePage.body.includes('num_ctx') &&
      runtimePage.body.includes('<code>temperature</code>'),
  );
  check(
    'Runtime leads to Telemetry and to Hardware for what it names and does not hold',
    runtimePage.body.includes('href="/engine/telemetry"') && runtimePage.body.includes('href="/engine/hardware#memory"'),
  );

  const useRules = await app.inject({
    method: 'POST',
    url: '/ai/runtime',
    payload: { _csrf: csrf, mode: 'rules' },
    headers: authed,
  });

  check(
    'rules mode leads back to the Runtime page',
    useRules.statusCode === 302 && useRules.headers.location === '/engine/runtime?saved=1',
    String(useRules.headers.location ?? ''),
  );
  check('rules become active immediately', aiRuntimeSnapshot().enabled === false);
  const afterRules = await get('/engine/runtime?saved=1');
  check(
    '  and the page reads it back: fixed rules in use, the other mode offered',
    /data-runtime-effective><span class="tag tag-on">Fixed rules<\/span>/.test(afterRules.body) &&
      afterRules.body.includes('Switch on') &&
      afterRules.body.includes('Switched'),
  );
  check(
    '  with fixed rules in use, the form offered is the switch to the language model, with its CSRF token',
    modeForms(afterRules.body).join() === 'local' &&
      allModeForms(afterRules.body) === 1 &&
      afterRules.body.includes('data-mode-current="rules"'),
    `forms: ${modeForms(afterRules.body).join()} of ${String(allModeForms(afterRules.body))}`,
  );

  const invalidMode = await app.inject({
    method: 'POST',
    url: '/ai/runtime',
    payload: { _csrf: csrf, mode: 'cloud' },
    headers: authed,
  });
  check(
    'a mode that does not exist is refused and changes nothing',
    invalidMode.statusCode === 302 &&
      String(invalidMode.headers.location).startsWith('/engine/runtime?error=') &&
      aiRuntimeSnapshot().enabled === false,
  );

  const enableLocal = await app.inject({
    method: 'POST',
    url: '/ai/runtime',
    payload: { _csrf: csrf, mode: 'local' },
    headers: authed,
  });

  check(
    'healthy local mode leads back to the Runtime page',
    enableLocal.statusCode === 302 && enableLocal.headers.location === '/engine/runtime?saved=1',
    String(enableLocal.headers.location ?? ''),
  );
  check('local AI becomes active', aiRuntimeSnapshot().enabled === true);
  const afterLocal = await get('/engine/runtime');
  check(
    '  and the page reads it back: the language model in use',
    /data-runtime-effective><span class="tag tag-on">Language model<\/span>/.test(afterLocal.body) &&
      afterLocal.body.includes('Switch to fixed rules'),
  );

  /* ── Models ─────────────────────────────────────────────────────────────── */

  const refresh = await app.inject({
    method: 'POST',
    url: '/ai/models/refresh',
    payload: { _csrf: csrf },
    headers: authed,
  });

  check(
    'reading the list again leads back to the Models page',
    refresh.statusCode === 302 && refresh.headers.location === '/engine/models?refreshed=1',
    String(refresh.headers.location ?? ''),
  );

  const modelsPage = await get('/engine/models');
  check('Models page renders', modelsPage.statusCode === 200);
  check(
    'Models lists every installed model as a row the script can filter',
    (modelsPage.body.match(/<tr\s+data-model-item/g) ?? []).length === 2 &&
      modelsPage.body.includes('qwen3.5:4b') &&
      modelsPage.body.includes('data-role-value="intent reply default"') &&
      modelsPage.body.includes('data-role-value="unassigned"'),
  );
  check(
    'Models shows the state of the list and the control that reads it again',
    modelsPage.body.includes('data-find="State of the list"') &&
      modelsPage.body.includes('Read: 2 models') &&
      modelsPage.body.includes('action="/ai/models/refresh"'),
  );
  check(
    'Models has the search, the filter and the way to Routing',
    modelsPage.body.includes('data-model-search') &&
      modelsPage.body.includes('data-model-role-filter') &&
      modelsPage.body.includes('href="/engine/routing"'),
  );
  check(
    'Models says that the list is read only and offers no control that does not exist',
    modelsPage.body.includes('It is read only: models are installed and removed on the model server itself') &&
      !modelsPage.body.includes('not implemented') &&
      !modelsPage.body.includes('Pull model'),
  );
  check(
    'the page script is loaded from a file, and nothing on the page is an inline script or handler',
    /<script src="\/assets\/admin-model-catalog\.js(\?v=[0-9a-f]+)?" defer><\/script>/.test(modelsPage.body) &&
      !/<script(?![^>]*\bsrc=)[^>]*>/.test(modelsPage.body) &&
      !/\son[a-z]+="/.test(modelsPage.body),
  );
  check(
    'the Models script and its styles are published',
    modelCatalogClient.includes('data-model-item') &&
      modelCatalogClient.includes('applyFilters') &&
      engineCss.includes('.mc-tools') &&
      appCss.includes("@import './pages/engine.css'") &&
// Asserts the PUBLISHED FILE rather than a line in the copier (CCB-S5-024). The copier
// globs `assets/*.js` now, and a check on its source would have gone red for a change
// that made forgetting a script impossible.
      existsSync(new URL('../public/assets/admin-model-catalog.js', import.meta.url)),
  );
  check(
    'without the script the list is still whole: no row is rendered hidden',
    !/<tr[^>]*data-model-item[^>]*\shidden/.test(modelsPage.body),
  );

  /* ── Routing ────────────────────────────────────────────────────────────── */

  const routingPage = await get('/engine/routing');
  check('Routing page renders', routingPage.statusCode === 200);
  check(
    'Routing separates the models chosen from what is sorting right now',
    routingPage.body.includes('data-routing-stored') &&
      routingPage.body.includes('data-routing-effective') &&
      routingPage.body.includes('Models chosen') &&
      routingPage.body.includes('Sorting messages right now'),
  );
  check(
    'Routing has both model choices in one form that posts where it always posted',
    routingPage.body.includes('name="intentModel"') &&
      routingPage.body.includes('name="replyModel"') &&
      /<form\s+method="post"\s+action="\/ai\/routing"[^>]*data-save/.test(routingPage.body),
  );
  check(
    'Routing says what neither model can do, and that consent needs the fixed rules',
    routingPage.body.includes('It cannot send a') &&
      routingPage.body.includes('counts only when the fixed rules read the message') &&
      routingPage.body.includes('No model takes part in this step'),
  );
  check(
    'Routing says what happens to a model that is not installed, and names both fields',
    routingPage.body.includes('A model that is not installed on the model server is refused') &&
      routingPage.body.includes('<code>intentModel</code>') &&
      routingPage.body.includes('<code>replyModel</code>'),
  );

  const routeModels = await app.inject({
    method: 'POST',
    url: '/ai/routing',
    payload: {
      _csrf: csrf,
      intentModel: 'qwen3.5:4b',
      replyModel: 'qwen3.5:9b',
    },
    headers: authed,
  });

  check(
    'routing update leads back to the Routing page',
    routeModels.statusCode === 302 && routeModels.headers.location === '/engine/routing?routed=1',
    String(routeModels.headers.location ?? ''),
  );
  check(
    'routing takes effect',
    aiRuntimeSnapshot().routing.intentModel === 'qwen3.5:4b' &&
      aiRuntimeSnapshot().routing.replyModel === 'qwen3.5:9b',
  );
  const routedPage = await get('/engine/routing?routed=1');
  check(
    '  and the page reads it back, and says the sorter differs from the default',
    /name="intentModel"[\s\S]*?<option value="qwen3\.5:4b" selected>/.test(routedPage.body) &&
      /name="replyModel"[\s\S]*?<option value="qwen3\.5:9b" selected>/.test(routedPage.body) &&
      routedPage.body.includes('qwen3.5:4b sorts, qwen3.5:9b writes') &&
      /id="s-intentmodel"[^>]*data-changed/.test(routedPage.body),
  );

  const routeMissing = await app.inject({
    method: 'POST',
    url: '/ai/routing',
    payload: { _csrf: csrf, intentModel: 'not-installed:1b', replyModel: 'qwen3.5:9b' },
    headers: authed,
  });
  check(
    'a model that is not installed is refused, and the choice before it stays',
    routeMissing.statusCode === 302 &&
      String(routeMissing.headers.location).startsWith('/engine/routing?error=') &&
      aiRuntimeSnapshot().routing.intentModel === 'qwen3.5:4b',
    String(routeMissing.headers.location ?? ''),
  );
  const refusedPage = await get(String(routeMissing.headers.location));
  check(
    '  and the page says so in plain words, naming the model',
    refusedPage.body.includes('Not saved: not-installed:1b is not installed on the model server. The choice before it stays.'),
  );

  /* ── Hardware ───────────────────────────────────────────────────────────── */

  const hardwarePage = await get('/engine/hardware');
  check('Hardware page renders', hardwarePage.statusCode === 200);
  check(
    'Hardware shows what the model server reports: the list and the two models in use',
    hardwarePage.body.includes('data-hardware-list') &&
      (hardwarePage.body.match(/data-hardware-job/g) ?? []).length === 2 &&
      hardwarePage.body.includes('Read: 2 models') &&
      hardwarePage.body.includes('href="/engine/models#installed"'),
  );
  check(
    'Hardware says what was measured by hand and claims no live figure',
    hardwarePage.body.includes('data-section="Graphics memory by context size"') &&
      hardwarePage.body.includes('These are not live') &&
      hardwarePage.body.includes('data-section="What is not reported"') &&
      hardwarePage.body.includes('The panel reads none of them, so it shows none'),
  );
  check(
    'Hardware holds no second copy of the control that reads the list',
    !hardwarePage.body.includes('action="/ai/models/refresh"'),
  );

  /* ── Testing ────────────────────────────────────────────────────────────── */

  const probe = await app.inject({
    method: 'POST',
    url: '/ai/test',
    payload: { _csrf: csrf },
    headers: authed,
  });

  check(
    'the check of the models leads back to the Testing page',
    probe.statusCode === 302 && probe.headers.location === '/engine/testing?tested=1',
    String(probe.headers.location ?? ''),
  );
  const testingPage = await get('/engine/testing?tested=1');
  check(
    'Testing holds the one control that runs the check, and reads the result back',
    testingPage.body.includes('action="/ai/test"') &&
      /data-probe-result><span class="tag tag-on">Passed<\/span>/.test(testingPage.body) &&
      !runtimePage.body.includes('action="/ai/test"') &&
      !routingPage.body.includes('action="/ai/test"'),
  );
  check(
    'Testing says that the check sends no message and touches no consent',
    testingPage.body.includes('asks each of them for one word') && testingPage.body.includes('It sends no message to any group'),
  );

  /* ── Clearing the counts ────────────────────────────────────────────────── */

  const reset = await app.inject({
    method: 'POST',
    url: '/ai/telemetry/reset',
    payload: { _csrf: csrf },
    headers: authed,
  });

  check(
    'clearing the counts leads back to the Telemetry page',
    reset.statusCode === 302 && reset.headers.location === '/engine/telemetry?reset=1',
    String(reset.headers.location ?? ''),
  );
  const clearedPage = await get('/engine/telemetry?reset=1');
  check(
    '  and the page reads it back: the list of last calls is empty',
    clearedPage.body.includes('data-calls-none') && !clearedPage.body.includes('data-call>'),
  );

  const noCsrf = await app.inject({
    method: 'POST',
    url: '/ai/telemetry/reset',
    payload: {},
    headers: authed,
  });

  check('AI mutation without CSRF is refused', noCsrf.statusCode === 403);
  for (const url of ['/ai/runtime', '/ai/routing', '/ai/test', '/ai/models/refresh']) {
    const refused = await app.inject({ method: 'POST', url, payload: { mode: 'rules' }, headers: authed });
    check(`  ${url} without CSRF is refused too`, refused.statusCode === 403, String(refused.statusCode));
  }
  check('  and none of them changed anything', aiRuntimeSnapshot().enabled === true);

  /* ── Pages of other workers that used to be AI Control pages ────────────── */

  const personalityOld = await get('/ai/personality');
  const personality =
    personalityOld.statusCode === 302 ? await get(String(personalityOld.headers.location)) : personalityOld;

  // CCB-S4-029. The old assertion read "Permanent personality profile: Not configured",
  // which is a page describing a feature rather than offering it. With a real editor and
  // no bot profile seeded here, the truthful state is that there is nothing to dial, and
  // the page must say so rather than render four sliders bound to nothing.
  // The page is another file's since CCB-S6-035 and lives at /character/personality. Its
  // empty state reads "There is no bot yet" there ("No bot profile yet" before); what is
  // asserted is the same: it says so, and it renders no dial bound to nothing.
  check(
    'personality page states the truthful empty state instead of inventing a personality',
    personality.statusCode === 200 &&
      personality.body.includes('There is no bot yet') &&
      !personality.body.includes('type="range"'),
    `status ${String(personality.statusCode)} at ${String(personalityOld.headers.location ?? '/ai/personality')}`,
  );

  /* ── Privacy and safety, Providers ──────────────────────────────────────── */

  const privacy = await get('/engine/privacy');
  check(
    'privacy page exposes hard boundaries',
    privacy.body.includes('data-find="A model run by somebody else"') &&
      privacy.body.includes('None, and none can be added') &&
      privacy.body.includes('data-find="Messages, names, what the model was told, what it wrote"') &&
      privacy.body.includes('Not kept') &&
      privacy.body.includes('data-find="Start a publication or a withdrawal"'),
  );
  check(
    'privacy page holds the way of a message and the statements that stood on the Overview',
    privacy.body.includes('data-section="The way of a message"') &&
      privacy.body.includes('data-section="What the model can never do"'),
  );

  const providers = await get('/engine/providers');
  check(
    'Providers shows the model server, where it is, and that there is no outside provider',
    providers.body.includes('http://10.8.0.4:11434') &&
      providers.body.includes('On this machine or a private network') &&
      providers.body.includes('None, and none can be added') &&
      providers.body.includes('LOCAL_AI_BASE_URL'),
  );
  check(
    'no placeholder for a provider or a policy that does not exist is shown',
    !/OpenAI|Anthropic|Not configured|roadmap|coming later|not integrated/i.test(
      providers.body + privacy.body + testingPage.body + hardwarePage.body,
    ),
  );

  /* ── Audit ──────────────────────────────────────────────────────────────── */

  const audit = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n
       FROM audit_log
      WHERE action IN ('local-ai.toggle', 'local-ai.routing.update', 'local-ai.telemetry.reset')`,
  );

  check('AI mutations remain audited', (audit.rows[0]?.n ?? 0) >= 4);

  const auditPage = await get('/engine/audit');
  check(
    'the Audit page shows those entries: what, and who',
    (auditPage.body.match(/data-engine-change/g) ?? []).length === (audit.rows[0]?.n ?? 0) &&
      auditPage.body.includes('Other models chosen') &&
      auditPage.body.includes('Switched to fixed rules only') &&
      auditPage.body.includes('Counts cleared') &&
      auditPage.body.includes('<td>operator</td>'),
    `${String((auditPage.body.match(/data-engine-change/g) ?? []).length)} shown, ${String(audit.rows[0]?.n ?? 0)} recorded`,
  );
  check(
    'and names the three recorded actions by their technical names too',
    auditPage.body.includes('<code>local-ai.toggle</code>') &&
      auditPage.body.includes('<code>local-ai.routing.update</code>') &&
      auditPage.body.includes('<code>local-ai.telemetry.reset</code>'),
  );

  /* ── Secrets, on every Engine page ──────────────────────────────────────── */

  const everyPage = [
    telemetry,
    runtimePage,
    modelsPage,
    routingPage,
    hardwarePage,
    testingPage,
    privacy,
    providers,
    auditPage,
  ];
  check(
    'secrets never appear',
    everyPage.every(
      (p) =>
        !p.body.includes(DB_SECRET) &&
        !p.body.includes(SESSION_SECRET) &&
        !p.body.includes(adminCfg.adminPasswordHash),
    ),
  );
  check(
    'every section of every Engine page says that it holds for all bots',
    everyPage.every((p) => {
      const sections = (p.body.match(/<section class="sec"/g) ?? []).length;
      const scoped = (p.body.match(/data-scope="/g) ?? []).length;
      const all = (p.body.match(/data-scope="all"/g) ?? []).length;
      // The Runtime page also shows sections another file offers, which may hold for one bot.
      return sections > 0 && sections === scoped && (p === runtimePage || sections === all);
    }),
  );
  check(
    'no em-dash, en-dash or horizontal bar on any Engine page',
    everyPage.every((p) => !/[\u2012-\u2015]/.test(p.body.slice(p.body.indexOf('data-page-layer')))),
  );

  /* ── The service started without the language model, the choice still the model ── */

  // The third state of the mode rows, and the only one where both forms stand side by side:
  // the stored choice is the language model, the service was started with it switched off,
  // so the fixed rules answer. The switch to the model cannot be used and says why; the other
  // form is how the operator makes the fixed rules the choice.
  resetAiRuntimeForTests();
  await AiRuntimeService.load(db, { ...localAi, enabled: false }, { fetchImpl: fakeFetch });
  check(
    'started without the language model: the choice is still the model, the fixed rules answer',
    aiRuntimeSnapshot().requestedEnabled === true && aiRuntimeSnapshot().enabled === false,
  );
  const closedPage = await get('/engine/runtime');
  check(
    '  the page says so, in amber, in the row that shows what is in use',
    closedPage.body.includes('Your choice is the language model, but the fixed rules are answering'),
  );
  check(
    '  the switch to the model cannot be pressed and says why and what to do first',
    /<button[^>]*\sdisabled[^>]*>\s*(?:<svg[^>]*><path[^>]*><\/svg>)?\s*Switch on\s*<\/button>/.test(closedPage.body) &&
      closedPage.body.includes('data-blocked') &&
      closedPage.body.includes('LOCAL_AI_ENABLED=true') &&
      closedPage.body.includes('href="/engine/providers"'),
  );
  check(
    '  and both forms stand: the fixed rules can be made the choice',
    modeForms(closedPage.body).join() === 'local,rules' && closedPage.body.includes('Make fixed rules your choice'),
    modeForms(closedPage.body).join(),
  );
  const refusedOn = await app.inject({
    method: 'POST',
    url: '/ai/runtime',
    payload: { _csrf: csrf, mode: 'local' },
    headers: authed,
  });
  check(
    '  posting the switch anyway is refused by the server, not only by the button',
    String(refusedOn.headers.location).startsWith('/engine/runtime?error=') && aiRuntimeSnapshot().enabled === false,
    String(refusedOn.headers.location ?? ''),
  );
  const chooseRules = await app.inject({
    method: 'POST',
    url: '/ai/runtime',
    payload: { _csrf: csrf, mode: 'rules' },
    headers: authed,
  });
  const chosenPage = await get('/engine/runtime');
  check(
    '  making the fixed rules the choice is stored, and the row becomes a statement',
    chooseRules.headers.location === '/engine/runtime?saved=1' &&
      aiRuntimeSnapshot().requestedEnabled === false &&
      chosenPage.body.includes('data-mode-current="rules"') &&
      modeForms(chosenPage.body).join() === 'local',
    modeForms(chosenPage.body).join(),
  );
  const closedRouting = await get('/engine/routing');
  // The two choices of the local model. The local model stands once more above them, among who can think for her (CCB-S6-066).
  const localOnly = closedRouting.body.slice(closedRouting.body.indexOf('id="which-model"'));
  check(
    '  Routing: both choices cannot be changed, and each says why and what to do first',
    (localOnly.match(/<select[^>]*\sdisabled/g) ?? []).length === 2 &&
      (localOnly.match(/data-blocked/g) ?? []).length === 2 &&
      localOnly.includes('LOCAL_AI_ENABLED=true'),
  );

  await app.close();
  resetAiRuntimeForTests();

  console.log('\n=== RESULTS ===');
  console.log(`StepSuccessful: ${failures === 0}`);
  console.log(`Failures: ${failures}`);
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
  console.error('NetworkUsed: false');
  console.error('SimpleXMessageSent: false');
  console.error('ConsentExecuted: false');
  console.error('ProductionChanged: false');
  process.exit(1);
});
