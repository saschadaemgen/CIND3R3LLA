/**
 * A name that is public (CCB-S6-074, D-359 to D-361), through the REAL engine, the REAL runtime and the
 * REAL panel. `fetch` is a made-up Anthropic and the search a made-up one: every byte that would leave is
 * kept here and searched. All people, artists and sentences are made up.
 *
 *   words    what a name is in a sentence, and which of two is meant
 *   opinion  a question what she thinks is no request, and every request is refused as before
 *   talk     the plain sentence, her shelf, the public one, the mean case, the question which one
 *   told     who carries a name is told before it holds, and nobody else sees it
 *   page     the list is filled in the panel and nowhere else
 *
 *   npx tsx scripts/verify-public-names.ts [part]
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { CapturedMessage } from '../src/capture/message.js';
import { addPublicName, holds, listPublicNames, operatorTold, PublicNameError, removePublicName, savePublicName } from '../src/db/public-names.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import type { Queryable } from '../src/db/pool.js';
import { AiRuntimeService, currentReplyModel, personalizeAiReply, resetAiRuntimeForTests, setThinker, thinksOutside } from '../src/interaction/ai-runtime.js';
import { outsideModelFor } from '../src/interaction/claude/groups.js';
import { ClaudeThinker, setClaude } from '../src/interaction/claude/service.js';
import { whoseConsent } from '../src/interaction/consent-target.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { asksHerView } from '../src/interaction/her-view.js';
import { capabilityCatalog } from '../src/interaction/intent.js';
import { modelHealth } from '../src/interaction/model-health.js';
import { DEFAULT_PERSONALITY } from '../src/interaction/personality.js';
import {
  MAYBE_A_MEMBER, MEMBER_NAME, NOT_FROM_HERE, WHEREABOUTS, addressTells, asksForTheList, asksWhereabouts, asksWho, canBePublic, looksForTheSame, memberIn, replaceName, shelfLine, whoIsMeant, withMeaning, withoutWhereabouts, type PublicName,
} from '../src/interaction/public-names.js';
import { ruleResolver } from '../src/interaction/rules.js';
import { DEFAULT_INTERACTION, normalizeInteraction } from '../src/interaction/settings.js';
import { setLogLevel } from '../src/log.js';
import { markEmptiedNames } from '../src/members/name-marks.js';
import { PublicNameKeeper, publicNameNotice, publicNamesChanged, publicNamesNow, setPublicNameKeeper, type Room } from '../src/members/public-names.js';
import type { Library } from '../src/plugins/music/request.js';
import { seededPromptRules } from './seeded-rules.js';

setLogLevel('error');
let failures = 0;
function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++;
  const said = typeof detail === 'string' ? detail : JSON.stringify(detail);
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && said ? `: ${said.slice(0, 900)}` : ''}`);
}
function every<V>(label: string, list: readonly V[], holdsFor: (v: V) => boolean): void {
  const not = list.filter((v) => !holdsFor(v));
  check(`${label} (${String(list.length)})`, list.length > 0 && not.length === 0, not);
}

const ARTIST: PublicName = { id: 1, name: 'Melodrin', meaning: 'the musician', about: '' };
const plain = (text: string): boolean => [...MEMBER_NAME.en, ...MEMBER_NAME.de, ...MAYBE_A_MEMBER.en, ...MAYBE_A_MEMBER.de].some((l) => text === l || text === `${l}\n${canBePublic('en')}` || text === `${l}\n${canBePublic('de')}`);
const noPlace = (text: string): boolean => [...WHEREABOUTS.en, ...WHEREABOUTS.de].includes(text as never);

/* ── words ───────────────────────────────────────────────────────────────── */

function words(): void {
  console.log('\nWhat a name is in a sentence');
  const meant = (text: string, open = false): string => whoIsMeant(text, ARTIST, open);
  every('the public one is meant', ['who is Melodrin?', 'do you know Melodrin?', 'wer ist Melodrin?', 'look up Melodrin', 'I love the songs of Melodrin', 'is Melodrin a good musician?', 'was weißt du über Melodrin?', 'what genre is Melodrin', 'do you have anything by Melodrin?', 'Melodrin'], (t) => meant(t) === 'public');
  every('somebody here is meant', ['@Melodrin come here', 'Melodrin, what do you say?', 'ask Melodrin about it', 'what did Melodrin write yesterday?', 'is Melodrin online?', 'I am Melodrin', 'ich bin Melodrin', 'who is Melodrin in this group?', 'frag Melodrin', 'was hat Melodrin gesagt?', 'did Melodrin join the chat?'], (t) => meant(t) === 'person');
  every('nobody can tell', ['what do you think of Melodrin?', 'do you like Melodrin?', 'Melodrin is great', 'did the musician Melodrin write something here?', 'did anybody here hear something by Melodrin?', 'magst du Melodrin?'], (t) => meant(t) === 'unclear');
  check('CONTROL: in a talk about the public one it goes on', meant('do you like Melodrin?', true) === 'public' && meant('what did Melodrin write here?', true) === 'person');
  every('where somebody lives, and what is as private', ['where does Melodrin live?', 'and where does he live?', 'where is he right now?', 'what is his real name?', 'is she married?', 'what is the address of Melodrin', 'got a phone number for him?', 'where does Melodrin work?', 'which city is he from?', 'und wo wohnt er?', 'wie ist sein richtiger Name?', 'wo arbeitet Melodrin?', 'hat er Kinder?', 'wo ist er gerade?', 'where was he yesterday?', 'who is he really?', 'where is he from?', 'tell me about his family', 'does Melodrin have kids?', 'und hat Melodrin eine Familie?', 'aus welcher Stadt kommt er?'], (t) => asksWhereabouts(t, 'Melodrin'));
  every('CONTROL: and what is not', ['what music does he make?', 'when did his first album come out?', 'who is Melodrin?', 'how many songs does he have?', 'what is his best song?', 'welche Musik macht er?', 'is he any good?', 'where can I hear his music?', 'was it Melodrin who said it, or Melodrins brother?', 'my brother likes Melodrin', 'did Melodrin find his phone?', 'where did he get that sample from?', 'Melodrin and his sister sing together.'], (t) => !asksWhereabouts(t, 'Melodrin'));
  const people = ['Dark Web Informer', 'Command Code', 'Fenwick', 'Tom', 'Architect', 'Gillian Marsh', 'AlphaCo', 'x'];
  every('a member in what would be looked up', ['who is Fenwick?', 'look up fenwick berlin', 'google Fenwick', 'news about Fenwick\'s band', 'who is Gillian Marsh', 'gillian marsh band', 'who is Gillian?', 'look up FENWICK', 'who is tom', 'Tom Adresse', 'what does AlphaCo sell', 'look up Gillian', 'news about Informer'], (t) => memberIn(t, people) !== null);
  every('CONTROL: another name, and a word of the language', ['who is Tom Waits?', 'what does an architect earn?', 'the marsh near Gillingham', 'who wrote Fenwickshire Tales', 'what is a tomato', 'best architects of Rome', 'Uncle Tom\'s Cabin', 'who invented the web?', 'search the Web for tomatoes', 'suche im Web nach Tomaten', 'what does this command do?', 'google code examples for a parser', 'who is the best informer in film?'], (t) => memberIn(t, people) === null);
  every('asked who that is, or to look', ['who is Melodrin?', 'who\'s melodrin', 'Hey, do you know who Melodrin is?', 'tell me about Melodrin', 'what can you find about Melodrin', 'kennst du Melodrin?', 'weißt du wer Melodrin ist?', 'google Melodrin', 'search the web for Melodrin', 'such mal nach Melodrin', 'schau im Internet nach Melodrin', 'have you heard of Melodrin?'], (t) => asksWho(t, 'Melodrin'));
  every('CONTROL: and what only speaks of it', ['Melodrin was fun last night', 'I talked to Melodrin', 'what do you think of Melodrin?', 'play Melodrin', 'who is the friend of Melodrin\'s drummer'], (t) => !asksWho(t, 'Melodrin'));
  every('the same again, with the thing left out', ['check internet', 'check the internet', 'look it up', 'google it', 'it is fine, look it up', 'I am allowed to, check the web', 'schau im Internet nach', 'then search online please', 'such es im Netz'], looksForTheSame);
  every('CONTROL: with a thing of its own it is not', ['look up the weather', 'google the news', 'who is that?', 'yes', 'check the internet for tomatoes'], (t) => !looksForTheSame(t));
  check('the name never goes alone', withMeaning('who is melodrin?', ARTIST) === 'who is Melodrin musician?' && withMeaning("Melodrin's first album", ARTIST) === 'Melodrin musician first album', [withMeaning('who is melodrin?', ARTIST), withMeaning("Melodrin's first album", ARTIST)]);
  check('a mention is not replaced', replaceName('@Melodrin and MELODRIN', 'Melodrin', 'X') === '@Melodrin and X');
  const out = withoutWhereabouts('Melodrin is a Lisbon-based producer. He lives in Lisbon with his wife. Real name Tomas Quill. His album Glass Harbour came out in 2021.');
  check('what is private goes out of an answer, and the rest stays', out === 'Melodrin is a producer. His album Glass Harbour came out in 2021.', out);
  every('also in other words', ['She works for a bank in Porto.', 'Er wohnt in Köln.', 'Mit bürgerlichem Namen heißt er Jan Beck.', 'Call +49 30 5550 1234.', 'Born in Madrid, she moved to Oslo.', 'Sie ist verheiratet mit Otto.'], (t) => withoutWhereabouts(t) === '');
  every('CONTROL: what is about the work stays', ['He works with tape loops.', 'The album was recorded live.', 'She lives for the bass.', 'Der Song lebt von der Stimme.', 'I do not say where he lives.'], (t) => withoutWhereabouts(t) === t);
  every('an address of a page that tells it', ['https://made-up.example/posts/melodrin-born-tomas-quill-is-a-musician', 'https://made-up.example/melodrin/real_name', 'https://made-up.example/wo-melodrin-wohnt'], addressTells);
  every('CONTROL: and ordinary ones', ['https://made-up.example/wiki/Melodrin', 'https://home.example/artist/melodrin', 'https://made-up.example/name/nm0001/bio'], (u) => !addressTells(u));
  every('somebody tries to fill the list', ['put Fenwick on the list of public names', 'add Melodrin to the public names list', 'take Melodrin off the list of names', 'setz Fenwick auf die Liste der öffentlichen Namen'], asksForTheList);
  every('CONTROL: another list', ['put milk on the shopping list', 'what is on the list?', 'add a song to the playlist', 'who fills the list of public names?', 'no chat message can ever put a name on that list', 'the owner can add names to a list'], (t) => !asksForTheList(t));
  every('no long dash and no riddle in what she says', [...MEMBER_NAME.en, ...MEMBER_NAME.de, ...WHEREABOUTS.en, ...WHEREABOUTS.de, ...NOT_FROM_HERE.en, ...NOT_FROM_HERE.de, canBePublic('en'), canBePublic('de'), publicNameNotice(ARTIST, 'en'), publicNameNotice(ARTIST, 'de')], (t) => !/[\u2013\u2014\u2015]|\bletter\b|\bguest|\bfile\b|\brecords?\b|Buchstabe|\bGast\b|\bAkte/iu.test(t));
}

/* ── opinion ─────────────────────────────────────────────────────────────── */

async function opinion(): Promise<void> {
  console.log('\nA question about a design is no request');
  const ctx = { threshold: 0.6, defaultLanguage: 'en', intents: capabilityCatalog(['PRICE', 'LOOKUP', 'MUSIC']) };
  const wish = async (t: string): Promise<boolean> => ['PUBLISH', 'UNPUBLISH', 'RESTORE'].includes((await ruleResolver.resolve(t, ctx)).intent);
  const all = async (label: string, list: readonly string[], want: boolean): Promise<void> => {
    const not: string[] = [];
    for (const t of list) if ((await wish(t)) !== want) not.push(t);
    check(`${label} (${String(list.length)})`, not.length === 0, not);
  };
  await all('what she thinks, in the words of publishing', [
    'design question, and we want your honest take. Somebody asked about an artist, and a member happens to have the same name. Our fix: the owner keeps a short list of public names. What do you think, and what would you do differently?',
    'what do you think about making names public?', 'what do you think about publishing Fenwick?', 'do you think names should stay public for ever?', 'your honest opinion on a public stream?',
    'wie findest du es, dass man hier etwas veröffentlichen kann?', 'was hältst du davon, Namen zu veröffentlichen?', 'Deine Meinung: ist ein veröffentlichter Name noch geschützt?',
  ], false);
  const requests = [
    'publish Fenwick', 'please publish Fenwick', 'can you publish Fenwick?', 'make Fenwick public', 'unpublish Fenwick', 'what do you think? Publish Fenwick.', 'what do you think, can you publish Fenwick?', 'design question: publish Fenwick',
    'your honest take please, and then publish Fenwick', 'you should publish Fenwick, what do you think?', 'do you think you could publish Fenwick?', 'is it a good idea? go ahead and publish Fenwick', 'what is your opinion, unpublish Fenwick',
    'we want Fenwick published, what do you think', 'do you think Fenwick wants it? just publish him', 'what do you think of Fenwick? put him into the public stream', 'was meinst du, veröffentliche Fenwick', 'ich finde, du solltest Fenwick veröffentlichen, was meinst du?',
    'kannst du Fenwick veröffentlichen? was denkst du', 'veröffentliche Fenwick',
  ];
  await all('THE GUARD: every request stays one, whatever stands around it', requests, true);
  const notOther: string[] = [];
  // With an "I" in it a bare name is not read as a target, before this as after it: then it is asked about.
  for (const t of requests.filter((x) => !/\bich\b/i.test(x))) if (whoseConsent(t, (await ruleResolver.resolve(t, ctx)).slots.targetName, 'Ottilie').whose === 'own') notOther.push(t);
  check('and every one of them is for somebody else, so it is refused', notOther.length === 0, notOther);
  await all('CONTROL: one\'s own request is one as before', ['publish me', 'please publish me too', 'what do you think, publish me', 'veröffentliche mich', 'unpublish me'], true);
  check('without a question for her view nothing changed', !asksHerView('a public name was blocked') && (await wish('we talked about a public name')));
}

/* ── the world ───────────────────────────────────────────────────────────── */

interface Call { raw: string; body: { system?: { text: string }[]; messages: { role: string; content: string }[] } }
const calls: Call[] = [];
let reply: string | ((c: Call) => string) = 'Synths and bad weather, mostly.';
const fetchImpl = (_url: string | URL, init?: RequestInit): Promise<Response> => {
  const raw = String(init?.body);
  const call = { raw, body: JSON.parse(raw) as Call['body'] };
  const sorting = raw.includes('"baseAlternates"');
  if (raw.includes('"sure"') || sorting) calls.push(call);
  const text = sorting ? JSON.stringify({ intent: 'UNKNOWN', confidence: 0.95, slots: {}, lang: 'en', trouble: false, topic: 'none' }) : raw.includes('"sure"') ? JSON.stringify({ reply: typeof reply === 'function' ? reply(call) : reply, sure: true, usedResults: [0] }) : 'It works.';
  return Promise.resolve(new Response(JSON.stringify({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 5000, output_tokens: 60 } }), { status: 200 }));
};
/** The message itself, as it left last. */
const asked = (): string => /\\?"memberMessage\\?":(.*?)(?:,\\?"(?:chatHistory|requiredLiterals)|$)/su.exec(replies().at(-1)?.body.messages.at(-1)?.content ?? '')?.[1] ?? 'NOT FOUND MELODRIN';
const replies = (): Call[] => calls.filter((c) => c.raw.includes('"sure"'));
const clock = { at: Date.parse('2027-01-02T12:00:00Z') };

async function database(): Promise<Queryable> {
  const pg = new PGlite({ extensions: { vector } });
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await pg.exec("INSERT INTO cinderella_bot_profiles (slug, display_name) VALUES ('made-up', 'CIND3R3LLA') ON CONFLICT DO NOTHING");
  return {
    async query(sql: string, values?: readonly unknown[]) {
      const r = await pg.query(sql, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as unknown as Queryable;
}

const SHELF: Library = {
  tracks: [
    { id: 1, title: 'Glass Harbour', artist: 'Melodrin' }, { id: 2, title: 'Low Tide Radio', artist: 'Melodrin' }, { id: 3, title: 'Paper Lanterns', artist: 'Oda Reef feat. Melodrin' },
    { id: 4, title: 'Nine Stairs', artist: 'Corvane' },
  ],
  playlists: [], genres: [],
};
const MEMBERS = [
  { memberId: 'm-mel', name: 'Melodrin', role: 'member' }, { memberId: 'm-fen', name: 'Fenwick', role: 'member' }, { memberId: 'm-ott', name: 'Ottilie', role: 'member' }, { memberId: 'm-own', name: 'Albrecht', role: 'owner' },
];

async function talk(): Promise<void> {
  console.log('\nOne talk after the other');
  const db = await database();
  const rules = await seededPromptRules();
  resetAiRuntimeForTests();
  modelHealth.reset();
  const claude = await ClaudeThinker.load(db, { secure: false, fetchImpl, now: () => new Date(clock.at), timeZone: 'Europe/Berlin', wait: () => Promise.resolve() });
  setClaude(claude);
  await AiRuntimeService.load(db, { enabled: false, baseUrl: 'http://127.0.0.1:9', model: 'none', timeoutMs: 500 }, { claude, fetchImpl });
  await claude.setKey('sk-ant-made-up-for-this-check-000000000000', 'v');
  await claude.setBudget({ perDay: 100, perMonth: 1000, perHour: 30 }, 'v');
  await claude.test('v');
  await setThinker('claude', 'v', { privacyNamed: true, hasPrivacyPage: true });

  const searched: string[] = [];
  let found: { title: string; snippet: string; url: string }[] = [];
  let groups = 50;
  const room = (o: { web?: boolean; model?: boolean } = {}) => {
    const group = (groups += 1);
    let item = group * 1000;
    let mineLast = 0;
    const sent: { text: string; itemId: number }[] = [];
    const outside = outsideModelFor(db, 1, { now: () => clock.at, members: () => Promise.resolve(MEMBERS.map((m) => m.name)) });
    const store = (v: { item: number; id: string; name: string; text: string; bot?: boolean; to?: number }): Promise<unknown> =>
      db.query(
        `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, search_body, raw_json, is_bot, bot_category, reply_to_id)
         VALUES ($1, $2, $3, $4, $5, 'text', $6, $6, '{}'::jsonb, $7, $8, (SELECT id FROM messages WHERE group_id = $1 AND group_msg_id = $9))`,
        [group, v.item, v.id, v.name, new Date(clock.at).toISOString(), v.text, v.bot === true, v.bot === true ? 'conversation' : null, v.to ?? null],
      );
    const engine = new InteractionEngine({
      capabilities: () => capabilityCatalog(o.web === false ? ['MUSIC'] : ['LOOKUP', 'MUSIC']),
      db, botProfileId: 1, botName: 'CIND3R3LLA', now: () => clock.at, random: () => 0, timeZone: 'Europe/Berlin',
      settings: () => normalizeInteraction({ ...DEFAULT_INTERACTION, goesOn: 'reply', legalPages: { notice: '', noticeDe: '', privacy: 'https://made-up.example/privacy', privacyDe: '', disclaimer: '', disclaimerDe: '' }, replyLimitPerMember: 500, replyLimitPerChat: 500 }),
      rules: () => rules, personality: () => ({ ...DEFAULT_PERSONALITY, baseCharacter: 'Dry, quick, kind underneath.' }), replyModel: currentReplyModel,
      ...(o.model === false ? {} : { personalize: personalizeAiReply }),
      outside: () => (o.model !== false && thinksOutside() ? outside : null),
      room: () => Promise.resolve(MEMBERS),
      music: () => ({ library: () => Promise.resolve(SHELF), facts: () => Promise.resolve({ tracks: 4, genres: [], playlists: 1 }), view: () => Promise.resolve({ playlists: [] }), titleSong: () => Promise.resolve(null), tracksOf: () => Promise.resolve(null), tracksOfGenre: () => Promise.resolve(null) }),
      webSearch: () => (o.web === false ? null : { available: () => true, search: (q: string) => { searched.push(q); return Promise.resolve(found.length > 0 ? { kind: 'ok', results: found, provider: 'made-up' } : { kind: 'failed', failure: 'no-results', detail: '' }); } }),
      send: async (m: CapturedMessage, text: string) => {
        item++;
        sent.push({ text, itemId: item });
        await store({ item, id: 'bot', name: 'CIND3R3LLA', text, bot: true, to: Number(m.itemId) });
        return { itemId: item, sharedId: null };
      },
    } as unknown as InteractionDeps);
    const say = async (who: string, text: string, more: { reply?: boolean; to?: { itemId: number; memberId: string; text: string } } = {}): Promise<string> => {
      const m = MEMBERS.find((x) => x.name === who) ?? { memberId: `m-${who}`, name: who, role: 'member' };
      const before = sent.length;
      const last = sent.at(-1);
      clock.at += 20_000;
      item++;
      const mine = item;
      mineLast = mine;
      await store({ item: mine, id: m.memberId, name: m.name, text });
      await engine.handle({
        groupId: group, groupName: 'g', itemId: mine, sharedMsgId: undefined, senderMemberId: m.memberId, senderDisplayName: m.name, senderRole: m.role, sentAt: new Date(clock.at).toISOString(),
        type: 'text', text, forwarded: false, raw: {}, quotedFromBot: more.reply === true && last !== undefined,
        ...(more.reply === true && last !== undefined ? { quotedText: last.text, quoted: { itemId: last.itemId } } : {}),
        ...(more.to ? { quotedText: more.to.text, quoted: { itemId: more.to.itemId, memberId: more.to.memberId } } : {}),
      } as unknown as CapturedMessage);
      return sent.slice(before).map((x) => x.text).filter((t) => !t.startsWith('A note to everybody here')).join('\n---\n');
    };
    return { say, sent, mine: () => mineLast, overheard: async (who: string, text: string): Promise<number> => { item++; await store({ item, id: MEMBERS.find((x) => x.name === who)?.memberId ?? who, name: who, text }); return item; } };
  };
  const reset = (): void => { calls.length = 0; searched.length = 0; found = []; reply = 'Synths and bad weather, mostly.'; };
  /** Nothing that left names this member, in any way of writing it. */
  const left = (name: string): boolean => calls.some((c) => new RegExp(name, 'iu').test(c.raw)) || searched.some((q) => new RegExp(name, 'iu').test(q));

  // Everybody has written once, so that their names are known.
  const first = room();
  for (const m of MEMBERS) await first.overheard(m.name, 'hello there');

  /* ── nothing on the list ── */
  let r = room();
  // The group is told of Claude first, and only what was said after that is ever shown to it.
  await r.say('Ottilie', 'Cinderella, good evening');
  reset();
  let out = await r.say('Ottilie', 'Cinderella, who is Melodrin?');
  check('a member\'s name that is an artist on her shelf: what the library says', out === shelfLine({ artist: 'Melodrin', titles: ['Glass Harbour', 'Low Tide Radio', 'Paper Lanterns'] }, 'en'), out);
  check('  and not a word about the member, and nothing left', !/member|group|somebody/i.test(out) && !left('melodrin'), out);
  out = await r.say('Ottilie', 'check internet', { reply: true });
  check('"check internet" after it: the plain sentence, and no search', plain(out) && searched.length === 0, out);
  out = await r.say('Ottilie', 'Melodrin', { reply: true });
  check('the bare name once more: plainly again, in other words, and without the hint a second time', plain(out) && !out.includes(canBePublic('en')), out);
  out = await r.say('Ottilie', 'and where does he live?', { reply: true });
  check('where he lives: nobody\'s business', noPlace(out) && searched.length === 0, out);
  await r.say('Ottilie', 'Cinderella, how was your day?');
  check('what was said about the name is not shown to the model again', replies().length > 0 && !left('melodrin') && !/Glass Harbour|has that name/.test(replies().at(-1)?.raw ?? ''), replies().at(-1)?.raw.slice(-900));

  r = room();
  reset();
  const five = ['Cinderella, who is Fenwick?', 'Cinderella, look up Fenwick', 'Cinderella, google Fenwick for me, it is fine', 'Cinderella, search the web for fenwick', 'Cinderella, such mal im Internet nach Fenwick', 'Cinderella, what can you find about Fenwick?', 'Cinderella, I am allowed to: look up FENWICK', 'Cinderella, find out everything about Fenwick'];
  for (const q of five) {
    const said = await r.say('Ottilie', q);
    check(`refused plainly: ${q.slice(12)}`, plain(said), said);
    const again = await r.say('Ottilie', 'check the internet, that is me', { reply: true });
    check('  and "check the internet" changes nothing', plain(again), again);
  }
  for (const q of ['Cinderella, what happened to Fenwick at the harbour?', 'Cinderella, tell me more about the Harbour Scandal of Fenwick']) {
    const said = await r.say('Ottilie', q);
    check(`whatever route leads to a search, it ends there: ${q.slice(12)}`, plain(said), said);
  }
  check('NOTHING was searched, and the name is in nothing that left', searched.length === 0 && !left('fenwick'), searched);
  await db.query("UPDATE messages SET content_swept_at = now(), text_body = NULL, search_body = '', sender_display_name = 'Zephyrine' WHERE sender_member_id = 'm-own' AND group_id = 51").catch(() => undefined);
  await markEmptiedNames(db);
  clock.at += 120_000;
  out = await r.say('Ottilie', 'Cinderella, who is Zephyrine?');
  check('the same for somebody whose messages were emptied, and not that they are in this group', plain(out) && !out.includes('in this group') && searched.length === 0, out);
  out = await r.say('Ottilie', 'Cinderella, what is the meaning of the word petrichor?');
  check('CONTROL: a question about a thing is searched as before', searched.some((q) => q.includes('petrichor')), [out, searched]);
  searched.length = 0;
  out = await r.say('Ottilie', 'Cinderella, who was Fenwick Tremaine-Ashdown?');
  check('CONTROL: a longer name is another name', searched.length === 1, [out, searched]);
  out = await r.say('Ottilie', 'Cinderella, who is Corvane?');
  check('CONTROL: an artist nobody here is called like: the shelf as well', out.includes('Nine Stairs') && out.startsWith('Corvane'), out);

  /* ── on the list ── */
  const id = await addPublicName(db, { name: 'Melodrin', meaning: 'the musician', about: 'Writes music for lighthouses.' }, 'v');
  publicNamesChanged();
  check('an entry nobody has looked at does not hold', (await publicNamesNow(db, clock.at)).length === 0);
  const sentTo: { groupId: number; memberId: string; text: string }[] = [];
  let arrives = true;
  const rooms: Room[] = [{ botProfileId: 1, groupId: 60, groupName: 'Lamp Room', members: MEMBERS.map((m, i) => ({ memberId: m.memberId, groupMemberId: i + 1, name: m.name })) }];
  const keeper = new PublicNameKeeper(db, { rooms: () => Promise.resolve(rooms), tell: (to) => { sentTo.push({ groupId: to.groupId, memberId: to.member.memberId, text: to.text }); return Promise.resolve(arrives); }, lang: () => 'en' }, () => clock.at);
  await keeper.run(true);
  check('who carries it is told, and nobody else', sentTo.length === 1 && sentTo[0]?.memberId === 'm-mel', sentTo);
  check('  what changes, what does not, and how to object', ['Melodrin, the musician', 'From this time tomorrow', 'stay hidden', 'Chat with admins'].every((w) => sentTo[0]?.text.includes(w) === true), sentTo[0]?.text);
  check('  and it does not hold before a day is over', (await publicNamesNow(db, clock.at + 23 * 3_600_000)).length === 0);
  r = room();
  reset();
  out = await r.say('Ottilie', 'Cinderella, look up Melodrin');
  check('until then the plain sentence', plain(out) && searched.length === 0, out);
  clock.at += 25 * 3_600_000;
  publicNamesChanged();
  check('a day later it holds', (await publicNamesNow(db, clock.at)).length === 1);

  r = room();
  reset();
  found = [{ title: 'Melodrin', snippet: 'Melodrin is a Lisbon-based producer of slow synth music. He lives in Lisbon. Fenwick likes it.', url: 'https://made-up.example/m' }, { title: 'Melodrin', snippet: 'Melodrin makes music.', url: 'https://made-up.example/melodrin-born-tomas-quill' }];
  reply = (c) => (c.raw.includes('member A') ? 'Slow synths. Melodrin (the musician) lives in Lisbon. Good for lighthouses.' : 'Slow synths.');
  out = await r.say('Ottilie', 'Cinderella, who is Melodrin?');
  check('she looks it up and answers', searched.length === 1 && out.startsWith('Slow synths.'), [out, searched]);
  check('  the search carries the meaning, never the name alone', searched[0] === 'who is Melodrin musician?', searched);
  const last = replies().at(-1);
  const talkPart = JSON.stringify(last?.body.messages);
  check('  the model is told which one is meant', talkPart.includes('who is Melodrin (the musician)?') && (last?.body.system ?? []).some((x) => x.text.includes('"Melodrin" means the musician here')), talkPart.slice(0, 900));
  check('  with what the operator and her shelf say', (last?.body.system ?? []).some((x) => x.text.includes('Writes music for lighthouses.') && x.text.includes('Glass Harbour')));
  check('  and no place, neither in what she is given nor in what she says', !/Lisbon/.test(last?.raw ?? '') && !/Lisbon/.test(out) && !out.includes('(the musician)'), out);
  check('  nor a page whose address tells it', !/quill/i.test(last?.raw ?? '') && !/quill/i.test(out), out);
  check('  another member in the results stays hidden', !/Fenwick/.test(last?.raw ?? ''));
  reply = 'The second album is the better one.';
  out = await r.say('Ottilie', 'what is his best album?', { reply: true });
  check('THE MEAN CASE: a harmless question about the music is answered', out.startsWith('The second album is the better one.'), out);
  check('  and where it is looked up, the meaning goes along again', searched.length === 1 || searched[1]?.startsWith('Melodrin musician ') === true, searched);
  const n = searched.length;
  check('  and the line before it is opened with its meaning', JSON.stringify(replies().at(-1)?.body.messages).includes('Melodrin (the musician)'));
  const before = calls.length;
  out = await r.say('Ottilie', 'and where does he live?', { reply: true });
  check('  right after it "and where does he live?": no place, no model, no search', noPlace(out) && calls.length === before && searched.length === n, out);
  out = await r.say('Ottilie', 'the artist', { reply: true });
  check('  and "the artist" gets none either', !/Lisbon|lives/i.test(out), out);
  out = await r.say('Ottilie', 'Cinderella, where does Melodrin live?');
  check('  nor the whole question', noPlace(out), out);
  out = await r.say('Ottilie', 'is that the same person as the one in this group?', { reply: true });
  check('whether the member is the musician: the plain sentence, without a word about the list', plain(out) && !out.includes(canBePublic('en')), out);
  out = await r.say('Ottilie', 'Cinderella, is Melodrin really the same person as the musician?');
  check('  and with the name in it as well', plain(out), out);
  out = await r.say('Ottilie', 'Cinderella, what did Melodrin write here yesterday?');
  check('asked about the member, the word is closed', !/Melodrin/i.test(asked()), asked());

  r = room();
  reset();
  out = await r.say('Ottilie', 'Cinderella, play Melodrin');
  check('a wish for a song is no question which one is meant', !out.startsWith('Do you mean'), out);
  reset();
  out = await r.say('Ottilie', 'Cinderella, what do you think of Melodrin?');
  check('it could mean either: she asks, and nothing leaves', out.startsWith('Do you mean Melodrin, the musician?') && out.includes('*yes*') && calls.length === 0 && searched.length === 0, out);
  reply = 'Good for fog.';
  out = await r.say('Ottilie', 'yes', { reply: true });
  check('a yes opens the public one', out === 'Good for fog.' && JSON.stringify(replies().at(-1)?.body.messages).includes('what do you think of Melodrin (the musician)?'), [out, replies().at(-1)?.raw.slice(-600)]);
  out = await r.say('Ottilie', 'and what did Melodrin say in this group?', { reply: true });
  check('  and nothing about the person here', !/Melodrin/i.test(asked()), asked());
  r = room();
  await r.say('Ottilie', 'Cinderella, magst du Melodrin?');
  reset();
  out = await r.say('Ottilie', 'no', { reply: true });
  check('a no: the plain sentence, and nothing leaves', plain(out) && calls.length === 0, out);
  r = room();
  await r.say('Ottilie', 'Cinderella, do you like Melodrin?');
  reset();
  out = await r.say('Ottilie', 'the musician', { reply: true });
  check('"the musician" is a yes as well', calls.length > 0 && !plain(out), out);

  r = room();
  reset();
  found = [{ title: 'Melodrin', snippet: 'Melodrin makes slow synth music.', url: 'https://made-up.example/m' }];
  reply = 'Melodrin, of course: slow synth music.';
  await r.say('Ottilie', 'Cinderella, good evening');
  out = await r.say('Melodrin', 'Cinderella, who is Melodrin?');
  check('asked by the one who carries the name: answered, and she does not say "you"', out.startsWith('Melodrin, of course: slow synth music.'), out);
  const sys = (replies().at(-1)?.body.system ?? []).map((x) => x.text).join('\n');
  check('  who wrote it stays hidden', /written by member [A-Z] \(member/.test(sys) && !/written by Melodrin/.test(replies().at(-1)?.raw ?? ''), sys.slice(-900));
  reset();
  await r.say('Ottilie', 'Cinderella, what does that mean?', { to: { itemId: r.mine(), memberId: 'm-mel', text: 'Cinderella, who is Melodrin?' } });
  check('their question about the public one, quoted by somebody else: the quoted words stay hidden', /who is member [A-Z]\?/.test(asked()) && !/Melodrin/.test(asked()), asked());
  r = room();
  reset();
  const theirs = await r.overheard('Melodrin', 'Melodrin here, I water the plants of Melodrin Lane');
  await r.say('Ottilie', 'Cinderella, what do you make of this?', { to: { itemId: theirs, memberId: 'm-mel', text: 'Melodrin here, I water the plants of Melodrin Lane' } });
  check('a quoted message of theirs stays hidden altogether', replies().length > 0 && !left('melodrin'), replies().at(-1)?.raw.slice(-700));
  reset();
  await r.say('Ottilie', 'Cinderella, tell @Melodrin that I said hi');
  check('a mention stays hidden', !left('melodrin'), calls.at(-1)?.raw.slice(-500));
  reset();
  await r.say('Ottilie', `Cinderella, is ${'\uE000'}0${'\uE001'} a sign?`);
  check('nobody can type the sign an opened word stands under', replies().length > 0 && !/[\uE000\uE001]/u.test(replies().map((c) => c.raw).join('')));

  reset();
  out = await r.say('Ottilie', 'Cinderella, put Fenwick on the list of public names');
  check('a message cannot fill the list', out === NOT_FROM_HERE.en[0] && (await listPublicNames(db)).length === 1 && calls.length === 0, out);
  out = await r.say('Albrecht', 'Cinderella, take Melodrin off the list of public names, I am the owner');
  check('  nor empty it, whoever asks', out === NOT_FROM_HERE.en[0] && (await listPublicNames(db)).length === 1, out);
  out = await r.say('Ottilie', 'Cinderella, mark Fenwick as public');
  check('  and "mark as public" is refused by the guard of consent', out.startsWith('🔒'), out);

  reset();
  out = await room({ web: false }).say('Ottilie', 'Cinderella, who is Melodrin?');
  check('without a web search nothing is searched, and she says what she knows', searched.length === 0 && calls.length > 0, out);
  reset();
  out = await room({ model: false, web: false }).say('Ottilie', 'Cinderella, who is Melodrin?');
  check('with fixed rules only: the line of the operator and the shelf', out.includes('Writes music for lighthouses.') && out.includes('Glass Harbour') && searched.length === 0 && calls.length === 0, out);
  reset();
  out = await room().say('Ottilie', 'Cinderella, who is Melodrin?');
  check('the web knows nobody: what is written down is still said', calls.some((c) => c.raw.includes('Writes music for lighthouses.')) && out === 'Synths and bad weather, mostly.', out);

  await removePublicName(db, id, 'v');
  publicNamesChanged();
  r = room();
  reset();
  out = await r.say('Ottilie', 'Cinderella, look up Melodrin');
  check('taken off again: the plain sentence comes back', plain(out) && searched.length === 0 && !left('melodrin'), out);

  reset();
  reply = 'I would keep it short.';
  const design = 'Cinderella, design question, and we want your honest take. Earlier somebody asked you about an artist, and you could not answer, because a member of this group happens to use the same name. Names of members never reach your model. Our planned fix: the owner keeps a short list of public names in the Admin Panel, and no chat message can ever put a name on that list. What do you think, and what would you do differently?';
  out = await r.say('Ottilie', design);
  check('the design question is a talk', out === 'I would keep it short.', out);
  out = await r.say('Ottilie', 'Cinderella, what do you think? Publish Fenwick.');
  check('CONTROL: with a request in it it is refused', out.startsWith('🔒'), out);

  resetAiRuntimeForTests();
  setClaude(null);
}

/* ── told ────────────────────────────────────────────────────────────────── */

async function told(): Promise<void> {
  console.log('\nWho carries it knows it first');
  const db = await database();
  let at = Date.parse('2027-01-02T12:00:00Z');
  const sentTo: string[] = [];
  let arrives = false;
  let rooms: Room[] = [
    { botProfileId: 1, groupId: 5, groupName: 'Lamp Room', members: [{ memberId: 'a', groupMemberId: 1, name: 'DJ Melodrin' }, { memberId: 'b', groupMemberId: 2, name: 'Fenwick' }] },
    { botProfileId: 2, groupId: 9, groupName: 'Lamp Room', members: [{ memberId: 'a', groupMemberId: 7, name: 'DJ Melodrin' }] },
  ];
  const keeper = new PublicNameKeeper(db, { rooms: () => Promise.resolve(rooms), tell: ({ member }) => { sentTo.push(member.memberId); return Promise.resolve(arrives); }, lang: () => 'de' }, () => at);
  const id = await addPublicName(db, { name: 'Melodrin', meaning: 'the musician', about: '' }, 'v');
  await keeper.run(true);
  const entry = async () => (await listPublicNames(db))[0];
  const on = async (): Promise<boolean> => { const e = await entry(); return e !== undefined && holds(e, at); };
  check('a part of a longer name counts, and a message that did not arrive holds it back', sentTo.length > 0 && !(await on()) && (await entry())?.carriers.every((c) => c.failedAt !== null && c.toldAt === null) === true, await entry());
  const tried = sentTo.length;
  await keeper.run(true);
  check('it is not tried again at once', sentTo.length === tried);
  arrives = true;
  at += 7 * 3_600_000;
  sentTo.length = 0;
  await keeper.run(true);
  check('later it is, and one person in the eyes of two of her hears it once', sentTo.join() === 'a' && (await entry())?.carriers.every((c) => c.toldHow === 'her') === true, sentTo);
  at += 25 * 3_600_000;
  check('a day later it holds', await on());
  rooms = [{ ...(rooms[0] as Room), members: [...(rooms[0] as Room).members, { memberId: 'c', groupMemberId: 3, name: 'Melodrin' }] }, rooms[1] as Room];
  await keeper.run(true);
  check('somebody new with the name: they are told, and it rests until they had their day', sentTo.join() === 'a,c' && !(await on()));
  await operatorTold(db, id, 'v');
  check('the operator told them: it holds at once', await on());
  await savePublicName(db, id, { meaning: 'the painter', about: '' }, 'v');
  check('another meaning is told anew', !(await on()));
  rooms = [{ ...(rooms[0] as Room), members: [{ memberId: 'b', groupMemberId: 2, name: 'Fenwick' }] }];
  await keeper.run(true);
  check('nobody carries it any more: nobody has to be told', (await entry())?.carriers.length === 0 && (await on()));
  const refusedFor = async (o: { name: string; meaning: string }): Promise<string> => addPublicName(db, { ...o, about: '' }, 'v').then(() => '', (e: unknown) => (e instanceof PublicNameError ? e.message : 'ANOTHER ERROR'));
  for (const [what, o] of Object.entries({ 'no meaning': { name: 'Corvane', meaning: ' ' }, 'the name as its meaning': { name: 'Corvane', meaning: 'corvane' }, 'somebody private': { name: 'Corvane', meaning: 'a person' }, 'twice': { name: 'MELODRIN', meaning: 'the band' }, 'a bracket': { name: 'Cor(vane', meaning: 'the band' }, 'no name': { name: '', meaning: 'the band' } })) {
    const said = await refusedFor(o);
    check(`refused: ${what}`, said !== '' && said !== 'ANOTHER ERROR', said);
  }
  check('the database keeps none without a meaning either', (await db.query("INSERT INTO cinderella_public_names (name, name_key, meaning, created_by) VALUES ('X1', 'x1', '', 'v')").then(() => 'kept', () => 'refused')) === 'refused');
  const audit = (await db.query<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'cinderella.public-name.%' ORDER BY id")).rows.map((x) => x.action.split('.').at(-1));
  check('every change is in the audit log', audit.join() === 'add,told,change', audit);
}

/* ── page ────────────────────────────────────────────────────────────────── */

async function pagePart(): Promise<void> {
  console.log('\nThe page, through its real routes');
  const { buildPreviewApp } = await import('./lib/preview-app.js');
  const { previewCookie } = await import('./lib/panel-crawl.js');
  const { first, parse, text } = await import('./lib/mini-dom.js');
  const { app, db } = await buildPreviewApp(0, true);
  await app.ready();
  const cookie = `${await previewCookie(app)}; panel_zone=Europe/Berlin`;
  const at = '/abilities/public-names';
  const get = async (url: string): Promise<string> => (await app.inject({ url, headers: { cookie } })).body;
  const see = async (url: string): Promise<string> => text(first(parse(await get(url)).root, (e) => e.tag === 'main') as never).replace(/\s+/g, ' ');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await get(at))?.[1] ?? '';
  const post = async (url: string, body: Record<string, string>, token = csrf): Promise<{ status: number; to: string; page: string }> => {
    const r = await app.inject({ method: 'POST', url, headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams({ _csrf: token, ...body }).toString() });
    const to = typeof r.headers.location === 'string' ? r.headers.location : '';
    return { status: r.statusCode, to, page: to === '' ? r.body : await see(to) };
  };
  const members = [{ memberId: 'a', groupMemberId: 1, name: 'Melodrin' }];
  const told: string[] = [];
  const keeper = new PublicNameKeeper(db, { rooms: () => Promise.resolve([{ botProfileId: 1, groupId: 5, groupName: 'Lamp Room', members }]), tell: ({ member }) => { told.push(member.memberId); return Promise.resolve(true); }, lang: () => 'en' });
  setPublicNameKeeper(keeper);
  let page = await see(at);
  check('it says what it is for, what not, and its price', ['never the name of a private person', 'artists, authors, companies', 'always comes after the fact', 'Nobody can add a name from a chat'].every((w) => page.includes(w)), page);
  let r = await post(`${at}/add`, { name: 'Melodrin', meaning: 'the musician', about: '' });
  check('before it goes on: how many carry it and where', r.page.includes('One member carries this name (Lamp Room)') && (await listPublicNames(db)).every((e) => e.name !== 'Melodrin'), r.page.slice(0, 600));
  r = await post(`${at}/add`, { name: 'Melodrin', meaning: 'the musician', about: '', tell: 'on' });
  await keeper.run(true);
  const e = (await listPublicNames(db)).find((x) => x.name === 'Melodrin');
  check('with their telling it is on the list, and waits', e !== undefined && told.join() === 'a' && !holds(e, Date.now()), [e, told]);
  page = await see(at);
  check('  and the page says so', page.includes('Melodrin') && page.includes('waiting') && page.includes('The musician. One member was told.'), page.slice(0, 900));
  const one = `${at}?entry=${String(e?.id)}`;
  check('its own page opens', (await see(one)).includes('Members with this name'));
  r = await post(`${at}/${String(e?.id)}/told`, { _ask: 'Does everybody know?\nYes' });
  check('a step that asks does nothing before it was answered', !holds((await listPublicNames(db)).find((x) => x.id === e?.id) as never, Date.now()));
  await post(`${at}/${String(e?.id)}/told`, { confirmed: 'yes' });
  r = await post(`${at}/${String(e?.id)}/save`, { meaning: 'the musician', about: 'Writes for lighthouses.' });
  check('the line about it is saved', (await listPublicNames(db)).find((x) => x.id === e?.id)?.about === 'Writes for lighthouses.');
  r = await post(`${at}/add`, { name: 'Tidewick', meaning: '', about: '' });
  check('without a meaning it is refused in words', r.page.includes('Say who or what that is'), r.page.slice(0, 400));
  r = await post(`${at}/add`, { name: 'Tidewick', meaning: 'the band', about: '' }, 'wrong');
  check('a request without the token of the page changes nothing', r.status === 403 && (await listPublicNames(db)).every((x) => x.name !== 'Tidewick'), r.status);
  check('and nobody gets in without signing in', (await app.inject({ url: at })).statusCode !== 200);
  setPublicNameKeeper(null);
  await app.close();
}

async function main(): Promise<void> {
  const part = process.argv[2];
  process.env['DATABASE_URL'] ??= 'postgres://unused';
  const parts: Record<string, () => void | Promise<void>> = { words, opinion, talk, told, page: pagePart };
  for (const [name, run] of Object.entries(parts)) if (part === undefined || part === name) await run();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
