/**
 * The full view in a real browser (CCB-S6-025, D-286). The companion of `verify:full-view`,
 * for what only a browser can decide.
 *
 * The real server, real pictures and real videos with sound, and the stream FRAMED IN A HOST
 * PAGE OF ANOTHER ORIGIN that implements the host's half of the contract
 * (`scripts/lib/full-view-host.ts`). What is proven:
 *
 *   - every message, in both directions, is exactly the contract's shape, and they come in
 *     the contract's order;
 *   - a message from a document that is not the parent does nothing, and neither does one
 *     from the parent with a bad token, a missing number or an address in it, each beside
 *     the well-formed message that does work;
 *   - each of the five ways of closing sends Where, then Closing, then Closed, and a press
 *     during the way back turns it round;
 *   - the row's picture gives way and comes back, with the focus;
 *   - no label on a picture served as it came;
 *   - one sound at a time across the two documents;
 *   - a waiting view changes not one pixel of a light or a dark host page;
 *   - a host that never answers, the stream by itself, the view by itself, reduced motion;
 *   - after all of it: no cookie and nothing in any storage, in any of the documents.
 *
 * NOT in the offline set: it needs a Chrome on the machine (CHROME_PATH), Node 22 or later
 * and ffmpeg for the two test videos. It cannot judge what the view LOOKS like or how it
 * moves; that is seen by looking.
 *
 *   npx tsx scripts/verify-full-view-browser.ts
 */

import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildStage } from './lib/full-view-stage.js';
import { serveHost } from './lib/full-view-host.js';
import { findChrome, launch, sleep, type Browser } from './lib/chrome.js';
import { viewToken } from '../src/web/front/full-view.js';
import { tempDir } from './lib/temp.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

interface Logged {
  from?: 'stream' | 'view';
  to?: 'stream' | 'view';
  data: Record<string, unknown>;
}

/** The contract, as data: who sends what, and the exact shape. */
const CONTRACT: Record<string, { way: string; shape: 'true' | 'item' | 'rect' | 'rect-or-null' }> = {
  cinderellaEmbedLightboxWarm: { way: 'from stream', shape: 'true' },
  cinderellaEmbedLightbox: { way: 'from stream', shape: 'rect' },
  cinderellaEmbedLightboxAt: { way: 'from stream', shape: 'rect-or-null' },
  cinderellaEmbedLightboxOpened: { way: 'to stream', shape: 'true' },
  cinderellaEmbedLightboxShown: { way: 'to stream', shape: 'item' },
  cinderellaEmbedLightboxWhere: { way: 'to stream', shape: 'item' },
  cinderellaEmbedLightboxClosed: { way: 'to stream', shape: 'item' },
  cinderellaLightboxReady: { way: 'from view', shape: 'true' },
  cinderellaLightboxShown: { way: 'from view', shape: 'item' },
  cinderellaLightboxWhere: { way: 'from view', shape: 'item' },
  cinderellaLightboxClosing: { way: 'from view', shape: 'item' },
  cinderellaLightboxClosed: { way: 'from view', shape: 'item' },
  cinderellaLightboxShow: { way: 'to view', shape: 'rect' },
  cinderellaLightboxAt: { way: 'to view', shape: 'rect-or-null' },
  cinderellaLightboxClose: { way: 'to view', shape: 'true' },
};
const TOKEN = /^[A-Za-z0-9_-]{1,64}$/;
const keysAre = (o: unknown, keys: string[]): o is Record<string, unknown> =>
  typeof o === 'object' && o !== null && !Array.isArray(o) && Object.keys(o).sort().join() === [...keys].sort().join();
const rectOk = (r: unknown): boolean =>
  keysAre(r, ['x', 'y', 'w', 'h']) && ['x', 'y', 'w', 'h'].every((k) => typeof r[k] === 'number' && Number.isFinite(r[k]));
/** Why a logged message is not the contract's, or '' when it is. */
function wrong(m: Logged): string {
  const names = Object.keys(m.data);
  const name = names[0] ?? '';
  // The stream's older messages (its height, that it is ready) are not this contract's.
  if (name === 'cinderellaEmbedReady' || name === 'cinderellaEmbedHeight') return '';
  const c = CONTRACT[name];
  if (names.length !== 1 || !c) return `not in the contract: ${names.join()}`;
  const way = m.from ? `from ${m.from}` : `to ${m.to ?? ''}`;
  if (way !== c.way) return `${name} went ${way}`;
  const v = m.data[name];
  if (c.shape === 'true') return v === true ? '' : `${name} is not true`;
  if (c.shape === 'item') return keysAre(v, ['item']) && typeof v['item'] === 'string' && TOKEN.test(v['item']) ? '' : `${name} is not { item }`;
  if (!keysAre(v, ['item', 'rect']) || typeof v['item'] !== 'string' || !TOKEN.test(v['item'])) return `${name} is not { item, rect }`;
  if (v['rect'] === null) return c.shape === 'rect-or-null' ? '' : `${name} has no rect`;
  return rectOk(v['rect']) ? '' : `${name}: rect is not four finite numbers`;
}
const short = (m: Logged): string => `${m.from ? `${m.from}>` : `>${m.to ?? ''}`}${Object.keys(m.data)[0]?.replace('cinderella', '') ?? ''}`;

async function main(): Promise<void> {
  if (findChrome() === null) {
    console.error('No Chrome found: set CHROME_PATH. This check was NOT run.');
    process.exit(2);
  }
  console.log('Building the stage (two real videos are encoded; a few seconds) ...');
  // The server has to know its own address before it listens: a port is taken first.
  const probe = await serveHost(0, 'http://127.0.0.1/');
  const streamPort = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
  const STREAM = `http://127.0.0.1:${String(streamPort)}`;
  const stage = await buildStage({ origin: STREAM, realVideo: true });
  await stage.app.listen({ port: streamPort, host: '127.0.0.1' });
  const hostServer = await serveHost(0, `${STREAM}/embed/${stage.open}`);
  // `localhost` against `127.0.0.1`, and another port: another origin twice over.
  const HOST = `http://localhost:${String((hostServer.address() as AddressInfo).port)}`;
  const tok = (name: keyof typeof stage.ids): string => viewToken(stage.ids[name]);
  // Gone with the run, unless somebody names a folder to keep them in.
  const shots = process.env['FULL_VIEW_SHOTS'] ?? tempDir('cinderella-fullview-shots-');
  let port = 9400 + Math.floor(Math.random() * 300);
  const allErrors: string[] = [];

  /** A host page with the stream framed in it, and the things a visitor does. */
  async function visit(path: string, o: { width?: number; height?: number; mobile?: boolean; extra?: string[] } = {}) {
    const width = o.width ?? 1280;
    const height = o.height ?? 800;
    const b: Browser = await launch({ port: port++, width, height, ...(o.mobile ? { mobile: true } : {}), ...(o.extra ? { extra: o.extra } : {}) });
    await b.send('Page.navigate', { url: HOST + path }, b.page);
    const stream = await b.frame((u) => u.includes('view=frame'));
    for (let i = 0; i < 60; i++) {
      if (await b.run<boolean>(stream, `!!window.cinderellaStream&&document.querySelectorAll('[data-view]').length>0`).catch(() => false)) break;
      await sleep(100);
    }
    await sleep(600);
    const rowAt = async (t: string) => {
      const r = JSON.parse(await b.run<string>(stream, `(function(){var e=document.querySelector('[data-view="${t}"]');var m=e.closest('.mbox')||e;var r=m.getBoundingClientRect();return JSON.stringify({x:r.left,y:r.top,w:r.width,h:r.height});})()`)) as { x: number; y: number; w: number; h: number };
      const f = JSON.parse(await b.run<string>(b.page, `(function(){var r=document.getElementById('cinderella-stream').getBoundingClientRect();return JSON.stringify({x:r.left,y:r.top,sy:scrollY});})()`)) as { x: number; y: number; sy: number };
      return { inFrame: r, x: f.x + r.x + r.w / 2, y: f.y + r.y + r.h / 2, sy: f.sy };
    };
    const bring = async (t: string) => {
      const p = await rowAt(t);
      await b.run(b.page, `scrollTo(0, ${String(Math.max(0, p.sy + p.y - height / 2))})`);
      // A row that has just come on screen fades and slides into place (CCB-S6-007): wait
      // until it has arrived, or the place measured here is not the place pressed.
      for (let i = 0; i < 50; i++) {
        await sleep(100);
        const arrived = await b.run<boolean>(stream, `(function(){var e=document.querySelector('[data-view="${t}"]');var c=getComputedStyle(e.closest('.item')||e);return c.transform==='none'&&c.opacity==='1'})()`);
        if (arrived) break;
      }
      await sleep(150);
      return rowAt(t);
    };
    const press = (x: number, y: number): Promise<void> => (o.mobile ? b.tap(x, y) : b.click(x, y));
    let viewSession: string | null = null;
    const view = async (): Promise<string> => (viewSession ??= await b.frame((u) => u.includes('view=lightbox')));
    const vrun = async <T>(e: string): Promise<T> => b.run<T>(await view(), e);
    const log = async (): Promise<Logged[]> => JSON.parse(await b.run<string>(b.page, 'JSON.stringify(window.fullViewLog)')) as Logged[];
    const isOpen = async (): Promise<boolean> => vrun<boolean>(`!document.getElementById('lb').hidden`);
    const settled = async (): Promise<boolean> => vrun<boolean>(`document.getElementById('lb').classList.contains('ready')`);
    const until = async (what: () => Promise<boolean>, ms = 6000): Promise<boolean> => {
      for (let waited = 0; waited < ms; waited += 100) {
        if (await what().catch(() => false)) return true;
        await sleep(100);
      }
      return false;
    };
    const open = async (t: string): Promise<boolean> => {
      const p = await bring(t);
      await press(p.x, p.y);
      return until(settled);
    };
    const closed = (): Promise<boolean> => until(async () => !(await isOpen()));
    const row = async (t: string) =>
      JSON.parse(
        await b.run<string>(stream, `(function(){var e=document.querySelector('[data-view="${t}"]');var m=e.closest('.mbox')||e;var r=m.getBoundingClientRect();var a=document.activeElement;return JSON.stringify({hidden:getComputedStyle(m).visibility==='hidden',w:Math.round(r.width),h:Math.round(r.height),focus:!!a&&(a===e||m.contains(a))})})()`),
      ) as { hidden: boolean; w: number; h: number; focus: boolean };
    const done = (): void => {
      allErrors.push(...b.errors);
      b.close();
    };
    return { b, stream, width, height, rowAt, bring, press, view, vrun, log, open, closed, isOpen, settled, until, row, done };
  }

  /* ══ 1. Opening ═══════════════════════════════════════════════════════════ */

  console.log('\n1. Opening, framed in a host page of another origin');
  const s = await visit('/dark');
  const { b } = s;
  check('the host page and the stream are of different origins', new URL(HOST).origin !== new URL(STREAM).origin);
  const before = await s.bring(tok('portrait'));
  const size0 = await s.row(tok('portrait'));
  await s.press(before.x, before.y);
  check('the view opens and settles', await s.until(s.settled));
  let log = await s.log();
  const mine = log.filter((m) => !('cinderellaEmbedReady' in m.data) && !('cinderellaEmbedHeight' in m.data));
  // The view is loaded on the first press and says Ready when it is: before or after the
  // click that opens, whichever comes first. Everything else has one order.
  const order = mine.map(short);
  const readyAt = order.indexOf('view>LightboxReady');
  check(
    'in the contract\'s order: Warm, the opening, Opened at once, Show, Shown, Shown passed on',
    order.filter((m) => m !== 'view>LightboxReady').join(' ') ===
      'stream>EmbedLightboxWarm stream>EmbedLightbox >streamEmbedLightboxOpened >viewLightboxShow view>LightboxShown >streamEmbedLightboxShown',
    order.join(' '),
  );
  check(
    'the view said Ready once, after Warm and before it was told to show anything',
    order.filter((m) => m === 'view>LightboxReady').length === 1 && readyAt > 0 && readyAt < order.indexOf('>viewLightboxShow'),
    order.join(' '),
  );
  const find = (name: string): unknown => mine.find((m) => name in m.data)?.data[name];
  const sent = find('cinderellaEmbedLightbox') as { item: string; rect: { x: number; y: number; w: number; h: number } };
  check('the opening names the item', sent.item === tok('portrait'));
  check(
    'its rect is the row picture\'s place in the stream frame\'s own viewport',
    Math.abs(sent.rect.x - before.inFrame.x) < 1.5 && Math.abs(sent.rect.y - before.inFrame.y) < 1.5 && Math.abs(sent.rect.w - before.inFrame.w) < 1.5 && Math.abs(sent.rect.h - before.inFrame.h) < 1.5,
    `${JSON.stringify(sent.rect)} / ${JSON.stringify(before.inFrame)}`,
  );
  const shown = find('cinderellaLightboxShow') as { rect: { x: number; y: number } };
  const frameAt = JSON.parse(await b.run<string>(b.page, `(function(){var r=document.getElementById('cinderella-stream').getBoundingClientRect();return JSON.stringify({x:r.left,y:r.top})})()`)) as { x: number; y: number };
  check('the host passes it on in screen coordinates', Math.abs(shown.rect.x - (frameAt.x + sent.rect.x)) < 1.5 && Math.abs(shown.rect.y - (frameAt.y + sent.rect.y)) < 1.5);
  const away = await s.row(tok('portrait'));
  check('the row picture gives way and keeps its space', away.hidden && away.w === size0.w && away.h === size0.h);
  check('CONTROL: it was there before', !size0.hidden);
  // The size is known once the picture itself is decoded, which the flight does not wait for.
  for (let i = 0; i < 40 && !(await s.vrun<boolean>(`(function(){var d=document.getElementById('lbDims');return !!d&&!d.hidden})()`)); i++) await sleep(100);
  const dialog = JSON.parse(await s.vrun<string>(`(function(){var l=document.getElementById('lb');return JSON.stringify({role:l.getAttribute('role'),label:l.getAttribute('aria-label'),modal:l.getAttribute('aria-modal'),chips:[].map.call(document.querySelectorAll('#lbChips .lb-chip'),function(c){return c.textContent}),tip:(document.querySelector('#lbChips .lb-tip')||{}).textContent,fits:(function(){var r=document.getElementById('lbFrame').getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()})})()`)) as { role: string; label: string; modal: string; chips: string[]; tip: string; fits: boolean };
  check('it is a dialog named by the picture', dialog.role === 'dialog' && dialog.modal === 'true' && dialog.label.length > 0);
  check('the picture is whole on the screen', dialog.fits);
  check('a cleaned picture says "Metadata removed", with the briefing\'s sentence', dialog.chips.some((c) => c.startsWith('Metadata removed')) && dialog.tip === 'Location, camera and other hidden file details were removed before this was published.', dialog.chips.join(' | '));
  check('pixel size and format stand beside it', dialog.chips.includes('1100 \u00d7 1500') && dialog.chips.includes('JPEG'), dialog.chips.join(' | '));

  /* ══ 2. Closing ═══════════════════════════════════════════════════════════ */

  console.log('\n2. Every way of closing');
  const CLOSE = 'view>LightboxWhere >streamEmbedLightboxWhere stream>EmbedLightboxAt >viewLightboxAt view>LightboxClosing view>LightboxClosed >streamEmbedLightboxClosed';
  const cx = s.width / 2;
  const cy = s.height / 2;
  const ways: [string, () => Promise<void>][] = [
    ['one more click on the picture', () => s.press(cx, cy)],
    ['Escape', () => b.key('Escape', 'Escape', 27)],
    ['the dark area', () => s.press(24, cy)],
    [
      'the close control',
      async () => {
        await b.mouse('mouseMoved', cx, cy - 40);
        const c = JSON.parse(await s.vrun<string>(`(function(){var r=document.getElementById('lbClose').getBoundingClientRect();return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2})})()`)) as { x: number; y: number };
        await s.press(c.x, c.y);
      },
    ],
    [
      'a pull downwards',
      async () => {
        await b.mouse('mouseMoved', cx, cy);
        await b.mouse('mousePressed', cx, cy);
        for (let i = 1; i <= 10; i++) {
          await b.mouse('mouseMoved', cx + i * 2, cy + i * 16, true);
          await sleep(16);
        }
        await b.mouse('mouseReleased', cx + 20, cy + 160);
      },
    ],
  ];
  for (const [name, act] of ways) {
    if (!(await s.isOpen())) await s.open(tok('portrait'));
    const from = (await s.log()).length;
    await act();
    const gone = await s.closed();
    await sleep(250);
    const these = (await s.log()).slice(from);
    check(`${name}: Where, the answer, Closing, then Closed`, gone && these.map(short).join(' ') === CLOSE, these.map(short).join(' '));
    const at = these[2]?.data['cinderellaEmbedLightboxAt'] as { rect: unknown } | undefined;
    check(`${name}: the stream said where the row picture is`, at !== undefined && rectOk(at.rect));
    const back = await s.row(tok('portrait'));
    check(`${name}: the row picture is back, with the focus`, !back.hidden && back.focus);
  }
  await s.open(tok('portrait'));
  let from = (await s.log()).length;
  await b.mouse('mouseMoved', cx, cy);
  await b.mouse('mousePressed', cx, cy);
  for (let i = 1; i <= 5; i++) {
    await b.mouse('mouseMoved', cx, cy + i * 8, true);
    await sleep(70);
  }
  await sleep(250);
  await b.mouse('mouseReleased', cx, cy + 40);
  await sleep(700);
  check('a short, slow pull returns: nothing is sent and it stays open', (await s.isOpen()) && (await s.log()).length === from);
  from = (await s.log()).length;
  await s.press(cx, cy);
  await s.until(async () => (await s.log()).slice(from).some((m) => 'cinderellaLightboxClosing' in m.data), 2000);
  await s.press(cx, cy);
  await sleep(1500);
  const turned = (await s.log()).slice(from).map(short);
  check('a press during the way back turns it round: Closing, and no Closed', (await s.isOpen()) && turned.includes('view>LightboxClosing') && !turned.includes('view>LightboxClosed'), turned.join(' '));
  check('and it settles open again, the row picture still away', (await s.until(s.settled)) && (await s.row(tok('portrait'))).hidden);

  /* ══ 3. Previous and Next ═════════════════════════════════════════════════ */

  console.log('\n3. Previous and Next');
  const arrows = async (): Promise<string> => s.vrun<string>(`(document.getElementById('lbPrev').hidden?'':'prev ')+(document.getElementById('lbNext').hidden?'':'next')`);
  check('at the oldest picture there is no Next arrow, and it does not wrap', (await arrows()).trim() === 'prev');
  from = (await s.log()).length;
  await b.key('ArrowRight', 'ArrowRight', 39);
  await sleep(700);
  check('Next at the end does nothing', (await s.log()).length === from);
  await b.key('ArrowLeft', 'ArrowLeft', 37);
  await sleep(1200);
  const moved = (await s.log()).slice(from);
  check('Previous: Shown again for the new item, passed on', moved.map(short).join(' ') === 'view>LightboxShown >streamEmbedLightboxShown' && (moved[0]?.data['cinderellaLightboxShown'] as { item: string }).item === tok('wide'), moved.map(short).join(' '));
  check('the stream shows the earlier row picture again and hides the new one', !(await s.row(tok('portrait'))).hidden && (await s.row(tok('wide'))).hidden);
  check('both arrows now', (await arrows()).trim() === 'prev next');
  from = (await s.log()).length;
  await b.key('Escape', 'Escape', 27);
  await s.closed();
  await sleep(250);
  const elsewhere = (await s.log()).slice(from);
  check('closing on another item names that item throughout', elsewhere.every((m) => JSON.stringify(m.data).includes(`"${tok('wide')}"`)) && elsewhere.map(short).join(' ') === CLOSE, elsewhere.map(short).join(' '));
  check('and the focus is on that row picture', (await s.row(tok('wide'))).focus);

  /* ══ 4. Who may speak ═════════════════════════════════════════════════════ */

  console.log('\n4. Only the parent is listened to, and only in these shapes');
  const view = await s.view();
  const viewIndex = await b.run<number>(s.stream, `(function(){for(var i=0;i<parent.frames.length;i++){try{if(parent.frames[i].document.getElementById('lb'))return i;}catch(e){}}return -1})()`);
  check('the stream frame can reach the view frame directly (same origin), so this is a real sender', viewIndex >= 0);
  const place = `{x:100,y:100,w:200,h:200}`;
  await b.run(s.stream, `parent.frames[${String(viewIndex)}].postMessage({cinderellaLightboxShow:{item:'${tok('portrait')}',rect:${place}}},'*')`);
  await sleep(500);
  check('Show from the stream frame, which is not the view\'s parent: nothing', !(await s.isOpen()));
  await b.run(view, `(function(){for(var i=0;i<parent.frames.length;i++){if(parent.frames[i]!==window)parent.frames[i].postMessage({cinderellaEmbedLightboxShown:{item:'${tok('portrait')}'}},'*');}})()`);
  await sleep(400);
  check('Shown from the view frame, which is not the stream\'s parent: nothing', !(await s.row(tok('portrait'))).hidden);
  const toStream = (m: string): Promise<unknown> => b.run(b.page, `document.getElementById('cinderella-stream').contentWindow.postMessage(${m},'*')`);
  const toView = (m: string): Promise<unknown> => b.run(b.page, `document.getElementById('cinderella-view').contentWindow.postMessage(${m},'*')`);
  await toStream(`{cinderellaEmbedLightboxShown:{item:'${tok('portrait')}'}}`);
  await sleep(400);
  check('CONTROL: the same Shown from the parent hides the row picture', (await s.row(tok('portrait'))).hidden);
  await toStream(`{cinderellaEmbedLightboxClosed:{item:'${tok('portrait')}'}}`);
  await sleep(400);
  const badToStream: [string, string][] = [
    ['an extra address-like field', `{cinderellaEmbedLightboxShown:{item:'${tok('portrait')}',src:'https://evil.example/x'}}`],
    ['a bad token', `{cinderellaEmbedLightboxShown:{item:'../${tok('portrait')}'}}`],
    ['a second key', `{cinderellaEmbedLightboxShown:{item:'${tok('portrait')}'},x:1}`],
  ];
  for (const [name, m] of badToStream) {
    await toStream(m);
    await sleep(300);
    check(`to the stream, ${name}: nothing`, !(await s.row(tok('portrait'))).hidden);
  }
  const badToView: [string, string][] = [
    ['a bad token', `{cinderellaLightboxShow:{item:'m2/../x',rect:${place}}}`],
    ['a missing number', `{cinderellaLightboxShow:{item:'${tok('portrait')}',rect:{x:100,y:100,w:200}}}`],
    ['a number as text', `{cinderellaLightboxShow:{item:'${tok('portrait')}',rect:{x:100,y:100,w:200,h:'200'}}}`],
    ['an extra address-like field', `{cinderellaLightboxShow:{item:'${tok('portrait')}',rect:${place},url:'https://evil.example/x.jpg'}}`],
    ['an address inside the rect', `{cinderellaLightboxShow:{item:'${tok('portrait')}',rect:{x:100,y:100,w:200,h:200,href:'//evil.example'}}}`],
    ['markup for a token', `{cinderellaLightboxShow:{item:'<img src=x onerror=alert(1)>',rect:${place}}}`],
  ];
  for (const [name, m] of badToView) {
    await toView(m);
    await sleep(350);
    check(`to the view, ${name}: nothing`, !(await s.isOpen()));
  }
  const requests = await s.vrun<string>(`performance.getEntriesByType('resource').map(function(e){return e.name}).filter(function(n){return n.indexOf(location.origin)!==0}).join(' ')`);
  check('the view asked no other origin for anything', requests === '', requests);
  await b.run(b.page, `document.getElementById('cinderella-view').classList.add('on')`);
  await toView(`{cinderellaLightboxShow:{item:'${tok('portrait')}',rect:${place}}}`);
  check('CONTROL: the well-formed Show from the parent opens it', await s.until(s.settled));
  await toView(`{cinderellaLightboxClose:true}`);
  check('Close from the host (the browser\'s Back, or Escape on the host page) closes it the ordinary way', await s.closed());
  await sleep(200);
  await b.run(b.page, `document.getElementById('cinderella-view').classList.remove('on')`);
  from = (await s.log()).length;
  await toView(`{cinderellaLightboxShow:{item:'${tok('silent')}',rect:${place}}}`);
  await sleep(1500);
  const refused = (await s.log()).slice(from).filter((m) => m.from === 'view').map(short).join(' ');
  check('a token of a post that is not public shows nothing and reports itself closed', !(await s.isOpen()) && refused === 'view>LightboxClosing view>LightboxClosed', refused);

  /* ══ 5. What is labelled, and videos ══════════════════════════════════════ */

  console.log('\n5. Labels and videos');
  const chips = (): Promise<string> => s.vrun<string>(`[].map.call(document.querySelectorAll('#lbChips .lb-chip'),function(c){return c.textContent}).join(' | ')`);
  await s.open(tok('uncleaned'));
  check('a served picture says "Metadata removed" and its kind', (await chips()).includes('Metadata removed') && (await chips()).includes('JPEG'), await chips());
  await b.key('Escape', 'Escape', 27);
  await s.closed();
  const video = (): Promise<{ paused: boolean; muted: boolean; t: number; w: number; soundOff: boolean; controls: boolean }> =>
    s.vrun<string>(`(function(){var v=document.querySelector('#lbMedia video');return JSON.stringify(v?{paused:v.paused,muted:v.muted,t:v.currentTime,w:v.videoWidth,soundOff:document.getElementById('lbSound').classList.contains('off'),controls:v.controls}:{paused:true,muted:true,t:-1,w:0,soundOff:true,controls:false})})()`).then((j) => JSON.parse(j) as never);
  const rowVideo = await b.run<string>(s.stream, `(function(){var v=document.querySelector('video[data-view="${tok('upright')}"]');var p=v.parentNode.querySelector('button.vplay');return JSON.stringify({controls:v.controls,mark:!!p&&!!p.querySelector('.video-play-icon'),poster:!!v.getAttribute('poster')})})()`);
  check('in the row a video shows its preview with the play mark, not its own controls', rowVideo === '{"controls":false,"mark":true,"poster":true}', rowVideo);
  await s.open(tok('upright'));
  check('a press opens the full view and it plays at once', await s.until(async () => (await video()).t > 0.3 && !(await video()).paused, 8000));
  const playing = await video();
  check('with sound, the browser allowing it', !playing.muted, 'it plays muted here');
  check('the sound control shows which', playing.soundOff === playing.muted);
  check('with its own controls in the view, not the browser\'s', !playing.controls && playing.w === 720);
  check('a video says "Metadata removed" too, its public file being the cleaned copy (D-288)', (await chips()).includes('Metadata removed') && (await chips()).includes('MP4'), await chips());
  await s.press(cx, cy);
  check('one more click on a video closes it too', await s.closed());

  console.log('   one sound at a time, across the two documents:');
  const rowPlays = (t: string): Promise<boolean> => b.run<boolean>(s.stream, `!document.querySelector('video[data-view="${t}"]').paused`);
  await b.send('Runtime.evaluate', { expression: `document.querySelector('video[data-view="${tok('video')}"]').play().then(function(){return true},function(){return false})`, awaitPromise: true, userGesture: true }, s.stream);
  check('CONTROL: a video is made to sound in the stream', await s.until(() => rowPlays(tok('video'))));
  await s.open(tok('upright'));
  await s.until(async () => !(await video()).paused);
  check('a video starting with sound in the view silences the stream', await s.until(async () => !(await rowPlays(tok('video')))));
  await b.send('Runtime.evaluate', { expression: `document.querySelector('video[data-view="${tok('video')}"]').play().then(function(){return true},function(){return false})`, awaitPromise: true, userGesture: true }, s.stream);
  check('a sound starting in the stream pauses the view\'s video', await s.until(async () => (await video()).paused));
  await b.run(s.stream, `document.querySelector('video[data-view="${tok('video')}"]').pause()`);
  await b.key('Escape', 'Escape', 27);
  await s.closed();

  /* ══ 6. Nothing is kept ═══════════════════════════════════════════════════ */

  console.log('\n6. After the whole session');
  log = await s.log();
  const offenders = log.map(wrong).filter((w) => w !== '');
  check(`every one of the ${String(log.length)} messages sent in either direction was exactly the contract's shape`, offenders.length === 0 && log.length > 40, offenders.slice(0, 3).join('; '));
  check('CONTROL: the judge refuses a message with an address in it', wrong({ from: 'view', data: { cinderellaLightboxShown: { item: 'm2', src: '/x' } } }) !== '' && wrong({ to: 'view', data: { cinderellaLightboxShow: { item: 'm2', rect: { x: 1, y: 2, w: 3 } } } }) !== '');
  const kept = `JSON.stringify({cookie:document.cookie,local:(function(){try{return localStorage.length}catch(e){return 'refused'}})(),session:(function(){try{return sessionStorage.length}catch(e){return 'refused'}})()})`;
  const clean = '{"cookie":"","local":0,"session":0}';
  const [inView, inStream] = [await b.run<string>(view, kept), await b.run<string>(s.stream, kept)];
  check('the view document: no cookie, nothing in local or session storage', inView === clean, inView);
  check('the stream document: the same', inStream === clean, inStream);
  const cookies = ((await b.send('Storage.getCookies'))['cookies'] as unknown[]).length;
  check('the browser holds no cookie for any origin', cookies === 0, String(cookies));
  const databases = await b.run<number>(view, `indexedDB.databases().then(function(d){return d.length})`);
  check('and no database', databases === 0);
  await b.run(view, `localStorage.setItem('probe','1')`);
  check('CONTROL: the probe sees storage that is there', (await b.run<string>(view, kept)) !== clean);
  // One 404 is this check's own doing: the token of the post that is not public, in section 4.
  const asked = `/view/${tok('silent')}`;
  check('CONTROL: that refusal was a 404 from the view\'s own origin', b.errors.some((e) => e.includes(asked) && e.includes('404')));
  const logged = b.errors.filter((e) => !e.includes(asked));
  b.errors.length = 0;
  check('no document logged anything else', logged.length === 0, logged.join(' | '));
  s.done();

  /* ══ 7. The waiting view ══════════════════════════════════════════════════ */

  console.log('\n7. The waiting view is invisible');
  const pixels = (file: string) => sharp(join(shots, file)).raw().toBuffer({ resolveWithObject: true });
  let where = '';
  const differing = async (one: string, other: string): Promise<number> => {
    const [x, y] = await Promise.all([pixels(one), pixels(other)]);
    if (x.data.length !== y.data.length) return -1;
    const { width, channels } = x.info;
    let n = 0;
    const box = [Infinity, Infinity, -1, -1];
    for (let i = 0; i < x.data.length; i++) {
      if (x.data[i] === y.data[i]) continue;
      n++;
      const px = Math.floor(i / channels) % width;
      const py = Math.floor(i / channels / width);
      box[0] = Math.min(box[0] ?? 0, px);
      box[1] = Math.min(box[1] ?? 0, py);
      box[2] = Math.max(box[2] ?? 0, px);
      box[3] = Math.max(box[3] ?? 0, py);
    }
    where = n > 0 ? `between ${String(box[0])},${String(box[1])} and ${String(box[2])},${String(box[3])}` : '';
    return n;
  };
  for (const scheme of ['light', 'dark'] as const) {
    const w = await visit(`/${scheme}`);
    // The oldest picture: nothing that moves by itself stands near it.
    const p = await w.bring(tok('portrait'));
    // The first press makes the host load the view; the pointer then leaves without a click.
    await w.b.mouse('mouseMoved', p.x, p.y);
    await w.b.mouse('mousePressed', p.x, p.y);
    const loaded = await w.until(async () => (await w.log()).some((m) => 'cinderellaLightboxReady' in m.data));
    await w.b.mouse('mouseMoved', 4, 4, true);
    await sleep(600);
    await w.b.shot(join(shots, `${scheme}-without.png`));
    await w.b.run(w.b.page, `document.getElementById('cinderella-view').classList.add('on')`);
    await sleep(500);
    await w.b.shot(join(shots, `${scheme}-waiting.png`));
    const covers = await w.b.run<boolean>(w.b.page, `(function(){var v=document.getElementById('cinderella-view'),r=v.getBoundingClientRect();return getComputedStyle(v).visibility==='visible'&&r.width===innerWidth&&r.height===innerHeight})()`);
    check(`CONTROL: on the ${scheme} page the view is loaded and laid over the whole screen`, loaded && covers);
    const differ = await differing(`${scheme}-without.png`, `${scheme}-waiting.png`);
    check(`laid over a ${scheme} host page and waiting: not one pixel differs`, differ === 0, `${String(differ)} values differ ${where}; the row picture is at ${JSON.stringify(await w.rowAt(tok('portrait')))}; shots in ${shots}`);
    if (scheme === 'light') {
      await w.b.run(w.b.page, `(function(){var d=document.createElement('div');d.id='probe';d.style.cssText='position:fixed;left:10px;top:10px;width:3px;height:3px;background:#f00;z-index:99999';document.body.appendChild(d)})()`);
      await sleep(200);
      await w.b.shot(join(shots, 'control.png'));
      check('CONTROL: the comparison sees a 3 pixel mark', (await differing('light-waiting.png', 'control.png')) > 0);
    }
    w.done();
  }

  /* ══ 8. A host that does not answer ═══════════════════════════════════════ */

  console.log('\n8. A host that does not answer');
  const q = await visit('/silent');
  const qp = await q.bring(tok('wide'));
  const t0 = Date.now();
  await q.press(qp.x, qp.y);
  const inFrame = (): Promise<string> => q.b.run<string>(q.stream, `(function(){var f=document.querySelector('iframe.lb-view');if(!f)return 'none';var r=f.getBoundingClientRect();return JSON.stringify({on:f.classList.contains('on'),h:Math.round(r.height)})})()`);
  check('the stream opens the view itself, inside its own frame', await q.until(async () => (await inFrame()).includes('"on":true'), 4000), await inFrame());
  const took = Date.now() - t0;
  check('after the 400 ms it waits for an answer, and not before', took >= 400, `${String(took)} ms`);
  const band = JSON.parse(await inFrame()) as { h: number };
  check('over the part of the frame that is on the screen', band.h > 200 && band.h <= q.height);
  const said = (await q.log()).map(short).filter((m) => !m.includes('EmbedReady'));
  check('it said Warm and the opening, and nothing more', said.join(' ') === 'stream>EmbedLightboxWarm stream>EmbedLightbox', said.join(' '));
  // A frame of the stream's own origin inside the stream's frame: reached through its parent.
  check('the picture is shown there, whole', await q.until(() => q.b.run<boolean>(q.stream, `(function(){var w=document.querySelector('iframe.lb-view').contentWindow,d=w.document,l=d.getElementById('lb'),r=d.getElementById('lbFrame').getBoundingClientRect();return !l.hidden&&l.classList.contains('ready')&&r.top>=0&&r.bottom<=w.innerHeight&&r.left>=0&&r.right<=w.innerWidth})()`)));
  check('no new tab was opened', ((await q.b.send('Target.getTargets'))['targetInfos'] as { type: string }[]).filter((t) => t.type === 'page').length === 1);
  await q.b.key('Escape', 'Escape', 27);
  check('Escape closes it', await q.until(async () => (await inFrame()).includes('"on":false')));
  const native = await q.b.run<string>(q.stream, `JSON.stringify({marks:document.querySelectorAll('button.vplay').length,controls:document.querySelectorAll('.mbox>video[controls]').length})`);
  check('from then on a video plays in the row with its own controls, as before', native === '{"marks":0,"controls":2}', native);
  q.done();
  const q2 = await visit('/silent');
  const vp = await q2.bring(tok('video'));
  await q2.press(vp.x, vp.y);
  check('a video pressed first plays in the row, and no view opens over it', (await q2.until(() => q2.b.run<boolean>(q2.stream, `(function(){var v=document.querySelector('video[data-view="${tok('video')}"]');return !v.paused&&v.currentTime>0.2&&v.controls})()`), 8000)) && (await q2.b.run<boolean>(q2.stream, `!document.querySelector('iframe.lb-view.on')`)));
  q2.done();

  /* ══ 9. The stream by itself, the view by itself ══════════════════════════ */

  console.log('\n9. Unframed');
  for (const [name, address] of [['the seamless stream', `${STREAM}/embed/${stage.open}?view=frame`], ['the ordinary page', `${STREAM}/embed/${stage.plain}`]] as const) {
    const a = await launch({ port: port++ });
    await a.send('Page.navigate', { url: address }, a.page);
    await sleep(2500);
    const at = JSON.parse(await a.run<string>(a.page, `(function(){var e=document.querySelector('a[data-view]');var m=e.closest('.mbox')||e;m.scrollIntoView({block:'center'});var r=m.getBoundingClientRect();return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2})})()`)) as { x: number; y: number };
    await sleep(400);
    await a.click(at.x, at.y);
    const state = (): Promise<string> => a.run<string>(a.page, `(function(){var f=document.querySelector('iframe.lb-view');return JSON.stringify({on:!!f&&f.classList.contains('on'),whole:!!f&&f.getBoundingClientRect().height===innerHeight,locked:document.documentElement.style.overflow==='hidden',away:document.querySelectorAll('.lb-away').length})})()`);
    let ok = false;
    for (let i = 0; i < 40 && !ok; i++) {
      await sleep(100);
      ok = (await state()) === '{"on":true,"whole":true,"locked":true,"away":1}';
    }
    check(`${name}: it plays the host for itself, over the whole window, the page held still`, ok, await state());
    await sleep(1200);
    await a.key('Escape', 'Escape', 27);
    ok = false;
    for (let i = 0; i < 40 && !ok; i++) {
      await sleep(100);
      ok = (await state()) === '{"on":false,"whole":true,"locked":false,"away":0}';
    }
    check(`${name}: and closes back into the page`, ok, await state());
    check(`${name}: nothing was posted to a parent, there is none`, a.errors.filter((e) => !e.includes('inline style')).length === 0, a.errors.join(' | '));
    allErrors.push(...a.errors.filter((e) => !e.includes('inline style')));
    a.close();
  }
  const d = await launch({ port: port++ });
  await d.send('Page.navigate', { url: `${STREAM}/embed/${stage.open}?view=lightbox&item=${tok('portrait')}` }, d.page);
  let alone = false;
  for (let i = 0; i < 60 && !alone; i++) {
    await sleep(100);
    alone = await d.run<boolean>(d.page, `!!document.getElementById('lb')&&!document.getElementById('lb').hidden&&document.getElementById('lb').classList.contains('ready')`).catch(() => false);
  }
  check('the view with &item= opens that item by itself', alone);
  await d.key('Escape', 'Escape', 27);
  let left = '';
  for (let i = 0; i < 80 && left !== `/embed/${stage.open}`; i++) {
    await sleep(100);
    left = await d.run<string>(d.page, 'location.pathname+location.search').catch(() => '');
  }
  check('closed, it leaves for the stream', left === `/embed/${stage.open}`, left);
  d.close();

  /* ══ 10. Reduced motion ═══════════════════════════════════════════════════ */

  console.log('\n10. Reduced motion');
  const r = await visit('/dark', { extra: ['--force-prefers-reduced-motion'] });
  check('CONTROL: the setting reaches the documents', await r.b.run<boolean>(r.stream, `matchMedia('(prefers-reduced-motion: reduce)').matches`));
  await r.open(tok('portrait'));
  const placed = (): Promise<string> => r.vrun<string>(`(function(){var q=document.getElementById('lbFrame').getBoundingClientRect();return Math.round(q.left)+','+Math.round(q.top)+','+Math.round(q.width)})()`);
  const first = await placed();
  await r.vrun(`(function(){window.__m=[];var f=document.getElementById('lbFrame');function g(){if(!document.getElementById('lb').hidden){var q=f.getBoundingClientRect();window.__m.push(Math.round(q.left)+','+Math.round(q.top)+','+Math.round(q.width));}requestAnimationFrame(g);}requestAnimationFrame(g);})()`);
  await sleep(300);
  await r.b.key('ArrowLeft', 'ArrowLeft', 37);
  await r.until(async () => (await placed()) !== first);
  await sleep(300);
  const second = await placed();
  await r.b.key('Escape', 'Escape', 27);
  await r.closed();
  const places = JSON.parse(await r.vrun<string>(`JSON.stringify(window.__m.filter(function(p,i,a){return a.indexOf(p)===i}))`)) as string[];
  check('the picture appears and disappears: it is only ever in its two final places', first !== second && places.length === 2 && places.includes(first) && places.includes(second), `${places.join(' / ')} against ${first} and ${second}`);
  check('nothing animates', (await r.vrun<number>(`document.getAnimations().length`)) === 0);
  r.done();

  /* ══ 11. A phone ══════════════════════════════════════════════════════════ */

  console.log('\n11. At 390 px, by touch');
  const m = await visit('/dark', { width: 390, height: 844, mobile: true });
  await m.open(tok('square'));
  check('CONTROL: the documents are told this is a phone: no hover, a coarse pointer', await m.vrun<boolean>(`matchMedia('(hover: none)').matches&&matchMedia('(pointer: coarse)').matches`));
  check('a square picture: the information stands underneath it', await m.vrun<boolean>(`document.getElementById('lb').classList.contains('below')&&document.getElementById('lbUnder').getBoundingClientRect().top>=document.getElementById('lbFrame').getBoundingClientRect().bottom-1`));
  check('every control is at least 44 px to the finger', await m.vrun<boolean>(`[].every.call(document.querySelectorAll('.lb-btn'),function(b){if(b.hidden||b.offsetParent===null)return true;var r=b.getBoundingClientRect(),a=getComputedStyle(b,'::after');var w=Math.max(r.width,parseFloat(a.width)||0),h=Math.max(r.height,parseFloat(a.height)||0);return w>=44&&h>=44})`));
  let at = (await m.log()).length;
  await m.b.swipe(300, 380, 110, 384, 140);
  await sleep(1200);
  check('a swipe goes to the next', (await m.log()).slice(at).map(short).join(' ') === 'view>LightboxShown >streamEmbedLightboxShown');
  at = (await m.log()).length;
  // On the picture and below its controls: a pull that begins on a control is not one.
  await m.b.swipe(195, 400, 205, 620, 200);
  check('a pull downwards closes', (await m.closed()) && (await m.log()).slice(at).map(short).join(' ') === CLOSE);
  await m.open(tok('portrait'));
  check('a portrait picture fits the phone, with its information on it', await m.vrun<boolean>(`(function(){var r=document.getElementById('lbFrame').getBoundingClientRect();return !document.getElementById('lb').classList.contains('below')&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()`));
  await m.press(195, 60);
  check('a tap on the dark area closes', await m.closed());
  await m.open(tok('portrait'));
  const closeAt = JSON.parse(await m.vrun<string>(`(function(){var r=document.getElementById('lbClose').getBoundingClientRect();return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2})})()`)) as { x: number; y: number };
  await m.press(closeAt.x, closeAt.y);
  check('a tap on the close control closes', await m.closed());
  await m.open(tok('portrait'));
  check('and the control it tapped is not left lit when the view opens again', await m.vrun<boolean>(`getComputedStyle(document.getElementById('lbClose')).backgroundColor!=='rgb(255, 255, 255)'`));
  await m.press(195, 60);
  await m.closed();
  check('no document logged an error', m.b.errors.length === 0, m.b.errors.join(' | '));
  m.done();

  await new Promise((done) => hostServer.close(done));
  await stage.close();
  if (allErrors.length > 0) console.log(`\nLogged by the documents: ${allErrors.join(' | ')}`);
  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${String(failures)} CHECK(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
