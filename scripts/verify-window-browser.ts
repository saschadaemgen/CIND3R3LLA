/**
 * The stream's window on a home page and the other things of CCB-S6-055, in a REAL Chrome.
 *
 *   npx tsx scripts/verify-window-browser.ts                       all parts, about three minutes
 *   PART=arrive|window|still|read|head|sign  npx tsx ...           one of them
 *   SHOTS=<folder>                                                 keeps pictures of what it saw
 *
 * `window` holds the window to its heights, one line round it, one post whole in the middle, what it
 * waits for, a new post and a withdrawn one, and the light on its edge. `still` is the window with
 * reduced motion and without scripts. `read` presses "Read all of it" and reads the whole post in
 * the full view. `head` is `view=frame&head=1` beside a page's heading. `sign` is a channel's sign
 * standing once, and `arrive` a channel's small picture that comes while the page is open.
 *
 * It needs Chrome and Node 22 and is not in the offline set. How it feels is seen by using it.
 */

import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { buildTalkStage, type TalkStage } from './lib/talk-stage.js';
import { launch, sleep, type Browser } from './lib/chrome.js';
import { HOST_SCRIPT } from './lib/full-view-host.js';
import { recordOptOut } from '../src/db/consent.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

/* A port of its own for every part: what a part before left open must not answer for this one. */
let port = 8870;
let origin = '';
const PART = process.env['PART'] ?? 'arrive,window,still,read,head,sign';
const SHOTS = process.env['SHOTS'];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let debug = 9720;

const shot = async (b: Browser, name?: string): Promise<Buffer> => {
  const r = await b.send('Page.captureScreenshot', { format: 'png' }, b.page);
  const png = Buffer.from(r['data'] as string, 'base64');
  if (SHOTS && name) writeFileSync(`${SHOTS}/${name}.png`, png);
  return png;
};
async function until(b: Browser, expression: string, ms = 8000): Promise<boolean> {
  for (let i = 0; i < ms / 100; i++) {
    if (await b.run<boolean>(b.page, `!!(${expression})`)) return true;
    await sleep(100);
  }
  return false;
}
const wake = (b: Browser): Promise<unknown> => b.run(b.page, "document.dispatchEvent(new Event('visibilitychange'))");
/** Asks the page to look now until it has seen it: it asks by itself only every 18 seconds. */
async function seen(b: Browser, expression: string): Promise<boolean> {
  for (let i = 0; i < 12; i++) {
    await wake(b);
    if (await until(b, expression, 2500)) return true;
  }
  return false;
}
const move = (b: Browser, x: number, y: number): Promise<unknown> => b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, b.page);
const open = async (stage: TalkStage, q: string, width: number, o: { mobile?: boolean; height?: number; extra?: string[] } = {}): Promise<Browser> => {
  const b = await launch({ port: debug++, width, height: o.height ?? 900, mobile: o.mobile === true, ...(o.extra ? { extra: o.extra } : {}) });
  await b.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?${q}` }, b.page);
  await until(b, "document.querySelector('li.item')", 20000);
  await sleep(2500);
  return b;
};

/** Runs in the page: how the window stands. */
const STATE = String.raw`(()=>{
  const run=document.getElementById('tv-run'),r=run.getBoundingClientRect(),list=[...run.querySelectorAll('.items>li.item')].filter(x=>!x.hidden);
  const content=(x)=>{const q=[...x.querySelectorAll(':scope>.turn>.st-m,:scope>.st-ch')].map(e=>e.getBoundingClientRect()).filter(e=>e.height);return {top:Math.min(...q.map(e=>e.top))-r.top,bottom:Math.max(...q.map(e=>e.bottom))-r.top};};
  const on=list.filter(x=>x.classList.contains('on')),c=on[0]?content(on[0]):null;
  return {on:on.length?on[0].id:'',ons:on.length,posts:list.length,ticks:document.querySelectorAll('#tv-ticks>i').length,filled:document.querySelectorAll('#tv-ticks>i.on').length,
    mid:c?(c.top+c.bottom)/2-r.height/2:999,high:c?c.bottom-c.top:999,room:r.height*.74,
    tallest:Math.max(...list.map(x=>{const q=content(x);return q.bottom-q.top;})),
    inert:list.filter(x=>x.inert).length,faded:list.filter(x=>!x.classList.contains('on')&&getComputedStyle(x).opacity==='0.34').length,full:on[0]?getComputedStyle(on[0]).opacity:'',
    button:document.getElementById('tv-hold').textContent,pressed:document.getElementById('tv-hold').getAttribute('aria-pressed'),
    chars:on[0]?[...on[0].querySelectorAll('.turn .st-txt>.body,.st-ch>.tx>.body')].reduce((n,b)=>n+b.textContent.trim().length,0):0,
    picture:on[0]?!!on[0].querySelector('.st-seg img,.st-seg video,.st-seg .video-card'):false};
})()`;
interface State { on: string; ons: number; posts: number; ticks: number; filled: number; mid: number; high: number; room: number; tallest: number; inert: number; faded: number; full: string; button: string; pressed: string | null; chars: number; picture: boolean }
const state = (b: Browser): Promise<State> => b.run<State>(b.page, STATE);
const rests = (s: State): number => Math.min(16000, 3600 + s.chars * 48 + (s.picture ? 1800 : 0));
const nextRest = async (b: Browser, after: string, ms = 20000): Promise<State> => {
  await until(b, `document.querySelector('.tv .items>li.on')&&document.querySelector('.tv .items>li.on').id!=='${after}'`, ms);
  await sleep(1400);
  return state(b);
};

async function windowPart(stage: TalkStage): Promise<void> {
  console.log('\nThe window of a home page');
  for (const [name, q, width, mobile, want] of [
    ['697', 'view=teaser', 697, false, 752], ['600', 'view=teaser', 600, false, 782], ['390', 'view=teaser', 390, true, 722],
    ['776 with room', 'view=teaser&room=1', 776, false, 832], ['390 with room', 'view=teaser&room=1', 390, true, 758],
  ] as const) {
    const b = await open(stage, q, width, { mobile });
    const high = await b.run<number>(b.page, 'document.body.getBoundingClientRect().height');
    check(`${name}: the page is ${String(want)} high`, Math.abs(high - want) < 0.5, String(high));
    const s = await state(b);
    check(`${name}: one post rests whole in the middle at full strength`, s.ons === 1 && Math.abs(s.mid) <= 1.5 && s.high <= s.room + 1 && s.full === '1', JSON.stringify([s.ons, s.mid, s.high, s.room, s.full]));
    check(`${name}: every post fits between the soft edges`, s.tallest <= s.room + 1, `${String(s.tallest)} of ${String(s.room)}`);
    check(`${name}: the others stand at a third and cannot be focused`, s.inert === s.posts - 1 && s.faded === s.posts - 1, JSON.stringify([s.posts, s.inert, s.faded]));
    check(`${name}: at most twelve posts, one tick each`, s.posts <= 12 && s.posts > 6 && s.ticks === s.posts && s.filled === 1, JSON.stringify([s.posts, s.ticks, s.filled]));
    check(`${name}: nothing is wider than the page`, (await b.run<number>(b.page, 'document.documentElement.scrollWidth-document.documentElement.clientWidth')) <= 0);
    // The line round it: the middle of each side, read from the picture, is one and the same colour.
    const box = await b.run<{ x: number; y: number; w: number; h: number }>(b.page, "(()=>{const r=document.getElementById('tv').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()");
    await b.run(b.page, "document.querySelectorAll('.tv-light,.tv-spark').forEach(e=>e.style.visibility='hidden')");
    await sleep(200);
    const { data, info } = await sharp(await shot(b, `window-${name.replaceAll(' ', '-')}`)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number): string => { const i = (Math.floor(y) * info.width + Math.floor(x)) * info.channels; return [data[i], data[i + 1], data[i + 2]].join(); };
    const sides = [at(box.x + box.w / 2, box.y), at(box.x + box.w / 2, box.y + box.h - 1), at(box.x, box.y + box.h / 2), at(box.x + box.w - 1, box.y + box.h / 2)];
    const second = [at(box.x + box.w / 2, box.y + 1), at(box.x + box.w / 2, box.y + box.h - 2), at(box.x + 1, box.y + box.h / 2), at(box.x + box.w - 2, box.y + box.h / 2)];
    check(`${name}: one line of one strength on all four sides, two pixels`, new Set([...sides, ...second]).size === 1, `${sides.join(' | ')} / ${second.join(' | ')}`);
    check(`${name}: no errors`, b.errors.length === 0, b.errors.join(' | '));
    b.close();
  }

  const b = await open(stage, 'view=teaser', 697);
  await move(b, 690, 890);
  let s = await state(b);
  // How long one rests: from one change to the next, against what reading it takes.
  s = await nextRest(b, s.on);
  const first = s.on;
  const began = Date.now() - 1400;
  const takes = rests(s);
  s = await nextRest(b, first);
  const took = Date.now() - 1400 - began;
  check(`it rests as long as reading takes (${String(takes)} ms for ${String(s.chars)} characters), then the next one comes`, took >= takes - 400 && took <= takes + 2600, `${String(took)} ms`);
  await move(b, 350, 350);
  s = await state(b);
  await sleep(rests(s) + 1500);
  check('it waits under the pointer', (await state(b)).on === s.on);
  await move(b, 690, 890);
  check('and goes on when the pointer leaves', (await nextRest(b, s.on)).on !== s.on);

  const press = async (): Promise<void> => {
    const p = await b.run<{ x: number; y: number }>(b.page, "(()=>{const r=document.getElementById('tv-hold').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
    await b.click(p.x, p.y);
  };
  await press();
  s = await state(b);
  check('the button says "Go on" once it is pressed', s.button === 'Go on' && s.pressed === 'true', JSON.stringify([s.button, s.pressed]));
  await sleep(rests(s) + 1500);
  check('and nothing moves', (await state(b)).on === s.on);
  await press();
  check('pressed again it goes on', (await nextRest(b, s.on)).on !== s.on && (await state(b)).button === 'Pause');

  // A really new post takes the next place.
  s = await state(b);
  const fresh = await stage.ask('member-window-new-000000000', 'Nina', 'A really new post for the window.');
  check('a new post reaches the open window', await seen(b, `document.getElementById('msg-${String(fresh)}')`));
  const came = await state(b);
  const after = came.on === `msg-${String(fresh)}` ? came : await nextRest(b, came.on);
  check('a new post takes the next place', after.on === `msg-${String(fresh)}`, `${came.on}, then ${after.on}, instead of msg-${String(fresh)}`);
  // Its asker takes consent back while it rests: gone in that moment, also from the ticks.
  await press();
  s = await state(b);
  await recordOptOut(stage.db, 'member-window-new-000000000', new Date().toISOString());
  const left = await seen(b, `!document.getElementById('msg-${String(fresh)}')`);
  const now = await state(b);
  check('a withdrawn post is gone at once, and another stands whole in the middle', left && now.ons === 1 && now.on !== `msg-${String(fresh)}` && Math.abs(now.mid) <= 1.5, JSON.stringify([left, now.on, now.mid]));
  check('and its tick with it', now.ticks === now.posts && now.filled === 1, JSON.stringify([now.ticks, now.posts, s.ticks]));
  await press();

  // The light on the edge: once round in a while, never two.
  await b.send('Page.reload', {}, b.page);
  await until(b, "document.querySelector('.tv-spark')", 20000);
  check('a light runs round the edge now and then', await until(b, "document.querySelector('.tv-spark').getAnimations().some(a=>a.playState==='running')", 9000));
  let most = 0;
  for (let i = 0; i < 40; i++) {
    most = Math.max(most, await b.run<number>(b.page, "document.querySelector('.tv-spark').getAnimations().filter(a=>a.playState==='running').length"));
    await sleep(150);
  }
  check('never two at once', most === 1, String(most));
  await shot(b, 'window-light');
  check('no errors', b.errors.length === 0, b.errors.join(' | '));
  b.close();
}

async function still(stage: TalkStage): Promise<void> {
  console.log('\nThe window without motion and without scripts');
  const r = await open(stage, 'view=teaser', 697, { extra: ['--force-prefers-reduced-motion'] });
  let s = await state(r);
  check('with reduced motion the button says "Next"', s.button === 'Next', s.button);
  await sleep(7000);
  check('and nothing moves by itself', (await state(r)).on === s.on && (await r.run<number>(r.page, 'document.getAnimations().length')) === 0);
  const p = await r.run<{ x: number; y: number }>(r.page, "(()=>{const r=document.getElementById('tv-hold').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
  await r.click(p.x, p.y);
  await sleep(400);
  s = await state(r);
  check('pressed, the next one is there at once, whole in the middle', Math.abs(s.mid) <= 1.5 && s.ons === 1);
  r.close();

  const n = await launch({ port: debug++, width: 697, height: 900 });
  await n.send('Emulation.setScriptExecutionDisabled', { value: true }, n.page);
  await n.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=teaser` }, n.page);
  await sleep(1500);
  await n.send('Emulation.setScriptExecutionDisabled', { value: false }, n.page);
  const seen = await n.run<{ shown: number; first: boolean; cut: boolean; foot: string }>(n.page, "(()=>{const l=[...document.querySelectorAll('.tv .items>li')],x=l.filter(e=>e.getClientRects().length),run=document.getElementById('tv-run').getBoundingClientRect(),r=x[0].getBoundingClientRect();return {shown:x.length,first:x[0]===l.find(e=>!e.hidden),cut:r.bottom>run.bottom+1,foot:getComputedStyle(document.querySelector('.tv-f')).display}})()");
  check('without scripts the newest post stands whole, and no foot', seen.shown === 1 && seen.first && !seen.cut && seen.foot === 'none', JSON.stringify(seen));
  await shot(n, 'window-no-scripts');
  n.close();
}

async function read(stage: TalkStage): Promise<void> {
  console.log('\nRead all of it');
  const long = `${'The tower clock strikes and the whole ballroom looks up at once, because nobody wants to be the first to leave. '.repeat(16)}The very last words.`;
  const id = await stage.ask('member-window-long-00000000', 'Lena', long);
  for (const [name, width, mobile] of [['697', 697, false], ['390', 390, true]] as const) {
    const b = await open(stage, 'view=teaser', width, { mobile });
    const cut = await b.run<{ more: boolean; lines: boolean; whole: boolean }>(b.page, `(()=>{const x=document.getElementById('msg-${String(id)}'),m=x.querySelector('.tv-more'),body=x.querySelector('.st-txt>.body');return {more:!!m&&m.textContent==='Read all of it',lines:!!body&&body.scrollHeight>body.clientHeight+1,whole:x.classList.contains('on')}})()`);
    check(`${name}: the newest, long post is cut at a line's end with "Read all of it"`, cut.more && cut.lines && cut.whole, JSON.stringify(cut));
    const p = await b.run<{ x: number; y: number }>(b.page, `(()=>{const r=document.querySelector('#msg-${String(id)} .tv-more').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await b.click(p.x, p.y);
    // The page is opened on its own, so it is its own host: the view is a frame of this origin.
    const view = "(document.querySelector('iframe.lb-view')||{}).contentDocument";
    let text = '';
    for (let i = 0; i < 60 && !/very last words/.test(text); i++) {
      await sleep(200);
      text = await b.run<string>(b.page, `(()=>{const d=${view};return (d&&d.getElementById('lbRead')||{}).textContent||''})()`);
    }
    check(`${name}: the full view holds the whole post, to its last word`, /very last words/.test(text) && /Lena/.test(text), text.slice(-80));
    await shot(b, `read-${name}`);
    const s = await state(b);
    await sleep(7000);
    check(`${name}: the window waits while it is read`, (await state(b)).on === s.on);
    await b.run(b.page, `${view}.querySelector('.lb-read-close').click()`);
    check(`${name}: and it closes again`, await until(b, "!document.querySelector('iframe.lb-view.on')", 6000));
    check(`${name}: no errors`, b.errors.length === 0, b.errors.join(' | '));
    b.close();
  }
  // And on a website of another origin, which opens the full view itself, as ours does.
  const site = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:#04050d}main{max-width:697px;margin:0 auto;padding:80px 0}#cinderella-stream{display:block;width:100%;height:600px;border:0}#cinderella-view{position:fixed;left:0;top:0;width:100%;height:100%;border:0;background:transparent;z-index:9;visibility:hidden;pointer-events:none}#cinderella-view.on{visibility:visible;pointer-events:auto}</style><main><iframe id="cinderella-stream" sandbox="allow-forms allow-scripts allow-same-origin allow-popups" src="${origin}/embed/${stage.talk}?view=teaser"></iframe></main><script>${HOST_SCRIPT}</script>`);
  });
  await new Promise<void>((done) => site.listen(8869, '127.0.0.1', () => done()));
  const b = await launch({ port: debug++, width: 900, height: 900 });
  await b.send('Page.navigate', { url: 'http://localhost:8869/' }, b.page);
  const f = await b.frame((u) => u.includes('view=teaser'));
  for (let i = 0; i < 100 && !(await b.run<boolean>(f, "!!document.querySelector('.tv .items>li.on .tv-more')").catch(() => false)); i++) await sleep(200);
  check('on a website: the frame takes the window\'s height', await until(b, "document.getElementById('cinderella-stream').offsetHeight===752"));
  const at = await b.run<{ x: number; y: number }>(f, "(()=>{const r=document.querySelector('.tv .items>li.on .tv-more').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
  const off = await b.run<{ x: number; y: number }>(b.page, "(()=>{const r=document.getElementById('cinderella-stream').getBoundingClientRect();return {x:r.x,y:r.y}})()");
  await b.click(off.x + at.x, off.y + at.y);
  check('on a website: the website opens the full view', await until(b, "window.fullViewLog.some(l=>l.to==='view'&&l.data.cinderellaLightboxShow)&&document.getElementById('cinderella-view').classList.contains('on')"));
  const view = await b.frame((u) => u.includes('view=lightbox'));
  let text = '';
  for (let i = 0; i < 60 && !/very last words/.test(text); i++) {
    await sleep(200);
    text = await b.run<string>(view, "(document.getElementById('lbRead')||{}).textContent||''");
  }
  check('on a website: the whole post stands there', /very last words/.test(text), text.slice(-80));
  await shot(b, 'read-website');
  await b.run(view, "document.querySelector('.lb-read-close').click()");
  check('on a website: closed, the view is gone and the button is there again', await until(b, "!document.getElementById('cinderella-view').classList.contains('on')"));
  check('on a website: no errors', b.errors.length === 0, b.errors.join(' | '));
  b.close();
  site.closeAllConnections();
  site.close();
  await recordOptOut(stage.db, 'member-window-long-00000000', new Date().toISOString());
}

async function head(stage: TalkStage): Promise<void> {
  console.log('\nThe head beside a page\'s own heading');
  const MEASURE = "(()=>{const h=document.querySelector('.head'),d=h.querySelector('.days').getBoundingClientRect(),r=h.getBoundingClientRect(),bar=document.querySelector('.st-bar').getBoundingClientRect();return {high:r.height,top:r.top,left:d.left-r.left,wide:d.width,all:r.width,bottom:r.bottom-d.bottom,bar:bar.top-r.bottom}})()";
  interface Head { high: number; top: number; left: number; wide: number; all: number; bottom: number; bar: number }
  for (const [name, q, width] of [['1232', 'view=frame&head=1', 1232], ['900', 'view=frame&head=1', 900], ['1232 without head', 'view=frame', 1232]] as const) {
    const b = await open(stage, q, width);
    const m = await b.run<Head>(b.page, MEASURE);
    if (name === '1232') {
      const column = (m.all - 72) / 12;
      check('1232: the row is exactly 240 high, with nothing above it', Math.abs(m.high - 240) < 0.5 && Math.abs(m.top) < 0.5, JSON.stringify(m));
      check('1232: the bars and their line take the right 7 of 12, 72 beside the left 5', Math.abs(m.left - (column * 5 + 72)) <= 1 && Math.abs(m.wide - column * 7) <= 1 && Math.abs(m.bottom) < 0.5, JSON.stringify(m));
    } else {
      check(`${name}: the bars take the full width, as before`, Math.abs(m.wide - m.all) <= 1 && m.left <= 1 && m.high !== 240, JSON.stringify(m));
    }
    await shot(b, `head-${name.replaceAll(' ', '-')}`);
    check(`${name}: no errors`, b.errors.length === 0, b.errors.join(' | '));
    b.close();
  }
}

async function sign(stage: TalkStage): Promise<void> {
  console.log("\nA channel's sign stands once");
  const now = Date.now();
  const a = await stage.channelFile('picture', 820, 412, now - 9000);
  const z = await stage.channelFile('picture', 900, 500, now - 8000);
  const b = await open(stage, 'view=frame', 1232);
  const see = `(()=>{const q=(id)=>{const x=document.getElementById('msg-'+id);return {sign:getComputedStyle(x.querySelector('.ch-top')).display!=='none',cut:x.classList.contains('cut'),name:x.querySelector('h3').textContent,gap:x.querySelector('.by').getBoundingClientRect().top-x.getBoundingClientRect().top}};return [q(${String(z)}),q(${String(a)})]})()`;
  const [top, under] = await b.run<{ sign: boolean; cut: boolean; name: string; gap: number }[]>(b.page, see);
  check('the first of two posts of a channel carries the sign', !!top && top.sign && top.cut, JSON.stringify(top));
  check('the further one begins with its time, and still says its channel', !!under && !under.sign && !under.cut && under.name.startsWith('Town Crier') && under.gap < 2, JSON.stringify(under));
  const who = 'member-window-line-00000000';
  await stage.ask(who, 'Nora', 'A word between two channel posts.', now - 8500);
  await b.send('Page.reload', {}, b.page);
  await until(b, "document.querySelector('li.item.in')", 20000);
  await sleep(800);
  const [again, after] = await b.run<{ sign: boolean; cut: boolean }[]>(b.page, see);
  check('after a line it stands again', !!again && again.sign && !!after && after.sign && after.cut, JSON.stringify([again, after]));
  await recordOptOut(stage.db, who, new Date().toISOString());
  check('and when that line is withdrawn, it stands once again', await seen(b, `!document.getElementById('msg-${String(a)}').classList.contains('cut')&&getComputedStyle(document.querySelector('#msg-${String(a)} .ch-top')).display==='none'`));
  await shot(b, 'sign');
  check('no errors', b.errors.length === 0, b.errors.join(' | '));
  b.close();
}

async function arrive(stage: TalkStage): Promise<void> {
  console.log("\nA channel's small picture that comes while the page is open");
  const post = await stage.channelArriving(300, 200, Date.now() - 2000);
  const b = await open(stage, 'view=frame', 1232);
  const wide = `Math.round(document.querySelector('#msg-${String(post.id)} .mbox').getBoundingClientRect().width)`;
  const before = await b.run<number>(b.page, wide);
  await post.arrive();
  const ready = await seen(b, `document.querySelector('#msg-${String(post.id)} .mbox').getAttribute('data-state')==='ready'`);
  await sleep(600);
  const after = await b.run<number>(b.page, wide);
  check('its box stands large while it is on its way, and takes its own size at once when it is there', before > 300 && ready && after === 300, `${String(before)} then ${String(after)}`);
  await shot(b, 'arrive');
  check('no errors', b.errors.length === 0, b.errors.join(' | '));
  b.close();
}

async function main(): Promise<void> {
  // `arrive` first: the server keeps a picture's size by its path, and every stage of this process
  // names its files by the same post ids.
  for (const [name, part] of [['arrive', arrive], ['window', windowPart], ['still', still], ['read', read], ['head', head], ['sign', sign]] as const) {
    if (!PART.split(',').includes(name)) continue;
    port++;
    origin = `http://127.0.0.1:${String(port)}`;
    const stage = await buildTalkStage({ origin });
    await stage.app.listen({ host: '127.0.0.1', port });
    await part(stage);
    await stage.close();
  }
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error('verify-window-browser threw:', err);
  process.exit(1);
});
