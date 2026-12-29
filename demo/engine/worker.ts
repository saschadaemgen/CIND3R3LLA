/** The engine's place in a visitor's browser: a worker, so that the page never waits for it. */

import type { Pack, Parts } from './main.js';
import { createEngine, type Asked, type Engine } from './main.js';

interface Files { pack: string; wasm: string; initdb: string; data: string; vector: string }
declare const self: { DEMO: Partial<Files>; importScripts(...urls: string[]): void; postMessage(m: unknown): void; onmessage: ((e: { data: Message }) => void) | null };
type Message = { do: 'start'; files: string[]; zone: string; seed: number; log: Asked[] } | { do: 'ask'; id: number; q: Asked } | { do: 'page'; id: number; url: string };

/** What the build packed: zipped, and written as letters so that it can come as a script. */
async function unpack(text: string): Promise<Uint8Array> {
  const letters = atob(text);
  const zipped = new Uint8Array(letters.length);
  for (let i = 0; i < letters.length; i++) zipped[i] = letters.charCodeAt(i);
  return new Uint8Array(await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

let engine: Engine | null = null;

async function start(m: Extract<Message, { do: 'start' }>): Promise<void> {
  self.DEMO = {};
  // Scripts of this site's own, and nothing else can be loaded: the page's rules allow no other way.
  self.importScripts(...m.files);
  const part = async (k: keyof Files): Promise<Uint8Array> => {
    const b = await unpack(self.DEMO[k] ?? '');
    delete self.DEMO[k];
    return b;
  };
  const pack = JSON.parse(new TextDecoder().decode(await part('pack'))) as Pack;
  const parts: Parts = {
    wasm: await WebAssembly.compile((await part('wasm')) as BufferSource), initdb: await WebAssembly.compile((await part('initdb')) as BufferSource),
    data: await part('data'), vector: await part('vector'),
  };
  engine = await createEngine(pack, parts, { zone: m.zone, seed: m.seed, live: true, blob: (bytes, mime) => URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime })) });
  // What this tab did before it was loaded anew, once more.
  for (const q of m.log) await engine.answer(q).catch(() => undefined);
}

self.onmessage = (e): void => {
  const m = e.data;
  if (m.do === 'start') {
    start(m).then(
      () => self.postMessage({ is: 'ready' }),
      (err: unknown) => self.postMessage({ is: 'broken', why: err instanceof Error ? (err.stack ?? err.message) : String(err) }),
    );
    return;
  }
  const work = m.do === 'ask' ? (engine as Engine).answer(m.q) : (engine as Engine).page(m.url);
  work.then(
    (a) => self.postMessage({ is: 'answer', id: m.id, a }),
    (err: unknown) => self.postMessage({ is: 'answer', id: m.id, a: { status: 500, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: 'That did not work in the demo.' }), url: '' }, why: err instanceof Error ? (err.stack ?? err.message) : String(err) }),
  );
};
