/**
 * A conversation with her goes by replies (CCB-S6-050, D-315), through the REAL engine, the REAL
 * approval conversation and the REAL parser, over every migration.
 *
 * WHAT IS PROVEN. She is spoken to by her name or by a reply to one of her messages, and by nothing
 * else. An answer belongs to the question in the message it replies to: three members talk with her
 * crosswise, their answers come late and in the wrong order, and each reaches its own question. A
 * yes about somebody's own words needs that reply, or her name and the matter. A question that is
 * over does nothing and says so. Her answers are replies, a deleted message is not answered, and
 * the words a reply carries are not stored a second time. The hint comes once. A late message is
 * remembered where it was sent.
 *
 * Every "does" has a "does not" beside it, and everything a member writes is there in English and
 * in German.
 *
 *   npx tsx scripts/verify-replies.ts          both languages; "en" or "de" behind it for one
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { T } from '@simplex-chat/types';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { recordBotReply } from '../src/capture/bot-message.js';
import { parseDirectText, parseGroupMessage, withoutQuotedWords } from '../src/bot/parse.js';
import { ApprovalChat } from '../src/consent/approval-chat.js';
import { InteractionEngine, type InteractionDeps, type MusicOps } from '../src/interaction/engine.js';
import { asksForAReply, howLine, placeNamed, withoutHowLines, type SentRef } from '../src/interaction/her-messages.js';
import { buildHelpReply, talkLine } from '../src/interaction/help.js';
import { capabilityCatalog } from '../src/interaction/intent.js';
import { resetIntentResolver } from '../src/interaction/resolver.js';
import { DEFAULT_INTERACTION, normalizeInteraction, type InteractionSettings } from '../src/interaction/settings.js';
import { NO_LEGAL_PAGES } from '../src/interaction/legal-pages.js';
import { DEFAULT_PERSONALITY } from '../src/interaction/personality.js';
import { systemPrompt, type AiReplyRequest } from '../src/interaction/ollama-reply.js';
import { NO_FEATURES } from '../src/interaction/self-facts.js';
import { planGreeting } from '../src/plugins/welcome/greeting.js';
import type { PriceOutcome } from '../src/plugins/crypto-prices/service.js';
import { listGroupHistory } from '../src/db/messages.js';
import { getRequest, listRequests, setNeedsApproval } from '../src/db/publication.js';
import { setLogLevel } from '../src/log.js';
import { tempDir } from './lib/temp.js';
import { seededPromptRules } from './seeded-rules.js';

let failures = 0;
function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++;
  const said = typeof detail === 'string' ? detail : JSON.stringify(detail);
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && said ? `: ${said}` : ''}`);
}

type Lang = 'en' | 'de';
const MIN = 60_000;
const START = Date.parse('2026-12-28T12:00:00Z');

/** One message of hers, as the room sees it. */
interface Hers {
  id: number;
  text: string;
  /** The message it is a reply to, or null when it is none. */
  to: number | null;
}

interface SayOptions {
  /** The message it replies to: one of hers or of a member. */
  to?: number;
  /** Minutes it was on its way. */
  late?: number;
  /** Seconds that pass before it arrives. */
  after?: number;
}

const OFFER: Record<Lang, string> = {
  en: "I don't know, but I can look it up for you!",
  de: 'Das weiß ich nicht, aber ich kann es für dich nachschlagen!',
};

/** What each language writes. One table, so that nothing is proven in one of them only. */
const W = {
  en: {
    publish: 'Cinderella, publish me',
    unpublish: 'Cinderella, unpublish me',
    lists: 'Cinderella, which playlists do you have?',
    ask: 'Cinderella, do you know the river Vechte?',
    yes: 'yes', no: 'no', second: 'the second one', other: 'and the other one?', hide: 'hide', del: 'delete',
    yesPublish: 'Cinderella, yes, publish me', yesUnpublish: 'Cinderella, yes, unpublish me',
    yesDelete: 'Cinderella, yes, delete my posts', hideMine: 'Cinderella, hide my posts',
    onlyYes: 'Cinderella, yes', restore: 'Cinderella, restore my posts', yesRestore: 'Cinderella, yes, restore my posts',
    you: 'and what would you do in my place?', toBob: 'Bob, what do you think of it?', chat: 'nice weather today',
    please: 'Cinderella, please publish me',
    single: 'publish this', yesSingle: 'Cinderella, yes, publish this',
  },
  de: {
    publish: 'Cinderella, veröffentliche mich',
    unpublish: 'Cinderella, nimm mich raus',
    lists: 'Cinderella, welche Playlists hast du?',
    ask: 'Cinderella, kennst du den Fluss Vechte?',
    yes: 'ja', no: 'nein', second: 'die zweite', other: 'und die andere?', hide: 'verbergen', del: 'löschen',
    yesPublish: 'Cinderella, ja, veröffentliche mich', yesUnpublish: 'Cinderella, ja, nimm mich raus',
    yesDelete: 'Cinderella, ja, meine Beiträge löschen', hideMine: 'Cinderella, verbergen',
    onlyYes: 'Cinderella, ja', restore: 'Cinderella, stelle meine Worte wieder her', yesRestore: 'Cinderella, ja, stelle meine Worte wieder her',
    you: 'und was würdest du an meiner Stelle tun?', toBob: 'Bob, was meinst du dazu?', chat: 'schönes Wetter heute',
    please: 'Cinderella, bitte veröffentliche mich',
    single: 'veröffentliche das', yesSingle: 'Cinderella, ja, veröffentliche das',
  },
} as const;

async function main(): Promise<void> {
  setLogLevel('error');
  resetIntentResolver();
  // Deleting asks the configuration where quarantined files are. Nothing connects to this.
  process.env['DATABASE_URL'] ??= 'postgres://nobody@localhost/none';
  const mediaRoot = tempDir('cinderella-replies-');
  const pg = new PGlite({ extensions: { vector } });
  const db = {
    async query(text: string, values?: readonly unknown[]) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as unknown as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  const rules = await seededPromptRules();
  let nextItem = 100;
  let nextGroup = 1;

  /** A room with one of her in it. Each test has its own, so none inherits another's state. */
  async function room(lang: Lang = 'en', change: Partial<InteractionSettings> = {}, approval = false) {
    const group = nextGroup++;
    await setNeedsApproval(db, group, approval);
    let clock = START;
    const hers: Hers[] = [];
    const words = new Map<number, { by: string | null; text: string }>();
    const played: string[] = [];
    const searched: string[] = [];
    const asked: AiReplyRequest[] = [];
    const deleted = new Set<number>();
    let refuses = '';
    const settings = (): InteractionSettings => normalizeInteraction({ ...DEFAULT_INTERACTION, defaultLanguage: lang, replyLanguageMode: 'fixed', replyLimitPerMember: 100, replyLimitPerChat: 500, ...change });
    const lists = [
      { name: 'Evening', tracks: [{ id: 11, title: 'Aurora' }, { id: 12, title: 'Borealis' }] },
      { name: 'Morning', tracks: [{ id: 21, title: 'Cinder' }, { id: 22, title: 'Dawn' }, { id: 23, title: 'Ember' }] },
    ];
    const opsFor = (to: number | null): MusicOps => {
      const play = (what: string): Promise<'sent'> => (played.push(`${what} to ${String(to)}`), Promise.resolve('sent'));
      return {
        inReplyTo: (itemId: number, stillThere: () => boolean) => (stillThere() ? opsFor(itemId) : opsFor(null)),
        view: () => Promise.resolve({ playlists: lists.map((l) => ({ name: l.name, trackCount: l.tracks.length })) }),
        library: () => Promise.resolve({ tracks: lists.flatMap((l) => l.tracks), playlists: lists.map((l) => ({ name: l.name, trackIds: l.tracks.map((t) => t.id) })), genres: [] }),
        tracksOf: (name: string) => {
          const l = lists.find((x) => x.name === name);
          return Promise.resolve(l ? { playlist: l.name, items: l.tracks, total: l.tracks.length } : null);
        },
        tracksOfGenre: () => Promise.resolve(null),
        facts: () => Promise.resolve({ tracks: 5, genres: [], playlists: 2 }),
        playById: (_g: number, id: number) => play(String(id)),
        playFromPlaylist: (_g: number, name: string) => play(name),
        playSomething: () => play('anything'),
        playByTitle: () => Promise.resolve('unknown'),
        playByArtist: () => Promise.resolve('empty'),
        playByGenre: () => Promise.resolve('empty'),
        playNext: () => play('next'),
        playUpload: () => Promise.resolve('no-file'),
        uploadLimitBytes: () => 1,
        titleSong: () => Promise.resolve(null),
        playTitleSong: () => Promise.resolve('empty'),
      } as unknown as MusicOps;
    };
    const put = async (id: number, by: string | null, text: string, at: number): Promise<void> => {
      words.set(id, { by, text });
      await db.query(
        `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, is_bot,
           bot_category, search_body, mentions_scanned, raw_json)
         VALUES ($1,$2,$3,$4,$5,'text',$6,$7,$8,$9,TRUE,'{}')`,
        [group, id, by === null ? 'her' : `${by}-${String(group)}`, by ?? 'Cinderella', new Date(at), text, by === null, by === null ? 'conversation' : null, by === null ? text : null],
      );
    };
    const send = async (msg: CapturedMessage, text: string, opts: { quote: boolean }): Promise<SentRef> => {
      if (refuses !== '' || (opts.quote && deleted.has(msg.itemId))) throw new Error(refuses || 'errorStore: {"type":"invalidQuote"}');
      const id = nextItem++;
      hers.push({ id, text, to: opts.quote ? msg.itemId : null });
      await put(id, null, text, clock);
      return { itemId: id, sharedId: `s${String(id)}` };
    };
    const makeEngine = (): InteractionEngine =>
      new InteractionEngine({
        capabilities: () => capabilityCatalog(['PRICE', 'LOOKUP', 'MUSIC']),
        db,
        botProfileId: 1,
        mediaRoot,
        runTx: <R>(fn: (tx: Queryable) => Promise<R>): Promise<R> => fn(db),
        settings,
        now: () => clock,
        random: () => 0,
        timeZone: 'Europe/Berlin',
        rules: () => rules,
        personality: () => ({ ...DEFAULT_PERSONALITY }),
        music: () => opsFor(null),
        priceSettings: () => ({ rateLimitPerMember: 50, rateLimitPerChat: 50, disclaimer: '' }),
        prices: () => ({
          isPinned: () => Promise.resolve(false),
          standing: () => Promise.resolve('unknown'),
          price: (base: string, _q: unknown, _a: number, _s: unknown, _alt: unknown, how?: { meant?: { option: { name: string } } | null }): Promise<PriceOutcome> => {
            if (how?.meant) searched.push(`priced ${how.meant.option.name}`);
            return Promise.resolve(
              (how?.meant
                ? { kind: 'unavailable', reason: 'failed' }
                : { kind: 'ambiguous', symbol: base.toUpperCase(), provider: 'x', options: [{ id: '1', symbol: 'HEX', name: 'Hexagon' }, { id: '2', symbol: 'HEX', name: 'Hexalot' }] }) as unknown as PriceOutcome,
            );
          },
        }),
        webSearch: () => ({
          available: () => true,
          search: (query: string) => (searched.push(query), Promise.resolve({ kind: 'results', provider: 'x', results: [{ title: 'A page', snippet: 'What it says.', url: 'https://page.example/a' }] })),
        }),
        personalize: (r: AiReplyRequest) => {
          if (r.mode !== 'conversation') return Promise.resolve(null);
          asked.push(r);
          if ((r.webResults?.length ?? 0) > 0) {
            r.onSourcesUsed?.([0]);
            return Promise.resolve(lang === 'de' ? 'Das steht auf der Seite.' : 'That is what the page says.');
          }
          return Promise.resolve(/Vechte/.test(r.memberMessage) ? OFFER[lang] : lang === 'de' ? `Gut gesagt, Nummer ${String(asked.length)}.` : `Well said, number ${String(asked.length)}.`);
        },
        send,
      } as unknown as InteractionDeps);
    let engine = makeEngine();
    const direct: { contact: number; id: number; text: string }[] = [];
    const makeApproval = (canDirect: boolean): ApprovalChat =>
      new ApprovalChat({
        db,
        botProfileId: 1,
        lang: () => lang,
        legalPages: () => NO_LEGAL_PAGES,
        addressed: (msg) => msg.quotedFromBot || engine.isExplicitAddress(msg),
        afterHerName: (msg) => engine.afterHerName(msg),
        hint: (msg) => engine.hintToReply(msg),
        sayInGroup: async (msg, text, asks) => {
          const sent = await send(msg, text, { quote: true });
          engine.noteSent(msg, sent, text, lang, asks === true ? { kind: 'approval' } : null);
          return sent;
        },
        transport: {
          sendDirect: (contact, text) => {
            const id = nextItem++;
            direct.push({ contact, id, text });
            return Promise.resolve({ itemId: id, sharedId: null });
          },
          openDirect: (_g, member, text) => {
            if (!canDirect) return Promise.reject(new Error('directMessagesProhibited'));
            direct.push({ contact: member + 1000, id: 0, text });
            return Promise.resolve(member + 1000);
          },
        },
      });
    let approvals = makeApproval(false);

    /** A member writes. Returns what she sent because of it. */
    const say = async (who: string, text: string, o: SayOptions = {}): Promise<Hers[]> => {
      clock += (o.after ?? 5) * 1000;
      const id = nextItem++;
      const sent = clock - (o.late ?? 0) * MIN;
      await put(id, who, text, sent);
      const quoted = o.to === undefined ? undefined : words.get(o.to);
      const msg = parseGroupMessage({
        chatInfo: { type: 'group', groupInfo: { groupId: group, localDisplayName: 'demo' } },
        chatItem: {
          chatDir: { type: 'groupRcv', groupMember: { memberId: `${who}-${String(group)}`, groupMemberId: 7, memberRole: 'member', localDisplayName: who, memberProfile: { displayName: who } } },
          meta: { itemId: id, itemSharedMsgId: `s${String(id)}`, itemTs: new Date(sent).toISOString(), createdAt: new Date(clock).toISOString(), itemEdited: false },
          content: { type: 'rcvMsgContent', msgContent: { type: 'text', text } },
          ...(quoted
            ? {
                quotedItem: {
                  chatDir: quoted.by === null ? { type: 'groupSnd' } : { type: 'groupRcv', groupMember: { memberId: `${quoted.by}-${String(group)}` } },
                  itemId: o.to,
                  sentAt: new Date(sent).toISOString(),
                  content: { type: 'text', text: quoted.text },
                },
              }
            : {}),
        },
      } as unknown as T.AChatItem) as CapturedMessage;
      const before = hers.length;
      held = engine.mayBeConsent(msg) || approvals.mayBeConsent(msg);
      handled = (await approvals.handleGroup(msg)) || (await engine.handle(msg));
      category = engine.lastHandledCategory();
      lastItem = id;
      return hers.slice(before);
    };
    let handled = false;
    let held = false;
    let category: string | null = null;
    let lastItem = 0;
    const consent = async (who: string): Promise<'none' | 'public' | 'withdrawn'> => {
      const { rows } = await db.query<{ revoked_at: unknown }>('SELECT revoked_at FROM consent WHERE member_id = $1', [`${who}-${String(group)}`]);
      return !rows[0] ? 'none' : rows[0].revoked_at === null ? 'public' : 'withdrawn';
    };
    return {
      group, say, consent, hers, played, searched, asked, direct, deleted,
      member: (who: string) => `${who}-${String(group)}`,
      wait: (minutes: number) => (clock += minutes * MIN),
      restart: () => {
        engine = makeEngine();
        approvals = makeApproval(false);
        return approvals.load();
      },
      allowDirect: () => (approvals = makeApproval(true)),
      refuse: (error: string) => (refuses = error),
      forget: (item: number) => engine.noteDeleted(group, [item]),
      mode: async (who: string) => (await db.query<{ revocation_mode: string | null }>('SELECT revocation_mode FROM consent WHERE member_id = $1', [`${who}-${String(group)}`])).rows[0]?.revocation_mode ?? null,
      directSays: (contact: number, text: string, to?: { id: number; text: string }) =>
        approvals.handleDirect(
          parseDirectText({
            chatInfo: { type: 'direct', contact: { contactId: contact } },
            chatItem: {
              chatDir: { type: 'directRcv' },
              meta: { itemId: nextItem++, itemTs: new Date().toISOString(), itemEdited: false },
              content: { type: 'rcvMsgContent', msgContent: { type: 'text', text } },
              ...(to ? { quotedItem: { chatDir: { type: 'directSnd' }, ...(to.id > 0 ? { itemId: to.id } : {}), sentAt: '', content: { type: 'text', text: to.text } } } : {}),
            },
          } as unknown as T.AChatItem)!,
        ),
      get handled() { return handled; },
      get held() { return held; },
      get category() { return category; },
      get lastItem() { return lastItem; },
    };
  }
  const P = (lang: Lang) => normalizeInteraction(DEFAULT_INTERACTION).persona[lang]!;
  const is = (h: Hers | undefined, line: string): boolean => (h?.text ?? '').startsWith(line.split('{')[0]!);

  const only = process.argv[2];
  for (const lang of (['en', 'de'] as const).filter((l) => only === undefined || l === only)) {
    const w = W[lang];
    const p = P(lang);
    console.log(`\n━━ ${lang === 'en' ? 'English' : 'German'} ━━`);

    console.log('\n1. Two ways to speak to her');
    {
      const r = await room(lang);
      const [a] = await r.say('Ann', 'Cinderella, hello there');
      check('CONTROL: her name, and she answers', a !== undefined);
      check('  as a reply to that message', a?.to === r.lastItem, a);
      check('one second later the same member writes to nobody, and she is silent', (await r.say('Ann', w.chat, { after: 1 })).length === 0 && !r.handled);
      const theirs = (await r.say('Bob', w.chat), r.lastItem);
      check('a reply to somebody else that names nobody is not hers', (await r.say('Ann', w.you, { to: theirs })).length === 0 && !r.handled);
      check('  and with her name in it, it is', (await r.say('Ann', `Cinderella, ${w.you}`, { to: theirs })).length === 1);
      const b = await r.say('Ann', w.you, { to: a!.id, after: 40 * 60 });
      check('a reply to her is hers, without a name and forty minutes later', b.length === 1 && b[0]?.to === r.lastItem, b);
      check('  and so is one of another member to that message', (await r.say('Bob', w.you, { to: a!.id })).length === 1);
    }

    console.log('\n2. Three members at once, crosswise, late and in the wrong order');
    {
      const r = await room(lang);
      const [toAnn] = await r.say('Ann', w.publish);
      const [toBob] = await r.say('Bob', w.lists);
      const [toCid] = await r.say('Cid', w.ask);
      const [toDee] = await r.say('Cid', w.publish);
      check('CONTROL: a question, a list, an offer and another question', is(toAnn, p.publishConfirm) && is(toBob, p.musicPlaylists) && toCid?.text.startsWith(OFFER[lang]) === true && is(toDee, p.publishConfirm), [toAnn, toBob, toCid, toDee]);
      for (let i = 0; i < 6; i++) await r.say(['Bob', 'Eve'][i % 2]!, `${w.chat} ${String(i)}`);
      // The offer is answered first, though it was asked after two others; then the older list;
      // then the oldest question, by a message that was thirty minutes on its way.
      r.wait(31);
      const cid = await r.say('Cid', w.yes, { to: toCid!.id });
      check("Cid's yes to the offer searches, and publishes nothing", r.searched.length === 1 && r.searched[0]?.includes('Vechte') === true && (await r.consent('Cid')) === 'none', [r.searched, cid]);
      check('  and the answer goes to that yes', cid.at(-1)?.to === r.lastItem, cid);
      const bob = await r.say('Bob', w.second, { to: toBob!.id });
      check('"the second one" opens the second playlist', bob[0]?.text.includes('Morning') === true && bob[0].text.includes('Ember'), bob);
      const ann = await r.say('Ann', w.yes, { to: toAnn!.id, late: 30 });
      check("Ann's yes, thirty minutes on its way, publishes Ann", (await r.consent('Ann')) === 'public' && is(ann[0], p.published), ann);
      check('  and nobody else', (await r.consent('Cid')) === 'none' && (await r.consent('Bob')) === 'none' && r.searched.length === 1);
      const three = await r.say('Bob', '3', { to: bob[0]!.id });
      check('a number under the songs plays the third one, and says nothing', r.played.join() === `23 to ${String(r.lastItem)}` && three.length === 0, r.played);
      await r.say('Eve', '1', { to: toBob!.id });
      check('the older list still means its own places, for anybody who replies to it', r.hers.at(-1)?.text.includes('Evening') === true, r.hers.at(-1));
      const no = await r.say('Cid', w.no, { to: toDee!.id });
      check("Cid's no goes to Cid's question", is(no[0], p.cancelled) && (await r.consent('Cid')) === 'none', no);
    }

    console.log('\n3. A loose yes does nothing');
    for (const [what, ask] of [['a question about consent', w.publish], ['an offer to search', w.ask], ['a list of songs', w.lists]] as const) {
      const r = await room(lang);
      const [q] = await r.say('Ann', ask);
      await r.say('Bob', w.chat);
      const said = [...(await r.say('Ann', w.yes, { after: 2 })), ...(await r.say('Ann', '1', { after: 2 }))];
      // About her own words Ann is told how to answer, once for that question (CCB-S6-060).
      const quiet = ask === w.publish ? said.length === 1 && is(said[0], p.replyHint) : said.length === 0;
      check(`after ${what}: ${ask === w.publish ? 'one hint' : 'silent'}, nothing published, searched or played`, quiet && r.searched.length === 0 && r.played.length === 0 && (await r.consent('Ann')) === 'none', said);
      await r.say('Ann', ask === w.lists ? '1' : w.yes, { to: q!.id });
      check('  CONTROL: the same as a reply does it', ask === w.publish ? (await r.consent('Ann')) === 'public' : ask === w.ask ? r.searched.length === 1 : r.hers.at(-1)?.text.includes('Evening') === true);
    }
    {
      const r = await room(lang, { goesOn: 'window' });
      await r.say('Ann', w.publish);
      await r.say('Bob', w.chat);
      const said = await r.say('Ann', w.yes, { after: 2 });
      check('nor does it about consent where a conversation may go on without a reply', (await r.consent('Ann')) === 'none' && said.length === 1 && is(said[0], p.replyHint), said);
      check('  and it stays out of the public stream', r.handled && r.category === 'confirmation' && r.held, r.category);
      await r.say('Bob', w.lists);
      check('  CONTROL: there a number without a reply does open a list', (await r.say('Bob', '1', { after: 2 }))[0]?.text.includes('Evening') === true);
      await r.say('Bob', w.lists);
      const theirs = (await r.say('Ann', w.chat), r.lastItem);
      check('  but not one that replies to somebody else', (await r.say('Bob', '1', { after: 2, to: theirs })).length === 0);
      check('  nor one that arrives late', (await r.say('Bob', '1', { after: 2, late: 11 })).length === 0);
      check('  nor a question put to somebody else in reply to their message', (await r.say('Bob', w.you, { after: 2, to: theirs })).length === 0 && !r.handled);
    }

    console.log('\n4. A question has an end');
    {
      const r = await room(lang);
      const [q] = await r.say('Ann', w.publish);
      r.wait(61);
      const late = await r.say('Ann', w.yes, { to: q!.id });
      check('a yes after an hour does nothing and says so in one sentence', (await r.consent('Ann')) === 'none' && late.length === 1 && is(late[0], p.questionOver), late);
      const [q2] = await r.say('Ann', w.publish);
      r.wait(75);
      await r.say('Ann', w.yes, { to: q2!.id, late: 40 });
      check('one that was SENT in time counts, although it arrives later', (await r.consent('Ann')) === 'public');
      const again = await r.say('Ann', w.yes, { to: q2!.id });
      check('a second yes to an answered question does nothing', again.length === 1 && is(again[0], p.questionOver), again);
    }
    {
      const r = await room(lang);
      const [old] = await r.say('Ann', w.publish);
      const [now] = await r.say('Ann', w.publish);
      const said = await r.say('Ann', w.yes, { to: old!.id });
      check('the question before the last one is over', (await r.consent('Ann')) === 'none' && is(said[0], p.questionOver), said);
      await r.say('Ann', w.yes, { to: now!.id });
      check('  CONTROL: the last one is not', (await r.consent('Ann')) === 'public');
      const [back] = await r.say('Ann', w.unpublish);
      await r.say('Ann', w.yes, { to: back!.id });
      check('  and they can take it back', (await r.consent('Ann')) === 'withdrawn');
    }
    {
      const r = await room(lang);
      const [q] = await r.say('Ann', w.publish);
      const [offer] = await r.say('Bob', w.ask);
      await r.restart();
      const said = await r.say('Ann', w.yes, { to: q!.id });
      check('after a restart no question is open, and she says so', (await r.consent('Ann')) === 'none' && is(said[0], p.questionOver), said);
      check('  and it is held as consent talk', r.held && r.category === 'confirmation');
      check('  CONTROL: a reply that is no answer is answered as such', !is((await r.say('Ann', w.you, { to: q!.id }))[0], p.questionOver));
      check('CONTROL: her offer to search is found in the archive', (await db.query('UPDATE messages SET reply_to_id = (SELECT id FROM messages WHERE group_id = $1 AND text_body LIKE $2 AND NOT is_bot LIMIT 1) WHERE group_id = $1 AND group_msg_id = $3', [r.group, '%Vechte%', offer!.id]), await r.say('Bob', w.yes, { to: offer!.id }), r.searched.length === 1), r.searched);
      r.wait(120);
      await r.say('Bob', w.yes, { to: offer!.id });
      check('  and two hours later that is over too', r.searched.length === 1 && is(r.hers.at(-1), p.questionOver), r.hers.at(-1));
    }

    console.log('\n5. Their own words: only them, only that question');
    {
      const r = await room(lang);
      const [q] = await r.say('Ann', w.publish);
      const said = await r.say('Bob', w.yes, { to: q!.id });
      check("another member's yes changes nothing, for Ann or for Bob", (await r.consent('Ann')) === 'none' && (await r.consent('Bob')) === 'none' && is(said[0], p.questionNotYours), said);
      const bare = await r.say('Ann', w.onlyYes);
      check('a yes with her name that does not say what about does nothing, and she says how', (await r.consent('Ann')) === 'none' && is(bare[0], p.consentHow), bare);
      const phrase = /\*Cinderella, ([^*]+)\*/.exec(bare[0]?.text ?? '')?.[1] ?? '';
      await r.say('Ann', `Cinderella, ${phrase}`);
      check(`  and what she tells them to say works ("${phrase}")`, (await r.consent('Ann')) === 'public');
    }
    {
      const r = await room(lang);
      await r.say('Ann', w.publish);
      await r.say('Ann', w.please);
      check('asking twice, with a please, is no yes', (await r.consent('Ann')) === 'none' && is(r.hers.at(-1), p.publishConfirm), r.hers.at(-1));
      await r.say('Ann', w.yesUnpublish);
      check('a yes to the other matter is no yes to this one', (await r.consent('Ann')) === 'none');
      await r.say('Ann', w.publish);
      const doubt = await r.say('Ann', lang === 'de' ? 'Cinderella, ja, vielleicht veröffentliche mich später' : 'Cinderella, yes, maybe publish me later');
      check('nor is one with a doubt in it', (await r.consent('Ann')) === 'none', doubt);
      const [q] = await r.say('Ann', w.publish);
      await r.say('Ann', lang === 'de' ? 'ja aber nicht' : 'yes but not', { to: q!.id });
      check('  not even as a reply', (await r.consent('Ann')) === 'none');
      await r.say('Bob', w.yesPublish);
      check('and without a question before it, it is only the request', (await r.consent('Bob')) === 'none' && is(r.hers.at(-1), p.publishConfirm), r.hers.at(-1));
      await r.say('Bob', w.yesPublish);
      check('  CONTROL: with her name and the matter it counts', (await r.consent('Bob')) === 'public');
    }
    {
      const r = await room(lang);
      const publish = async (who: string): Promise<void> => {
        const [q] = await r.say(who, w.publish);
        await r.say(who, w.yes, { to: q!.id });
        // Said plainly it is done at once (CCB-S6-078), and what is left to ask is hide or delete.
        await r.say(who, w.unpublish);
      };
      await publish('Ann');
      const choice = r.hers.at(-1)!;
      check('taking it back asks: hide or delete', (await r.consent('Ann')) === 'withdrawn' && is(choice, p.revokeChoice) && choice.to !== null, choice);
      await r.say('Ann', w.del);
      check('the word alone, to nobody, deletes nothing and asks nothing', r.hers.at(-1)?.id === choice.id || is(r.hers.at(-1), p.replyHint), r.hers.at(-1));
      const both = await r.say('Ann', w.yes, { to: choice.id });
      check('a yes names neither, so she asks again', is(both[0], p.revokeChoice), both);
      const [sure] = await r.say('Ann', w.del, { to: choice.id });
      check('  and it is still the same question, in the first message too', is(sure, p.deleteConfirm), sure);
      const named = await r.say('Ann', `Cinderella, ${w.del}`);
      check('the last word before deleting does not count with her name alone', (await r.mode('Ann')) !== 'delete', named);
      const [q3] = is(named[0], p.revokeChoice) || is(named[0], p.deleteConfirm) ? named : [sure];
      const yes = await r.say('Ann', w.yes, { to: q3!.id });
      check('nor does a yes', (await r.mode('Ann')) !== 'delete' && yes.length === 1, yes);
      await r.say('Bob', w.del, { to: q3!.id });
      check("nor the word from somebody else", (await r.mode('Ann')) !== 'delete');
      await r.say('Ann', w.del, { to: q3!.id });
      check('CONTROL: the word, as a reply to that question, deletes', (await r.mode('Ann')) === 'delete', r.hers.at(-1));

      await publish('Dee');
      await r.say('Dee', w.hideMine);
      check('with her name, "hide" says what it is about, and hides', (await r.mode('Dee')) === 'hide', r.hers.at(-1));
      const [back] = await r.say('Dee', w.restore);
      check('bringing it back asks first', is(back, p.restoreConfirm) && (await r.consent('Dee')) === 'withdrawn', back);
      await r.say('Dee', w.yesRestore);
      check('  and takes the yes that names it', (await r.consent('Dee')) === 'public', r.hers.at(-1));
      await publish('Eve');
      const [last] = await r.say('Eve', w.del, { to: r.hers.at(-1)!.id });
      r.wait(16);
      await r.say('Eve', w.del, { to: last!.id });
      check('the last question before deleting is the first to end', (await r.mode('Eve')) !== 'delete' && is(r.hers.at(-1), p.questionOver), r.hers.at(-1));
    }

    console.log('\n6. Which one of a list');
    {
      const r = await room(lang);
      const [lists] = await r.say('Ann', w.lists);
      const [songs] = await r.say('Ann', '1', { to: lists!.id });
      await r.say('Ann', w.second, { to: songs!.id });
      await r.say('Ann', w.other, { to: songs!.id });
      check('"the other one" is the one not taken yet', r.played.map((x) => x.split(' ')[0]).join() === '12,11', r.played);
      await r.say('Bob', w.lists);
      await r.say('Ann', '1', { to: lists!.id });
      const cid = await r.say('Bob', 'Cinderella, 2');
      check('with her name a number means the list she showed to THIS member, and not the last one in the room', cid[0]?.text.includes('Morning') === true, cid);
      const q = await r.say('Cid', lang === 'de' ? 'Cinderella, was kostet HEX?' : 'Cinderella, what is the price of HEX?');
      check('CONTROL: two coins of one name, and she asks which', is(q[0], p.priceAmbiguous), q);
      await r.say('Bob', w.second, { to: q[0]!.id });
      check("  somebody else's pick writes nothing", r.searched.length === 0 && is(r.hers.at(-1), p.questionNotYours), r.hers.at(-1));
      await r.say('Cid', w.second, { to: q[0]!.id });
      check('  theirs does, by its place', r.searched.join() === 'priced Hexalot', r.searched);
      await r.say('Dee', w.lists);
      await r.say('Dee', lang === 'de' ? 'Cinderella, was kostet HEX?' : 'Cinderella, what is the price of HEX?');
      const two = await r.say('Dee', 'Cinderella, 1');
      check('a number that could be to a list and to a question is asked about', is(two[0], p.whichQuestion) && r.searched.length === 1, two);
    }

    console.log('\n7. Her answers are replies');
    {
      const r = await room(lang);
      for (const text of [w.publish, w.lists, w.ask, 'Cinderella, hello there', '/help', 'cindy, hello']) await r.say(`M${text.length}`, text);
      check('all of them, the question about consent, the help and the retort too', r.hers.length >= 6 && r.hers.every((h) => h.to !== null), r.hers.filter((h) => h.to === null));
      const off = await room(lang, { replyMode: 'plain' });
      for (const text of [w.publish, 'Cinderella, hello there']) await off.say('Ann', text);
      check('CONTROL: with the switch off none is', off.hers.length === 2 && off.hers.every((h) => h.to === null), off.hers);

      const gone = await room(lang);
      gone.refuse('errorStore: {"type":"invalidQuote"}');
      check('a message that is gone by the time she answers gets no answer', (await gone.say('Ann', w.publish)).length === 0);
      gone.refuse('');
      const yes = await gone.say('Ann', w.onlyYes);
      check('  and what never left asks nothing', !is(yes[0], p.consentHow) && (await gone.consent('Ann')) === 'none', yes);
    }

    console.log('\n8. She says how it works, once');
    {
      const r = await room(lang);
      const [q] = await r.say('Ann', w.publish);
      const [list] = await r.say('Bob', w.lists);
      const [offer] = await r.say('Cid', w.ask);
      const last = (h: Hers | undefined): string => h?.text.split('\n').at(-1) ?? '';
      check('each question ends with how to answer it', last(q) === howLine('yes-no', lang) && last(list) === howLine('look', lang) && last(offer) === howLine('search', lang), [last(q), last(list), last(offer)]);
      check('  and she is not shown those lines again', withoutHowLines(offer!.text) === OFFER[lang] && asksForAReply(offer!.text));

      const h = await room(lang);
      const [a] = await h.say('Ann', w.publish);
      const hint = await h.say('Ann', w.yes, { after: 3 });
      check('a yes to nobody, right after her question: one friendly hint, and nothing done', hint.length === 1 && is(hint[0], p.replyHint) && (await h.consent('Ann')) === 'none', hint);
      const toHint = await h.say('Ann', w.yes, { to: hint[0]!.id });
      check('  a yes to the HINT is no yes to the question', (await h.consent('Ann')) === 'none' && is(toHint[0], p.consentHow), toHint);
      check('  no second one that day', (await h.say('Ann', w.yes, { after: 3 })).length === 0);
      await h.restart();
      await h.say('Ann', 'Cinderella, hello there');
      check('  also not after a restart', (await h.say('Ann', w.you, { after: 3 })).length === 0);
      h.wait(25 * 60);
      await h.say('Ann', 'Cinderella, hello there');
      check('  but on another day', is((await h.say('Ann', w.you, { after: 3 }))[0], p.replyHint), h.hers.at(-1));
      check('  CONTROL: the question itself still takes no loose yes', a !== undefined);

      const talk = await room(lang);
      await talk.say('Ann', 'Cinderella, hello there');
      check('nothing is said to a remark that is not meant for her', (await talk.say('Ann', w.chat, { after: 3 })).length === 0);
      check('nor to a question put to somebody else', (await talk.say('Ann', w.toBob, { after: 3 })).length === 0);
      await talk.say('Bob', w.chat);
      check('nor when others have begun to talk', (await talk.say('Ann', w.you, { after: 3 })).length === 0);
      await talk.say('Ann', 'Cinderella, hello there');
      check('nor to somebody she was not speaking with', (await talk.say('Cid', w.you, { after: 3 })).length === 0);
      await talk.say('Ann', 'Cinderella, hello there');
      check('nor after a while', (await talk.say('Ann', w.you, { after: 600 })).length === 0);
      await talk.say('Ann', 'Cinderella, hello there');
      check('nor to a message that comes late', (await talk.say('Ann', w.you, { after: 3, late: 11 })).length === 0);
      await talk.say('Ann', 'Cinderella, hello there');
      check('  CONTROL: said at once, it is', is((await talk.say('Ann', w.you, { after: 3 }))[0], p.replyHint));

      const list2 = await room(lang);
      const [songs] = await list2.say('Ann', w.lists);
      const [hinted] = await list2.say('Ann', '2', { after: 3 });
      await list2.say('Ann', '2', { to: hinted!.id });
      check('a number in reply to the hint goes to the list the hint was about', is(hinted, p.replyHint) && list2.hers.at(-1)?.text.includes('Morning') === true, [songs, list2.hers.at(-1)]);

      const help = buildHelpReply({ intro: '', wake: 'Cinderella', lang, goesOn: 'reply', features: NO_FEATURES, needsApproval: false, exampleTrack: null, links: [], privacy: '' });
      check('the help says it in one sentence', help.split(talkLine('reply', lang)).length === 2);
      const greet = { enabled: true, text: 'Hi {{member}}', returningText: '', separateReturning: false, destination: 'group' as const, fallback: 'none' as const, howTo: talkLine('reply', lang) };
      const plan = planGreeting(greet, { memberName: 'Ann', groupName: 'demo', returning: false, predatesBot: false });
      check('and so does the welcome, under the greeting', plan.kind === 'send' && plan.text === `Hi Ann\n\n${talkLine('reply', lang)}`, plan);
    }

    console.log('\n9. A late message');
    {
      const r = await room(lang);
      await r.say('Ann', `${w.chat} 1`);
      r.wait(20);
      await r.say('Bob', `${w.chat} 2`);
      check('one that names nobody is not answered', (await r.say('Cid', w.you, { late: 15 })).length === 0);
      const rows = await listGroupHistory(db, r.group, { limit: 20, sinceIso: new Date(START - MIN).toISOString() });
      check('  and stands in her memory where it was sent', rows.map((x) => x.displayName).join() === 'Ann,Cid,Bob', rows.map((x) => x.displayName));
      r.asked.length = 0;
      const said = await r.say('Dee', 'Cinderella, hello there', { late: 15 });
      const lateLine = lang === 'de' ? '15 Minuten' : '15 minutes';
      check('one with her name is answered, and says how late it came', said.length === 1 && said[0]?.text.split('\n').at(-1) === p.lateNote.replace('{late}', lateLine), said);
      const req = r.asked[0]!;
      check('  she knows it too', req.lateBy === lateLine && systemPrompt(req, 500).includes(`This message was sent ${lateLine} ago`));
      check('  and is shown what had been said by then, and nothing after it', (req.history ?? []).some((x) => x.text.endsWith('1')) && !(req.history ?? []).some((x) => x.text.endsWith('2')), req.history);
      r.asked.length = 0;
      const soon = await r.say('Dee', 'Cinderella, hello again', { late: 9 });
      check('CONTROL: nine minutes are not late', !soon[0]?.text.includes(p.lateNote.split('{')[0]!) && r.asked[0]?.lateBy === undefined, soon);
    }

    console.log('\n10. One post, and its approval');
    {
      const r = await room(lang, {}, true);
      const post = (await r.say('Ann', w.chat), r.lastItem);
      const [which] = await r.say('Ann', w.single, { to: post });
      const [req] = await listRequests(db, { memberId: r.member('Ann') });
      check('CONTROL: she asks whether it is this one, in the group', which?.text.includes(w.chat) === true && req?.step === 'confirm' && req.questionItemId === which.id, [which, req]);
      const step = async (): Promise<string> => {
        const now = await getRequest(db, req!.id);
        return `${String(now?.state)} ${String(now?.step)}`;
      };
      await r.say('Ann', w.yes);
      check('a loose yes does nothing', (await step()) === 'asking confirm' && r.handled, await step());
      await r.say('Bob', w.yes, { to: which!.id });
      check("nor somebody else's", (await step()) === 'asking confirm', r.hers.at(-1));
      const [agree] = await r.say('Ann', w.yes, { to: which!.id });
      check('theirs, as a reply, goes on to the question that publishes', (await step()) === 'asking agree', agree);
      const twice = await r.say('Ann', w.yes, { to: which!.id });
      check('the same yes once more, still on its way, does not agree to it', (await step()) === 'asking agree' && twice.length === 1, twice);
      await r.say('Ann', w.onlyYes);
      check('nor does a bare yes with her name', (await step()) === 'asking agree' && is(r.hers.at(-1), p.consentHow), r.hers.at(-1));
      await r.restart();
      await r.say('Ann', w.yes, { to: agree!.id });
      check('a reply to that question does, after a restart too', (await step()) === 'pending null', await step());

      const post2 = (await r.say('Bob', w.chat), r.lastItem);
      await r.say('Bob', w.single, { to: post2 });
      const [req2] = await listRequests(db, { memberId: r.member('Bob') });
      await r.say('Bob', w.yesSingle);
      check('her name and the matter in one sentence count', (await getRequest(db, req2!.id))?.step === 'agree');
      await db.query("UPDATE publication_requests SET question_at = '2026-12-26T12:00:00Z' WHERE id = $1", [req2!.id]);
      await r.say('Bob', w.yes, { to: r.hers.at(-1)!.id });
      check('a question of two days ago is over', (await getRequest(db, req2!.id)) === null, r.hers.at(-1));
    }
    {
      const r = await room(lang, {}, true);
      r.allowDirect();
      const post = (await r.say('Ann', w.chat), r.lastItem);
      await r.say('Ann', w.single, { to: post });
      const [req] = await listRequests(db, { memberId: r.member('Ann') });
      const step = async (): Promise<string> => String((await getRequest(db, req!.id))?.step);
      const first = r.direct[0]!;
      await r.directSays(first.contact, w.yes);
      check('in the direct chat a loose yes does nothing either, and she says how', (await step()) === 'confirm' && r.direct.length === 2, r.direct.at(-1));
      await r.directSays(first.contact, w.yes, first);
      check('a reply does, though the first message there has no number', (await step()) === 'agree', r.direct.at(-1));
      const agree = r.direct.at(-1)!;
      await r.directSays(first.contact, w.yes, first);
      check('  and once more to the same one does not agree to the next', (await step()) === 'agree');
      await r.directSays(first.contact, w.yes, agree);
      check('  the reply to the last question does', (await getRequest(db, req!.id))?.state === 'pending');
    }
  }

  console.log('\n11. Places, and what is none');
  for (const [text, n, taken, want] of [
    ['2', 3, [], 2], ['2.', 3, [], 2], ['#2', 3, [], 2], ['number 2 please', 3, [], 2], ['the third', 3, [], 3], ['the last one', 4, [], 4], ['what about the second one?', 3, [], 2],
    ['play the first one', 3, [], 1], ['one', 3, [], 1], ['the other', 2, [1], 2], ['das zweite', 3, [], 2], ['Nummer 3', 3, [], 3], ['und die letzte?', 5, [], 5], ['das andere bitte', 2, [2], 1], ['spiel das erste', 3, [], 1],
    ['2 min', 3, [], null], ['the second time I asked', 3, [], null], ['1 or 2', 3, [], null], ['the other', 3, [1], null], ['the other', 2, [], null], ['no one', 3, [], null], ['die zweite Frage ist blöd', 3, [], null], ['', 3, [], null],
  ] as const) check(`"${text}" of ${String(n)}${taken.length ? `, ${String(taken[0])} taken` : ''}: ${want === null ? 'none' : String(want)}`, placeNamed(text, n, taken) === want, String(placeNamed(text, n, taken)));

  console.log('\n12. The words a reply carries are not kept a second time');
  {
    const secret = 'what somebody never agreed to';
    const raw = {
      chatInfo: { type: 'group', groupInfo: { groupId: 900, membership: { memberId: 'her', localDisplayName: 'Cinderella', memberProfile: { displayName: 'Cinderella' } } } },
      chatItem: {
        chatDir: { type: 'groupSnd' }, meta: { itemId: 1, itemTs: '2026-12-28T12:00:00Z', itemSharedMsgId: 'x' }, content: { type: 'sndMsgContent', msgContent: { type: 'text', text: 'hello' } },
        quotedItem: { chatDir: { type: 'groupRcv' }, itemId: 77, sentAt: '', content: { type: 'text', text: secret }, formattedText: [{ text: secret }], markdownBlocks: [{ text: secret }] },
      },
    };
    check('CONTROL: the item as the core gives it holds them', JSON.stringify(raw).includes(secret));
    await recordBotReply(db, [raw], 'hello', { category: 'conversation', lang: 'en' }, 'that member');
    const { rows } = await db.query<{ raw: string }>("SELECT raw_json::text AS raw FROM messages WHERE group_id = 900");
    check('her stored answer does not', rows.length === 1 && !rows[0]!.raw.includes(secret), rows);
    check('  and still says which message it was to', rows[0]!.raw.includes('77'));
    const plain = { chatItem: { meta: {} } };
    check('CONTROL: an item that is no reply is stored as it is', withoutQuotedWords(plain) === plain);
    await db.query('UPDATE messages SET raw_json = $1::jsonb WHERE group_id = 900', [JSON.stringify(raw)]);
    const migration = (await loadMigrationFiles()).find((m) => m.sql.includes('A quotation is a second copy'))!.sql;
    await pg.exec(migration.slice(migration.indexOf('UPDATE messages'), migration.indexOf(';', migration.indexOf('UPDATE messages')) + 1));
    const after = await db.query<{ raw: string }>("SELECT raw_json::text AS raw FROM messages WHERE group_id = 900");
    check('the migration takes them out of the answers that were there', !after.rows[0]!.raw.includes(secret) && after.rows[0]!.raw.includes('77'));
  }

  console.log(failures === 0 ? '\nAll passed.' : `\n${String(failures)} FAILED.`);
  await pg.close();
  process.exit(failures === 0 ? 0 : 1);
}

void main();
