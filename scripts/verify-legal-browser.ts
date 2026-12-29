/**
 * The legal links and the letter without a picture in a REAL Chrome (CCB-S6-056, D-320).
 *
 *   npx tsx scripts/verify-legal-browser.ts           about a minute
 *   PART=wide|phone|framed|letters                   one of them
 *   SHOTS=<folder>                                    keeps pictures of what it saw
 *
 * Every kind of public page is opened by its own address and the line with the links is looked for
 * where somebody sees it: inside the window, on one line, also at 390 px and without scripts. Then
 * the same pages in a frame of another origin, where it is not. The letter is held against a
 * picture beside it: the same disc, the same place, the ring in the accent, and the middle of the
 * ink in the middle of the disc, read from the pixels.
 *
 * It needs Chrome and Node 22 and is not in the offline set.
 */

import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { ADA, BOB } from './lib/full-view-stage.js';
import { buildTalkStage } from './lib/talk-stage.js';
import { launch, sleep, type Browser } from './lib/chrome.js';
import { viewToken } from '../src/web/front/full-view-kind.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const PORT = 8894;
const HOST = 8895;
const origin = `http://127.0.0.1:${String(PORT)}`;
const SHOTS = process.env['SHOTS'];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const shot = async (b: Browser, name: string, clip?: { x: number; y: number; width: number; height: number }, scale = 1): Promise<Buffer> => {
  const r = await b.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale } } : {}) }, b.page);
  const png = Buffer.from(r['data'] as string, 'base64');
  if (SHOTS) writeFileSync(`${SHOTS}/${name}.png`, png);
  return png;
};
const until = async (b: Browser, session: string, expression: string, ms = 8000): Promise<boolean> => {
  for (let i = 0; i < ms / 100; i++) {
    if (await b.run<boolean>(session, `!!(${expression})`).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
const open = async (b: Browser, url: string): Promise<void> => {
  await b.send('Page.navigate', { url }, b.page);
  await until(b, b.page, `location.href.startsWith(${JSON.stringify(url.split('?')[0])})&&document.readyState==='complete'`);
  await sleep(150);
};

/** Where the line stands, and what is really on top at the middle of each link. */
const LINE = `(()=>{const n=document.querySelector('.legal-line');if(!n)return null;const a=[...n.querySelectorAll('a')];
  const r=a.map(x=>x.getBoundingClientRect());
  return {names:a.map(x=>x.textContent),hrefs:a.map(x=>x.getAttribute('href')),tab:a.every(x=>x.target==='_blank'&&x.rel==='noopener'),
    seen:r.length>0&&r.every((q,i)=>q.width>0&&q.top>=0&&q.bottom<=innerHeight&&q.left>=0&&q.right<=innerWidth&&document.elementFromPoint(q.left+q.width/2,q.top+q.height/2)===a[i]),
    oneLine:new Set(r.map(q=>Math.round(q.top))).size===1,fits:document.documentElement.scrollWidth<=innerWidth}})()`;
interface Line { names: string[]; hrefs: string[]; tab: boolean; seen: boolean; oneLine: boolean; fits: boolean }

/** The disc's own pixels: the box of what is white in it, and the colour of its edge. */
async function letterIn(png: Buffer): Promise<{ dx: number; dy: number; size: number; edge: number[] }> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const c = { x: info.width / 2, y: info.height / 2 };
  let l = info.width, r = 0, t = info.height, b = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const i = (y * info.width + x) * 3;
    if (Math.hypot(x + 0.5 - c.x, y + 0.5 - c.y) > info.width * 0.34) continue;
    if ((data[i] ?? 0) > 140 && (data[i + 1] ?? 0) > 140 && (data[i + 2] ?? 0) > 140) { l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1); }
  }
  const at = (Math.floor(c.y) * info.width + 1) * 3;
  return { dx: (l + r) / 2 - c.x, dy: (t + b) / 2 - c.y, size: b - t, edge: [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0] };
}

async function main(): Promise<void> {
  const stage = await buildTalkStage({ origin });
  await stage.ask(ADA, 'Ada', 'A post of somebody with a picture.');
  await stage.ask(BOB, 'Bob', 'And one of somebody without.');
  await stage.app.listen({ host: '127.0.0.1', port: PORT });
  await stage.interaction.save(
    {
      ...stage.interaction.get(),
      legalPages: {
        notice: 'https://website.example/en/legal-notice', noticeDe: 'https://website.example/de/impressum',
        privacy: 'https://website.example/en/privacy', privacyDe: 'https://website.example/de/datenschutz',
        disclaimer: 'https://website.example/en/disclaimer', disclaimerDe: '',
      },
    } as never,
    'check',
  );
  const pages: [name: string, path: string, german?: boolean][] = [
    ['the stream, conversation', `/embed/${stage.talk}`],
    ['the stream, conversation, in German', `/embed/${stage.talk}?lang=de`, true],
    ['its frame opened by itself', `/embed/${stage.talk}?view=frame`],
    ['its window opened by itself', `/embed/${stage.talk}?view=teaser`],
    ['the stream, light', `/embed/${stage.light}`],
    ['the stream, rows', `/embed/${stage.plain}`],
    ['the frame of rows opened by itself', `/embed/${stage.rows}?view=frame`],
    ['the full view opened by itself', `/embed/${stage.talk}?view=lightbox&item=${viewToken(stage.posts.loner)}`],
    ['the channel block', `/embed/${stage.plain}/channels`],
    ['a post', `/embed/${stage.talk}/m/${String(stage.posts.loner)}`],
    ['a post that is not there', `/embed/${stage.talk}/m/999999`],
    ['a stream that is not there', '/embed/nothing-here'],
    ['an address that is not there', `/embed/${stage.talk}/nothing/here`],
    ['signing in', '/login'],
  ];
  const links = async (width: number, port: number): Promise<void> => {
    const at = `${String(width)} px`;
    const b = await launch({ port, width, height: width === 390 ? 844 : 900, mobile: width === 390 });
    for (const [name, path, german] of pages) {
      await open(b, origin + path);
      const line = await b.run<Line | null>(b.page, LINE);
      const names = german ? 'Impressum,Datenschutz,Haftungsausschluss' : 'Legal notice,Privacy,Disclaimer';
      check(`${at}, ${name}: three links, in view, on one line`,
        line !== null && line.names.join() === names && line.seen && line.oneLine && line.tab && (width !== 390 || line.fits), JSON.stringify(line));
      await shot(b, `links-${String(width)}-${name.replace(/[^a-z]+/gi, '-')}`);
    }
    if (width === 390) {
      await b.send('Emulation.setScriptExecutionDisabled', { value: true }, b.page);
      await b.send('Page.navigate', { url: `${origin}/embed/${stage.talk}` }, b.page);
      await sleep(1500);
      await b.send('Emulation.setScriptExecutionDisabled', { value: false }, b.page);
      check('without scripts they are there too', (await b.run<Line | null>(b.page, LINE))?.seen === true);
    }
    const loud = b.errors.filter((e) => !/404|favicon/i.test(e));
    check(`${at}: no errors`, loud.length === 0, loud.join(' | '));
    b.close();
  };

  const framed = async (): Promise<void> => {
  const host = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><iframe style="width:100%;height:700px" src="${origin}${decodeURIComponent((req.url ?? '').slice(2))}"></iframe>`);
  });
  await new Promise<void>((done) => host.listen(HOST, '127.0.0.1', () => done()));
  const f = await launch({ port: 9562, width: 1232, height: 800 });
  for (const path of [`/embed/${stage.talk}`, `/embed/${stage.talk}?view=frame`, `/embed/${stage.talk}?view=teaser`, `/embed/${stage.plain}`, `/embed/${stage.plain}/channels`]) {
    await f.send('Page.navigate', { url: `http://localhost:${String(HOST)}/?${encodeURIComponent(path)}` }, f.page);
    await sleep(600);
    const inside = await f.frame((u) => u === origin + path);
    await until(f, inside, "document.readyState==='complete'");
    check(`framed, ${path.replace(/embed\/[^/?]+/, 'embed/...')}: not there`, (await f.run<Line | null>(inside, LINE)) === null);
  }
  f.close();
  host.closeAllConnections();
  host.close();
  };

  const letters = async (): Promise<void> => {
  for (const [look, path, scale] of [['conversation', `/embed/${stage.talk}`, 2], ['window', `/embed/${stage.talk}?view=teaser`, 2], ['rows', `/embed/${stage.rows}?view=frame`, 2], ['light', `/embed/${stage.light}`, 2]] as const) {
    const b = await launch({ port: 9563, width: 1232, height: 900, extra: [`--force-device-scale-factor=${String(scale)}`, '--force-prefers-reduced-motion'] });
    await open(b, origin + path);
    await until(b, b.page, 'document.fonts.status==="loaded"');
    const two = await b.run<{ letter: number[]; picture: number[]; cut: number } | null>(b.page, String.raw`(()=>{
      const shown=(x)=>x.getClientRects().length>0,ins=document.querySelectorAll('.st-m:not(.her) .st-med .ava').length;
      const pick=(s)=>[...document.querySelectorAll(s)].find(shown);
      const l=pick(ins?'li.item .st-m:not(.her) .st-med .ini':'.item span.ava-ini'),p=pick(ins?'li.item .st-m:not(.her) .st-med img.ava':'.item:not(.from-bot):not(.from-channel) img.ava');
      if(!l)return null;l.scrollIntoView({block:'center',behavior:'instant'});
      // A single post is drawn larger than one of a pair: both are held in the unit they are drawn in.
      const box=(e)=>{const r=e.getBoundingClientRect(),b=e.closest('.st-m')||e.closest('.item'),m=b.getBoundingClientRect(),u=parseFloat(getComputedStyle(b).getPropertyValue('--u'))||1,o=ins?2:0;return [r.left+scrollX,r.top+scrollY,r.width,r.height,(r.width-o)/u,(r.height-o)/u,(r.left-m.left+o/2)/u,(m.bottom-r.bottom+o/2)/u];};
      return {letter:box(l),picture:p?box(p):[],cut:ins?1:0};})()`);
    if (two === null) { check(`${look}: a letter is on the page`, false); b.close(); continue; }
    if (two.picture.length > 0) {
      check(`${look}: as large as a picture, and in the same place`, [4, 5, 6, ...(two.cut ? [7] : [])].every((i) => Math.abs((two.letter[i] ?? 0) - (two.picture[i] ?? 9)) < 0.6), JSON.stringify(two));
    } else check(`${look}: a picture to hold it against`, look === 'window', JSON.stringify(two));
    const [x = 0, y = 0, w = 0, h = 0] = two.letter;
    const png = await shot(b, `letter-${look}`, { x: x + two.cut, y: y + two.cut, width: w - 2 * two.cut, height: h - 2 * two.cut }, 3);
    await shot(b, `letter-${look}-around`, { x: Math.max(0, x - 40), y: Math.max(0, y - 160), width: 700, height: 260 });
    const seen = await letterIn(png);
    check(`${look}: the letter stands in the middle`, Math.abs(seen.dx) <= 3 && Math.abs(seen.dy) <= 1.6 && seen.size > w * 0.28 * 3, JSON.stringify(seen));
    const accent = await b.run<string>(b.page, "getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()");
    const want = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16));
    check(`${look}: its ring is the accent`, want.every((v, i) => Math.abs(v - (seen.edge[i] ?? 0)) < 40), `${accent} ${JSON.stringify(seen.edge)}`);
    b.close();
  }

  };

  const fullView = async (): Promise<void> => {
  const v = await launch({ port: 9564, width: 1232, height: 900, extra: ['--force-device-scale-factor=2'] });
  const bobs = await stage.picture(BOB, 'Bob', 800, 600, Date.now(), 'From somebody without a picture.');
  await open(v, `${origin}/embed/${stage.talk}?view=lightbox&item=${viewToken(bobs)}`);
  const there = await until(v, v.page, "document.querySelector('span.lb-ava')");
  await sleep(1500);
  const ava = there ? await v.run<number[]>(v.page, "(()=>{const r=document.querySelector('span.lb-ava').getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()") : [];
  await shot(v, 'letter-full-view-around');
  if (ava.length === 4) {
    const seen = await letterIn(await shot(v, 'letter-full-view', { x: ava[0] ?? 0, y: ava[1] ?? 0, width: ava[2] ?? 0, height: ava[3] ?? 0 }, 3));
    check('full view: 40 px like a picture, the letter in the middle', Math.abs((ava[2] ?? 0) - 40) < 0.1 && Math.abs((ava[3] ?? 0) - 40) < 0.1 && Math.abs(seen.dx) <= 3 && Math.abs(seen.dy) <= 1.6, JSON.stringify({ ...seen, ava }));
  } else check('full view: a letter is there', false);
  v.close();
  };

  // Four browsers of one check, side by side: each looks at pages the others do not change.
  const parts = { wide: () => links(1400, 9561), phone: () => links(390, 9565), framed, letters: () => letters().then(fullView) };
  const chosen = (process.env['PART'] ?? Object.keys(parts).join()).split(',');
  await Promise.all(Object.entries(parts).filter(([name]) => chosen.includes(name)).map(([, part]) => part()));
  await stage.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error('verify-legal-browser threw:', err);
  process.exit(1);
});
