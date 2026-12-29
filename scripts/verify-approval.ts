/**
 * Nothing goes public before the operator approved it (CCB-S6-023, D-284).
 *
 * The real capture handler, the real /publish handler, the real dialogue engine, the single-post
 * conversation and the real console routes over PGlite. The transport to SimpleX is a double
 * that records what would have been sent. It cannot see that a member's app shows a direct
 * invitation; that is live work.
 *
 *   npx tsx scripts/verify-approval.ts
 */

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import * as argon2 from 'argon2';
import { join } from 'node:path';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { setMemberCategory, upsertMessage } from '../src/db/messages.js';
import { insertBotMessage } from '../src/db/bot-messages.js';
import { recordOptIn } from '../src/db/consent.js';
import {
  listRequests,
  countPendingRequests,
  setNeedsApproval,
} from '../src/db/publication.js';
import { SWEEPABLE } from '../src/archive/retention.js';
import { registerCapture, type CaptureHost, type CaptureHooks } from '../src/capture/handler.js';
import { makeConsentHandler } from '../src/consent/commands.js';
import { ApprovalChat } from '../src/consent/approval-chat.js';
import { runNotices, NOTIFY_SETTING } from '../src/consent/approval-notices.js';
import { decide } from '../src/consent/approval.js';
import { setSetting } from '../src/db/settings.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog } from '../src/interaction/intent.js';
import { DEFAULT_INTERACTION, normalizeInteraction } from '../src/interaction/settings.js';
import { NO_LEGAL_PAGES } from '../src/interaction/legal-pages.js';
import { ArchiveService, DEFAULT_ARCHIVE, MEMBER_CATEGORIES, REPLY_CATEGORIES } from '../src/archive/settings.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { InteractionService } from '../src/interaction/settings.js';
import type { Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';
import { seededPromptRules } from './seeded-rules.js';
import { tempDir } from './lib/temp.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

const GROUP = 1;
const PASSWORD = 'approval-test-password';
type Q = Queryable;

function wrap(pg: PGlite): Q {
  return {
    async query(text, values) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as Q;
}

async function existingPublishersStay(): Promise<void> {
  console.log('\n1. Everyone publishing today stays public and is asked nothing');
  const pg = new PGlite({ extensions: { vector } });
  const db = wrap(pg);
  const all = await loadMigrationFiles();
  const before = all.filter((m) => m.name < '088');
  const after = all.filter((m) => m.name >= '088');
  for (const m of before) await pg.exec(m.sql);
  await db.query(
    "INSERT INTO consent (member_id, opted_in_at) VALUES ('old-member', '2026-01-01T00:00:00Z')",
  );
  await db.query(
    `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json)
     VALUES (1, 1, 'old-member', 'Old', '2026-02-01T00:00:00Z', 'text', 'an old post', '{}')`,
  );
  const ids = async (): Promise<string> =>
    (await db.query<{ id: string }>('SELECT id::text AS id FROM published_messages ORDER BY id')).rows
      .map((r) => r.id)
      .join(',');
  const was = await ids();
  for (const m of after) await pg.exec(m.sql);
  check('the published set is unchanged by the migration', was !== '' && (await ids()) === was, was);
  const audit = await db.query<{ n: string }>(
    "SELECT count(*)::text AS n FROM audit_log WHERE action = 'publication.approved-before-approval' AND target = 'old-member'",
  );
  check('an audit note says the consent existed before approval', audit.rows[0]?.n === '1');
  check('no request was created, so nobody is asked', (await listRequests(db)).length === 0);
  await pg.close();
}

async function main(): Promise<void> {
  setLogLevel('error');
  process.env['DATABASE_URL'] ??= 'postgres://unused';
  await existingPublishersStay();

  const root = tempDir('cinderella-approval-');
  const pg = new PGlite({ extensions: { vector } });
  const db = wrap(pg);
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await ArchiveService.load(db).then((s) =>
    s.save(
      {
        ...DEFAULT_ARCHIVE,
        publishBotMessages: true,
        categories: Object.fromEntries(REPLY_CATEGORIES.map((c) => [c, true])) as never,
        memberCategories: Object.fromEntries(MEMBER_CATEGORIES.map((c) => [c, true])) as never,
      },
      'v',
    ),
  );
  const interaction = await InteractionService.load(db);

  let nowMs = Date.parse('2026-12-26T10:00:00Z');
  let item = 0;
  const said: string[] = [];
  const direct: { contact: number; text: string }[] = [];
  const groupSent: string[] = [];
  let directWorks = true;

  const transport = {
    sendDirect: (contact: number, text: string) => {
      if (!directWorks) return Promise.reject(new Error('direct messages not allowed'));
      direct.push({ contact, text });
      return Promise.resolve(null);
    },
    openDirect: (_g: number, member: number, text: string) => {
      if (!directWorks) return Promise.reject(new Error('direct messages not allowed'));
      const contact = 1000 + member;
      direct.push({ contact, text });
      return Promise.resolve(contact);
    },
  };

  /** Her last message in the group, which an answer replies to (CCB-S6-050). */
  let hers = { itemId: 0, text: '' };
  const herLine = async (text: string, category: string): Promise<{ itemId: number; sharedId: null }> => {
    item += 1;
    hers = { itemId: item, text };
    const itemId = item;
    await insertBotMessage(db, {
      groupId: GROUP, groupMsgId: item, sharedMsgId: null, senderMemberId: 'bot', senderDisplayName: 'CIND3R3LLA',
      sentAt: new Date(nowMs).toISOString(), text, category: category as never, lang: 'en',
      searchBody: text, mentions: [], rawJson: {},
    });
    return { itemId, sharedId: null };
  };

  const rules = await seededPromptRules();
  const engine = new InteractionEngine({
    capabilities: () => capabilityCatalog([]),
    db,
    botProfileId: 1,
    settings: () => normalizeInteraction(DEFAULT_INTERACTION),
    send: (_msg, text, meta) => {
      said.push(text);
      return herLine(text, meta?.category ?? 'consent');
    },
    now: () => nowMs,
    random: () => 0,
    personalize: () => Promise.resolve(null),
    rules: () => rules,
    runTx: async (fn: (q: Q) => Promise<unknown>) => fn(db),
  } as unknown as InteractionDeps);

  const approval = new ApprovalChat({
    db,
    botProfileId: 1,
    lang: () => 'en',
    legalPages: () => NO_LEGAL_PAGES,
    addressed: (msg) => msg.quotedFromBot || engine.isExplicitAddress(msg),
    afterHerName: (msg) => engine.afterHerName(msg),
    sayInGroup: (_msg, text) => {
      said.push(text);
      return herLine(text, 'consent');
    },
    transport,
  });
  const consentHandler = makeConsentHandler(interaction, () => undefined, {
    db,
    askToPublish: (msg) => engine.askToPublishAfterSlash(msg),
    send: async (_msg, text, meta) => {
      said.push(text);
      await herLine(text, meta?.category ?? 'consent');
    },
  });

  const handled = new Set<number>();
  const hooks: CaptureHooks = {
    onMessage: async (msg) => {
      await upsertMessage(db, {
        groupId: msg.groupId, groupMsgId: msg.itemId, sharedMsgId: `s${String(msg.itemId)}`,
        senderMemberId: msg.senderMemberId, senderDisplayName: msg.senderDisplayName, sentAt: msg.sentAt,
        type: msg.type, textBody: msg.text, linksText: null, rawJson: {}, memberCategory: msg.holdAs ?? null,
      });
    },
    onCommand: consentHandler,
    onInteraction: async (msg) => {
      if (await approval.handleGroup(msg)) {
        handled.add(msg.itemId);
        return true;
      }
      return engine.handle(msg);
    },
    onInstruction: (msg, category) =>
      setMemberCategory(db, msg.groupId, msg.itemId, category ?? (handled.delete(msg.itemId) ? 'consent' : engine.lastHandledCategory())),
    mayBeConsent: (msg) => engine.mayBeConsent(msg) || approval.mayBeConsent(msg),
    onRelease: (msg) => setMemberCategory(db, msg.groupId, msg.itemId, null),
    isAddressed: (msg) => engine.isExplicitAddress(msg),
  };
  const listeners = new Map<string, (ev: unknown) => Promise<void>>();
  const host = { chat: { on: (name: string, fn: (ev: unknown) => Promise<void>) => void listeners.set(name, fn) }, fileReceiver: {} } as unknown as CaptureHost;
  registerCapture(host, { groupName: 'demo' } as never, hooks);

  const members: Record<string, number> = {};
  const gm = (member: string): number => (members[member] ??= Object.keys(members).length + 1);
  /** Says something in the group; returns the item id. `quote` replies to an earlier item. */
  const say = async (text: string, member: string, quote?: { itemId: number; by: string; text?: string }, edited = false): Promise<number> => {
    nowMs += 20_000;
    item += 1;
    const itemId = item;
    await listeners.get(edited ? 'chatItemUpdated' : 'newChatItems')?.(
      edited
        ? { chatItemUpdate: groupItem(text, member, itemId) }
        : { chatItems: [groupItem(text, member, itemId, quote)] },
    );
    return itemId;
  };
  const groupItem = (text: string, member: string, itemId: number, quote?: { itemId: number; by: string; text?: string }): unknown => ({
    chatInfo: { type: 'group', groupInfo: { groupId: GROUP, localDisplayName: 'demo', groupProfile: { displayName: 'demo' } } },
    chatItem: {
      chatDir: { type: 'groupRcv', groupMember: { groupMemberId: gm(member), memberId: member, localDisplayName: member, memberProfile: { displayName: member }, memberRole: 'member' } },
      meta: { itemId, itemTs: new Date(nowMs).toISOString(), itemText: text },
      content: { type: 'rcvMsgContent', msgContent: { type: 'text', text } },
      ...(quote
        ? { quotedItem: { itemId: quote.itemId, chatDir: quote.by === 'bot' ? { type: 'groupSnd' } : { type: 'groupRcv', groupMember: { memberId: quote.by } }, content: { type: 'text', text: quote.text ?? '' }, sentAt: new Date(nowMs).toISOString() } }
        : {}),
    },
  });
  /** Answers her last message by replying to it, which is how an answer is given. */
  const answer = (text: string, member: string): Promise<number> => say(text, member, { ...hers, by: 'bot' });
  /** `/publish` asks, and the yes is a reply to that (CCB-S6-056). */
  const publish = async (member: string): Promise<void> => {
    await say('/publish', member);
    await answer('yes', member);
  };
  const answerDirect = async (member: string, text: string): Promise<void> => {
    nowMs += 20_000;
    await approval.handleDirect({
      contactId: 1000 + gm(member), text, at: new Date(nowMs).toISOString(), quotedFromBot: true, quotedText: direct.at(-1)?.text,
    });
  };

  const publicTexts = async (member?: string): Promise<string[]> =>
    (await db.query<{ t: string }>(
      `SELECT coalesce(text_body,'') AS t FROM published_messages ${member ? 'WHERE sender_member_id = $1' : ''} ORDER BY sent_at, id`,
      member ? [member] : [],
    )).rows.map((r) => r.t);

  /* ── the console ─────────────────────────────────────────────────────────── */
  const adminCfg = {
    adminPort: 0, adminUsername: 'operator', adminPasswordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }),
    sessionSecret: 'approval-secret-0123456789abcdef0123456789ab', publicOrigin: 'https://admin.example.org',
    rpId: 'admin.example.org', webauthnOrigin: 'https://admin.example.org', rpName: 'Cinderella Admin',
  } as never;
  const cfg = { mediaRoot: root, assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error', backupStatusPath: join(root, 's'), backupRequestPath: join(root, 'r'), backupProgressPath: join(root, 'p') } as unknown as Config;
  registerNav();
  const app = buildServer({
    db, adminCfg, cfg, transaction: async (fn: (q: Q) => Promise<unknown>) => fn(db),
    settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), interaction, registerViews: registerAdminViews,
  } as never);
  await app.ready();
  const loginPage = await app.inject({ method: 'GET', url: '/login' });
  const token = /name="_csrf" value="([^"]+)"/.exec(loginPage.body)?.[1] ?? '';
  const login = await app.inject({
    method: 'POST', url: '/login',
    headers: { cookie: String(loginPage.headers['set-cookie'] ?? ''), 'content-type': 'application/x-www-form-urlencoded' },
    payload: `username=operator&password=${PASSWORD}&_csrf=${encodeURIComponent(token)}`,
  });
  const set = login.headers['set-cookie'];
  const cookie = (Array.isArray(set) ? set : [String(set ?? '')]).map((c) => c.split(';')[0]).join('; ');
  const page = async (url = '/publishing/approvals'): Promise<string> =>
    (await app.inject({ method: 'GET', url, headers: { cookie } })).body;
  const press = async (url: string, payload = ''): Promise<string> => {
    const csrf = /name="_csrf" value="([^"]+)"/.exec(await page())?.[1] ?? '';
    const r = await app.inject({
      method: 'POST', url, headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: `${payload}&_csrf=${encodeURIComponent(csrf)}`,
    });
    return String(r.headers['location'] ?? r.statusCode);
  };
  const notices = async (): Promise<void> =>
    runNotices({
      db,
      channel: () => ({ transport, sendGroup: (_g, text) => { groupSent.push(text); return Promise.resolve(); } }),
      saveTarget: (t) => setSetting(db, NOTIFY_SETTING, t),
      legalPages: () => NO_LEGAL_PAGES,
    });
  await setSetting(db, NOTIFY_SETTING, { botProfileId: 1, groupId: GROUP, groupMemberId: 99, name: 'operator' });

  /* ── 2. a standing request ───────────────────────────────────────────────── */
  console.log('\n2. A standing request waits for the operator');
  await say('before asking', 'ann');
  await publish('ann');
  await say('written while waiting', 'ann');
  check('she says the operator looks first', said.some((t) => t.includes('operator')), said.at(-1) ?? '');
  check('nothing of the member is public', (await publicTexts('ann')).length === 0);
  check('one request waits', (await countPendingRequests(db)) === 1);
  await notices();
  check('the operator is written to once', direct.some((d) => d.contact === 1099 && d.text.includes('waiting')));
  const sentBefore = direct.length;
  await notices();
  check('and not again', direct.length === sentBefore);
  const shown = await page();
  check('the page shows who, and the held post', shown.includes('ann') && shown.includes('written while waiting'));
  check('the bar is on other pages too', (await page('/publishing/archive')).includes('publication request'));
  await publish('ann');
  check('asking again while waiting makes no second request', (await countPendingRequests(db)) === 1);

  const req = (await listRequests(db, { state: 'pending' }))[0]!;
  const to = await press(`/approvals/${req.id}/approve`);
  check('approve through the console', to.includes('approved'), to);
  check('posts since the request are public, earlier ones are not',
    JSON.stringify(await publicTexts('ann')) === JSON.stringify(['written while waiting']), JSON.stringify(await publicTexts('ann')));
  await notices();
  check('the member is told', groupSent.some((t) => t.startsWith('ann, ') && t.includes('approved')), groupSent.join(' | '));
  const audit = await db.query<{ actor: string }>("SELECT actor FROM audit_log WHERE action = 'publication.approved'");
  check('the decision is in the audit log with who', audit.rows[0]?.actor === 'operator');
  await say('after approval', 'ann');
  check('later posts appear by themselves', (await publicTexts('ann')).includes('after approval'));

  console.log('\n3. A second /publish changes nothing');
  const startBefore = (await db.query<{ a: string }>("SELECT opted_in_at::text AS a FROM consent WHERE member_id = 'ann'")).rows[0]?.a;
  await say('/publish', 'ann');
  const startAfter = (await db.query<{ a: string }>("SELECT opted_in_at::text AS a FROM consent WHERE member_id = 'ann'")).rows[0]?.a;
  check('the start date stays', startBefore === startAfter, `${startBefore} / ${startAfter}`);
  check('she says already publishing', said.at(-1)?.includes('already publishing') === true, said.at(-1) ?? '');
  await say('cinderella publish me', 'ann');
  await answer('yes', 'ann');
  const startNatural = (await db.query<{ a: string }>("SELECT opted_in_at::text AS a FROM consent WHERE member_id = 'ann'")).rows[0]?.a;
  check('nor does asking in words move it', startNatural === startBefore);
  check('and both posts are still public', (await publicTexts('ann')).includes('written while waiting'));

  console.log('\n4. Refused');
  await say('cinderella publish me', 'bo');
  await answer('yes', 'bo');
  await say('bo keeps writing', 'bo');
  const boReq = (await listRequests(db, { state: 'pending', memberId: 'bo' }))[0];
  check('the natural yes makes a request too', boReq !== undefined && boReq.withReactions);
  await press(`/approvals/${boReq?.id ?? 0}/refuse`, `reason=${encodeURIComponent('Too soon')}`);
  check('nothing is public', (await publicTexts('bo')).length === 0);
  groupSent.length = 0;
  await notices();
  check('the member is told, with the reason', groupSent.some((t) => t.includes('not approved') && t.includes('Too soon')), groupSent.join(' | '));

  console.log('\n5. Withdrawals are immediate');
  await publish('cy');
  await say('cy posts while waiting', 'cy');
  await say('/unpublish', 'cy');
  check('a waiting request is cancelled', (await listRequests(db, { state: 'pending', memberId: 'cy' })).length === 0);
  check('she says nothing was public', said.at(-1)?.includes('Nothing of it was public') === true, said.at(-1) ?? '');
  await say('/unpublish', 'ann');
  check('a publishing member is hidden at once', (await publicTexts('ann')).length === 0);
  check(
    'and the request behind it no longer counts as in force, so it is removed after 30 days',
    (await listRequests(db, { memberId: 'ann', state: 'approved' })).length === 0,
  );

  console.log('\n6. One post, once, in a direct chat');
  const first = await say('dee first post', 'dee');
  await say('dee second post', 'dee');
  direct.length = 0;
  await say('publish this', 'dee', { itemId: first, by: 'dee' });
  check('she continues in a direct chat', direct.some((d) => d.contact === 1000 + gm('dee') && d.text.includes('dee first post')), JSON.stringify(direct));
  check('nothing is waiting before the member says yes', (await countPendingRequests(db)) === 0);
  await answerDirect('dee', 'yes');
  check('she explains the operator and the way back', direct.at(-1)?.text.includes('/unpublish') === true);
  await answerDirect('dee', 'yes');
  check('now it waits', (await countPendingRequests(db)) === 1 && (await publicTexts('dee')).length === 0);
  const single = (await listRequests(db, { state: 'pending', memberId: 'dee' }))[0]!;
  await press(`/approvals/${single.id}/approve`);
  check('exactly that post is public', JSON.stringify(await publicTexts('dee')) === JSON.stringify(['dee first post']), JSON.stringify(await publicTexts('dee')));
  await say('dee third post', 'dee');
  check('later posts stay private', !(await publicTexts('dee')).includes('dee third post'));
  await herLine('a reply of hers to it', 'search');
  await db.query("UPDATE messages SET reply_to_id = (SELECT id FROM messages WHERE group_msg_id = $1), mentions_scanned = TRUE WHERE group_msg_id = $2", [first, item]);
  check('her reply to it does not come along', !(await publicTexts()).includes('a reply of hers to it'));
  groupSent.length = 0;
  direct.length = 0;
  await notices();
  check('the member is told directly', direct.some((d) => d.text.includes('only')) || direct.some((d) => d.text.includes('Only that one')), JSON.stringify(direct));

  await say('dee first post, changed', 'dee', undefined, true);
  await db.query("UPDATE messages SET text_body = 'dee first post, changed' WHERE group_msg_id = $1", [first]);
  check('an edited released post goes back to the operator', (await publicTexts('dee')).length === 0 && (await countPendingRequests(db)) === 1);
  const again = (await listRequests(db, { state: 'pending', memberId: 'dee' }))[0]!;
  await press(`/approvals/${again.id}/approve`);
  await say('publish this', 'dee', { itemId: first, by: 'dee' });
  check('a public post is not asked for twice', said.at(-1)?.includes('already') === true, said.at(-1) ?? '');
  await say('unpublish this', 'dee', { itemId: first, by: 'dee' });
  check('taken back by replying, at once', (await publicTexts('dee')).length === 0);

  console.log('\n7. Without the name, and in the group when there is no direct chat');
  directWorks = false;
  const ev = await say('eve anonymous post', 'eve');
  await say('cinderella publish this', 'eve', { itemId: ev, by: 'eve' });
  check('she asks in the group instead', said.at(-1)?.includes('eve anonymous post') === true, said.at(-1) ?? '');
  await answer('yes', 'eve');
  await answer('without name', 'eve');
  const anon = (await listRequests(db, { state: 'pending', memberId: 'eve' }))[0]!;
  check('the group walk ends in a request', anon !== undefined && anon.withName === false);
  await press(`/approvals/${anon.id}/approve`);
  const eveName = (await db.query<{ n: string }>("SELECT sender_display_name AS n FROM published_messages WHERE sender_member_id = 'eve'")).rows[0]?.n;
  check('it carries no name', eveName === 'A member', String(eveName));
  directWorks = true;

  console.log('\n8. Only your own, and only what is still held');
  const other = await say('fay wrote this', 'fay');
  await say('cinderella publish this', 'gus', { itemId: other, by: 'fay' });
  check('somebody else’s post is refused', said.at(-1)?.includes('only publish your own') === true, said.at(-1) ?? '');
  check('and nothing was opened', (await listRequests(db, { memberId: 'gus' })).length === 0);
  const old = await say('gus old post', 'gus');
  await db.query(`UPDATE messages SET content_swept_at = now(), text_body = NULL, raw_json = '{}'::jsonb WHERE group_msg_id = $1`, [old]);
  await say('publish this', 'gus', { itemId: old, by: 'gus' });
  check('a post retention removed is reported gone', said.at(-1)?.includes('no longer hold') === true, said.at(-1) ?? '');

  console.log('\n9. The console cannot create a request');
  const count = (await listRequests(db)).length;
  for (const url of ['/approvals', '/publishing/approvals', '/approvals/999/approve', '/approvals/members/nobody/withdraw', '/approvals/releases/999/withdraw']) {
    await press(url, 'memberId=nobody&kind=standing');
  }
  check('nothing was created by any of its routes', (await listRequests(db)).length === count);
  check('an unknown request cannot be approved', (await decide(async (fn) => fn(db), 999, true, 'operator', null)) === 'not-waiting');
  check('the page offers no way to add one', !/action="\/approvals\/(new|add|create)/.test(await page()));

  console.log('\n10. None of the exchange is public');
  const telling = /publish this|publish me|\/publish|\/unpublish|Is it this one|operator|without name|^yes$/i;
  const leaked = (await publicTexts()).filter((t) => telling.test(t));
  check('no command, question or answer is in the publication view', leaked.length === 0, leaked.join(' | '));

  console.log('\n11. With the group switch off it works as before');
  await press(`/approvals/groups/${GROUP}`, 'needsApproval=off');
  await publish('hal');
  await say('hal speaks', 'hal');
  check('published at once', (await publicTexts('hal')).includes('hal speaks'));
  await press(`/approvals/groups/${GROUP}`, 'needsApproval=on');
  check('switching it on again takes nothing down', (await publicTexts('hal')).includes('hal speaks'));
  // The page's switch is a checkbox behind a hidden "off", so a browser sends the field
  // twice when it is on and once when it is off. Both bodies, exactly as the form sends them.
  const needs = async (): Promise<boolean | undefined> =>
    (await db.query<{ needs_approval: boolean }>('SELECT needs_approval FROM group_publication_settings WHERE group_id = $1', [GROUP])).rows[0]?.needs_approval;
  await press(`/approvals/groups/${GROUP}`, 'needsApproval=off');
  check('the switch as the page sends it, off: approval is not needed', (await needs()) === false);
  await press(`/approvals/groups/${GROUP}`, 'needsApproval=off&needsApproval=on');
  check('the switch as the page sends it, on: approval is needed again', (await needs()) === true);
  check('the page carries that switch for the group', new RegExp(`action="/approvals/groups/${String(GROUP)}"[^>]*data-save`).test(await page()));
  await press(`/approvals/members/hal/withdraw`);
  check('an approval taken back hides the posts', (await publicTexts('hal')).length === 0);
  check('and destroys nothing', (await db.query("SELECT 1 FROM messages WHERE sender_member_id = 'hal' AND text_body = 'hal speaks'")).rows.length === 1);

  console.log('\n11b. Retention leaves what is waiting or released');
  await setNeedsApproval(db, GROUP, true);
  await publish('jo');
  await say('jo waits for an answer', 'jo');
  const keptSingle = await say('kim released post', 'kim');
  const unasked = await say('kim never asked for this', 'kim');
  await say('publish this', 'kim', { itemId: keptSingle, by: 'kim' });
  await answerDirect('kim', 'yes');
  await answerDirect('kim', 'yes');
  const due = async (): Promise<string[]> =>
    (await db.query<{ t: string }>(
      `SELECT coalesce(m.text_body,'') AS t FROM messages m WHERE ${SWEEPABLE}`,
      ['2027-01-01T00:00:00Z'],
    )).rows.map((r) => r.t);
  const sweepable = await due();
  check('a post held for a decision is not swept', !sweepable.includes('jo waits for an answer'));
  check('nor is a post waiting or released', !sweepable.includes('kim released post'));
  check('a post nobody asked about still is', sweepable.includes('kim never asked for this'), String(unasked));

  console.log('\n12. The gate removed, the cases go red');
  await setNeedsApproval(db, GROUP, true);
  await publish('ivy');
  await say('ivy while waiting', 'ivy');
  await recordOptIn(db, 'ivy', '2026-12-26T00:00:00Z');
  check('a consent written without approval publishes nothing', (await publicTexts('ivy')).length === 0);
  const view = (await db.query<{ d: string }>("SELECT pg_get_viewdef('message_publish_state', true) AS d")).rows[0]!.d;
  const mutated = view.replace(/c\.approved_at IS NOT NULL/g, 'TRUE');
  check('the mutation changes the view', mutated !== view);
  await pg.exec(`CREATE OR REPLACE VIEW message_publish_state AS ${mutated}`);
  check('MUTATION: without the gate the unapproved post is public', (await publicTexts('ivy')).includes('ivy while waiting'));
  await pg.exec(`CREATE OR REPLACE VIEW message_publish_state AS ${view}`);
  const noRelease = view.replace("q.state = 'approved'", "q.state <> 'approved'");
  await pg.exec(`CREATE OR REPLACE VIEW message_publish_state AS ${noRelease}`);
  check('MUTATION: a release read the wrong way publishes a post that was taken back', (await publicTexts('dee')).includes('dee first post, changed'));
  await pg.exec(`CREATE OR REPLACE VIEW message_publish_state AS ${view}`);
  check('restored', (await publicTexts('ivy')).length === 0);

  console.log('\n13. The page names what it shows');
  // Nothing has read a room in this run and no join was recorded, so the group has no name
  // anywhere. That is said in words; a bare "group 1" names nothing.
  const unnamed = await page();
  check(
    'a group with no name on record is described, not numbered',
    unnamed.includes(`a group whose name is not known while she is not running (group ${String(GROUP)})`) &&
      !new RegExp(`[> ]group ${String(GROUP)}[<,. ]`).test(unnamed),
  );
  const { rows: someBot } = await db.query<{ id: string | number }>(
    `INSERT INTO cinderella_bot_profiles (slug, display_name, enabled)
     VALUES ('approval-check', 'Approval Check', TRUE) RETURNING id`,
  );
  await db.query(
    `INSERT INTO cinderella_bot_group_memberships (bot_profile_id, simplex_user_id, group_id, group_name, change, how)
     VALUES ($1, 1, $2, 'Harbour Square', 'joined', 'link')`,
    [Number(someBot[0]?.id), GROUP],
  );
  const named = await page();
  check('once a join is on record the group carries that name, the number behind it', named.includes(`Harbour Square (group ${String(GROUP)})`));
  check('  and the switch is labelled with it', named.includes(`Approval in Harbour Square (group ${String(GROUP)})`));

  // Somebody approved who asks again: the request says why, from the records.
  const leeOld = await say('lee wrote this before asking', 'lee');
  await publish('lee');
  const leeStanding = (await listRequests(db, { state: 'pending', memberId: 'lee' }))[0]!;
  const blockOf = (body: string, id: number): string =>
    new RegExp(`data-request="${String(id)}"[\\s\\S]*?(?=data-request="|id="approved")`).exec(body)?.[0] ?? '';
  const firstAsk = blockOf(await page(), leeStanding.id);
  check('POSITIVE CONTROL: the block of a first request is found', firstAsk.includes('lee'));
  check('a first request carries no "why again"', !firstAsk.includes('data-already') && firstAsk.includes('Public if you approve'));
  await press(`/approvals/${leeStanding.id}/approve`);
  await say('publish this', 'lee', { itemId: leeOld, by: 'lee' });
  await answerDirect('lee', 'yes');
  await answerDirect('lee', 'yes');
  const leeSingle = (await listRequests(db, { state: 'pending', memberId: 'lee' }))[0];
  check('an approved member can have one post waiting', leeSingle !== undefined && leeSingle.kind === 'single');
  const askedAgain = blockOf(await page(), leeSingle?.id ?? 0);
  check(
    'and its request says why: approved already, and this post is older than that',
    askedAgain.includes('data-already') && askedAgain.includes('Already approved, publishing since') && askedAgain.includes('This post is older'),
    askedAgain.replace(/\s+/g, ' ').slice(0, 400),
  );
  // A standing request that outlived the approval: asked while approval was needed, then
  // agreed again while it was switched off, which takes effect without the operator.
  await publish('max');
  const maxAsk = (await listRequests(db, { state: 'pending', memberId: 'max' }))[0];
  await setNeedsApproval(db, GROUP, false);
  await publish('max');
  await setNeedsApproval(db, GROUP, true);
  const leftOpen = blockOf(await page(), maxAsk?.id ?? 0);
  check(
    'a request left open by an approval that came without the operator says so',
    maxAsk !== undefined && leftOpen.includes('data-already') && leftOpen.includes('through a group where approval is switched off'),
    leftOpen.replace(/\s+/g, ' ').slice(0, 400),
  );
  check('  and does not promise that approving makes its posts public', !leftOpen.includes('Public if you approve'));
  await db.query("UPDATE consent SET picture_consented_at = NULL, reactions_consented_at = NULL WHERE member_id = 'max'");
  const adds = blockOf(await page(), maxAsk?.id ?? 0);
  check(
    'a request that asks for more than the member has agreed to names what is new',
    adds.includes('New in this request: their profile picture and their reactions.'),
    adds.replace(/\s+/g, ' ').slice(0, 400),
  );
  check(
    'approved without the operator reads as that, not as a name',
    (await page()).includes('Nobody. Approval was switched off for their group when they agreed.'),
  );
  check(
    'the approved member is listed with who approved, in words',
    (await page()).includes('lee') && !(await page()).includes('before approval existed'),
  );

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
