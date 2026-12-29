/**
 * The conversation look in a REAL Chrome (CCB-S6-048, D-314).
 *
 *   npx tsx scripts/verify-talk-browser.ts                all parts, about two minutes
 *   PART=measure|order|dock|signs|large|scene|choose|arrive|listen|quiet  npx tsx ...   one of them
 *   SHOTS=<folder>                                        keeps pictures of what it saw
 *
 * `measure` holds the bubble against the operator's own table at three widths and in the teaser:
 * from the boxes, and for the see-through space from the PIXELS of a picture, because a mask is
 * nothing a box could tell. `order` (CCB-S6-053) holds the page's order at 1400, 1024 and 390 px
 * and in the teaser: the same room left and right of every post, one distance everywhere, and a
 * line exactly where the source changes, naming it. `dock` (CCB-S6-054) holds her bubble to the
 * large portrait: the round opening in it and the portrait have one centre, for short and long
 * answers, with and without a question above, at three widths. `signs` (CCB-S6-060) gives
 * bubbles of one word one to eight reactions: the row lies on the part that is seen. `large` holds the pictures of
 * channels and the fans to their sizes, and nothing sticks out of a bubble. `scene` (CCB-S6-055)
 * samples her exchange every 50 ms while it changes: one question and one bubble of hers, that
 * bubble opaque and at the portrait, also when an answer is withdrawn. The other parts operate the page inside a frame of ANOTHER origin, as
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
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import { grantReactionConsent, REACTIONS } from '../src/db/reactions.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

// SLOT=1 to 6 gives a part its own ports, so that a few can run beside each other.
const SLOT = Number(process.env['SLOT'] ?? 0);
const PORT = 8896 + 2 * SLOT;
const HOST = PORT + 1;
const origin = `http://127.0.0.1:${String(PORT)}`;
const PART = process.env['PART'] ?? 'measure,order,dock,signs,large,scene,choose,arrive,listen,quiet';
const SHOTS = process.env['SHOTS'];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let debug = 9510 + 30 * SLOT;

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
  /** Where to look in the picture: the circle's centre. */
  cut: { x: number; y: number; ink: string };
}

/** Runs in the page. `asked` a member's bubble, `mine` hers, right after it. */
const MEASURE = String.raw`(()=>{
  const [a,h]=[...document.querySelectorAll('li.item:not([hidden]) .st-m')].filter(m=>!m.classList.contains('wide')).map(m=>[m,m.nextElementSibling]).find(([m,n])=>!m.classList.contains('her')&&n&&n.classList.contains('her')&&!n.classList.contains('wide'));h.scrollIntoView({block:'center',behavior:'instant'});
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
  const hers=getComputedStyle(h.querySelector('.st-foot'),'::before');
  out.push(['member: the line',1.4,parseFloat(line.height)],['hers: the line',1.4,hers.display==='none'?0:parseFloat(hers.height)],['to the next bubble, 42 px',42/u,R(h,'.st-in').top-R(a,'.st-in').bottom]);
  const seg=[...document.querySelectorAll('.st-m .st-seg')].find(s=>s.getClientRects().length&&s.querySelector('.fan,.song'));
  if(seg){const c=getComputedStyle(seg);out.push(['attachment: above and below',8,(parseFloat(c.paddingTop)+parseFloat(c.paddingBottom))/2],['attachment: beside',10,parseFloat(c.paddingLeft)],['attachment: its corner',6.5,parseFloat(getComputedStyle(seg.querySelector('.fan,.song')).borderTopLeftRadius)]);}
  const p=round(a);
  return {u,rows:out.map(([n,w,v])=>[n,w,v/u]),cut:{x:p.left+p.width/2,y:p.top+p.height/2,ink:getComputedStyle(a.querySelector('.st-txt')).backgroundColor}};
})()`;

async function measure(stage: TalkStage): Promise<void> {
  console.log("\nThe bubble against the operator's table");
  const table = new Map<string, string[]>();
  const heads: string[] = [];
  for (const [name, view, width, mobile, u] of [['desktop 1232', 'frame', 1232, false, 1.5], ['tablet 900', 'frame', 900, false, 1.5], ['phone 390', 'frame', 390, true, 1.3], ['phone 354', 'frame', 354, true, 1.3]] as const) {
    if (process.env['AT'] && !name.startsWith(process.env['AT'])) continue;
    // Drawn three times as fine, as a phone does it. By the browser's own switch and not by its
    // emulation, which moves every box to whole CSS pixels and makes the cut half a pixel narrow.
    const b = await launch({ port: debug++, width, height: 900, mobile, extra: ['--force-device-scale-factor=3'] });
    await b.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 0, mobile }, b.page);
    await b.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=${view}` }, b.page);
    await until(b, b.page, "document.querySelector('li.item.in')", 22000);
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
    await b.run(b.page, "for(const [k,v] of [['bg','#000000'],['bub','#ffffff'],['bub-hers','#ffffff'],['mark','#ffffff'],['accent','#ff0000']])document.documentElement.style.setProperty('--'+k,v)");
    await sleep(700);
    const { data, info } = await sharp(await shot(b)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const dark = (x: number, y: number): number => { const i = (Math.floor(y * 3) * info.width + Math.floor(x * 3)) * info.channels; return 1 - Math.max(data[i] ?? 0, data[i + 1] ?? 0) / 255; };
    const widths: number[] = [];
    for (const degrees of [-80, -65, -50, -35, -20]) {
      const [dx, dy] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
      let sum = 0;
      // From inside the ring of a letter (CCB-S6-056): its ground is dark like the space itself.
      for (let r = 18.75 * m.u - 1.5; r < 24.5 * m.u; r += 0.02) sum += dark(m.cut.x + dx * r, m.cut.y + dy * r) * 0.02;
      widths.push(sum / m.u);
    }
    const seen = widths.reduce((x, y) => x + y, 0) / widths.length;
    check(`${name}: the space around the picture is cut out of the bubble, 3 wide on every side`, widths.every((w) => Math.abs(w - 3) * m.u <= 0.2), widths.map((w) => w.toFixed(2)).join());
    const row = table.get('see-through space around the picture') ?? ['3'];
    row.push(seen.toFixed(2));
    table.set('see-through space around the picture', row);
    const foot = await b.run<number>(b.page, "[...document.querySelectorAll('.st-foot')].filter(f=>f.getClientRects().length&&[...f.children].some(c=>c.getBoundingClientRect().height>f.getBoundingClientRect().height+1||c.getBoundingClientRect().right>f.getBoundingClientRect().right+1)).length");
    check(`${name}: no foot has a second line or runs out of its bubble`, foot === 0, String(foot));
    const stray = await b.run<string>(b.page, "(()=>{const w=document.documentElement.clientWidth,out=[];document.querySelectorAll('.top figure').forEach(f=>{const r=f.getBoundingClientRect();f.querySelectorAll('.reactions span[data-r]').forEach(s=>{const q=s.getBoundingClientRect();if(q.width&&(q.left<r.left-1||q.right>r.right+1||q.right>w))out.push('midnight')})});document.querySelectorAll('.song .plr').forEach(p=>{const a=p.querySelector('.plr-btn').getBoundingClientRect();p.querySelectorAll('.plr-btn').forEach(x=>{const q=x.getBoundingClientRect();if(q.width&&q.top>a.bottom-4)out.push('player')})});return out.join()})()");
    check(`${name}: the reactions at midnight and the buttons of a song stay in their row`, stray === '', stray);
    check(`${name}: nothing is wider than the page`, (await b.run<number>(b.page, 'document.documentElement.scrollWidth-document.documentElement.clientWidth')) <= 0);
    check(`${name}: no errors`, b.errors.length === 0, b.errors.join(' | '));
    b.close();
  }
  console.log(`\n  ${'measure, in u'.padEnd(44)}${'wanted'.padStart(8)}${heads.map((h) => h.padStart(14)).join('')}`);
  for (const [n, [want, ...is]] of table) console.log(`  ${n.padEnd(44)}${(want ?? '').padStart(8)}${is.map((v) => v.padStart(14)).join('')}`);
}

/* ── one order for all posts (CCB-S6-053) ─────────────────────────────────── */

/** Runs in the page: what stands where, in the page's own pixels. */
const ORDER = String.raw`(()=>{
  const list=document.querySelector('#stream-list'),box=list.getBoundingClientRect(),mid=box.left+box.width/2;
  const rect=(e)=>e.getBoundingClientRect(),seen=(e)=>e.getClientRects().length>0&&rect(e).height>0;
  // The lowest and highest edge of what stands there; a picture is a pixel larger than what is shown of it.
  const parts=(x)=>[...x.querySelectorAll('.st-in,.st-med .ava,.ch-top,.by,.tx,.more,.st-ch>.st-seg,.ch-foot,.clock,.mid-say,.top')].filter(seen).map((e)=>{const r=rect(e);return e.classList.contains('ava')?{top:r.top+1,bottom:r.bottom-1}:r;});
  const items=[...document.querySelectorAll('ul.items>li')].filter((x)=>!x.hidden&&seen(x));
  return items.map((x)=>{
    const p=parts(x),ln=x.querySelector(':scope>.ln'),shown=ln&&seen(ln);
    const stands=[...x.querySelectorAll(':scope>.turn,.st-ch>.ch-top,.st-ch>.by,.st-ch>.tx,.clock,.top')].filter(seen);
    const lr=shown?ln.querySelector('span').getBoundingClientRect():null;
    return {key:x.classList.contains('st-mid')?'mid':x.dataset.src,cut:x.classList.contains('cut'),line:shown?ln.textContent.replace(/\s+/g,' ').trim():null,
      lineAt:shown?rect(ln).top+rect(ln).height/2:null,lineWide:shown?Math.round(rect(ln).width):null,lineMid:lr?lr.left+lr.width/2-mid:null,
      top:Math.min(...p.map((r)=>r.top)),bottom:Math.max(...p.map((r)=>r.bottom)),
      off:stands.map((e)=>{const r=rect(e);return (r.left+r.width/2)-mid;}),
      widths:[...x.querySelectorAll('.turn>.st-m')].map((m)=>({her:m.classList.contains('her'),left:Math.round(rect(m).left-mid),right:Math.round(rect(m).right-mid),w:Math.round(rect(m).width)})),
      day:x.dataset.day,n:x.dataset.n,wide:Math.round(box.width)};
  });
})()`;

interface Stood {
  key: string;
  cut: boolean;
  line: string | null;
  lineAt: number | null;
  lineWide: number | null;
  lineMid: number | null;
  top: number;
  bottom: number;
  off: number[];
  widths: { her: boolean; left: number; right: number; w: number }[];
  day: string;
  n: string;
  wide: number;
}

async function order(stage: TalkStage): Promise<void> {
  console.log('\nOne order for all posts');
  for (const [name, view, width, mobile, gap, pair, solo, step] of [
    ['1400', '', 1400, false, 84, 560, 680, 120], ['1024', 'view=frame', 1024, false, 84, 560, 680, 120], ['390', 'view=frame', 390, true, 60, 346, 354, 8],
  ] as const) {
    const b = await launch({ port: debug++, width, height: 900, mobile, extra: ['--force-prefers-reduced-motion'] });
    await b.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?${view}` }, b.page);
    await until(b, b.page, "document.querySelector('li.item.in')", 20000);
    await sleep(900);
    const all = await b.run<Stood[]>(b.page, ORDER);
    const worst = (list: number[]): number => list.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    const off = all.flatMap((x) => x.off);
    check(`${name}: every post stands on the middle axis (${String(off.length)} parts)`, off.length > 8 && worst(off) <= 1, worst(off).toFixed(2));
    const lines = all.filter((x) => x.line !== null);
    check(`${name}: each line is open in the middle there, as wide as the column`, lines.every((x) => Math.abs(x.lineMid ?? 99) <= 1 && x.lineWide === x.wide), JSON.stringify(lines.map((x) => [x.lineMid, x.lineWide, x.wide]).slice(0, 4)));
    const gaps: number[] = [];
    for (let i = 1; i < all.length; i++) {
      const [a, z] = [all[i - 1] as Stood, all[i] as Stood];
      if (z.lineAt === null) gaps.push(z.top - a.bottom);
      else gaps.push(z.lineAt - a.bottom, z.top - z.lineAt);
    }
    const bad = gaps.filter((g) => Math.abs(g - gap) > 1.5);
    check(`${name}: one distance everywhere, ${String(gap)} (${String(gaps.length)} measured)`, gaps.length > 8 && bad.length === 0, bad.map((g) => g.toFixed(1)).slice(0, 8).join());
    const stageGap = view === 'view=teaser' ? null : await b.run<number>(b.page, "(()=>{const l=document.querySelector('ul.items>li:not([hidden])>.ln').getBoundingClientRect(),low=Math.max(...[...document.querySelectorAll('.st-now .cdt,.st-now .air')].filter(e=>e.getClientRects().length).map(e=>e.getBoundingClientRect().bottom),...[...document.querySelectorAll('.st-now .talk .st-med .ava')].filter(e=>e.getClientRects().length).map(e=>e.getBoundingClientRect().bottom-1));return l.top+l.height/2-low})()");
    if (stageGap !== null) check(`${name}: from the top scene to the first line it is the same`, Math.abs(stageGap - gap) <= 1.5, stageGap.toFixed(1));
    const wrong = all.filter((x, i) => x.cut !== (i === 0 || x.key !== all[i - 1]?.key) || x.cut !== (x.line !== null));
    check(`${name}: a line stands exactly where the source changes, and before the first post`, wrong.length === 0 && lines.length > 3, JSON.stringify(wrong.map((x) => [x.key, x.cut, x.line]).slice(0, 4)));
    const names = (x: Stood): boolean => {
      if (x.key === 'mid') return new RegExp(Number(x.n) > 0 ? '^\\d+ \\w+ Best posts$|^\\d+ \\w+Best posts$' : '^\\d+ \\w+$').test(x.line ?? '');
      if (x.key.startsWith('c:')) return x.line === 'Town Crier' || x.line === 'Harbour News';
      return /^(D ?Demo|W ?Workshop) ?Group$/.test(x.line ?? '') || /^(Demo|Workshop) ?Group$/.test(x.line ?? '');
    };
    check(`${name}: and it names what comes`, lines.every(names), JSON.stringify(lines.filter((x) => !names(x)).map((x) => [x.key, x.line]).slice(0, 4)));
    const pairs = all.filter((x) => x.widths.length === 2);
    const singles = all.filter((x) => x.widths.length === 1);
    check(`${name}: question and answer are ${String(pair)} wide and step apart mirrored by ${String(step)}`, pairs.length > 1 && pairs.every((x) => { const [q, a] = x.widths; return !!q && !!a && !q.her && a.her && q.w === pair && a.w === pair && Math.abs(q.left + a.right) <= 1 && a.left - q.left === step; }), JSON.stringify(pairs.slice(0, 2).map((x) => x.widths)));
    check(`${name}: a single post is ${String(solo)} wide, and every picture on the left stands on the same edge`, singles.length > 1 && singles.every((x) => x.widths[0]?.w === solo) && new Set([...singles, ...pairs].flatMap((x) => x.widths.filter((w) => !w.her).map((w) => w.left))).size <= (mobile ? 2 : 1), JSON.stringify([...singles.slice(0, 3), ...pairs.slice(0, 2)].map((x) => x.widths)));
    check(`${name}: nothing is wider than the page`, (await b.run<number>(b.page, 'document.documentElement.scrollWidth-document.documentElement.clientWidth')) <= 0);
    check(`${name}: no errors`, b.errors.length === 0, b.errors.join(' | '));
    await shot(b, `order-${name.replace(' ', '-')}`);
    b.close();
  }
}

/* ── her answer at the large portrait (CCB-S6-054) ────────────────────────── */

/** Runs in the page: the opening cut out of her bubble, from its computed box, and the portrait. */
const DOCK = String.raw`(()=>{
  const bub=document.querySelector('.talk .st-m.her .st-in'),ring=document.querySelector('.st-now .ring'),r=ring.getBoundingClientRect(),b=bub.getBoundingClientRect();
  const s=getComputedStyle(bub),mask=s.maskImage!=='none'?s.maskImage:s.webkitMaskImage;
  const at=mask.match(/at calc\(100% - ([\d.]+)px\) calc\(100% - ([\d.]+)px\)/),radius=mask.match(/transparent (?:calc\()?([\d.]+)px/)||mask.match(/rgba\(0, 0, 0, 0\) (?:calc\()?([\d.]+)px/);
  const words=bub.querySelector('.st-txt').getBoundingClientRect();
  return {mask,dx:at?(b.right-+at[1])-(r.left+r.width/2):null,dy:at?(b.bottom-+at[2])-(r.top+r.height/2):null,
    room:radius?+radius[1]-r.width/2:null,pad:getComputedStyle(document.querySelector('.talk')).paddingBottom,
    asked:!!document.querySelector('.talk .st-m.asked'),lines:Math.round(bub.querySelector('.st-txt .body').getBoundingClientRect().height/parseFloat(getComputedStyle(bub.querySelector('.st-txt')).lineHeight)),
    face:getComputedStyle(document.querySelector('.talk .st-m.her .st-med')).display,above:r.bottom<=b.top};
})()`;

interface Docked { mask: string; dx: number | null; dy: number | null; room: number | null; pad: string; asked: boolean; lines: number; face: string; above: boolean }

async function dock(stage: TalkStage): Promise<void> {
  console.log('\nHer answer at the large portrait');
  const long = 'The tower clock strikes and the whole ballroom looks up at once, because nobody wants to be the first to leave and nobody wants to be the last to notice. '.repeat(4);
  const texts: [string, string][] = [['one word', 'Always.'], ['two lines', 'Always. The ball never really ends for me, and the clock is only a guest here.'], ['the longest', long]];
  for (const [name, text] of texts) {
    const q = await stage.ask(BOB, 'Bob', `Tell me about it, ${name}.`);
    await stage.say(text, q);
    for (const width of [1440, 1100, 900, 390]) {
      const mobile = width < 500;
      const b = await launch({ port: debug++, width, height: 900, mobile, extra: ['--force-prefers-reduced-motion'] });
      await b.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=frame` }, b.page);
      await until(b, b.page, "document.querySelector('.talk .st-m.her')&&document.querySelector('li.item.in')", 20000);
      await sleep(600);
      for (const asked of [true, false]) {
        if (!asked) await b.run(b.page, "document.querySelector('.talk .st-m.asked').remove()");
        await sleep(200);
        const m = await b.run<Docked>(b.page, DOCK);
        const label = `${String(width)}, ${name} (${String(m.lines)} lines), ${asked ? 'with' : 'without'} a question`;
        if (mobile) {
          check(`${label}: the portrait stands above, her bubble carries the small picture, 16 px below`, m.above && m.face !== 'none' && m.pad === '16px', JSON.stringify([m.above, m.face, m.pad]));
          continue;
        }
        check(`${label}: the opening and the portrait have one centre`, m.dx !== null && m.dy !== null && Math.abs(m.dx) <= 1 && Math.abs(m.dy) <= 1, `${String(m.dx)} / ${String(m.dy)} padding ${m.pad}`);
        check(`${label}: and room all around it`, m.room !== null && m.room > 8, String(m.room));
      }
      if (name === 'two lines') await shot(b, `dock-${String(width)}`);
      check(`${String(width)}, ${name}: no errors`, b.errors.length === 0, b.errors.join(' | '));
      b.close();
    }
  }
}

/* ── a row of reactions on a bubble of one word (CCB-S6-060) ──────────────── */

/** Runs in the page: how much room every row of reactions has on the part of its bubble that is seen. */
const SIGNS = String.raw`(()=>{
  const D=document,R=(e)=>e.getBoundingClientRect(),ring=D.querySelector('.st-now .ring'),ticks=ring?[...ring.querySelectorAll('.cd path')].map(R):[];
  return [...D.querySelectorAll('.st-m')].filter(m=>m.getClientRects().length&&m.querySelector('.rx')).map(m=>{
    const b=R(m.querySelector('.st-in')),is=[...m.querySelectorAll('.rx>i')].filter(i=>i.getClientRects().length),bs=[...m.querySelectorAll('.rx b')].filter(i=>i.getClientRects().length);
    const top=m.closest('.talk'),her=m.classList.contains('her'),under=top&&her&&getComputedStyle(m.querySelector('.st-med')).display==='none';
    const edge=under?Math.min(...ticks.map(t=>t.left)):b.right,left=Math.min(...is.map(i=>R(i).left)),right=Math.max(...is.concat(bs).map(i=>R(i).right)),text=m.querySelector('.st-txt .body');
    return {who:top?(her?'hers':'asked'):'list',u:parseFloat(getComputedStyle(m).getPropertyValue('--u')),n:is.length,more:(m.querySelector('.rx .more')||{}).textContent||'',left:left-b.left,right:edge-right,width:b.width,page:b.left>=0&&b.right<=D.documentElement.clientWidth+1,
      words:text?R(text).left-b.left:0,badge:!!is.at(-1).querySelector('b')};
  });
})()`;
interface Signs { who: string; u: number; n: number; more: string; left: number; right: number; width: number; page: boolean; words: number; badge: boolean }

async function signs(stage: TalkStage): Promise<void> {
  console.log('\nA row of reactions on a bubble of one word');
  const now = Date.now();
  const q = await stage.ask(BOB, 'Bob', 'Why?', now - 9000);
  const a = await stage.say('Because.', q, now - 5000);
  // Only those of members who agreed to it count.
  for (let i = 1; i <= 128; i++) {
    await recordOptIn(stage.db, `crowd-${String(i)}`, '2026-07-01T00:00:00Z');
    await grantReactionConsent(stage.db, `crowd-${String(i)}`, '2026-07-01T00:00:00Z');
  }
  const crowd = (id: number, reaction: string, n: number): Promise<unknown> =>
    stage.db.query("INSERT INTO message_reactions (message_id, member_id, reaction) SELECT $1, 'crowd-' || g, $2 FROM generate_series(1, $3::int) g ON CONFLICT DO NOTHING", [id, reaction, n]);
  const still = { port: debug++, width: 1440, height: 900, extra: ['--force-prefers-reduced-motion'] };
  const b = await launch(still);
  const open = async (width: number, view: string): Promise<Signs[]> => {
    await b.send('Emulation.setDeviceMetricsOverride', { width, height: width < 500 ? 1200 : 900, deviceScaleFactor: 0, mobile: width < 500 }, b.page);
    await b.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=${view}` }, b.page);
    await until(b, b.page, "document.querySelector('.rx')&&document.readyState==='complete'", 20000);
    await sleep(350);
    return b.run<Signs[]>(b.page, SIGNS);
  };
  const seen = (s: Signs): boolean => s.left >= 8 * s.u - 1 && s.right >= (s.who === 'hers' ? 8 * s.u - 1.5 : 2.5 * s.u - 1) && s.page;
  for (const [i, reaction] of REACTIONS.entries()) {
    const n = i + 1;
    // The first has three digits; of the others every second one is given once and has no number.
    for (const id of [q, a]) await crowd(id, reaction, n === 1 ? 128 : n % 2 === 0 ? 1 : 3);
    for (const width of [1440, 1000, 390]) {
      const all = await open(width, 'frame');
      const [mine, asked] = ['hers', 'asked'].map((w) => all.find((s) => s.who === w));
      check(`${String(width)}, ${String(n)}: hers lies on what is seen of the bubble, all of it`, mine !== undefined && seen(mine) && mine.n === n && mine.more === '', JSON.stringify(mine));
      check(`${String(width)}, ${String(n)}: and the member's`, asked !== undefined && seen(asked) && asked.n === n && asked.more === '', JSON.stringify(asked));
      if (n >= 5 && mine) check(`${String(width)}, ${String(n)}: with the same distance on both sides, and the words stay left`, Math.abs(mine.left - mine.right) <= 3 && mine.words < 12 * mine.u, JSON.stringify(mine));
      const rest = all.filter((s) => s.who === 'list');
      check(`${String(width)}, ${String(n)}: and in the list`, rest.length > 0 && rest.every(seen), JSON.stringify(rest.filter((s) => !seen(s))));
      if (n === 6 || n === 8) await shot(b, `signs-${String(width)}-${String(n)}`);
    }
  }
  const small = await open(300, 'frame');
  const top = small.filter((s) => s.who !== 'list');
  check('300, 8: where they do not fit the row ends with its counter, inside the bubble', top.length === 2 && top.every((s) => seen(s) && /^\+\d$/.test(s.more)), JSON.stringify(top));
  for (const width of [1232, 390]) {
    const all = await open(width, 'teaser');
    check(`the home page's window at ${String(width)}: every row lies on its bubble`, all.length > 0 && all.every((s) => s.left >= 8 * s.u - 1), JSON.stringify(all.filter((s) => s.left < 8 * s.u - 1)));
  }
  check('no errors', b.errors.length === 0, b.errors.join(' | '));
  b.close();

  // One arrives while somebody looks: the bubble widens on its way and stays at the portrait.
  const p = await stage.ask(BOB, 'Bob', 'When?', now + 1000);
  const c = await stage.say('Soon.', p, now + 2000);
  for (const r of REACTIONS.slice(0, 5)) await crowd(c, r, 2);
  const live = await launch({ port: debug++, width: 1440, height: 900 });
  await live.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=frame` }, live.page);
  await until(live, live.page, "document.querySelectorAll('.talk .her .rx i').length===5", 20000);
  await sleep(3000);
  await live.run(live.page, "(()=>{const b=document.querySelector('.talk .her .st-in'),t=document.querySelector('.talk'),r=document.querySelector('.st-now .ring');window.w=[];const f=()=>{const q=b.getBoundingClientRect(),g=r.getBoundingClientRect();window.w.push([q.width,q.right-g.right,t.offsetHeight,q.height]);requestAnimationFrame(f)};f()})()");
  await crowd(c, REACTIONS[5], 2);
  let came = false;
  for (let i = 0; i < 4 && !came; i++) {
    await wake(live, live.page);
    came = await until(live, live.page, "document.querySelectorAll('.talk .her .rx i').length===6", 5600);
  }
  await sleep(1000);
  const w = await live.run<number[][]>(live.page, 'window.w');
  const col = (i: number): number[] => w.map((x) => x[i] ?? 0);
  const steps = col(0).slice(1).map((x, i) => Math.abs(x - (col(0)[i] ?? 0)));
  const grown = (col(0).at(-1) ?? 0) - (col(0)[0] ?? 0);
  check('one more arrives: the bubble gets wider by one sign', came && Math.abs(grown - 26 * 1.9) <= 1, String(grown));
  check('  in many small steps', steps.filter((x) => x > 0.05).length >= 8 && Math.max(...steps) < grown * 0.6, `${String(steps.filter((x) => x > 0.05).length)} steps, the largest ${String(Math.max(...steps))}`);
  check('  and the scene stays as tall and the bubble at the portrait', [1, 2, 3].every((i) => Math.max(...col(i)) - Math.min(...col(i)) <= 0.6), JSON.stringify([1, 2, 3].map((i) => [Math.min(...col(i)), Math.max(...col(i))])));
  live.close();
}

/* ── large pictures (CCB-S6-054) ──────────────────────────────────────────── */

/** Runs in the page: every picture and fan that stands in a post. */
const SIZES = String.raw`(()=>{
  const list=document.querySelector('#stream-list').getBoundingClientRect(),mid=list.left+list.width/2;
  const box=(e)=>e.getBoundingClientRect();
  const channel=[...document.querySelectorAll('li.from-channel:not([hidden]) .st-seg .mbox')].map((m)=>{const r=box(m),i=m.querySelector('img,video');
    return {text:m.closest('.st-ch').querySelector('.tx').textContent.trim(),round:!!m.closest('.st-ch.round'),w:Math.round(r.width),h:Math.round(r.height),off:r.left+r.width/2-mid,natural:i?i.naturalWidth||i.videoWidth:0};});
  const tall=[...document.querySelectorAll('li.item:not([hidden]) .st-m .st-seg .mbox.tall')].filter((m)=>!m.hidden&&m.offsetHeight).map((m)=>{const r=box(m),b=box(m.closest('.st-in'));return {w:Math.round(r.width),h:Math.round(r.height),left:r.left-b.left,right:b.right-r.right};});
  const fans=[...document.querySelectorAll('li.item:not([hidden]) .fan')].map((f)=>{const b=box(f.closest('.st-in')),ps=[...f.querySelectorAll('.p')];
    return {n:ps.length,w:ps[0].offsetWidth,h:ps[0].offsetHeight,out:Math.max(...ps.map((p)=>{const r=box(p);return Math.max(b.left-r.left,r.right-b.right,b.top-r.top,r.bottom-b.bottom)}))};});
  return {channel,tall,fans,wide:document.documentElement.scrollWidth-document.documentElement.clientWidth};
})()`;

interface Sizes {
  channel: { text: string; round: boolean; w: number; h: number; off: number; natural: number }[];
  tall: { w: number; h: number; left: number; right: number }[];
  fans: { n: number; w: number; h: number; out: number }[];
  wide: number;
}

async function large(stage: TalkStage): Promise<void> {
  console.log('\nLarge pictures');
  const hour = 3_600_000;
  const base = Math.floor(Date.now() / (24 * hour)) * 24 * hour - 24 * hour;
  let at = base + 2 * hour;
  for (const [kind, w, h] of [['picture', 1141, 1006], ['picture', 2160, 1512], ['picture', 820, 412], ['round', 900, 900], ['video', 1280, 720]] as const) await stage.channelFile(kind, w, h, (at += hour / 2));
  await stage.picture(BOB, 'Bob', 900, 1600, (at += hour));
  for (const n of [2, 4, 6]) {
    at += hour;
    for (let i = 0; i < n; i++) await stage.picture(n === 4 ? BOB : ADA, n === 4 ? 'Bob' : 'Ada', 900, 1150, at + i * 1000, i === n - 1 ? `${String(n)} of one evening.` : undefined);
  }
  const want: Record<string, [number, number]> = { 'A picture of 1141 by 1006.': [817, 720], 'A picture of 2160 by 1512.': [860, 602], 'A picture of 820 by 412.': [820, 412], 'A round of 900 by 900.': [560, 560], 'A video of 1280 by 720.': [860, 484] };
  const before: Record<number, number> = { 2: 190, 3: 190, 4: 164, 5: 144 };
  for (const [name, view, width, mobile] of [['1440', 'frame', 1440, false], ['1100', 'frame', 1100, false], ['900', 'frame', 900, false], ['390', 'frame', 390, true], ['teaser', 'teaser', 697, false]] as const) {
    const b = await launch({ port: debug++, width, height: 900, mobile, extra: ['--force-prefers-reduced-motion'] });
    await b.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=${view}` }, b.page);
    await until(b, b.page, "document.querySelector('li.item.in')", 20000);
    await sleep(600);
    // Older posts load as one scrolls; the check wants all of them.
    for (let i = 0; view !== 'teaser' && i < 6 && (await b.run<boolean>(b.page, "document.querySelector('#stream-list').dataset.hasMore==='1'")); i++) {
      await b.run(b.page, 'window.cinderellaPager.load()');
      await sleep(900);
    }
    await b.run(b.page, "document.querySelectorAll('img[loading=lazy]').forEach(i=>{i.loading='eager'})");
    await until(b, b.page, "[...document.images].every(i=>i.complete)", 15000);
    await sleep(1200);
    const s = await b.run<Sizes>(b.page, SIZES);
    check(`${name}: nothing is wider than the page`, s.wide <= 0, String(s.wide));
    if (view === 'teaser') {
      // The window of a home page (CCB-S6-055): its own limits, held by verify-window-browser too.
      check('window: a channel picture is at most 600 by 330', s.channel.every((c) => c.w <= 600 && c.h <= 330), JSON.stringify(s.channel));
      check('window: the fans are at most 190 by 242 and inside their bubble', s.fans.length > 0 && s.fans.every((f) => f.w <= 190 && f.h <= 242 && f.out <= 0.5), JSON.stringify(s.fans));
    } else {
      const column = await b.run<number>(b.page, "document.querySelector('li.from-channel .st-ch').getBoundingClientRect().width");
      check(`${name}: all five channel pictures are there`, s.channel.length === 5, String(s.channel.length));
      for (const c of s.channel) {
        const [w, h] = want[c.text] ?? [0, 0];
        const room = Math.min(w, column);
        const highest = mobile ? 560 : h;
        const expect = [Math.round(Math.min(room, (highest * w) / h)), Math.round(Math.min(room, (highest * w) / h) * (h / w))];
        check(`${name}: ${c.text} is shown ${String(expect[0])} by ${String(expect[1])}, on the middle axis`, Math.abs(c.w - (expect[0] ?? 0)) <= 1 && Math.abs(c.h - (expect[1] ?? 0)) <= 1 && Math.abs(c.off) <= 1, `${String(c.w)}x${String(c.h)} off ${c.off.toFixed(2)}`);
        check(`${name}: ${c.text} has enough pixels`, c.natural >= c.w, `${String(c.natural)} for ${String(c.w)}`);
      }
      check(`${name}: a tall picture in a bubble stands in the middle of it, at most ${mobile ? '560' : '720'} high`, s.tall.length > 0 && s.tall.every((t) => Math.abs(t.left - t.right) <= 1 && t.h <= (mobile ? 560 : 720)), JSON.stringify(s.tall));
      check(`${name}: the fans of 2, 3, 4 and 5 are there`, [2, 3, 4, 5].every((n) => s.fans.some((f) => f.n === n)), JSON.stringify(s.fans.map((f) => f.n)));
      check(`${name}: no picture of a fan sticks out of its bubble, turned as it is`, s.fans.every((f) => f.out <= 0.5), JSON.stringify(s.fans));
      if (!mobile) {
        check(`${name}: the fans are clearly larger than before`, s.fans.every((f) => f.w >= (before[f.n] ?? 999) * 1.15), JSON.stringify(s.fans.map((f) => [f.n, f.w])));
        const open: [number, number][] = [];
        for (const n of [2, 3, 4, 5]) {
          await b.run(b.page, `[...document.querySelectorAll('.fan.n${String(n)}')].find(f=>f.offsetHeight).scrollIntoView({block:'center',behavior:'instant'})`);
          await sleep(250);
          const at2 = await b.run<{ x: number; y: number }>(b.page, `(()=>{const r=[...document.querySelectorAll('.fan.n${String(n)} .p')].find(p=>p.offsetHeight).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
          await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at2.x, y: at2.y }, b.page);
          await sleep(1000);
          const opened = await b.run<number>(b.page, `(()=>{const f=[...document.querySelectorAll('.fan.n${String(n)}')].find(f=>f.offsetHeight),b=f.closest('.st-in').getBoundingClientRect();return Math.max(...[...f.querySelectorAll('.p')].map(p=>{const r=p.getBoundingClientRect();return Math.max(b.left-r.left,r.right-b.right,b.top-r.top,r.bottom-b.bottom)}))})()`);
          open.push([n, opened]);
        }
        check(`${name}: nor when they open under the pointer`, open.every(([, out]) => out <= 0.5), JSON.stringify(open));
        await shot(b, `large-fan-${name}`);
      }
    }
    await b.run(b.page, "scrollTo(0,0)");
    check(`${name}: no errors`, b.errors.length === 0, b.errors.join(' | '));
    if (view !== 'teaser') {
      await b.run(b.page, "document.querySelector('li.from-channel .mbox').scrollIntoView({block:'center',behavior:'instant'})");
      await sleep(400);
      await shot(b, `large-${name}`);
    }
    b.close();
  }
}

/* ── her bubble never leaves the portrait (CCB-S6-055) ─────────────────────── */

/** Runs in the page: from now on a sample of the scene every 50 ms. */
const WATCH = String.raw`(()=>{
  window.samples=[];clearInterval(window.watcher);
  const opacity=(e)=>{let o=1;for(;e&&e!==document.documentElement;e=e.parentElement)o*=parseFloat(getComputedStyle(e).opacity);return o;};
  const take=()=>{
    const talk=document.querySelector('.st-now .talk');if(!talk){window.samples.push({gone:true});return;}
    const hers=talk.querySelectorAll(':scope>.st-m.her'),asked=talk.querySelectorAll(':scope>.asked:not(.gone)'),h=hers[0];
    const bub=h&&h.querySelector('.st-in'),ring=document.querySelector('.st-now .ring').getBoundingClientRect(),s=bub&&getComputedStyle(bub);
    const mask=s?(s.maskImage!=='none'?s.maskImage:s.webkitMaskImage):'',at=mask.match(/at calc\(100% - ([\d.]+)px\) calc\(100% - ([\d.]+)px\)/),b=bub&&bub.getBoundingClientRect();
    const face=h&&h.querySelector('.st-med');
    window.samples.push({hers:hers.length,asked:asked.length,opacity:bub?Math.min(opacity(bub),opacity(h)):0,height:b?b.height:0,
      dx:at&&ring.width?(b.right-+at[1])-(ring.left+ring.width/2):null,dy:at&&ring.width?(b.bottom-+at[2])-(ring.top+ring.height/2):null,
      face:face?getComputedStyle(face).display:'none',dots:!!talk.querySelector('.dotty'),text:(h&&h.querySelector('.body')||{}).textContent||''});
  };
  take();window.watcher=setInterval(take,50);
})()`;
interface Sample { gone?: boolean; hers: number; asked: number; opacity: number; height: number; dx: number | null; dy: number | null; face: string; dots: boolean; text: string }

async function scene(stage: TalkStage): Promise<void> {
  console.log('\nHer bubble never leaves the portrait');
  const long = 'The tower clock strikes and the whole ballroom looks up at once, because nobody wants to be the first to leave. '.repeat(3);
  let turn = 0;
  for (const [name, width, mobile] of [['1440', 1440, false], ['390', 390, true]] as const) {
    const who = `member-scene-${String(width).padEnd(8, '0')}-000000`;
    const b = await launch({ port: debug++, width, height: 900, mobile });
    await b.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=frame` }, b.page);
    await until(b, b.page, "document.querySelector('.talk .st-m.her')&&document.querySelector('li.item.in')", 20000);
    await sleep(3500);
    const change = async (what: string, run: () => Promise<unknown>, done: string, ms = 9000): Promise<Sample[]> => {
      await b.run(b.page, WATCH);
      await run();
      // The answer of the live check may be five seconds old, so it is asked again.
      let came = false;
      for (let left = ms; !came && left > 0; left -= 5600) {
        await wake(b, b.page);
        came = await until(b, b.page, done, 5600);
      }
      await sleep(1200);
      const samples = await b.run<Sample[]>(b.page, '(clearInterval(window.watcher),window.samples)');
      check(`${name}, ${what}: it happens`, came && samples.length > 20, `${String(samples.length)} samples`);
      const bad = samples.filter((x) => x.gone || x.hers !== 1 || x.asked !== 1);
      check(`${name}, ${what}: in every sample one question and one bubble of hers`, bad.length === 0, `${String(bad.length)} of ${String(samples.length)}: ${JSON.stringify(bad[0])}`);
      const faint = samples.filter((x) => x.opacity < 0.999);
      check(`${name}, ${what}: her bubble is never anything but opaque`, faint.length === 0, `${String(faint.length)}: ${String(faint[0]?.opacity)}`);
      if (mobile) check(`${name}, ${what}: and keeps her small picture`, samples.every((x) => x.face !== 'none'), String(samples.filter((x) => x.face === 'none').length));
      else {
        const off = samples.filter((x) => x.dx === null || x.dy === null || Math.abs(x.dx) > 0.5 || Math.abs(x.dy) > 0.5);
        console.log(`      the opening drifted at most ${Math.max(...samples.map((x) => Math.hypot(x.dx ?? 99, x.dy ?? 99))).toFixed(2)} px over ${String(samples.length)} samples`);
        check(`${name}, ${what}: the opening stays around the portrait, also while the height changes`, off.length === 0, `${String(off.length)}: ${JSON.stringify(off[0])}`);
      }
      return samples;
    };
    let q = await stage.ask(who, 'Cleo', 'And what happens after that?');
    turn++;
    const first = await change('a long answer comes', () => stage.say(`Turn ${String(turn)}. ${long}`, q), `/Turn ${String(turn)}\\./.test(document.querySelector('.talk .her .body')?.textContent||'')&&!document.querySelector('.talk .dotty')`);
    check(`${name}: between the two there are the dots, and the bubble draws together to them`, first.some((x) => x.dots) && Math.min(...first.map((x) => x.height)) < Math.max(...first.map((x) => x.height)) - 40);
    q = await stage.ask(who, 'Cleo', 'Shorter, please.');
    turn++;
    await change('a short one after it', () => stage.say(`Turn ${String(turn)}. No.`, q), `/Turn ${String(turn)}\\./.test(document.querySelector('.talk .her .body')?.textContent||'')&&!document.querySelector('.talk .dotty')`);
    const withdrawn = turn;
    const gone = await change('its asker takes consent back', () => recordOptOut(stage.db, who, new Date().toISOString()), `!/Turn ${String(withdrawn)}\\./.test(document.querySelector('.talk')?.textContent||'x')&&!document.querySelector('.talk .dotty')&&!/Cleo/.test(document.querySelector('.talk').textContent)`, 30000);
    // Once a word of it has gone, none comes back.
    const last = gone.map((x) => x.text).join('\n');
    const at = gone.findIndex((x) => !new RegExp(`Turn ${String(withdrawn)}\\.`).test(x.text));
    check(`${name}: the withdrawn words leave at once and stay gone`, at >= 0 && gone.slice(at).every((x) => !new RegExp(`Turn ${String(withdrawn)}\\.`).test(x.text)), last.slice(0, 120));
    check(`${name}: no errors`, b.errors.filter((e) => !/404 .*part=audio$/.test(e)).length === 0, b.errors.join(' | '));
    b.close();
  }
  const r = await launch({ port: debug++, width: 1440, height: 900, extra: ['--force-prefers-reduced-motion'] });
  await r.send('Page.navigate', { url: `${origin}/embed/${stage.talk}?view=frame` }, r.page);
  await until(r, r.page, "document.querySelector('.talk .st-m.her')&&document.querySelector('li.item.in')", 20000);
  await sleep(1500);
  await r.run(r.page, WATCH);
  const q = await stage.ask(BOB, 'Bob', 'Without any movement?');
  await stage.say('At once.', q);
  await wake(r, r.page);
  check('with reduced motion the new answer is there', await until(r, r.page, "/At once/.test(document.querySelector('.talk .her .body')?.textContent||'')", 9000));
  const still = await r.run<Sample[]>(r.page, '(clearInterval(window.watcher),window.samples)');
  check('and was exchanged at once, without dots or an empty moment', still.every((x) => !x.dots && x.hers === 1 && x.asked === 1 && x.text !== ''), JSON.stringify(still.find((x) => x.dots || x.hers !== 1 || x.text === '')));
  r.close();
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
  // A frame of another origin learns a moment later where it lies. A click before that is lost, on any
  // code (seen on the one before CCB-S6-056 too), so the mouse has to have arrived first.
  const over = `document.querySelector(${JSON.stringify(selector)}).matches(':hover')`;
  for (let i = 0; i < 30; i++) {
    const q = await place(b, f, selector);
    await b.mouse('mouseMoved', q.x + (i % 2), q.y);
    await sleep(60);
    if (!(await b.run<boolean>(f, over))) continue;
    await b.click(q.x, q.y);
    return;
  }
  throw new Error(`The mouse never reached ${selector}.`);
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

  // What a choice brings has arrived when the page says so, however long the server took.
  const paged = (): Promise<unknown> => look("window.paged=false;document.addEventListener('cinderella:page',()=>{window.paged=true},{once:true})");
  const came = async (): Promise<void> => {
    await until(b, f, 'window.paged', 12000);
    await sleep(900);
  };
  const kind = async (k: string): Promise<void> => {
    await paged();
    await look("document.querySelector('#kind .box').click()");
    await look(`document.querySelector('#kind [data-o="${k}"]').click()`);
    await came();
  };
  await kind('text');
  check('only text: her song leaves, and the question it answered is still there', (await look(`!document.getElementById('msg-${String(stage.posts.song)}')&&[...document.querySelectorAll('li.item:not([hidden]) .own .body')].some(x=>x.textContent==='Play something slow.')`)) === true);
  await kind('image');
  check('only pictures: those sent together are a fan here too', (await look("document.querySelectorAll('.fan .p').length===3&&!document.querySelector('.from-bot')")) === true);
  await kind('');
  check('everything again: each question once, above its answer', (await look("(()=>{const t=[...document.querySelectorAll('li.item:not([hidden]) .body')].map(x=>x.textContent);return t.filter(x=>x==='Play something slow.').length})()")) === 1);

  await b.run(b.page, 'scrollTo(0,0)');
  await sleep(200);
  await paged();
  await press(b, f, '#bars a:nth-child(59)');
  await came();
  check('a bar shows its day, and says it', (await until(b, f, "/since=/.test(location.search)&&/, \\d+ posts$/.test(document.getElementById('hint').textContent)")) && (await look("new Set([...document.querySelectorAll('li.item:not(.gone)')].map(l=>l.dataset.day)).size===1")) === true);
  check('the number it says is the number that came', (await look("document.getElementById('hint').textContent.endsWith(document.querySelector('#bars [aria-current]').dataset.n+' posts')")) === true, String(await look("document.getElementById('hint').textContent+' / '+document.querySelector('#bars [aria-current]').dataset.n")));
  await paged();
  await press(b, f, '#alld');
  await came();
  check('"Show all days" leads back', await until(b, f, "!/since=/.test(location.search)&&!document.getElementById('stage').hidden"));
  await sleep(700);
  await look("document.querySelector('#bars a[tabindex=\"0\"]').focus({preventScroll:true})");
  for (const k of ['ArrowLeft', 'ArrowLeft']) await b.key(k, k, 37);
  check('with the keyboard: one stop, the arrows go from day to day', (await look("document.activeElement.dataset.day===document.querySelectorAll('#bars a')[56].dataset.day&&document.querySelectorAll('#bars a[tabindex=\"0\"]').length===1")) === true, String(await look('document.activeElement.outerHTML')).slice(0, 160));
  check('and the day that has the focus says itself', (await look("document.querySelector('.tip').classList.contains('on')&&/post/.test(document.querySelector('.tip').textContent)")) === true);
  await b.key('Enter', 'Enter', 13);
  await b.send('Input.dispatchKeyEvent', { type: 'char', text: '\r' }, b.page);
  check('Enter picks it', await until(b, f, '/since=/.test(location.search)'));
  await paged();
  await look("document.getElementById('alld').click()");
  await came();
  await until(b, f, "document.querySelector('li.item:not([hidden]) .st-seg .fan .p')", 9000);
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
  console.log('\nNo motion, no scripts');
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
  check('without scripts: posts, a form, the days as links, and the buttons in reach', (await n.run(n.page, "getComputedStyle(document.querySelector('form.filters')).display!=='none'&&getComputedStyle(document.querySelector('.st-bar')).display==='none'&&[...document.querySelectorAll('li.item')].every(x=>x.hidden?!!document.querySelector('[data-of=\"'+x.id.slice(4)+'\"]:not([hidden])'):x.getClientRects().length>0&&getComputedStyle(x).opacity==='1')&&getComputedStyle(document.querySelector('.own .acts')).opacity==='1'&&document.querySelectorAll('#bars a[href]').length===60")) === true);
  await shot(n, 'no-scripts');
  n.close();
}

async function main(): Promise<void> {
  const server = await website();
  for (const [name, part] of [['measure', measure], ['order', order], ['dock', dock], ['signs', signs], ['large', large], ['scene', scene], ['choose', choose], ['arrive', arrive], ['listen', listen], ['quiet', quiet]] as const) {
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
