/**
 * Everything the panel would ask of another computer is answered here: the model server, the price
 * and search services, video pages. The answers are samples and say so where a person reads them.
 * There is no way out behind this file: the page's own rules forbid the browser any connection.
 */

import { sampleEmbedding } from './embedding.js';
import { COINS } from '../sample/world.js';

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const MODELS = [
  { name: 'qwen3:14b', size: 9.3e9, family: 'qwen3', parameters: '14.8B' },
  { name: 'qwen3:8b', size: 5.2e9, family: 'qwen3', parameters: '8.2B' },
  { name: 'gemma3:12b', size: 8.1e9, family: 'gemma3', parameters: '12.2B' },
  { name: 'nomic-embed-text:latest', size: 2.7e8, family: 'nomic-bert', parameters: '137M' },
];

/** Asked for and not known here. The check of the demo reads this list, and it has to be empty. */
export const unknown: string[] = [];

export async function sampleFetch(input: unknown, init?: { method?: string; body?: unknown }): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === 'demo.invalid') {
    const own = files.get(url.pathname);
    if (own) return new Response(own as BodyInit);
  }
  const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
  if (url.port === '11434') {
    if (url.pathname === '/api/version') return json({ version: '0.12.0' });
    if (url.pathname === '/api/embed') { await wait(120); return json({ embeddings: (body['input'] as string[]).map(sampleEmbedding) }); }
    if (url.pathname === '/api/tags' || url.pathname === '/api/ps') {
      await wait(180);
      return json({ models: MODELS.map((m) => ({ name: m.name, model: m.name, modified_at: new Date(Date.now() - 9 * 86_400_000).toISOString(), size: m.size, digest: 'sample', details: { format: 'gguf', family: m.family, families: [m.family], parameter_size: m.parameters, quantization_level: 'Q4_K_M' } })) });
    }
    if (url.pathname === '/api/chat') {
      await wait(900);
      return json({ model: body['model'], message: { role: 'assistant', content: JSON.stringify({ reply: 'This is a sample answer. In the real panel the language model writes here.', usedResults: [], usedDocuments: [] }) }, done: true });
    }
    if (url.pathname === '/v1/chat/completions') {
      await wait(400);
      return json({ choices: [{ message: { role: 'assistant', content: JSON.stringify({ intent: 'UNKNOWN', confidence: 0.4 }) } }] });
    }
  }
  // Claude, as somebody sees it who entered a key: a made-up one is enough, and nobody is asked (CCB-S6-066).
  if (/anthropic\.com$/.test(url.hostname)) {
    await wait(700);
    return json({ content: [{ type: 'text', text: 'This is a sample answer. The connection works.' }], stop_reason: 'end_turn', usage: { input_tokens: 24, output_tokens: 60 } });
  }
  if (/coingecko\.com$/.test(url.hostname)) {
    await wait(260);
    if (url.pathname.endsWith('/search')) {
      const q = (url.searchParams.get('query') ?? '').toLowerCase();
      const known = COINS.filter((c) => c.symbol.toLowerCase() === q || c.name.toLowerCase().includes(q));
      const list = known.length > 0 ? known.map((c) => ({ id: c.id, symbol: c.symbol, name: c.name })) : [{ id: `sample-${q}`, symbol: q.toUpperCase(), name: `Sample coin ${q.toUpperCase()}` }];
      return json({ coins: list.map((c, i) => ({ ...c, market_cap_rank: 40 + i })) });
    }
    const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean);
    const price = (id: string): number => COINS.find((c) => c.id === id)?.price ?? 0.5;
    if (url.pathname.endsWith('/coins/markets')) return json(ids.map((id) => ({ id, current_price: price(id), market_cap: price(id) * 4e7 })));
    if (url.pathname.endsWith('/simple/price')) return json(Object.fromEntries(ids.map((id) => [id, { ...Object.fromEntries((url.searchParams.get('vs_currencies') ?? 'usd').split(',').map((v) => [v, price(id)])), last_updated_at: Math.floor(Date.now() / 1000) }])));
    return json({});
  }
  if (/coinmarketcap\.com$|dexscreener\.com$/.test(url.hostname)) return json({ data: [], pairs: [] });
  if (/brave\.com$/.test(url.hostname)) { await wait(400); return json({ web: { results: [{ title: 'Sample result', description: 'A made-up page for the demo.', url: 'https://example.org/sample' }] } }); }
  if (/serper\.dev$/.test(url.hostname)) { await wait(400); return json({ organic: [{ title: 'Sample result', snippet: 'A made-up page for the demo.', link: 'https://example.org/sample' }] }); }
  if (/youtube|ytimg/.test(url.hostname)) return new Response(null, { status: 404 });
  unknown.push(`${init?.method ?? 'GET'} ${url.href}`);
  throw new TypeError('There is no network in the demo.');
}

const files = new Map<string, Uint8Array>();
/** A file the engine brings along and a library asks for by an address. */
export function ownFile(path: string, bytes: Uint8Array): void {
  files.set(path, bytes);
}
