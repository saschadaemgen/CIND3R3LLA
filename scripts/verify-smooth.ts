/**
 * The stream loads and moves smoothly (CCB-S6-007, D-272).
 *
 * The browser code is run here as the strings the page is served: the pager that decides when
 * to fetch, the "ready" message, and the reduced-motion switch. The server half walks the
 * real cursor endpoint. What it looks like and how many frames it drops can only be seen in
 * a browser, and was, framed from another origin.
 *
 *   npx tsx scripts/verify-smooth.ts
 */

import * as argon2 from 'argon2';
import { preApproveConsents } from './lib/pre-approved.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { upsertMessage } from '../src/db/messages.js';
import { recordOptIn } from '../src/db/consent.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import {
  MOTION_CSS,
  MOTION_HEAD,
  MOTION_SCRIPT,
  MOTION_STRINGS,
  PAGER_CORE,
} from '../src/web/front/motion.js';
import type { AdminConfig, Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

interface Pager {
  near(v: boolean): void;
  done(): void;
  start(): void;
}

function pager(): void {
  console.log('\n1. Endless loading: each page once, in order, and it stops');
  const create = new Function(`return (${PAGER_CORE.replace(/^function createPager/, 'function')});`)() as (
    env: unknown,
  ) => Pager;
  const loaded: number[] = [];
  const shown: string[] = [];
  let next = 1;
  const last = 3;
  const p = create({
    more: () => next <= last,
    load: () => loaded.push(next),
    status: (kind: string) => shown.push(kind),
  });
  const arrive = (): void => {
    next++;
    p.done();
  };
  p.start();
  check('nothing is fetched until the end is near', loaded.length === 0);
  p.near(true);
  p.near(true);
  p.near(true);
  check('near: one page, however often it is told', loaded.join() === '1' && shown.at(-1) === 'loading');
  arrive();
  check('still near: the next one follows', loaded.join() === '1,2');
  p.near(false);
  arrive();
  check('no longer near: it waits', loaded.join() === '1,2' && shown.at(-1) === '');
  p.near(true);
  arrive();
  check('each page once, in order', loaded.join() === '1,2,3', loaded.join());
  check('and at the end it says so', shown.at(-1) === 'end');
  p.near(true);
  check('  and fetches nothing more', loaded.length === 3);
  const fresh: number[] = [];
  const again = create({ more: () => true, load: () => fresh.push(1), status: () => undefined });
  again.near(true);
  check('a new page load (a new filter) starts again', fresh.length === 1);
}

async function ready(): Promise<void> {
  console.log('\n2. "Ready" is sent exactly once');
  const sent: Record<string, unknown>[] = [];
  const timers: (() => void)[] = [];
  const list = { length: 0 };
  const doc = {
    documentElement: { classList: { contains: () => false, add: () => undefined, remove: () => undefined } },
    body: { getBoundingClientRect: () => ({ height: 100 }) },
    fonts: { ready: Promise.resolve() },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => list,
    addEventListener: () => undefined,
  };
  new Function('window', 'document', 'location', 'parent', 'setTimeout', MOTION_SCRIPT)(
    {},
    doc,
    { search: '' },
    { postMessage: (data: Record<string, unknown>) => sent.push(data) },
    (fn: () => void) => timers.push(fn),
  );
  await new Promise((resolve) => setImmediate(resolve));
  // The fonts came first; now the 2.5 second limit fires as well.
  for (const fn of [...timers]) fn();
  const messages = sent.filter((m) => 'cinderellaEmbedReady' in m);
  check('once, although both the fonts and the time limit ended', messages.length === 1, String(messages.length));
  check('its shape', JSON.stringify(messages[0]) === '{"cinderellaEmbedReady":true}', JSON.stringify(messages[0]));
  check('the height goes first', 'cinderellaEmbedHeight' in (sent[0] ?? {}));

  console.log('\n3. Reduced motion, and no scripts');
  const classes = (reduce: boolean): string[] => {
    const added: string[] = [];
    new Function('window', 'document', 'matchMedia', 'setTimeout', MOTION_HEAD)(
      { IntersectionObserver: function () {}, matchMedia: true },
      { documentElement: { classList: { add: (c: string) => added.push(c), remove: () => undefined } } },
      () => ({ matches: reduce }),
      () => undefined,
    );
    return added;
  };
  check('motion on: the page may animate', classes(false).join() === 'anim');
  check('reduced motion: it may not', classes(true).length === 0);
  const rules = MOTION_CSS.split('\n').filter((line) => /opacity:0|transition:/.test(line) && !line.startsWith('@'));
  check(
    'every rule that hides or moves an entry needs that class',
    rules.length >= 4 && rules.every((line) => line.startsWith('.anim')),
    rules.filter((line) => !line.startsWith('.anim')).join(' | '),
  );
  check('strings in both languages, no forbidden dash', Object.keys(MOTION_STRINGS.de).join() === Object.keys(MOTION_STRINGS.en).join() && !/[\u2012-\u2015]/.test(JSON.stringify(MOTION_STRINGS)));
}

async function server(): Promise<void> {
  console.log('\n4. The pages themselves');
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await preApproveConsents((sql) => pg.exec(sql));
  await recordOptIn(db, 'm', '2026-07-01T00:00:00Z');
  for (let i = 1; i <= 90; i++) {
    await upsertMessage(db, {
      groupId: 1,
      groupMsgId: i,
      sharedMsgId: null,
      senderMemberId: 'm',
      senderDisplayName: 'Ada',
      sentAt: new Date(Date.parse('2026-08-01T00:00:00Z') + i * 60000).toISOString(),
      type: 'text',
      textBody: `${i % 3 === 0 ? 'THIRD ' : ''}post ${String(i)}`,
      linksText: null,
      rawJson: {},
    });
  }
  const root = mkdtempSync(join(tmpdir(), 'cinderella-smooth-'));
  const adminCfg: AdminConfig = {
    adminPort: 0,
    adminUsername: 'operator',
    adminPasswordHash: await argon2.hash('verify-smooth-password'),
    sessionSecret: 'verify-smooth-session-secret-0123456789',
    publicOrigin: 'https://archive.example.test',
    rpId: 'archive.example.test',
    webauthnOrigin: 'https://archive.example.test',
    rpName: 'Cinderella',
  };
  const cfg = { botDisplayName: 'Cinderella', simplexDbPrefix: './x', simplexFilesFolder: './x', groupName: 't', mediaRoot: root, musicRoot: root, assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error' } as Config;
  registerNav();
  const app = buildServer({ db, adminCfg, cfg, settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), mediaRoot: root, plugins: PluginService.withDefaults(db), registerViews: registerAdminViews });
  await app.ready();
  const inst = await createEmbedInstance(db, 'S', { ...DEFAULT_EMBED_SETTINGS, seamless: true });
  const get = async (url: string): Promise<string> => (await app.inject({ method: 'GET', url })).body;

  const walk = async (query: string): Promise<{ ids: number[]; sizes: number[] }> => {
    const first = await get(`/embed/${inst.id}?view=frame${query}`);
    const ids = [...first.matchAll(/id="msg-(\d+)"/g)].map((m) => Number(m[1]));
    const sizes = [ids.length];
    let cursor = /data-next-cursor="([^"]*)"/.exec(first)?.[1] ?? '';
    let more = /data-has-more="1"/.test(first);
    while (more && sizes.length < 40) {
      const page = JSON.parse(await get(`/embed/${inst.id}/page?view=frame&dir=older&cursor=${cursor}${query}`)) as {
        html: string;
        nextCursor: string;
        hasMore: boolean;
      };
      const got = [...page.html.matchAll(/id="msg-(\d+)"/g)].map((m) => Number(m[1]));
      ids.push(...got);
      sizes.push(got.length);
      cursor = page.nextCursor;
      more = page.hasMore;
    }
    return { ids, sizes };
  };
  const all = await walk('');
  check('30 first, then pages of 16, and an end', all.sizes.join() === '30,16,16,16,12', all.sizes.join());
  check('every post once, newest first', all.ids.length === 90 && all.ids.every((id, i) => i === 0 || id < (all.ids[i - 1] ?? 0)));
  const third = await walk('&q=THIRD');
  check('a filter starts again from the top and ends', third.ids.length === 30 && third.ids[0] === all.ids[0], `${String(third.ids.length)}`);

  const framed = await get(`/embed/${inst.id}?view=frame`);
  check('without scripts, older posts are a plain link', /<a\s+rel="next"[\s\S]*?>Older posts<\/a/.test(framed));
  check('and no entry is hidden by the markup', !/<li class="item[^"]*(pre|hidden)/.test(framed));
  check('the standalone page is as it was', !(await get(`/embed/${inst.id}`)).includes('cinderellaMotion'));
  check('the teaser moves and says ready too', (await get(`/embed/${inst.id}?view=teaser`)).includes('cinderellaEmbedReady'));
  await app.close();
  await pg.close();
}

async function main(): Promise<void> {
  setLogLevel('error');
  pager();
  await ready();
  await server();
  console.log(failures === 0 ? '\nPASS' : `\n${String(failures)} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
