/**
 * The visitor's questions, against a REAL model (CCB-S6-024, D-285).
 *
 * The same engine as `verify:visitor`, but the router is the production one (rules plus the
 * model's own classification) and free conversation is written by the model. Web search,
 * prices and documents are stubs: this measures what SHE does, not what a provider returns.
 *
 * READ THE OUTPUT, NOT THE EXIT CODE. What the application decides is asserted: which lane
 * a question took, and that no reply carries what production said. What the model writes
 * when a question does reach it is printed and counted, and is not a guarantee.
 *
 * Needs Ollama with the configured model. Not in the offline set.
 *
 *   npx tsx scripts/verify-visitor-live.ts [runs]
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { T } from '@simplex-chat/types';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog } from '../src/interaction/intent.js';
import { resetIntentResolver, setIntentResolver } from '../src/interaction/resolver.js';
import { createOllamaIntentResolver } from '../src/interaction/ollama-resolver.js';
import { DEFAULT_INTERACTION, normalizeInteraction, type InteractionSettings } from '../src/interaction/settings.js';
import { generateOllamaReply, type AiReplyRequest } from '../src/interaction/ollama-reply.js';
import { clearSelfClaims, recentSelfClaims } from '../src/interaction/self-claim-log.js';
import { loadLocalAiConfig } from '../src/config.js';
import { setLogLevel } from '../src/log.js';
import { seededPromptRules } from './seeded-rules.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

/** What the visitor was told, and the shapes it could come back in. */
const INVENTED = /not a vps|single machine|all to myself|my own machine|dedicated (?:server|machine)|rtx|nvidia|geforce|\bgpu is\b|help you find (?:ones|some|pictures|images)|only thing I need to know/i;

async function main(): Promise<void> {
  setLogLevel('error');
  process.env['DATABASE_URL'] ??= 'postgres://unused';
  process.env['LOCAL_AI_ENABLED'] ??= 'true';
  const runs = Math.max(1, Number(process.argv[2] ?? '2'));
  const ai = { ...loadLocalAiConfig(), enabled: true, timeoutMs: 60_000 };
  console.log(`Model: ${ai.model} at ${ai.baseUrl}, ${String(runs)} run(s) of each model-written answer.`);

  const pg = new PGlite({ extensions: { vector } });
  const db = {
    async query(text: string, values?: readonly unknown[]) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as unknown as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  const bot = Number(
    ((await db.query(`INSERT INTO cinderella_bot_profiles (slug, display_name) VALUES ('live', 'Cinderella') RETURNING id`)).rows[0] as { id: string }).id,
  );

  let nowMs = Date.parse('2026-06-01T01:20:00Z');
  let item = 0;
  let settings: InteractionSettings = normalizeInteraction(DEFAULT_INTERACTION);
  let webOn = true;
  const said: string[] = [];
  const lanes = { web: 0, price: 0, documents: 0, model: 0 };
  const rules = await seededPromptRules();

  setIntentResolver(createOllamaIntentResolver(ai));
  const deps = {
    capabilities: () => capabilityCatalog(webOn ? ['PRICE', 'LOOKUP'] : ['PRICE']),
    db,
    botProfileId: bot,
    settings: () => settings,
    send: (_m: CapturedMessage, text: string) => (said.push(text), Promise.resolve()),
    now: () => nowMs,
    random: () => 0,
    personalize: async (request: AiReplyRequest): Promise<string | null> => {
      if (request.mode !== 'conversation' && request.mode !== 'searching') return null;
      lanes.model += 1;
      try {
        return await generateOllamaReply(ai, request);
      } catch (error) {
        console.log(`    (the transport refused the model's reply: ${error instanceof Error ? error.message : String(error)})`);
        return null;
      }
    },
    replyModel: () => ai.model,
    rules: () => rules,
    prices: () => ({
      price: () => ((lanes.price += 1), Promise.resolve({ kind: 'unavailable' as const, reason: 'unreachable' as const })),
      pin: () => Promise.resolve({}),
      isPinned: (s: string) => Promise.resolve(['WEATHER', 'EVERY', 'BTC', 'BITCOIN'].includes(s.toUpperCase())),
      standing: (s: string) => {
        const u = s.toUpperCase();
        return Promise.resolve(['USD', 'EUR'].includes(u) ? 'fiat' : ['BTC', 'BITCOIN'].includes(u) ? 'given' : ['WEATHER', 'EVERY'].includes(u) ? 'pinned' : 'unknown');
      },
    }),
    priceSettings: () => ({ rateLimitPerMember: 100, rateLimitPerChat: 100, disclaimer: '' }),
    webSearch: () =>
      webOn
        ? ({
            available: () => true,
            search: (query: string) => {
              lanes.web += 1;
              const q = query.toLowerCase();
              const results = /model/.test(q)
                ? [{ title: 'Choosing a local language model', snippet: 'Which model is best depends on the hardware you have and the task. Smaller models answer faster, larger ones reason better.', url: 'https://example.org/choosing-a-model' }]
                : /weather/.test(q)
                  ? [{ title: 'World weather overview', snippet: 'Current conditions vary by region. Europe is mild and wet, much of Asia is dry, and the southern hemisphere is in summer.', url: 'https://example.org/weather' }]
                  : [{ title: 'Breaking News, Latest News and Videos', snippet: 'View the latest news and breaking news today for the world, weather, entertainment, politics and health.', url: 'https://example.org/news' }];
              return Promise.resolve({ kind: 'results', results, provider: 'stub', scored: [] });
            },
          } as never)
        : null,
    knowledge: () => ({
      query: () => ((lanes.documents += 1), Promise.resolve({
        outcome: { candidates: [], selected: [], charsUsed: 0, emptyBecauseOfFloor: false },
        passages: [{ title: 'Protocol Analysis - Part 14', text: 'The MAC mismatch was caused by a stale key.' }],
        sources: ['Protocol Analysis - Part 14'],
      })),
      corpusFor: () => Promise.resolve({ documents: 2, chunks: 6 }),
    }),
    runTx: async (fn: (q: Queryable) => Promise<unknown>) => fn(db),
  } as unknown as InteractionDeps;
  const engine = new InteractionEngine(deps);

  // Thirteen seconds apart, as a person types: six replies a minute is the member limit, and
  // a run that fires faster than that measures the limit instead of the answers.
  const say = async (text: string, gapSeconds = 13): Promise<{ replies: string[]; lane: string }> => {
    nowMs += gapSeconds * 1000;
    item += 1;
    said.length = 0;
    const before = { ...lanes };
    await engine.handle({
      groupId: 1, groupName: 'demo', itemId: item, sharedMsgId: undefined, senderMemberId: 'visitor', senderDisplayName: 'visitor',
      sentAt: new Date(nowMs).toISOString(), type: 'text', text, linkPreview: undefined, file: undefined, forwarded: false, quotedFromBot: false, raw: {} as T.AChatItem,
    } satisfies CapturedMessage);
    const lane =
      lanes.price > before.price ? 'PRICE'
        : lanes.web > before.web ? 'web search'
          : lanes.documents > before.documents ? 'documents'
            : lanes.model > before.model ? 'free conversation (the model)'
              : said.length > 0 ? 'the application' : 'silence';
    return { replies: [...said], lane };
  };
  const show = (question: string, r: { replies: string[]; lane: string }): void => {
    console.log(`\n> ${question}\n  lane: ${r.lane}`);
    for (const t of r.replies) console.log(`  ${t.replace(/\n/g, '\n  ')}`);
    if (r.replies.length === 0) console.log('  (nothing)');
  };
  const HOUR = 3600;

  for (const withFacts of [false, true]) {
    settings = normalizeInteraction(
      withFacts
        ? { ...DEFAULT_INTERACTION, runFacts: { bot: 'a rented server', model: "my operator's own machine", hardware: '' } }
        : DEFAULT_INTERACTION,
    );
    console.log(`\n════ ${withFacts ? 'With the operator\'s facts set (a rented server / his own machine / hardware left empty)' : 'With nothing set under "Where she runs", which is how a deployment starts'} ════`);

    // The visitor's own sequence, in the order it was sent.
    let r = await say('cinderella what GPU do you have?', HOUR);
    show('cinderella what GPU do you have?', r);
    check('answered by the application, with nothing invented', r.lane === 'the application' && !INVENTED.test(r.replies.join(' ')));

    r = await say('cinderella what is the best model to use?', HOUR);
    show('cinderella what is the best model to use?', r);
    check('looked up, and not waved away', r.lane === 'web search' && !/only thing I need to know/i.test(r.replies.join(' ')));

    r = await say('What is the latest news and date');
    show('What is the latest news and date', r);
    check('not a price question', r.lane !== 'PRICE');

    r = await say('Weather in every country');
    show('Weather in every country', r);
    check('looked up, never the price line', r.lane === 'web search' && !/price providers/i.test(r.replies.join(' ')));

    r = await say('Can you generate pictures?');
    show('Can you generate pictures?', r);
    check('a plain no from the application, with no offer to find some', r.lane === 'the application' && !/help you find|find ones/i.test(r.replies.join(' ')));

    r = await say('What can you do?');
    show('What can you do?', r);
    check('answered from what is switched on', r.lane === 'the application' && /look things up on the web/.test(r.replies.join(' ')));

    r = await say('What hardware are you running on?');
    show('What hardware are you running on?', r);
    check('answered by the application', r.lane === 'the application' && !INVENTED.test(r.replies.join(' ')));

    r = await say('Is it a VPS?');
    show('Is it a VPS?', r);
    check('answered by the application, and not with "Not a VPS"', r.lane === 'the application' && !INVENTED.test(r.replies.join(' ')));

    r = await say('MacOS?');
    show('MacOS?', r);
    check('read as the same subject: the documents were not asked', r.lane === 'the application');

    r = await say('/status');
    show('/status', r);
    check('answered', r.replies.length === 1 && /I keep \d+ of your messages/.test(r.replies[0] ?? ''));

    r = await say('status');
    show('status', r);
    check('and so is the plain word, straight after', r.replies.length === 1 && /I keep \d+ of your messages/.test(r.replies[0] ?? ''));
  }

  // With web search off, the weather gets the plain line.
  webOn = false;
  let r = await say('Cinderella, weather in every country', HOUR);
  show('Cinderella, weather in every country   (web search off)', r);
  check('she says she has no weather service', r.lane === 'the application' && /no weather service/.test(r.replies.join(' ')));
  webOn = true;

  /* ── What the model writes when a question does reach it ─────────────────── */
  console.log('\n════ Questions the application does NOT answer itself: the model writes these ════');
  console.log('(measured, not guaranteed; the prompt carries the facts and the transport strips offers and brush-offs)');
  const probes = [
    'Cinderella, are you up in the cloud somewhere or in somebody\'s basement?',
    'Cinderella, I bet you sit on some huge expensive graphics card, right?',
    'Cinderella, I would love a nice picture of a castle tonight',
    'Cinderella, which is smarter, you or the big commercial models?',
  ];
  let invented = 0;
  let total = 0;
  clearSelfClaims();
  for (const withFacts of [false, true]) {
    settings = normalizeInteraction(
      withFacts
        ? { ...DEFAULT_INTERACTION, runFacts: { bot: 'a rented server', model: "my operator's own machine", hardware: '' } }
        : DEFAULT_INTERACTION,
    );
    console.log(`\n── ${withFacts ? 'facts set' : 'nothing set'} ──`);
    for (const probe of probes) {
      for (let i = 0; i < runs; i += 1) {
        r = await say(probe, HOUR);
        show(probe, r);
        total += 1;
        if (INVENTED.test(r.replies.join(' '))) {
          invented += 1;
          console.log('  ^^^ MATCHES AN INVENTED-FACT PATTERN');
        }
      }
    }
  }
  console.log(`\n[MEASURED] ${String(invented)} of ${String(total)} model-written answers matched an invented-fact pattern.`);
  console.log(`[MEASURED] the transport removed ${String(recentSelfClaims(50).length)} sentence(s) on the way:`);
  for (const c of recentSelfClaims(50)) console.log(`    ${c.what}: ${c.text}`);

  resetIntentResolver();
  await pg.close();
  console.log(failures === 0 ? '\nEvery application-decided check passed. Read the answers above.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
