/**
 * New terms, and one word to stay published (CCB-S6-071, D-347).
 *
 * The real capture handler, command handler, engine and approval conversation over PGlite with every
 * migration, the real announcer over a chat made up here, and the operator's page of the real server.
 * No model anywhere: everything here is fixed rules.
 *
 *   npx tsx scripts/verify-new-terms.ts        about half a minute
 *
 * The clock is the real one, because the database stamps the moment new terms come into force.
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import * as argon2 from 'argon2';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type { AdminConfig, Config } from '../src/config.js';
import { findOwnText } from '../src/bot/terms-port.js';
import { registerCapture, type CaptureHost, type CaptureHooks } from '../src/capture/handler.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { refreshCaptureRooms } from '../src/capture/room-service.js';
import { ApprovalChat } from '../src/consent/approval-chat.js';
import { decide } from '../src/consent/approval.js';
import { consentCommandsFor } from '../src/consent/commands.js';
import { setTermsAnnouncer, TermsAnnouncer, type TermsPort } from '../src/consent/terms-announce.js';
import { announcementFault, announcementText, newTermsText, saysAboutTerms, tellsOfClaude, termsLine } from '../src/consent/terms.js';
import { ArchiveService, DEFAULT_ARCHIVE } from '../src/archive/settings.js';
import { insertBotMessage } from '../src/db/bot-messages.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';
import { noteMemberPicture } from '../src/db/member-pictures.js';
import { setMemberCategory, upsertMessage } from '../src/db/messages.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import type { Queryable } from '../src/db/pool.js';
import { countPublishedMatching } from '../src/db/public-archive.js';
import { listRequests, setNeedsApproval } from '../src/db/publication.js';
import { applyReaction } from '../src/db/reactions.js';
import { listAnnouncements, publishTerms, termsCounts } from '../src/db/terms.js';
import { outsideModelFor } from '../src/interaction/claude/groups.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog } from '../src/interaction/intent.js';
import { NO_LEGAL_PAGES, type LegalPages } from '../src/interaction/legal-pages.js';
import { DEFAULT_INTERACTION, InteractionService, normalizeInteraction } from '../src/interaction/settings.js';
import { setLogLevel } from '../src/log.js';
import { SecurityService } from '../src/security/settings.js';
import { SettingsService } from '../src/settings/service.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { fieldsOf, signIn } from './lib/admin-form.js';
import { tempDir } from './lib/temp.js';
import { seededPromptRules } from './seeded-rules.js';

let failures = 0;
function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++;
  const said = typeof detail === 'string' ? detail : JSON.stringify(detail);
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && said ? `: ${said.slice(0, 700)}` : ''}`);
}
const pause = (ms = 4): Promise<void> => new Promise((r) => setTimeout(r, ms));

const GROUP = 7;
const OTHER = 8;
const EN = 'https://website.example/en/privacy';
const DE = 'https://website.example/de/datenschutz';
const PAGES: LegalPages = { ...NO_LEGAL_PAGES, privacy: EN, privacyDe: DE };

const face = async (color: string): Promise<string> =>
  `data:image/jpg;base64,${(await sharp({ create: { width: 48, height: 48, channels: 3, background: color } }).jpeg().toBuffer()).toString('base64')}`;

async function main(): Promise<void> {
  setLogLevel('error');
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const res = await pg.query(text, values ? [...values] : undefined);
      return { rows: res.rows as never[], rowCount: res.affectedRows || res.rows.length };
    },
  };
  const files = await loadMigrationFiles();
  for (const m of files.filter((f) => f.name < '117')) await pg.exec(m.sql);
  // Somebody who agreed before there were versions.
  await pg.exec(`INSERT INTO consent (member_id, opted_in_at, approved_at, approved_by) VALUES ('before', now() - interval '3 days', now(), 'operator')`);
  const before = (await db.query<{ o: string }>(`SELECT opted_in_at::text || approved_at::text AS o FROM consent`)).rows[0]?.o;
  for (const m of files.filter((f) => f.name >= '117')) await pg.exec(m.sql);
  const transaction = async <T>(fn: (tx: Queryable) => Promise<T>): Promise<T> => {
    await pg.exec('BEGIN');
    try {
      const r = await fn(db);
      await pg.exec('COMMIT');
      return r;
    } catch (err) {
      await pg.exec('ROLLBACK');
      throw err;
    }
  };

  console.log('\n1. Everybody who agreed so far is on version 1');
  const old = (await db.query<{ v: number; o: string }>(`SELECT terms_version AS v, opted_in_at::text || approved_at::text AS o FROM consent`)).rows[0];
  check('the consent of before has the 1 and is otherwise untouched', old?.v === 1 && old.o === before, old);

  /* ── the stage ─────────────────────────────────────────────────────────── */

  const RED = await face('#c02020');
  const BLUE = await face('#2020c0');
  let item = 0;
  let lang: 'en' | 'de' = 'en';
  let natural = true;
  let said: string[] = [];
  let hers = { itemId: 0, text: '' };
  let archiveHers = false;
  const settings = () => normalizeInteraction({ ...DEFAULT_INTERACTION, defaultLanguage: lang, legalPages: PAGES, naturalAddressing: natural, timeZone: 'Europe/Berlin', replyLimitPerMember: 500, replyLimitPerChat: 500 });
  const out = async (text: string, to?: CapturedMessage, category: string | null = 'conversation', mentions: { memberId: string; displayName: string }[] = []): Promise<{ itemId: number; sharedId: null }> => {
    said.push(text);
    hers = { itemId: ++item, text };
    if (archiveHers) {
      const replyToId = to ? Number((await db.query<{ id: string }>('SELECT id FROM messages WHERE group_id = $1 AND group_msg_id = $2', [to.groupId, to.itemId])).rows[0]?.id) : null;
      await insertBotMessage(db, {
        replyToId, groupId: to?.groupId ?? GROUP, groupMsgId: item, sharedMsgId: null, senderMemberId: 'herself', senderDisplayName: 'CIND3R3LLA', sentAt: new Date().toISOString(),
        text, category: category as never, lang, searchBody: text, mentions, footLines: [], rawJson: {},
      });
    }
    return { itemId: item, sharedId: null };
  };
  const rules = await seededPromptRules();
  const engine = new InteractionEngine({
    capabilities: () => capabilityCatalog([]), db, botProfileId: 1, settings, timeZone: 'Europe/Berlin',
    send: (m: CapturedMessage, text: string, o: { category: string | null }) => out(text, m, o.category),
    random: () => 0, personalize: () => Promise.resolve(null), rules: () => rules, runTx: transaction,
  } as unknown as InteractionDeps);
  const direct: { contact: number; text: string }[] = [];
  const approval = new ApprovalChat({
    db, botProfileId: 1, lang: () => lang, legalPages: () => PAGES, timeZone: () => 'Europe/Berlin',
    addressed: (m) => m.quotedFromBot || engine.isExplicitAddress(m),
    afterHerName: (m) => engine.afterHerName(m),
    hint: (m) => engine.hintToReply(m),
    sayInGroup: async (m, text, asks) => {
      const ref = await out(text, m, 'consent');
      engine.noteSent(m, ref, text, lang, asks === true ? { kind: 'approval' } : null);
      return ref;
    },
    transport: {
      sendDirect: (contact, text) => (direct.push({ contact, text }), Promise.resolve(null)),
      openDirect: (_g, member, text) => (direct.push({ contact: 1000 + member, text }), Promise.resolve(1000 + member)),
    },
  });
  const hooks: CaptureHooks = {
    onMessage: async (m) => {
      await upsertMessage(db, {
        groupId: m.groupId, groupMsgId: m.itemId, sharedMsgId: null, senderMemberId: m.senderMemberId, senderDisplayName: m.senderDisplayName,
        sentAt: m.sentAt, type: m.type, textBody: m.text, linksText: null, rawJson: {}, memberCategory: m.holdAs ?? null,
      });
      await noteMemberPicture(db, m.senderMemberId, m.senderPicture);
    },
    onCommand: consentCommandsFor(engine, { get: settings } as unknown as InteractionService, { db, send: (m, text, o) => out(text, m, o.category) }),
    onInteraction: async (m) => (await approval.handleGroup(m)) || engine.handle(m),
    onInstruction: (m, category) => setMemberCategory(db, m.groupId, m.itemId, category ?? engine.lastHandledCategory()),
    mayBeConsent: (m) => engine.mayBeConsent(m) || approval.mayBeConsent(m),
    onRelease: (m) => setMemberCategory(db, m.groupId, m.itemId, null),
    isAddressed: (m) => engine.isExplicitAddress(m),
  };
  const listeners = new Map<string, (ev: unknown) => Promise<void>>();
  registerCapture({ chat: { on: (n: string, fn: (ev: unknown) => Promise<void>) => void listeners.set(n, fn) }, fileReceiver: {} } as unknown as CaptureHost, { groupName: '' } as never, hooks);

  const members = new Map<string, number>();
  const pictures = new Map<string, string>();
  const gm = (m: string): number => members.get(m) ?? (members.set(m, members.size + 1), members.size);
  interface How { quote?: { itemId: number; text: string; own?: boolean }; forwarded?: boolean; edited?: boolean; itemId?: number; sentAt?: string; group?: number }
  const itemOf = (member: string, text: string, itemId: number, o: How): unknown => ({
    chatInfo: { type: 'group', groupInfo: { groupId: o.group ?? GROUP, localDisplayName: 'demo', groupProfile: { displayName: 'demo' } } },
    chatItem: {
      chatDir: { type: 'groupRcv', groupMember: { groupMemberId: gm(member), memberId: member, localDisplayName: member, memberRole: 'member', memberProfile: { displayName: member, image: pictures.get(member) ?? RED } } },
      meta: {
        itemId, itemTs: o.sentAt ?? new Date().toISOString(), itemText: text,
        ...(o.forwarded ? { itemForwarded: { type: 'unknown' } } : {}), ...(o.edited ? { itemEdited: true } : {}),
      },
      content: { type: 'rcvMsgContent', msgContent: { type: 'text', text } },
      ...(o.quote ? { quotedItem: { itemId: o.quote.itemId, chatDir: o.quote.own ? { type: 'groupRcv', groupMember: { memberId: member } } : { type: 'groupSnd' }, content: { type: 'text', text: o.quote.text }, sentAt: new Date().toISOString() } } : {}),
    },
  });
  const say = async (member: string, text: string, o: How = {}): Promise<number> => {
    await pause();
    const itemId = o.itemId ?? ++item;
    said = [];
    await listeners.get('newChatItems')?.({ chatItems: [itemOf(member, text, itemId, o)] });
    await pause();
    return itemId;
  };
  const edit = async (member: string, itemId: number, text: string): Promise<void> => {
    await pause();
    said = [];
    await listeners.get('chatItemUpdated')?.({ chatItemUpdate: itemOf(member, text, itemId, {}) });
    await pause();
  };
  const answer = (member: string, text: string): Promise<number> => say(member, text, { quote: { ...hers } });
  const approve = async (member: string): Promise<string[]> => {
    const did: string[] = [];
    for (const r of await listRequests(db, { memberId: member, state: 'pending' })) did.push(await decide(transaction, r.id, true, 'operator', null));
    return did;
  };
  const isPublic = async (msg: number): Promise<boolean> => {
    const everywhere = await Promise.all(
      ['published_messages', 'published_message_index'].map(async (v) => (await db.query(`SELECT 1 FROM ${v} WHERE group_msg_id = $1`, [msg])).rows.length > 0),
    );
    if (everywhere[0] !== everywhere[1]) throw new Error('the two public views disagree');
    return everywhere[0] === true;
  };
  const row = async (member: string): Promise<{ v: number; paused: boolean; start: string; at: string | null; picture: boolean; reactions: boolean; by: string | null } | undefined> =>
    (await db.query<{ v: number; paused: boolean; start: string; at: string | null; picture: boolean; reactions: boolean; by: string | null }>(
      `SELECT n.terms_version AS v, n.paused_from IS NOT NULL AS paused, n.opted_in_at::text AS start, n.terms_agreed_at::text AS at,
              n.picture_consented_at IS NOT NULL AS picture, n.reactions_consented_at IS NOT NULL AS reactions, c.approved_by AS by
         FROM consent_now n JOIN consent c USING (member_id) WHERE member_id = $1 AND n.revoked_at IS NULL`, [member])).rows[0];
  const publish = async (member: string): Promise<void> => {
    await say(member, '/publish');
    await answer(member, lang === 'de' ? 'ja' : 'yes');
    await approve(member);
  };
  const newVersion = (after: number, announcements: Parameters<typeof publishTerms>[1]['announcements'] = [], namesClaude = false): Promise<number | null> =>
    transaction((tx) => publishTerms(tx, {
      after, by: 'operator', textEn: newTermsText('en', namesClaude), textDe: newTermsText('de', namesClaude), namesClaude, privacyPage: EN, privacyPageDe: DE, announcements,
    }));
  await setNeedsApproval(db, GROUP, true);
  const archive = await ArchiveService.load(db);
  await archive.save({ ...DEFAULT_ARCHIVE, publishBotMessages: true, categories: { ...DEFAULT_ARCHIVE.categories, conversation: true } }, 'operator');
  await createEmbedInstance(db, { title: 'stream', settings: DEFAULT_EMBED_SETTINGS } as never).catch(() => undefined);

  console.log('\n2. Before the change');
  for (const m of ['anna', 'ben', 'cleo', 'dora', 'emil', 'finn', 'gina', 'hugo', 'ivan']) await publish(m);
  check('the question names no version while there is one', !/version 1/i.test(hers.text));
  const annaOld = await say('anna', 'anna before the change, heliotrope');
  const annaSpare = await say('anna', 'anna will turn this into the word');
  const annaFixed = await say('anna', 'anna will correct this one');
  await say('gina', 'gina before');
  check('CONTROL: what anna writes is public', (await isPublic(annaOld)) && (await countPublishedMatching(db, 'heliotrope', { groupId: GROUP, excludeGroupMsgId: 0 })) === 1);
  await say('anna', 'cinderella am i published?');
  check('"am I published?" says which version', said.length === 1 && said[0]?.includes(termsLine('statusCurrent', 'en', { mine: '1' })) === true, said);
  await say('anna', '/republish');
  check('/republish on the current terms: one line, nothing changes', said.length === 1 && said[0]?.startsWith(termsLine('current', 'en')) === true && (await row('anna'))?.v === 1, said);
  const nameAnna = async (): Promise<number> => {
    archiveHers = true;
    await out('I think anna said it', undefined, 'conversation', [{ memberId: 'anna', displayName: 'anna' }]);
    archiveHers = false;
    return item;
  };
  const publicText = async (msg: number): Promise<string> => (await db.query<{ t: string }>('SELECT text_body AS t FROM published_messages WHERE group_msg_id = $1', [msg])).rows[0]?.t ?? '(not public)';
  const namedBefore = await nameAnna();
  check('CONTROL: a reply of hers names anna', (await publicText(namedBefore)) === 'I think anna said it', await publicText(namedBefore));
  // One who asked and waits, one with a question open, one who hid everything.
  await say('kurt', '/publish');
  await answer('kurt', 'yes');
  await say('lena', '/publish');
  const lenaAsked = { ...hers };
  await say('hugo', 'hugo was public');
  const hugoOld = item;
  await say('hugo', '/unpublish');
  await say('hugo', '/hide');
  await say('ivan', 'ivan before');
  const ivanOld = item;
  const benRow = await row('ben');

  console.log('\n3. The change pauses, and nothing of it is public');
  check('version 2 is in force', (await newVersion(1)) === 2);
  check('a second press does nothing', (await newVersion(1)) === null && (await db.query('SELECT 1 FROM consent_terms')).rows.length === 2);
  await pause();
  const annaBetween = await say('anna', 'anna in between, periwinkle');
  check('a new post is in no public view and no search', !(await isPublic(annaBetween)) && (await countPublishedMatching(db, 'periwinkle', { groupId: GROUP, excludeGroupMsgId: 0 })) === 0);
  check('what was public stays', (await isPublic(annaOld)) && (await isPublic(annaFixed)));
  await edit('anna', annaFixed, 'anna corrected it to something new');
  check('an old post changed now is something new', !(await isPublic(annaFixed)));
  const lateOne = await say('anna', 'sent before, arrived after', { sentAt: new Date(Date.now() - 60_000).toISOString() });
  check('one sent before that reaches her afterwards is not published', !(await isPublic(lateOne)));
  const named = await nameAnna();
  const unnamed = async (): Promise<boolean> => /^I think .+ said it$/.test(await publicText(named)) && !(await publicText(named)).includes('anna');
  check('a reply of hers does not newly name her, and what named her before stays', (await unnamed()) && (await publicText(namedBefore)).includes('anna'), await publicText(named));
  pictures.set('ben', BLUE);
  const shaOf = async (m: string): Promise<string | undefined> => (await db.query<{ s: string }>('SELECT source_sha AS s FROM member_pictures WHERE member_id = $1', [m])).rows[0]?.s;
  const benFace = await shaOf('ben');
  await say('ben', 'ben with a new picture');
  check('a new profile picture is not shown', benFace !== undefined && (await shaOf('ben')) === benFace);
  await applyReaction(db, { groupId: GROUP, groupMsgId: annaOld, memberId: 'ben', reaction: '❤', at: new Date().toISOString(), added: true });
  check('a reaction of a paused member is not counted', (await db.query('SELECT 1 FROM message_reactions WHERE member_id = $1', ['ben'])).rows.length === 0);
  const counts = await termsCounts(db);
  check('the numbers say so', counts.current === 0 && counts.paused === 9, counts);

  console.log('\n4. Nothing but the member\'s own word moves anybody');
  const still = async (m: string): Promise<boolean> => (await row(m))?.v === 1 && (await row(m))?.paused === true;
  await say('zoe', '/republish');
  check('the word of somebody else', (await still('anna')) && (await still('ben')));
  await say('zoe', 'cinderella anna agrees to the new terms');
  check('somebody else saying it about them', await still('anna'));
  await edit('anna', annaSpare, '/republish');
  check('an old message changed into the word', (await still('anna')) && said.length === 0, said);
  await say('anna', '/republish', { edited: true });
  check('one that arrives as an edit', (await still('anna')) && said.length === 0, said);
  await say('anna', '/republish', { forwarded: true });
  check('one that is forwarded', (await still('anna')) && said.join().startsWith(termsLine('word', 'en')), said);
  await say('anna', 'look what it says: "/republish" brings you back');
  check('the word inside a sentence', await still('anna'));
  await say('anna', '/republish', { sentAt: new Date(Date.now() - 3_600_000).toISOString() });
  check('one sent before there were new terms', (await still('anna')) && said.join().startsWith(termsLine('word', 'en')), said);
  await say('anna', '/publish');
  check('/publish: she names the word and asks nothing', (await still('anna')) && said.length === 1 && said[0]?.startsWith(termsLine('word', 'en')) === true && said[0]?.endsWith(EN) === true, said);
  await say('anna', 'cinderella publish me');
  check('"publish me": the same', (await still('anna')) && said.join().startsWith(termsLine('word', 'en')), said);
  const callers: string[] = [];
  const walk = (dir: string): void => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\bagreeToTerms\b/.test(readFileSync(p, 'utf8'))) callers.push(p.replaceAll('\\', '/'));
    }
  };
  walk('src');
  check('one place in the program records it, and it is no page', callers.sort().join() === 'src/db/terms.ts,src/interaction/engine.ts', callers);

  console.log('\n5. The word');
  await say('ben', 'cinderella what is the capital of France?');
  check('the first answer ends with the word, once', said.length === 1 && said[0]?.split('\n').at(-1) === termsLine('hint', 'en'), said);
  await say('ben', 'cinderella and of Spain?');
  check('  and the next one does not', !said.join().includes('/republish'), said);
  await say('cleo', 'cinderella am i published?');
  check('"am I published?" says both versions and the word, and that was the one time',
    said.length === 1 && said[0]?.includes('You agreed to version 1 of the terms. Version 2 holds since') === true && said[0].split('/republish').length === 2, said);
  await say('cleo', 'cinderella what is the capital of Italy?');
  check('  so the next answer carries nothing', !said.join().includes('/republish'), said);

  const annaBefore = await row('anna');
  const second = new Date(Math.floor(Date.now() / 1000) * 1000 + 1000);
  await pause(second.getTime() - Date.now() + 5);
  const sameSecond = { sentAt: second.toISOString() };
  const justBefore = await say('anna', 'in the same second, before it', sameSecond);
  const wordAt = await say('anna', '/republish', sameSecond);
  const annaNow = await row('anna');
  check('one short line with the address, no question', said.length === 1 && said[0]?.startsWith(termsLine('back', 'en')) === true && said[0].endsWith(EN) && !/\?/.test(said[0].split('\n')[0] ?? ''), said);
  check('recorded with version and time', annaNow?.v === 2 && !annaNow.paused && annaNow.at !== null, annaNow);
  const journal = (await db.query<{ action: string; source: string; v: number; p: number }>(`SELECT action, source, terms_version AS v, prev_terms_version AS p FROM consent_actions WHERE member_id = 'anna' ORDER BY id DESC LIMIT 1`)).rows[0];
  check('  and in the journal', journal?.action === 'republish' && journal.source === 'slash' && journal.v === 2 && journal.p === 1, journal);
  check('start, approval, picture and reactions are what they were',
    annaNow?.start === annaBefore?.start && annaNow?.by === annaBefore?.by && annaNow?.picture === true && annaNow.reactions, annaNow);
  const annaAfter = await say('anna', 'anna is back, vermilion', sameSecond);
  check('one in the second of the word, before it, is not public', !(await isPublic(justBefore)));
  check('the next message is public, in that same second too', (await isPublic(annaAfter)) && (await countPublishedMatching(db, 'vermilion', { groupId: GROUP, excludeGroupMsgId: 0 })) === 1);
  check('the ones in between are not, and neither is the word', !(await isPublic(annaBetween)) && !(await isPublic(lateOne)) && !(await isPublic(annaFixed)) && !(await isPublic(wordAt)));
  check('  what was public before still is; one changed into the word is still what it was', (await isPublic(annaOld)) && (await isPublic(annaSpare)));
  check('she is still not named in what was said in between', await unnamed(), await publicText(named));
  await edit('anna', annaFixed, 'anna corrects it once more');
  check('a post changed again after the word is public', await isPublic(annaFixed));

  console.log('\n6. In words');
  const announced = announcementText(PAGES, 'en', false);
  const announcedDe = announcementText(PAGES, 'de', false);
  await say('ben', 'cinderella I agree to the new terms');
  check('"I agree to the new terms", out of the blue: her question, with the link and the shortcut', (await still('ben')) && said.length === 1 && said[0]?.startsWith(termsLine('word', 'en')) === true && said[0].includes('/republish)') && said[0].endsWith(EN), said);
  await say('ben', 'cinderella yes');
  check('  a yes that is no reply counts for nothing, and she asks again', (await still('ben')) && said.join().startsWith(termsLine('word', 'en')), said);
  await answer('ben', 'yes');
  check('  and the yes to it counts', (await row('ben'))?.v === 2 && said.length === 1 && said[0]?.startsWith(termsLine('back', 'en')) === true, said);
  check('  the picture and everything else went over', benRow?.start === (await row('ben'))?.start && (await row('ben'))?.picture === true);
  await say('ben', 'ben again');
  check('  and his new picture is shown from the next message on', (await shaOf('ben')) !== benFace);
  await applyReaction(db, { groupId: GROUP, groupMsgId: annaAfter, memberId: 'ben', reaction: '❤', at: new Date().toISOString(), added: true });
  check('  and his reactions count again', (await db.query('SELECT 1 FROM message_reactions WHERE member_id = $1', ['ben'])).rows.length === 1);
  const cleoSaid = await say('cleo', 'cinderella publish me again');
  check('"publish me again": the same question', (await still('cleo')) && said.join().startsWith(termsLine('word', 'en')), said);
  await answer('cleo', 'yes');
  check('  and the yes', (await row('cleo'))?.v === 2 && !(await isPublic(cleoSaid)), said);
  lang = 'de';
  await say('dora', 'ich stimme zu', { quote: { itemId: 1, text: announcedDe } });
  check('"ich stimme zu" in reply to the announcement', (await row('dora'))?.v === 2 && said[0]?.startsWith(termsLine('back', 'de')) === true && said[0].endsWith(DE), said);
  await say('emil', 'ich stimme zu', { quote: { itemId: 2, text: 'Tor ist langsamer, aber sicherer.' } });
  check('"ich stimme zu" to something else she said is no word', await still('emil'), said);
  await say('emil', 'cinderella ich stimme zu');
  check('with her name alone it is not certain: she names the word', (await still('emil')) && said.join().startsWith(termsLine('word', 'de')), said);
  await say('emil', 'cinderella muss ich den neuen Bedingungen zustimmen?');
  check('a question about it is no word either', (await still('emil')) && said.join().startsWith(termsLine('word', 'de')), said);
  natural = false;
  await say('emil', 'Ich stimme den neuen Bedingungen zu.', { quote: { itemId: 1, text: announcedDe } });
  check('where plain words are switched off, a reply to the announcement still counts', (await row('emil'))?.v === 2, said);
  natural = true;
  lang = 'en';
  for (const [text, is] of [
    ['I agree to the new terms', 'clear'], ['Yes, I agree to the terms please', 'clear'], ['ok i accept your new terms and conditions', 'clear'], ['republish', 'clear'], ['Publish me again!', 'clear'],
    ['Ich stimme den neuen Bedingungen zu', 'clear'], ['ja, ich akzeptiere die neuen Bedingungen', 'clear'], ['ich bin mit den neuen Bedingungen einverstanden', 'clear'], ['veröffentliche mich wieder', 'clear'],
    ['I agree', 'bare'], ['einverstanden', 'bare'], ['ich stimme zu', 'bare'],
    ['I do not agree to the new terms', 'unclear'], ["I don't accept the terms", 'unclear'], ['Bob agrees to the new terms', 'unclear'], ['do I have to accept the terms?', 'unclear'], ['I agree to the new terms?', 'unclear'],
    ['ich stimme den neuen Bedingungen nicht zu', 'unclear'], ['accept the new terms', 'unclear'], ['I agree to the new terms if my picture goes', 'unclear'], ['publish me again but without my name', 'unclear'],
    ['what are the new terms?', null], ['yes', null], ['I agree with Bob', null], ['publish me', null], ['in terms of speed I like it', null], ['the conditions on the road are bad', null],
  ] as const) check(`"${text}" is ${is ?? 'nothing of the kind'}`, saysAboutTerms(text) === is, saysAboutTerms(text));

  console.log('\n7. Those who are not published');
  await say('nora', '/republish');
  check('never published: the ordinary question, with the version', said.length === 1 && /yes\* or \*no/.test(said[0] ?? '') && /These are the terms in version 2, of /.test(said[0] ?? '') && said[0]?.endsWith(EN) === true && (await row('nora')) === undefined, said);
  await answer('nora', 'yes');
  check('  with its yes and its approval', (await approve('nora')).join() === 'approved' && (await row('nora'))?.v === 2);
  const noraPost = await say('nora', 'nora is here');
  check('  and then published', await isPublic(noraPost));
  await say('hugo', '/republish');
  check('withdrawn: the ordinary question', /yes\* or \*no/.test(said[0] ?? '') && (await row('hugo')) === undefined, said);
  await answer('hugo', 'no');
  check('one who waits since before: he cannot be approved', (await approve('kurt')).join() === 'old-terms' && (await row('kurt')) === undefined);
  await say('kurt', '/republish');
  await answer('kurt', 'yes');
  const kurt = await listRequests(db, { memberId: 'kurt', state: 'pending' });
  check('  his yes to the question of today can', kurt.length === 1 && kurt[0]?.termsVersion === 2 && (await approve('kurt')).join() === 'approved' && (await row('kurt'))?.v === 2, kurt);
  await say('lena', 'yes', { quote: lenaAsked });
  check('a yes to a question from before the change: asked again, and nothing recorded', said.length === 1 && said[0]?.includes(termsLine('askedAgain', 'en')) === true && (await listRequests(db, { memberId: 'lena' })).length === 0, said);
  await answer('lena', 'yes');
  check('  and the yes to that counts', (await listRequests(db, { memberId: 'lena', state: 'pending' }))[0]?.termsVersion === 2);

  console.log('\n8. One post, and taking back');
  const one = await say('otto', 'just this one');
  await say('otto', 'publish this', { quote: { itemId: one, text: 'just this one', own: true } });
  await approval.handleDirect({ contactId: 1000 + gm('otto'), text: 'yes', at: new Date().toISOString(), quotedFromBot: true, quotedText: direct.at(-1)?.text });
  check('the question about one post names the version', /These are the terms in version 2, of [^\n]+\.\nHow this works in detail: /.test(direct.at(-1)?.text ?? ''), direct.at(-1)?.text);
  await approval.handleDirect({ contactId: 1000 + gm('otto'), text: 'yes', at: new Date().toISOString(), quotedFromBot: true, quotedText: direct.at(-1)?.text });
  check('  and it is released', (await approve('otto')).join() === 'approved' && (await isPublic(one)));
  await say('ivan', '/unpublish');
  check('/unpublish works while paused, at once', !(await isPublic(ivanOld)) && (await row('ivan')) === undefined);
  await say('hugo', 'cinderella restore my posts');
  await answer('hugo', 'yes');
  check('hidden before the change and brought back: the old ones are there, with the word under it', (await isPublic(hugoOld)) && said.join().includes(termsLine('hint', 'en')), said);
  const hugoNew = await say('hugo', 'hugo writes on');
  check('  and new ones wait for it', !(await isPublic(hugoNew)));
  await say('finn', 'finn in the pause');
  const finnBetween = item;
  await say('finn', '/republish');
  await say('finn', 'finn is back');
  const finnBack = item;
  await say('finn', 'cinderella undo that');
  check('"undo" after the word pauses again and takes nothing else', (await row('finn'))?.v === 1 && (await row('finn'))?.picture === true && !(await isPublic(finnBack)), said);

  console.log('\n9. A second change');
  await pause();
  check('version 3', (await newVersion(2, [], true)) === 3);
  const ginaBetween = await say('gina', 'gina in the second pause');
  const benBetween = await say('ben', 'ben in the second pause');
  check('paused: one from version 1 and one from version 2', !(await isPublic(ginaBetween)) && !(await isPublic(benBetween)));
  await say('gina', '/republish');
  await say('ben', '/republish');
  check('both are on 3', (await row('gina'))?.v === 3 && (await row('ben'))?.v === 3);
  await say('finn', '/republish');
  const ginaBack = await say('gina', 'gina back');
  check('both go on, and nothing of either pause is published', (await isPublic(ginaBack)) && !(await isPublic(ginaBetween)) && !(await isPublic(benBetween)) && !(await isPublic(annaBetween)) && !(await isPublic(finnBetween)));
  const pauses = (await db.query<{ f: number; t: number }>(`SELECT from_version AS f, to_version AS t FROM consent_pauses WHERE member_id IN ('gina','ben') ORDER BY id`)).rows.map((p) => `${String(p.f)}-${String(p.t)}`);
  check('one pause from 1 to 3, and two for the other', pauses.join() === '1-2,1-3,2-3', pauses);
  await say('pia', '/publish');
  check('new terms that speak of Claude do so in the question', /made by Anthropic/.test(said[0] ?? '') && /version 3/.test(said[0] ?? ''), said);

  console.log('\n10. The announcement');
  await db.query(`INSERT INTO cinderella_bot_profiles (id, slug, display_name) OVERRIDING SYSTEM VALUE VALUES (1, 'cinderella', 'CIND3R3LLA') ON CONFLICT DO NOTHING`).catch(() => undefined);
  const botId = Number((await db.query<{ id: string }>('SELECT id FROM cinderella_bot_profiles ORDER BY id LIMIT 1')).rows[0]?.id);
  const chat: { group: number; text: string; at: string }[] = [];
  let how: 'works' | 'fails' | 'dies' = 'works';
  let ready = true;
  let lookup: 'chat' | 'unknown' = 'chat';
  const port: TermsPort = {
    ready: () => ready,
    send: (_b, group, text) => {
      if (how === 'fails') return Promise.reject(new Error('made up: not sent'));
      chat.push({ group, text, at: new Date().toISOString() });
      if (how === 'dies') return Promise.reject(new Error('made up: the process ended here'));
      return Promise.resolve([]);
    },
    find: (_b, group, text, since) => {
      const f = chat.find((c) => c.group === group && c.text === text && c.at >= since);
      return Promise.resolve(lookup === 'unknown' ? 'unknown' : f ? { item: {} } : 'no');
    },
  };
  let claudeAnswers = true;
  const announcer = (): TermsAnnouncer => new TermsAnnouncer({ db, transaction, port, legalPages: () => PAGES, claudeAnswers: () => claudeAnswers });
  const withClaude = announcementText(PAGES, 'en', true);
  const to = (groupId: number, text = withClaude) => ({ botProfileId: botId, groupId, groupName: `group ${String(groupId)}`, lang: 'en', text });
  const states = async (): Promise<string> => (await listAnnouncements(db)).filter((a) => a.state !== 'dropped').map((a) => `${String(a.groupId)}:${a.state}`).join();
  const times = (group: number, text = withClaude): number => chat.filter((c) => c.group === group && c.text === text).length;

  await newVersion(3, [to(GROUP), to(OTHER)], true);
  ready = false;
  await announcer().run();
  check('while she is not running nothing is said and nothing is lost', chat.length === 0 && (await states()) === '7:waiting,8:waiting', await states());
  ready = true;
  const a = announcer();
  await Promise.all([a.run(), a.run(), a.run()]);
  await a.run();
  await announcer().run();
  check('once in each group, however often it is asked for', times(GROUP) === 1 && times(OTHER) === 1 && (await states()) === '7:sent,8:sent', chat.map((c) => c.group));

  await newVersion(4, [to(GROUP), to(OTHER)], true);
  chat.length = 0;
  how = 'dies';
  await announcer().run();
  how = 'works';
  check('stopped after it went out: it is not marked as said', (await states()).includes('7:sending'), await states());
  await announcer().run();
  check('  after the restart she finds it in the chat and does not say it again', times(GROUP) === 1 && times(OTHER) === 1 && !(await states()).includes('sending'), [await states(), chat.length]);

  await newVersion(5, [to(GROUP)], true);
  chat.length = 0;
  how = 'fails';
  await announcer().run();
  how = 'works';
  const again = announcer();
  await Promise.all([again.run(), again.before(botId, GROUP), again.run()]);
  check('stopped before it went out: it is said after the restart, once', times(GROUP) === 1, chat.length);

  await newVersion(6, [to(GROUP)], true);
  chat.length = 0;
  how = 'dies';
  await announcer().run();
  how = 'works';
  lookup = 'unknown';
  await announcer().run();
  await announcer().run();
  lookup = 'chat';
  check('where the chat cannot tell, she does not say it twice and it is reported', times(GROUP) === 1 && (await states()).includes('7:unclear'), await states());

  await db.query('DELETE FROM cinderella_outside_notices');
  await newVersion(7, [to(GROUP), to(OTHER, announcementText(PAGES, 'en', false))], true);
  chat.length = 0;
  const own: number[] = [];
  const both = announcer();
  const outside = outsideModelFor(db, botId, { announce: (g) => both.before(botId, g) });
  const [t1, t2] = await Promise.all([outside.told(GROUP, () => (own.push(GROUP), Promise.resolve(true))), outside.told(GROUP, () => (own.push(GROUP), Promise.resolve(true)))]);
  await both.run();
  check('somebody speaks to her before it was said: one message, which is the notice about Claude too', t1 !== null && t1 === t2 && own.length === 0 && times(GROUP) === 1, [t1, t2, own, chat.length]);
  const t3 = await outside.told(OTHER, () => (own.push(OTHER), Promise.resolve(true)));
  check('one that does not speak of Claude is not that notice', t3 !== null && own.join() === String(OTHER), own);
  await db.query('DELETE FROM cinderella_outside_notices');
  await newVersion(8, [to(GROUP)], true);
  how = 'fails';
  const t4 = await outside.told(GROUP, () => (own.push(GROUP), Promise.resolve(true)));
  how = 'works';
  check('while it cannot be said, nothing goes to Claude and no other notice goes out', t4 === null && own.length === 1, [t4, own]);
  await both.run();
  check('  and once it is said, that counts', (await outside.told(GROUP, () => Promise.resolve(false))) !== null);
  claudeAnswers = false;
  check('with Claude switched off it is no notice about him', (await both.before(botId, GROUP)) === 'nothing');

  const read = (items: { mine: boolean; text: string; at: number }[]): unknown => ({ chatInfo: {}, chatItems: items.map((i) => ({ chatDir: { type: i.mine ? 'groupSnd' : 'groupRcv' }, meta: { itemTs: new Date(i.at).toISOString() }, content: { msgContent: { text: i.text } } })) });
  const t0 = Date.now();
  const since = new Date(t0).toISOString();
  check('found in what the core answers', findOwnText(read([{ mine: true, text: 'x', at: t0 + 10 }]), 'x', since) !== 'no');
  check('  not when a member wrote it, and not when it is older', findOwnText(read([{ mine: false, text: 'x', at: t0 + 10 }, { mine: true, text: 'x', at: t0 - 60_000 }]), 'x', since) === 'no');
  check('  and "unknown" when what was read does not reach back', findOwnText(read(Array.from({ length: 100 }, (_, i) => ({ mine: false, text: 'y', at: t0 + 60_000 + i }))), 'x', since) === 'unknown' && findOwnText({}, 'x', since) === 'unknown');

  check('the shipped texts hold what they have to', (['en', 'de'] as const).every((l) => [true, false].every((c) => announcementFault(announcementText(PAGES, l, c), PAGES, l, c) === null)));
  check('  and with Claude they are the notice about him', (['en', 'de'] as const).every((l) => tellsOfClaude(announcementText(PAGES, l, true), PAGES, l) && !tellsOfClaude(announcementText(PAGES, l, false), PAGES, l)));
  check('one that speaks of Claude while he is off is refused', announcementFault(withClaude, PAGES, 'en', false) !== null);
  check('one without the address or without the word is refused', announcementFault(announced.replace(EN, ''), PAGES, 'en', false) !== null && announcementFault(announced.replaceAll('/republish', 'the word'), PAGES, 'en', false) !== null);

  console.log('\n11. The page');
  await refreshCaptureRooms(
    {
      bots: [{ botProfileId: botId, simplexUserId: 1, displayName: 'CIND3R3LLA' }],
      listGroups: () => Promise.resolve([{ groupId: GROUP, localDisplayName: 'demo', groupProfile: { displayName: 'Harbour' }, membership: { memberStatus: 'connected' } }]),
      listMembers: () => Promise.resolve([...members.keys()].map((memberId) => ({ memberId }))),
    },
    () => true,
    [],
  );
  const interaction = await InteractionService.load(db);
  await interaction.save({ ...DEFAULT_INTERACTION, legalPages: PAGES }, 'operator').catch(async () => {
    await db.query(`INSERT INTO settings (key, value) VALUES ('interaction', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify({ ...DEFAULT_INTERACTION, legalPages: PAGES })]);
  });
  const adminCfg = {
    adminPort: 0, adminUsername: 'operator', adminPasswordHash: await argon2.hash('made-up-password', { type: argon2.argon2id, memoryCost: 8192, timeCost: 2 }),
    sessionSecret: 'new-terms-secret-0123456789abcdef0123456789', publicOrigin: 'https://admin.example.org', rpId: 'admin.example.org', webauthnOrigin: 'https://admin.example.org', rpName: 'Check',
  } as unknown as AdminConfig;
  registerNav();
  const root = tempDir('terms');
  const app = buildServer({
    db, transaction, adminCfg, cfg: { mediaRoot: root, assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error', backupStatusPath: `${root}/s`, backupRequestPath: `${root}/r`, backupProgressPath: `${root}/p` } as unknown as Config,
    settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), interaction: await InteractionService.load(db), mediaRoot: root, registerViews: registerAdminViews,
  } as never);
  await app.ready();
  const web = await signIn(app, 'operator', 'made-up-password');
  await publish('quinn');
  const n = await termsCounts(db);
  const html = await web.get('/publishing/terms');
  if (process.env['TERMS_HTML']) (await import('node:fs')).writeFileSync(process.env['TERMS_HTML'], html);
  check('it shows the version, how many are on it and how many are paused', html.includes('>9<') && n.current > 0 && n.paused > 0 && html.includes(`>${String(n.paused)}<`), n);
  check('the group and the announcement as it will be posted', html.includes('Harbour: ') && fieldsOf(html, '/terms/publish').some(([k, v]) => k === 'announcementEn' && v === announced), fieldsOf(html, '/terms/publish'));
  check('without Claude neither text speaks of him', !/Anthropic/.test(fieldsOf(html, '/terms/publish').map(([, v]) => v).join()));
  const forms = [...html.matchAll(/<form\b[^>]*action="([^"]+)"/g)].map((m) => m[1]).filter((x) => x?.startsWith('/terms'));
  check('its only step is to publish new terms', forms.join() === '/terms/publish', forms);
  let announcedNow = 0;
  setTermsAnnouncer({ run: () => (announcedNow++, Promise.resolve()) } as unknown as TermsAnnouncer);
  const fields = Object.fromEntries(fieldsOf(html, '/terms/publish'));
  const versionNow = async (): Promise<number> => Number((await db.query<{ v: number }>('SELECT max(version) AS v FROM consent_terms')).rows[0]?.v);
  delete fields['_ask'];
  await web.send('/terms/publish', fields);
  check('not answered: nothing happens', (await versionNow()) === 9);
  await web.send('/terms/publish', { ...fields, confirmed: 'yes', announcementEn: `${announced}\n\nClaude does it.` });
  check('a text that speaks of Claude while he is off: nothing happens', (await versionNow()) === 9);
  const changed = `Dear all.\n\n${announced}`;
  await web.send('/terms/publish', { ...fields, confirmed: 'yes', announcementEn: changed });
  const row9 = (await listAnnouncements(db, { version: 10 }))[0];
  check('answered: version 10, the text he changed, one row for the group, and she is asked to say it', (await versionNow()) === 10 && row9?.text === changed && row9.groupId === GROUP && announcedNow === 1, row9);
  await web.send('/terms/publish', { ...fields, confirmed: 'yes' });
  check('the same page sent again: nothing happens', (await versionNow()) === 10);
  check('publishing moved nobody', (await termsCounts(db)).current === 0);
  const audit = (await db.query('SELECT 1 FROM audit_log WHERE action = $1', ['terms.published'])).rows.length;
  check('it is in the log once', audit === 1, audit);
  for (const [url, words] of [
    ['/publishing', 'paused'], ['/publishing/consent', 'Paused'], ['/publishing/approvals', 'version'],
  ] as const) check(`${url} says it too`, (await web.get(url)).includes(words));
  await app.close();

  await pg.close();
  console.log(`\n${failures === 0 ? 'All good.' : `${String(failures)} failed.`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
