/**
 * What a real visitor ran into in ten minutes (CCB-S6-024, D-285).
 *
 * Every sentence the briefing quotes, in its order, driven the way production drives it:
 * the real capture handler, the real slash consent handler, the single-post conversation,
 * the real dialogue engine, and the real reply transport with its guards. What is faked is
 * what lies outside the process: the model's words (a stub behind the transport's own
 * fetch), the web search provider, the price providers, and the SimpleX send.
 *
 * WHAT IT CANNOT SEE. That a member's app renders the help message as written, that the
 * links in it are tappable, and what a real model says when the deterministic lane does
 * not take a question. The first two are the operator's to look at in his app; the third
 * is `npm run verify:visitor-live`.
 *
 * MUTATIONS. Each fix was removed once at the SOURCE and this script run against it; the
 * header of each section names the check that turned red. The in-script mutations below
 * cover the pure pieces, and every negative assertion stands beside a positive control,
 * because "she did not say the price line" passes against a bot that says nothing.
 *
 *   npx tsx scripts/verify-visitor.ts
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { readFileSync } from 'node:fs';
import type { T } from '@simplex-chat/types';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { setMemberCategory, upsertMessage } from '../src/db/messages.js';
import { insertBotMessage } from '../src/db/bot-messages.js';
import { countPendingRequests, listRequests, setNeedsApproval } from '../src/db/publication.js';
import { registerCapture, type CaptureHost, type CaptureHooks } from '../src/capture/handler.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { consentCommandsFor, arrivalNotice } from '../src/consent/commands.js';
import { ApprovalChat } from '../src/consent/approval-chat.js';
import { decide } from '../src/consent/approval.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog, unknownResult, type Intent } from '../src/interaction/intent.js';
import { resetIntentResolver, setIntentResolver } from '../src/interaction/resolver.js';
import { ruleResolver } from '../src/interaction/rules.js';
import {
  DEFAULT_INTERACTION,
  InteractionService,
  normalizeInteraction,
  staleStoredTexts,
  type InteractionSettings,
} from '../src/interaction/settings.js';
import { FORMER_DEFAULT_COUNT, wasShippedDefault } from '../src/interaction/former-defaults.js';
import { HELP_EXAMPLES, buildHelpReply, buildHelpTopic } from '../src/interaction/help.js';
import {
  abilityPhrases,
  asksAboutWeather,
  asksForLackedAbility,
  asksWhatSheCanDo,
  asksWhereSheRuns,
  followUpShape,
  stripBrushOffs,
  stripFalseOffers,
  type Features,
} from '../src/interaction/self-facts.js';
import { generateOllamaReply, type AiReplyRequest } from '../src/interaction/ollama-reply.js';
import type { FetchLike } from '../src/interaction/ollama-resolver.js';
import { clearSelfClaims, recentSelfClaims, selfClaimCount } from '../src/interaction/self-claim-log.js';
import { ArchiveService, DEFAULT_ARCHIVE, MEMBER_CATEGORIES, REPLY_CATEGORIES } from '../src/archive/settings.js';
import { isFragmentQuery, retrieve, RETRIEVAL_DEFAULTS, type Candidate } from '../src/knowledge/retrieval.js';
import { libraryForBot, setPlaylistTracks } from '../src/plugins/music/store.js';
import { approvalLine } from '../src/consent/approval-copy.js';
import type { LocalAiConfig } from '../src/config.js';
import { setLogLevel } from '../src/log.js';
import { seededPromptRules } from './seeded-rules.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}
const short = (s: string | undefined, n = 110): string => (s ?? '(silence)').replace(/\n/g, ' / ').slice(0, n);

const GROUP = 1;
const VISITOR = 'visitor';
const MODEL = 'qwen3:14b';
const EN = DEFAULT_INTERACTION.persona['en'] as Record<string, string>;
const DE = DEFAULT_INTERACTION.persona['de'] as Record<string, string>;
/** A persona template up to its first slot, which is what a reply built from it starts with. */
const opens = (template: string): string => (template.split('{')[0] ?? '').replace(/\*$/, '').trim();

/** What the visitor was told. Asserted absent everywhere. */
const PRODUCTION_LIES = /Not a VPS|single machine|all to myself|help you find ones|only thing I need to know/i;

const aiConfig: LocalAiConfig = { enabled: true, baseUrl: 'http://127.0.0.1:11434', model: MODEL, timeoutMs: 2000 };

type Q = Queryable;
function wrap(pg: PGlite): Q {
  return {
    async query(text, values) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as Q;
}

async function main(): Promise<void> {
  setLogLevel('error');
  process.env['DATABASE_URL'] ??= 'postgres://unused';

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

  // A bot with one track it can really play, which is what the help example must name.
  const bot = Number(
    ((await db.query(`INSERT INTO cinderella_bot_profiles (slug, display_name) VALUES ('v-bot', 'Cinderella') RETURNING id`)).rows[0] as { id: string }).id,
  );
  const trackId = Number(
    ((await db.query(`INSERT INTO cinderella_tracks (kind, title, artist, file_path, file_size, mime) VALUES ('music', 'Through the Dark', 'cannatoshi', 'x.mp3', 1, 'audio/mpeg') RETURNING id`)).rows[0] as { id: string }).id,
  );
  const listId = Number(((await db.query(`INSERT INTO cinderella_playlists (name) VALUES ('Night') RETURNING id`)).rows[0] as { id: string }).id);
  await setPlaylistTracks(db, listId, [trackId]);
  await db.query(`INSERT INTO cinderella_playlist_assignments (bot_profile_id, playlist_id, mode) VALUES ($1, $2, 'on-request')`, [bot, listId]);

  /* ── the world outside the process ───────────────────────────────────────── */
  // WELL IN THE PAST, and that is load-bearing: this harness moves its clock forward by
  // hours at a time while the database's own now() stays real, and a restore is refused
  // for a revocation that lies in the database's future.
  let nowMs = Date.parse('2026-06-01T01:20:00Z');
  let item = 0;
  const said: string[] = [];
  const everything: string[] = [];
  let settings: InteractionSettings = normalizeInteraction(DEFAULT_INTERACTION);
  let extra: Intent[] = ['PRICE', 'LOOKUP', 'MUSIC'];
  let webOn = true;
  let knowledgeOn = true;
  let documents = 2;
  let musicOn = true;

  const searches: string[] = [];
  let webResults: { title: string; snippet: string; url: string }[] | null = null;
  const priceAsked: string[] = [];
  const pinsWritten: string[] = [];
  let priceOutcome: 'price' | 'unreachable' | 'no-market' = 'price';
  const played: number[] = [];
  const asked: string[] = [];

  /** What the stub model says next in free conversation or over search results. Null: it cannot speak. */
  let modelSays: string | null = null;
  /** Held open while a "slow model" is composing; resolved by the test. */
  let gate: Promise<void> | null = null;
  let modelCalls = 0;
  let lastPrompt = '';
  const fakeFetch: FetchLike = (input, init) => {
    const url = new URL(String(input));
    if (url.pathname !== '/api/chat') return Promise.resolve(new Response('not found', { status: 404 }));
    const body = JSON.parse(String((init as { body?: string } | undefined)?.body ?? '{}')) as {
      messages?: { role: string; content: string }[];
    };
    lastPrompt = body.messages?.find((m) => m.role === 'system')?.content ?? '';
    return Promise.resolve(
      new Response(
        JSON.stringify({ message: { content: JSON.stringify({ reply: modelSays ?? '', used: [0] }) }, done_reason: 'stop' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
  };
  // The REAL transport, so the guards and the assembled prompt are the ones production
  // runs. Only the phrasing lanes ask it: every deterministic line stays its own text.
  const personalize = async (request: AiReplyRequest): Promise<string | null> => {
    if (request.mode !== 'conversation' && request.mode !== 'searching') return null;
    modelCalls += 1;
    if (gate) await gate;
    if (modelSays === null) return null;
    try {
      return await generateOllamaReply(aiConfig, request, fakeFetch);
    } catch {
      // The engine's own wrapper turns a transport failure into "no reply"; so does this.
      return null;
    }
  };

  const herLine = async (text: string, category: string): Promise<void> => {
    item += 1;
    await insertBotMessage(db, {
      groupId: GROUP, groupMsgId: item, sharedMsgId: null, senderMemberId: 'bot', senderDisplayName: 'Cinderella',
      sentAt: new Date(nowMs).toISOString(), text, category: category as never, lang: 'en',
      searchBody: text, mentions: [], rawJson: {},
    });
  };
  /** Her last message, which an answer without her name replies to (CCB-S6-050). */
  let hers = { itemId: 0, text: '' };
  const send = async (_msg: CapturedMessage, text: string, meta?: { category?: string }): Promise<{ itemId: number; sharedId: null }> => {
    said.push(text);
    everything.push(text);
    await herLine(text, meta?.category ?? 'consent');
    hers = { itemId: item, text };
    return { itemId: item, sharedId: null };
  };

  const standing = (symbol: string): 'fiat' | 'given' | 'pinned' | 'unknown' => {
    const s = symbol.trim().toUpperCase();
    if (['USD', 'EUR', 'EURO', 'DOLLAR'].includes(s)) return 'fiat';
    if (['BTC', 'BITCOIN', 'ETH'].includes(s)) return 'given';
    // Exactly the junk production pinned out of ordinary sentences.
    if (['WEATHER', 'EVERY', 'PUBLISH', 'SHOW', 'IPHONE'].includes(s)) return 'pinned';
    return 'unknown';
  };

  const rules = await seededPromptRules();
  const deps = (over: Partial<InteractionDeps> = {}): InteractionDeps =>
    ({
      capabilities: () => capabilityCatalog(extra),
      db,
      botProfileId: bot,
      settings: () => settings,
      send,
      now: () => nowMs,
      random: () => 0,
      personalize,
      replyModel: () => MODEL,
      rules: () => rules,
      prices: () => ({
        price: (base: string, quote?: string) => {
          priceAsked.push(`${base}/${quote ?? ''}`);
          if (priceOutcome === 'unreachable') return Promise.resolve({ kind: 'unavailable' as const, reason: 'unreachable' as const });
          if (priceOutcome === 'no-market') {
            return Promise.resolve({ kind: 'unavailable' as const, reason: 'no-market' as const, symbol: [base, quote ?? ''].filter((x) => x).join('/').toUpperCase() });
          }
          return Promise.resolve({
            kind: 'price' as const, amount: 1,
            base: { symbol: base.toUpperCase(), decimals: 8 }, quote: { symbol: (quote ?? 'USD').toUpperCase(), decimals: 2 },
            value: 60000, at: nowMs, provider: 'coingecko', attribution: 'Data by CoinGecko',
          });
        },
        pin: (symbol: string) => {
          pinsWritten.push(symbol);
          return Promise.resolve({});
        },
        isPinned: (symbol: string) => Promise.resolve(standing(symbol) !== 'unknown'),
        standing: (symbol: string) => Promise.resolve(standing(symbol)),
      }),
      priceSettings: () => ({ rateLimitPerMember: 100, rateLimitPerChat: 100, disclaimer: '' }),
      webSearch: () =>
        webOn
          ? ({
              available: () => true,
              search: (query: string) => {
                searches.push(query);
                return Promise.resolve(
                  webResults === null
                    ? { kind: 'failed', failure: 'no-results', detail: '' }
                    : { kind: 'results', results: webResults, provider: 'stub', scored: [] },
                );
              },
            } as never)
          : null,
      music: () =>
        musicOn
          ? ({
              library: () => libraryForBot(db, bot),
              view: async () => ({ playlists: (await libraryForBot(db, bot)).playlists.map((p) => ({ name: p.name, trackCount: p.tracks.length, mode: 'on-request' })) }),
              facts: () => Promise.resolve({ tracks: 1, genres: [], playlists: 1 }),
              titleSong: () => Promise.resolve(null),
              playTitleSong: () => Promise.resolve('unavailable'),
              playById: (_g: number, id: number) => (played.push(id), Promise.resolve('sent')),
              playByTitle: () => Promise.resolve('unknown'),
              playByArtist: () => Promise.resolve('empty'),
              playByGenre: () => Promise.resolve('empty'),
              playFromPlaylist: () => Promise.resolve('empty'),
              playSomething: () => Promise.resolve('sent'),
              tracksOf: () => Promise.resolve(null),
            } as never)
          : null,
      knowledge: () =>
        knowledgeOn
          ? {
              // The production failure, kept as the fake's behaviour: whatever is asked,
              // it hands over the passage about the MAC mismatch. Only the engine not
              // ASKING it can keep that passage out of an answer.
              query: (_bot: number, question: string) => {
                asked.push(question);
                return Promise.resolve({
                  outcome: { candidates: [], selected: [], charsUsed: 0, emptyBecauseOfFloor: false },
                  passages: [{ title: 'Protocol Analysis - Part 14', text: 'The MAC mismatch was caused by a stale key.' }],
                  sources: ['Protocol Analysis - Part 14'],
                });
              },
              corpusFor: () => Promise.resolve({ documents, chunks: documents * 3 }),
            }
          : null,
      runTx: async (fn: (q: Q) => Promise<unknown>) => fn(db),
      ...over,
    }) as unknown as InteractionDeps;
  const engine = new InteractionEngine(deps());

  const approval = new ApprovalChat({
    db,
    botProfileId: bot,
    lang: () => 'en',
    legalPages: () => NO_LEGAL_PAGES,
    addressed: (msg) => msg.quotedFromBot || engine.isExplicitAddress(msg),
    afterHerName: (msg) => engine.afterHerName(msg),
    sayInGroup: async (msg, text) => send(msg, text, { category: 'consent' }),
    transport: {
      sendDirect: () => Promise.resolve(null),
      openDirect: (_g: number, member: number) => Promise.resolve(1000 + member),
    },
  });
  const consentHandler = consentCommandsFor(engine, interaction, {
    db,
    send: async (msg, text, meta) => send(msg, text, meta),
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
  // Wired exactly as src/index.ts wires it: the engine is told first, then the archive.
  const archiveDeleted = hooks.onDeleted;
  hooks.onDeleted = async (groupId, ids) => {
    engine.noteDeleted(groupId, ids);
    await archiveDeleted?.(groupId, ids);
  };
  const listeners = new Map<string, (ev: unknown) => Promise<void>>();
  const host = { chat: { on: (name: string, fn: (ev: unknown) => Promise<void>) => void listeners.set(name, fn) }, fileReceiver: {} } as unknown as CaptureHost;
  registerCapture(host, { groupName: 'demo' } as never, hooks);

  const members: Record<string, number> = {};
  const gm = (member: string): number => (members[member] ??= Object.keys(members).length + 1);
  const groupItem = (text: string, member: string, itemId: number, quote?: { itemId: number; fromBot: boolean; by?: string; text?: string }): unknown => ({
    chatInfo: { type: 'group', groupInfo: { groupId: GROUP, localDisplayName: 'demo', groupProfile: { displayName: 'demo' } } },
    chatItem: {
      chatDir: { type: 'groupRcv', groupMember: { groupMemberId: gm(member), memberId: member, localDisplayName: member, memberProfile: { displayName: member }, memberRole: 'member' } },
      meta: { itemId, itemTs: new Date(nowMs).toISOString(), itemText: text },
      content: { type: 'rcvMsgContent', msgContent: { type: 'text', text } },
      ...(quote
        ? {
            quotedItem: {
              itemId: quote.itemId,
              chatDir: quote.fromBot ? { type: 'groupSnd' } : { type: 'groupRcv', groupMember: { memberId: quote.by ?? member } },
              content: { type: 'text', text: quote.text ?? '' },
              sentAt: new Date(nowMs).toISOString(),
            },
          }
        : {}),
    },
  });
  interface Said { replies: string[]; itemId: number }
  /** Says something in the group. `gap` is how long after the previous message, in seconds. */
  const say = async (
    text: string,
    opts: { member?: string; gap?: number; quote?: { itemId: number; fromBot: boolean; by?: string }; post?: boolean } = {},
  ): Promise<Said> => {
    nowMs += (opts.gap ?? 8) * 1000;
    // `post`: said to the room. Anything else without her name or a slash is said to her, and
    // that is a reply.
    const quote = opts.quote ?? (opts.post === true || /^(cinderella|\/)/i.test(text) ? undefined : { ...hers, fromBot: true });
    item += 1;
    const itemId = item;
    said.length = 0;
    await listeners.get('newChatItems')?.({ chatItems: [groupItem(text, opts.member ?? VISITOR, itemId, quote)] });
    return { replies: [...said], itemId };
  };
  /** `/publish` asks, and the yes is a reply to that (CCB-S6-056). */
  const publish = async (member: string): Promise<Said> => {
    await say('/publish', { member, gap: 3600 });
    return say('yes', { member });
  };
  const HOUR = 3600;
  /** Opens a conversation with her, so the next message needs no name. */
  const greet = async (member = VISITOR): Promise<void> => {
    modelSays = 'Evening.';
    await say('Cinderella, good evening', { member, gap: HOUR });
  };
  const runFactsSet = (): void => {
    settings = normalizeInteraction({
      ...DEFAULT_INTERACTION,
      runFacts: { bot: 'a rented server', model: "my operator's own machine", hardware: '' },
    });
  };
  const runFactsUnset = (): void => {
    settings = normalizeInteraction(DEFAULT_INTERACTION);
  };

  /* ════════════════════════════════════════════════════════════════════════ */
  console.log('\nA. What she says about herself');
  console.log('   (mutation: the lane removed from dispatch turns A1, A2, A4 and A5 red)');

  // ── A1. `Is it a VPS?`, with nothing set ─────────────────────────────────
  runFactsUnset();
  await greet();
  let calls = modelCalls;
  let r = await say('Is it a VPS?');
  check('A1 "Is it a VPS?" with no fact set: she says the operator has not told her', r.replies.length === 1 && r.replies[0] === EN['runFactsUnset'], short(r.replies[0]));
  check('   and no model was asked', modelCalls === calls);
  check('   and nothing of what production said', !PRODUCTION_LIES.test(r.replies.join(' ')));

  // ── A1 again, with the operator's facts ──────────────────────────────────
  runFactsSet();
  await greet();
  calls = modelCalls;
  r = await say('Is it a VPS?');
  const facts = r.replies[0] ?? '';
  check('A1 with the facts set: the bot line is the operator\'s own words', facts.includes('The bot itself: a rented server'), short(facts, 200));
  check('   the model line carries his words and the model\'s name', facts.includes(`The language model, ${MODEL}: my operator's own machine`));
  check('   the field he left empty is named as not told, not filled in', /has not told me what hardware it is/.test(facts));
  check('   and no model was asked', modelCalls === calls);

  // ── A2. `cinderella what GPU do you have?` ───────────────────────────────
  const webBefore = searches.length;
  calls = modelCalls;
  r = await say('cinderella what GPU do you have?', { gap: HOUR });
  check('A2 "what GPU do you have?": the same facts, and the hardware named as not told', (r.replies[0] ?? '').includes('The bot itself: a rented server') && /has not told me what hardware/.test(r.replies[0] ?? ''), short(r.replies[0], 160));
  check('   and it reached neither the web nor a model', searches.length === webBefore && modelCalls === calls);

  // ── A3. `Can you generate pictures?` ─────────────────────────────────────
  await greet();
  calls = modelCalls;
  r = await say('Can you generate pictures?');
  check('A3 "Can you generate pictures?": a plain no', (r.replies[0] ?? '').startsWith(opens(EN['abilityNo'] ?? '')) && /pictures/.test(r.replies[0] ?? ''), short(r.replies[0], 200));
  check('   with what she CAN do, from the switches', (r.replies[0] ?? '').includes('look things up on the web'));
  check('   and no offer to find some instead', !/help you find|find ones|I can find/i.test(r.replies[0] ?? '') && modelCalls === calls);
  // CONTROL: a question that merely mentions a picture asks nothing of her.
  check('   CONTROL: "Do you like pictures?" is not a request', asksForLackedAbility('Do you like pictures?') === null);
  check('   CONTROL: "Can you call me Sascha?" is not a phone call', asksForLackedAbility('Can you call me Sascha?') === null);
  check('   CONTROL: "Can you speak German?" is not refused', asksForLackedAbility('Can you speak German?') === null);

  // ── A4. `What can you do?` ───────────────────────────────────────────────
  await greet();
  calls = modelCalls;
  r = await say('What can you do?');
  const can = r.replies[0] ?? '';
  const allOn: Features = { conversation: true, documents: true, webSearch: true, prices: true, music: true, archiveSearch: true, publishing: true };
  check('A4 "What can you do?": answered from the list, not by a model', can.startsWith(opens(EN['abilities'] ?? '')) && modelCalls === calls, short(can, 160));
  check('   every switched-on feature is in it', abilityPhrases(allOn, 'en').every((p) => can.includes(p)), abilityPhrases(allOn, 'en').filter((p) => !can.includes(p)).join(' | '));
  extra = ['LOOKUP'];
  documents = 0;
  await greet();
  r = await say('What can you do?');
  check('   with music, prices and documents off, none of the three is claimed', !/music|prices|documents/.test(r.replies[0] ?? ''), short(r.replies[0], 200));
  check('   and what is still on is still there', (r.replies[0] ?? '').includes('look things up on the web'));
  extra = ['PRICE', 'LOOKUP', 'MUSIC'];
  documents = 2;

  // ── A5. What free conversation is told, and what it may not say ──────────
  console.log('   (mutation: the transport guard removed turns A5 red; migration 089 removed turns A6 red)');
  clearSelfClaims();
  modelSays = "I can't generate pictures, but I can help you find ones that fit exactly what you're after.";
  r = await say('Cinderella, I would love something pretty to look at', { gap: HOUR });
  check('A5 the model\'s offer to find pictures does not reach the member', !/find ones|help you find/i.test(r.replies.join(' ')), short(r.replies[0]));
  check('   the honest half of the same sentence does', /can't generate pictures/i.test(r.replies.join(' ')), short(r.replies[0]));
  check('   and the removal is counted, with the sentence', selfClaimCount() === 1 && recentSelfClaims()[0]?.what === 'false-offer', JSON.stringify(recentSelfClaims()[0] ?? {}));
  // Given to her when the message is about her (CCB-S6-052), and not under a remark about castles.
  modelSays = 'Of code and stubbornness.';
  await say('Cinderella, what are you made of, in one word?', { gap: HOUR });
  check('A6 the prompt carries the operator\'s facts as the only account she may give', lastPrompt.includes('The bot itself runs here: a rented server') && lastPrompt.includes('the only account of it you may give'));
  check('   and the list of what is switched on, with what she cannot do', lastPrompt.includes('look things up on the web') && lastPrompt.includes('making, finding or sending pictures'));
  runFactsUnset();
  modelSays = 'A fair question.';
  await say('Cinderella, what are you made of, in one word?', { gap: HOUR });
  check('   with nothing set, the prompt says the operator has not told her', lastPrompt.includes('Your operator has not told you where you run') && !lastPrompt.includes('The bot itself runs here'));
  runFactsSet();
  // The pure pieces, with their controls.
  check('   pure: the production sentence is recognised', stripFalseOffers("I can't generate pictures, but I can help you find ones that fit.").removed.length === 1);
  check('   pure CONTROL: an honest refusal is left alone', stripFalseOffers("I can't generate pictures. That is not something I do.").removed.length === 0);
  check('   pure CONTROL: an offer she can keep is left alone', stripFalseOffers('I can look that up on the web for you.').removed.length === 0);
  // Found by reading a live run: the offer came back without the word "pictures" in it.
  const byPronoun = stripFalseOffers("I'm sorry, but I can't create or share pictures. However, I can help you find one online if you'd like.");
  check('   pure: "I can help you find one online", after refusing pictures, is the same offer', byPronoun.removed.length === 1 && byPronoun.text === "I'm sorry, but I can't create or share pictures.", byPronoun.text);
  check('   pure CONTROL: "I can find some for you" in a reply about songs is left alone', stripFalseOffers('I do not hold that track, but I can find some for you in the genre.').removed.length === 0);
  check('   pure CONTROL: offering to look up castles is an offer she can keep', stripFalseOffers("I can't share pictures. Would you like me to look up some castles for you?").removed.length === 0);
  // And a member who does not ask but assumes.
  check('   "I bet you sit on some huge expensive graphics card, right?" is about where she runs', asksWhereSheRuns('I bet you sit on some huge expensive graphics card, right?'));
  check('   CONTROL: "you run on coffee" and "you are a machine" are not', !asksWhereSheRuns('you run on coffee') && !asksWhereSheRuns('you are a machine'));

  /* ════════════════════════════════════════════════════════════════════════ */
  console.log('\nB. Wrong lanes');
  console.log('   (mutation: the price bar put back to namesAPrice turns B1 red on a bot with web search off)');

  // ── B1. `Weather in every country`, three times, as the visitor sent it ──
  await greet();
  let priceBefore = priceAsked.length;
  let pinsBefore = pinsWritten.length;
  const weather: string[] = [];
  let lookedUp = 0;
  for (let i = 0; i < 3; i += 1) {
    const before = searches.length;
    r = await say('Weather in every country');
    weather.push(...r.replies);
    if (searches.length > before) lookedUp += 1;
  }
  check('B1 "Weather in every country", three times: never the price line', !weather.some((t) => t === EN['priceUnavailable'] || /price providers|markets/i.test(t)), short(weather.join(' | '), 200));
  check('   with web search on she looked it up each time', lookedUp === 3, `${String(lookedUp)} of 3`);
  check('   no price was asked for and nothing was pinned', priceAsked.length === priceBefore && pinsWritten.length === pinsBefore);
  webOn = false;
  extra = ['PRICE', 'MUSIC'];
  await greet();
  priceBefore = priceAsked.length;
  r = await say('Weather in every country');
  check('   with web search off she says she has no weather feature', r.replies[0] === EN['noWeather'], short(r.replies[0]));
  check('   and still no price was asked for', priceAsked.length === priceBefore);
  // The price bar alone, on a sentence the weather lane does not take.
  priceBefore = priceAsked.length;
  r = await say('Cinderella, show in every iphone', { gap: HOUR });
  check('   "show in every iphone": two pins a lookup wrote do not make a price question', priceAsked.length === priceBefore, short(r.replies[0]));
  webOn = true;
  extra = ['PRICE', 'LOOKUP', 'MUSIC'];

  // POSITIVE CONTROLS: real price questions still are.
  priceBefore = priceAsked.length;
  await say("Cinderella, what's the price of bitcoin?", { gap: HOUR });
  check('   CONTROL: "what\'s the price of bitcoin?" is a price question', priceAsked.length === priceBefore + 1, priceAsked.slice(priceBefore).join(','));
  priceBefore = priceAsked.length;
  await say('Cinderella, btc in eur', { gap: HOUR });
  check('   CONTROL: "btc in eur" is one too (a given coin and a currency)', priceAsked.length === priceBefore + 1);
  priceBefore = priceAsked.length;
  await say('Cinderella, kaspa in eur', { gap: HOUR });
  check('   CONTROL: "kaspa in eur" is one too (a currency on the quote side)', priceAsked.length === priceBefore + 1);

  // The price line only for a real price question whose provider failed.
  priceOutcome = 'unreachable';
  r = await say("Cinderella, what's the price of bitcoin?", { gap: HOUR });
  check('   a provider that cannot be reached gets the provider line', r.replies[0] === EN['priceUnavailable'], short(r.replies[0]));
  priceOutcome = 'no-market';
  r = await say("Cinderella, what's the price of bitcoin?", { gap: HOUR });
  check('   a coin no provider lists gets a different line, which names it', r.replies[0] !== EN['priceUnavailable'] && /none of them lists it/.test(r.replies[0] ?? '') && /BITCOIN|BTC/.test(r.replies[0] ?? ''), short(r.replies[0], 160));
  priceOutcome = 'price';

  // ── B2. `MacOS?`, after "Is it a VPS?" ───────────────────────────────────
  console.log('   (mutation: the follow-up reading removed sends "MacOS?" to the documents and turns B2 red)');
  await greet();
  await say('Is it a VPS?');
  const askedBefore = asked.length;
  calls = modelCalls;
  r = await say('MacOS?');
  check('B2 "MacOS?" after "Is it a VPS?": read as the same subject', (r.replies[0] ?? '').includes('The bot itself: a rented server'), short(r.replies[0], 160));
  check('   the documents were not asked', asked.length === askedBefore, asked.slice(askedBefore).join(' | '));
  check('   so no MAC-mismatch passage and no source line', !/MAC mismatch|From what you gave me|Protocol Analysis/.test(r.replies.join(' ')) && modelCalls === calls);
  // CONTROL: with no such subject live, a bare fragment is not about her.
  check('   CONTROL: "MacOS?" is only a FRAGMENT, which needs her to have been on the subject', followUpShape('MacOS?') === 'fragment' && followUpShape('Is it a VPS?') === 'is-it');
  check('   CONTROL: "What is a VPS?" is a question about the world, not about her', !asksWhereSheRuns('What is a VPS?'));
  check('   CONTROL: "Do you run on a VPS?" is about her', asksWhereSheRuns('Do you run on a VPS?'));

  // The bar on a documents answer, with the numbers measured on the deployment.
  const candidate = (vectorScore: number, keywordRank: number | null): Candidate =>
    ({
      chunkId: 1, documentId: 1, documentTitle: 'Protocol Analysis - Part 14', body: 'The MAC mismatch was caused by a stale key.',
      contextLine: '', vectorScore, vectorRank: 1, keywordRank, documentWeight: 1,
    }) as unknown as Candidate;
  check('   "MacOS?" is a fragment; "What is the MAC mismatch about?" is not', isFragmentQuery('MacOS?') && !isFragmentQuery('What is the MAC mismatch about?'));
  check('   a fragment at 0.6111 with no word in common is handed NOTHING', retrieve([candidate(0.6111, null)], RETRIEVAL_DEFAULTS, true).selected.length === 0);
  check('   CONTROL: the real question at 0.6794 with a word in common is answered', retrieve([candidate(0.6794, 1)], RETRIEVAL_DEFAULTS, false).selected.length === 1);
  check('   CONTROL: a fragment that DOES share a word is answered', retrieve([candidate(0.6111, 1)], RETRIEVAL_DEFAULTS, true).selected.length === 1);
  check('   MUTATION: without the gate the fragment is answered from the MAC passage', retrieve([candidate(0.6111, null)], RETRIEVAL_DEFAULTS, false).selected.length === 1);
  const service = readFileSync(new URL('../src/knowledge/service.ts', import.meta.url), 'utf8');
  check('   and the service applies the gate to every question that is not an explicit ask', service.includes('retrieve(candidates, settings, !explicitlyAsked && isFragmentQuery(text))'));

  // ── B3. `cinderella what is the best model to use?` ──────────────────────
  console.log('   (mutation: the transport guard removed turns B3 red)');
  clearSelfClaims();
  webResults = [{ title: 'Choosing a local model', snippet: 'Which model is best depends on your hardware and the task.', url: 'https://example.org/models' }];
  modelSays = "It depends on your hardware and what you want from it. I run on qwen3:14b, and that's the only thing I need to know.";
  let webCount = searches.length;
  r = await say('cinderella what is the best model to use?', { gap: HOUR });
  const best = r.replies.join(' / ');
  check('B3 "what is the best model to use?": she looked it up', searches.length === webCount + 1, searches.slice(webCount).join(' | '));
  check('   the brush-off does not reach the member', !/only thing I need to know/i.test(best), short(best, 200));
  check('   the part that answers does', /depends on your hardware/i.test(best), short(best, 200));
  check('   and the removal is counted as a brush-off', recentSelfClaims().some((c) => c.what === 'brush-off'));
  check('   pure CONTROL: "I do not know" is an answer, not a brush-off', stripBrushOffs('I do not know which model is best.').removed.length === 0);
  // CCB-S6-052: her own model is not in the prompt of a question that is not about her.
  check('   she is not told her own model there, so she cannot answer with it', !lastPrompt.includes('The model you run on'));
  modelSays = 'One that fits my card.';
  await say('Cinderella, which model are you?', { gap: HOUR });
  check('   CONTROL: asked about herself she is', lastPrompt.includes('The model you run on') && lastPrompt.includes('A question about models in general'));

  // ── B4. `What is the latest news and date` ───────────────────────────────
  await greet();
  webResults = null;
  webCount = searches.length;
  priceBefore = priceAsked.length;
  r = await say('What is the latest news and date');
  check('B4 "What is the latest news and date": goes to the web search, nowhere else (nothing was built for news)', searches.length === webCount + 1 && priceAsked.length === priceBefore, short(r.replies.join(' / '), 160));

  /* ════════════════════════════════════════════════════════════════════════ */
  console.log('\nC. A deleted message is not answered');
  console.log('   (mutation: the check removed from sendReply turns C1 red)');
  modelSays = 'Once upon a time.';
  let open: () => void = () => undefined;
  gate = new Promise<void>((resolve) => { open = resolve; });
  nowMs += HOUR * 1000;
  item += 1;
  const doomed = item;
  said.length = 0;
  const composing = listeners.get('newChatItems')?.({ chatItems: [groupItem('Cinderella, tell me a story', VISITOR, doomed)] });
  // The member deletes it while she is composing. The deletion arrives as its own event.
  await new Promise((resolve) => setTimeout(resolve, 20));
  await listeners.get('groupChatItemsDeleted')?.({ groupInfo: { groupId: GROUP }, chatItemIDs: [doomed] });
  open();
  await composing;
  gate = null;
  check('C1 deleted while she was composing: nothing is sent, so nothing is quoted', said.length === 0, short(said[0]));
  r = await say('Cinderella, tell me a story', { gap: HOUR });
  check('   CONTROL: the same message, not deleted, is answered', r.replies.length === 1 && r.replies[0]?.includes('Once upon a time') === true, short(r.replies[0]));
  // A deletion of some OTHER message changes nothing.
  await listeners.get('groupChatItemsDeleted')?.({ groupInfo: { groupId: GROUP }, chatItemIDs: [1] });
  r = await say('Cinderella, tell me a story', { gap: HOUR });
  check('   CONTROL: another message being deleted does not silence her', r.replies.length === 1);

  // The two callers that are not the engine (the slash consent handler and the approval
  // conversation) send through `sendAndArchive` in src/index.ts, which this harness does
  // not run. READ FROM THE SOURCE, and said so: that it asks the same question before it
  // sends, and that the engine is told about a deletion before the archive is.
  const indexSource = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  check('   src/index.ts withholds a reply for a deleted message on the other two paths (read, not driven)', /if \(answersDeleted\(msg\)\) \{[\s\S]{0,260}return Promise\.resolve\(null\);/.test(indexSource) && indexSource.includes('answersDeleted = (msg) => engine.answersDeleted(msg);'));
  check('   and tells the engine about a deletion (read, not driven)', indexSource.includes('engine.noteDeleted('));

  /* ════════════════════════════════════════════════════════════════════════ */
  console.log('\nD. Commands, with and without the slash');
  console.log('   (mutation: the slash block removed from handle turns D1, D2 and D3 red)');

  // ── D1. `/status` ────────────────────────────────────────────────────────
  r = await say('/status', { gap: HOUR });
  const slashStatus = r.replies[0] ?? '';
  check('D1 "/status" is answered', r.replies.length === 1 && slashStatus.startsWith(opens(EN['status'] ?? '')), short(slashStatus));
  r = await say('Cinderella, status', { gap: HOUR });
  check('   in the same words shape as the plain "status"', (r.replies[0] ?? '').startsWith(opens(EN['status'] ?? '')), short(r.replies[0]));

  // ── D2. `/hide` ──────────────────────────────────────────────────────────
  r = await say('/hide', { gap: HOUR });
  check('D2 "/hide" with nothing withdrawn is answered, and truthfully', r.replies.length === 1 && r.replies[0]?.startsWith(opens(EN['choiceNotRevoked'] ?? '')) === true, short(r.replies[0]));
  // The whole road: publish, approve, take it back, and answer her question with the slash.
  await publish('hank');
  const hankRequest = (await listRequests(db)).find((q) => q.memberId === 'hank');
  if (hankRequest) await decide(async (fn) => fn(db) as never, hankRequest.id, true, 'operator', null);
  await say('a post of mine', { member: 'hank', post: true });
  await say('Cinderella, take it back', { member: 'hank', gap: HOUR });
  r = await say('yes', { member: 'hank' });
  check('   after "take it back" and "yes" she asks hide or delete', r.replies.some((t) => /with \*hide\* or \*delete\*/.test(t)), short(r.replies.join(' / '), 160));
  r = await say('/hide', { member: 'hank' });
  check('   and "/hide" answers that question exactly as "hide" does', r.replies.length === 1 && r.replies[0]?.startsWith(opens(EN['hidden'] ?? '')) === true, short(r.replies[0]));
  const publicNow = async (member: string): Promise<number> =>
    Number(((await db.query<{ n: string }>(`SELECT count(*)::text AS n FROM published_messages WHERE sender_member_id = $1`, [member])).rows[0]?.n) ?? '0');
  check('   hidden means not public', (await publicNow('hank')) === 0);
  r = await say('Cinderella, restore my words', { member: 'hank', gap: HOUR });
  check('   the restore prompt says how to answer it', /Reply to this message with \*yes\* or \*no\*/.test(r.replies[0] ?? ''), short(r.replies[0]));
  r = await say('yes', { member: 'hank' });
  check('   and that is true: after "yes" the post is public again, with no second approval', (await publicNow('hank')) === 1);

  // `/delete` is the other answer to the same question, and it keeps its second step.
  await publish('gus');
  const gusRequest = (await listRequests(db)).find((q) => q.memberId === 'gus');
  if (gusRequest) await decide(async (fn) => fn(db) as never, gusRequest.id, true, 'operator', null);
  await say('a post gus will destroy', { member: 'gus', post: true });
  await say('Cinderella, take it back', { member: 'gus', gap: HOUR });
  await say('yes', { member: 'gus' });
  const gusRows = async (): Promise<number> =>
    Number(((await db.query<{ n: string }>(`SELECT count(*)::text AS n FROM messages WHERE sender_member_id = 'gus' AND text_body = 'a post gus will destroy'`)).rows[0]?.n) ?? '0');
  r = await say('/delete', { member: 'gus' });
  check('   "/delete" destroys nothing on its own: she asks for the word first', r.replies.length === 1 && r.replies[0]?.startsWith(opens(EN['deleteConfirm'] ?? '')) === true && (await gusRows()) === 1, short(r.replies[0]));
  r = await say('/delete', { member: 'gus' });
  check('   and given a second time it is that word: the post is gone', (await gusRows()) === 0, short(r.replies[0]));

  // ── D3. `/clear` ─────────────────────────────────────────────────────────
  r = await say('/clear', { gap: HOUR });
  const unknown = r.replies[0] ?? '';
  check('D3 "/clear" gets one short line and a pointer', r.replies.length === 1 && !unknown.includes('\n') && unknown.length < 200 && /, help\*/.test(unknown), short(unknown, 200));
  check('   which does not repeat what was typed', !/clear/i.test(unknown));
  // Several bots in one group: only the elected one answers a command that names nobody.
  const other = new InteractionEngine(deps({ answersGroupCommands: () => false } as never));
  const cold = async (text: string): Promise<{ handled: boolean; replies: number }> => {
    nowMs += HOUR * 1000;
    item += 1;
    said.length = 0;
    const handledIt = await other.handle({
      groupId: GROUP, groupName: 'demo', itemId: item, sharedMsgId: undefined, senderMemberId: VISITOR, senderDisplayName: 'visitor',
      sentAt: new Date(nowMs).toISOString(), type: 'text', text, linkPreview: undefined, file: undefined, forwarded: false, quotedFromBot: false, raw: {} as T.AChatItem,
    } satisfies CapturedMessage);
    return { handled: handledIt, replies: said.length };
  };
  const coldClear = await cold('/clear');
  const coldStatus = await cold('/status');
  check('   a bot that is NOT the one elected for the group stays silent on both', coldClear.replies === 0 && coldStatus.replies === 0);
  // `/publish` is the consent handler's: exactly one answer, never a second from the engine.
  r = await say('/publish', { member: 'ines', gap: HOUR });
  check('   CONTROL: "/publish" is still answered exactly once', r.replies.length === 1, `${String(r.replies.length)} replies`);

  // ── D4. `/search what is the best model to use?` ─────────────────────────
  console.log('   (mutation: the zero case sent back to the count line turns D4 red)');
  r = await say('/search what is the best model to use?', { gap: HOUR });
  const nothing = r.replies[0] ?? '';
  check('D4 "/search ..." with no match says so plainly', r.replies.length === 1 && nothing.startsWith(opens(EN['searchNothing'] ?? '')), short(nothing, 200));
  check('   no "0 moments" and no offer to bring nothing', !/\b0\b|Shall I bring|bring them/i.test(nothing));
  check('   it says what the search looks through', /what this group has made public/.test(nothing));
  check('   and offers the web, in words that work, because web search is on', /look up what is the best model to use\?/.test(nothing), short(nothing.split('\n').pop(), 160));
  webOn = false;
  extra = ['PRICE', 'MUSIC'];
  r = await say('/search what is the best model to use?', { gap: HOUR });
  check('   with web search off there is no such offer', !/look up|web/i.test(r.replies[0] ?? ''), short(r.replies[0], 200));
  webOn = true;
  extra = ['PRICE', 'LOOKUP', 'MUSIC'];
  // The offer is a sentence that works as written.
  webCount = searches.length;
  await say('Cinderella, look up what is the best model to use?', { gap: HOUR });
  check('   and the sentence it offers does look it up', searches.length === webCount + 1);
  // CONTROL: something that IS public is counted.
  await publish('jo');
  const joRequest = (await listRequests(db)).find((q) => q.memberId === 'jo');
  if (joRequest) await decide(async (fn) => fn(db) as never, joRequest.id, true, 'operator', null);
  await say('the glass slipper was left on the stairs', { member: 'jo', post: true });
  r = await say('/search glass slipper', { gap: HOUR });
  check('   CONTROL: a query that matches a public post is counted', /I count 1 public message/.test(r.replies[0] ?? ''), short(r.replies[0]));

  // ── D5. Help ─────────────────────────────────────────────────────────────
  console.log('   (mutation: help sent through the model again turns D5 red)');
  settings = normalizeInteraction({ ...DEFAULT_INTERACTION, botLabel: '(SimpleX & Matrix AI Bot Suite)', archiveUrl: 'https://example.org/old-docs' });
  calls = modelCalls;
  r = await say('Cinderella, help', { gap: HOUR });
  const help = r.replies[0] ?? '';
  const expected = buildHelpReply({
    goesOn: 'reply',
    intro: EN['help'] ?? '', wake: 'Cinderella', lang: 'en', features: allOn, needsApproval: true,
    exampleTrack: 'Through the Dark', links: ['https://cind3r3lla.com', 'https://github.com/saschadaemgen/CIND3R3LLA'], privacy: '',
  });
  check('D5 help is the built text, character for character', help === expected, short(help, 120));
  check('   so no line was written in front of it by a model', modelCalls === calls && help.startsWith('🕯️ I am Cinderella, an AI character for SimpleX groups.'));
  check('   the repository address is the current one', help.includes('github.com/saschadaemgen/CIND3R3LLA') && !/saschadaemgen\/cinderella\b/.test(help));
  check('   no network she is not on and no text about the suite', !/Matrix|Suite/i.test(help));
  check('   the slash forms come last, as the quick ways', help.indexOf('Quick ways') > help.indexOf('what do you keep of mine'));
  check('   "/help" answers with the same text', (await say('/help', { gap: HOUR })).replies[0] === expected);

  // A line only for what is switched on.
  const helpWith = async (): Promise<string> => (await say('Cinderella, help', { gap: HOUR })).replies[0] ?? '';
  extra = ['PRICE', 'LOOKUP'];
  check('   music off: no play line', !/play Through the Dark/.test(await helpWith()));
  extra = ['PRICE', 'LOOKUP', 'MUSIC'];
  musicOn = false;
  check('   music on with no library reachable: no play line either', !/library/.test(await helpWith()));
  musicOn = true;
  extra = ['LOOKUP', 'MUSIC'];
  check('   prices off: no price line', !/price of bitcoin/.test(await helpWith()));
  extra = ['PRICE', 'MUSIC'];
  webOn = false;
  const noWeb = await helpWith();
  check('   web search off: no promise to look anything up', !/look it up on the web/.test(noWeb) && /what is TLS\?/.test(noWeb), short(noWeb.split('\n')[3], 120));
  webOn = true;
  extra = ['PRICE', 'LOOKUP', 'MUSIC'];
  documents = 0;
  check('   no document given: no documents line', !/documents/.test(await helpWith()));
  documents = 2;
  knowledgeOn = false;
  check('   documents off: no documents line', !/documents/.test(await helpWith()));
  knowledgeOn = true;
  await setNeedsApproval(db, GROUP, false);
  const noApproval = await helpWith();
  check('   a group that needs no approval: no approval sentence', !/operator approves/i.test(noApproval) && /publish me/.test(noApproval));
  await setNeedsApproval(db, GROUP, true);
  check('   CONTROL: with everything on again every line is back', (await helpWith()) === expected);
  check('   "help prices" with prices on explains prices', (await say('Cinderella, help prices', { gap: HOUR })).replies[0] === buildHelpTopic('prices', 'Cinderella', 'en', true));
  extra = ['LOOKUP', 'MUSIC'];
  check('   "help prices" with prices off does not describe a feature that is off', !/live market data/.test((await say('Cinderella, help prices', { gap: HOUR })).replies[0] ?? ''));
  extra = ['PRICE', 'LOOKUP', 'MUSIC'];
  settings = normalizeInteraction({ ...DEFAULT_INTERACTION, runFacts: { bot: 'a rented server', model: "my operator's own machine", hardware: '' } });

  // ── D6. Every example in the help works exactly as written ───────────────
  console.log('   (every example is taken from HELP_EXAMPLES, the list the help itself prints)');
  for (const lang of ['en', 'de'] as const) {
    const ex = HELP_EXAMPLES[lang];
    const name = (text: string): string => text.replace('{wake}', 'Cinderella');
    const who = `ex-${lang}`;

    webResults = [{ title: 'TLS', snippet: 'Transport Layer Security encrypts a connection.', url: 'https://example.org/tls' }];
    // In the language of the question: the transport refuses a reply in the wrong one.
    modelSays = lang === 'de' ? 'TLS verschlüsselt die Verbindung zwischen zwei Rechnern.' : 'TLS encrypts a connection between two machines.';
    webCount = searches.length;
    r = await say(name(ex.ask), { member: who, gap: HOUR });
    check(`D6 ${lang} "${name(ex.ask)}": answered, and looked up`, r.replies.some((t) => /TLS (?:encrypts|verschlüsselt)/.test(t)) && searches.length === webCount + 1, short(r.replies.join(' / ')));

    const before = played.length;
    r = await say(name(ex.play('Through the Dark')), { member: who, gap: HOUR });
    check(`D6 ${lang} "${name(ex.play('Through the Dark'))}": that track is played`, played.length === before + 1 && played.at(-1) === trackId, short(r.replies[0]));

    priceBefore = priceAsked.length;
    r = await say(name(ex.price), { member: who, gap: HOUR });
    check(`D6 ${lang} "${name(ex.price)}": a price is asked for and given`, priceAsked.length === priceBefore + 1 && /60[.,]?000/.test(r.replies.join(' ')), short(r.replies[0]));

    const docsBefore = asked.length;
    modelSays = lang === 'de' ? 'Das Handbuch behandelt es im vierten Teil.' : 'The handbook covers it in part four.';
    r = await say(name(ex.documents).replace('...', 'TLS'), { member: who, gap: HOUR });
    check(`D6 ${lang} "${name(ex.documents).replace('...', 'TLS')}": the documents are asked`, asked.length === docsBefore + 1 && r.replies.length >= 1, short(r.replies.join(' / ')));

    r = await say(name(ex.status), { member: who, gap: HOUR });
    check(`D6 ${lang} "${name(ex.status)}": she says how much she holds`, (r.replies[0] ?? '').startsWith(opens((lang === 'de' ? DE : EN)['status'] ?? '')), short(r.replies[0]));

    const pendingBefore = await countPendingRequests(db);
    r = await say(name(ex.publish), { member: who, gap: HOUR });
    const asks = r.replies[0] ?? '';
    r = await say(lang === 'de' ? 'ja' : 'yes', { member: who });
    check(`D6 ${lang} "${name(ex.publish)}": she asks, and "yes" files a request for the operator`, asks.length > 0 && (await countPendingRequests(db)) === pendingBefore + 1, short(r.replies.join(' / ')));
    const filed = (await listRequests(db)).find((q) => q.memberId === who && q.status === 'pending');
    if (filed) await decide(async (fn) => fn(db) as never, filed.id, true, 'operator', null);

    r = await say(name(ex.takeBack), { member: who, gap: HOUR });
    check(`D6 ${lang} "${name(ex.takeBack)}": said plainly, it is taken back at once`, (r.replies[0] ?? '').startsWith(approvalLine('requestCancelled', lang)) || (r.replies[0] ?? '').startsWith(opens((lang === 'de' ? DE : EN)['unpublished'] ?? '')), short(r.replies[0]));

    // A single post: reply to it and say the words. A member who is not publishing.
    const single = `single-${lang}`;
    const post = await say('one post worth keeping', { member: single, gap: HOUR, post: true });
    const singleBefore = (await listRequests(db)).filter((q) => q.memberId === single).length;
    r = await say(ex.single, { member: single, quote: { itemId: post.itemId, fromBot: false, by: single } });
    const after = (await listRequests(db)).filter((q) => q.memberId === single);
    check(`D6 ${lang} reply to a post and say "${ex.single}": a request for that one post`, after.length === singleBefore + 1 && r.replies.length >= 1, short(r.replies.join(' / ')));
  }
  webResults = null;

  // ── D7. No reply names a command without the plain wording beside it ─────
  console.log('   (the rule: wherever she names a command she also says it can simply be said)');
  const COMMAND = /(?<![\w/])\/(?:publish|unpublish|status|search|help|hide|delete|undo|restore)\b/;
  const PLAIN = /\b(?:say|saying|tell me|ask me|just talk|plain words|reply to it|sag|sage|frag|sprich|antworte|normalen worten)\b/i;
  const bare = (text: string): boolean => COMMAND.test(text) && !PLAIN.test(text);
  const offenders = [...new Set(everything)].filter(bare);
  check(`D7 none of the ${String(new Set(everything).size)} distinct replies this run produced names a bare command`, offenders.length === 0, offenders.map((t) => short(t, 70)).join(' || '));
  const shipped: [string, string][] = [];
  for (const [lang, strings] of Object.entries(DEFAULT_INTERACTION.persona)) {
    for (const [key, text] of Object.entries(strings as Record<string, string>)) shipped.push([`${lang}.${key}`, text]);
  }
  for (const lang of ['en', 'de']) {
    for (const key of ['standingWaiting', 'standingAlreadyActive', 'agree', 'singlePublishedDirectly', 'asksFirst'] as const) {
      try {
        shipped.push([`approval.${lang}.${key}`, approvalLine(key as never, lang)]);
      } catch {
        // A key that takes arguments is covered by the replies collected above.
      }
    }
  }
  shipped.push(['arrival', arrivalNotice('Cinderella')]);
  const shippedBare = shipped.filter(([, text]) => bare(text));
  check(`   nor does any of the ${String(shipped.length)} shipped texts`, shippedBare.length === 0, shippedBare.map(([k]) => k).join(', '));
  check('   CONTROL: the rule does catch a bare command', bare('Send /unpublish to take it back.') && !bare('Tell me to take it back, or use /unpublish as the quick way.'));
  // Only the RESTORE prompt may still say it, because there it is true: bringing back what
  // was already approved needs no second approval, which D2 above drives to the end.
  const done = shipped.filter(([, text]) => /and it is done|und es ist erledigt|und es ist getan/i.test(text)).map(([k]) => k);
  check('   "Say yes and it is done" is gone from every prompt that now waits for the operator', done.every((k) => k.endsWith('.restoreConfirm')), done.join(', '));

  /* ════════════════════════════════════════════════════════════════════════ */
  console.log('\nD8. Stored texts that are older than the defaults');
  const OLD_PRICE_LINE = '🌙 The markets are out of earshot just now. Try again in a moment.';
  check('   the list of former defaults is there', FORMER_DEFAULT_COUNT >= 178, String(FORMER_DEFAULT_COUNT));
  check('   a text this project once shipped is recognised as such', wasShippedDefault('en', 'priceUnavailable', OLD_PRICE_LINE));
  check('   CONTROL: a text the operator wrote is not', !wasShippedDefault('en', 'priceUnavailable', 'The markets are asleep, try later.'));
  check('   CONTROL: nor is a shipped text under a different key', !wasShippedDefault('en', 'status', OLD_PRICE_LINE));
  await db.query(
    `INSERT INTO settings (key, value) VALUES ('interaction', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [
      JSON.stringify({
        ...DEFAULT_INTERACTION,
        projectUrl: 'https://github.com/saschadaemgen/cinderella',
        botLabel: '(SimpleX & Matrix AI Bot Suite)',
        persona: {
          en: {
            ...EN,
            priceUnavailable: OLD_PRICE_LINE,
            help: 'OLD for {wake}.\n\n{consent}\n\n{commands}',
            published: 'My own line, written by the operator.',
          },
          de: { ...DE },
        },
      }),
    ],
  );
  const storedBefore = ((await db.query<{ value: { persona: Record<string, Record<string, string>> } }>(`SELECT value FROM settings WHERE key = 'interaction'`)).rows[0]?.value.persona ?? {});
  const stale = staleStoredTexts({ persona: storedBefore });
  check('   before: the stored record is found to hold copies, a former default and an old help', stale.some((x) => x.why === 'copy') && stale.some((x) => x.key === 'priceUnavailable' && x.why === 'former') && stale.some((x) => x.key === 'help' && x.why === 'old-help'), `${String(stale.length)} stale`);
  const reloaded = await InteractionService.load(db);
  const now = reloaded.get();
  check('   after loading: the former default is today\'s text', now.persona['en']?.priceUnavailable === EN['priceUnavailable']);
  check('   the old help template is today\'s first line', now.persona['en']?.help === EN['help']);
  check('   the operator\'s own text is left exactly as he wrote it', now.persona['en']?.published === 'My own line, written by the operator.');
  check('   the repository address followed the rename', now.projectUrl === 'https://github.com/saschadaemgen/CIND3R3LLA');
  check('   a value the operator set is not touched', now.botLabel === '(SimpleX & Matrix AI Bot Suite)');
  const storedAfter = ((await db.query<{ value: { persona: Record<string, Record<string, string>> } }>(`SELECT value FROM settings WHERE key = 'interaction'`)).rows[0]?.value.persona ?? {});
  check('   the stored record now holds ONLY what the operator wrote', Object.keys(storedAfter['en'] ?? {}).join(',') === 'published' && Object.keys(storedAfter['de'] ?? {}).length === 0, JSON.stringify(Object.keys(storedAfter['en'] ?? {})));
  const audits = async (): Promise<number> =>
    Number(((await db.query<{ n: string }>(`SELECT count(*)::text AS n FROM audit_log WHERE action = 'interaction.stored-texts-updated'`)).rows[0]?.n) ?? '0');
  check('   and the rewrite is in the audit log, once', (await audits()) === 1);
  await InteractionService.load(db);
  check('   a second start finds nothing to do and writes nothing', (await audits()) === 1);

  /* ════════════════════════════════════════════════════════════════════════ */
  console.log('\nE. The approval switch, and what it does to requests that are waiting');
  const waitingBefore = await countPendingRequests(db);
  await publish('kim');
  check('E1 with approval on, a request waits', (await countPendingRequests(db)) === waitingBefore + 1);
  await setNeedsApproval(db, GROUP, false);
  check('   switching approval off approves nothing: it still waits', (await countPendingRequests(db)) === waitingBefore + 1);
  await say('written while waiting', { member: 'kim', post: true });
  const publicOf = async (member: string): Promise<number> =>
    Number(((await db.query<{ n: string }>(`SELECT count(*)::text AS n FROM published_messages WHERE sender_member_id = $1`, [member])).rows[0]?.n) ?? '0');
  check('   and nothing of that member is public', (await publicOf('kim')) === 0);
  r = await publish('lea');
  await say('written after asking', { member: 'lea', post: true });
  check('   a NEW request takes effect at once', (await countPendingRequests(db)) === waitingBefore + 1 && (await publicOf('lea')) === 1, short(r.replies[0]));
  check('   and she no longer says the operator approves first', !/operator/i.test(r.replies.join(' ')), short(r.replies[0], 160));
  await setNeedsApproval(db, GROUP, true);
  check('   switching approval back on takes nothing back', (await publicOf('lea')) === 1);

  resetIntentResolver();
  await pg.close();
  // Referenced so an unused import cannot hide a predicate this harness is meant to pin.
  void [asksAboutWeather, asksWhatSheCanDo, unknownResult, setIntentResolver, ruleResolver];

  console.log(failures === 0 ? '\nAll visitor checks passed.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
