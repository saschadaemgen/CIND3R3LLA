/**
 * Only the reactions of members who opted in are counted (CCB-S6-013, D-278).
 *
 * Drives the real capture handler with core events that name the member who reacted, the real
 * confirmation writes, and reads the stream. Of a member who has not said yes, nothing may
 * reach any table or log line.
 *
 *   npx tsx scripts/verify-reactions.ts
 */
import { PGlite } from '@electric-sql/pglite';
import { preApproveConsents } from './lib/pre-approved.js';
import { vector } from '@electric-sql/pglite-pgvector';
import { join } from 'node:path';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { upsertMessage, markDeleted } from '../src/db/messages.js';
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import { undoLastConsentAction } from '../src/db/consent-actions.js';
import { applyConsentChange } from '../src/consent/apply.js';
import { hintAboutReactions, reactionHintText } from '../src/consent/reaction-hint.js';
import { applyReaction, dropReactionsBy, grantReactionConsent } from '../src/db/reactions.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS, updateEmbedInstance } from '../src/db/embeds.js';
import { registerCapture, type CaptureHost, type CaptureHooks } from '../src/capture/handler.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import type { Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';
import { tempDir } from './lib/temp.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

const STRANGER = 'member-who-never-opted-in-7f3a';
const OLD = 'member-with-old-consent-51c2';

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
  await preApproveConsents((sql) => pg.exec(sql));
  const yes = async (member: string, at: string): Promise<void> => {
    await recordOptIn(db, member, at);
    await grantReactionConsent(db, member, at);
  };
  await yes('author', '2026-07-01T00:00:00Z');
  await yes('ann', '2026-07-01T00:00:00Z');
  await yes('ben', '2026-07-01T00:00:00Z');
  await recordOptIn(db, OLD, '2026-07-01T00:00:00Z');
  let seq = 0;
  const post = async (member: string, text: string, group = 1): Promise<{ id: number; item: number }> => {
    seq += 1;
    const id = await upsertMessage(db, { groupId: group, groupMsgId: seq, sharedMsgId: null, senderMemberId: member, senderDisplayName: 'Ada', sentAt: `2026-08-01T00:${String(seq).padStart(2, '0')}:00Z`, type: 'text', textBody: text, linksText: null, rawJson: {} });
    return { id, item: seq };
  };
  const published = await post('author', 'a published line');
  const hidden = await post('never-published', 'an unpublished line');

  const root = tempDir('cinderella-reactions-');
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
    onReaction: (r) => applyReaction(db, r),
    onMemberGone: (member) => dropReactionsBy(db, member),
  };
  registerCapture(host, { groupName: 't' } as never, hooks);
  const react = async (member: string, item: number, emoji: string, added = true, at = '2026-08-02T00:00:00Z'): Promise<void> => {
    await listeners.get('chatItemReaction')?.({
      type: 'chatItemReaction',
      added,
      reaction: {
        chatInfo: { type: 'group', groupInfo: { groupId: 1, localDisplayName: 't' } },
        chatReaction: {
          chatDir: { type: 'groupRcv', groupMember: { memberId: member, localDisplayName: member } },
          sentAt: at,
          reaction: { type: 'emoji', emoji },
          chatItem: { meta: { itemId: item }, reactions: [{ reaction: { type: 'emoji', emoji }, userReacted: false, totalReacted: 9 }] },
        },
      },
    });
  };
  const rows = async (): Promise<{ message_id: string; member_id: string }[]> =>
    (await db.query<{ message_id: string; member_id: string }>('SELECT message_id, member_id FROM message_reactions')).rows;
  const shown = async (id: number): Promise<string> => row(await card(id));

  console.log('\n1. A member who said yes is counted');
  const marker = async (): Promise<string> => /data-marker="([^"]+)" data-content="([^"]+)"/.exec(await card(published.id))?.[1] ?? '';
  const before = await marker();
  await react('ann', published.item, '👍');
  check('one reaction shows, as one, whatever total the group reports', (await shown(published.id)) === 'Reactions: 1 thumbs up', await shown(published.id));
  check('  and the live update is told', before !== (await marker()));
  await react('ben', published.item, '👍');
  await react('ben', published.item, '❤\uFE0F');
  await react('ann', published.item, '🚀');
  await react('ann', published.item, '🦄');
  await react('ann', published.item, '👍');
  check('several members add up, in the fixed order, only the eight, never twice', (await shown(published.id)) === 'Reactions: 2 thumbs up, 1 heart, 1 rocket', await shown(published.id));
  await react('ben', published.item, '👍', false);
  check('a removed one subtracts', (await shown(published.id)) === 'Reactions: 1 thumbs up, 1 heart, 1 rocket');
  check('German', row((JSON.parse(await get(`/embed/${inst.id}/card/${String(published.id)}?view=frame&lang=de`)) as { html: string }).html).startsWith('Reaktionen: 1 Daumen hoch'));
  check('numbers only: no name, id or button in the row', !/<div class="reactions"[^>]*>(?:(?!<\/div>).)*(<(a|button)\b|ann|ben|title=)/s.test(await card(published.id)));
  check('the standalone page shows them too', (await get(`/embed/${inst.id}`)).includes('class="reactions"'));
  for (const path of ['sitemap.xml', 'feed.xml']) check(`${path} knows nothing of reactions`, !/👍|reaction/i.test(await get(`/embed/${inst.id}/${path}`)));

  console.log('\n2. Nobody else, and nothing written about them');
  const counted = (await rows()).length;
  await react(STRANGER, published.item, '😂');
  await react(OLD, published.item, '😂');
  await react(STRANGER, published.item, '😂', false);
  check('a member who did not opt in is not counted', !(await shown(published.id)).includes('laugh') && (await rows()).length === counted);
  const tables = (await db.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).rows.map((r) => r.table_name);
  const holding: string[] = [];
  for (const table of tables) if ((await db.query(`SELECT 1 FROM "${table}" t WHERE t::text LIKE '%${STRANGER}%' LIMIT 1`)).rows.length) holding.push(table);
  check('no table holds anything of the member who did not opt in', holding.length === 0, holding.join());
  check('a member whose consent does not name reactions: no row', (await rows()).every((r) => r.member_id !== OLD));
  check('no log line names either', !logged.some((l) => l.includes(STRANGER) || l.includes(OLD)));
  await react('ann', hidden.item, '👍');
  check('an unpublished post: nothing stored', (await rows()).every((r) => Number(r.message_id) === published.id));

  console.log('\n3. Forward only');
  await grantReactionConsent(db, OLD, '2026-08-05T00:00:00Z');
  await react(OLD, published.item, '😢', true, '2026-08-04T00:00:00Z');
  check('a reaction given before the yes never counts, also when it arrives after it', !(await shown(published.id)).includes('sad'));
  await react(OLD, published.item, '✅', true, '2026-08-06T00:00:00Z');
  check('one given after it does', (await shown(published.id)).includes('1 check mark'));

  console.log('\n4. Withdrawing, leaving, being removed');
  const second = await post('ann', 'a line by ann');
  await react('ben', second.item, '👍');
  await react('author', second.item, '👍');
  await recordOptOut(db, 'ben', '2026-08-10T00:00:00Z');
  check("withdrawal takes the member's reactions off other members' posts", (await rows()).every((r) => r.member_id !== 'ben') && (await shown(second.id)) === 'Reactions: 1 thumbs up' && !(await shown(published.id)).includes('heart'));
  await yes('ben', '2026-08-11T00:00:00Z');
  check('opting in again brings none of them back', (await rows()).every((r) => r.member_id !== 'ben'));
  await react('ben', second.item, '🚀', true, '2026-08-12T00:00:00Z');
  await listeners.get('leftMember')?.({ member: { memberId: 'ben' } });
  check('leaving the group takes them out', (await rows()).every((r) => r.member_id !== 'ben'));
  await react('author', published.item, '👍', true, '2026-08-12T00:00:00Z');
  await listeners.get('deletedMember')?.({ deletedMember: { memberId: 'author' } });
  check('so does being removed', (await rows()).every((r) => r.member_id !== 'author'));
  await applyConsentChange(db, { memberId: 'cleo', at: '2026-08-13T00:00:00Z', action: 'opt_in', source: 'natural' });
  await grantReactionConsent(db, 'cleo', '2026-08-13T00:00:00Z');
  await react('cleo', second.item, '✅', true, '2026-08-14T00:00:00Z');
  await undoLastConsentAction(db, 'cleo', '2026-08-15T00:00:00Z', null);
  check('an undone opt-in takes them out', (await rows()).every((r) => r.member_id !== 'cleo'));
  await react('author', second.item, '😂', true, '2026-08-16T00:00:00Z');
  await db.query(`UPDATE consent SET revoked_at = '2026-08-17T00:00:00Z', revocation_mode = 'hide' WHERE member_id = 'author'`);
  check('a row whose consent no longer stands is never counted', !(await shown(second.id)).includes('laugh'));

  console.log('\n5. Deletion, the post withdrawn, and the switch');
  await react('ann', second.item, '✅', true, '2026-08-18T00:00:00Z');
  await markDeleted(db, 1, [second.item]);
  check('a deleted message loses its rows', (await rows()).every((r) => Number(r.message_id) !== second.id));
  await updateEmbedInstance(db, inst.id, 'S', { ...settings, showReactions: false });
  check('the switch off: no row in the stream', !(await get(`/embed/${inst.id}?view=frame`)).includes('class="reactions"'));
  const third = await post('ann', 'a third published line');
  await react('ann', third.item, '😂', true, '2026-08-19T00:00:00Z');
  check('  and nothing new is stored', (await rows()).every((r) => Number(r.message_id) !== third.id));
  await updateEmbedInstance(db, inst.id, 'S', settings);
  await recordOptOut(db, 'ann', '2026-08-20T00:00:00Z');
  check('withdrawal takes the counts under their own posts too', (await rows()).every((r) => r.member_id !== 'ann' && Number(r.message_id) !== third.id));

  console.log('\n6. Told once, privately, when a reaction does not count');
  const sent: { route: string; member: number; text: string }[] = [];
  let deliver = true;
  const send = async (route: 'direct' | 'support', to: { groupMemberId: number; text: string }): Promise<boolean> => {
    if (deliver) sent.push({ route, member: to.groupMemberId, text: to.text });
    return deliver;
  };
  await recordOptIn(db, 'gina', '2026-07-01T00:00:00Z');
  const fourth = await post('gina', 'a fourth published line');
  const hint = (memberId: string, item: number, extra: { contactId?: number; added?: boolean } = {}): Promise<void> =>
    hintAboutReactions(db, { groupId: 1, groupMsgId: item, memberId, reaction: '👍', at: '2026-08-21T00:00:00Z', added: extra.added ?? true, groupMemberId: 7, contactId: extra.contactId }, reactionHintText('cinderella', 'en'), send);
  await recordOptIn(db, 'dora', '2026-07-01T00:00:00Z');
  await hint('dora', fourth.item, { added: false });
  await hint('dora', hidden.item);
  await hint(STRANGER, fourth.item);
  check('nothing for a removed reaction, an unpublished post, or a member who never opted in', sent.length === 0);
  deliver = false;
  await hint('dora', fourth.item);
  deliver = true;
  await hint('dora', fourth.item);
  await hint('dora', fourth.item);
  check('once, and again only after a failed delivery', sent.length === 1 && sent[0]?.route === 'support' && sent[0].text.includes('publish me'), JSON.stringify(sent));
  await recordOptIn(db, 'emil', '2026-07-01T00:00:00Z');
  await hint('emil', fourth.item, { contactId: 3 });
  check('over the direct connection where there is one', sent[1]?.route === 'direct');
  await yes('fay', '2026-07-01T00:00:00Z');
  await hint('fay', fourth.item);
  check('never to a member whose reactions count', sent.length === 2);
  check('still nothing written about the member who never opted in', (await db.query(`SELECT 1 FROM consent WHERE member_id = $1`, [STRANGER])).rows.length === 0);
  // The Consent page moved to Publishing (CCB-S6-035). The old address only redirects, so
  // asking it would pass whatever the page itself did.
  const consentPage = await app.inject({ method: 'GET', url: '/publishing/consent' });
  check('the console page is behind sign-in', consentPage.statusCode !== 200);

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nPASS' : `\n${String(failures)} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
