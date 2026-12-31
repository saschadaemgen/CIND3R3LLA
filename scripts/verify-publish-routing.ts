/**
 * CCB-S6-002 (D-264): a publish request is never answered as a price question.
 *
 * Drives the REAL dialogue engine, rule resolver and model resolver against PGlite. The model
 * is a fake transport that answers with a chosen intent, so every disagreement between the two
 * resolvers can be staged; the price provider is a spy that records every lookup.
 *
 *   npx tsx scripts/verify-publish-routing.ts
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { preApproveConsents } from './lib/pre-approved.js';
import { vector } from '@electric-sql/pglite-pgvector';
import type { T } from '@simplex-chat/types';
import { loadMigrationFiles } from '../src/db/migrate.js';
import type { CapturedMessage } from '../src/capture/message.js';
import type { Queryable } from '../src/db/pool.js';
import { InteractionEngine } from '../src/interaction/engine.js';
import { capabilityCatalog, type Intent } from '../src/interaction/intent.js';
import { createOllamaIntentResolver } from '../src/interaction/ollama-resolver.js';
import { setIntentResolver } from '../src/interaction/resolver.js';
import { ruleResolver, namesAPrice } from '../src/interaction/rules.js';
import { DEFAULT_INTERACTION, normalizeInteraction } from '../src/interaction/settings.js';
import { CryptoPriceService } from '../src/plugins/crypto-prices/service.js';
import { normalizeCryptoPrices } from '../src/plugins/crypto-prices/settings.js';
import { setLogLevel, log } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? ` - ${detail}` : ''}`);
}

const SENTENCE = 'cinderella please publish my content';
let nowMs = Date.parse('2026-12-22T16:17:25.000Z');

async function main(): Promise<void> {
  setLogLevel('error');
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const res = await pg.query(text, values ? [...values] : undefined);
      return { rows: res.rows as never[], rowCount: res.affectedRows ?? res.rows.length };
    },
  };
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await preApproveConsents((sql) => pg.exec(sql));

  const catalog = capabilityCatalog(['PRICE', 'LOOKUP', 'MUSIC']);
  const settings = normalizeInteraction(DEFAULT_INTERACTION);
  // As on production: the junk pin the fault itself created.
  const pinned = new Set(['MONERO', 'BTC', 'PUBLISH']);
  const asked: string[] = [];
  const replies: string[] = [];

  let model: { intent: Intent; base?: string } = { intent: 'UNKNOWN' };
  setIntentResolver(
    createOllamaIntentResolver(
      { enabled: true, baseUrl: 'http://127.0.0.1:1', model: 'fake', timeoutMs: 1000 },
      {
        fetchImpl: () =>
          Promise.resolve(
            new Response(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        intent: model.intent,
                        confidence: 0.95,
                        slots: model.base ? { base: model.base } : {},
                        lang: 'en',
                      }),
                    },
                  },
                ],
              }),
            ),
          ),
      },
    ),
  );

  const engine = new InteractionEngine({
    capabilities: () => catalog,
    db,
    settings: () => settings,
    prices: () => ({
      price: (base) => {
        asked.push(base);
        return Promise.resolve({
          kind: 'price' as const,
          amount: 1,
          base: { symbol: base.toUpperCase(), decimals: 8 },
          quote: { symbol: 'USD', decimals: 2 },
          value: 1,
          at: nowMs,
          provider: 'coingecko',
          attribution: '',
        });
      },
      pin: () => Promise.resolve({}),
      isPinned: (symbol: string) => Promise.resolve(pinned.has(symbol.trim().toUpperCase())),
    }),
    priceSettings: () => ({ rateLimitPerMember: 100, rateLimitPerChat: 100, disclaimer: '' }),
    send: (_msg, text) => {
      replies.push(text);
      return Promise.resolve();
    },
    now: () => nowMs,
    random: () => 0,
    personalize: () => Promise.resolve(null),
  });

  const confirm = (lang: 'en' | 'de'): string =>
    (settings.persona[lang]?.publishConfirm ?? '').split('{')[0]?.slice(0, 20) ?? '';
  let itemId = 1;
  let last = '';
  /** Without her name it is a reply to her last message (CCB-S6-050). */
  async function say(text: string): Promise<string> {
    const answers = !/^cinderella/i.test(text);
    replies.length = 0;
    asked.length = 0;
    await engine.handle({
      groupId: 1,
      groupName: 'demo',
      itemId: itemId++,
      sharedMsgId: undefined,
      senderMemberId: 'member-a',
      senderDisplayName: 'Alice',
      sentAt: new Date(nowMs).toISOString(),
      type: 'text',
      text,
      linkPreview: undefined,
      file: undefined,
      forwarded: false,
      quotedFromBot: answers,
      ...(answers ? { quotedText: last } : {}),
      raw: {} as T.AChatItem,
    } satisfies CapturedMessage);
    last = replies.at(-1) ?? last;
    return replies.join(' | ');
  }
  const later = (): void => {
    nowMs += 3_600_000;
  };
  async function publishes(label: string, text: string, lang: 'en' | 'de' = 'en'): Promise<void> {
    const reply = await say(text);
    check(
      label,
      confirm(lang) !== '' && reply.includes(confirm(lang)) && asked.length === 0,
      `asked=[${asked.join(',')}] reply=${reply.slice(0, 70)}`,
    );
    const consent = await db.query('SELECT 1 FROM consent WHERE member_id = $1', ['member-a']);
    check(`  ...and nothing is consented on one message`, consent.rows.length === 0);
  }

  console.log('\n1. The production sentence, with every answer the model could give');
  for (const answer of ['PUBLISH', 'PRICE', 'UNKNOWN'] as const) {
    later();
    model = { intent: answer, ...(answer === 'PRICE' ? { base: 'publish' } : {}) };
    if (answer === 'UNKNOWN') {
      // The model declining is its right; the price lane still may not have it.
      const reply = await say(SENTENCE);
      check('model says UNKNOWN: no price lookup', asked.length === 0, reply.slice(0, 70));
    } else {
      await publishes(`model says ${answer}: publish confirmation`, SENTENCE);
    }
  }

  console.log('\n2. Right after a price question, inside the follow-up window');
  for (const answer of ['PUBLISH', 'PRICE'] as const) {
    later();
    model = { intent: 'PRICE', base: 'Bitcoin' };
    await say('cinderella what is the price of Bitcoin?');
    check('the price question itself is answered', asked.length === 1, asked.join(','));
    nowMs += 5_000;
    model = { intent: answer, ...(answer === 'PRICE' ? { base: 'publish' } : {}) };
    await publishes(`then the sentence (model ${answer})`, SENTENCE);
  }
  later();
  model = { intent: 'PRICE', base: 'Bitcoin' };
  await say('cinderella what is the price of Bitcoin?');
  nowMs += 5_000;
  model = { intent: 'UNKNOWN' };
  await say('publish content');
  check(
    'a short consent fragment is never carried into PRICE',
    asked.length === 0,
    asked.join(','),
  );
  nowMs += 5_000;
  model = { intent: 'PRICE', base: 'Bitcoin' };
  await say('cinderella what is the price of Bitcoin?');
  asked.length = 0;
  model = { intent: 'UNKNOWN' };
  await say('monero?');
  check('control: an elliptical coin follow-up still is', asked.length === 1, asked.join(','));

  console.log('\n3. The other wordings, with no model at all');
  setIntentResolver(ruleResolver);
  for (const [text, lang] of [
    ['cinderella please publish my content', 'en'],
    ['cinderella, publish my posts', 'en'],
    ['cinderella, publish my content', 'en'],
    ['cinderella publish my posts, it is worth it', 'en'],
    ['cinderella publish my holiday photos, it is worth it', 'en'],
    ['cinderella bitte veröffentliche meine Inhalte', 'de'],
    ['cinderella, veröffentliche meine Beiträge', 'de'],
    ['cinderella bitte veröffentliche meinen Content', 'de'],
  ] as const) {
    later();
    await publishes(JSON.stringify(text), text, lang);
  }

  console.log('\n3b. A withdrawal is never read as a request to publish (rules alone)');
  const ctx = { threshold: 0.55, defaultLanguage: 'en', intents: catalog };
  for (const text of ['unpublish my content', 'unpublish my posts', 'please unpublish my messages']) {
    const r = await ruleResolver.resolve(text, ctx);
    check(`${JSON.stringify(text)} is UNPUBLISH`, r.intent === 'UNPUBLISH', r.intent);
  }
  const typo = await ruleResolver.resolve('pubish me', ctx);
  check('control: a real typo of "publish me" is still PUBLISH', typo.intent === 'PUBLISH', typo.intent);

  console.log('\n4. A sentence with no price word, amount or known coin');
  later();
  check('"content" is not the price word "convert"', !namesAPrice('please publish my content'));
  check('control: "convert 5 btc" is', namesAPrice('convert 5 btc to eur'));
  check('control: "what is the price of bitcoin" is', namesAPrice('what is the price of bitcoin'));
  setIntentResolver({
    name: 'claims-price',
    resolve: () =>
      Promise.resolve({ intent: 'PRICE', confidence: 1, slots: { base: 'garden' }, lang: 'en' }),
  });
  await say('cinderella I like my garden');
  check('a claimed PRICE for it reaches no lookup', asked.length === 0, asked.join(','));

  console.log('\n5. A failed lookup names its case in the log');
  const lines: string[] = [];
  const warn = log.warn.bind(log);
  log.warn = (m: string): void => {
    lines.push(m);
  };
  const none = new CryptoPriceService({
    db,
    settings: () => normalizeCryptoPrices({}),
    providers: [],
  });
  const outcome = await none.price('zzz', undefined, 1);
  log.warn = warn;
  check(
    'no provider: unavailable, and the log says why',
    outcome.kind === 'unavailable' && lines.some((l) => l.includes('no provider is enabled')),
    lines.join(' / '),
  );

  await pg.close();
  console.log(failures === 0 ? '\nPASS' : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
