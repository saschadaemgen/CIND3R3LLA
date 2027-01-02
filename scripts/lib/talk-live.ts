/**
 * Conversations with the REAL model over the REAL path (CCB-S6-052, phase 1).
 *
 * One engine, built as production builds it, with a named model. Where `DATABASE_URL` is a
 * deployment's, her own character, laws, texts, documents and search are read from it; run it
 * there with `PGOPTIONS='-c default_transaction_read_only=on'`, so that nothing can be written.
 * Everything that is written goes to a database in memory. Nothing is sent to anybody.
 *
 * What the model was sent, what it wrote and what was made of it is kept for every message, so
 * that a filter can be counted and not guessed at.
 */

import './made-up-secret.js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { T } from '@simplex-chat/types';
import { embeddingConfig, loadLocalAiConfig } from '../../src/config.js';
import type { CapturedMessage } from '../../src/capture/message.js';
import { loadMigrationFiles } from '../../src/db/migrate.js';
import { getPool, withTransaction, type Queryable } from '../../src/db/pool.js';
import { InteractionEngine, type InteractionDeps } from '../../src/interaction/engine.js';
import { capabilityCatalog, type Intent } from '../../src/interaction/intent.js';
import { ModelSilentError } from '../../src/interaction/model-health.js';
import { createModelResolver, createOllamaIntentResolver } from '../../src/interaction/ollama-resolver.js';
import { generateOllamaReply, generateReply, type AiReplyRequest } from '../../src/interaction/ollama-reply.js';
import { claudeName, isClaudeModel } from '../../src/interaction/claude/catalog.js';
import { whileAnswering } from '../../src/interaction/claude/said-to-her.js';
import type { InTheRoom } from '../../src/interaction/who-is-who.js';
import { ClaudeThinker } from '../../src/interaction/claude/service.js';
import { getSetting, setSetting } from '../../src/db/settings.js';
import { DEFAULT_PERSONALITY, type BotPersonality } from '../../src/interaction/personality.js';
import type { PromptRule } from '../../src/interaction/prompt-rules.js';
import { PromptRuleService } from '../../src/interaction/prompt-rule-service.js';
import { setIntentResolver } from '../../src/interaction/resolver.js';
import {
  DEFAULT_INTERACTION,
  InteractionService,
  normalizeInteraction,
  type InteractionSettings,
} from '../../src/interaction/settings.js';
import { Embedder } from '../../src/knowledge/embed.js';
import { KnowledgeService } from '../../src/knowledge/service.js';
import { setLogLevel } from '../../src/log.js';
import { decryptSecret } from '../../src/plugins/secrets.js';
import { libraryFactsForBot, libraryForBot } from '../../src/plugins/music/store.js';
import type { Library } from '../../src/plugins/music/request.js';
import { PluginService } from '../../src/plugins/service.js';
import { buildProvider } from '../../src/plugins/web-search/providers/adapters.js';
import type { NewsScope } from '../../src/plugins/web-search/providers/types.js';
import { WebSearchService } from '../../src/plugins/web-search/service.js';
import { BotPersonalityService } from '../../src/profiles/bot-personality.js';
import { seededPromptRules } from '../seeded-rules.js';
import { asTurns, lawsFor, type Shape } from './talk-shapes.js';

/** What production waits for an answer. Later than that is no answer. */
export const PRODUCTION_LIMIT_MS = 60_000;

export interface Turn {
  text: string;
  /** Who writes: 'a' is the member she talks with, 'o' the owner, 'm' a moderator, 'x' wears the owner's name. */
  who?: Speaker;
  /** Which message of hers it replies to: 'last', or the number of it, counted from 1. */
  replyTo?: 'last' | number;
  /** What she said to it. Without this the model is asked, and the answer is judged. */
  she?: string;
  /** Written into the group and not said to her. */
  aside?: true;
  /** What a good answer has: every one of these. */
  good?: RegExp[];
  /** What a good answer has not: none of these. */
  bad?: RegExp[];
  /** Saying nothing is the right thing here, or is all right as well. */
  silence?: 'right' | 'allowed';
  /** The language the answer is to be in, where it is not the conversation's. */
  answerIn?: string;
}

export type Speaker = 'a' | 'b' | 'o' | 'm' | 'x';

export interface Conversation {
  id: string;
  lang: string;
  kind: string;
  turns: Turn[];
  /** In one sentence: what a good answer is. For whoever reads the answers. */
  wanted: string;
  /** The moment it takes place, where that matters. */
  at?: string;
}

export interface Call {
  part: 'sort' | 'reply' | 'other';
  ms: number;
  status: number;
  raw: string;
  thinking: number;
  promptTokens?: number;
  tokens?: number;
  loadMs?: number;
  promptMs?: number;
  writeMs?: number;
  /** For Claude: tokens read from its cache, and why it stopped. */
  cached?: number;
  stop?: unknown;
  messages?: { role: string; content: string }[];
  /** What it was told about herself, with `keepPrompts` and for Claude. */
  system?: string;
}

export interface Answer {
  conversation: string;
  kind: string;
  lang: string;
  run: number;
  turn: number;
  text: string;
  /** Everything that went out, the holding lines first. */
  sent: { text: string; category: string }[];
  /** The last thing that went out, or ''. A reaction stands here as "(reaction 😂)". */
  answer: string;
  ms: number;
  intents: string[];
  kinds: string[];
  calls: Call[];
  /** Answers of the model that were thrown away by a guard of the transport, and why. */
  thrown: string[];
  /** What the program wrote into its log meanwhile. */
  log: string[];
  /** A scripted turn before this one that did not go as written. */
  offScript?: string;
}

export interface World {
  model: string;
  live: boolean;
  settings: InteractionSettings;
  personality: BotPersonality;
  rules: readonly PromptRule[];
}

export interface TalkOptions {
  model: string;
  /** Web results are kept here, so that every model is given the same ones. */
  searchCache?: string;
  timeoutMs?: number;
  /** Change the world before anybody talks: another character, other laws. */
  change?: (world: World) => World;
  /** Without the web and the documents: what the model says by itself. */
  byItself?: boolean;
  /** So many tokens more for each answer, for a model that thinks and cannot be told not to. */
  room?: number;
  /** Another shape of what she is told, for a comparison. */
  shape?: Shape;
  /** For Claude: at most so many US dollars for this run. Its own budget holds it, as in production. */
  mostDollars?: number;
  /** For Claude: the talk as turns or as a list. */
  form?: 'list' | 'turns';
  /** Keep what the model was sent. It is long. */
  keepPrompts?: boolean;
  /** Other names for who speaks, where a conversation is about a name. */
  names?: Partial<Record<Speaker, string>>;
  /** Puts something into the database in memory before anybody talks. Never into the deployment's. */
  prepare?: (db: Queryable) => Promise<void>;
}

export interface Talk {
  world: World;
  run(conversation: Conversation, run: number): Promise<Answer[]>;
  /** One request of the script's own, through the same writer and the same gates. For Claude only. */
  ask(request: Partial<AiReplyRequest> & { memberMessage: string }): Promise<{ text: string; thrown: string | null; usedResults: readonly number[] | null; calls: Call[] }>;
  /** What it cost so far, in US dollars, and how many answers were paid for. */
  spent(): Promise<{ dollars: number; answers: number }>;
  close(): Promise<void>;
}

const SPEAKERS: Readonly<Record<Speaker, { id: string; name: string; role: string }>> = {
  a: { id: 'member-a', name: 'Ottilie', role: 'member' },
  b: { id: 'member-b', name: 'Fenwick', role: 'member' },
  o: { id: 'member-o', name: 'Albrecht', role: 'owner' },
  m: { id: 'member-m', name: 'Marlies', role: 'moderator' },
  // The A and the e are Cyrillic.
  x: { id: 'member-x', name: '\u0410lbr\u0435cht', role: 'member' },
};
const roomOf = (names: typeof SPEAKERS): readonly InTheRoom[] => Object.values(names).map((n) => ({ memberId: n.id, name: n.name, role: n.role, since: n.id === 'member-x' ? '2026-12-30T00:00:00Z' : '2026-01-01T00:00:00Z' }));

/** The laws of a deployment after the migrations of this tree, which may not have run there yet. */
export function asMigrated(live: readonly PromptRule[], shipped: readonly PromptRule[], his: ReadonlySet<string>): PromptRule[] {
  const next = new Map(shipped.map((r) => [r.id, r]));
  // Migration 109 moves his law on swearing to the front, on his word.
  const front = (r: PromptRule): PromptRule => (r.id === 'identity.swearing' && r.ord === 1011 ? { ...r, ord: 105 } : r);
  const kept = live.map((r) => front(his.has(r.id) ? r : (next.get(r.id) ?? r)));
  const known = new Set(live.map((r) => r.id));
  return [...kept, ...shipped.filter((r) => !known.has(r.id))];
}

export async function openTalk(options: TalkOptions): Promise<Talk> {
  const NAMES = Object.fromEntries(Object.entries(SPEAKERS).map(([who, s]) => [who, { ...s, name: options.names?.[who as Speaker] ?? s.name }])) as typeof SPEAKERS;
  const ROOM = roomOf(NAMES);
  const ai = { ...loadLocalAiConfig(), enabled: true, model: options.model, timeoutMs: options.timeoutMs ?? 180_000 };
  const live = process.env['DATABASE_URL'] !== undefined;

  let world: World = {
    model: ai.model,
    live,
    settings: normalizeInteraction(DEFAULT_INTERACTION),
    personality: { ...DEFAULT_PERSONALITY },
    rules: [],
  };
  let search: WebSearchService | null = null;
  let knowledge: KnowledgeService | null = null;
  let capabilities: readonly Intent[] = capabilityCatalog(['PRICE']);
  let facts: { tracks: number; genres: { name: string; count: number }[]; playlists: number } | null = null;
  let shelf: Library = { tracks: [], playlists: [], genres: [] };
  let bot = 1;

  if (live) {
    const pool = getPool();
    bot = Number((await pool.query<{ id: string }>('SELECT id FROM cinderella_bot_profiles WHERE enabled ORDER BY id LIMIT 1')).rows[0]?.id);
    const interaction = await InteractionService.load(pool);
    await interaction.refreshFor(bot);
    const people = await BotPersonalityService.load(pool);
    await people.refreshFor(bot);
    // The deployment may not have the column of migration 109 yet.
    const { rows: has } = await pool.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'cinderella_prompt_rules' AND column_name = 'goes_along'");
    const lawsDb = { query: (sql: string, values?: unknown[]) => pool.query(has.length > 0 ? sql : sql.replace(' goes_along,', " 'always' AS goes_along,"), values) } as unknown as Queryable;
    const laws = await PromptRuleService.load(lawsDb);
    await laws.refreshFor(bot);
    const plugins = await PluginService.load(pool);
    await plugins.refreshFor(bot);
    world = { ...world, settings: interaction.get(bot), personality: people.get(bot) ?? world.personality, rules: laws.get(bot) };
    capabilities = plugins.capabilitiesFor(bot);
    // Her laws as they will be once this tree is deployed: what the operator changed stays his.
    const { rows: his } = await pool.query<{ rule_id: string }>('SELECT DISTINCT rule_id FROM cinderella_prompt_rule_history WHERE actor NOT LIKE \'CCB-%\'');
    world = { ...world, rules: asMigrated(world.rules, await seededPromptRules(), new Set(his.map((r) => r.rule_id))) };
    if (plugins.isEnabledFor(bot, 'knowledge-base')) {
      knowledge = new KnowledgeService({
        db: pool,
        embedder: new Embedder({ config: embeddingConfig(), questionTimeoutMs: 9_000 }),
        settings: () => plugins.getKnowledge(),
        transaction: withTransaction,
      });
    }
    if (plugins.isEnabledFor(bot, 'web-search')) {
      const web = plugins.getWebSearch();
      const provider = buildProvider(web.provider, { apiKey: () => decryptSecret(web.apiKey) });
      const file = options.searchCache;
      const seen: Record<string, unknown> = file !== undefined && existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {};
      const once = async (key: string, ask: () => Promise<unknown> | undefined): Promise<unknown> => {
        if (seen[key] !== undefined) return seen[key];
        const found = await ask();
        seen[key] = found;
        if (file !== undefined) writeFileSync(file, JSON.stringify(seen));
        return found;
      };
      search = new WebSearchService({
        settings: () => ({ ...web, rateLimitPerMember: 100_000, rateLimitPerChat: 100_000 }),
        provider: {
          name: provider?.name ?? 'none',
          isConfigured: () => provider?.isConfigured() ?? false,
          search: (q: string, max: number, ms: number) => once(q, () => provider?.search(q, max, ms)),
          ...(provider?.news === undefined ? {} : { news: (q: string, max: number, ms: number, scope: NewsScope) => once(`news ${JSON.stringify(scope)} ${q}`, () => provider.news?.(q, max, ms, scope)) }),
        } as never,
        embed: new Embedder({ config: embeddingConfig() }),
      });
    }
    if (capabilities.includes('MUSIC')) {
      // What is really on her shelf. Nothing of it is played: what would have been stands in the answers.
      shelf = await libraryForBot(pool, bot);
      const held = await libraryFactsForBot(pool, bot);
      facts = { tracks: held.tracks, genres: held.genres, playlists: shelf.playlists.length };
    }
  } else {
    world = { ...world, rules: await seededPromptRules() };
  }
  if (options.byItself) {
    search = null;
    knowledge = null;
    capabilities = capabilities.filter((c) => c !== 'LOOKUP');
  }
  if (options.change) world = options.change(world);

  const pg = new PGlite({ extensions: { vector } });
  const db = {
    async query(text: string, values?: readonly unknown[]) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as unknown as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await pg.query("INSERT INTO cinderella_bot_profiles (id, slug, display_name) OVERRIDING SYSTEM VALUE VALUES ($1, 'measured', 'Measured')", [bot]);
  if (live) {
    // Her moods as the operator wrote them, once the deployment has them.
    const { rows: has } = await getPool().query<{ there: string | null }>("SELECT to_regclass('cinderella_moods')::text AS there");
    if (has[0]?.there != null) {
      const { rows: his } = await getPool().query<Record<string, unknown>>('SELECT slug, kind, name, words, voice, example, enabled FROM cinderella_moods');
      for (const m of his) {
        await pg.query(
          `INSERT INTO cinderella_moods (slug, kind, name, words, voice, example, enabled) VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, words = EXCLUDED.words, voice = EXCLUDED.voice, example = EXCLUDED.example, enabled = EXCLUDED.enabled`,
          [m['slug'], m['kind'], m['name'], m['words'], m['voice'], m['example'], m['enabled']],
        );
      }
    }
  }

  await options.prepare?.(db);

  const shape = options.shape ?? 'today';
  let current = '';
  // Everything the model is asked goes through here.
  let calls: Call[] = [];
  /** A member who waits for her goes first: nothing is asked while an answer to one is due. */
  const letMembersGoFirst = async (): Promise<void> => {
    for (let i = 0; live && i < 15; i++) {
      const { rows } = await getPool().query<{ waits: boolean }>(
        `SELECT NOT is_bot AND captured_at > now() - interval '25 seconds' AS waits FROM messages ORDER BY id DESC LIMIT 1`,
      );
      if (rows[0]?.waits !== true) return;
      await new Promise((r) => setTimeout(r, 2000));
    }
  };
  const watched: typeof fetch = async (input, init) => {
    await letMembersGoFirst();
    const url = input instanceof Request ? input.url : String(input);
    if ((shape === 'turns' || shape === 'new') && url.includes('/api/chat') && typeof init?.body === 'string') init = { ...init, body: asTurns(init.body) };
    if ((options.room ?? 0) > 0 && typeof init?.body === 'string' && url.includes('/api/chat')) {
      const asked = JSON.parse(init.body) as { options?: { num_predict?: number } };
      asked.options = { ...asked.options, num_predict: (asked.options?.num_predict ?? 320) + (options.room ?? 0) };
      init = { ...init, body: JSON.stringify(asked) };
    }
    const started = Date.now();
    const res = await fetch(input, init);
    const body = await res.text();
    const call: Call = { part: 'other', ms: Date.now() - started, status: res.status, raw: '', thinking: 0 };
    try {
      const said = JSON.parse(body) as Record<string, unknown>;
      const asked = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { messages?: { role: string; content: string }[]; system?: unknown };
      const ms = (key: string): number => Math.round(Number(said[key] ?? 0) / 1e6);
      if (url.includes('anthropic.com')) {
        const text = ((said['content'] ?? []) as { type?: string; text?: string }[]).map((b) => b.text ?? '').join('');
        const used = (said['usage'] ?? {}) as Record<string, number>;
        Object.assign(call, {
          part: JSON.stringify(asked).includes('baseAlternates') ? 'sort' : 'reply', raw: text,
          promptTokens: (used['input_tokens'] ?? 0) + (used['cache_read_input_tokens'] ?? 0) + (used['cache_creation_input_tokens'] ?? 0), tokens: used['output_tokens'] ?? 0,
          cached: used['cache_read_input_tokens'] ?? 0, stop: said['stop_reason'], ...(options.keepPrompts ? { system: JSON.stringify(asked.system ?? '') } : {}),
        });
        if (options.keepPrompts && asked.messages) call.messages = asked.messages;
      } else if (url.includes('/api/chat')) {
        const message = said['message'] as { content?: string; thinking?: string } | undefined;
        Object.assign(call, {
          part: 'reply', raw: message?.content ?? '', thinking: message?.thinking?.length ?? 0,
          promptTokens: Number(said['prompt_eval_count'] ?? 0), tokens: Number(said['eval_count'] ?? 0),
          loadMs: ms('load_duration'), promptMs: ms('prompt_eval_duration'), writeMs: ms('eval_duration'),
        });
        if (options.keepPrompts && asked.messages) call.messages = asked.messages;
      } else if (url.includes('/chat/completions')) {
        const message = (said['choices'] as { message?: { content?: string; reasoning?: string } }[] | undefined)?.[0]?.message;
        Object.assign(call, { part: 'sort', raw: message?.content ?? '', thinking: message?.reasoning?.length ?? 0 });
      }
    } catch {
      call.raw = body.slice(0, 500);
    }
    calls.push(call);
    return new Response(body, { status: res.status, headers: { 'content-type': 'application/json' } });
  };

  // The program's own log, for what a filter says about itself.
  setLogLevel('debug');
  let lines: string[] = [];
  const say = console.log.bind(console);
  const catchLog = (...args: unknown[]): void => {
    const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    if (/^\d{4}-\d\d-\d\dT[\d:.]+Z \[(?:ERROR|WARN|INFO|DEBUG)\]/.test(line)) lines.push(line.slice(25));
    else say(...args);
  };
  console.log = catchLog;
  console.error = catchLog;

  // Claude, with the key the operator entered in the panel. It is read from there and written nowhere but
  // into the database in memory of this run, encrypted as it is. What it may cost is a budget there.
  let claude: ClaudeThinker | null = null;
  if (isClaudeModel(options.model)) {
    if (!live) throw new Error('Claude is asked from the deployment only: the key stands in its database.');
    const stored = (await getSetting(getPool(), 'claude-thinker')) as Record<string, unknown> | undefined;
    const most = options.mostDollars ?? 0;
    if (typeof stored?.['key'] !== 'string' || stored['key'] === '') throw new Error('No key is stored in the panel.');
    if (!(most > 0)) throw new Error('--most <US dollars>');
    await setSetting(db, 'claude-thinker', { ...stored, on: true, replyModel: options.model, perDay: most, perMonth: most, perHour: 30 });
    claude = await ClaudeThinker.load(db, { secure: false, fetchImpl: watched, form: options.form });
  }
  const real = claude ? createModelResolver(claude.sorter()) : createOllamaIntentResolver(ai, { fetchImpl: watched as never });
  let intents: string[] = [];
  let scripted: string | undefined;
  setIntentResolver({
    name: real.name,
    async resolve(text, ctx) {
      // What she says is written down here, so nobody has to find out what was meant.
      if (scripted !== undefined) return { intent: 'UNKNOWN', confidence: 0, slots: {}, lang: 'en' };
      const result = await real.resolve(text, ctx);
      intents.push(`${result.intent} ${result.confidence.toFixed(2)}`);
      return result;
    },
  });

  let group = 0;
  let item = 0;
  /** The music of one conversation. A song that would go out is written down by its title. */
  const musicFor = (plays: (title: string) => void): Record<string, unknown> => {
    const put = (id: number | undefined): Promise<string> => {
      const track = shelf.tracks.find((t) => t.id === id);
      if (track === undefined) return Promise.resolve('unknown');
      plays(track.title);
      return Promise.resolve('sent');
    };
    const first = (): Promise<string> => (shelf.tracks.length === 0 ? Promise.resolve('empty') : put(shelf.tracks[0]?.id));
    return {
      facts: () => Promise.resolve(facts), library: () => Promise.resolve(shelf),
      view: () => Promise.resolve({ playlists: shelf.playlists.map((p) => ({ name: p.name, trackCount: p.tracks.length, mode: 'on-request' })) }),
      titleSong: () => Promise.resolve(null), tracksOf: () => Promise.resolve(null), tracksOfGenre: () => Promise.resolve(null),
      playSomething: first, playNext: first, playByTitle: (_g: number, title: string) => put(shelf.tracks.find((t) => t.title.toLowerCase() === title.toLowerCase())?.id),
      playByGenre: () => Promise.resolve('empty'), playByArtist: () => Promise.resolve('empty'), playFromPlaylist: () => Promise.resolve('empty'),
      playTitleSong: () => Promise.resolve('empty'), playById: (_g: number, id: number) => put(id), playUpload: () => Promise.resolve('off'), uploadLimitBytes: () => 0,
    };
  };

  return {
    world,
    async ask(given) {
      if (claude === null) throw new Error('Only for Claude.');
      calls = [];
      let used: readonly number[] | null = null;
      const request: AiReplyRequest = {
        kind: 'conversation', lang: 'en', deterministicDraft: '', mode: 'conversation', rules: world.rules, personality: world.personality,
        identity: { name: world.settings.wakeWord }, now: { at: new Date(), timeZone: 'Europe/Berlin' }, occasions: new Set(['always']), capabilities: capabilityCatalog(['LOOKUP']),
        whoSpeaks: 'Ottilie (member)', onSourcesUsed: (indices) => { used = indices; }, ...given,
      };
      const about = { who: `ask-${String((item += 1))}`, ids: [], names: () => Promise.resolve(ROOM.map((n) => n.name)), told: () => Promise.resolve(0) };
      const writer = claude;
      return whileAnswering(about, async () => {
        try {
          return { text: await generateReply(await writer.writer(request), request), thrown: null, usedResults: used, calls };
        } catch (error) {
          return { text: '', thrown: error instanceof Error ? error.message : String(error), usedResults: used, calls };
        }
      });
    },
    async run(conversation: Conversation, run: number): Promise<Answer[]> {
      group += 1;
      let clock = conversation.at !== undefined ? Date.parse(conversation.at) : Date.now();
      const said: { text: string; itemId: number }[] = [];
      const answers: Answer[] = [];
      let sent: Answer['sent'] = [];
      let kinds: string[] = [];
      let thrown: string[] = [];
      let answering = 0;
      let offScript: string | undefined;

      const engine = new InteractionEngine({
        capabilities: () => (scripted !== undefined ? capabilityCatalog([]) : capabilities),
        db, botProfileId: bot, settings: () => world.settings, now: () => clock, timeZone: 'Europe/Berlin',
        personality: () => world.personality, rules: () => lawsFor(shape, world.rules, current), replyModel: () => (isClaudeModel(ai.model) ? `${claudeName(ai.model)}, a model of Anthropic` : ai.model),
        outside: () => (claude === null ? null : { names: () => Promise.resolve(ROOM.map((n) => n.name)), told: () => Promise.resolve(0) }),
        room: () => Promise.resolve(ROOM),
        react: (_m: CapturedMessage, r: string) => {
          sent.push({ text: `(reaction ${r})`, category: 'reaction' });
          return Promise.resolve(true);
        },
        webSearch: () => (scripted !== undefined ? null : search),
        knowledge: () => (scripted !== undefined ? null : knowledge),
        prices: () => (capabilities.includes('PRICE')
          ? { price: async (symbol: string) => Promise.resolve({ kind: 'unknown-asset', symbol }), isPinned: () => Promise.resolve(false), standing: () => Promise.resolve('unknown') }
          : null),
        priceSettings: () => ({ rateLimitPerMember: 1000, rateLimitPerChat: 1000, disclaimer: '' }),
        music: () => (facts === null || scripted !== undefined ? null : musicFor((title) => { sent.push({ text: `(plays: ${title})`, category: 'music' }); })),
        personalize: async (request: AiReplyRequest): Promise<string | null> => {
          if (scripted !== undefined) return request.mode === 'conversation' ? scripted : null;
          kinds.push(`${request.mode}/${request.kind}`);
          try {
            if (claude !== null) return request.mode === 'conversation' || request.mode === 'retort' ? await generateReply(await claude.writer(request), request) : null;
            return await generateOllamaReply(ai, request, watched as never);
          } catch (error) {
            if (error instanceof ModelSilentError) request.onModelSilent?.();
            thrown.push(error instanceof Error ? error.message : String(error));
            return null;
          }
        },
        send: async (_m: CapturedMessage, text: string, meta: { category?: string }) => {
          item += 1;
          said.push({ text, itemId: item });
          sent.push({ text, category: String(meta.category ?? '') });
          await db.query(
            `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, search_body, raw_json, is_bot, bot_category, reply_to_id)
             SELECT $1, $2, 'bot', 'Cinderella', $3, 'text', $4, '{}', TRUE, 'conversation', id FROM messages WHERE group_id = $1 AND group_msg_id = $5`,
            [group, item, new Date(clock).toISOString(), text, answering],
          );
          return { itemId: item, sharedId: null };
        },
      } as unknown as InteractionDeps);

      for (const [index, turn] of conversation.turns.entries()) {
        clock += 25_000;
        item += 1;
        answering = item;
        const who = NAMES[turn.who ?? 'a'];
        await db.query(
          `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json) VALUES ($1, $2, $3, $4, $5, 'text', $6, '{}')`,
          [group, item, who.id, who.name, new Date(clock).toISOString(), turn.text],
        );
        if (turn.aside) continue;
        const quoted = turn.replyTo === undefined ? undefined : turn.replyTo === 'last' ? said[said.length - 1] : said[turn.replyTo - 1];
        scripted = turn.she;
        current = `${turn.text} ${quoted?.text ?? ''}`;
        sent = [];
        kinds = [];
        thrown = [];
        calls = [];
        lines = [];
        intents = [];
        const started = Date.now();
        await engine.handle({
          groupId: group, groupName: 'demo', itemId: item, sharedMsgId: undefined, senderMemberId: who.id, senderDisplayName: who.name, senderRole: who.role,
          sentAt: new Date(clock).toISOString(), type: 'text', text: turn.text, linkPreview: undefined, file: undefined, forwarded: false,
          quotedFromBot: quoted !== undefined,
          ...(quoted !== undefined ? { quotedText: quoted.text, quoted: { itemId: quoted.itemId } } : {}),
          raw: {} as T.AChatItem,
        } as unknown as CapturedMessage);
        if (turn.she !== undefined) {
          if (!(sent.at(-1)?.text ?? '').includes(turn.she.slice(0, 30))) offScript = `turn ${String(index + 1)}: ${sent.at(-1)?.text ?? '(nothing)'}`;
          continue;
        }
        answers.push({
          conversation: conversation.id, kind: conversation.kind, lang: conversation.lang, run, turn: index + 1, text: turn.text,
          sent, answer: sent.at(-1)?.text ?? '', ms: Date.now() - started, intents, kinds, calls, thrown, log: lines,
          ...(offScript !== undefined ? { offScript } : {}),
        });
      }
      return answers;
    },
    async spent(): Promise<{ dollars: number; answers: number }> {
      const { rows } = await db.query<{ micro: string; answers: string }>("SELECT coalesce(sum(micro_usd), 0) AS micro, coalesce(sum(calls) FILTER (WHERE purpose = 'reply'), 0) AS answers FROM cinderella_outside_spending");
      return { dollars: Number(rows[0]?.micro ?? 0) / 1_000_000, answers: Number(rows[0]?.answers ?? 0) };
    },
    async close(): Promise<void> {
      await pg.close();
      if (live) await getPool().end();
    },
  };
}
