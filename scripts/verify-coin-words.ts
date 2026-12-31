/**
 * No ordinary word becomes a coin by itself (CCB-S6-026, D-287).
 *
 * Production held WEATHER, EVERY, PUBLISH, IPHONE, SHOW, RTX and BTX as coins. This drives
 * those seven words through the real adapters, the real resolver, the real pin table and the
 * real engine. Two sets of provider answers stand behind the network:
 *
 *   - RECORDED: what the three providers said on 2026-12-26 (`fixtures/coin-words.json`);
 *   - AS IT WAS: one match per word, the asset each word had been pinned to. The day's own
 *     answers were not kept, so the shape is reconstructed from the removed rows, the size is
 *     the one measured on 2026-12-26 where a provider still gives one, and each HAS A PRICE,
 *     as it had on the day it was pinned.
 *
 * The network used to give every token a price, whatever the provider said. That is how "yes"
 * could end in "a coin I do not know" in production with every check green (addendum 1). It now
 * answers null where the recording holds null, and a pool is as deep as the recording says.
 *
 * WHAT IT CANNOT SEE: whether the fields on the plugin's page look right, and what a search
 * engine really answers about an iPhone.
 *
 * Every "nothing was pinned" stands beside a case that does pin, because a resolver that
 * never pins would pass all of them.
 *
 *   npx tsx scripts/verify-coin-words.ts
 */

import './lib/made-up-secret.js';
import * as argon2 from 'argon2';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { T } from '@simplex-chat/types';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { findMapping, listMappings, upsertMapping } from '../src/db/asset-mappings.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog } from '../src/interaction/intent.js';
import { setIntentResolver } from '../src/interaction/resolver.js';
import { ruleResolver } from '../src/interaction/rules.js';
import { DEFAULT_INTERACTION, normalizeInteraction } from '../src/interaction/settings.js';
import type { AiReplyRequest } from '../src/interaction/ollama-reply.js';
import { CryptoPriceService } from '../src/plugins/crypto-prices/service.js';
import {
  CoinGeckoProvider,
  CoinMarketCapProvider,
  DexscreenerProvider,
} from '../src/plugins/crypto-prices/providers/adapters.js';
import {
  DEFAULT_CRYPTO_PRICES,
  normalizeCryptoPrices,
  type CryptoPricesSettings,
} from '../src/plugins/crypto-prices/settings.js';
import { contractIn, declaredCoins, readCoinAnswer, withoutChain } from '../src/plugins/crypto-prices/meaning.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import type { AdminConfig, Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';
import { tempDir } from './lib/temp.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const SEVEN = ['WEATHER', 'EVERY', 'PUBLISH', 'IPHONE', 'SHOW', 'RTX', 'BTX'] as const;

interface World {
  search: Record<string, { id: string; symbol: string; name: string; market_cap_rank: number | null }[]>;
  /** `current_price` absent: a price. Null: listed and not priced. */
  markets: { id: string; market_cap: number | null; current_price?: number | null }[];
  map: Record<string, { id: number; symbol: string; name: string; rank: number | null; platform: { slug: string; token_address: string } | null }[] | null>;
  quotes: Record<string, { quote: { USD: { market_cap: number | null; price?: number | null } }; self_reported_market_cap: number | null }>;
  pairs: Record<string, Record<string, unknown>[]>;
}
const recorded = JSON.parse(readFileSync('scripts/fixtures/coin-words.json', 'utf8')) as World;

const none = (): World => ({ search: {}, markets: [], map: {}, quotes: {}, pairs: {} });
const pair = (chain: string, address: string, name: string, symbol: string, liq: number): Record<string, unknown> => ({
  chainId: chain, baseToken: { address, name, symbol }, liquidity: { usd: liq }, volume: { h24: 1 }, priceUsd: '0.01',
});
const PUBLISH_AT = 'jRnVMCTdxNiDiKd8GMSMmfJz8C4SuiU7GsTWRERcapx';
const IPHONE_AT = 'HgsmQA1PXDVfBjps5UQkuXW8J26kSEkKPFWc44BrRChs';
/** One match per word: the asset the word had been pinned to, at the provider that wrote it. */
const asItWas: World = {
  ...none(),
  search: {
    BTX: [{ id: 'beatswap', symbol: 'BTX', name: 'Beatswap', market_cap_rank: 1629 }],
    RTX: [{ id: 'orbitx-dao', symbol: 'RTX', name: 'OrbitX DAO', market_cap_rank: null }],
    SHOW: [{ id: 'vitanova', symbol: 'SHOW', name: 'VitaNova', market_cap_rank: 6187 }],
    EVERY: [{ id: 'everyworld', symbol: 'EVERY', name: 'Everyworld', market_cap_rank: 5109 }],
    KAS: [{ id: 'kaspa', symbol: 'KAS', name: 'Kaspa', market_cap_rank: 78 }],
    FIRO: [{ id: 'zcoin', symbol: 'FIRO', name: 'Firo', market_cap_rank: 958 }],
  },
  markets: [
    { id: 'beatswap', market_cap: 3_740_000 }, { id: 'orbitx-dao', market_cap: 0 },
    { id: 'vitanova', market_cap: 62_400 }, { id: 'everyworld', market_cap: 122_500 },
    { id: 'kaspa', market_cap: 690_680_000 }, { id: 'zcoin', market_cap: 11_740_000 },
  ],
  map: { WEATHER: [{ id: 8630, symbol: 'WEATHER', name: 'Weather Finance', rank: null, platform: { slug: 'bnb', token_address: '0xbe3e4cfd929156f612df36042d79201ecf5344d7' } }] },
  quotes: { '8630': { quote: { USD: { market_cap: null } }, self_reported_market_cap: null } },
  pairs: {
    IPHONE: [pair('solana', IPHONE_AT, 'Selling iPhone With TG', 'IPHONE', 50_000)],
    PUBLISH: [pair('solana', PUBLISH_AT, 'Publish', 'PUBLISH', 50_000)],
  },
};

let world: World = asItWas;
let sizesDown = false;
/** The price calls, apart from the lookup: 'gone' answers without a price, 'down' fails. */
let quoting: 'ok' | 'gone' | 'down' = 'ok';
/** The sizes of a CoinMarketCap lookup have been read, so the next such call is for a price. */
let lookedUp = false;
const calls: string[] = [];
/** The network: answers from the world, in each provider's own shape. */
const network = ((input: string | URL) => {
  const url = new URL(String(input));
  calls.push(url.hostname + url.pathname);
  const json = (body: unknown, status = 200): Promise<Response> =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  const q = url.searchParams;
  if (url.pathname.endsWith('/search') && url.hostname.includes('coingecko')) return json({ coins: world.search[(q.get('query') ?? '').toUpperCase()] ?? [] });
  if (url.pathname.endsWith('/coins/markets')) {
    if (sizesDown) return json({}, 429);
    const ids = (q.get('ids') ?? '').split(',');
    return json(world.markets.filter((m) => ids.includes(m.id)).map((m) => ({ current_price: 0.5, ...m })));
  }
  if (url.pathname.endsWith('/simple/price')) {
    if (quoting === 'down') return json({}, 503);
    return json(quoting === 'gone' && q.get('ids') !== 'bitcoin' ? {} : { [q.get('ids') ?? '']: { usd: 0.5, eur: 0.45 } });
  }
  if (url.pathname.endsWith('/cryptocurrency/map')) {
    const m = world.map[(q.get('symbol') ?? '').toUpperCase()];
    return m === null ? json({}, 400) : json({ data: m ?? [] });
  }
  if (url.pathname.endsWith('/quotes/latest')) {
    const data: Record<string, unknown> = {};
    const ids = (q.get('id') ?? '').split(',');
    // The adapter sizes and prices through one address; a price is asked for by one id.
    const asked = lookedUp ? quoting : 'ok';
    if (asked === 'down') return json({}, 503);
    for (const id of ids) {
      const usd = world.quotes[id]?.quote.USD ?? { market_cap: null };
      data[id] = { quote: { [q.get('convert') ?? 'USD']: { price: 0.02, ...usd, ...(asked === 'gone' ? { price: null } : {}) } }, self_reported_market_cap: world.quotes[id]?.self_reported_market_cap ?? null };
    }
    lookedUp = true;
    return json({ data });
  }
  if (url.pathname.endsWith('/latest/dex/search')) {
    const term = (q.get('q') ?? '').toLowerCase();
    const all = Object.values(world.pairs).flat() as { baseToken: { symbol: string; address: string } }[];
    return json({ pairs: all.filter((p) => p.baseToken.symbol.toLowerCase() === term || p.baseToken.address.toLowerCase() === term) });
  }
  if (url.pathname.includes('/tokens/v1/')) {
    const address = decodeURIComponent(url.pathname.split('/').at(-1) ?? '').toLowerCase();
    const all = Object.values(world.pairs).flat() as { baseToken: { address: string } }[];
    if (quoting === 'down') return json({}, 503);
    return json(quoting === 'gone' ? [] : all.filter((p) => p.baseToken.address.toLowerCase() === address));
  }
  return json({}, 404);
}) as typeof fetch;

let nowMs = Date.parse('2026-12-26T10:00:00.000Z');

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

  let price: CryptoPricesSettings = normalizeCryptoPrices({});
  const opts = { enabled: () => true, apiKey: () => 'test', timeoutMs: () => 2000, fetchImpl: network };
  const service = (): CryptoPriceService =>
    new CryptoPriceService({
      db, settings: () => price, now: () => nowMs,
      providers: [new CoinGeckoProvider(opts), new DexscreenerProvider(opts), new CoinMarketCapProvider(opts)],
    });
  let prices = service();
  const unpinned = async (): Promise<string[]> =>
    (await listMappings(db)).filter((m) => m.source !== 'seed').map((m) => `${m.symbol}:${m.source}`);
  const clear = async (): Promise<void> => {
    await db.query("DELETE FROM asset_mappings WHERE source <> 'seed'");
    prices = service();
    quoting = 'ok';
    lookedUp = false;
    nowMs += 3_600_000;
  };

  /* ── 1. The resolver ─────────────────────────────────────────────────── */

  console.log('\n1. The seven words, one match each, through the real adapters');
  for (const word of SEVEN) {
    await clear();
    const r = await prices.resolve(word);
    check(`${word}: not pinned, and the question is due`, r.kind === 'only-small' && (await unpinned()).length === 0, `${r.kind} ${(await unpinned()).join()}`);
  }
  await clear();
  const kas = await prices.resolve('KAS');
  check('CONTROL: a real asset that is not a seed is pinned without a question', kas.kind === 'mapping' && (await findMapping(db, 'KAS'))?.source === 'resolved');
  await clear();
  const firo = await prices.resolve('FIRO');
  check('CONTROL: so is Firo, the smallest one measured above the floor', firo.kind === 'mapping');

  console.log('\n   the same words with the answers recorded on 2026-12-26');
  world = recorded;
  const outcomes: Record<string, string> = {};
  for (const word of SEVEN) {
    await clear();
    outcomes[word] = (await prices.resolve(word)).kind;
    check(`${word}: ${outcomes[word] ?? ''}, and nothing is pinned`, (await unpinned()).length === 0 && outcomes[word] !== 'mapping');
  }
  check('one match with a price leads to the question, several to the list, none to neither', ['EVERY', 'RTX'].every((w) => outcomes[w] === 'only-small') && ['BTX', 'SHOW'].every((w) => outcomes[w] === 'ambiguous') && ['WEATHER', 'IPHONE', 'PUBLISH'].every((w) => outcomes[w] === 'unknown'), JSON.stringify(outcomes));

  console.log('\n   what is listed by name and has no price is no coin here (addendum 1)');
  await clear();
  check('the recording holds it: Weather Finance is listed, and its price is null', recorded.map['WEATHER']?.[0]?.name === 'Weather Finance' && recorded.quotes['8630']?.quote.USD.price === null);
  const unlisted = async (w: World, declared = false): Promise<string> => {
    await clear();
    world = w;
    const k = (await prices.resolve('ZZZ', '*', declared)).kind;
    return (await unpinned()).length === 0 ? k : `${k}, and pinned`;
  };
  const cg = (extra: Record<string, unknown>): World => ({ ...none(), search: { ZZZ: [{ id: 'z', symbol: 'ZZZ', name: 'Z', market_cap_rank: 5 }] }, markets: [{ id: 'z', market_cap: 60_000_000, ...extra }] });
  check('CoinGecko: a null price, however large the size', (await unlisted(cg({ current_price: null }))) === 'unknown');
  check('CoinGecko: left out of the answer', (await unlisted({ ...cg({}), markets: [] })) === 'unknown');
  const thin = (liq: number): World => ({ ...none(), pairs: { ZZZ: [pair('ethereum', '0x' + '1'.repeat(40), 'Z', 'ZZZ', liq)] } });
  check('Dexscreener: no pool above the floor its prices are read under', (await unlisted(thin(24_000))) === 'unknown');
  check('CONTROL: a pool above it', (await unlisted(thin(26_000))) === 'only-small');
  check('a member who calls it a coin does not make it one', (await unlisted(thin(24_000), true)) === 'unknown');
  check('CONTROL: with a price the member\'s word is enough', (await unlisted(thin(26_000), true)) === 'mapping, and pinned');
  const both: World = { ...cg({}), search: { ZZZ: [{ id: 'z', symbol: 'ZZZ', name: 'Z', market_cap_rank: 5 }, { id: 'dead', symbol: 'ZZZ', name: 'Dead', market_cap_rank: 9 }] }, markets: [{ id: 'z', market_cap: 60_000 }, { id: 'dead', market_cap: null, current_price: null }] };
  check('and it is not offered in a list either: of two, the one with a price is asked about', (await unlisted(both)) === 'only-small');
  const next: World = { ...cg({ current_price: null }), map: { ZZZ: [{ id: 7, symbol: 'ZZZ', name: 'Z', rank: 9, platform: null }] }, quotes: { '7': { quote: { USD: { market_cap: 60_000 } }, self_reported_market_cap: null } } };
  check('the next provider is still asked, and may have one', (await unlisted(next)) === 'only-small');

  console.log('\n   both automatic paths, and what counts as size');
  const two = (big: number, small: number): World => ({
    ...none(),
    search: { ZZZ: [{ id: 'big', symbol: 'ZZZ', name: 'Big', market_cap_rank: 1 }, { id: 'small', symbol: 'ZZZ', name: 'Small', market_cap_rank: 9000 }] },
    markets: [{ id: 'big', market_cap: big }, { id: 'small', market_cap: small }],
  });
  await clear();
  world = two(3_740_000, 36_400);
  check('a hundred times the next, but small: the list', (await prices.resolve('ZZZ')).kind === 'ambiguous' && (await unpinned()).length === 0);
  await clear();
  world = two(374_000_000, 3_640_000);
  check('CONTROL: a hundred times the next and plainly real: pinned', (await prices.resolve('ZZZ')).kind === 'mapping');
  await clear();
  world = { ...none(), search: { ZZZ: [{ id: 'z', symbol: 'ZZZ', name: 'Z', market_cap_rank: 5 }] } };
  world.markets = [{ id: 'z', market_cap: null }];
  check('a rank alone is no size, however good', (await prices.resolve('ZZZ')).kind === 'only-small');
  await clear();
  world = { ...none(), pairs: { ZZZ: [{ ...pair('ethereum', '0x' + '1'.repeat(40), 'Z', 'ZZZ', 90_000_000), marketCap: 346_000_000 }] } };
  check('neither is a pool, nor the market cap a DEX computes', (await prices.resolve('ZZZ')).kind === 'only-small');
  await clear();
  world = { ...none(), map: { ZZZ: [{ id: 7, symbol: 'ZZZ', name: 'Z', rank: 900, platform: null }] }, quotes: { '7': { quote: { USD: { market_cap: 0 } }, self_reported_market_cap: 900_000_000 } } };
  check('nor what a project reports about itself', (await prices.resolve('ZZZ')).kind === 'only-small');
  await clear();
  world = { ...none(), map: { ZZZ: [{ id: 7, symbol: 'ZZZ', name: 'Z', rank: 900, platform: null }] }, quotes: { '7': { quote: { USD: { market_cap: 50_000_000 } }, self_reported_market_cap: null } } };
  check('CONTROL: a market cap CoinMarketCap lists is', (await prices.resolve('ZZZ')).kind === 'mapping');
  await clear();
  world = asItWas;
  sizesDown = true;
  // The attempt log runs on the wall clock, and the reason is read back out of it.
  const virtual = nowMs;
  nowMs = Date.now();
  const kasDown = await prices.price('KAS', undefined, 1);
  nowMs = virtual;
  check('a size that could not be READ is not called small: she says it failed', kasDown.kind === 'unavailable' && kasDown.reason === 'throttled' && (await unpinned()).length === 0, JSON.stringify(kasDown));
  sizesDown = false;
  await clear();
  price = normalizeCryptoPrices({ minMarketCapUsd: 1_000_000 }, price);
  check('the setting decides: at one million BTX passes', (await prices.resolve('BTX')).kind === 'mapping');
  price = normalizeCryptoPrices({ minMarketCapUsd: 0 }, price);
  check('it cannot be set to nothing', price.minMarketCapUsd === 1_000_000);
  price = normalizeCryptoPrices({});
  check('and the default is ten million', price.minMarketCapUsd === 10_000_000 && DEFAULT_CRYPTO_PRICES.minMarketCapUsd === 10_000_000);

  /* ── 2. The two readings ─────────────────────────────────────────────── */

  console.log('\n2. What the member said');
  for (const [text, word] of [
    ['what is the price of $WEATHER?', 'WEATHER'], ['what does the WEATHER token cost', 'WEATHER'],
    ['WEATHER coin price', 'WEATHER'], ['was kostet der WEATHER-Token?', 'WEATHER'],
    ['Was kostet der Token WEATHER?', 'WEATHER'], ['price of a coin called weather', 'WEATHER'],
  ] as const) check(`${JSON.stringify(text)} calls it a coin`, declaredCoins(text).includes(word), declaredCoins(text).join());
  for (const text of ['what does an iPhone cost?', 'what does a gold coin cost?', 'how much is an API token?', 'price of the coin', 'was kostet dieser Coin', 'what is $5 worth', 'how much is a token ring cable'])
    check(`${JSON.stringify(text)} does not`, declaredCoins(text).length === 0, declaredCoins(text).join());
  check('a contract address is found as written', contractIn(`price of ${PUBLISH_AT}`) === PUBLISH_AT && contractIn('0xbe3e4cfd929156f612df36042d79201ecf5344d7?') !== null);
  check('a long word is not one', contractIn('Donaudampfschifffahrtsgesellschaftskapitaen kosten') === null);
  const lists = normalizeInteraction(DEFAULT_INTERACTION);
  const first = (list: string[]) => (t: string): boolean => list.some((w) => t.toLowerCase().split(/[\s,.!]+/)[0] === w);
  const answer = (t: string): string => {
    const a = readCoinAnswer(t, first(lists.affirmations), first(lists.declines));
    return a === null ? 'none' : a.kind === 'yes' ? 'yes' : `no${a.thing ? `:${a.thing}` : ''}`;
  };
  for (const [t, want] of [
    ['yes', 'yes'], ['ja', 'yes'], ['the coin', 'yes'], ['yes, the token', 'yes'], ['den Coin', 'yes'], ['that one', 'yes'],
    ['no', 'no'], ['nein', 'no'], ['the phone', 'no:phone'], ['no, the phone', 'no:phone'], ['nein, das Handy', 'no:handy'],
    ['ich meine das Handy', 'no:handy'], ['I meant the graphics card', 'no:graphics card'], ['no, not the coin', 'no'],
    ['how much is btc?', 'none'], ['the weather is nice today', 'none'], ['good morning everyone', 'none'],
  ] as const) check(`${JSON.stringify(t)} -> ${want}`, answer(t) === want, answer(t));
  check('without a chain the sentence keeps no empty place', withoutChain('a small token: {name} on {chain}. Is') === 'a small token: {name}. Is' && withoutChain('Token: {name} auf {chain}. Meinst') === 'Token: {name}. Meinst');

  /* ── 3. The conversation ─────────────────────────────────────────────── */

  setIntentResolver(ruleResolver);
  const settings = normalizeInteraction(DEFAULT_INTERACTION);
  const replies: string[] = [];
  const searches: string[] = [];
  const questions: string[] = [];
  let webOn = true;
  let documents: string[] = [];
  const catalog = (): ReturnType<typeof capabilityCatalog> => capabilityCatalog(webOn ? ['PRICE', 'LOOKUP'] : ['PRICE']);
  const engine = new InteractionEngine({
    capabilities: catalog,
    db,
    settings: () => settings,
    prices: () => prices,
    priceSettings: () => ({ rateLimitPerMember: 1000, rateLimitPerChat: 1000, disclaimer: '' }),
    webSearch: () => webOn ? ({
      available: () => true,
      search: (query: string) => {
        searches.push(query);
        return Promise.resolve({ kind: 'results', provider: 'stub', scored: [], results: [{ title: 'iPhone prices', url: 'https://shop.example/iphone', domain: 'shop.example', snippet: 'From 799 EUR.' }] });
      },
    } as never) : null,
    botProfileId: 1,
    knowledge: () => ({
      query: () => Promise.resolve({ outcome: {}, passages: documents.map((text) => ({ title: 'Prices', text })), sources: documents.map(() => 'Prices') }),
      corpusFor: () => Promise.resolve({ documents: documents.length, chunks: documents.length }),
    }),
    personalize: (req: AiReplyRequest) => {
      if (req.kind !== 'lookup') return Promise.resolve(null);
      questions.push(req.memberMessage);
      req.onSourcesUsed?.([0]);
      return Promise.resolve('An iPhone starts at 799 euros.');
    },
    send: (_m: unknown, text: string) => (replies.push(text), Promise.resolve()),
    now: () => nowMs,
    random: () => 0,
  } as unknown as InteractionDeps);
  let item = 1;
  // Without her name it is a reply to her last message, which is how she is answered
  // (CCB-S6-050). `loose`: neither.
  let last = '';
  const say = async (text: string, after = 5_000, who = 'member-a', loose = false): Promise<string> => {
    nowMs += after;
    replies.length = 0;
    const answers = !loose && !/^cinderella/i.test(text);
    await engine.handle({
      groupId: 1, groupName: 'demo', itemId: item++, sharedMsgId: undefined, senderMemberId: who, senderDisplayName: 'Alice',
      sentAt: new Date(nowMs).toISOString(), type: 'text', text, linkPreview: undefined, file: undefined, forwarded: false,
      quotedFromBot: answers, ...(answers ? { quotedText: last } : {}), raw: {} as T.AChatItem,
    } satisfies CapturedMessage);
    if (replies.length > 0) last = replies.at(-1)!;
    return replies.join('\n');
  };
  const fresh = async (): Promise<void> => {
    await clear();
    world = asItWas;
    searches.length = questions.length = 0;
  };
  const EN = '🪙 The only thing I find under WEATHER is a small token: Weather Finance on bnb. Is that the one you mean?\nReply to this message with *yes* or *no*.';
  const EN_NONE = '🪙 Then I cannot give you a price: I only know coin prices, and web search is switched off for me.';
  const DE_NONE = '🪙 Dann kann ich dir keinen Preis nennen: Ich kenne nur Coin-Preise, und die Websuche ist für mich ausgeschaltet.';

  console.log('\n3. She asks, and what each answer does');
  await fresh();
  let r = await say('Cinderella, what is the price of WEATHER?');
  check('the question, word for word', r === EN, r);
  check('nothing is pinned by asking', (await unpinned()).length === 0);
  r = await say('yes');
  check('yes: pinned as a member\'s choice, and the price', (await unpinned()).join() === 'WEATHER:member-choice' && r.includes('*1 WEATHER*'), r);
  r = await say('Cinderella, what is the price of WEATHER?', 7_200_000, 'member-b');
  check('nobody is asked again', r.includes('*1 WEATHER*'), r);

  await fresh();
  r = await say('Cinderella, what is the price of EVERY?');
  check('no chain, no empty place', r === '🪙 The only thing I find under EVERY is a small token: Everyworld. Is that the one you mean?\nReply to this message with *yes* or *no*.', r);
  await fresh();
  r = await say('Cinderella, was kostet WEATHER?');
  check('in German, word for word', r === '🪙 Unter WEATHER finde ich nur einen kleinen Token: Weather Finance auf bnb. Meinst du den?\nAntworte auf diese Nachricht mit *ja* oder *nein*.', r);
  r = await say('ja');
  check('ja: pinned, and the price in German', (await unpinned()).length === 1 && r.includes('sind etwa'), r);

  console.log('\n   the price that does not come (addendum 1)');
  const NOW_EN = '🌙 Then it is Weather Finance, but no market gives me a price for it right now. Ask me again later.';
  for (const how of ['gone', 'down'] as const) {
    await fresh();
    await say('Cinderella, what is the price of WEATHER?');
    quoting = how;
    r = await say('yes');
    check(`yes, and the price ${how === 'gone' ? 'is gone' : 'cannot be reached'}: the sentence that fits, and nothing is pinned`, r === NOW_EN && (await unpinned()).length === 0, r);
    quoting = 'ok';
    r = await say('Cinderella, what is the price of WEATHER?');
    check('  so she can ask again, and a yes then ends in the price', r === EN && (await say('yes')).includes('*1 WEATHER*') && (await unpinned()).join() === 'WEATHER:member-choice', r);
  }
  await fresh();
  await say('Cinderella, was kostet WEATHER?');
  quoting = 'gone';
  r = await say('ja');
  check('in German', r === '🌙 Dann ist es Weather Finance, aber gerade nennt mir kein Markt einen Preis dafür. Frag mich später noch einmal.', r);
  await fresh();
  await say('Cinderella, what is the price of WEATHER?');
  await upsertMapping(db, { symbol: 'WEATHER', displayName: 'The operator\'s own', kind: 'crypto', chain: null, contract: null, decimals: 8, providerIds: { coingecko: 'bitcoin' }, source: 'manual', resolvedBy: null } as never);
  r = await say('yes');
  check('a pin the operator set in the meantime is used and not rewritten', (await findMapping(db, 'WEATHER'))?.source === 'manual' && r.includes('*1 WEATHER*'), r);
  await fresh();
  world = { ...none(), search: { ZZZ: [{ id: 'a', symbol: 'ZZZ', name: 'Alpha', market_cap_rank: 5 }, { id: 'b', symbol: 'ZZZ', name: 'Beta', market_cap_rank: 6 }] }, markets: [{ id: 'a', market_cap: 60_000 }, { id: 'b', market_cap: 50_000 }] };
  r = await say('Cinderella, what is the price of ZZZ?');
  quoting = 'gone';
  r = await say('2');
  check('a pick from the list is held to the same: no price, no pin, the same sentence', r.includes('Then it is Beta') && (await unpinned()).length === 0, r);
  quoting = 'ok';
  await say('Cinderella, what is the price of ZZZ?');
  r = await say('2');
  check('CONTROL: with a price the pick is pinned', (await findMapping(db, 'ZZZ'))?.displayName === 'Beta' && r.includes('*1 ZZZ*'), r);

  console.log('\n   the conversation of 18:52, with what the providers said that evening');
  await fresh();
  world = recorded;
  r = await say('Cinderella, what is the price of WEATHER?');
  check('no question about a coin she cannot price: looked up as any other word', !r.includes('is that the one') && !r.includes('Weather Finance') && searches.length === 1 && (await unpinned()).length === 0, r);
  await fresh();
  world = recorded;
  webOn = false;
  r = await say('Cinderella, what is the price of WEATHER?');
  webOn = true;
  check('web search off: she says she does not know it, once and truly', r.includes('I do not know *WEATHER*') && (await unpinned()).length === 0, r);
  await fresh();
  world = recorded;
  r = await say('Cinderella, what is the price of EVERY?');
  r = await say('yes');
  check('EVERY has a price: question, yes, price, pin', r.includes('*1 EVERY*') && (await unpinned()).join() === 'EVERY:member-choice', r);

  for (const word of SEVEN) {
    await fresh();
    r = await say(`Cinderella, what is the price of ${word}?`);
    const asks = r.startsWith(`🪙 The only thing I find under ${word} is a small token: `);
    const quiet = (await unpinned()).length === 0;
    webOn = false;
    r = await say('no');
    webOn = true;
    check(`${word}: she asks, and a no pins nothing`, asks && quiet && r === EN_NONE && (await unpinned()).length === 0, r);
  }

  await fresh();
  await say('Cinderella, what is the price of WEATHER?');
  r = await say('yes', 61 * 60_000);
  check('silence pins nothing: a yes after the question has lapsed is no answer', (await unpinned()).length === 0 && !r.includes('*1 WEATHER*'), r);
  await fresh();
  await say('Cinderella, what is the price of WEATHER?');
  r = await say('Cinderella, what is the price of BTC?');
  check('a new question is answered', r.includes('*1 BTC*'), r);
  await say('yes', 5_000, 'member-a', true);
  check('and a yes after it, to nobody, pins nothing', (await unpinned()).length === 0);
  await fresh();
  await say('Cinderella, what is the price of WEATHER?');
  await say('yes', 5_000, 'member-b');
  check('somebody else\'s yes is not an answer', (await unpinned()).length === 0);
  await fresh();
  await say('Cinderella, how much is 200 WEATHER in eur?');
  r = await say('the coin');
  check('a yes answers the whole question: the amount and the currency', r.includes('*200 WEATHER*') && r.includes('EUR'), r);

  console.log('\n4. "What does an iPhone cost?"');
  await fresh();
  r = await say('Cinderella, what does an iPhone cost?');
  check('she asks about the token, under the word as written', r.startsWith('🪙 The only thing I find under iPhone is a small token: Selling iPhone With TG on solana.'), r);
  r = await say('no, the phone');
  check('after a no, a looked up price with its source', r.includes('An iPhone starts at 799 euros.') && r.includes('shop.example'), r);
  check('the search was given the question, not the no', searches.length === 1 && (searches[0] ?? '').includes('iPhone cost') && (searches[0] ?? '').includes('phone)'), searches.join());
  check('and so was the wording', questions.join().includes('iPhone cost'), questions.join());
  check('and nothing is pinned', (await unpinned()).length === 0);
  webOn = false;
  await fresh();
  await say('Cinderella, what does an iPhone cost?');
  r = await say('the phone');
  check('web search off: the one line', r === EN_NONE && searches.length === 0, r);
  await fresh();
  await say('Cinderella, was kostet ein iPhone?');
  r = await say('nein, das Handy');
  check('and in German', r === DE_NONE, r);
  await fresh();
  world = recorded;
  r = await say('Cinderella, what does an iPhone cost?');
  check('no coin by that name and web search off: the ledger line, as before', r.includes('I do not know *iPhone*'), r);
  webOn = true;
  await fresh();
  world = recorded;
  r = await say('Cinderella, what does an iPhone cost?');
  check('and with it on, as things stand today: straight to the web, there is nothing to ask', r.includes('799 euros') && r.includes('shop.example') && (await unpinned()).length === 0, r);
  await fresh();
  r = await say('Cinderella, what is the price of the ZZQ token?');
  check('CONTROL: a word the member called a coin is not looked up as a thing', r.includes('I do not know *ZZQ*') && searches.length === 0, r);
  await fresh();
  r = await say('Cinderella, what does it cost?');
  check('CONTROL: "what does it cost" names nothing and prices nothing', !r.includes('🪙') && searches.length === 0, r);

  console.log('\n   when the model calls it conversation, which the real one does');
  setIntentResolver({ name: 'model-says-conversation', resolve: () => Promise.resolve({ intent: 'UNKNOWN', confidence: 0, slots: {}, lang: 'en' }) });
  for (const [text, asks] of [
    ['what does an iPhone cost?', 'under iPhone is'], ['was kostet ein iPhone?', 'Unter iPhone finde'], ['what is the price of WEATHER?', 'under WEATHER is'],
  ] as const) {
    await fresh();
    r = await say(`Cinderella, ${text}`);
    check(`${JSON.stringify(text)}: she still asks`, r.includes(asks), r);
  }
  await fresh();
  r = await say('Cinderella, what does an RTX 5090 cost?');
  check('she asks about RTX', r.includes('under RTX is'), r);
  r = await say('yes');
  check('and 5090 is the name of the card, not an amount', r.includes('*1 RTX*'), r);
  await fresh();
  documents = ['The CARVILON licence costs 40 euros a year.'];
  r = await say('Cinderella, what does an iPhone cost?');
  check('unless the operator\'s documents speak about it: that is theirs to answer', !r.includes('🪙') && (await unpinned()).length === 0, r);
  documents = [];
  const noWords = { en: DEFAULT_INTERACTION.persona.en.noWords, de: DEFAULT_INTERACTION.persona.de.noWords };
  for (const text of ['what does it cost?', 'was kostet das?', 'I paid the price', 'that is worth it']) {
    await fresh();
    r = await say(`Cinderella, ${text}`);
    // No model here writes a reply, so what conversation comes to is the line that says so
    // (CCB-S6-057). Any other line would be an answer about a price.
    check(`CONTROL: ${JSON.stringify(text)} stays conversation`, r === noWords[/\b(?:was|das)\b/u.test(text) ? 'de' : 'en'] && searches.length === 0, r);
  }
  await fresh();
  r = await say('the price of a phone is silly', 5_000, 'member-a', true);
  check('CONTROL: neither is a remark that was not put to her', r === '', r);
  setIntentResolver(ruleResolver);

  console.log('\n   and the weather is still the weather');
  await fresh();
  r = await say('Cinderella, how is the weather in Berlin?');
  check('CONTROL: a weather question is looked up as one', searches.join() === 'how is the weather in Berlin?', searches.join());

  console.log('\n5. When the member has already said it is a coin');
  for (const text of ['what is the price of $WEATHER?', 'what does the WEATHER token cost?', 'what is the WEATHER coin worth?', 'was kostet der WEATHER-Token?', 'Was kostet der Token WEATHER?']) {
    await fresh();
    r = await say(`Cinderella, ${text}`);
    check(`${JSON.stringify(text)}: the price, no question`, r.includes('*1 WEATHER*') && (await unpinned()).join() === 'WEATHER:member-choice', `${r} ${(await unpinned()).join()}`);
  }
  await fresh();
  r = await say(`Cinderella, what is the price of ${PUBLISH_AT}?`);
  check('a contract address: the price under the token\'s name, no question', r.includes('*1 Publish*') && (await unpinned()).join() === `${PUBLISH_AT.toUpperCase()}:member-choice`, r);
  await fresh();
  r = await say(`Cinderella, what is the price of PUBLISH ${PUBLISH_AT}?`);
  check('with the word beside it, the word is pinned', (await unpinned()).join() === 'PUBLISH:member-choice', `${r} ${(await unpinned()).join()}`);
  await fresh();
  const FAKE = '0x' + 'ab12'.repeat(10);
  world = { ...asItWas, pairs: { BTC: [pair('bsc', FAKE, 'Bitcoin Imitation', 'BTC', 90_000)] } };
  const btc = JSON.stringify(await findMapping(db, 'BTC'));
  r = await say(`Cinderella, what is the price of BTC ${FAKE}?`);
  check('a contract that borrows a pinned ticker never reaches that pin', JSON.stringify({ ...(await findMapping(db, 'BTC')), lastUsedAt: null }) === JSON.stringify({ ...(JSON.parse(btc) as object), lastUsedAt: null }).replace(/"(createdAt|updatedAt)":"([^"]+)"/g, '"$1":"$2"') && r.includes('Bitcoin Imitation'), r);

  console.log('\n6. Pins that exist');
  await fresh();
  await upsertMapping(db, { symbol: 'EVERY', displayName: 'Mine', providerIds: { coingecko: 'my-every' }, source: 'manual', locked: true });
  calls.length = 0;
  r = await say('Cinderella, what is the price of EVERY?');
  const locked = await findMapping(db, 'EVERY');
  check('a locked pin is never asked about', r.includes('*1 EVERY*'), r);
  check('never resolved, never changed', !calls.some((c) => c.includes('/search')) && locked?.displayName === 'Mine' && JSON.stringify(locked.providerIds) === '{"coingecko":"my-every"}');
  await fresh();
  await upsertMapping(db, { symbol: 'WEATHER', displayName: 'Old', providerIds: { coinmarketcap: '8630' }, source: 'resolved' });
  r = await say('Cinderella, what is the price of WEATHER?');
  check('neither is one a lookup wrote before: pinned stays pinned', r.includes('*1 WEATHER*') && (await findMapping(db, 'WEATHER'))?.displayName === 'Old', r);
  await fresh();
  await say('Cinderella, what is the price of WEATHER?');
  await upsertMapping(db, { symbol: 'WEATHER', displayName: 'Operator', providerIds: { coingecko: 'op' }, source: 'manual', locked: true });
  await say('yes');
  check('a yes never rewrites what the operator set in the meantime', JSON.stringify((await findMapping(db, 'WEATHER'))?.providerIds) === '{"coingecko":"op"}');
  await fresh();
  world = recorded;
  r = await say('Cinderella, what is the price of BTX?');
  check('several small ones: the list, as before', r.includes('*1*') && r.includes('*2*') && (await unpinned()).length === 0, r);
  await say('2');
  check('and a pick from it pins', (await unpinned()).join() === 'BTX:member-choice');

  /* ── 7. The page ─────────────────────────────────────────────────────── */

  console.log('\n7. The plugin\'s page, operated');
  setLogLevel('error');
  await fresh();
  await upsertMapping(db, { symbol: 'AAA', displayName: 'A', providerIds: { coingecko: 'a' }, source: 'resolved' });
  await upsertMapping(db, { symbol: 'BBB', displayName: 'B', providerIds: { coingecko: 'b' }, source: 'member-choice' });
  await upsertMapping(db, { symbol: 'CCC', displayName: 'C', providerIds: { coingecko: 'c' }, source: 'manual' });
  const root = tempDir('cinderella-coin-');
  const adminCfg = {
    adminPort: 0, adminUsername: 'operator', adminPasswordHash: await argon2.hash('verify-coin-password'),
    sessionSecret: 'verify-session-secret-0123456789abcdef', publicOrigin: 'https://archive.example.test',
    rpId: 'archive.example.test', webauthnOrigin: 'https://archive.example.test', rpName: 'Cinderella',
  } as AdminConfig;
  const cfg = {
    botDisplayName: 'Cinderella', simplexDbPrefix: './x', simplexFilesFolder: './x', groupName: 'test', mediaRoot: root, musicRoot: root,
    assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error',
  } as Config;
  registerNav();
  const app = buildServer({
    db, adminCfg, cfg, settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), mediaRoot: root,
    plugins: PluginService.withDefaults(db), registerViews: registerAdminViews,
  });
  await app.ready();
  const cookieOf = (h: unknown, name: string): string =>
    ([] as string[]).concat((h as string | string[] | undefined) ?? []).find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';
  const loginPage = await app.inject({ method: 'GET', url: '/login' });
  const login = await app.inject({
    method: 'POST', url: '/login', headers: { cookie: cookieOf(loginPage.headers['set-cookie'], '__Host-cinderella_login_csrf') },
    payload: { username: 'operator', password: 'verify-coin-password', _csrf: /name="_csrf" value="([^"]+)"/.exec(loginPage.body)?.[1] ?? '' },
  });
  const cookie = cookieOf(login.headers['set-cookie'], '__Host-cinderella_session');
  // The page moved to /abilities/crypto-prices under CCB-S6-035; what it is sent to did not.
  const open = async (): Promise<string> => (await app.inject({ method: 'GET', url: '/abilities/crypto-prices', headers: { cookie } })).body;
  let page = await open();
  check('the floor stands there with its default', /name="minMarketCapUsd"[^>]*value="10000000"|value="10000000"[^>]*name="minMarketCapUsd"/s.test(page));
  check('a row says how the pin came about', ['Seed, shipped with her', 'Set by you', 'Chosen by a member', 'Written by a lookup'].every((t) => page.includes(t)));
  const rows = page.split('<tr').filter((t) => t.includes('mapping-delete'));
  const stamp = (rows.find((t) => t.includes('AAA')) ?? '').match(/\d{4}-\d\d-\d\d \d\d:\d\d UTC/);
  check('and when it was last used, or that it never was', stamp !== null && rows.some((t) => t.includes('Never')));
  const csrf = /name="_csrf" value="([a-f0-9]{64})"/.exec(page)?.[1] ?? '';
  const post = (payload: string) =>
    app.inject({ method: 'POST', url: '/plugins/crypto-prices', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, payload: `_csrf=${csrf}&${payload}` });
  await post('section=behaviour&baseCurrency=USD&cacheTtlSeconds=60&rateLimitPerMember=5&rateLimitPerChat=20&minMarketCapUsd=25000000&dominanceFactor=50&disclaimer=');
  page = await open();
  check('changed and saved, both fields read back', page.includes('value="25000000"') && /name="dominanceFactor"[^>]*value="50"|value="50"[^>]*name="dominanceFactor"/s.test(page));
  const stored = ((await db.query("SELECT value FROM settings WHERE key = 'plugin:crypto-prices'")).rows[0] as { value: CryptoPricesSettings }).value;
  check('and they are what the resolver reads', stored.minMarketCapUsd === 25_000_000 && stored.dominanceFactor === 50);
  await post(`section=mapping-delete&id=${String((await findMapping(db, 'AAA'))?.id)}`);
  check('Delete removes a wrong pin', (await findMapping(db, 'AAA')) === null && (await findMapping(db, 'BBB')) !== null);

  await app.close();
  await pg.close();
  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${String(failures)} CHECK(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
