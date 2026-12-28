/**
 * The conversation look in a REAL Chrome (CCB-S6-048, D-314).
 *
 *   npx tsx scripts/verify-talk-browser.ts                all parts, about two minutes
 *   PART=measure|choose|arrive|listen|quiet  npx tsx ...   one of them, half a minute at most
 *   SHOTS=<folder>                                        keeps pictures of what it saw
 *
 * `measure` holds the bubble against the operator's own table at three widths and in the teaser:
 * from the boxes, and for the see-through space from the PIXELS of a picture, because a mask is
 * nothing a box could tell. The other parts operate the page inside a frame of ANOTHER origin, as
 * a website has it: a choice, an answer that comes in, listening, and a page without motion and
 * without scripts.
 *
 * It needs Chrome and Node 22 and is not in the offline set. How it feels is seen by using it.
 */

import { createServer, type Server } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { ADA, BOB } from './lib/full-view-stage.js';
import { buildTalkStage, type TalkStage } from './lib/talk-stage.js';
import { launch, sleep, type Browser } from './lib/chrome.js';
import { recordOptOut } from '../src/db/consent.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const PORT = 8896;
const HOST = 8897;
const origin = `http://127.0.0.1:${String(PORT)}`;
const PART = process.env['PART'] ?? 'measure,choose,arrive,listen,quiet';
const SHOTS = process.env['SHOTS'];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let debug = 9510;

const shot = async (b: Browser, name?: string): Promise<Buffer> => {
  const r = await b.send('Page.captureScreenshot', { format: 'png' }, b.page);
  const png = Buffer.from(r['data'] as string, 'base64');
  if (SHOTS && name) writeFileSync(`${SHOTS}/${name}.png`, png);
  return png;
};
async function until(b: Browser, session: string, expression: string, ms = 6000): Promise<boolean> {
  for (let i = 0; i < ms / 100; i++) {
    if (await b.run<boolean>(session, `!!(${expression})`)) return true;
    await sleep(100);
  }
  return false;
}

/** A website of another origin with the stream in a frame as tall as its content. `?word=1` sends the view. */
function website(): Promise<Server> {
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x.invalid');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:#04050d;color:#fff;font:18px system-ui}main{max-width:1232px;margin:0 auto;padding:160px 0 300px}iframe{display:block;width:100%;height:600px;border:0}</style><main><iframe id="s" sandbox="allow-forms allow-scripts allow-same-origin allow-popups" allow="autoplay" src="${origin}/embed/${u.searchParams.get('id') ?? ''}?view=frame"></iframe></main><script>
var f=document.getElementById('s');window.log=[];
function word(){var r=f.getBoundingClientRect(),top=Math.max(0,-r.top);f.contentWindow.postMessage({cinderellaEmbedView:{top:top,height:Math.max(0,Math.min(innerHeight,r.bottom)-Math.max(0,r.top))}},'${origin}');}
addEventListener('message',function(e){if(e.source!==f.contentWindow)return;var h=e.data&&e.data.cinderellaEmbedHeight;if(h)f.style.height=h+'px';if(e.data&&e.data.cinderellaEmbedReady)window.ready=true;});
${u.searchParams.get('word') === '1' ? "var t=0;function soon(){if(!t)t=requestAnimationFrame(function(){t=0;word();});}addEventListener('scroll',soon,{passive:true});addEventListener('resize',soon);setInterval(word,500);" : ''}
</script>`);
  });
  return new Promise((done) => server.listen(HOST, '127.0.0.1', () => done(server)));
}

/* ── the operator's table ─────────────────────────────────────────────────── */

interface Measured {
  u: number;
  rows: [name: string, inU: number, isU: number][];
  /** Where to look in the picture: the circle's centre, and the slit at hers. */
  cut: { x: number; y: number; ink: string };
  slit: { x: number; y: number };
}

/** Runs in the page. `asked` a member's bubble, `mine` hers, right after it. */
const MEASURE = String.raw`(()=>{
  const [a,h]=[...document.querySelectorAll(TEASER?'.mini-in .st-m':'li.item:not([hidden]) .st-m')].filter(m=>!m.classList.contains('wide')).map(m=>[m,m.nextElementSibling]).find(([m,n])=>!m.classList.contains('her')&&n&&n.classList.contains('her')&&!n.classList.contains('wide'));h.scrollIntoView({block:'center',behavior:'instant'});
  const u=parseFloat(getComputedStyle(a).getPropertyValue('--u')),R=(m,s)=>(s?m.querySelector(s):m).getBoundingClientRect(),S=(m,s,p)=>parseFloat(getComputedStyle(m.querySelector(s),p));
  const st=(m,s,k,p)=>parseFloat(getComputedStyle(m.querySelector(s),p)[k]);
  const text=(m,s)=>{const r=document.createRange();r.selectNodeContents(m.querySelector(s));return r.getBoundingClientRect();};
  // The picture is a pixel larger on every side than what its mask shows.
  const round=(m)=>{const r=R(m,'.st-med .ava');return {left:r.left+1,top:r.top+1,width:r.width-2,height:r.height-2};};
  const out=[];
  [[a,'member',1],[h,'hers',-1]].forEach(([m,n,side])=>{
    const box=R(m,'.st-in'),w=R(m,'.st-txt'),f=R(m,'.st-foot'),p=round(m),who=text(m,'.who'),time=text(m,'.st-foot time');
    const near=(r)=>side>0?r.left-box.left:box.right-r.right,far=(r)=>side>0?box.right-r.right:r.left-box.left;
    out.push([n+': words',14,st(m,'.st-txt','fontSize')],[n+': their line',18.4,st(m,'.st-txt','lineHeight')],[n+': above the words',7,st(m,'.st-txt','paddingTop')],[n+': below the words',7,st(m,'.st-txt','paddingBottom')],
      [n+': beside the words',11,text(m,'.body').left-w.left],[n+': between words and foot',1.4,f.top-w.bottom],[n+': foot',21,f.height],[n+': words of the foot',11,st(m,'.st-foot','fontSize')],
      [n+': corner',10,st(m,'.st-in','borderTopLeftRadius')],[n+': picture across',37.5,p.width],[n+': its centre from the side',4.6,near({left:p.left+p.width/2,right:p.left+p.width/2})],[n+': its centre up from the bottom',7.3,box.bottom-(p.top+p.height/2)],
      [n+': name from the edge at the picture',30,near(who)],[n+': time from the other edge',9,far(time)]);
  });
  const line=getComputedStyle(a.querySelector('.st-foot'),'::before');
  out.push(['member: the line',1.4,parseFloat(line.height)],['to the next bubble',33,R(h,'.st-in').top-R(a,'.st-in').bottom]);
  const seg=[...document.querySelectorAll('.st-m .st-seg')].find(s=>s.getClientRects().length&&s.querySelector('.fan,.song'));
  if(seg){const c=getComputedStyle(seg);out.push(['attachment: above and below',8,(parseFloat(c.paddingTop)+parseFloat(c.paddingBottom))/2],['attachment: beside',10,parseFloat(c.paddingLeft)],['attachment: its corner',6.5,parseFloat(getComputedStyle(seg.querySelector('.fan,.song')).borderTopLeftRadius)]);}
  const p=round(a),hb=R(h,'.st-in'),hf=R(h,'.st-foot');
  return {u,rows:out.map(([n,w,v])=>[n,w,v/u]),cut:{x:p.left+p.width/2,y:p.top+p.height/2,ink:getComputedStyle(a.querySelector('.st-txt')).backgroundColor},slit:{x:hb.left+hb.width/2,y:(R(h,'.st-txt').bottom+hf.top)/2}};
})()`;

async function measure(stage: TalkStage): Promise<void> {
  console.log("\nThe bubble against the operator's table");
  const table = new Map<string, string[]>();
  const heads: string[] = [];
  for (const [name, view, width, mobile, u] of [['desktop 1232', 'frame', 1232, false, 1.5], ['tablet 900', 'frame', 900, false, 1.5], ['phone 390', 'frame', 390, true, 1.3], ['phone 354', 'frame', 354, true, 1.3], ['teaser 612', 'teaser', 612, false, 1.36]] as const) {
    if (process.env['AT'] && !name.startsWith(process.env['AT'])) continue;
    // Drawn three times as fine, as a phone does it. By the browser's own switch and not by its
    // emulation, which moves every box to whole CSS pixels and makes the cut half a pixel narrow.
    const b = await launch({ port: debug++, width, height: 900, mobile, extra: ['--force-device-scale-factor=3'] });
    await b.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 0, mobile }, b.page);
    await b.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=${view}` }, b.page);
    await until(b, b.page, view === 'teaser' ? "[...document.querySelectorAll('.mini-in .her')].some(h=>!h.classList.contains('wide'))" : "document.querySelector('li.item.in')", 22000);
    // Everything stands where it belongs, without waiting for each arrival to end.
    await b.run(b.page, "document.getAnimations().forEach(a=>{try{a.finish()}catch(e){}});document.querySelectorAll('li').forEach(l=>l.classList.add('in'))");
    // Where the page went to brings new arrivals, and nothing is measured on its way.
    const settle = "document.getAnimations().forEach(a=>{try{if(a.effect.getTiming().iterations!==Infinity)a.finish()}catch(e){}})";
    let m = await b.run<Measured>(b.page, MEASURE.replace('TEASER', String(view === 'teaser')));
    for (let i = 0; i < 6; i++) {
      await sleep(250);
      await b.run(b.page, settle);
    }
    m = await b.run<Measured>(b.page, MEASURE.replace('TEASER', String(view === 'teaser')));
    const worst = Math.max(...m.rows.map(([, want, is]) => Math.abs(want - is) * m.u));
    check(`${name}: u is ${String(u)} px, and all ${String(m.rows.length)} measures hold to a third of a pixel`, m.u === u && worst <= 0.34, JSON.stringify(m.rows.filter(([, want, is]) => Math.abs(want - is) * m.u > 0.34)));
    heads.push(name);
    for (const [n, want, is] of m.rows) {
      const at = table.get(n) ?? [String(want)];
      at.push(is.toFixed(2));
      table.set(n, at);
    }
    // The cut, from the pixels: on every ray from the centre into the bubble the ground shows
    // between the picture and the bubble, 1.8 wide. For this the page is drawn in black, white and
    // red, so that a pixel says how much of it is covered.
    await shot(b, `measure-${name.replace(' ', '-')}`);
    await b.run(b.page, "for(const [k,v] of [['bg','#000000'],['bubble','#ffffff'],['hers','#ffffff'],['mark','#ffffff'],['raised','#ff0000']])document.documentElement.style.setProperty('--'+k,v)");
    await sleep(700);
    const { data, info } = await sharp(await shot(b)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const dark = (x: number, y: number): number => { const i = (Math.floor(y * 3) * info.width + Math.floor(x * 3)) * info.channels; return 1 - Math.max(data[i] ?? 0, data[i + 1] ?? 0) / 255; };
    const ground = (x: number, y: number): boolean => dark(x, y) > 0.5;
    const widths: number[] = [];
    for (const degrees of [-80, -65, -50, -35, -20]) {
      const [dx, dy] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
      let sum = 0;
      for (let r = 17 * m.u; r < 23 * m.u; r += 0.02) sum += dark(m.cut.x + dx * r, m.cut.y + dy * r) * 0.02;
      widths.push(sum / m.u);
    }
    const seen = widths.reduce((x, y) => x + y, 0) / widths.length;
    check(`${name}: the space around the picture is cut out of the bubble, 1.8 wide on every side`, widths.every((w) => Math.abs(w - 1.8) * m.u <= 0.2), widths.map((w) => w.toFixed(2)).join());
    const row = table.get('see-through space around the picture') ?? ['1.8'];
    row.push(seen.toFixed(2));
    table.set('see-through space around the picture', row);
    check(`${name}: the slit in hers shows what is behind it`, ground(m.slit.x, m.slit.y) && !ground(m.slit.x, m.slit.y - 3 * m.u));
    const foot = await b.run<number>(b.page, "[...document.querySelectorAll('.st-foot')].filter(f=>f.getClientRects().length&&[...f.children].some(c=>c.getBoundingClientRect().height>f.getBoundingClientRect().height+1||c.getBoundingClientRect().right>f.getBoundingClientRect().right+1)).length");
    check(`${name}: no foot has a second line or runs out of its bubble`, foot === 0, String(foot));
    const stray = await b.run<string>(b.page, "(()=>{const w=document.documentElement.clientWidth,out=[];document.querySelectorAll('.top figure').forEach(f=>{const r=f.getBoundingClientRect();f.querySelectorAll('.reactions span').forEach(s=>{const q=s.getBoundingClientRect();if(q.width&&(q.left<r.left-1||q.right>r.right+1||q.right>w))out.push('midnight')})});document.querySelectorAll('.song .plr').forEach(p=>{const a=p.querySelector('.plr-btn').getBoundingClientRect();p.querySelectorAll('.plr-btn').forEach(x=>{const q=x.getBoundingClientRect();if(q.width&&q.top>a.bottom-4)out.push('player')})});return out.join()})()");
    check(`${name}: the reactions at midnight and the buttons of a song stay in their row`, stray === '', stray);
    check(`${name}: nothing is wider than the page`, (await b.run<number>(b.page, 'document.documentElement.scrollWidth-document.documentElement.clientWidth')) <= 0);
    check(`${name}: no errors`, b.errors.length === 0, b.errors.join(' | '));
    b.close();
  }
  console.log(`\n  ${'measure, in u'.padEnd(44)}${'wanted'.padStart(8)}${heads.map((h) => h.padStart(14)).join('')}`);
  for (const [n, [want, ...is]] of table) console.log(`  ${n.padEnd(44)}${(want ?? '').padStart(8)}${is.map((v) => v.padStart(14)).join('')}`);
}

const framed = async (b: Browser, id: string, q = ''): Promise<string> => {
  await b.send('Page.navigate', { url: `http://localhost:${String(HOST)}/?id=${id}${q}` }, b.page);
  const f = await b.frame((u) => u.includes('/embed/') && u.includes('view=frame'));
  await until(b, b.page, 'window.ready', 9000);
  await sleep(500);
  return f;
};
/** Where something in the frame lies on the website's screen. */
const place = async (b: Browser, f: string, selector: string): Promise<{ x: number; y: number }> => {
  const r = await b.run<{ x: number; y: number }>(f, `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const o = await b.run<{ x: number; y: number }>(b.page, "(()=>{const r=document.getElementById('s').getBoundingClientRect();return {x:r.x,y:r.y}})()");
  return { x: r.x + o.x, y: r.y + o.y };
};
const press = async (b: Browser, f: string, selector: string): Promise<void> => {
  const p = await place(b, f, selector);
  if (p.y < 40 || p.y > 840) {
    await b.run(b.page, `scrollBy({top:${String(Math.round(p.y - 400))},behavior:'instant'})`);
    await sleep(250);
  }
  const q = await place(b, f, selector);
  await b.click(q.x, q.y);
};
const wake = (b: Browser, f: string): Promise<unknown> => b.run(f, "document.dispatchEvent(new Event('visibilitychange'))");

async function choose(stage: TalkStage): Promise<void> {
  console.log('\nA choice, in a frame of another origin');
  const b = await launch({ port: debug++, width: 1440, height: 900 });
  const f = await framed(b, stage.talk);
  const look = (e: string): Promise<unknown> => b.run(f, e);
  check('the frame is as tall as its content', await until(b, b.page, "document.getElementById('s').offsetHeight>5000"));
  await shot(b, 'choose-0');
  await look('window.cinderellaPager.load()');
  await until(b, f, `document.getElementById('msg-${String(stage.posts.older)}')`);
  check('the question is shown once, above its answer', (await look(`document.getElementById('msg-${String(stage.posts.older)}').hidden&&!document.getElementById('msg-${String(stage.posts.olderAnswer)}').hidden`)) === true);
  check('the exchange at the top is not in the list as well', (await look(`document.getElementById('msg-${String(stage.posts.answer)}').hidden`)) === true);
  check('three pictures sent together are one fan', (await look("document.querySelector('.fan.n3')&&document.querySelectorAll('.fan .p').length===3&&document.querySelectorAll('li.album').length===2")) === true);
  check('and it counts what all three got', (await look("document.querySelector('.fan').closest('.st-m').querySelector('.reactions [data-r=\"❤\"]').dataset.n")) === '9', String(await look("document.querySelector('.fan').closest('.st-m').querySelector('.reactions').textContent")));
  check('midnight stands between today and yesterday', (await look("(()=>{const n=document.querySelector('.st-mid');let a=n.previousElementSibling,z=n.nextElementSibling;while(a.hidden)a=a.previousElementSibling;while(z.hidden)z=z.nextElementSibling;return a.dataset.day>z.dataset.day&&z.dataset.day===n.dataset.day&&n.querySelectorAll('figure').length===3})()")) === true);

  await look("window.kept=document.getElementById('msg-" + String(stage.posts.other) + "')");
  await press(b, f, '#chn .box');
  check('a box opens its list', await until(b, f, "document.querySelector('#chn.open .menu')&&getComputedStyle(document.querySelector('#chn .menu')).visibility==='visible'"));
  await sleep(600);
  await press(b, f, '#chn .menu .sw:nth-child(2) input');
  check('one channel switched off: its post leaves, the box says how many are left', (await until(b, f, `!document.getElementById('msg-${String(stage.posts.harbour)}')`)) && (await until(b, f, "document.querySelector('#chn .sl').textContent==='1 of 2 channels'")));
  check('the other channel stays', (await look(`!!document.getElementById('msg-${String(stage.posts.crier)}')`)) === true);
  check('what stays is the same element, so its picture does not flicker', (await look(`window.kept===document.getElementById('msg-${String(stage.posts.other)}')`)) === true);
  check('right now gave way', await until(b, f, "document.getElementById('stage').hidden"));
  check('the times say their day now, because no midnight does', (await look("getComputedStyle(document.querySelector('li.item:not([hidden]) .own .d')).display!=='none'")) === true);
  await shot(b, 'choose-1');
  await press(b, f, '#chn .menu .all input');
  await until(b, f, `!document.getElementById('msg-${String(stage.posts.crier)}')`);
  check('all channels off, groups still on: posts of members only', (await look("document.querySelectorAll('li.item').length>5&&!document.querySelector('li.from-channel')")) === true);
  await b.key('Escape', 'Escape', 27);
  check('Escape closes the list and the box has the focus', await until(b, f, "!document.querySelector('.dd.open')&&document.activeElement.classList.contains('box')"));
  await press(b, f, '#grp .box');
  await sleep(700);
  await press(b, f, '#grp .menu .all input');
  check('everything off says so, with a way back', await until(b, f, "document.querySelector('p.none')&&/switched off/.test(document.querySelector('p.none').textContent)"));
  await press(b, f, 'p.none button');
  check('and the way back brings everything, right now too', await until(b, f, "!document.querySelector('p.none')&&!document.getElementById('stage').hidden&&document.querySelectorAll('.st-mid').length>0&&!/src=/.test(location.search)"));
  await sleep(900);

  const kind = async (k: string): Promise<void> => {
    await look("document.querySelector('#kind .box').click()");
    await look(`document.querySelector('#kind [data-o="${k}"]').click()`);
    await sleep(1300);
  };
  await kind('text');
  check('only text: her song leaves, and the question it answered is still there', (await look(`!document.getElementById('msg-${String(stage.posts.song)}')&&[...document.querySelectorAll('li.item:not([hidden]) .own .body')].some(x=>x.textContent==='Play something slow.')`)) === true);
  await kind('image');
  check('only pictures: those sent together are a fan here too', (await look("document.querySelectorAll('.fan .p').length===3&&!document.querySelector('.from-bot')")) === true);
  await kind('');
  check('everything again: each question once, above its answer', (await look("(()=>{const t=[...document.querySelectorAll('li.item:not([hidden]) .body')].map(x=>x.textContent);return t.filter(x=>x==='Play something slow.').length})()")) === 1);

  await b.run(b.page, 'scrollTo(0,0)');
  await sleep(200);
  await press(b, f, '#bars a:nth-child(59)');
  check('a bar shows its day, and says it', (await until(b, f, "/since=/.test(location.search)&&/, \\d+ posts$/.test(document.getElementById('hint').textContent)")) && (await look("new Set([...document.querySelectorAll('li.item:not(.gone)')].map(l=>l.dataset.day)).size===1")) === true);
  check('the number it says is the number that came', (await look("document.getElementById('hint').textContent.endsWith(document.querySelector('#bars [aria-current]').dataset.n+' posts')")) === true, String(await look("document.getElementById('hint').textContent+' / '+document.querySelector('#bars [aria-current]').dataset.n")));
  await sleep(700);
  await press(b, f, '#alld');
  check('"Show all days" leads back', await until(b, f, "!/since=/.test(location.search)&&!document.getElementById('stage').hidden"));
  await sleep(700);
  await look("document.querySelector('#bars a[tabindex=\"0\"]').focus({preventScroll:true})");
  for (const k of ['ArrowLeft', 'ArrowLeft']) await b.key(k, k, 37);
  check('with the keyboard: one stop, the arrows go from day to day', (await look("document.activeElement.dataset.day===document.querySelectorAll('#bars a')[56].dataset.day&&document.querySelectorAll('#bars a[tabindex=\"0\"]').length===1")) === true, String(await look('document.activeElement.outerHTML')).slice(0, 160));
  check('and the day that has the focus says itself', (await look("document.querySelector('.tip').classList.contains('on')&&/post/.test(document.querySelector('.tip').textContent)")) === true);
  await b.key('Enter', 'Enter', 13);
  await b.send('Input.dispatchKeyEvent', { type: 'char', text: '\r' }, b.page);
  check('Enter picks it', await until(b, f, '/since=/.test(location.search)'));
  await look("document.getElementById('alld').click()");
  await sleep(900);

  await press(b, f, 'li.item:not([hidden]) .st-seg .fan .p');
  check('a picture of the fan opens in the full view', await until(b, f, "document.querySelector('.lb-away')||document.querySelector('.lb-view.on')", 5000));
  check('no errors', b.errors.length === 0, b.errors.join(' | '));
  b.close();
}

async function arrive(stage: TalkStage): Promise<void> {
  console.log('\nA new exchange, and one that is withdrawn');
  const b = await launch({ port: debug++, width: 1440, height: 900 });
  const f = await framed(b, stage.talk);
  await b.run(b.page, 'scrollTo(0,160)');
  await sleep(1500);
  const quiet = await b.run<number>(f, "window.was=+document.querySelector('#bars a:last-of-type').dataset.n,document.querySelectorAll('.dotty').length");
  const q = await stage.ask(BOB, 'Bob', 'What is 289 times 120?');
  const a = await stage.say('34,680. Next time bring something difficult.', q);
  await wake(b, f);
  check('the dots stand while the new answer comes in, and not before', quiet === 0 && (await until(b, f, "document.querySelector('.talk .dotty')&&!/34,680/.test(document.querySelector('.talk').textContent)", 5000)));
  await shot(b, 'arrive-dots');
  check('then the answer is there, and the dots are gone', await until(b, f, `document.querySelector('.talk').dataset.id==='${String(a)}'&&/34,680/.test(document.querySelector('.talk').textContent)&&!document.querySelector('.dotty')`, 6000));
  check('the old exchange went down into the stream, the new one is not there twice', (await b.run(f, `!document.getElementById('msg-${String(stage.posts.answer)}').hidden&&document.getElementById('msg-${String(a)}').hidden&&document.getElementById('msg-${String(q)}').hidden`)) === true);
  await sleep(900);
  await shot(b, 'arrive-after');

  check('and the bar of today counts them', await until(b, f, "document.querySelector('#bars a:last-of-type').dataset.n===String(window.was+2)", 4000), String(await b.run(f, "document.querySelector('#bars a:last-of-type').dataset.n+' was '+window.was")));

  // Further down: what comes waits, and nothing under the reader moves.
  await b.run(b.page, "scrollTo({top:3000,behavior:'instant'})");
  await sleep(900);
  const before = await b.run<number>(b.page, "document.getElementById('s').offsetHeight");
  await stage.ask(ADA, 'Ada', 'A post while somebody reads further down.');
  await wake(b, f);
  check('further down a new post waits behind a button that is on the screen', await until(b, f, "!document.querySelector('.fresh').hidden", 5000));
  await sleep(500);
  const button = await place(b, f, '.fresh');
  check('and nothing moved', button.y > 0 && button.y < 900 && (await b.run<number>(b.page, "document.getElementById('s').offsetHeight")) === before, `${JSON.stringify(button)} ${String(before)}`);
  await b.click(button.x, button.y);
  check('pressed, it is there', await until(b, f, "/while somebody reads/.test(document.querySelector('li.item .body').closest('ul').textContent)", 5000));

  await recordOptOut(stage.db, BOB, new Date().toISOString());
  await wake(b, f);
  check('Bob takes his consent back: no word of his stands anywhere on the open page', await until(b, f, "![...document.querySelectorAll('.who,figcaption b')].some(n=>n.textContent==='Bob')&&!/289 times/.test(document.querySelector('.st').textContent)", 8000), String(await b.run(f, "[...document.querySelectorAll('.who,figcaption b')].filter(n=>n.textContent==='Bob').map(n=>n.closest('li,.talk').outerHTML.slice(0,120)).join(' ')")));
  check('and right now shows an exchange that is still public', await until(b, f, "document.querySelector('.talk')&&/21 June/.test(document.querySelector('.talk').textContent)", 6000), String(await b.run(f, "(document.querySelector('.talk')||{}).textContent")));
  // Midnight names people whose own post may not even be loaded: only the live check can tell.
  const names = "[...document.querySelectorAll('.st-mid figcaption b')].filter(n=>n.textContent==='Ada').length";
  const loved = await b.run<number>(f, names);
  await recordOptOut(stage.db, ADA, new Date().toISOString());
  await wake(b, f);
  check('Ada was named at midnight, takes hers back too, and is not named any more', loved > 0 && (await until(b, f, `${names}===0`, 8000)), `${String(loved)} then ${String(await b.run(f, names))}`);
  check('with nobody left to talk to, right now is gone', await until(b, f, "!document.querySelector('.talk')", 6000));
  // The page asks whether the song it offered is still there, and 404 is the answer it needs.
  const errors = b.errors.filter((e) => !/404 .*part=audio$/.test(e));
  check('no errors', errors.length === 0, errors.join(' | '));
  b.close();
}

async function listen(stage: TalkStage): Promise<void> {
  console.log('\nListening too');
  for (const word of [false, true]) {
    const b = await launch({ port: debug++, width: 1440, height: 900, extra: ['--mute-audio'] });
    const f = await framed(b, stage.talk, word ? '&word=1' : '');
    const how = word ? 'told by the website' : 'without a word from it';
    check(`${how}: offered beside the song she plays now`, await until(b, f, "!document.getElementById('air').hidden&&/Last Dance/.test(document.getElementById('air').textContent)"));
    await press(b, f, '#air .play-too');
    check('a press and it sounds, from where she is', await until(b, f, "document.querySelector('#air.playing')&&/listening too/.test(document.getElementById('air').textContent)"));
    check('no second bar while this one is in view', (await b.run(f, "document.getElementById('dock').hidden")) === true);
    await b.run(b.page, "scrollTo({top:2600,behavior:'instant'})");
    check('scrolled on: the small bar comes', await until(b, f, "!document.getElementById('dock').hidden"));
    await sleep(1700);
    const p = await place(b, f, '#dock .play-too');
    check('at the bottom of the screen', p.y > 760 && p.y < 900, JSON.stringify(p));
    await b.run(b.page, "scrollTo({top:3400,behavior:'instant'})");
    await sleep(1300);
    const later = await place(b, f, '#dock .play-too');
    check('and it stays there', later.y > 760 && later.y < 900, JSON.stringify(later));
    await shot(b, `listen-${word ? 'word' : 'alone'}`);
    if (word) {
      await b.run(f, "document.querySelector('li.item:not([hidden]) .song .plr-btn')");
      await b.run(b.page, "scrollTo({top:500,behavior:'instant'})");
      await sleep(500);
      await press(b, f, 'li.item:not([hidden]) .song .plr-btn');
      check('another sound started by hand: only that one', await until(b, f, "document.querySelectorAll('.song .plr.on').length===1&&!document.querySelector('.playing')"));
      await b.run(f, "document.querySelector('.song .plr.on .plr-btn').click()");
    } else {
      await b.click(later.x, later.y);
      check('its button stops it, and the bar goes', (await until(b, f, "document.getElementById('dock').hidden", 4000)) && (await b.run(f, "document.querySelectorAll('.playing').length")) === 0);
    }
    check('no errors', b.errors.length === 0, b.errors.join(' | '));
    b.close();
  }
}

async function quiet(stage: TalkStage): Promise<void> {
  console.log('\nThe teaser, no motion, no scripts');
  const t = await launch({ port: debug++, width: 612, height: 760 });
  await t.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=teaser` }, t.page);
  await until(t, t.page, "document.querySelectorAll('.mini-in>*').length>1");
  const newest = (): Promise<string> => t.run<string>(t.page, "document.querySelector('.mini-in').lastElementChild.textContent.trim().slice(0,60)");
  const first = await newest();
  await t.mouse('mouseMoved', 5, 755);
  await t.mouse('mouseMoved', 300, 300);
  await sleep(3600);
  const under = await newest();
  check('under the mouse it rests', under === first || (await (async () => { const x = await newest(); await sleep(3600); return x === (await newest()); })()));
  await t.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: -5, y: -5 }, t.page);
  await t.run(t.page, "document.getElementById('mini').dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}))");
  const held = await newest();
  check('and goes on by itself without a press', await (async () => { for (let i = 0; i < 70; i++) { if ((await newest()) !== held) return true; await sleep(100); } return false; })());
  check('each post says when it was', (await t.run(t.page, "[...document.querySelectorAll('.mini-in time')].every(x=>/[a-z]/i.test(x.innerText)&&/\\d\\d:\\d\\d/.test(x.innerText))")) === true);
  check('no dots: nothing there is only just coming in', (await t.run(t.page, "document.querySelectorAll('.dotty').length")) === 0);
  await shot(t, 'teaser');
  check('no errors', t.errors.length === 0, t.errors.join(' | '));
  t.close();

  const r = await launch({ port: debug++, width: 1232, height: 900, extra: ['--force-prefers-reduced-motion'] });
  await r.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=frame` }, r.page);
  await until(r, r.page, "document.querySelectorAll('li.item').length>5");
  await sleep(700);
  check('with reduced motion everything is there at once', (await r.run(r.page, "[...document.querySelectorAll('li.item:not([hidden]),.st-mid')].every(x=>getComputedStyle(x).opacity==='1')&&document.getAnimations().length===0")) === true);
  r.close();

  const n = await launch({ port: debug++, width: 1232, height: 900 });
  await n.send('Emulation.setScriptExecutionDisabled', { value: true }, n.page);
  await n.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=frame` }, n.page);
  await sleep(1500);
  await n.send('Emulation.setScriptExecutionDisabled', { value: false }, n.page);
  check('without scripts: posts, a form, the days as links, and the buttons in reach', (await n.run(n.page, "getComputedStyle(document.querySelector('form.filters')).display!=='none'&&getComputedStyle(document.querySelector('.st-bar')).display==='none'&&[...document.querySelectorAll('li.item')].every(x=>x.getClientRects().length>0&&getComputedStyle(x).opacity==='1')&&getComputedStyle(document.querySelector('.own .acts')).opacity==='1'&&document.querySelectorAll('#bars a[href]').length===60")) === true);
  await shot(n, 'no-scripts');
  n.close();
}

async function main(): Promise<void> {
  const server = await website();
  for (const [name, part] of [['measure', measure], ['choose', choose], ['arrive', arrive], ['listen', listen], ['quiet', quiet]] as const) {
    if (!PART.split(',').includes(name)) continue;
    // A stream of its own for each: one part withdraws what another one looks at.
    const stage = await buildTalkStage({ origin });
    await stage.app.listen({ host: '127.0.0.1', port: PORT });
    await part(stage);
    await stage.close();
  }
  server.closeAllConnections();
  server.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error('verify-talk-browser threw:', err);
  process.exit(1);
});
