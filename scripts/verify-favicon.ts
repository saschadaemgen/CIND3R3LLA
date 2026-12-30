/**
 * The mark in the browser's tab (CCB-S6-061). Offline.
 *
 *   1. EVERY KIND OF PAGE names the files in its head: the panel, signing in, a question asked without a
 *      script, a failure, and every public page; and no document in the source is written without them.
 *   2. EACH FILE is there for somebody without a session, of the right type and size, sets no cookie and
 *      is exactly the operator's.
 *   3. `/favicon.ico` is the same picture and never leads to signing in.
 *   4. THE DEMO'S frame, which is what stands in the tab there, names them as well.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildPreviewApp } from './lib/preview-app.js';
import { previewCookie } from './lib/panel-crawl.js';
import { listEmbedInstances } from '../src/db/embeds.js';
import { ICON_FILES, ICON_LINKS } from '../src/web/tab-icon.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail && !ok ? `: ${detail}` : ''}`);
}

const { app, db } = await buildPreviewApp(8965, true);
app.get('/zz-breaks', () => Promise.reject(new Error('planted')));
await app.ready();
const cookie = await previewCookie(app);
const stranger = (url: string, accept = 'text/html') => app.inject({ method: 'GET', url, headers: { accept } });
const signedIn = (url: string) => app.inject({ method: 'GET', url, headers: { cookie, accept: 'text/html' } });

console.log('\n1. Every kind of page');
const streams = await listEmbedInstances(db);
const stream = streams[0]?.id ?? '';
const framed = streams.find((s) => s.settings.seamless)?.id ?? '';
const post = (await db.query<{ id: string }>('SELECT id FROM published_messages WHERE in_stream ORDER BY id LIMIT 1')).rows[0]?.id ?? '';
const csrf = /data-csrf="([^"]+)"/.exec((await signedIn('/home')).body)?.[1] ?? '';
const kinds: [string, { statusCode: number; body: string }, number][] = [
  ['the panel', await signedIn('/home'), 200],
  ['signing in', await stranger('/login'), 200],
  ['a question without a script', await app.inject({ method: 'POST', url: '/embeds', headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams({ _ask: 'Really?\nYes, do it' }).toString() }), 200],
  ['a failure', await signedIn('/zz-breaks'), 500],
  ['a stream', await stranger(`/embed/${stream}`), 200],
  ['a stream as a conversation', await stranger(`/embed/${stream}?look=new`), 200],
  ['a stream in a frame', await stranger(`/embed/${framed}?view=frame`), 200],
  ['its window for a home page', await stranger(`/embed/${framed}?view=teaser`), 200],
  ['the full view', await stranger(`/embed/${framed}?view=lightbox`), 200],
  ['a single post', await stranger(`/embed/${stream}/m/${post}`), 200],
  ['the announcements block', await stranger(`/embed/${stream}/channels`), 200],
  ['a post that is gone', await stranger(`/embed/${stream}/m/99999`), 404],
  ['no such stream', await stranger('/embed/none'), 404],
];
for (const [what, r, status] of kinds) {
  const head = /<head\b[^>]*>([\s\S]*?)<\/head>/.exec(r.body)?.[1] ?? '';
  check(`${what} names them once`, r.statusCode === status && head.split(ICON_LINKS).length === 2, `${String(r.statusCode)} ${head.slice(0, 120)}`);
}
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : f.endsWith('.ts') ? [join(dir, f)] : []));
/** Every file that writes a head of its own: a page added later has to name them too. */
const heads = files('src/web').filter((f) => /<head>/.test(readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')));
check('no head in the source is without them', heads.length >= 4 && heads.every((f) => readFileSync(f, 'utf8').includes('ICON_LINKS')), heads.join());

console.log('\n2. The files');
const named = [...ICON_LINKS.matchAll(/href="([^"]+)"/g)].map((m) => m[1] ?? '');
check('the head names all of them', named.join() === ICON_FILES.map((f) => `/assets/${f}`).join(), named.join());
const sizes: Record<string, number> = { 'icon-96.png': 96, 'icon-192.png': 192, 'apple-touch-icon.png': 180 };
for (const f of ICON_FILES) {
  const r = await stranger(`/assets/${f}`, 'image/*');
  const type = String(r.headers['content-type']);
  const size = sizes[f];
  check(
    `${f}: there without a session, the operator's own bytes, no cookie`,
    r.statusCode === 200 && r.headers['set-cookie'] === undefined && (f.endsWith('.ico') ? /^image\/(?:x-icon|vnd\.microsoft\.icon)$/.test(type) : type === 'image/png') &&
      r.rawPayload.equals(readFileSync(join('assets', 'icons', f))) && (size === undefined || (await sharp(r.rawPayload).metadata()).width === size),
    `${String(r.statusCode)} ${type}`,
  );
}
check('what they were made from is not served', (await stranger('/assets/icon.svg')).statusCode === 404);

console.log('\n3. /favicon.ico');
for (const [who, r] of [['a stranger', await stranger('/favicon.ico', 'image/*')], ['who is signed in', await app.inject({ method: 'GET', url: '/favicon.ico', headers: { cookie } })]] as const) {
  check(`${who} gets the picture, kept for a day, and no cookie`, r.statusCode === 200 && r.headers['content-type'] === 'image/x-icon' && r.headers['cache-control'] === 'public, max-age=86400' && r.headers['set-cookie'] === undefined && r.headers['location'] === undefined && r.rawPayload.equals(readFileSync('assets/icons/favicon.ico')), `${String(r.statusCode)} ${JSON.stringify(r.headers)}`);
}
const drawn = [...Array(readFileSync('assets/icons/favicon.ico').readUInt16LE(4)).keys()].map((i) => readFileSync('assets/icons/favicon.ico')[6 + 16 * i]);
check('the sizes the head promises are the ones in it', /sizes="([^"]+)"/.exec(ICON_LINKS)?.[1] === drawn.map((n) => `${String(n)}x${String(n)}`).join(' '), drawn.join());

console.log('\n4. The demo');
check('its frame has a place for them, and the build fills it', readFileSync('demo/shell/boot.js', 'utf8').includes("</title>__ICONS__<") && /replace\('__ICONS__', ICON_LINKS\)/.test(readFileSync('demo/build.ts', 'utf8')) && !ICON_LINKS.includes("'"));

await app.close();
console.log(failures === 0 ? '\nThe mark in the tab: PASSED\n' : `\nThe mark in the tab: ${String(failures)} FAILED\n`);
process.exit(failures === 0 ? 0 : 1);
