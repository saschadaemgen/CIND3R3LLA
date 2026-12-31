/**
 * What is emptied is gone in SimpleX, too, and what is public outlives a group's timer
 * (CCB-S6-072, D-344 and D-345).
 *
 * The core is a stand-in that answers as the real one (7.2.0) was MEASURED to on throwaway profiles:
 * `apiGetChatItemInfo` throws `chatItemNotFound` or `groupNotFound`, an internal deletion answers
 * with what it took and says nothing about what was not there, and the limit of a private chat
 * deletes when it is set anew and not when the same one is said again. The runtime methods, the job,
 * the capture handler, the bridge's intake and the page are the real ones.
 *
 * Every spared message stands beside one that has to go, in the same pass.
 *
 *   npx tsx scripts/verify-emptied.ts
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { preApproveConsents } from './lib/pre-approved.js';
import { registerCapture, type CaptureHost, type CaptureHooks } from '../src/capture/handler.js';
import { registerBridgeIntake } from '../src/plugins/channel-bridge/intake.js';
import { insertBridgePost, upsertBridgeChannel } from '../src/plugins/channel-bridge/store.js';
import { markDeleted } from '../src/db/messages.js';
import { applyReaction, grantReactionConsent } from '../src/db/reactions.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';
import { recordOptIn } from '../src/db/consent.js';
import { setSetting } from '../src/db/settings.js';
import { cutoffFor, getRetentionSettings, saveRetentionSettings, startRetentionSweeper, sweepUnconsented } from '../src/archive/retention.js';
import { lastCoreTidy, tidyCore, waitingInCore } from '../src/archive/core-tidy.js';
import { ORIGINALS_KEY } from '../src/bot/originals.js';
import { setCoreTidyPort, type CoreTidyPort } from '../src/bot/core-delete.js';
import { MultiProfileRuntime } from '../src/bot/runtime/core.js';
import { setRuntimeAdminHandle } from '../src/bot/runtime/admin-actions.js';
import { CORE_TIDY_JOB, makeCoreTidyHandler } from '../src/queue/jobs/core-tidy.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import type { Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';
import { tempDir } from './lib/temp.js';
import * as argon2 from 'argon2';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${ok || !detail ? '' : `: ${detail}`}`);
}

const DAY = 86_400_000;
const OLD = new Date(Date.now() - 5 * DAY);

/* ── the core ─────────────────────────────────────────────────────────────── */

interface Item { shared: string; group: number; versions: number; reactions: number }
const items = new Map<number, Item>();
const groupsInCore = new Set([1, 2]);
/** A group of a profile that is still in the core and that no bot runs as any more. */
const LEFT_BEHIND = 3;
let active = 0;
let silent = false;
const contacts = new Map<number, { ttl: number | null; messages: number[] }>();
const commands: string[] = [];
let refuseErase = false;
let duringLook: (() => Promise<void>) | null = null;
const storeError = (type: string): Error => Object.assign(new Error('Chat command error (see chatError property)'), { chatError: { type: 'errorStore', storeError: { type } } });
const chat = {
  apiGetChatItemInfo: async (_t: string, group: number, id: number) => {
    if (silent) throw new Error('no answer');
    // Measured: the core looks among the groups of the profile that is active, and of no other.
    if (active === 2 ? group !== LEFT_BEHIND : !groupsInCore.has(group)) throw storeError('groupNotFound');
    const i = items.get(id);
    if (!i || i.group !== group) throw storeError('chatItemNotFound');
    return { chatItem: { chatItem: { meta: { itemId: id, itemSharedMsgId: i.shared } } } };
  },
  apiDeleteChatItems: async (_t: string, group: number, ids: number[], mode: string) => {
    commands.push(`delete ${mode}`);
    if (refuseErase) return [];
    if (active === 2 ? group !== LEFT_BEHIND : !groupsInCore.has(group)) throw storeError('groupNotFound');
    return ids.filter((id) => items.get(id)?.group === group).map((id) => {
      items.delete(id);
      return { deletedChatItem: { chatItem: { meta: { itemId: id } } } };
    });
  },
  apiListUsers: async () => [{ user: { userId: 1 } }, { user: { userId: 2 } }],
  apiListContacts: async () => [...contacts.keys()].map((contactId) => ({ contactId })),
  sendChatCmd: async (cmd: string) => {
    const m = /^\/_ttl 1 (@)?(\d+)(?: (\d+))?$/.exec(cmd);
    commands.push(cmd);
    if (m?.[1] !== '@') return { type: 'chatItemTTL' };
    const c = contacts.get(Number(m[2]));
    const next = Number(m[3]);
    if (!c) return { type: 'chatCmdError' };
    // Measured: it deletes when there was none or a longer one, and not when the same is said again.
    if (next > 0 && (c.ttl === null || c.ttl === 0 || next < c.ttl)) c.messages = c.messages.filter((at) => Date.now() - at < next * 1000);
    c.ttl = next;
    return { type: 'cmdOk' };
  },
};
function runtime(): MultiProfileRuntime {
  const r = new MultiProfileRuntime({ dbPrefix: './x', profiles: [] });
  const open = r as unknown as { chatApiInstance: unknown; schedulerInstance: unknown; hosted: unknown };
  open.chatApiInstance = chat;
  open.hosted = [{ simplexUserId: 1, displayName: 'CIND3R3LLA' }];
  open.schedulerInstance = { run: (u: number, _l: string, fn: () => Promise<unknown>) => { active = u; return fn(); } };
  r.ownership.adopt(1, [...groupsInCore].map((groupId) => ({ groupId, localDisplayName: 'g', sharedKey: null }) as never));
  return r;
}
const rt = runtime();
const port: CoreTidyPort = {
  look: async (g, i) => { const seen = await rt.lookAtItems(g, i); await duringLook?.(); return seen; },
  erase: (g, i) => rt.eraseItems(g, i),
  limitPrivateChats: (s) => rt.limitPrivateChats(s),
};

async function main(): Promise<void> {
  setLogLevel('error');
  const pg = new PGlite({ extensions: { vector } });
  const db = {
    async query(sql: string, values?: unknown[]) {
      const r = await pg.query(sql, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: (r.affectedRows ?? r.rows.length) as number };
    },
  } as unknown as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await preApproveConsents((sql) => pg.exec(sql));
  const root = tempDir('cinderella-emptied-');

  let n = 100;
  const add = async (member: string, o: { group?: number; bot?: boolean; replyTo?: number; at?: Date; inCore?: boolean; shared?: string } = {}): Promise<{ id: number; item: number }> => {
    n += 1;
    const group = o.group ?? 1;
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO messages (group_id, group_msg_id, shared_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json, is_bot, bot_category, search_body, reply_to_id)
       VALUES ($1, $2, $3, $4, 'Somebody', $5, 'text', $6, '{"a":1}'::jsonb, $7, $8, $9, $10) RETURNING id`,
      [group, n, `s-${String(n)}`, member, (o.at ?? OLD).toISOString(), `words ${String(n)}`, o.bot === true, o.bot ? 'conversation' : null, o.bot ? 'words' : null, o.replyTo ?? null],
    );
    if (o.inCore !== false) items.set(n, { shared: o.shared ?? `s-${String(n)}`, group, versions: 2, reactions: 1 });
    return { id: Number(rows[0]?.id), item: n };
  };
  const sweep = () => sweepUnconsented(db, root, cutoffFor(24, new Date()));
  const erasedAt = async (id: number): Promise<boolean> => (await db.query<{ e: boolean }>('SELECT core_erased_at IS NOT NULL AS e FROM messages WHERE id = $1', [id])).rows[0]?.e === true;
  const isPublic = async (id: number): Promise<boolean> => (await db.query('SELECT 1 FROM published_messages WHERE id = $1', [id])).rows.length > 0;

  console.log('\n1. A group\'s timer, a member, and a moderator');
  await recordOptIn(db, 'pub', new Date(Date.now() - 30 * DAY).toISOString());
  await recordOptIn(db, 'fan', new Date(Date.now() - 30 * DAY).toISOString());
  await grantReactionConsent(db, 'fan', new Date(Date.now() - 30 * DAY).toISOString());
  await createEmbedInstance(db, 'S', DEFAULT_EMBED_SETTINGS);
  const posts = { timer: await add('pub'), own: await add('pub'), moderated: await add('pub'), unsaid: await add('pub') };
  for (const p of Object.values(posts)) await applyReaction(db, { groupId: 1, groupMsgId: p.item, memberId: 'fan', reaction: '👍', at: new Date().toISOString(), added: true, groupMemberId: 1, contactId: undefined } as never);
  check('CONTROL: all four are public', (await Promise.all(Object.values(posts).map((p) => isPublic(p.id)))).every(Boolean));
  const listeners = new Map<string, ((ev: unknown) => Promise<void>)[]>();
  const source = { on: (name: string, fn: (ev: unknown) => Promise<void>) => void listeners.set(name, [...(listeners.get(name) ?? []), fn]) };
  const fire = async (name: string, ev: unknown): Promise<void> => { for (const fn of listeners.get(name) ?? []) await fn(ev); };
  registerCapture({ chat: source, fileReceiver: {} } as unknown as CaptureHost, { groupName: 't' } as never, { onMessage: () => undefined, onDeleted: (g, ids) => void markDeleted(db, g, ids) } as CaptureHooks);
  const deletion = (item: number, dir: string, group = 1, kept = true) => ({
    deletedChatItem: { chatInfo: { type: 'group', groupInfo: { groupId: group } }, chatItem: { chatDir: { type: dir }, meta: { itemId: item } } },
    ...(kept ? { toChatItem: {} } : {}),
  });
  await fire('chatItemsDeleted', { type: 'chatItemsDeleted', byUser: true, timed: true, chatItemDeletions: [deletion(posts.timer.item, 'groupRcv', 1, false)] });
  await fire('chatItemsDeleted', { type: 'chatItemsDeleted', byUser: false, timed: false, chatItemDeletions: [deletion(posts.own.item, 'groupRcv')] });
  await fire('groupChatItemsDeleted', { type: 'groupChatItemsDeleted', byUser: false, groupInfo: { groupId: 1 }, chatItemIDs: [posts.moderated.item] });
  await fire('chatItemsDeleted', { type: 'chatItemsDeleted', byUser: true, chatItemDeletions: [deletion(posts.unsaid.item, 'groupRcv')] });
  await new Promise((r) => setTimeout(r, 30));
  const reactions = async (id: number): Promise<number> => (await db.query('SELECT 1 FROM message_reactions WHERE message_id = $1', [id])).rows.length;
  check('the timer: the post stays public, with its reactions', (await isPublic(posts.timer.id)) && (await reactions(posts.timer.id)) === 1);
  check('the member deletes it: it leaves the stream', !(await isPublic(posts.own.id)) && (await reactions(posts.own.id)) === 0);
  check('a moderator deletes it: it leaves the stream', !(await isPublic(posts.moderated.id)));
  check('a deletion that does not say what it was counts as one', !(await isPublic(posts.unsaid.id)));

  await db.query(`INSERT INTO cinderella_bot_profiles (slug, display_name, enabled) VALUES ('her-bot', 'CIND3R3LLA', TRUE)`);
  const BOT = Number((await db.query<{ id: string }>(`SELECT id FROM cinderella_bot_profiles WHERE slug = 'her-bot'`)).rows[0]?.id);
  await upsertBridgeChannel(db, { botProfileId: BOT, sourceGroupId: 50, channelName: 'Crier', link: 'https://simplex.chat/c#placeholder' });
  const chan = await insertBridgePost(db, { botProfileId: BOT, sourceGroupId: 50, sharedMsgId: 'c1', itemId: 900, text: 'x', postedAt: new Date() });
  registerBridgeIntake({ chat: source, fileReceiver: {} } as never, BOT, () => ({ db, isEnabledFor: () => true }) as never);
  await fire('chatItemsDeleted', { byUser: true, timed: true, chatItemDeletions: [deletion(900, 'channelRcv', 50, false)] });
  check('a channel\'s own timer takes nothing back either', (await db.query('SELECT 1 FROM cinderella_bridge_posts WHERE id = $1 AND deleted_at IS NULL', [chan.id])).rows.length === 1);

  console.log('\n2. Exactly what was emptied');
  const a = await add('nobody');
  const reply = await add('bot', { bot: true, replyTo: a.id });
  const elsewhere = await add('nobody', { group: 2 });
  const notThere = await add('nobody', { inCore: false });
  const goneGroup = await add('nobody', { group: 9, inCore: false });
  const leftBehind = await add('nobody', { group: LEFT_BEHIND });
  const other = await add('nobody', { shared: 'somebody-elses' });
  const spared = {
    'a public post': await add('pub'),
    'one that is too young to be emptied': await add('nobody', { at: new Date() }),
    'one that was reported': await add('nobody'),
    'one that was decided on': await add('nobody'),
    'one that is held as evidence': await add('nobody'),
    'one that waits for an answer': await add('waits'),
  };
  await db.query(`INSERT INTO publication_requests (kind, state, member_id, group_id, display_name, message_id, requested_at) VALUES ('single', 'pending', 'waits', 1, 'W', $1, now())`, [spared['one that waits for an answer'].id]);
  await sweep();
  // These three were emptied and only then reported, decided on, held: the mark alone would let them go.
  await db.query(`INSERT INTO reports (message_id, reason, reporter_hash) VALUES ($1, 'other', 'h')`, [spared['one that was reported'].id]);
  await db.query(`UPDATE messages SET moderation_state = 'rejected' WHERE id = $1`, [spared['one that was decided on'].id]);
  await db.query(`INSERT INTO evidence_holds (message_id, source) VALUES ($1, 'report')`, [spared['one that is held as evidence'].id]);

  const unsafe = await tidyCore({ db, port, messages: 'delete', privateDays: null }).then(() => false, (e: Error) => /within reach/.test(e.message));
  check('while her own files are within reach nothing is deleted', unsafe && items.has(a.item));
  await setSetting(db, ORIGINALS_KEY, { moved: 0 });

  const before = items.size;
  const looked = await tidyCore({ db, port, messages: 'count', privateDays: null });
  check('counting deletes nothing and marks nothing', items.size === before && !(await erasedAt(a.id)) && looked.deleted === 0);
  check('and counts what is there', looked.looked === 7 && looked.found === 5 && looked.otherMessage === 1, JSON.stringify(looked));

  const done = await tidyCore({ db, port, messages: 'delete', privateDays: null });
  check('the emptied message is gone in SimpleX', !items.has(a.item) && (await erasedAt(a.id)));
  check('her answer to it, too', !items.has(reply.item) && (await erasedAt(reply.id)));
  check('and one in another group', !items.has(elsewhere.item));
  check('and one of a bot that no longer runs, which SimpleX still has', !items.has(leftBehind.item) && (await erasedAt(leftBehind.id)));
  check('one that was not there any more is done as well', (await erasedAt(notThere.id)) && (await erasedAt(goneGroup.id)));
  check('another message under the same number is left alone, and it is said', items.has(other.item) && !(await erasedAt(other.id)) && done.otherMessage === 1);
  for (const [what, m] of Object.entries(spared)) check(`${what} is still there`, items.has(m.item) && !(await erasedAt(m.id)));
  check('the numbers are right', done.deleted === 4 && done.refused === 0, JSON.stringify(done));
  check('only on this machine: every deletion was "internal"', commands.filter((c) => c.startsWith('delete')).length > 0 && commands.filter((c) => c.startsWith('delete')).every((c) => c === 'delete internal'));
  check('what may not go is counted for the page', (await waitingInCore(db)).kept === 3 && (await waitingInCore(db)).waiting === 1, JSON.stringify(await waitingInCore(db)));
  check('and a second run has nothing to do', (await tidyCore({ db, port, messages: 'delete', privateDays: null })).deleted === 0);

  const late = await add('nobody');
  const refused = await add('nobody');
  await sweep();
  duringLook = async () => { duringLook = null; await db.query(`INSERT INTO reports (message_id, reason, reporter_hash) VALUES ($1, 'other', 'h')`, [late.id]); };
  await tidyCore({ db, port, messages: 'delete', privateDays: null });
  check('one that is reported while she looks is not deleted', items.has(late.item) && !(await erasedAt(late.id)) && !items.has(refused.item));
  const third = await add('nobody');
  const far = await add('nobody', { group: 9, inCore: false });
  await sweep();
  silent = true;
  const mute = await tidyCore({ db, port, messages: 'delete', privateDays: null });
  silent = false;
  check('where SimpleX does not answer, nothing counts as gone', mute.deleted === 0 && mute.refused >= 2 && !(await erasedAt(third.id)) && !(await erasedAt(far.id)));
  refuseErase = true;
  const no = await tidyCore({ db, port, messages: 'delete', privateDays: null });
  refuseErase = false;
  check('one SimpleX refuses is not called deleted', no.refused === 1 && no.deleted === 0 && !(await erasedAt(third.id)));
  await db.query(`UPDATE messages SET content_swept_at = NULL, text_body = 'edited' WHERE id = $1`, [a.id]);
  check('one that gets words again starts anew', !(await erasedAt(a.id)));
  const refusedSql = await db.query(`UPDATE messages SET core_erased_at = now() WHERE id = $1`, [spared['a public post'].id]).then(() => false, () => true);
  check('and the mark cannot stand on a message that was not emptied', refusedSql);

  console.log('\n3. Private chats, and nothing else');
  contacts.set(1, { ttl: null, messages: [Date.now() - 20 * DAY, Date.now() - DAY] });
  contacts.set(2, { ttl: 7 * 86_400, messages: [Date.now() - 8 * DAY, Date.now()] });
  const groupItems = items.size;
  const priv = await tidyCore({ db, port, messages: 'leave', privateDays: 7 });
  check('older than a week goes, younger stays', contacts.get(1)?.messages.length === 1 && contacts.get(1)?.ttl === 604_800);
  check('also where the limit stood already', contacts.get(2)?.messages.length === 1);
  check('no message of a group is touched, and no group gets a limit', items.size === groupItems && commands.filter((c) => c.startsWith('/_ttl')).every((c) => /^\/_ttl 1 @\d+ \d+$/.test(c)));
  check('it is said how many', priv.privateChats === 2 && priv.privateFailed === 0 && priv.looked === 0);

  console.log('\n4. The night');
  setCoreTidyPort(null);
  const handler = makeCoreTidyHandler(db);
  const run = (what: string): Promise<unknown> => Promise.resolve(handler({ what }, undefined as never));
  check('while she is not running the job is tried again', await run('night').then(() => false, () => true));
  setCoreTidyPort(port);
  await saveRetentionSettings(db, { enabled: true, hours: 24, core: false, privateDays: 0 });
  commands.length = 0;
  await setSetting(db, 'coreTidy', null);
  await run('night');
  check('both off: nothing happens', commands.length === 0 && items.has(third.item));
  await saveRetentionSettings(db, { enabled: true, hours: 24, core: true, privateDays: 7 });
  await run('night');
  check('both on: both', !items.has(third.item) && commands.some((c) => c === '/_ttl 1 @1 604800'));
  await saveRetentionSettings(db, { enabled: true, hours: 24, core: true, privateDays: 0 });
  await run('night');
  check('"for ever" takes the limits off again', contacts.get(1)?.ttl === 0 && (await lastCoreTidy(db))?.privateChats === 2);
  let after = 0;
  let clock = new Date(2026, 0, 1, 23, 59, 59, 980).getTime();
  const stop = startRetentionSweeper({ runOnce: () => Promise.reject(new Error('the sweep failed')) }, () => new Date((clock += 5)), () => { after += 1; return Promise.resolve(); });
  await new Promise((r) => setTimeout(r, 120));
  stop.stop();
  check('it follows each night\'s emptying, also one that failed', after >= 1);

  console.log('\n5. The page');
  setCoreTidyPort(port);
  setRuntimeAdminHandle({
    bots: [{ config: { botProfileId: BOT, displayName: 'CIND3R3LLA' }, simplexUserId: 1, profile: { simplexUserId: 1 } }],
    runtime: {
      state: 'ready',
      getChatItemTTL: () => Promise.resolve(ttl),
      setChatItemTTL: (_u: number, s: number) => { ttl = s; return Promise.resolve(); },
      listGroups: () => Promise.resolve([
        { groupId: 1, localDisplayName: 'timed', groupProfile: { displayName: 'Timed Group' }, membership: { memberStatus: 'connected' }, fullGroupPreferences: { timedMessages: { enable: 'on', ttl: 90 * 86_400 } } },
        { groupId: 2, localDisplayName: 'plain', groupProfile: { displayName: 'Plain Group' }, membership: { memberStatus: 'connected' }, fullGroupPreferences: { timedMessages: { enable: 'off', ttl: 86_400 } } },
      ]),
    },
  } as never);
  let ttl = 86_400;
  registerNav();
  const cfg = { botDisplayName: 'C', simplexDbPrefix: './x', simplexFilesFolder: './x', groupName: 't', mediaRoot: root, musicRoot: root, assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error' } as Config;
  const app = buildServer({ db, adminCfg: { adminPort: 0, adminUsername: 'operator', adminPasswordHash: await argon2.hash('emptied-password-1'), sessionSecret: 'verify-emptied-session-secret-0123456', publicOrigin: 'https://archive.example.test', rpId: 'archive.example.test', webauthnOrigin: 'https://archive.example.test', rpName: 'C' }, cfg, settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), mediaRoot: root, plugins: PluginService.withDefaults(db), registerViews: registerAdminViews });
  await app.ready();
  const login = await app.inject({ method: 'GET', url: '/login' });
  const jar = new Map<string, string>();
  const take = (r: { cookies: { name: string; value: string }[] }): void => { for (const c of r.cookies) jar.set(c.name, c.value); };
  take(login as never);
  const cookie = (): string => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const form = { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://archive.example.test' };
  const csrf0 = /name="_csrf" value="([^"]+)"/.exec(login.body)?.[1] ?? '';
  take((await app.inject({ method: 'POST', url: '/login', headers: { ...form, cookie: cookie() }, payload: new URLSearchParams({ _csrf: csrf0, username: 'operator', password: 'emptied-password-1' }).toString() })) as never);
  const see = async (): Promise<string> => (await app.inject({ method: 'GET', url: '/publishing/retention', headers: { cookie: cookie() } })).body;
  let body = await see();
  const csrf = /name="_csrf" value="([^"]+)"/.exec(body)?.[1] ?? '';
  const press = async (url: string, fields: Record<string, string>): Promise<number> => (await app.inject({ method: 'POST', url, headers: { ...form, cookie: cookie() }, payload: new URLSearchParams({ _csrf: csrf, ...fields }).toString() })).statusCode;
  const text = (h: string): string => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  check('a group with a timer is shown with its time, one without is not', /Timed Group.{0,80}90 days/.test(text(body)) && !body.includes('Plain Group'));
  check('and the sentence about reactions stands there', text(body).includes('new reactions to a public post are no longer counted'));
  check('a limit of SimpleX\'s own is shown with what it does', /a time limit of SimpleX itself is on \(1 day\)/.test(text(body)) && text(body).includes('the public ones as well'));
  await press('/retention/core/limit-off', {});
  check('and can be switched off', ttl === 0 && !text(await see()).includes('a time limit of SimpleX itself'));
  await press('/retention/core', { core: 'yes', privateDays: '30' });
  const s1 = await getRetentionSettings(db);
  await press('/retention/settings', { enabled: 'yes', hours: '72' });
  const s2 = await getRetentionSettings(db);
  check('each form saves its own half', s1.core && s1.privateDays === 30 && s1.hours === 24 && s2.core && s2.privateDays === 30 && s2.hours === 72, JSON.stringify(s2));
  await press('/retention/core', { privateDays: '30' });
  check('and the switch goes off again', !(await getRetentionSettings(db)).core);
  await press('/retention/core/now', { what: 'count' });
  await press('/retention/core/now', { what: 'delete' });
  const jobs = (await db.query<{ w: string }>(`SELECT payload->>'what' AS w FROM jobs WHERE type = $1 ORDER BY id`, [CORE_TIDY_JOB])).rows.map((r) => r.w).join();
  body = await see();
  check('both buttons start what they say, and the page says that she is at work', jobs === 'count,delete' && text(body).includes('She is looking through SimpleX'), jobs);
  check('no choice of a time limit for everything is offered any more', !/name="seconds"/.test(body));
  check('while SimpleX still has a copy the page says so', body.includes('data-core-missing'));
  await db.query('UPDATE messages SET core_erased_at = now() WHERE content_swept_at IS NOT NULL AND shared_msg_id IS NOT NULL');
  await press('/retention/core', { core: 'yes', privateDays: '7' });
  check('and once it has none and the switch is on, it says that it holds for both', !(await see()).includes('data-core-missing') && text(await see()).includes("the archive and for SimpleX's own copy"));
  check('the page names the backups', text(body).includes('up to 14 are kept'));

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
