/**
 * Builds the public demo of the Admin Panel: plain files and nothing else (docs/architecture.md §34).
 *
 *   npm run demo -- --out <folder>
 *
 * The sample world is made, the panel is started over it in the very form a visitor's browser runs
 * it, every page is drawn once, and what came out is written down. The build stops and says why when
 *   - the panel has a page the demo knows no sample data for, or a page shows nothing of it,
 *   - a page answers with an error or leads to one,
 *   - the panel uses a part of Node or asks for an address the demo has no answer for,
 *   - a real name, address, key or withheld text is found in the finished files.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { tempDir } from '../scripts/lib/temp.js';
import { setLogLevel } from '../src/log.js';
import { ALL_PAGES } from '../src/web/panel/structure.js';
import { bundle } from './build/bundle.js';
import { searchFor } from './build/search.js';
import { seed } from './build/seed.js';
import type { createEngine as CreateEngine, Engine, Pack } from './engine/main.js';
import { NOTES } from './sample/notes.js';
import { PAGES } from './sample/pages.js';
import { ORIGIN } from './sample/world.js';
import { ICON_LINKS } from '../src/web/tab-icon.js';

const ROOT = resolve(import.meta.dirname, '..');
const PGLITE = join(ROOT, 'node_modules', '@electric-sql', 'pglite', 'dist');
const digest = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex').slice(0, 16);
const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'video/mp4': 'mp4', 'application/pdf': 'pdf' };

/** Every address the menu, a tab or a page leads to. */
const unescape = (s: string): string => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const linksOf = (page: string): string[] => [...page.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)].map((m) => unescape(m[1] ?? ''));

/**
 * A script of the panel says `location` and `history`. In the demo the browser's own address is only
 * the name of a file (demo/shell/boot.js), so the copies ask the demo where they are instead.
 */
export function inTheDemo(code: string): string {
  const PROPS = 'href|pathname|search|hash|origin|protocol|host|hostname|assign|replace|reload|replaceState|pushState|state|scrollRestoration|back|go|length';
  const out = code.replace(new RegExp(`(?<![\\w$.'"-])(?:window\\.)?(location|history)(?=\\.(?:${PROPS})\\b|[,}])`, 'g'), (_all, which: string) => (which === 'location' ? 'demoAt' : 'demoHistory'));
  const left = /(?<![\w$.'"-])(?:window\.|document\.)(?:location|history|URL|referrer)\b|(?<![\w$.'"\s-])location\s*=[^=]/.exec(out);
  if (left) throw new Error(`A script of the panel uses the page's address in a way the demo does not know: "${out.slice(Math.max(0, left.index - 40), left.index + 60)}"`);
  return out;
}

export interface Built { pages: string[]; drawn: string[]; first: number; whole: number; files: number }

export async function buildDemo(out: string, say: (line: string) => void = console.log): Promise<Built> {
  const assetsFrom = join(ROOT, 'public', 'assets');
  if (!existsSync(join(assetsFrom, 'app.css'))) throw new Error('The panel is not built yet: run `npm run build` first.');
  setLogLevel('warn');
  const work = tempDir('cinderella-demo-');
  const at = `${resolve(out)}.new`;
  rmSync(at, { recursive: true, force: true });
  const write = (path: string, bytes: Uint8Array | string): void => {
    const file = join(at, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  };

  const began = Date.now();
  const step = (words: string): void => say(`  ${((Date.now() - began) / 1000).toFixed(0).padStart(3)} s  ${words}`);
  step('the panel as one script');
  const node = await bundle('demo/engine/main.ts', 'esm');
  const browser = await bundle('demo/engine/worker.ts', 'iife');
  step('the sample world');
  const world = await seed(join(work, 'world'));

  /* ── the plain files ── */
  const samples: Pack['samples'] = {};
  for (const [name, f] of world.files) {
    samples[name] = { ...f.about, url: `/files/${name}` };
    write(`files/${name}`, f.bytes);
  }
  const assets: Record<string, string> = {};
  for (const name of readdirSync(assetsFrom)) {
    const from = join(assetsFrom, name);
    if (!statSync(from).isFile()) continue;
    // What `npm run assets` no longer makes may still lie there from an earlier version.
    if (name.endsWith('.js') && !['htmx.min.js'].includes(name) && !existsSync(join(ROOT, 'assets', name))) continue;
    const bytes = name.endsWith('.js') ? Buffer.from(inTheDemo(readFileSync(from, 'utf8'))) : readFileSync(from);
    assets[name] = digest(bytes);
    write(`assets/${name}`, bytes);
  }
  for (const name of readdirSync(join(ROOT, 'assets', 'fonts'))) {
    const bytes = readFileSync(join(ROOT, 'assets', 'fonts', name));
    if (name.endsWith('.woff2')) write(`assets/fonts/${name}`, bytes);
    if (name === 'SourceSans3VF-Upright.ttf') write('embed/fonts/source-sans-3.ttf', bytes);
    if (name === 'JetBrainsMonoVF.ttf') write('embed/fonts/jetbrains-mono.ttf', bytes);
  }

  /* ── the panel, started as a visitor's browser starts it ── */
  step('the panel is started');
  const scripts: Record<string, string> = {};
  const made: Record<string, string> = {};
  const finisher: Pack['finisher'] = {
    scripts, made, missing: [],
    collect: {
      script(d, code) {
        write(`files/${d}.js`, inTheDemo(code));
        return (scripts[d] = `/files/${d}.js`);
      },
      file(d, bytes, mime) {
        const name = `${d}.${EXTENSIONS[mime.split(';')[0] ?? ''] ?? 'bin'}`;
        write(`files/${name}`, bytes);
        return (made[d] = `/files/${name}`);
      },
    },
  };
  const pack: Pack = { snapshot: world.snapshot, samples, placed: world.placed, assets, finisher };
  const script = join(work, 'engine.mjs');
  writeFileSync(script, node.code);
  const { createEngine } = (await import(pathToFileURL(script).href)) as { createEngine: typeof CreateEngine };
  const binary = (f: string): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(join(PGLITE, f)));
  const vector = readFileSync(join(ROOT, 'node_modules', '@electric-sql', 'pglite-pgvector', 'dist', 'vector.tar.gz'));
  const engine = await createEngine(pack, { wasm: await WebAssembly.compile(binary('pglite.wasm')), initdb: await WebAssembly.compile(binary('initdb.wasm')), data: binary('pglite.data'), vector: new Uint8Array(vector) }, { zone: 'UTC', seed: 1, live: false, blob: null });

  /* ── every page, once ── */
  const wanted = ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href]));
  const without = wanted.filter((h) => !(h in PAGES));
  if (without.length > 0) throw new Error(`The panel has pages the demo has no sample data for: ${without.join(', ')}. Add them to demo/sample/pages.ts, and to demo/build/seed.ts what they show.`);
  const over = Object.keys(PAGES).filter((h) => !wanted.includes(h));
  if (over.length > 0) throw new Error(`demo/sample/pages.ts names pages the panel no longer has: ${over.join(', ')}.`);

  const drawn: string[] = [];
  const draw = (path: string, body: string): void => {
    const page = body.replace(/<!--[\s\S]*?-->/g, '').replace('<script src="/demo/boot.js">', `<script src="/demo/boot.js" data-drawn="${path}">`);
    if (page.includes('-->')) throw new Error(`${path}: the page holds "-->", which would end the place where the demo puts the page as it is by then.`);
    write(`${path.slice(1)}.html`, page);
    drawn.push(path);
  };
  const empty: string[] = [];
  const { seen, bad } = await walk(engine, [...wanted, ...world.streams.map((s) => `/embed/${s.id}`), '/search'], (url, a) => {
    const words = PAGES[url];
    if (words) {
      const markup = a.body.slice(Math.max(0, a.body.indexOf('data-page-layer')));
      const main = `${unescape(markup.replace(/<[^>]+>/g, ' '))} ${unescape(markup)}`.replace(/\s+/g, ' ');
      const lost = words.filter((w) => !main.includes(w));
      if (lost.length > 0) empty.push(`${url} (looked for ${lost.map((w) => `"${w}"`).join(', ')})`);
    }
    if (words || /^\/(?:embed|publishing\/streams)\/[a-z]+$/.test(url) || url === '/search') draw(url, a.body);
  });
  if (bad.length > 0) throw new Error(`Pages of the demo that do not work:\n  ${bad.join('\n  ')}`);
  if (empty.length > 0) throw new Error(`Pages without their sample data:\n  ${empty.join('\n  ')}`);
  step(`${String(seen.length)} addresses walked`);
  await everyStream(engine, world.streams.map((s) => s.id));
  if (engine.unknown.length > 0) throw new Error(`The panel asked for addresses the demo has no sample answer for:\n  ${[...new Set(engine.unknown)].join('\n  ')}`);
  step(`${String(seen.length)} addresses looked at, ${String(drawn.length)} pages drawn`);
  write('index.html', readFileSync(join(at, 'home.html')));
  write('page.html', '<!doctype html><html lang="en"><head><script src="/demo/boot.js" data-drawn=""></script><meta charset="utf-8"><title>CIND3R3LLA Admin Panel, demo</title></head><body><p>This page of the demo needs a browser that runs scripts. <a href="/home">To the first page</a></p></body></html>');

  step(`${String(Object.keys(scripts).length)} scripts of the streams`);
  /* ── the frame, the engine and what it carries ── */
  const packed = (name: string, key: string, bytes: Uint8Array): string => {
    const code = `self.DEMO.${key}="${gzipSync(bytes, { level: 9 }).toString('base64')}"`;
    const path = `demo/${name}-${digest(code)}.js`;
    write(path, code);
    return `/${path}`;
  };
  if (finisher.missing.length > 0) throw new Error(`Pages of the demo name files that are not there:\n  ${[...new Set(finisher.missing)].slice(0, 20).join('\n  ')}`);
  delete finisher.collect;
  const files = [
    packed('sample', 'pack', Buffer.from(JSON.stringify(pack))), packed('database', 'wasm', binary('pglite.wasm')), packed('database', 'initdb', binary('initdb.wasm')),
    packed('database', 'data', binary('pglite.data')), packed('database', 'vector', vector),
  ];
  const enginePath = `demo/panel-${digest(browser.code)}.js`;
  write(enginePath, browser.code);
  const built = { engine: `/${enginePath}`, files, origin: ORIGIN, notes: NOTES, drawn };
  const shell = join(ROOT, 'demo', 'shell');
  write('demo/shell.js', readFileSync(join(shell, 'shell.js'), 'utf8').replace('/* __BUILT__ */', () => `var BUILT = ${JSON.stringify(built).replace(/</g, '\\u003c')};`));
  const boot = readFileSync(join(shell, 'boot.js'), 'utf8');
  if (!boot.includes('__ICONS__')) throw new Error('demo/shell/boot.js has no place for the icons of the tab (__ICONS__).');
  write('demo/boot.js', boot.replace('__ICONS__', ICON_LINKS));
  for (const name of ['shell.css', 'passkey.js']) write(`demo/${name}`, readFileSync(join(shell, name)));
  write('robots.txt', 'User-agent: *\nDisallow: /\n');
  write('licenses.txt', licenses());

  const found = searchFor(at, { pack, engine: browser.code });
  if (found.length > 0) throw new Error(`The finished files hold what must not be in them:\n  ${found.join('\n  ')}`);

  /* ── zipped beside each, for a web server that hands them out as they are ── */
  let whole = 0;
  let count = 0;
  const zipped = new Map<string, number>();
  for (const f of readdirSync(at, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const path = join(f.parentPath, f.name);
    let size = statSync(path).size;
    if (['.html', '.js', '.css', '.ttf', '.txt'].includes(extname(path)) && size > 600) {
      const z = gzipSync(readFileSync(path), { level: 9 });
      writeFileSync(`${path}.gz`, z);
      size = z.length;
    }
    zipped.set(path.slice(at.length + 1).replace(/\\/g, '/'), size);
    whole += size;
    count++;
  }
  // The first page with everything it needs to be seen: its styles, scripts, letters and pictures.
  const home = readFileSync(join(at, 'home.html'), 'utf8');
  const parts = new Set(['index.html', 'home.html', 'demo/shell.js', 'demo/shell.css', 'demo/boot.js', 'assets/fonts/inter-latin-wght-normal.woff2', ...[...home.matchAll(/(?:src|href)="\/((?:assets|files|demo)\/[^"?]+)/g)].map((m) => m[1] ?? '')]);
  const first = [...parts].reduce((n, p) => n + (zipped.get(p) ?? 0), 0);

  rmSync(`${resolve(out)}.old`, { recursive: true, force: true });
  if (existsSync(out)) renameSync(out, `${resolve(out)}.old`);
  renameSync(at, resolve(out));
  rmSync(`${resolve(out)}.old`, { recursive: true, force: true });
  return { pages: seen, drawn, first, whole, files: count };
}

/** Follows every link from page to page. What is no page of the demo is not followed. */
export async function walk(engine: Engine, start: string[], met: (url: string, a: Awaited<ReturnType<Engine['page']>>) => void): Promise<{ seen: string[]; bad: string[] }> {
  const queue = [...start];
  const seen = new Set<string>();
  const bad: string[] = [];
  // A page with filters has more addresses than anybody opens: a few of each are enough.
  const variants = new Map<string, number>();
  while (queue.length > 0) {
    if (seen.size > 1500) throw new Error('The walk through the panel finds no end.');
    const url = queue.shift() as string;
    if (seen.has(url)) continue;
    seen.add(url);
    const a = await engine.page(url);
    if (a.status !== 200) bad.push(`${url}: ${String(a.status)} ${a.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160)}`);
    if (a.url === url) met(url, a);
    if (!(a.headers['content-type'] ?? '').includes('text/html')) continue;
    for (const link of linksOf(a.body)) {
      const to = new URL(link, ORIGIN + url);
      const path = to.pathname + to.search;
      if (to.origin !== ORIGIN || /^\/(?:en|de|assets|files|login|logout)(?:\/|$)/.test(path)) continue;
      if (seen.has(path) || queue.includes(path)) continue;
      const n = variants.get(to.pathname) ?? 0;
      if (to.search !== '' && n >= 5) continue;
      if (to.search !== '') variants.set(to.pathname, n + 1);
      queue.push(path);
    }
  }
  return { seen: [...seen], bad };
}

/** A stream carries other scripts with other settings. Every one of them has to be a file of the demo. */
async function everyStream(engine: Engine, ids: string[]): Promise<void> {
  const before = await engine.db.query<{ id: string; settings: string }>('SELECT id, settings::text AS settings FROM embed_instances');
  const on = [true, false];
  for (const look of ['conversation', 'rows'])
    for (const seamless of on)
      for (const listenAlong of on)
        for (const mode of ['dark', 'auto'])
          for (const slideshow of on) {
            await engine.db.query(`UPDATE embed_instances SET settings = settings || $1::jsonb || jsonb_build_object('theme', (settings->'theme') || $2::jsonb, 'slideshow', (settings->'slideshow') || $3::jsonb, 'groupSize', (settings->'groupSize') || $3::jsonb)`, [
              JSON.stringify({ look, seamless, listenAlong }), JSON.stringify({ mode }), JSON.stringify({ enabled: slideshow, show: slideshow }),
            ]);
            for (const q of ['', '?lang=de', '?view=frame', '?view=teaser', ...(listenAlong && slideshow ? ['?view=lightbox'] : [])]) await engine.page(`/embed/${ids[0] as string}${q}`);
          }
  for (const r of before.rows) await engine.db.query('UPDATE embed_instances SET settings = $2::jsonb WHERE id = $1', [r.id, r.settings]);
  for (const id of ids) await engine.page(`/embed/${id}/channels`);
}

/** What the demo carries of others, with their terms. */
function licenses(): string {
  const of = (name: string): string => {
    const dir = join(ROOT, 'node_modules', name);
    const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
    const { version, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string; license: string };
    return `${name} ${version} (${license})\n\n${file ? readFileSync(join(dir, file), 'utf8') : 'See the package.'}`;
  };
  const fonts = ['Inter-OFL.txt', 'SourceSans3-LICENSE.md', 'JetBrainsMono-OFL.txt', 'SpaceGrotesk-OFL.txt'].map((f) => `${f}\n\n${readFileSync(join(ROOT, 'assets', 'fonts', f), 'utf8')}`);
  return [`This demo is made from CIND3R3LLA, AGPL-3.0-or-later. Its source is public.`, ...['@electric-sql/pglite', '@electric-sql/pglite-pgvector', 'htmx.org', 'lucide-static', 'qrcode', 'music-metadata'].map(of), ...fonts].join(`\n\n${'-'.repeat(72)}\n\n`);
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename);
if (isMain) {
  const given = process.argv.indexOf('--out');
  const out = given > 0 ? process.argv[given + 1] : undefined;
  if (!out) {
    console.error('Usage: npm run demo -- --out <folder>');
    process.exit(2);
  }
  console.log('The demo of the panel is built.');
  buildDemo(resolve(out)).then(
    (b) => {
      console.log(`DEMO OK - ${String(b.drawn.length)} pages, first page ${(b.first / 1024).toFixed(0)} KB, everything ${(b.whole / 1048576).toFixed(1)} MB in ${String(b.files)} files: ${resolve(out)}`);
      process.exit(0);
    },
    (err: unknown) => {
      // What lies there from before stays as it is.
      rmSync(`${resolve(out)}.new`, { recursive: true, force: true });
      console.error(`DEMO FAILED - ${err instanceof Error ? err.message : String(err)}`);
      if (process.env['DEMO_TRACE'] && err instanceof Error) console.error(err.stack);
      process.exit(1);
    },
  );
}
