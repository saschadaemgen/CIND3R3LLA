/**
 * Reactions as counts without names (CCB-S6-011, D-276).
 *
 * Drives the real capture handler with a core event that names the member who reacted, then
 * reads the stream. The member's identity must reach no table and no log line.
 *
 *   npx tsx scripts/verify-reactions.ts
 */

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { upsertMessage, markDeleted } from '../src/db/messages.js';
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import { reactionTotals, setReactionTotals } from '../src/db/reactions.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS, updateEmbedInstance } from '../src/db/embeds.js';
import { registerCapture, type CaptureHost, type CaptureHooks } from '../src/capture/handler.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import type { Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

const REACTOR = 'member-who-reacted-7f3a';

async function main(): Promise<void> {
  setLogLevel('debug');
  const logged: string[] = [];
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const real = console[name].bind(console);
    console[name] = (...args: unknown[]) => {
      const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
      if (line.startsWith('  [') || line.startsWith('\n') || line === 'PASS') real(...args);
      else logged.push(line);
    };
  }
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await recordOptIn(db, 'author', '2026-07-01T00:00:00Z');
  let seq = 0;
  const post = async (member: string, text: string, group = 1): Promise<{ id: number; item: number }> => {
    seq += 1;
    const id = await upsertMessage(db, { groupId: group, groupMsgId: seq, sharedMsgId: null, senderMemberId: member, senderDisplayName: 'Ada', sentAt: `2026-08-01T00:${String(seq).padStart(2, '0')}:00Z`, type: 'text', textBody: text, linksText: null, rawJson: {} });
    return { id, item: seq };
  };
  const published = await post('author', 'a published line');
  const hidden = await post('never-published', 'an unpublished line');

  const root = mkdtempSync(join(tmpdir(), 'cinderella-reactions-'));
  const cfg = { botDisplayName: 'Cinderella', simplexDbPrefix: './x', simplexFilesFolder: './x', groupName: 't', mediaRoot: root, musicRoot: root, assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error' } as Config;
  registerNav();
  const app = buildServer({ db, adminCfg: { adminPort: 0, adminUsername: 'operator', adminPasswordHash: 'x', sessionSecret: 'verify-reactions-session-secret-012345', publicOrigin: 'https://archive.example.test', rpId: 'archive.example.test', webauthnOrigin: 'https://archive.example.test', rpName: 'C' }, cfg, settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), mediaRoot: root, plugins: PluginService.withDefaults(db), registerViews: registerAdminViews });
  await app.ready();
  const settings = { ...DEFAULT_EMBED_SETTINGS, seamless: true };
  const inst = await createEmbedInstance(db, 'S', settings);
  const get = async (url: string): Promise<string> => (await app.inject({ method: 'GET', url })).body;
  const card = async (id: number): Promise<string> => (JSON.parse(await get(`/embed/${inst.id}/card/${String(id)}?view=frame`)) as { html?: string }).html ?? '';
  const row = (html: string): string => /class="reactions" role="img" aria-label="([^"]*)"/.exec(html)?.[1] ?? '';

  // The real handler, fed the core's event shape.
  const listeners = new Map<string, (ev: unknown) => Promise<void>>();
  const host = { chat: { on: (name: string, fn: (ev: unknown) => Promise<void>) => void listeners.set(name, fn) }, fileReceiver: {} } as unknown as CaptureHost;
  const hooks: CaptureHooks = {
    onMessage: () => undefined,
    onReactions: (group, item, totals) => setReactionTotals(db, group, item, totals),
  };
  registerCapture(host, { groupName: 't' } as never, hooks);
  const react = async (item: number, counts: [string, number][], added = true): Promise<void> => {
    await listeners.get('chatItemReaction')?.({
      type: 'chatItemReaction',
      added,
      reaction: {
        chatInfo: { type: 'group', groupInfo: { groupId: 1, localDisplayName: 't' } },
        chatReaction: {
          chatDir: { type: 'groupRcv', groupMember: { memberId: REACTOR, localDisplayName: REACTOR } },
          sentAt: '2026-08-02T00:00:00Z',
          reaction: { type: 'emoji', emoji: counts[0]?.[0] ?? '👍' },
          chatItem: { meta: { itemId: item }, reactions: counts.map(([emoji, n]) => ({ reaction: { type: 'emoji', emoji }, userReacted: false, totalReacted: n })) },
        },
      },
    });
  };

  console.log('\n1. Counts follow the group');
  const marker = async (): Promise<string> => /data-marker="([^"]+)" data-content="([^"]+)"/.exec(await card(published.id))?.[1] ?? '';
  const before = await marker();
  await react(published.item, [['👍', 1]]);
  check('one reaction shows', row(await card(published.id)) === 'Reactions: 1 thumbs up', row(await card(published.id)));
  check('  and the live update is told', before !== (await marker()));
  await react(published.item, [['🚀', 1], ['👍', 2], ['❤\uFE0F', 1], ['🦄', 5]]);
  check('a second adds, in the fixed order, only the eight', row(await card(published.id)) === 'Reactions: 2 thumbs up, 1 heart, 1 rocket', row(await card(published.id)));
  await react(published.item, [['👍', 1]], false);
  check('a removed one subtracts, and a tag at zero goes', row(await card(published.id)) === 'Reactions: 1 thumbs up', row(await card(published.id)));
  check('German', row((JSON.parse(await get(`/embed/${inst.id}/card/${String(published.id)}?view=frame&lang=de`)) as { html: string }).html) === 'Reaktionen: 1 Daumen hoch');
  const content = /data-content="([^"]+)"/.exec(await card(published.id))?.[1];
  await react(published.item, [['👍', 4]]);
  check('only the counts moved, not the post', content === /data-content="([^"]+)"/.exec(await card(published.id))?.[1]);
  check('no buttons, no links, no names in the row', !/<div class="reactions"[^>]*>(?:(?!<\/div>).)*<(a|button)\b/s.test(await card(published.id)));
  check('the standalone page shows them too', (await get(`/embed/${inst.id}`)).includes('class="reactions"'));

  console.log('\n2. Only for posts the stream shows');
  await react(hidden.item, [['👍', 3]]);
  const stored = async (): Promise<{ message_id: string }[]> => (await db.query<{ message_id: string }>('SELECT message_id FROM message_reactions')).rows;
  check('an unpublished post: nothing stored, nothing shown', (await stored()).every((r) => Number(r.message_id) === published.id) && !(await get(`/embed/${inst.id}?view=frame`)).includes('an unpublished line'));
  for (const path of ['sitemap.xml', 'feed.xml']) check(`${path} knows nothing of reactions`, !/👍|reaction/i.test(await get(`/embed/${inst.id}/${path}`)));

  console.log('\n3. No identity anywhere');
  const columns = (await db.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'message_reactions' ORDER BY ordinal_position`)).rows.map((r) => r.column_name);
  check('the table has no column for a person or a time', columns.join() === 'message_id,reaction,total', columns.join());
  const tables = (await db.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows.map((r) => r.table_name);
  const holding: string[] = [];
  for (const table of tables) if ((await db.query(`SELECT 1 FROM "${table}" t WHERE t::text LIKE '%${REACTOR}%' LIMIT 1`)).rows.length) holding.push(table);
  check('no table holds the member who reacted', holding.length === 0, holding.join());
  check('no log line names them', !logged.some((l) => l.includes(REACTOR)));
  const handler = readFileSync('src/capture/handler.ts', 'utf8');
  const body = handler.slice(handler.indexOf("on('chatItemReaction'"), handler.indexOf('// In-group deletions'));
  check('the handler does not read who it was', !/chatDir|groupMember|memberId/.test(body));

  console.log('\n4. Withdrawal, deletion and the switch');
  const second = await post('author', 'another published line');
  await react(second.item, [['✅', 2]]);
  await markDeleted(db, 1, [second.item]);
  check('a deleted message loses its counts', (await stored()).every((r) => Number(r.message_id) !== second.id));
  await updateEmbedInstance(db, inst.id, 'S', { ...settings, showReactions: false });
  check('the switch off: no row in the stream', !(await get(`/embed/${inst.id}?view=frame`)).includes('class="reactions"'));
  const third = await post('author', 'a third published line');
  await react(third.item, [['😂', 1]]);
  check('  and no new totals are stored', (await stored()).every((r) => Number(r.message_id) !== third.id));
  await updateEmbedInstance(db, inst.id, 'S', settings);
  await recordOptOut(db, 'author', '2026-08-20T00:00:00Z');
  check('withdrawal takes the counts with the post', (await stored()).length === 0);

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nPASS' : `\n${String(failures)} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
