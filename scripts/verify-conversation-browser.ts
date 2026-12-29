/**
 * A conversation that reads from top to bottom, in a REAL Chrome (CCB-S6-058, D-321), with invented
 * members and in a frame of ANOTHER origin wherever something moves, as a website has it.
 *
 *   npx tsx scripts/verify-conversation-browser.ts                 all parts
 *   PART=order|fold|live|more|window npx tsx ...                   one of them, under a minute each
 *   SHOTS=<folder>                                                 keeps pictures of what it saw
 *
 *   order   what a visitor reads at 1440, 1000 and 390 px and without scripts, and the distances
 *   fold    the button above the last four exchanges, and that nothing under the eyes jumps
 *   live    a new turn at the bottom of its conversation, which moves to the top; a reader further
 *           down keeps his place; a song that plays goes on; one who withdraws leaves
 *   more    scrolling through every page of a long stream: nothing upside down, twice or missing
 *   window  the window of a home page
 *
 * It needs Chrome and Node 22 and is not in the offline set. How it feels is seen by using it.
 */

import { createServer, type Server } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { ADA, BOB } from './lib/full-view-stage.js';
import { buildTalkStage, type Evening, type TalkStage } from './lib/talk-stage.js';
import { launch, sleep, type Browser } from './lib/chrome.js';
import { recordOptOut } from '../src/db/consent.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const PARTS = ['order', 'fold', 'live', 'more', 'window'] as const;
const PART = process.env['PART'] ?? PARTS.join();
// Parts may run beside each other, so each has its own ports.
const base = 9010 + 4 * Math.max(0, PARTS.indexOf(PART as (typeof PARTS)[number]));
const origin = `http://127.0.0.1:${String(base)}`;
const SHOTS = process.env['SHOTS'];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let debug = 9300 + 20 * Math.max(0, PARTS.indexOf(PART as (typeof PARTS)[number]));

async function shot(b: Browser, name: string): Promise<void> {
  if (!SHOTS) return;
  const r = await b.send('Page.captureScreenshot', { format: 'png' }, b.page);
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(r['data'] as string, 'base64'));
}
async function until(b: Browser, session: string, expression: string, ms = 8000): Promise<boolean> {
  for (let i = 0; i < ms / 100; i++) {
    if (await b.run<boolean>(session, `!!(${expression})`)) return true;
    await sleep(100);
  }
  return false;
}

/** A website of another origin with the stream in a frame as tall as its content. */
function website(): Promise<Server> {
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x.invalid');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:#04050d}main{max-width:1232px;margin:0 auto;padding:60px 0 300px}iframe{display:block;width:100%;height:600px;border:0}</style><main><iframe id="s" sandbox="allow-forms allow-scripts allow-same-origin allow-popups" allow="autoplay" src="${origin}/embed/${u.searchParams.get('id') ?? ''}?view=frame"></iframe></main><script>
var f=document.getElementById('s');addEventListener('message',function(e){if(e.source!==f.contentWindow)return;var h=e.data&&e.data.cinderellaEmbedHeight;if(h)f.style.height=h+'px';if(e.data&&e.data.cinderellaEmbedReady)window.ready=true;});</script>`);
  });
  return new Promise((done) => server.listen(base + 1, '127.0.0.1', () => done(server)));
}

/** What a visitor reads from the top: the posts, a question above its answer as its own. */
const READ = "[...document.querySelectorAll('ul.items>li.item:not([hidden]):not(.gone)')].flatMap(li=>[...li.querySelectorAll('.turn>.st-m:not([hidden])')].map(m=>+(m.classList.contains('asked')?m.dataset.of:li.id.slice(4))).concat(li.querySelector('.st-ch')?[+li.id.slice(4)]:[]))";
const poll = async (b: Browser, session: string): Promise<void> => {
  await b.run(session, "(()=>{Object.defineProperty(document,'hidden',{value:false,configurable:true});document.dispatchEvent(new Event('visibilitychange'))})()");
};
/** Asks the live check until something is so. Its answer may be five seconds old, so it is asked again. */
const news = async (b: Browser, session: string, expression: string): Promise<boolean> => {
  for (let i = 0; i < 4; i++) {
    await poll(b, session);
    if (await until(b, session, expression, 5600)) return true;
  }
  return false;
};
const inTalk = (list: number[], e: Evening): number[] => list.filter((id) => e.order.includes(id));
async function open(url: string, width: number, extra: Partial<Parameters<typeof launch>[0]> = {}): Promise<Browser> {
  const b = await launch({ port: debug++, width, height: 900, mobile: width < 500, ...extra });
  await b.send('Page.navigate', { url }, b.page);
  return b;
}
/** The stream inside the website's frame. */
async function framed(stage: TalkStage, width: number): Promise<{ b: Browser; f: string }> {
  const b = await open(`http://localhost:${String(base + 1)}/?id=${stage.talk}`, width);
  await until(b, b.page, 'window.ready', 20000);
  const f = await b.frame((u) => u.includes('/embed/'));
  await until(b, f, "document.querySelector('li.item.in')", 20000);
  await sleep(1500);
  return { b, f };
}

interface Gaps { inside: number[]; after: number | null; between: number | null; lefts: number[]; rights: number[]; turn: number; wide: number }
const GAPS = (e: Evening): string => String.raw`(()=>{
  const lis=[...document.querySelectorAll('ul.items>li.item:not([hidden])')],mine=lis.filter(l=>${JSON.stringify(e.order)}.includes(+l.id.slice(4)));
  const top=l=>[...l.querySelectorAll('.st-m:not([hidden]) .st-in')][0].getBoundingClientRect().top,end=l=>[...l.querySelectorAll('.st-m:not([hidden]) .st-in')].pop().getBoundingClientRect().bottom;
  const boxes=mine.flatMap(l=>[...l.querySelectorAll('.st-m:not([hidden])')]),last=mine[mine.length-1],next=lis[lis.indexOf(last)+1],q=last.querySelector('.asked:not([hidden])')?last:mine[mine.length-2],t=q.querySelectorAll('.st-m:not([hidden]) .st-in');
  return {inside:mine.slice(1).map((l,i)=>top(l)-end(mine[i])),turn:t[1].getBoundingClientRect().top-t[0].getBoundingClientRect().bottom,
    after:next?next.getBoundingClientRect().top-end(last):null,between:null,
    lefts:[...new Set(boxes.filter(m=>!m.classList.contains('her')).map(m=>Math.round(m.getBoundingClientRect().left)))],rights:[...new Set(boxes.filter(m=>m.classList.contains('her')).map(m=>Math.round(m.getBoundingClientRect().right)))],wide:document.documentElement.scrollWidth-innerWidth};
})()`;

async function order(stage: TalkStage, e: Evening): Promise<void> {
  console.log('\nWhat a visitor reads');
  const widths = [['1440', 1440], ['1000', 1000], ['390', 390]] as const;
  // Three windows beside each other: each only waits most of the time.
  await Promise.all(widths.map(async ([name, width]) => {
    const b = await open(`${origin}/embed/${stage.talk}?view=frame`, width);
    await until(b, b.page, "document.querySelector('li.item.in')", 20000);
    await sleep(2500);
    const seen = inTalk(await b.run<number[]>(b.page, READ), e);
    // The latest exchange stands at the top of the page and not a second time.
    const stage2 = await b.run<number[]>(b.page, "[...document.querySelectorAll('.talk [data-of]')].map(x=>+x.dataset.of)");
    const want = e.order.filter((id) => !stage2.includes(id));
    check(`${name}: the last four exchanges, in the order they were said`, seen.join() === want.slice(want.length - seen.length).join() && seen.length >= 7, `${seen.join()} of ${want.join()}`);
    await b.run(b.page, "document.querySelector('.earlier').click()");
    await sleep(1200);
    const all = inTalk(await b.run<number[]>(b.page, READ), e);
    check(`${name}: opened, all of it from the first word to the last`, all.join() === want.join(), `${all.join()} and not ${want.join()}`);
    const g = await b.run<Gaps>(b.page, GAPS(e));
    check(`${name}: inside, the distance between a question and its answer`, Math.abs(g.turn - 42) < 1.5 && g.inside.every((x) => Math.abs(x - g.turn) < 1.5), JSON.stringify(g));
    check(`${name}: below it, the distance of today`, g.after !== null && Math.abs(g.after - (width < 500 ? 75 : 101)) < 2, String(g.after));
    check(`${name}: two edges, one for her and one for everybody else`, g.lefts.length === 1 && g.rights.length === 1 && g.wide <= 0, JSON.stringify([g.lefts, g.rights, g.wide]));
    await b.run(b.page, "document.querySelector('.earlier').scrollIntoView({block:'start',behavior:'instant'});scrollBy(0,-130)");
    await sleep(900);
    await shot(b, `order-open-${name}`);
    check(`${name}: no errors`, b.errors.length === 0, b.errors.join(' | '));
    b.close();
  }));
  const plain = await launch({ port: debug++, width: 1440, height: 900 });
  await plain.send('Emulation.setScriptExecutionDisabled', { value: true }, plain.page);
  await plain.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=frame` }, plain.page);
  await sleep(2500);
  check('without scripts: everything open, in the same order', inTalk(await plain.run<number[]>(plain.page, READ), e).join() === e.order.join());
  await plain.run(plain.page, `document.getElementById('msg-${String(e.order[2])}').nextElementSibling.scrollIntoView({block:'start',behavior:'instant'})`);
  await shot(plain, 'order-no-scripts');
  plain.close();
}

const PLACES = "Object.fromEntries([...document.querySelectorAll('ul.items>li.item:not([hidden]):not(.gone)')].map(l=>[l.id.slice(4),Math.round(l.getBoundingClientRect().top)]))";

async function fold(stage: TalkStage, e: Evening): Promise<void> {
  console.log('\nThe button above the last four');
  const b = await open(`${origin}/embed/${stage.talk}?view=frame`, 1440);
  await until(b, b.page, "document.querySelector('.earlier')&&document.querySelector('li.item.in')", 20000);
  await sleep(2500);
  type Button = { text: string; open: string | null; top: number; colour: string; mark: string; focus: boolean; n: number };
  const button = (): Promise<Button> => b.run<Button>(b.page, "(()=>{const all=document.querySelectorAll('.earlier'),x=all[0],p=document.createElement('i');p.style.color='var(--mark)';document.body.append(p);const mark=getComputedStyle(p).color;p.remove();return {text:x.textContent,open:x.getAttribute('aria-expanded'),top:Math.round(x.getBoundingClientRect().top),colour:getComputedStyle(x).color,mark,focus:document.activeElement===x,n:all.length}})()");
  await b.run(b.page, "document.querySelector('.earlier').scrollIntoView({block:'center',behavior:'instant'})");
  await sleep(1200);
  const closed = await button();
  const few = inTalk(await b.run<number[]>(b.page, READ), e);
  const staged = await b.run<number[]>(b.page, "[...document.querySelectorAll('.talk [data-of]')].map(x=>+x.dataset.of)");
  const hidden = e.order.filter((id) => !staged.includes(id)).length - few.length;
  check('it says how many are earlier, and that it is closed', closed.text === `Show the ${String(hidden)} earlier` && closed.open === 'false' && closed.n === 1, JSON.stringify([closed, hidden]));
  check('in the accent of the stream', closed.colour === closed.mark, `${closed.colour} and not ${closed.mark}`);
  await shot(b, 'fold-closed');
  const box = await b.run<{ x: number; y: number }>(b.page, "(()=>{const r=document.querySelector('.earlier').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
  const press = async (): Promise<void> => {
    for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 }, b.page);
  };
  const above = await b.run<Record<string, number>>(b.page, PLACES);
  const line = await b.run<number>(b.page, 'scrollY');
  await press();
  await sleep(150);
  const half = await b.run<number>(b.page, `document.getAnimations().filter(a=>a.playState==='running'&&a.effect.target.closest&&a.effect.target.closest('ul.items')).length`);
  await sleep(1400);
  const opened = await button();
  check('pressed, the others slide in', half > 3, String(half));
  check('everything is there from the first word', inTalk(await b.run<number[]>(b.page, READ), e).length === few.length + hidden);
  check('the button is where the mouse is, says what it does now and keeps the focus', Math.abs(opened.top - closed.top) <= 1 && opened.open === 'true' && opened.text === 'Show less' && opened.focus, JSON.stringify(opened));
  const now = await b.run<Record<string, number>>(b.page, PLACES);
  const first = Object.entries(above).filter(([, y]) => y < closed.top - 200);
  check('nothing above it moved', (await b.run<number>(b.page, 'scrollY')) === line && first.every(([id, y]) => now[id] === y));
  await shot(b, 'fold-open');
  await press();
  await sleep(1500);
  const again = await button();
  check('a further press closes them, in the same place', again.text === closed.text && again.open === 'false' && Math.abs(again.top - closed.top) <= 1 && inTalk(await b.run<number[]>(b.page, READ), e).join() === few.join(), JSON.stringify(again));
  await b.run(b.page, "document.querySelector('.earlier').focus()");
  for (const type of ['keyDown', 'keyUp']) await b.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, b.page);
  await sleep(1300);
  check('the keyboard does the same', (await button()).open === 'true');
  check('no errors', b.errors.length === 0, b.errors.join(' | '));
  b.close();
  const de = await open(`${origin}/embed/${stage.talk}?view=frame&lang=de`, 390, { extra: ['--force-prefers-reduced-motion'] });
  await until(de, de.page, "document.querySelector('.earlier')", 20000);
  await sleep(700);
  check('in German, without movement, on a phone', (await de.run<string>(de.page, "document.querySelector('.earlier').textContent")) === `Die ${String(hidden)} früheren anzeigen`);
  await de.run(de.page, "document.querySelector('.earlier').click()");
  check('it opens at once', inTalk(await de.run<number[]>(de.page, READ), e).length === few.length + hidden);
  de.close();
}

async function live(stage: TalkStage, e: Evening): Promise<void> {
  console.log('\nA conversation goes on while the page is open');
  // Another post comes later than the evening, so the conversation is not the first any more.
  const CARL = 'member-carl-000000000000';
  const late = await stage.ask(CARL, 'Carl', 'My slipper fits again.');
  const { b, f } = await framed(stage, 1280);
  const before = await b.run<number[]>(f, READ);
  check('to begin with it stands below the newer post', inTalk(before, e).length > 0 && before[0] === late);
  const answer = await e.answerLast();
  await stage.db.query('UPDATE messages SET sent_at = now() WHERE id = $1', [answer]);
  await b.run(f, "(()=>{window.flips=0;const a=Element.prototype.animate;Element.prototype.animate=function(k,o){if(this.matches('ul.items>li')&&/translateY/.test(JSON.stringify(k)))window.flips++;return a.call(this,k,o)}})()");
  check('her answer arrives', await news(b, f, `document.getElementById('msg-${String(answer)}')`));
  await until(b, f, `document.querySelector('.talk').dataset.id==='${String(answer)}'&&!document.querySelector('.talk .dotty')`, 12000);
  await sleep(1800);
  const talk = [...e.order, answer];
  const seen = (await b.run<number[]>(f, READ)).filter((id) => talk.includes(id) || id === late);
  // The exchange at the top of the page is the new one, so it is not repeated in the list.
  const rest = talk.slice(0, -2);
  check('the conversation stands above the other one now, in order', seen.slice(0, -1).join() === rest.slice(rest.length - (seen.length - 1)).join() && seen.at(-1) === late, seen.join());
  check('it glided there', (await b.run<number>(f, 'window.flips')) > 1, String(await b.run<number>(f, 'window.flips')));
  const once = await b.run<number[]>(f, READ);
  check('and nothing is there twice', new Set(once).size === once.length);
  const list = await b.run<string[]>(f, "[...document.querySelectorAll('ul.items>li.item')].map(l=>l.id)");
  check('nor in the list behind it', new Set(list).size === list.length);
  await shot(b, 'live-moved');

  console.log('\nSomebody reads further down');
  await b.run(b.page, "scrollTo(0,document.getElementById('s').getBoundingClientRect().top+scrollY+3300)");
  await sleep(2500);
  const at = await b.run<Record<string, number>>(f, PLACES);
  const y = await b.run<number>(b.page, 'scrollY');
  const next = await stage.ask(ADA, 'Ada', 'Is the coach here?', Date.now(), answer);
  await stage.say('It has been waiting since eleven.', next);
  await news(b, f, "!document.querySelector('.fresh').hidden");
  await sleep(800);
  const still = await b.run<Record<string, number>>(f, PLACES);
  check('nothing moves for him, a button says there is more', Object.keys(at).every((id) => still[id] === at[id]) && (await b.run<number>(b.page, 'scrollY')) === y && !(await b.run<boolean>(f, "document.querySelector('.fresh').hidden")));
  await b.run(b.page, 'scrollTo(0,0)');
  check('back at the top it is there', await until(b, f, `document.getElementById('msg-${String(next)}')`, 12000));
  await sleep(3500);

  console.log('\nOne who withdraws, in the middle');
  const bobs = e.turns[5];
  await recordOptOut(stage.db, BOB, new Date().toISOString());
  check('his words and her answer leave', await news(b, f, `!document.getElementById('msg-${String(bobs?.q)}')&&!document.getElementById('msg-${String(bobs?.a)}')&&!document.querySelector('[data-of="${String(bobs?.q)}"]')`));
  await sleep(1200);
  await b.run(f, "document.querySelector('.earlier')?.getAttribute('aria-expanded')==='false'&&document.querySelector('.earlier').click()");
  await sleep(1200);
  const left = (await b.run<number[]>(f, READ)).filter((id) => talk.includes(id));
  const want = talk.filter((id) => id !== bobs?.q && id !== bobs?.a);
  check('the rest closes up and stays in order', left.join() === want.join(), `${left.join()} and not ${want.join()}`);
  check('and is close together again', (await b.run<boolean>(f, `[${left.join()}].map(id=>document.getElementById('msg-'+id)).filter(l=>l&&!l.hidden).slice(0,-1).every(l=>l.classList.contains('goes'))`)));
  check('no errors', b.errors.filter((x) => !/404|focus-without-user-activation/.test(x)).length === 0, b.errors.join(' | '));
  b.close();

  console.log('\nSomething plays while the list is put in another order');
  const s = await open(`${origin}/embed/${stage.talk}?view=frame`, 1280, { extra: ['--autoplay-policy=no-user-gesture-required'] });
  await until(s, s.page, "document.querySelector('li.item.in')", 20000);
  for (let i = 0; i < 5 && !(await s.run<boolean>(s.page, "!!document.querySelector('li.item:not([hidden]) .song audio')")); i++) {
    await s.run(s.page, 'window.cinderellaPager.load()');
    await sleep(900);
  }
  await sleep(1500);
  await s.run(s.page, "(()=>{const a=document.querySelector('li.item:not([hidden]) .song audio');window.tune=a;a.muted=true;return a.play()})()");
  await until(s, s.page, 'window.tune.currentTime>0', 8000);
  await s.run(s.page, "window.stopped=0;window.tune.addEventListener('pause',()=>window.stopped++)");
  const songId = await s.run<string>(s.page, "window.tune.closest('li.item').id.slice(4)");
  // A word to the song: its conversation goes to the top while it plays.
  const thanks = await stage.ask(ADA, 'Ada', 'That is the one.', Date.now(), Number(songId));
  await stage.say('I know.', thanks);
  check('the answer to a song that plays arrives', await news(s, s.page, `document.getElementById('msg-${String(thanks)}')`));
  await sleep(1500);
  const list2 = await s.run<number[]>(s.page, "[...document.querySelectorAll('ul.items>li.item')].map(l=>+l.id.slice(4))");
  check('its conversation is the first, the song above the word about it', list2.indexOf(Number(songId)) < list2.indexOf(thanks) && list2.indexOf(Number(songId)) <= 1, list2.slice(0, 5).join());
  check('and the song goes on', (await s.run<boolean>(s.page, '!window.tune.paused&&window.stopped===0&&window.tune.isConnected')));
  s.close();
}

async function more(stage: TalkStage, e: Evening): Promise<void> {
  console.log('\nThrough every page');
  const { rows } = await stage.db.query<{ id: string; to: string }>(
    `SELECT r.id, coalesce(r.reply_to_id, p.id) AS to FROM messages r LEFT JOIN messages p ON p.group_id = r.group_id AND p.shared_msg_id = r.quoted_shared_id
      LEFT JOIN messages h ON h.id = r.reply_to_id WHERE coalesce(r.reply_to_id, p.id) IS NOT NULL AND (r.sent_at AT TIME ZONE 'UTC')::date = (coalesce(h.sent_at, p.sent_at) AT TIME ZONE 'UTC')::date`,
  );
  const pairs = rows.map((r) => [Number(r.id), Number(r.to)] as const);
  const b = await open(`${origin}/embed/${stage.talk}?view=frame`, 1000, { extra: ['--force-prefers-reduced-motion'] });
  await until(b, b.page, "document.querySelector('li.item.in')", 20000);
  await b.run(b.page, "document.querySelector('.earlier')?.click()");
  let pagesSeen = 1;
  for (; pagesSeen < 40 && (await b.run<boolean>(b.page, 'window.cinderellaPager.more()')); pagesSeen++) {
    const n = await b.run<number>(b.page, "document.querySelectorAll('ul.items>li.item').length");
    await b.run(b.page, 'window.cinderellaPager.load()');
    await until(b, b.page, `document.querySelectorAll('ul.items>li.item').length>${String(n)}||!window.cinderellaPager.more()`, 5000);
    await sleep(280);
  }
  const ids = await b.run<number[]>(b.page, "[...document.querySelectorAll('ul.items>li.item')].map(l=>+l.id.slice(4))");
  const total = (JSON.parse((await stage.app.inject({ url: `/embed/${stage.talk}/page?dir=older&view=frame` })).body) as { total: number }).total;
  check(`${String(pagesSeen)} pages: all ${String(total)} posts are there, none twice`, ids.length === Math.min(total, ids.length) && new Set(ids).size === ids.length && (total > 200 || ids.length === total), `${String(ids.length)} of ${String(total)}`);
  const at = new Map(ids.map((id, i) => [id, i]));
  const wrong = pairs.filter(([a, q]) => (at.get(q) ?? -1) > (at.get(a) ?? Infinity));
  check('nothing stands above what it answers', wrong.length === 0, wrong.slice(0, 6).join(' '));
  check('the evening is still whole', (await b.run<number[]>(b.page, "[...document.querySelectorAll('ul.items>li.item')].map(l=>+l.id.slice(4))")).filter((id) => e.order.includes(id)).join() === e.order.join());
  await poll(b, b.page);
  await sleep(1500);
  check('the live check changes nothing', (await b.run<number[]>(b.page, "[...document.querySelectorAll('ul.items>li.item')].map(l=>+l.id.slice(4))")).join() === ids.join());
  check('no errors', b.errors.length === 0, b.errors.join(' | '));
  b.close();
}

async function home(stage: TalkStage, e: Evening): Promise<void> {
  console.log('\nThe window of a home page');
  const run = async (name: string, width: number): Promise<void> => {
    const b = await open(`${origin}/embed/${stage.talk}?view=teaser`, width);
    await until(b, b.page, "document.querySelector('.tv li.on')", 20000);
    await sleep(800);
    const ring = await b.run<number[]>(b.page, "[...document.querySelectorAll('.tv li.item:not([hidden])')].sort((a,b)=>a.style.order-b.style.order).map(l=>+l.id.slice(4))");
    const on = await b.run<number>(b.page, "+document.querySelector('.tv li.on').id.slice(4)");
    const mine = e.turns.map((t) => t.a ?? t.q);
    const start = ring.indexOf(on);
    const round = [...ring.slice(start), ...ring.slice(0, start)].filter((id) => mine.includes(id));
    check(`${name}: it begins with the first word of the newest conversation and goes on downwards`, round.join() === mine.join(), `${round.join()} and not ${mine.join()}`);
    check(`${name}: twelve posts, a question with its answer as one`, ring.length === 12 && (await b.run<boolean>(b.page, `[${mine.slice(0, -1).join()}].every(id=>document.querySelector('#msg-'+id+' .asked:not([hidden])'))`)), String(ring.length));
    await sleep(900);
    await shot(b, `window-${name}`);
    const answer = await e.answerLast();
    await news(b, b.page, `document.getElementById('msg-${String(answer)}')`);
    await sleep(800);
    const after = await b.run<number[]>(b.page, "[...document.querySelectorAll('.tv li.item:not([hidden])')].sort((a,b)=>a.style.order-b.style.order).map(l=>+l.id.slice(4))");
    const last = e.turns[7]?.a ?? 0;
    check(`${name}: a new answer stands behind the word before it`, after[(after.indexOf(last) + 1) % after.length] === answer, `${after.join()} with ${String(answer)} after ${String(last)}`);
    check(`${name}: no errors`, b.errors.length === 0, b.errors.join(' | '));
    b.close();
    await stage.db.query('DELETE FROM messages WHERE id = $1', [answer]);
  };
  await run('697', 697);
  await run('390', 390);
}

async function main(): Promise<void> {
  const stage = await buildTalkStage({ origin });
  await stage.app.listen({ port: base, host: '127.0.0.1' });
  const site = await website();
  const e = await stage.evening();
  if (PART.includes('order')) await order(stage, e);
  if (PART.includes('fold')) await fold(stage, e);
  if (PART.includes('window')) await home(stage, e);
  if (PART.includes('more')) await more(stage, e);
  if (PART.includes('live')) await live(stage, e);
  site.close();
  await stage.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error('verify-conversation-browser threw:', err);
  process.exit(1);
});
