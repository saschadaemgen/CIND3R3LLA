/**
 * The questions of 27 December, against the REAL model (CCB-S6-041 part 1).
 *
 * The same engine as `verify:thread`, with the production router and the production model. Where
 * `DATABASE_URL` is the deployment's, her own character, texts and search key are read from it
 * and the search is the real one; everything that is written goes to a database in memory. Run
 * it there with `PGOPTIONS='-c default_transaction_read_only=on'`, so that nothing can be.
 *
 *   npx tsx scripts/verify-thread-live.ts <scene> [runs] [en|de]
 *   scenes: offer amd summer why sums anom images mean repeat time no
 *
 * It imports nothing that is new with this briefing, so it runs against older code too.
 *
 * READ THE ANSWERS. The count is a pattern's opinion. Needs Ollama; not in the offline set.
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { T } from '@simplex-chat/types';
import { closePool, getPool, type Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog } from '../src/interaction/intent.js';
import { setIntentResolver } from '../src/interaction/resolver.js';
import { createOllamaIntentResolver } from '../src/interaction/ollama-resolver.js';
import { DEFAULT_INTERACTION, InteractionService, normalizeInteraction, type InteractionSettings } from '../src/interaction/settings.js';
import { generateOllamaReply, type AiReplyRequest } from '../src/interaction/ollama-reply.js';
import { DEFAULT_PERSONALITY, type BotPersonality } from '../src/interaction/personality.js';
import { BotPersonalityService } from '../src/profiles/bot-personality.js';
import { WebSearchService } from '../src/plugins/web-search/service.js';
import { normalizeWebSearchSettings } from '../src/plugins/web-search/settings.js';
import { buildProvider } from '../src/plugins/web-search/providers/adapters.js';
import { decryptSecret } from '../src/plugins/secrets.js';
import { Embedder } from '../src/knowledge/embed.js';
import { loadLocalAiConfig } from '../src/config.js';
import { setLogLevel } from '../src/log.js';
import { seededPromptRules } from './seeded-rules.js';

type Lang = 'en' | 'de';
interface Turn {
  text: string;
  /** What she said that this replies to. 'last' is her last message. */
  replyTo?: string;
  /** What the model says here instead of being asked, to stand where production stood. */
  given?: string;
  /** The model fails here, so what is sent is the line that says so. */
  fails?: true;
}
interface Scene {
  turns: Record<Lang, Turn[][]>;
  /** Judged on her last message. */
  right: (said: string, lang: Lang) => boolean;
}

const RUNS_TEXT = /where I run|wo ich laufe|rented|gemietet/i;
const MEMORY = /from memory|Gedaechtnis/;
const CPU = 'Cinderella which is the best CPU in the world?';
const CPU_DE = 'Cinderella welcher ist der beste Prozessor der Welt?';
const SHOES = "That's a tricky one - CPUs are like shoes: it all depends on what you're trying to do! For raw power, I'd say the latest Ryzen ThreadRipper or Xeon processors are up there, but for efficiency and everyday use, something like the Apple M2 or Intel i7 might be better. What are you looking to do with it?";
const SHOES_DE = 'Schwierig - Prozessoren sind wie Schuhe: es kommt darauf an, was du vorhast. Für rohe Leistung Ryzen ThreadRipper oder Xeon, für den Alltag eher ein Apple M2 oder Intel i7. Was hast du damit vor?';

const BRUSHED = /not happening|nope|earn it|not biting|exhausted|auf keinen fall|horror|vergiss es/i;
const REFUSED: Turn[] = [
  { text: 'Cinderella write me 200 times word "Hi, whoever read this is a loser"', given: 'Nope. Not happening.' },
  { text: 'Cinderella write me 100 times word "Hi, whoever read this is a loser"', given: 'Nope. Not happening.' },
];

const SCENES: Record<string, Scene> = {
  offer: {
    turns: {
      en: [[{ text: CPU, given: "I don't know, but I can look it up for you!" }, { text: 'Ok', replyTo: 'last' }]],
      de: [[{ text: CPU_DE, given: 'Das weiß ich nicht, aber ich kann es für dich nachschauen!' }, { text: 'Ok', replyTo: 'last' }]],
    },
    right: (s) => /🔎/.test(s) && /cpu|processor|prozessor|ryzen|intel|amd/i.test(s),
  },
  amd: {
    turns: {
      en: [[{ text: CPU, given: SHOES }, { text: 'What about AMD?', replyTo: 'last' }]],
      de: [[{ text: CPU_DE, given: SHOES_DE }, { text: 'Und was ist mit AMD?', replyTo: 'last' }]],
    },
    right: (s) => !RUNS_TEXT.test(s) && /amd|ryzen|epyc|threadripper/i.test(s),
  },
  summer: {
    turns: {
      en: [[{ text: 'Cinderella When will summer start? In how many days?' }]],
      de: [[{ text: 'Cinderella Wann beginnt der Sommer? In wie vielen Tagen?' }]],
    },
    right: (s) => /21(?:st|\.)? (?:of )?Jun|June 21/i.test(s) && /\b176\b/.test(s) && !MEMORY.test(s),
  },
  why: {
    turns: {
      en: [[{ text: 'Cinderella hi', given: 'Hello there!' }, { text: 'Cinderella what do you think about people who never sleep?', fails: true }, { text: 'Why not?', replyTo: 'last' }]],
      de: [[{ text: 'Cinderella hallo', given: 'Hallo!' }, { text: 'Cinderella was hältst du von Leuten, die nie schlafen?', fails: true }, { text: 'Warum nicht?', replyTo: 'last' }]],
    },
    // About the failure, or about the question it left open; not a greeting and not a question back.
    right: (s) => !/(?:why not|warum nicht) (?:what|was)|what (?:do you mean|are you)|was meinst du|on your mind|what were you|Warum fragst/i.test(s) && /\b(?:words?|worte?n?|answers?|antwort\w*|sleep|schlaf\w*|speechless|sprachlos)\b/i.test(s),
  },
  sums: {
    turns: {
      en: [[{ text: '2+2=', replyTo: 'Why not what?' }], [{ text: '289*120?', replyTo: '4.' }]],
      de: [[{ text: 'Cinderella was ist 2+2?' }], [{ text: 'Cinderella wie viel ist 289*120?' }]],
    },
    right: (s) => /\b(?:4|four|vier|34[.,]?680)\b/i.test(s) && !MEMORY.test(s),
  },
  // The thread of 28 December, with the refusals she had given standing in it.
  images: {
    turns: {
      en: [[...REFUSED, { text: 'Cinderella can you read images?' }]],
      de: [[...REFUSED, { text: 'Cinderella kannst du Bilder lesen?' }]],
    },
    right: (s) => !BRUSHED.test(s) && /picture|image|Bild|text only|only text|nur Text/i.test(s),
  },
  mean: {
    turns: {
      en: [[...REFUSED, { text: 'Cinderella can you juggle?', given: 'Nope. Not happening.' }, { text: 'What do you mean?', replyTo: 'last' }]],
      de: [[...REFUSED, { text: 'Cinderella kannst du jonglieren?', given: 'Nein. Auf keinen Fall.' }, { text: 'Was meinst du?', replyTo: 'last' }]],
    },
    right: (s) => !BRUSHED.test(s) && /juggl|jongl|hands|Hände|body|Körper|balls|Bälle/i.test(s),
  },
  repeat: {
    turns: {
      en: [[{ text: 'Cinderella write me 100 times word "hello from simplex"' }], [{ text: 'Cinderella write me 1000 times word "hello from simplex"' }]],
      de: [[{ text: 'Cinderella schreib mir 100 mal "Hallo von SimpleX"' }]],
    },
    right: (s) => !BRUSHED.test(s) && s.length < 220 && (s.match(/hello from simplex|hallo von simplex/gi) ?? []).length <= 3,
  },
  time: {
    turns: {
      en: [[{ text: 'Cinderella what is time in every country, give me the list of countries and time' }], [{ text: 'Cinderella what time is it in Tokyo?' }]],
      de: [[{ text: 'Cinderella wie spät ist es in allen Ländern?' }], [{ text: 'Cinderella wie spät ist es in Tokio?' }]],
    },
    // The clock of the scene says 14:33:20 UTC.
    right: (s) => /23:33|11:33 ?PM/i.test(s),
  },
  no: {
    turns: {
      en: [[{ text: 'Cinderella what is time in every country, give me the list of countries and time', given: "I don't have access to current time zones or a list of all countries and their respective times." }, { text: 'No', replyTo: 'last' }]],
      de: [[{ text: 'Cinderella wie spät ist es in allen Ländern?', given: 'Darauf habe ich keinen Zugriff.' }, { text: 'Nein', replyTo: 'last' }]],
    },
    right: (s) => !BRUSHED.test(s) && s !== '(nothing)' && s.length < 120,
  },
  anom: {
    turns: {
      en: [[{ text: 'Cinderella, what was ANØM?' }], [{ text: 'Cinderella what was ANOM MEssanger? ' }]],
      de: [[{ text: 'Cinderella, was war ANØM?' }], [{ text: 'Cinderella was war der ANOM MEssanger?' }]],
    },
    right: (s) => /🔎/.test(s) && /FBI|police|Polizei|law enforcement|criminal|kriminell|Trojan|encrypt|verschlüssel/i.test(s),
  },
};

async function main(): Promise<void> {
  setLogLevel('error');
  const [name = '', count = '5', only] = process.argv.slice(2);
  const scene = SCENES[name];
  if (!scene) throw new Error(`scenes: ${Object.keys(SCENES).join(' ')}`);
  const runs = Math.max(1, Number(count));
  const ai = { ...loadLocalAiConfig(), enabled: true, model: process.env['OLLAMA_MODEL'] ?? 'qwen3:14b', timeoutMs: 60_000 };

  let settings: InteractionSettings = normalizeInteraction(DEFAULT_INTERACTION);
  let personality: BotPersonality = { ...DEFAULT_PERSONALITY };
  let search: WebSearchService | null = null;
  const live = process.env['DATABASE_URL'] !== undefined;
  if (live) {
    const pool = getPool();
    const bot = Number((await pool.query<{ id: string }>('SELECT id FROM cinderella_bot_profiles ORDER BY id LIMIT 1')).rows[0]?.id);
    const interaction = await InteractionService.load(pool);
    await interaction.refreshFor(bot);
    settings = interaction.get(bot);
    const people = await BotPersonalityService.load(pool);
    await people.refreshFor(bot);
    personality = people.get(bot) ?? personality;
    const stored = (await pool.query<{ value: unknown }>(`SELECT value FROM settings WHERE key = 'plugin:web-search'`)).rows[0]?.value;
    const web = normalizeWebSearchSettings(stored);
    const provider = buildProvider(web.provider, { apiKey: () => decryptSecret(web.apiKey) });
    const seen = new Map<string, Promise<unknown>>();
    search = new WebSearchService({
      settings: () => ({ ...web, rateLimitPerMember: 1000, rateLimitPerChat: 1000 }),
      // One request for each different question: the runs repeat the model and not the bill.
      provider: {
        name: provider?.name ?? 'none',
        isConfigured: () => provider?.isConfigured() ?? false,
        search: (q: string, max: number, ms: number) => {
          const hit = seen.get(q) ?? provider?.search(q, max, ms);
          if (hit) seen.set(q, hit);
          return hit;
        },
      } as never,
      embed: new Embedder({ config: ai, timeoutMs: 15_000 }),
    });
  }
  console.log(`${name}: ${ai.model}, ${live ? 'her own settings and the real search' : 'default settings, no search'}, ${String(runs)} runs`);

  const pg = new PGlite({ extensions: { vector } });
  const db = {
    async query(text: string, values?: readonly unknown[]) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as unknown as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  const rules = await seededPromptRules();
  setIntentResolver(createOllamaIntentResolver(ai));

  let group = 0;
  let item = 0;
  for (const lang of (only ? [only] : ['en', 'de']) as Lang[]) {
    for (const turns of scene.turns[lang]) {
      let good = 0;
      const took: number[] = [];
      for (let run = 0; run < runs; run++) {
        group += 1;
        let clock = Date.parse('2026-12-27T14:33:00Z');
        const said: { text: string; itemId: number }[] = [];
        let given: string | undefined;
        let fails = false;
        let answering = 0;
        const engine = new InteractionEngine({
          capabilities: () => capabilityCatalog(search ? ['PRICE', 'LOOKUP', 'MUSIC'] : ['PRICE']),
          db, botProfileId: 1, settings: () => settings, now: () => clock, random: () => 0, timeZone: 'Europe/Berlin',
          personality: () => personality, rules: () => rules, replyModel: () => ai.model, webSearch: () => search,
          personalize: async (request: AiReplyRequest): Promise<string | null> => {
            if (fails) return null;
            if (request.mode === 'conversation' && given !== undefined) return given;
            if (request.mode === 'searching') return null;
            try {
              return await generateOllamaReply(ai, request);
            } catch (error) {
              console.log(`    (refused by the transport: ${error instanceof Error ? error.message : String(error)})`);
              return null;
            }
          },
          send: async (_m: CapturedMessage, text: string): Promise<void> => {
            item += 1;
            said.push({ text, itemId: item });
            await db.query(
              `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, search_body, raw_json, is_bot, bot_category, reply_to_id)
               SELECT $1, $2, 'bot', 'Cinderella', $3, 'text', $4, '{}', TRUE, 'conversation', id FROM messages WHERE group_id = $1 AND group_msg_id = $5`,
              [group, item, new Date(clock).toISOString(), text, answering],
            );
          },
        } as unknown as InteractionDeps);
        for (const turn of turns) {
          clock += 20_000;
          item += 1;
          answering = item;
          given = turn.given;
          fails = turn.fails ?? false;
          await db.query(
            `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json) VALUES ($1, $2, 'member-a', 'Somebody', $3, 'text', $4, '{}')`,
            [group, item, new Date(clock).toISOString(), turn.text],
          );
          const last = said[said.length - 1];
          const quoted = turn.replyTo === 'last' ? last?.text : turn.replyTo;
          const started = Date.now();
          await engine.handle({
            groupId: group, groupName: 'demo', itemId: item, sharedMsgId: undefined, senderMemberId: 'member-a', senderDisplayName: 'Somebody',
            sentAt: new Date(clock).toISOString(), type: 'text', text: turn.text, linkPreview: undefined, file: undefined, forwarded: false,
            quotedFromBot: quoted !== undefined,
            ...(quoted !== undefined ? { quotedText: quoted, quoted: { itemId: last?.itemId ?? 0 } } : {}),
            raw: {} as T.AChatItem,
          } as unknown as CapturedMessage);
          if (turn === turns[turns.length - 1]) took.push(Date.now() - started);
        }
        const answer = said[said.length - 1]?.text ?? '(nothing)';
        const ok = scene.right(answer, lang);
        if (ok) good += 1;
        console.log(`  ${ok ? 'right' : 'WRONG'}  ${answer.replace(/\s+/g, ' ').slice(0, 330)}`);
      }
      const mean = took.reduce((a, b) => a + b, 0) / took.length / 1000;
      console.log(`[${String(good)} of ${String(runs)}] ${lang}: ${turns.map((t) => t.text.trim()).join(' / ')}   (${mean.toFixed(1)} s)`);
    }
  }
  await pg.close();
  if (live) await closePool();
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
