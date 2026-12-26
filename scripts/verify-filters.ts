/**
 * Sharing and the stream's filters (CCB-S6-010, D-275). Real routes over PGlite. What a click
 * and a keystroke do in a framed browser is seen only in a browser, and was.
 *
 *   npx tsx scripts/verify-filters.ts
 */

import { PGlite } from '@electric-sql/pglite';
import { preApproveConsents } from './lib/pre-approved.js';
import { vector } from '@electric-sql/pglite-pgvector';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { upsertMessage } from '../src/db/messages.js';
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import { FILTER_CSS, FILTER_STRINGS } from '../src/web/front/filters.js';
import type { Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

async function main(): Promise<void> {
  setLogLevel('error');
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
  await recordOptIn(db, 'leaver', '2026-07-01T00:00:00Z');
  let seq = 0;
  const post = async (text: string, sentAt: string, type: 'text' | 'link' = 'text', member = 'm'): Promise<number> =>
    upsertMessage(db, { groupId: 1, groupMsgId: ++seq, sharedMsgId: null, senderMemberId: member, senderDisplayName: 'Ada', sentAt, type, textBody: text, linksText: null, rawJson: {} });
  for (let i = 1; i <= 50; i++) await post(`walnut number ${i}`, `2026-08-01T10:${String(i).padStart(2, '0')}:00Z`);
  const morning = await post('lantern in the morning', '2026-08-05T08:00:00Z');
  const evening = await post('lantern in the evening', '2026-08-05T23:30:00Z', 'link');
  const later = await post('lantern the day after', '2026-08-06T09:00:00Z');
  const leaving = await post('about to be withdrawn', '2026-08-07T09:00:00Z', 'text', 'leaver');

  const root = mkdtempSync(join(tmpdir(), 'cinderella-filters-'));
  const cfg = { botDisplayName: 'Cinderella', simplexDbPrefix: './x', simplexFilesFolder: './x', groupName: 't', mediaRoot: root, musicRoot: root, assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error' } as Config;
  registerNav();
  const app = buildServer({ db, adminCfg: { adminPort: 0, adminUsername: 'operator', adminPasswordHash: 'x', sessionSecret: 'verify-filters-session-secret-01234567', publicOrigin: 'https://archive.example.test', rpId: 'archive.example.test', webauthnOrigin: 'https://archive.example.test', rpName: 'C' }, cfg, settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), mediaRoot: root, plugins: PluginService.withDefaults(db), registerViews: registerAdminViews });
  await app.ready();
  const base = { ...DEFAULT_EMBED_SETTINGS, seamless: true, share: { enabled: true, alwaysVisible: false, networks: ['x', 'telegram'] as ('x' | 'telegram')[] } };
  const inst = await createEmbedInstance(db, 'S', base);
  const get = async (url: string) => app.inject({ method: 'GET', url });
  const ids = (html: string): number[] => [...html.matchAll(/id="msg-(\d+)"/g)].map((m) => Number(m[1]));
  const first = async (query: string): Promise<{ ids: number[]; total: number; next: string; more: boolean }> => {
    const d = (await get(`/embed/${inst.id}/page?view=frame&dir=older&${query}`)).json() as { html: string; total: number; nextCursor: string; hasMore: boolean };
    return { ids: ids(d.html), total: d.total, next: d.nextCursor, more: d.hasMore };
  };

  console.log('\n1. Each filter alone and combined, and cleared');
  const all = await first('');
  check('no filter: everything, with the count', all.total === 54 && all.ids.length === 16, String(all.total));
  check('search', (await first('q=lantern')).total === 3);
  check('search while a word is still being typed', (await first('q=lant')).total === 3);
  check('search with two words', (await first('q=lantern+even')).ids.join() === String(evening));
  check('a quoted phrase keeps its exact meaning', (await first('q=%22lant%22')).total === 0);
  check('kind', (await first('type=link')).ids.join() === String(evening));
  check('a from date', (await first('since=2026-08-05')).total === 4);
  const day = await first('since=2026-08-05&until=2026-08-05');
  check('one day, from and to the same: the whole day', day.ids.join() === [evening, morning].join(), day.ids.join());
  check('a to date includes that day', (await first('until=2026-08-05')).total === 52);
  check('combined', (await first('q=lantern&type=text&since=2026-08-05&until=2026-08-05')).ids.join() === String(morning));
  check('an empty result is zero', (await first('q=nothingatall')).total === 0);
  check('cleared: all again', (await first('')).total === 54 && ids((await get(`/embed/${inst.id}?view=frame`)).body).length === 30);
  check('control: the later post is outside that day', !day.ids.includes(later));

  console.log('\n2. The next page while a filter is active');
  const one = await first('q=walnut');
  const two = (await get(`/embed/${inst.id}/page?view=frame&dir=older&q=walnut&cursor=${one.next}`)).json() as { html: string; total?: number };
  check('it keeps the filter and continues', one.total === 50 && one.more && ids(two.html).length === 16 && ids(two.html).every((id) => !one.ids.includes(id) && id < morning));
  check('only the first chunk counts', two.total === undefined);

  console.log('\n3. Without scripts, and the tags with them');
  const page = (await get(`/embed/${inst.id}?view=frame`)).body;
  check('a plain form with a submit button, keeping the view', /<form class="filters" method="get"[\s\S]*?name="view" value="frame"[\s\S]*?<button type="submit">Filter<\/button>/.test(page));
  const sent = await get(`/embed/${inst.id}?view=frame&q=lantern&type=&since=&until=`);
  check('submitting it works', ids(sent.body).length === 3);
  check('tags for the allowed kinds, a search field and the count', /data-kind="music"/.test(page) && /class="find-q"/.test(page) && page.includes('54 posts'));
  const noLinks = await createEmbedInstance(db, 'No links', { ...base, media: { ...base.media, link: false } });
  check('a kind the instance does not allow has no tag', !(await get(`/embed/${noLinks.id}?view=frame`)).body.includes('data-kind="link"'));
  check('no date control of the browser in the date panel', /<form class="dates"[\s\S]*?type="text"[\s\S]*?type="text"/.test(page));
  check('German with lang=de', (await get(`/embed/${inst.id}?view=frame&lang=de`)).body.includes(FILTER_STRINGS.de.pick));
  check('an empty stream still has a list to fill', (await get(`/embed/${inst.id}?view=frame&q=nothingatall`)).body.includes('<ul class="items">'));
  check('tags are 40 px high and straight', /button\.tag\{[^}]*min-height:40px[^}]*border-radius:3px/.test(FILTER_CSS));
  check('the standalone page has the tags too', (await get(`/embed/${inst.id}`)).body.includes('class="filterui"'));
  check('the teaser has none', !(await get(`/embed/${inst.id}?view=teaser`)).body.includes('class="filterui"'));
  check('no forbidden dash in the words', !/[\u2012-\u2015]/.test(JSON.stringify(FILTER_STRINGS)));

  console.log('\n4. Share');
  const permalink = `https://archive.example.test/embed/${inst.id}/m/${morning}`;
  const entry = (html: string, id: number): string => new RegExp(`<li class="item[^"]*" id="msg-${String(id)}"[\\s\\S]*?</li>`).exec(html)?.[0] ?? '';
  const card = entry(page, morning);
  check('next to Report on a published post', /class="acts">\s*<details class="share">[\s\S]*<details class="report">/.test(card));
  check('the named networks and the post link', card.includes('twitter.com/intent/tweet?url=') && card.includes('t.me/share') && !card.includes('facebook.com') && card.includes(`data-url="${permalink}"`));
  check('links open in a new tab, without referrer', card.includes('target="_blank" rel="noopener noreferrer nofollow"'));
  const outside = [...page.matchAll(/<(script|img|iframe|link|source)\b[^>]*?\s(?:src|href)="(https?:\/\/[^"]+)"/g)].map((m) => m[2]).filter((u) => !u?.startsWith('https://archive.example.test'));
  check('nothing is loaded from a network before a press', outside.length === 0, outside.join());
  check('the teaser has it too', (await get(`/embed/${inst.id}?view=teaser`)).body.includes('<details class="share">'));
  const off = await createEmbedInstance(db, 'Off', { ...base, share: { ...base.share, enabled: false } });
  check('sharing off: no Share anywhere', !/class="(share|net|share-copy)"/.test((await get(`/embed/${off.id}?view=frame`)).body));
  const always = await createEmbedInstance(db, 'Always', { ...base, share: { ...base.share, alwaysVisible: true } });
  const shown = entry((await get(`/embed/${always.id}?view=frame`)).body, morning);
  check('always visible: the networks at the post, no panel', shown.includes('class="share-row"') && !shown.includes('<details class="share">'));
  check('the link works while published', (await get(`/embed/${inst.id}/m/${leaving}`)).statusCode === 200);
  await recordOptOut(db, 'leaver', '2026-08-20T00:00:00Z');
  check('and answers 404 after withdrawal', (await get(`/embed/${inst.id}/m/${leaving}`)).statusCode === 404);

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nPASS' : `\n${String(failures)} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
