/**
 * Whoever agrees is asked the whole question, and can read the rules first (CCB-S6-056, D-320).
 *
 * The real capture handler, the real command handler, the real engine, the conversation about one
 * post, the operator's decision and the notices over PGlite, with an invented group. Then the
 * public pages and the Consent page of the real server.
 *
 *   npx tsx scripts/verify-whole-question.ts          about a minute
 *
 * What a member's app shows of a private message only a running app can say, and where the links
 * stand on a page is `verify:legal-browser`.
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import * as argon2 from 'argon2';
import sharp from 'sharp';
import type { Queryable } from '../src/db/pool.js';
import type { AdminConfig, Config } from '../src/config.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { setMemberCategory, upsertMessage } from '../src/db/messages.js';
import { recordOptIn } from '../src/db/consent.js';
import { memberPictureIds, noteMemberPicture } from '../src/db/member-pictures.js';
import { listRequests, setNeedsApproval } from '../src/db/publication.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';
import { registerCapture, type CaptureHost, type CaptureHooks } from '../src/capture/handler.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { arrivalNotice, consentCommandsFor } from '../src/consent/commands.js';
import { ApprovalChat } from '../src/consent/approval-chat.js';
import { approvalLine } from '../src/consent/approval-copy.js';
import { runNotices } from '../src/consent/approval-notices.js';
import { decide } from '../src/consent/approval.js';
import { hintAboutPicture, pictureHintText } from '../src/consent/picture-hint.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog } from '../src/interaction/intent.js';
import { asksAboutPrivacy, NO_LEGAL_PAGES, type LegalPages } from '../src/interaction/legal-pages.js';
import { DEFAULT_INTERACTION, InteractionService, normalizeInteraction } from '../src/interaction/settings.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { setLogLevel } from '../src/log.js';
import { seededPromptRules } from './seeded-rules.js';
import { tempDir } from './lib/temp.js';
import { readFileSync } from 'node:fs';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const GROUP = 7;
const EN = 'https://website.example/en/privacy?a=1&b=2';
const DE = 'https://website.example/de/datenschutz';
const PAGES: LegalPages = { ...NO_LEGAL_PAGES, privacy: EN, privacyDe: DE };
const LINE = { en: `How this works in detail: ${EN}`, de: `Wie das genau geregelt ist: ${DE}` };

const face = async (color: string): Promise<string> =>
  `data:image/jpg;base64,${(await sharp({ create: { width: 64, height: 64, channels: 3, background: color } }).jpeg().toBuffer()).toString('base64')}`;

async function main(): Promise<void> {
  setLogLevel('error');
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const res = await pg.query(text, values ? [...values] : undefined);
      return { rows: res.rows as never[], rowCount: res.affectedRows || res.rows.length };
    },
  };
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  const RED = await face('#c02020');
  const BLUE = await face('#2020c0');

  let now = Date.parse('2026-12-29T09:00:00Z');
  let item = 0;
  let lang: 'en' | 'de' = 'en';
  let pages = PAGES;
  let natural = true;
  let answersHere = true;
  let policyAllows = true;
  let said: string[] = [];
  let direct: { contact: number; text: string }[] = [];
  let groupSent: string[] = [];
  let hers = { itemId: 0, text: '' };
  const settings = () =>
    normalizeInteraction({ ...DEFAULT_INTERACTION, defaultLanguage: lang, legalPages: pages, naturalAddressing: natural });
  const out = (text: string): { itemId: number; sharedId: null } => {
    said.push(text);
    hers = { itemId: ++item, text };
    return { itemId: item, sharedId: null };
  };

  const rules = await seededPromptRules();
  const engine = new InteractionEngine({
    capabilities: () => capabilityCatalog([]),
    db,
    botProfileId: 1,
    settings,
    send: (_m: CapturedMessage, text: string) => Promise.resolve(out(text)),
    now: () => now,
    random: () => 0,
    personalize: () => Promise.resolve(null),
    rules: () => rules,
    runTx: async (fn: (q: Queryable) => Promise<unknown>) => fn(db),
  } as unknown as InteractionDeps);
  const transport = {
    sendDirect: (contact: number, text: string) => (direct.push({ contact, text }), Promise.resolve(null)),
    openDirect: (_g: number, member: number, text: string) => (direct.push({ contact: 1000 + member, text }), Promise.resolve(1000 + member)),
  };
  const approval = new ApprovalChat({
    db,
    botProfileId: 1,
    lang: () => lang,
    legalPages: () => pages,
    addressed: (m) => m.quotedFromBot || engine.isExplicitAddress(m),
    afterHerName: (m) => engine.afterHerName(m),
    hint: (m) => engine.hintToReply(m),
    sayInGroup: (m, text, asks) => {
      const ref = out(text);
      engine.noteSent(m, ref, text, lang, asks === true ? { kind: 'approval' } : null);
      return Promise.resolve(ref);
    },
    transport,
  });
  const onCommand = consentCommandsFor(engine, { get: settings } as unknown as InteractionService, {
    db,
    answersCommands: () => answersHere,
    send: (_m, text) => Promise.resolve(out(text)),
  });
  const hooks: CaptureHooks = {
    onMessage: async (m) => {
      await upsertMessage(db, {
        groupId: m.groupId, groupMsgId: m.itemId, sharedMsgId: null, senderMemberId: m.senderMemberId, senderDisplayName: m.senderDisplayName,
        sentAt: m.sentAt, type: m.type, textBody: m.text, linksText: null, rawJson: {}, memberCategory: m.holdAs ?? null,
      });
      await noteMemberPicture(db, m.senderMemberId, m.senderPicture);
    },
    onCommand,
    // As src/index.ts wires it: a group where she answers nobody still hears an answer to her question.
    onInteraction: async (m) => {
      if (!policyAllows) return engine.answerToHerQuestion(m);
      return (await approval.handleGroup(m)) || engine.handle(m);
    },
    onInstruction: (m, category) => setMemberCategory(db, m.groupId, m.itemId, category ?? engine.lastHandledCategory() ?? 'consent'),
    mayBeConsent: (m) => engine.mayBeConsent(m) || approval.mayBeConsent(m),
    onRelease: (m) => setMemberCategory(db, m.groupId, m.itemId, null),
    isAddressed: (m) => engine.isExplicitAddress(m),
  };
  const listeners = new Map<string, (ev: unknown) => Promise<void>>();
  registerCapture({ chat: { on: (n: string, fn: (ev: unknown) => Promise<void>) => void listeners.set(n, fn) }, fileReceiver: {} } as unknown as CaptureHost, { groupName: 'demo' } as never, hooks);

  const members = new Map<string, number>();
  const pictures = new Map<string, string | undefined>();
  const gm = (m: string): number => members.get(m) ?? (members.set(m, members.size + 1), members.size);
  const say = async (member: string, text: string, quote?: { itemId: number; text: string; own?: boolean }): Promise<number> => {
    now += 20_000;
    const itemId = ++item;
    said = [];
    await listeners.get('newChatItems')?.({
      chatItems: [{
        chatInfo: { type: 'group', groupInfo: { groupId: GROUP, localDisplayName: 'demo', groupProfile: { displayName: 'demo' } } },
        chatItem: {
          chatDir: {
            type: 'groupRcv',
            groupMember: { groupMemberId: gm(member), memberId: member, localDisplayName: member, memberRole: 'member', memberProfile: { displayName: member, image: pictures.has(member) ? pictures.get(member) : RED } },
          },
          meta: { itemId, itemTs: new Date(now).toISOString(), itemText: text },
          content: { type: 'rcvMsgContent', msgContent: { type: 'text', text } },
          ...(quote ? { quotedItem: { itemId: quote.itemId, chatDir: quote.own ? { type: 'groupRcv', groupMember: { memberId: member } } : { type: 'groupSnd' }, content: { type: 'text', text: quote.text }, sentAt: new Date(now).toISOString() } } : {}),
        },
      }],
    });
    return itemId;
  };
  const answer = (member: string, text: string): Promise<number> => say(member, text, { ...hers });
  const answerDirect = async (member: string, text: string): Promise<void> => {
    now += 20_000;
    await approval.handleDirect({ contactId: 1000 + gm(member), text, at: new Date(now).toISOString(), quotedFromBot: true, quotedText: direct.at(-1)?.text });
  };
  const approve = async (member: string): Promise<void> => {
    for (const r of await listRequests(db, { memberId: member, state: 'pending' })) await decide(async (fn) => fn(db), r.id, true, 'operator', null);
  };
  const consent = async (member: string): Promise<{ words: boolean; picture: boolean; reactions: boolean; asked: boolean; source: string | null }> => {
    const { rows } = await db.query<{ w: boolean; p: boolean; r: boolean; a: boolean }>(
      `SELECT revoked_at IS NULL AND approved_at IS NOT NULL AS w, picture_consented_at IS NOT NULL AS p, reactions_consented_at IS NOT NULL AS r,
              picture_asked_at IS NOT NULL AS a FROM consent WHERE member_id = $1`, [member]);
    const by = await db.query<{ source: string }>(`SELECT source::text FROM consent_actions WHERE member_id = $1 ORDER BY id DESC LIMIT 1`, [member]);
    const c = rows[0];
    return { words: c?.w ?? false, picture: c?.p ?? false, reactions: c?.r ?? false, asked: c?.a ?? false, source: by.rows[0]?.source ?? null };
  };
  const stored = async (member: string): Promise<boolean> => (await db.query('SELECT 1 FROM member_pictures WHERE member_id = $1', [member])).rows.length > 0;
  /** Is the picture beside this post, asked the way every page asks? */
  const beside = async (groupMsgId: number): Promise<string | null> => {
    const id = Number((await db.query<{ id: string }>('SELECT id FROM messages WHERE group_msg_id = $1', [groupMsgId])).rows[0]?.id);
    return (await memberPictureIds(db, [id])).get(id) ?? null;
  };
  const isPublic = async (groupMsgId: number): Promise<boolean> =>
    (await db.query('SELECT 1 FROM published_messages WHERE group_msg_id = $1', [groupMsgId])).rows.length > 0;
  /** Words alone, as `/publish` recorded them until now. */
  const oldYes = (member: string): Promise<void> => recordOptIn(db, member, new Date(now - 60_000).toISOString(), 'operator');

  const NAMES = {
    en: [/your name/i, /profile picture/i, /reactions/i, /Reply to this message with \*yes\* or \*no\*/],
    de: [/Dein Name/i, /Profilbild/i, /Reaktionen/i, /Antworte auf diese Nachricht mit \*ja\* oder \*nein\*/],
  };
  const whole = (text: string, l: 'en' | 'de'): boolean => NAMES[l].every((r) => r.test(text)) && text.endsWith(LINE[l]);
  const WAYS = [
    ['words', 'en', 'cinderella publish me', 'yes'],
    ['words', 'de', 'cinderella veröffentliche mich', 'ja'],
    ['/publish', 'en', '/publish', 'yes'],
    ['/publish', 'de', '/publish', 'ja'],
  ] as const;

  let n = 0;
  for (const needs of [true, false]) {
    await setNeedsApproval(db, GROUP, needs);
    console.log(`\n${needs ? '1. Where the operator approves' : '2. Where no approval is needed'}`);
    for (const [way, l, ask, yes] of WAYS) {
      lang = l;
      const name = `${way} (${l})`;
      const who = (state: string): string => `m${String(++n)}-${state}`;

      const fresh = who('new');
      await say(fresh, ask);
      const question = said[0] ?? '';
      check(`${name}, new: one question, naming name, picture and reactions, with the address last`, said.length === 1 && whole(question, l), said.join(' || '));
      check(`${name}, new: nothing is recorded by asking`, !(await consent(fresh)).words && (await listRequests(db, { memberId: fresh })).length === 0);
      await answer(fresh, yes);
      check(`${name}, new: one yes ends it`, said.length === 1 && !/\*yes\*|\*ja\*/.test(said[0] ?? ''), said.join(' || '));
      if (needs) {
        check(`${name}, new: it waits, and no picture is stored before the approval`, !(await stored(fresh)) && (await listRequests(db, { memberId: fresh, state: 'pending' })).length === 1);
        await approve(fresh);
        groupSent = [];
        await runNotices({ db, channel: () => ({ transport, sendGroup: (_g, text) => (groupSent.push(text), Promise.resolve()) }), saveTarget: () => Promise.resolve(), legalPages: () => pages });
        check(`${name}, new: the message after the approval carries the address`, groupSent.length === 1 && groupSent[0]?.endsWith(LINE[l]) === true, groupSent.join(' || '));
      } else check(`${name}, new: the answer carries the address`, said[0]?.endsWith(LINE[l]) === true, said[0]);
      const post = await say(fresh, 'a post after that');
      const c = await consent(fresh);
      check(`${name}, new: the post is public with the picture beside it`, (await isPublic(post)) && (await beside(post)) !== null && c.picture && c.reactions, JSON.stringify(c));
      check(`${name}, new: the record says how it was asked`, c.source === (way === '/publish' ? 'slash' : 'natural'), String(c.source));

      if (needs) {
        const waiting = who('waiting');
        await say(waiting, ask);
        await answer(waiting, yes);
        await say(waiting, ask);
        check(`${name}, waiting: asked the same whole question`, whole(said[0] ?? '', l), said[0]);
        await answer(waiting, yes);
        check(`${name}, waiting: still one request, with everything`, (await listRequests(db, { memberId: waiting, state: 'pending' })).filter((r) => r.withPicture && r.withReactions).length === 1);
      }

      const words = who('words-only');
      await oldYes(words);
      const early = await say(words, 'an earlier post');
      check(`${name}, active without picture: the letter stands there`, (await isPublic(early)) && (await beside(early)) === null);
      await say(words, ask);
      check(`${name}, active without picture: asked for exactly what is missing, with the address`,
        said.length === 1 && NAMES[l].slice(1).every((r) => r.test(said[0] ?? '')) && said[0]?.endsWith(LINE[l]) === true, said.join(' || '));
      const start = (await db.query<{ a: string }>('SELECT opted_in_at::text a FROM consent WHERE member_id = $1', [words])).rows[0]?.a;
      await answer(words, yes);
      check(`${name}, active without picture: after yes it is beside the earlier post too, and the start stays`,
        (await beside(early)) !== null && start === (await db.query<{ a: string }>('SELECT opted_in_at::text a FROM consent WHERE member_id = $1', [words])).rows[0]?.a);
      await say(words, ask);
      check(`${name}, active with everything: told so, asked nothing`, said.length === 1 && /already publishing|veröffentlichst bereits/.test(said[0] ?? ''), said.join(' || '));

      await say(words, '/unpublish');
      check(`${name}, /unpublish: at once, its answer carries the address, the picture is gone`,
        !(await consent(words)).words && said[0]?.endsWith(LINE[l]) === true && !(await stored(words)) && !(await isPublic(early)), said.join(' || '));
      await say(words, ask);
      check(`${name}, taken back: the whole question again`, whole(said[0] ?? '', l), said[0]);
      await answer(words, l === 'de' ? 'nein' : 'no');
      check(`${name}, after no: nothing recorded, no picture`, !(await consent(words)).words && !(await stored(words)));

      const silent = who('silent');
      await say(silent, ask);
      const quiet = await say(silent, 'something else entirely');
      now += 2 * 3_600_000;
      await answer(silent, yes);
      check(`${name}, no answer in time: the late yes does nothing`, !(await consent(silent)).words && !(await stored(silent)) && !(await isPublic(quiet)) && (await listRequests(db, { memberId: silent })).length === 0, said.join(' || '));
    }

    for (const l of ['en', 'de'] as const) {
      lang = l;
      const one = `s${String(++n)}-${l}`;
      const post = await say(one, 'just this one');
      const other = await say(one, 'not this one');
      direct = [];
      await say(one, l === 'de' ? 'veröffentliche das' : 'publish this', { itemId: post, text: 'just this one', own: true });
      await answerDirect(one, l === 'de' ? 'ja' : 'yes');
      const agree = direct.at(-1)?.text ?? '';
      check(`one post (${l}): the question names name and picture and ends with the address`, (l === 'de' ? /dein Name und dein Profilbild/ : /your name and profile picture/).test(agree) && agree.endsWith(LINE[l]), agree);
      await answerDirect(one, l === 'de' ? 'ja' : 'yes');
      await approve(one);
      check(`one post (${l}): public with the picture, and only that one`, (await isPublic(post)) && (await beside(post)) !== null && !(await isPublic(other)));
    }
  }

  console.log('\n3. The picture follows SimpleX');
  lang = 'en';
  const changing = `m${String(++n)}-changing`;
  await say(changing, '/publish');
  await answer(changing, 'yes');
  const shown = async (): Promise<string | undefined> => (await db.query<{ s: string }>('SELECT source_sha s FROM member_pictures WHERE member_id = $1', [changing])).rows[0]?.s;
  await say(changing, 'with the first');
  const first = await shown();
  pictures.set(changing, BLUE);
  await say(changing, 'with the second');
  check('a changed picture changes with the next message', first !== undefined && (await shown()) !== undefined && (await shown()) !== first);
  pictures.set(changing, undefined);
  await say(changing, 'without');
  check('a removed one goes with the next message', (await shown()) === undefined);

  console.log('\n4. Without an address, and where she answers little');
  pages = NO_LEGAL_PAGES;
  await say(`m${String(++n)}`, '/publish');
  check('no address, no line', said.length === 1 && !/in detail|https?:/.test(said[0] ?? '') && /or \*no\*\.$/.test(said[0] ?? ''), said[0]);
  await say('asker', 'cinderella what happens to my data?');
  check('asked about data without a page, she says the operator named none', said.length === 1 && /has not named a page/.test(said[0] ?? '') && !/https?:/.test(said[0] ?? ''), said.join(' || '));
  pages = { ...NO_LEGAL_PAGES, privacy: EN };
  lang = 'de';
  await say(`m${String(++n)}`, '/publish');
  check('the German line falls back to the first address', said[0]?.endsWith(`Wie das genau geregelt ist: ${EN}`) === true, said[0]);
  pages = PAGES;
  await say('asker', 'cinderella wo steht der Datenschutz?');
  check('in German, with the German address', said.length === 1 && said[0]?.endsWith(LINE.de) === true, said.join(' || '));
  lang = 'en';
  await say('asker', 'cinderella what happens to my data?');
  check('in English, with the address', said.length === 1 && said[0]?.endsWith(LINE.en) === true, said.join(' || '));
  await say('asker', '/help');
  check('/help carries it once', (said[0] ?? '').split(LINE.en).length === 2, said[0]);
  await say('asker', 'cinderella help consent');
  check('and so does "help consent"', said[0]?.endsWith(LINE.en) === true, said[0]);
  for (const t of ['Where is the privacy policy?', 'what do you do with my messages', 'do you have a privacy page?', 'privacy?', 'how do you handle my personal data', 'is my data safe?', 'was passiert mit meinen Daten?', 'Datenschutz?', 'gibt es eine Datenschutzerklärung?', 'wie gehst du mit meinen Daten um?']) check(`"${t}" is that question`, asksAboutPrivacy(t) === (/meine|Daten|dir/i.test(t) && !/data/i.test(t) ? 'de' : 'en'));
  for (const t of ["what is Google's privacy policy?", 'where is the privacy policy of WhatsApp?', 'wie ist der Datenschutz bei Telegram?', 'what do you think about privacy?', 'publish this', 'what is data?', 'what do you keep of mine?', 'my data plan is empty']) check(`"${t}" is not`, asksAboutPrivacy(t) === null);

  answersHere = false;
  const twice = `m${String(++n)}`;
  await say(twice, '/publish');
  check('with two bots the other one says nothing', said.length === 0 && !(await consent(twice)).words);
  answersHere = true;
  for (const [what, off, on] of [
    ['plain language switched off', () => (natural = false), () => (natural = true)],
    ['a group where she answers nobody', () => (policyAllows = false), () => (policyAllows = true)],
  ] as const) {
    off();
    const m = `m${String(++n)}`;
    await say(m, '/publish');
    const asked = said.length;
    await answer(m, 'yes');
    const post = await say(m, 'published there too');
    check(`${what}: /publish asks and the reply counts`, asked === 1 && (await isPublic(post)) && (await beside(post)) !== null);
    await say(m, 'cinderella what time is it?');
    check('  and nothing else is answered', said.length === 0, said.join(' || '));
    on();
  }

  console.log('\n5. Approved between the question and the yes');
  await setNeedsApproval(db, GROUP, true);
  const between = `m${String(++n)}`;
  await say(between, '/publish');
  await oldYes(between);
  await answer(between, 'yes');
  check('the yes still counts for what it named', (await consent(between)).picture && (await stored(between)));

  console.log('\n5b. The yes after /publish, the whole way (CCB-S6-060)');
  check('production joins the commands to the engine with the function this check uses',
    /hooks\.onCommand = consentCommandsFor\(engine, interaction,/.test(readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')));
  const requests = async (m: string): Promise<string> =>
    (await listRequests(db, { memberId: m, state: 'pending' })).map((r) => `${String(r.withName)} ${String(r.withPicture)} ${String(r.withReactions)}`).join();
  const T = {
    en: { yes: 'yes', no: 'no', mixed: 'cindy you dear thing ;) yes', long: 'yes but what about all of my pictures', loose: 'yes oh yes', waits: approvalLine('asksFirst', 'en'),
      plain: 'For this I need a plain *yes* or *no* as a reply to my question.', off: 'cinderella, this unpublish thing, I think I need it', on: 'cinderella publish me' },
    de: { yes: 'ja', no: 'nein', mixed: 'cindy du Liebe ;) ja', long: 'ja aber was ist mit allen meinen Bildern', loose: 'ja ach ja', waits: approvalLine('asksFirst', 'de'),
      plain: 'Dafür brauche ich ein einfaches *ja* oder *nein* als Antwort auf meine Frage.', off: 'cinderella, ich glaube, ich sollte das widerrufen', on: 'cinderella veröffentliche mich' },
  } as const;
  const over = normalizeInteraction(DEFAULT_INTERACTION).persona;
  for (const l of ['en', 'de'] as const) {
    lang = l;
    const w = T[l];
    const isOver = (): boolean => said.join() === over[l]?.questionOver;
    const isHint = (): boolean => said.join() === over[l]?.replyHint;
    await setNeedsApproval(db, GROUP, true);

    const a = `f${l}-yes`;
    await say(a, '/publish');
    check(`${l}: she says that the operator looks at it first`, said[0]?.includes(w.waits) === true, said[0]);
    await answer(a, w.yes);
    check(`${l}: a yes makes one request with name, picture and reactions, and she confirms it`, (await requests(a)) === 'true true true' && said.length === 1 && !isOver(), [await requests(a), ...said].join(' | '));

    const b = `f${l}-no`;
    await say(b, '/publish');
    const asked = { ...hers };
    await answer(b, w.no);
    check(`${l}: a no makes none, and she says so`, (await requests(b)) === '' && said.join() === over[l]?.cancelled, said.join());
    await say(b, w.yes, asked);
    check('  and a yes to it after that does nothing', (await requests(b)) === '' && isOver(), said.join());

    const c = `f${l}-twice`;
    await say(c, '/publish');
    const first = { ...hers };
    await say(c, '/publish');
    const second = { ...hers };
    await say(c, w.yes, first);
    check(`${l}: asked twice, the first question is over`, isOver() && (await requests(c)) === '', said.join());
    await say(c, w.yes, second);
    check('  and the second one takes the yes', (await requests(c)) === 'true true true', said.join());

    const d = `f${l}-older`;
    await say(d, w.on);
    await answer(d, w.yes);
    await approve(d);
    await say(d, w.off);
    const withdraw = { ...hers };
    const wasAsked = (await consent(d)).words;
    await say(d, '/publish');
    await say(d, w.yes, withdraw);
    check(`${l}: a yes to an OLDER question does not undo what /publish was for`, wasAsked && isOver() && (await consent(d)).words, [wasAsked, ...said].join(' | '));

    const e = `f${l}-mixed`;
    await say(e, '/publish');
    const question = { ...hers };
    await say(e, w.loose);
    check(`${l}: "${w.loose}" to nobody: her hint, and nothing is done`, isHint() && (await requests(e)) === '', said.join());
    await say(e, w.loose);
    check('  once', said.length === 0, said.join());
    await say(e, w.mixed, question);
    check(`${l}: "${w.mixed}" is no small talk: she needs a plain one`, said.join() === w.plain && (await requests(e)) === '', said.join());
    await answer(e, w.yes);
    check('  a yes to THAT sentence is not taken either, and is told where it goes', (await requests(e)) === '' && said.length === 1 && !isOver(), said.join());
    await say(e, w.long, question);
    check(`${l}: "${w.long}" neither`, said.join() === w.plain && (await requests(e)) === '', said.join());
    await say(`f${l}-other`, w.mixed, question);
    check('  from somebody else: it was not their question', said.join() === over[l]?.questionNotYours, said.join());
    await say(e, l === 'de' ? 'cindy, hallo' : 'cindy, hello', question);
    check('  CONTROL: the wrong name without a yes gets the retort', said.length === 1 && said.join() !== w.plain && !isOver(), said.join());
    await say(e, w.yes, question);
    check('  and the question was open all the time', (await requests(e)) === 'true true true', said.join());

    await say(e, '/publish');
    now += 5 * 60_000;
    await say('somebody', 'a remark');
    await say(e, w.loose);
    check(`${l}: the next question has a hint of its own, also when others wrote since`, isHint(), said.join());

    await setNeedsApproval(db, GROUP, false);
    const g = `f${l}-direct`;
    await say(g, '/publish');
    check(`${l}: without approval she does not speak of one`, said[0]?.includes(w.waits) === false);
    await answer(g, w.yes);
    const now1 = await consent(g);
    check('  and the yes counts at once, for all of it', now1.words && now1.picture && now1.reactions && !isOver(), said.join());
  }
  await setNeedsApproval(db, GROUP, true);
  lang = 'en';

  console.log('\n6. Those who were never asked');
  const sent: { route: string; text: string; groupMemberId: number }[] = [];
  let works = true;
  const send = (route: 'direct' | 'support', to: { groupMemberId: number; text: string }): Promise<boolean> => (works && sent.push({ route, text: to.text, groupMemberId: to.groupMemberId }), Promise.resolve(works));
  const hint = async (member: string, text = 'a post', over: Partial<CapturedMessage> = {}): Promise<number> => {
    const id = await say(member, text);
    await hintAboutPicture(db, { groupId: GROUP, itemId: id, senderMemberId: member, senderGroupMemberId: gm(member), senderPicture: RED, sentAt: new Date(now).toISOString(), ...over }, pictureHintText('Cinderella', 'en', PAGES), send, now);
    return sent.length;
  };
  await oldYes('never');
  works = false;
  await hint('never');
  check('not delivered: not remembered', !(await consent('never')).asked);
  works = true;
  await hint('never', 'x', { senderPicture: undefined });
  await hint('never', 'x', { sentAt: new Date(now - 5 * 3_600_000).toISOString() });
  check('nothing without a picture in SimpleX, and nothing for old history', sent.length === 0);
  await hint('never');
  check('once, after the next public post, privately', sent.length === 1 && sent[0]?.route === 'support');
  check('word for word', sent[0]?.text === `Your posts are public without your profile picture, because you were never asked about it. Would you like it beside your posts? Write "Cinderella, publish me" in the group and reply yes to my question.\n${LINE.en}`, sent[0]?.text);
  check('in German too', pictureHintText('Cinderella', 'de', NO_LEGAL_PAGES) === 'Deine Beiträge sind ohne dein Profilbild öffentlich, weil du nie danach gefragt wurdest. Möchtest du es neben deinen Beiträgen haben? Schreib in der Gruppe "Cinderella, veröffentliche mich" und antworte mit Ja auf meine Frage.');
  await hint('never');
  check('never twice', sent.length === 1);
  check('and it shows nobody', !(await consent('never')).picture && !(await stored('never')));
  await oldYes('said-no');
  await say('said-no', '/publish');
  await answer('said-no', 'no');
  await hint('said-no');
  check('whoever said no is not written to', sent.length === 1 && (await consent('said-no')).asked && (await consent('said-no')).words);
  await hint('stranger');
  await hint(changing);
  check('nor a stranger, nor somebody who agreed', sent.length === 1);
  await oldYes('linked');
  await hint('linked', 'a post', { senderContactId: 5 });
  check('CONTROL: another one who was never asked is, and directly where that can be done', sent.length === 2 && sent[1]?.route === 'direct');

  const arrival = arrivalNotice('Cinderella');
  check('the arrival notice says what goes with the words', arrival.includes('kept for good, with your name and your profile picture on it, and your reactions to public posts counted without your name. The operator looks'));

  console.log('\n7. The panel and the public pages');
  const root = tempDir('cinderella-whole-question-');
  const interaction = await InteractionService.load(db);
  const adminCfg = {
    adminPort: 0, adminUsername: 'operator', adminPasswordHash: await argon2.hash('check-password', { type: argon2.argon2id, memoryCost: 8192, timeCost: 2 }),
    sessionSecret: 'whole-question-secret-0123456789abcdef01234567', publicOrigin: 'https://admin.example.org', rpId: 'admin.example.org', webauthnOrigin: 'https://admin.example.org', rpName: 'Check',
  } as unknown as AdminConfig;
  registerNav();
  const app = buildServer({
    db, adminCfg, cfg: { mediaRoot: root, assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error', backupStatusPath: `${root}/s`, backupRequestPath: `${root}/r`, backupProgressPath: `${root}/p` } as unknown as Config,
    transaction: async (fn: (q: Queryable) => Promise<unknown>) => fn(db), settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), interaction, registerViews: registerAdminViews,
  } as never);
  await app.ready();
  const loginPage = await app.inject({ method: 'GET', url: '/login' });
  const token = (body: string): string => /name="_csrf" value="([^"]+)"/.exec(body)?.[1] ?? '';
  const form = 'application/x-www-form-urlencoded';
  const login = await app.inject({ method: 'POST', url: '/login', headers: { cookie: String(loginPage.headers['set-cookie'] ?? ''), 'content-type': form }, payload: `username=operator&password=check-password&_csrf=${encodeURIComponent(token(loginPage.body))}` });
  const cookie = [login.headers['set-cookie'] ?? ''].flat().map((c) => c.split(';')[0]).join('; ');
  const get = async (url: string): Promise<string> => (await app.inject({ method: 'GET', url, headers: { cookie } })).body;
  const save = async (fields: Record<string, string>): Promise<string> => {
    const page = await get('/publishing/consent');
    const r = await app.inject({ method: 'POST', url: '/interaction', headers: { cookie, 'content-type': form }, payload: new URLSearchParams({ section: 'legal', botScope: 'shared', _fields: Object.keys(fields).join(), _view: '', ...fields, _csrf: token(page) }).toString() });
    return String(r.headers['location'] ?? r.statusCode);
  };
  check('no public stream yet: Home asks for nothing', !(await get('/home')).includes('The legal notice of the public pages is missing'));
  const stream = await createEmbedInstance(db, 'Check stream', { ...DEFAULT_EMBED_SETTINGS });
  check('with one, Home says that the legal notice is missing and leads there', /The legal notice of the public pages is missing[\s\S]{0,600}\/publishing\/consent#legal-pages/.test(await get('/home')));
  check('the Consent page says that no privacy page is named', (await get('/publishing/consent')).includes('No privacy page is named yet'));
  check('nothing set, nothing shown on a public page', !(await app.inject({ url: `/embed/${stream.id}` })).body.includes('legal-line'));
  await save({ privacy: 'http://website.example/p' });
  check('an address without https is refused', interaction.get().legalPages.privacy === '');
  await save({ privacy: `https://website.example/${'x'.repeat(190)}` });
  check('and one that is too long, and nothing is cut', interaction.get().legalPages.privacy === '');
  const to = await save({ notice: 'https://website.example/n', noticeDe: 'https://website.example/i', privacy: EN, privacyDe: '', disclaimer: 'https://website.example/d', disclaimerDe: '' });
  check('saved from the page, and back at the section', to.includes('#legal-pages') && interaction.get().legalPages.privacy === EN && interaction.get().legalPages.noticeDe === 'https://website.example/i', to);
  const after = await get('/publishing/consent');
  check('the page shows it and the quiet sentence is gone', after.includes('https://website.example/n') && !after.includes('No privacy page is named yet'));
  check('Home is quiet again', !(await get('/home')).includes('The legal notice of the public pages is missing'));
  const anyPost = Number((await db.query<{ id: string }>('SELECT id FROM published_messages ORDER BY id DESC LIMIT 1')).rows[0]?.id);
  const visit = (url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers: { accept: 'text/html,application/xhtml+xml', ...headers } });
  const links = (body: string): string => [...(/<nav class="legal-line"[^>]*>([\s\S]*?)<\/nav>/.exec(body)?.[1] ?? '').matchAll(/<a href="([^"]+)" target="_blank" rel="noopener">([^<]+)<\/a>/g)].map((m) => `${m[2] ?? ''}=${m[1] ?? ''}`).join(' ');
  const english = `Legal notice=https://website.example/n Privacy=${EN.replace(/&/g, '&amp;')} Disclaimer=https://website.example/d`;
  // Every page there is, from the routes themselves: one that is added later is asked too.
  const routes: string[] = [];
  const trail: string[] = [];
  for (const row of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const at = row.indexOf('── ');
    if (at < 0) continue;
    const [part = '', methods = ''] = row.slice(at + 3).split(' (');
    trail.splice(Math.floor(at / 4));
    trail.push(part);
    if (methods.includes('GET')) routes.push(trail.join('').replace(/\/{2,}/g, '/'));
  }
  let htmlPages = 0;
  for (const route of new Set(['/login', ...routes.filter((r) => r.startsWith('/embed'))])) {
    const url = route.replace(':id', stream.id).replace(':msgId', String(anyPost)).replace(/:\w+/g, 'none');
    const r = await visit(url);
    if (!String(r.headers['content-type'] ?? '').startsWith('text/html')) continue;
    htmlPages++;
    if (links(r.body) !== english) check(`${url} carries the links`, false, `${String(r.statusCode)} ${links(r.body)}`);
  }
  check(`every public route that answers with a page carries the three links (${String(htmlPages)})`, htmlPages >= 5, routes.join(' '));
  for (const [what, url] of [['a post', `/embed/${stream.id}/m/${String(anyPost)}`], ['a post that is gone', `/embed/${stream.id}/m/99999`], ['no such stream', '/embed/none'], ['no such address', `/embed/${stream.id}/a/b/c`]] as const) {
    const r = await visit(url);
    check(`${what} (${String(r.statusCode)})`, links(r.body) === english, r.body.slice(0, 200));
  }
  check('a German page has the German names, and what has no German address falls back', links((await visit(`/embed/${stream.id}?lang=de&look=new`)).body) === `Impressum=https://website.example/i Datenschutz=${EN.replace(/&/g, '&amp;')} Haftungsausschluss=https://website.example/d`, links((await visit(`/embed/${stream.id}?lang=de&look=new`)).body));
  const inFrame = (await visit(`/embed/${stream.id}`, { 'sec-fetch-dest': 'iframe' })).body;
  check('framed for certain: left out', !inFrame.includes('legal-line'));
  const sure = (await visit(`/embed/${stream.id}`, { 'sec-fetch-dest': 'document' })).body;
  const unsure = (await visit(`/embed/${stream.id}`)).body;
  check('not certain: there, and only then a script looks', links(sure) === english && !sure.includes('self!==top)document.querySelector(\'.legal-line\')') && links(unsure) === english && unsure.includes('self!==top)document.querySelector(\'.legal-line\')'));
  const poll = await app.inject({ url: '/embed/none/state' });
  check('what a script asks for stays what it was', String(poll.headers['content-type']).includes('json') && poll.body.includes('not_found'), poll.body);
  check('the panel itself has no such line', !(await get('/home')).includes('legal-line'));

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error('verify-whole-question threw:', err);
  process.exit(1);
});
