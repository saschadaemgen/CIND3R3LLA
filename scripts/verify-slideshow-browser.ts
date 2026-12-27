/**
 * The cut, the light and the slideshow in a real Chrome (CCB-S6-027 and CCB-S6-030, D-289 and
 * D-294). The companion of `verify:slideshow`, for
 * what only a browser can decide: the real server with real pictures, the stream framed in a
 * host page of another origin.
 *
 *   - both ways of starting it, and the contract with the host unchanged by a word;
 *   - the picture's real scale on the screen and the real pixels at the cut, with the page's
 *     clock held by this check, so "0.65 s" is 0.65 s;
 *   - a picture that is still loading delays the cut; one that was taken back never comes;
 *   - pause, continue, Previous, Next, the wrap, every way of closing;
 *   - the song: where Chrome lets it sound and where not, one sound at a time, its end;
 *   - by hand: the same cut, every press counted, no press that closes by accident, a video that
 *     stands still on its way;
 *   - the light: dark under the picture, a rim only at rest; the string, the wheel and the keys;
 *     the band the instrument stands in, and the glide; the words of a post, and posts of words;
 *   - reduced motion, a phone, the setting off, and nothing stored. Full screen only against a
 *     stand-in: a headless Chrome grants it to no page.
 *
 * NOT in the offline set: it needs a Chrome (CHROME_PATH), Node 22 and ffmpeg. It cannot judge
 * how the motion looks. `SHOW_SHOTS=<folder>` keeps the stills around the cuts for that.
 *
 * `SHOW_SONG=<file.mp3>` plays that song instead of a drawn-up note.
 *
 *   npx tsx scripts/verify-slideshow-browser.ts            everything, about two minutes
 *   npx tsx scripts/verify-slideshow-browser.ts cut texts   only these parts
 *   npx tsx scripts/verify-slideshow-browser.ts --late      with single steps coming late
 */

import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import sharp from 'sharp';
import { buildStage, releaseTrack } from './lib/full-view-stage.js';
import { serveHost } from './lib/full-view-host.js';
import { findChrome, launch, sleep, type Browser } from './lib/chrome.js';
import { FRAME, heldClock } from './lib/held-clock.js';
import { viewToken } from '../src/web/front/full-view.js';
import { getEmbedInstance, updateEmbedInstance, type EmbedSettings } from '../src/db/embeds.js';

/** `--late`: everything again with single steps coming late. */
const LATE = process.argv.includes('--late');
const T0 = Date.now();
let failures = 0;
const say: Record<string, string[]> = {};
function checker(part: string) {
  const lines = (say[part] = [] as string[]);
  return (label: string, ok: boolean, detail = ''): void => {
    if (!ok) failures++;
    if (process.env['SHOW_TRACE']) console.error(`${((Date.now() - T0) / 1000).toFixed(1)} ${part.slice(0, 2)} ${ok ? 'ok' : 'FAIL'} ${label.slice(0, 70)}`);
    lines.push(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
  };
}
/** This machine's own graphics card where there is one: the light is judged by its pixels. */
const GPU = process.platform === 'win32' ? ['--use-angle=d3d11', '--ignore-gpu-blocklist'] : [];
const near = (a: number, b: number, by: number): boolean => Math.abs(a - b) <= by;

/** What the view looks like, and passing time in it frame by frame until something is so. */
const LOOK = `(function(){if(window.__look)return;
window.__look=function(){var c=document.getElementById('lbBlur'),f=document.getElementById('lbFrame'),m=/scale\\(([\\d.]+)\\)/.exec(f.style.transform);var name=document.querySelector('#lbText').textContent;
  return {z:m?+m[1]:0,a:+c.style.opacity||0,f:+f.style.opacity,text:name,idle:document.getElementById('lb').classList.contains('idle')};};
/* Until the picture changes ('text'), the zoom is at its peak ('peak') or the time is up. */
window.__pass=async function(stop,most){var before=window.__look(),moved=0,blurred=0,n=Math.round(most*60);
  for(var i=1;i<=n;i++){await __clock.tick(1000/60);var l=window.__look();if(l.z!==1)moved++;if(l.a!==0)blurred++;
    if(stop==='text'&&l.text!==before.text||stop==='peak'&&l.z>=2.3999)return {s:i/60,look:l,before:before,moved:moved,blurred:blurred};
    before=l;}
  return {s:most,look:before,before:before,moved:moved,blurred:blurred};};})()`;

interface Passed {
  s: number;
  look: Look;
  before: Look;
  moved: number;
  blurred: number;
}
interface Look {
  z: number;
  a: number;
  f: number;
  text: string;
  idle: boolean;
}

async function main(): Promise<void> {
  if (findChrome() === null) {
    console.error('No Chrome found: set CHROME_PATH. This check was NOT run.');
    process.exit(2);
  }
  const probe = await serveHost(0, 'http://127.0.0.1/');
  const streamPort = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
  const STREAM = `http://127.0.0.1:${String(streamPort)}`;
  const stage = await buildStage({ origin: STREAM, realVideo: true });
  const { db, ids } = stage;
  await stage.app.listen({ port: streamPort, host: '127.0.0.1' });
  // A song a player can really play. Its loop is seen by jumping close to its end.
  const given = process.env['SHOW_SONG'];
  if (given) copyFileSync(given, join(stage.musicRoot, 'song.mp3'));
  else {
  const binary: unknown = ffmpegPath;
  await promisify(execFile)(String(binary), ['-y', '-nostdin', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100', '-t', '6', '-b:a', '96k', join(stage.musicRoot, 'song.mp3')], { windowsHide: true });
  }
  const track = await db.query<{ id: string }>(
    `INSERT INTO cinderella_tracks (kind, title, file_path, file_size, mime) VALUES ('music', 'A long note', $1, 1, 'audio/mpeg') RETURNING id`,
    [join(stage.musicRoot, 'song.mp3')],
  );
  const songId = Number(track.rows[0]?.id);
  await releaseTrack(db, songId);
  const set = async (id: string, change: (s: EmbedSettings['slideshow']) => EmbedSettings['slideshow']): Promise<void> => {
    const i = await getEmbedInstance(db, id);
    if (i) await updateEmbedInstance(db, id, i.name, { ...i.settings, slideshow: change(i.settings.slideshow) });
  };
  const hosts = [];
  const hostFor = async (id: string): Promise<string> => {
    const h = await serveHost(0, `${STREAM}/embed/${id}`);
    hosts.push(h);
    return `http://localhost:${String((h.address() as AddressInfo).port)}`;
  };
  // Three streams: silent, with a song, and one that the withdrawal is tried on.
  const silentHost = await hostFor(stage.limited);
  // Fifteen seconds a picture there: its parts look at one picture and must not meet a cut.
  await set(stage.open, (s) => ({ ...s, trackId: songId, seconds: 15 }));
  const songHost = await hostFor(stage.open);
  const tok = (n: keyof typeof ids): string => viewToken(ids[n]);
  const shots = process.env['SHOW_SHOTS'] ?? null;
  if (shots) mkdirSync(shots, { recursive: true });
  let port = 9700 + Math.floor(Math.random() * 200);
  const errors: string[] = [];

  async function visit(host: string, o: { width?: number; height?: number; mobile?: boolean; extra?: string[]; path?: string; late?: boolean } = {}) {
    const width = o.width ?? 1280;
    const height = o.height ?? 800;
    const b: Browser = await launch({ port: port++, width, height, ...(o.mobile ? { mobile: true } : {}), extra: [...GPU, ...(o.extra ?? [])] });
    await b.send('Page.navigate', { url: host + (o.path ?? '/dark') }, b.page);
    const stream = await b.frame((u) => u.includes('view=frame'));
    // Loading is the machine's own time. From here on the page's time is this check's.
    const real = async (what: () => Promise<boolean>, ms = 30000): Promise<boolean> => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) if (await what().catch(() => false)) return true;
      return false;
    };
    await real(() => b.run<boolean>(stream, `document.readyState==='complete'&&!!window.cinderellaStream&&document.querySelectorAll('[data-view]').length>0`));
    await sleep(700);
    const clock = heldClock(b, b.page, o.late ?? LATE);
    // A host that never answers is waited out by the stream itself, which then opens the view.
    const answers = o.path !== '/silent';
    if (answers) await clock.hold(stream);
    const pause = (ms: number): Promise<void> => (answers ? clock.pass(ms) : sleep(ms));
    const until = (what: () => Promise<boolean>, ms = 8000): Promise<boolean> => (answers ? clock.until(what, ms) : real(what));
    let session: string | null = null;
    /** The view's document, loaded and held before anything is opened in it. */
    const warm = async (sel: string): Promise<void> => {
      if (session !== null || !answers) return;
      await b.run(stream, `document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
      session = await b.frame((u) => u.includes('view=lightbox'));
      await real(() => b.run<boolean>(b.page, `window.fullViewLog.some(function(m){return m.data.cinderellaLightboxReady})`));
      await take(session);
    };
    const take = async (document: string): Promise<void> => {
      await clock.hold(document);
      await b.run(document, LOOK);
    };
    const place = async (session: string, sel: string) =>
      JSON.parse(await b.run<string>(session, `(function(){var e=document.querySelector(${JSON.stringify(sel)});if(!e)return 'null';var r=e.getBoundingClientRect();return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height});})()`)) as { x: number; y: number; w: number; h: number } | null;
    const press = (x: number, y: number): Promise<void> => (o.mobile ? b.tap(x, y) : b.click(x, y));
    const pressInStream = async (sel: string): Promise<void> => {
      await warm(sel);
      const f = JSON.parse(await b.run<string>(b.page, `(function(){var r=document.getElementById('cinderella-stream').getBoundingClientRect();return JSON.stringify({x:r.left,y:r.top})})()`)) as { x: number; y: number };
      const p = await place(stream, sel);
      if (!p) throw new Error(`${sel} is not in the stream`);
      const down = f.y + p.y - height / 2;
      if (f.y + p.y > height - 60 || f.y + p.y < 20) {
        await b.run(b.page, `scrollTo(0, scrollY + ${String(down)})`);
        await pause(900);
        return pressInStream(sel);
      }
      // A row that is still finding its place would not be under the press.
      await pause(60);
      const now = await place(stream, sel);
      if (!now || Math.abs(now.y - p.y) > 1 || Math.abs(now.x - p.x) > 1) return pressInStream(sel);
      await press(f.x + p.x, f.y + p.y);
    };
    const view = async (): Promise<string> => (session ??= await b.frame((u) => u.includes('view=lightbox')));
    const v = async <T>(e: string): Promise<T> => b.run<T>(await view(), e);
    const cls = async (c: string): Promise<boolean> => v<boolean>(`document.getElementById('lb').classList.contains('${c}')`);
    const pressInView = async (sel: string): Promise<void> => {
      // The show goes on by itself, and in a cut a press on the picture is held back.
      await until(async () => !(await cls('cutting')), 4000);
      if (!o.mobile) await b.mouse('mouseMoved', width / 2 + 3, height / 2 + 3);
      await pause(60);
      const p = await place(await view(), sel);
      if (!p || p.w === 0) throw new Error(`${sel} is not shown`);
      await press(p.x, p.y);
      await pause(80);
    };
    const held = (): Promise<boolean> => v<boolean>(`document.getElementById('lbBarShow').classList.contains('held')`);
    const at = async (x: number, y: number): Promise<void> => b.mouse('mouseMoved', x, y);
    const running = (): Promise<boolean> => until(() => cls('show'));
    const hidden = (): Promise<boolean> => v<boolean>(`document.getElementById('lb').hidden`);
    const closed = (): Promise<boolean> => until(hidden);
    const pass = (stop: 'text' | 'peak' | 'time', most = 20): Promise<Passed> => v<Passed>(`__pass('${stop}',${String(most)})`);
    const seconds = async (n: number): Promise<Look> => (await pass('time', n)).look;
    const shot = async (name: string): Promise<void> => {
      if (!shots) return;
      await v('__clock.drawn().then(__clock.drawn)');
      await b.shot(join(shots, `${name}.png`));
    };
    const log = async (): Promise<string[]> => {
      const all = JSON.parse(await b.run<string>(b.page, 'JSON.stringify(window.fullViewLog)')) as { from?: string; to?: string; data: Record<string, unknown> }[];
      return all.map((m) => `${m.from ? `${m.from}>` : `>${m.to ?? ''}`}${Object.keys(m.data)[0]?.replace('cinderella', '') ?? ''}`).filter((m) => !/EmbedReady|EmbedHeight/.test(m));
    };
    const done = (): void => {
      errors.push(...b.errors);
      b.close();
    };
    const swipe = async (x0: number, y0: number, x1: number, y1: number): Promise<void> => {
      const touch = (type: string, points: { x: number; y: number }[]): Promise<unknown> => b.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p) => ({ ...p, id: 1 })) }, b.page);
      await touch('touchStart', [{ x: x0, y: y0 }]);
      for (let i = 1; i <= 10; i++) {
        await pause(16);
        await touch('touchMove', [{ x: x0 + ((x1 - x0) * i) / 10, y: y0 + ((y1 - y0) * i) / 10 }]);
      }
      await touch('touchEnd', []);
    };
    return { b, stream, width, height, real, pause, take, swipe, awaited: clock.awaited, forget: clock.forget, until, place, press, pressInStream, pressInView, view, v, cls, running, hidden, closed, pass, seconds, shot, log, done, held, at };
  }

  /** The light's program is compiled by the graphics driver, in its own time. Then the still glow is gone. */
  const lit = (x: Awaited<ReturnType<typeof visit>>): Promise<boolean> => x.v<boolean>(`(+document.getElementById('lbAura').style.opacity||0)<0.01`);

  const TEXT: Record<string, string> = {
    uncleaned: 'Served as it came.',
    animated: 'It moves.',
    square: 'A small square picture',
    wide: 'A wide one.',
    portrait: 'A portrait picture',
    text: 'Plain words',
  };
  const ORDER = ['uncleaned', 'animated', 'square', 'wide', 'portrait', 'text'];
  const nameOf = (text: string): string => ORDER.find((k) => text.startsWith(TEXT[k] ?? '?')) ?? text;

  /* ══ 1. From above the stream, held by the clock ══════════════════════════ */
  async function motion(): Promise<void> {
    const check = checker('1. Started above the stream; the motion on the screen');
    const s = await visit(silentHost);
    await s.pressInStream('.show-start');
    check('it starts', await s.running());
    const first = await s.v<Look>('__look()');
    check('with the newest picture, sharp', nameOf(first.text) === 'uncleaned' && first.a === 0 && first.z < 1.06, JSON.stringify(first));
    const order = await s.log();
    check(
      'the contract with the host is the one there was',
      order.filter((m) => m !== 'view>LightboxReady').join(' ') ===
        'stream>EmbedLightboxWarm stream>EmbedLightbox >streamEmbedLightboxOpened >viewLightboxShow view>LightboxShown >streamEmbedLightboxShown',
      order.join(' '),
    );
    const bar = await s.v<string>(`(function(){var b=document.getElementById('lbBarShow'),h=document.getElementById('lbHold').getBoundingClientRect(),d=function(i){return getComputedStyle(document.getElementById(i)).display};return [d('lbSpk'),getComputedStyle(document.querySelector('.sb-str')).display,Math.round(h.left+h.width/2-innerWidth/2)].join()})()`);
    check('without a song neither string nor speaker, and Pause stands in the middle', bar === 'none,none,0', bar);
    check('the control says Stop', (await s.v<string>(`document.getElementById('lbShow').innerText.trim()+'|'+document.getElementById('lbShow').title`)) === 'Stop|Stop slideshow');
    const seen = [nameOf(first.text)];
    for (let c = 1; c <= 7; c++) {
      const cut = await s.pass('text');
      const name = nameOf(cut.look.text);
      seen.push(name);
      if (c > 3) continue;
      check(`cut ${String(c)}: both sides at 2.4 and drawn by the blur alone`, near(cut.before.z, 2.4, 0.002) && near(cut.look.z, 2.4, 0.002) && cut.before.a === 1 && cut.look.a === 1 && cut.before.f === 0 && cut.look.f === 0, JSON.stringify([cut.before, cut.look]));
      await s.shot(`cut${String(c)}-b-first`);
      const l = await s.seconds(0.1);
      await s.shot(`cut${String(c)}-c-100ms`);
      check(`cut ${String(c)}: 100 ms on it has braked most of the way`, l.z < 1.8 && l.z > 1.4 && l.a === 1, JSON.stringify(l));
      const arrived = await s.seconds(0.6);
      check(`cut ${String(c)}: after 0.7 s it stands, sharp`, near(arrived.z, 1, 0.01) && arrived.a === 0 && arrived.f === 1, JSON.stringify(arrived));
      await s.shot(`cut${String(c)}-d-drift`);
      if (c === 1) {
        const mid = await s.seconds(2);
        check('two seconds of drift: 1.03', near(mid.z, 1.03, 0.006) && mid.a === 0, JSON.stringify(mid));
      }
      const peak = await s.pass('peak');
      const due = 0.7 + (c === 1 ? 2 : 0) + peak.s;
      // Five seconds, or as long as its words need: 1.5 and 0.27 for each, ten at most.
      const count = cut.look.text.split(/\s+/).length;
      const asked = 1 + Math.max(4, Math.min(10, 1.5 + 0.27 * count));
      check(`cut ${String(c)}: the next one is due ${asked.toFixed(1)} seconds after it (${String(count)} words)`, due > asked - 0.1 && due < asked + 0.9, String(due));
      await s.shot(`cut${String(c)}-e-last`);
    }
    check('the order is the stream\'s, with its post of words, without videos and covers, and it goes round', seen.join() === [...ORDER, 'uncleaned', 'animated'].join(), seen.join());

    // The next picture is held back on its way: this one keeps drifting.
    await s.seconds(0.7);
    await s.v(`(function(){var f=window.fetch;window.__held=[];window.fetch=function(u,o){if(!/\\/media\\//.test(u))return f(u,o);return new Promise(function(ok,no){window.__held.push(function(){f(u,o).then(ok,no)})})};
      var d=HTMLImageElement.prototype.decode;HTMLImageElement.prototype.decode=function(){var me=this;return new Promise(function(ok,no){window.__held.push(function(){d.call(me).then(ok,no)})})};window.__let=function(){window.fetch=f;HTMLImageElement.prototype.decode=d;window.__held.forEach(function(g){g()});};})()`);
    // The one after the next has not been asked for yet, so take one cut first.
    await s.pass('text');
    const at = await s.seconds(0.7);
    const wait = await s.seconds(11);
    check('a picture that is not there yet: no cut, no blank, the drift goes on', wait.text === at.text && wait.z > 1.065 && wait.a === 0 && wait.f === 1, JSON.stringify(wait));
    await s.v('__let()');
    const late = await s.pass('text', 5);
    check('once it is there the cut comes', late.look.text !== at.text && near(late.before.z, 2.4, 0.002));
    check('no error in any document', s.b.errors.length === 0, s.b.errors.join(' | '));
    s.done();
  }

  /* ══ 2. Pause, press, close ═══════════════════════════════════════════════ */
  async function hands(): Promise<void> {
    const check = checker('2. Started in the full view; pausing, pressing, closing');
    const s = await visit(silentHost);
    const open = async (): Promise<void> => {
      await s.pressInStream(`[data-view="${tok('uncleaned')}"]`);
      await s.until(() => s.cls('ready'));
      await s.pause(150);
    };
    await open();
    check('the view stands open as before, with one more control', !(await s.cls('show')) && !(await s.v<boolean>(`document.getElementById('lbShow').hidden`)) && (await s.v<string>(`document.getElementById('lbShow').innerText.trim()`)) === 'Slideshow');
    check('and none of the show\'s own', await s.v<boolean>(`document.getElementById('lbFull').hidden&&document.getElementById('lbTexts').hidden&&getComputedStyle(document.getElementById('lbBarShow')).visibility==='hidden'`));
    await s.shot('view-control');
    await s.pressInView('#lbShow');
    check('its press starts the show with the picture that is open', (await s.running()) && nameOf((await s.v<string>(`document.getElementById('lbText').textContent`))) === 'uncleaned');
    await s.pause(1200);
    const z = (): Promise<string> => s.v<string>(`document.getElementById('lbFrame').style.transform`);
    const a0 = await z();
    await s.pause(120);
    check('CONTROL: the picture moves', (await z()) !== a0);
    await s.b.key(' ', 'Space', 32);
    await s.pause(60);
    const still = await z();
    await s.pause(700);
    check('the space bar holds it where it is', (await z()) === still && !still.includes('scale(1)') && (await s.held()), still);
    await s.shot('paused');
    await s.b.key('ArrowRight', 'ArrowRight', 39);
    check('Next while paused: the cut, and it stays paused', (await s.until(async () => nameOf(await s.v<string>(`document.getElementById('lbText').textContent`)) === 'animated', 4000)) && (await s.held()));
    await s.pause(900);
    await s.b.key(' ', 'Space', 32);
    await s.pause(80);
    check('and again: it goes on', !(await s.held()));
    await s.v(`window.__t=null;(function g(){var c=+document.getElementById('lbBlur').style.opacity||0;if(c>0&&window.__t===null)window.__t=performance.now();if(document.getElementById('lbText').textContent!==window.__was&&window.__was&&!window.__cut)window.__cut=performance.now();window.__was=window.__was||document.getElementById('lbText').textContent;requestAnimationFrame(g)})()`);
    await s.pause(1300);
    await s.pressInView('#lbNext');
    await s.until(async () => (await s.v<number>('window.__cut||0')) > 0, 3000);
    const took = await s.v<number>('window.__cut-window.__t');
    check('Next during the drift: the cut within the shortened rush', took > 100 && took < 420, String(took));
    check('and it carries on from there', nameOf(await s.v<string>(`document.getElementById('lbText').textContent`)) === 'square' && !(await s.held()));
    await s.pause(900);
    await s.pressInView('#lbPrev');
    check('Previous goes back', await s.until(async () => nameOf(await s.v<string>(`document.getElementById('lbText').textContent`)) === 'animated', 3000));
    await s.pause(700);
    await s.b.mouse('mouseMoved', 500, 420);
    check('the controls leave after two seconds without movement', await s.until(() => s.cls('idle'), 2600));
    await s.shot('idle');
    await s.b.mouse('mouseMoved', 520, 430);
    await s.pause(60);
    check('and return on movement', !(await s.cls('idle')));

    // A headless Chrome grants no page the full screen ("not granted"), so what the view does
    // with it is driven against a stand-in. The real one is seen in a window.
    const refused = await s.v<string>(`document.body.requestFullscreen().then(function(){return 'granted'},function(e){return String(e.message)})`);
    if (refused !== 'granted') {
      await s.v(`(function(){var on=null,tell=function(){document.dispatchEvent(new Event('fullscreenchange'));};window.__exits=0;
        Object.defineProperty(document,'fullscreenElement',{configurable:true,get:function(){return on;}});
        Element.prototype.requestFullscreen=function(){on=this;tell();return Promise.resolve();};
        document.exitFullscreen=function(){window.__exits++;on=null;tell();return Promise.resolve();};})()`);
    }
    await s.pressInView('#lbFull');
    const title = (): Promise<string> => s.v<string>(`document.getElementById('lbFull').title`);
    check('the control for the full screen asks for it, for the whole view', (await s.v<string>(`(document.fullscreenElement||{}).id||''`)) === 'lb' && (await title()) === 'Leave full screen', await title());
    await s.pressInView('#lbFull');
    check('and leaves it', (await s.v<boolean>('!document.fullscreenElement')) && (await title()) === 'Full screen');
    await s.pressInView('#lbFull');
    await s.b.key('Escape', 'Escape', 27);
    check('closing leaves the full screen first and then flies home', (await s.closed()) && (await s.v<boolean>('!document.fullscreenElement')));

    const CLOSE = 'view>LightboxWhere >streamEmbedLightboxWhere stream>EmbedLightboxAt >viewLightboxAt view>LightboxClosing view>LightboxClosed >streamEmbedLightboxClosed';
    const cx = s.width / 2;
    const cy = s.height / 2;
    const ways: [string, () => Promise<void>][] = [
      ['one more click on the picture', () => s.press(cx, cy)],
      ['Escape', () => s.b.key('Escape', 'Escape', 27)],
      ['the dark area', () => s.press(20, cy)],
      ['the close control', () => s.pressInView('#lbClose')],
      ['a pull downwards', async () => {
        await s.b.mouse('mouseMoved', cx, cy);
        await s.b.mouse('mousePressed', cx, cy);
        for (let i = 1; i <= 10; i++) {
          await s.b.mouse('mouseMoved', cx + i, cy + i * 16, true);
          await s.pause(16);
        }
        await s.b.mouse('mouseReleased', cx + 10, cy + 160);
      }],
    ];
    for (const [name, act] of ways) {
      if (await s.hidden()) {
        await open();
        await s.pressInView('#lbShow');
        await s.running();
        await s.pause(500);
      }
      const from = (await s.log()).length;
      await act();
      const gone = await s.closed();
      await s.pause(300);
      const these = (await s.log()).slice(from).filter((m) => !/Shown/.test(m));
      const ended = await s.v<boolean>(`!document.getElementById('lb').classList.contains('show')&&(+document.getElementById('lbBlur').style.opacity||0)===0`);
      check(`${name}: closes the view and ends the show`, gone && ended && these.join(' ') === CLOSE, `${String(gone)} ${String(ended)} ${these.join(' ')}`);
      check(`${name}: every row picture is back`, (await s.b.run<number>(s.stream, `document.querySelectorAll('.lb-away').length`)) === 0);
    }
    await open();
    check('opened again it is the ordinary view, at its own size', (await s.until(async () => /scale\(1\)/.test(await z()), 3000)) && !(await s.cls('show')), await z());
    // Closing in the very middle of a cut.
    await s.pressInView('#lbShow');
    await s.running();
    await s.pause(700);
    await s.b.key('ArrowRight', 'ArrowRight', 39);
    await s.until(() => s.v<boolean>(`+document.getElementById('lbBlur').style.opacity===1`), 3000);
    await s.b.key('Escape', 'Escape', 27);
    check('closed in the middle of a cut it goes too, and leaves no smear', (await s.closed()) && (await s.v<string>(`document.getElementById('lbBlur').style.opacity`)) === '0');
    const stored = async (session: string): Promise<string> => s.b.run<string>(session, `(async function(){var d=indexedDB.databases?await indexedDB.databases():[];return [document.cookie,localStorage.length,sessionStorage.length,d.length].join('|')})()`);
    check('no cookie, nothing in any storage, in either document', (await stored(await s.view())) === '|0|0|0' && (await stored(s.stream)) === '|0|0|0');
    check('no error in any document', s.b.errors.length === 0, s.b.errors.join(' | '));
    s.done();
  }

  /* ══ 3. The song ══════════════════════════════════════════════════════════ */
  async function sound(): Promise<void> {
    const check = checker('3. The song');
    // Every sound the view makes, by the element the page itself made.
    const SPY = `(function(){if(window.__audio)return;window.__audio=[];var A=window.Audio;window.Audio=function(x){var a=new A(x);window.__audio.push(a);return a;};})()`;
    interface Heard { n: number; paused: boolean; volume: number; loop: boolean; at: number; src: string; off: boolean; title: string; hidden: boolean }
    const s = await visit(songHost);
    const heard = (): Promise<Heard> =>
      s.v<Heard>(`(function(){var a=window.__audio[0],b=document.getElementById('lbSpk');return {n:window.__audio.length,paused:a?a.paused:true,volume:a?a.volume:0,loop:a?a.loop:false,at:a?a.currentTime:0,src:a?a.src:'',off:b.getAttribute('aria-pressed')!=='true',title:b.title,hidden:b.offsetParent===null};})()`);
    await s.pressInStream(`[data-view="${tok('uncleaned')}"]`);
    await s.until(() => s.cls('ready'));
    await s.v(SPY);
    await s.b.run(s.stream, `(function(){var q=window.cinderellaStream.quiet;window.__quiet=0;window.cinderellaStream.quiet=function(){window.__quiet++;q();}})()`);
    await s.pressInView('#lbShow');
    await s.running();
    check('started inside the view, Chrome lets it sound', await s.until(async () => { const h = await heard(); return !h.paused && !h.off && near(h.volume, 0.36, 0.001); }, 3000), JSON.stringify(await heard()));
    let h = await heard();
    await s.pause(400);
    check('the string stands at 60, and what is heard is its square, 0.36', near((await heard()).volume, 0.36, 0.001), String((await heard()).volume));
    await s.v('(function(){var a=window.__audio[0];a.currentTime=a.duration-0.6;})()');
    const wrapped = await s.until(async () => { const x = await heard(); return !x.paused && x.at > 0.1 && x.at < 2; }, 4000);
    check('from its end it goes back to its start and plays on', wrapped, JSON.stringify(await heard()));
    check('the control is there and says so', !h.hidden && h.title === 'Sound is on', h.title);
    check('it loops, and it is the instance\'s own address with no track in it', h.loop && h.src.endsWith('/slideshow/song'), h.src);
    check('it silenced the stream', (await s.b.run<number>(s.stream, 'window.__quiet')) > 0);
    await s.b.key(' ', 'Space', 32);
    await s.pause(250);
    h = await heard();
    check('a pause fades it: after 250 ms it is quieter and still there', !h.paused && h.volume < 0.32 && h.volume > 0.05, JSON.stringify(h));
    check('and then it is paused', await s.until(async () => (await heard()).paused, 1500));
    const stood = (await heard()).at;
    await s.b.key(' ', 'Space', 32);
    check('continued, it goes on where it was', await s.until(async () => { const x = await heard(); return !x.paused && x.at > stood && near(x.volume, 0.36, 0.001); }, 3000));
    await s.pressInView('#lbSpk');
    check('the control turns it off', (await s.until(async () => (await heard()).paused, 1500)) && (await heard()).title === 'Sound is off' && !(await s.held()));
    await s.pressInView('#lbSpk');
    check('and on again', await s.until(async () => { const x = await heard(); return !x.paused && !x.off; }, 1500));
    await s.v('window.cinderellaQuiet()');
    check('a sound that starts in the stream silences the song', (await s.until(async () => (await heard()).paused, 1500)) && (await heard()).off);
    await s.pressInView('#lbSpk');
    await s.until(async () => (await heard()).volume > 0.33, 2000);
    await s.b.key('Escape', 'Escape', 27);
    await s.closed();
    check('closing the view ends it, after its fade', (await s.until(async () => (await heard()).paused, 1500)) && (await heard()).n === 1);
    s.done();

    const t = await visit(songHost);
    await t.pressInStream('.show-start');
    await t.running();
    await t.pause(500);
    const state = (): Promise<{ off: boolean; hidden: boolean; title: string }> => t.v(`(function(){var b=document.getElementById('lbSpk');return {off:b.getAttribute('aria-pressed')!=='true',hidden:b.offsetParent===null,title:b.title}})()`);
    const st = await state();
    // The press was in the stream's document. Chrome counts it for the whole page, and the host
    // passes the right to play on (allow="autoplay"), so it sounds here as well.
    check('started above the stream, Chrome lets it sound too, and the control says so', !st.hidden && !st.off && st.title === 'Sound is on', JSON.stringify(st));
    t.done();

    // An iPhone ignores the volume a page sets and says nothing about it.
    const i = await visit(songHost);
    await i.pressInStream(`[data-view="${tok('uncleaned')}"]`);
    await i.until(() => i.cls('ready'));
    await i.v(`(function(){Object.defineProperty(HTMLMediaElement.prototype,'volume',{configurable:true,get:function(){return 1;},set:function(){}});
      var make=AudioContext.prototype.createGain;AudioContext.prototype.createGain=function(){var g=make.call(this);window.__gain=g;window.__ctx=this;return g;};})()`);
    await i.pressInView('#lbShow');
    const level = (): Promise<{ v: number; state: string }> => i.v(`({v:window.__gain?window.__gain.gain.value:-1,state:window.__ctx?window.__ctx.state:''})`);
    check('a device that ignores the volume a page sets (an iPhone): the same 0.36, another way', await i.until(async () => { const l = await level(); return l.state === 'running' && near(l.v, 0.36, 0.001); }, 3000), JSON.stringify(await level()));
    await i.b.key('Escape', 'Escape', 27);
    check('and it fades out there too', await i.until(async () => (await level()).v < 0.001, 2000));
    i.done();

    // A page nobody has pressed anything on: the browser refuses.
    const u = await visit(songHost);
    await u.b.send('Page.navigate', { url: `${STREAM}/embed/${stage.open}?view=lightbox&item=${tok('uncleaned')}` }, u.b.page);
    await u.real(() => u.b.run<boolean>(u.b.page, `document.getElementById('lb').classList.contains('ready')`));
    // The stream's frame went with the page it stood in.
    u.forget(u.stream);
    await u.take(u.b.page);
    await u.b.run(u.b.page, `document.getElementById('lbShow').click()`);
    await u.pause(700);
    const mute = (): Promise<{ off: boolean; title: string; runs: boolean }> => u.b.run(u.b.page, `(function(){var b=document.getElementById('lbSpk');return {off:b.getAttribute('aria-pressed')!=='true',title:b.title,runs:document.getElementById('lb').classList.contains('show')&&!document.getElementById('lbBarShow').classList.contains('held')}})()`);
    const no = await mute();
    check('where the browser refuses, the show runs silent and the control says that plainly', no.off && no.title === 'Sound is off' && no.runs, JSON.stringify(no));
    if (shots) await u.b.shot(join(shots, 'sound-off.png'));
    const p = await u.place(u.b.page, '#lbSpk');
    await u.b.click(p?.x ?? 0, p?.y ?? 0);
    check('one press on the sound control, and it sounds', await u.until(async () => !(await mute()).off, 2000));
    check('no error in any document', [s, t, i, u].every((x) => x.b.errors.length === 0), [s, t, i, u].flatMap((x) => x.b.errors).join(' | '));
    u.done();
  }

  /* ══ 4. Reduced motion, a phone, light ════════════════════════════════════ */
  async function others(): Promise<void> {
    const check = checker('4. Reduced motion, a phone, a host that does not answer');
    const r = await visit(silentHost, { extra: ['--force-prefers-reduced-motion'] });
    await r.pressInStream('.show-start');
    await r.running();
    const cut = await r.pass('text');
    check('reduced motion: one picture gives way to the next', nameOf(cut.look.text) === 'animated');
    check('with no zoom and no blur in any frame', cut.moved === 0 && cut.blurred === 0, `${String(cut.moved)} ${String(cut.blurred)}`);
    check('in a fade: for its time both are there', (await r.v<number>(`document.querySelectorAll('.lb-old').length`)) === 1 && (await r.v<number>(`document.querySelector('.lb-old').getAnimations()[0].effect.getTiming().duration`)) === 400);
    await r.pause(600);
    check('and then only the new one', (await r.v<number>(`document.querySelectorAll('.lb-old').length`)) === 0);
    r.done();

    const m = await visit(silentHost, { width: 390, height: 844, mobile: true });
    await m.pressInStream('.show-start');
    check('a phone: it starts', await m.running());
    await m.pause(500);
    await m.shot('phone-running');
    check('the picture is whole on the screen', await m.v<boolean>(`(function(){var r=document.getElementById('lbFrame').getBoundingClientRect();return r.left>=-6&&r.right<=innerWidth+6&&r.top>=0&&r.bottom<=innerHeight})()`));
    await m.pause(2600);
    check('nothing leaves by itself where no movement could bring it back', !(await m.cls('idle')) && (await m.v<string>(`getComputedStyle(document.getElementById('lbBarShow')).visibility`)) === 'visible');
    const phone = JSON.parse(await m.v<string>(`(function(){var b=document.getElementById('lbBarShow').getBoundingClientRect(),h=document.getElementById('lbHold').getBoundingClientRect(),f=document.getElementById('lbFrame').getBoundingClientRect(),w=document.getElementById('lbShowWord');return JSON.stringify({h:b.height,hold:h.width,above:f.bottom<=b.top,word:getComputedStyle(w).display})})()`)) as { h: number; hold: number; above: boolean; word: string };
    check('sixty pixels high, buttons of 52, the picture above it, and Stop without its word', phone.h === 60 && phone.hold === 52 && phone.above && phone.word === 'none', JSON.stringify(phone));
    const pause = await m.place(await m.view(), '#lbHold');
    await m.press(pause?.x ?? 0, pause?.y ?? 0);
    await m.pause(100);
    check('a tap on Pause pauses', (await m.held()) && !(await m.hidden()));
    await m.press(195, 420);
    check('and a tap on the picture closes', await m.closed());
    m.done();

    const q = await visit(silentHost, { path: '/silent' });
    await q.pressInStream('.show-start');
    // Here the view is a frame inside the stream's own document.
    const inside = (e: string): Promise<boolean> => q.b.run<boolean>(q.stream, `(function(){var f=document.querySelector('iframe.lb-view');var d=f&&f.contentDocument;return !!d&&${e}})()`);
    check('a host that does not answer: the show runs inside the stream frame', await q.until(() => inside(`d.getElementById('lb').classList.contains('show')`)));
    q.done();
    check('no error in any document', [r, m, q].every((x) => x.b.errors.length === 0), [r, m, q].flatMap((x) => x.b.errors).join(' | '));
  }

  /** Where the picture and the instrument stand, and what the view says of itself. */
  interface Stand { l: number; t: number; w: number; h: number; mid: number; bar: number; up: boolean; tilt: number[]; cls: string; ui: number }
  const STAND = `(function(){var c=document.getElementById('lbFrame').style.transform,m=/translate3d\\(([-\\d.]+)px, ?([-\\d.]+)px, ?0(?:px)?\\) scale\\(([\\d.]+)\\)/.exec(c),f=document.getElementById('lbFrame'),w=parseFloat(f.style.width)*m[3],h=parseFloat(f.style.height)*m[3];
    var b=document.getElementById('lbBarShow').getBoundingClientRect(),r=/rotateX\\(([-\\d.]+)deg\\) rotateY\\(([-\\d.]+)deg\\)/.exec(document.getElementById('lbTilt').style.transform)||[0,0,0];
    return {l:+m[1],t:+m[2],w:w,h:h,mid:+m[2]+h/2,bar:b.top,up:b.top<innerHeight,tilt:[+r[1],+r[2]],cls:document.getElementById('lb').className,ui:+getComputedStyle(document.getElementById('lbUi')).opacity};})()`;

  /* ══ 6. By hand ═══════════════════════════════════════════════════════════ */
  async function byHand(): Promise<void> {
    const check = checker('6. By hand: the same cut, and every press counts (CCB-S6-030)');
    const s = await visit(silentHost);
    const text = (): Promise<string> => s.v<string>(`document.getElementById('lbText').textContent`);
    const open = async (what: string): Promise<void> => {
      await s.pressInStream(`[data-view="${what}"]`);
      await s.until(() => s.cls('ready'));
      await s.pause(1300);
    };
    await open(tok('animated'));
    await s.seconds(0.4);
    const before = await s.v<Look>('__look()');
    check('it rests at its own size, sharp', before.z === 1 && before.a === 0 && before.f === 1, JSON.stringify(before));
    await s.b.key('ArrowRight', 'ArrowRight', 39);
    const cut = await s.pass('text', 3);
    check('Next: 0.35 s to scale 2.4, drawn by the blur alone, on both sides of the cut', near(cut.s, 0.37, 0.04) && near(cut.before.z, 2.4, 0.002) && near(cut.look.z, 2.4, 0.002) && cut.before.a === 1 && cut.look.a === 1 && cut.before.f === 0, JSON.stringify(cut));
    await s.shot('hand-cut-peak');
    const l = await s.seconds(0.7);
    check('0.65 s later it stands, sharp, and stays', l.z === 1 && l.a === 0 && l.f === 1 && (await s.seconds(1)).z === 1, JSON.stringify(l));
    check('the information has come back with it', (await s.v<Stand>(STAND)).cls === 'lb ready');
    await s.pause(400);
    await s.b.key('ArrowRight', 'ArrowRight', 39);
    const soft = await s.v<string>(`(function(){var seen=[];for(var i=0;i<22;i++){__clock.step(1000/60);var l=__look();seen.push([l.z,l.a])}return JSON.stringify(seen)})()`);
    const steps = JSON.parse(soft) as [number, number][];
    const first = steps.find((x) => x[1] > 0);
    check('nothing turns soft before it moves: the blur layer comes in while the picture already grows', (first?.[0] ?? 0) > 1.004 && steps.some((x) => x[1] > 0 && x[1] < 1), soft);
    await s.seconds(1);
    s.done();

    const q = await visit(silentHost);
    const at = (): Promise<string> => q.v<string>(`document.getElementById('lbText').textContent`);
    await q.pressInStream(`[data-view="${tok('uncleaned')}"]`);
    await q.until(() => q.cls('ready'));
    await q.pause(900);
    // Newest to oldest by hand: uncleaned, the song's cover, upright, video, animated, square, wide, portrait.
    await q.v(`window.__film=[];(function g(){var v=document.querySelector('#lbMedia video');window.__film.push([document.getElementById('lb').classList.contains('cutting'),!v||v.paused,!!v]);requestAnimationFrame(g)})()`);
    const next = await q.place(await q.view(), '#lbNext');
    for (let i = 0; i < 3; i++) {
      await q.b.click(next?.x ?? 0, next?.y ?? 0);
      await q.pause(70);
    }
    check('three quick presses on Next land three on', (await q.until(async () => (await at()) === 'A wide video.', 5000)) && !(await q.hidden()), await at());
    const plays = await q.until(() => q.v<boolean>(`(function(){var v=document.querySelector('#lbMedia video');return !!v&&!v.paused&&v.currentTime>0})()`), 6000);
    const film = await q.v<string>(`(function(){var f=window.__film;return JSON.stringify({carried:f.some(function(x){return x[0]&&x[2]}),ran:f.some(function(x){return x[0]&&!x[1]})})})()`);
    const reel = JSON.parse(film) as { carried: boolean; ran: boolean };
    check('a video stands still through every cut and plays once it has landed', !reel.ran && plays, `${film} ${String(plays)}`);
    // The arrow stands where this picture ends, which is not where the last one did.
    const here = await q.place(await q.view(), '#lbNext');
    await q.b.click(here?.x ?? 0, here?.y ?? 0);
    await q.pause(110);
    await q.b.click(here?.x ?? 0, here?.y ?? 0);
    await q.pause(100);
    check('two quick presses on Next do not close the view, although the picture is no longer there', !(await q.hidden()) && (await q.cls('cutting')));
    await q.until(async () => (await at()).startsWith('A small square'), 4000);
    check('  and go two on', (await at()).startsWith('A small square'), await at());
    check('  and the video that was running stood still from the first moment', !(await q.v<boolean>(`window.__film.some(function(x){return x[0]&&!x[1]})`)));
    await q.pause(1100);
    await q.b.key('ArrowRight', 'ArrowRight', 39);
    await q.pause(120);
    await q.press(12, 400);
    await q.pause(60);
    await q.press(640, 400);
    await q.pause(700);
    check('a press beside the picture or on it during a cut does not close it', !(await q.hidden()) && (await at()) === 'A wide one.', await at());
    await q.pause(700);
    for (let i = 0; i < 10; i++) await q.b.key('ArrowLeft', 'ArrowLeft', 37);
    check('ten presses back run to the first and stop there', (await q.until(async () => (await at()) === 'Served as it came.', 9000)) && !(await q.hidden()), await at());
    await q.pause(1000);
    check('  and it rests', (await q.v<string>(`document.getElementById('lbFrame').style.transform`)).includes('scale(1)') && !(await q.cls('cutting')));
    // The tilt answers the mouse only on the picture.
    await q.at(520, 300);
    await q.pause(500);
    const on = await q.v<Stand>(STAND);
    await q.at(20, 300);
    await q.pause(700);
    const off = await q.v<Stand>(STAND);
    check('beside the picture the mouse tilts nothing, on it it does', Math.abs(on.tilt[0] ?? 0) + Math.abs(on.tilt[1] ?? 0) > 0.5 && off.tilt.every((x) => x === 0), JSON.stringify([on.tilt, off.tilt]));
    await q.b.key('ArrowRight', 'ArrowRight', 39);
    await q.pause(150);
    await q.b.key('Escape', 'Escape', 27);
    check('the keyboard is never held back: Escape in a cut closes', await q.closed());
    check('no error in any document', s.b.errors.concat(q.b.errors).length === 0, s.b.errors.concat(q.b.errors).join(' | '));
    q.done();
    void text;

    const m = await visit(silentHost, { width: 390, height: 844, mobile: true });
    await m.pressInStream(`[data-view="${tok('animated')}"]`);
    await m.until(() => m.cls('ready'));
    await m.pause(900);
    await m.swipe(300, 420, 90, 425);
    await m.pause(90);
    await m.swipe(300, 420, 90, 425);
    const mt = (): Promise<string> => m.v<string>(`document.getElementById('lbText').textContent`);
    check('two quick swipes on a phone go two on', (await m.until(async () => (await mt()) === 'A wide one.', 5000)) && !(await m.hidden()), await mt());
    m.done();
  }

  /* ══ 7. The light ═════════════════════════════════════════════════════════ */
  async function light(): Promise<void> {
    const check = checker('7. The light');
    const s = await visit(silentHost);
    await s.pressInStream(`[data-view="${tok('uncleaned')}"]`);
    await s.until(() => s.cls('ready'));
    check('the light takes over from the still glow', await s.awaited(() => lit(s)));
    await s.pause(2500);
    const bright = async (name: string, box: { x: number; y: number; w: number; h: number }): Promise<number> => {
      const file = join(stage.mediaRoot, `${name}.png`);
      await s.b.shot(file);
      const { data } = await sharp(file).extract({ left: Math.round(box.x), top: Math.round(box.y), width: Math.max(1, Math.round(box.w)), height: Math.max(1, Math.round(box.h)) }).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true });
      return data.reduce((a, x) => a + x, 0) / data.length;
    };
    const f = await s.v<Stand>(STAND);
    const short = Math.min(s.width, s.height);
    const edge = { x: f.l - short * 0.03, y: f.t + f.h * 0.2, w: short * 0.02, h: f.h * 0.6 };
    const rest = await bright('rest', edge);
    await s.shot('light-rest');
    // The picture taken away: what stood under it?
    await s.v(`document.getElementById('lbFrame').style.visibility='hidden'`);
    await s.pause(120);
    const inset = short * 0.06;
    const under = await bright('under', { x: f.l + inset, y: f.t + inset, w: f.w - 2 * inset, h: f.h - 2 * inset });
    const beside = await bright('beside', { x: f.l - short * 0.08, y: f.t, w: short * 0.06, h: f.h });
    await s.shot('light-without-the-picture');
    await s.v(`document.getElementById('lbFrame').style.visibility=''`);
    check('it shines beside the picture', beside > 25, `${beside.toFixed(1)} of 255`);
    check('and under the picture it is dark: hidden, no bright rectangle shows', under < 12 && under < beside / 4, `${under.toFixed(1)} under, ${beside.toFixed(1)} beside`);
    const alive = await s.v<number[]>(`(function(){var c=document.getElementById('lbLight');return [c.width,c.height]})()`);
    check('drawn small: at most 960 points along the long side', Math.max(...alive) <= 960 && Math.max(...alive) > 100, alive.join('x'));
    // Held in a pull it is not at rest: the rim goes, the wide light stays.
    await s.b.mouse('mouseMoved', 640, 400);
    await s.b.mouse('mousePressed', 640, 400);
    for (let i = 1; i <= 6; i++) {
      await s.b.mouse('mouseMoved', 640, 400 + i * 3, true);
      await s.pause(16);
    }
    await s.pause(500);
    const g = await s.v<Stand>(STAND);
    const pulled = await bright('pulled', { x: g.l - short * 0.03, y: g.t + g.h * 0.2, w: short * 0.02, h: g.h * 0.6 });
    await s.b.mouse('mouseMoved', 640, 401, true);
    await s.b.mouse('mouseReleased', 640, 401);
    check('the bright rim is there only at rest', rest > pulled * 1.25, `${rest.toFixed(1)} at rest, ${pulled.toFixed(1)} in a pull`);
    await s.pause(400);
    if (!(await s.hidden())) await s.b.key('Escape', 'Escape', 27);
    await s.closed();
    check('no error in any document', s.b.errors.length === 0, s.b.errors.join(' | '));
    s.done();

    // Begun above the stream no row lends the light its first colours. The picture is a slate blue.
    const n = await visit(silentHost);
    await n.pressInStream('.show-start');
    await n.running();
    await n.awaited(() => lit(n));
    await n.pause(2500);
    const file = join(stage.mediaRoot, 'tint.png');
    await n.b.shot(file);
    const at = await n.v<Stand>(STAND);
    const { data } = await sharp(file).extract({ left: Math.round(at.l - 60), top: Math.round(at.t + 40), width: 50, height: Math.round(at.h - 80) }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const mean = [0, 1, 2].map((c) => data.reduce((a, x, i) => (i % 3 === c ? a + x : a), 0) / (data.length / 3));
    check('it has the picture\'s own colours on every way in', (mean[2] ?? 0) > (mean[0] ?? 0) && (mean[0] ?? 0) < (mean[1] ?? 0) * 1.2, mean.map((x) => x.toFixed(0)).join());
    n.done();

    const o = await visit(silentHost, { extra: ['--disable-3d-apis'] });
    await o.pressInStream(`[data-view="${tok('uncleaned')}"]`);
    await o.until(() => o.cls('ready'));
    check('where it cannot be drawn the still glow stands there, as before', await o.until(async () => (await o.v<number>(`+document.getElementById('lbAura').style.opacity`)) > 0.95, 3000), await o.v<string>(`document.getElementById('lbAura').style.opacity`));
    await o.b.key('ArrowRight', 'ArrowRight', 39);
    check('  and the cut is there all the same', await o.until(async () => (await o.v<string>(`document.getElementById('lbText').textContent`)) === 'Midnight Carriage by cannatoshi', 4000));
    o.done();
  }

  /* ══ 8. The string ════════════════════════════════════════════════════════ */
  async function string(): Promise<void> {
    const check = checker('8. The instrument: one rule everywhere on the string');
    const s = await visit(songHost);
    await s.pressInStream(`[data-view="${tok('uncleaned')}"]`);
    await s.until(() => s.cls('ready'));
    await s.v(`(function(){window.__audio=[];var A=window.Audio;window.Audio=function(x){var a=new A(x);window.__audio.push(a);return a;};})()`);
    await s.pressInView('#lbShow');
    await s.running();
    await s.at(640, 740);
    await s.pause(900);
    interface Bar { n: number; volume: number; pressed: string; w: number; h: number; mid: number; hold: number; spk: number; num: string; said: string }
    const read = (): Promise<Bar> =>
      s.v<Bar>(`(function(){var c=document.getElementById('lbStr'),r=c.getBoundingClientRect(),b=document.getElementById('lbBarShow').getBoundingClientRect(),h=document.getElementById('lbHold').getBoundingClientRect(),k=document.getElementById('lbSpk').getBoundingClientRect();
        return {n:+c.getAttribute('aria-valuenow'),volume:window.__audio[0]?window.__audio[0].volume:-1,pressed:document.getElementById('lbSpk').getAttribute('aria-pressed'),w:b.width,h:b.height,mid:r.left+r.width/2-innerWidth/2,hold:h.width+(h.right<r.left?0:1000),spk:k.width+(k.left>r.right?0:1000),num:document.getElementById('lbNum').textContent,said:c.getAttribute('aria-valuetext')};})()`);
    let b = await read();
    check('720 wide, 72 high, Pause on the left, the speaker on the right, both 64, the string in the middle', b.w === 720 && b.h === 72 && b.hold === 64 && b.spk === 64 && Math.abs(b.mid) < 1, JSON.stringify(b));
    check('it begins at 60, and 0.36 is heard', b.n === 60 && b.num === '60' && (await s.until(async () => near((await read()).volume, 0.36, 0.001), 2500)), JSON.stringify(await read()));
    await s.shot('instrument');
    const c = await s.place(await s.view(), '#lbStr');
    const cx = c?.x ?? 0;
    const cy = c?.y ?? 0;
    const half = (c?.w ?? 0) / 2 - 15 - 44;
    const pull = async (from: number, by: number): Promise<number> => {
      const a = (await read()).n;
      await s.at(from, cy);
      await s.b.mouse('mousePressed', from, cy);
      for (let i = 1; i <= 6; i++) await s.b.mouse('mouseMoved', from + (by * i) / 6, cy, true);
      await s.b.mouse('mouseReleased', from + by, cy);
      await s.pause(60);
      return (await read()).n - a;
    };
    const step = half / 5;
    const said: Record<string, number> = {
      'right half pulled right': await pull(cx + 140, step),
      'right half pulled left': await pull(cx + 140, -step),
      'left half pulled left': await pull(cx - 140, -step),
      'left half pulled right': await pull(cx - 140, step),
    };
    check('to the right louder, to the left quieter, on both halves, by the distance pulled', said['right half pulled right'] === 20 && said['right half pulled left'] === -20 && said['left half pulled left'] === -20 && said['left half pulled right'] === 20, JSON.stringify(said));
    const press = async (x: number): Promise<number> => {
      const a = (await read()).n;
      await s.b.click(x, cy);
      await s.pause(60);
      return (await read()).n - a;
    };
    check('a press alone: one step quieter on the left half, one louder on the right', (await press(cx - 120)) === -10 && (await press(cx + 120)) === 10);
    const wheel = async (d: number): Promise<number> => {
      const a = (await read()).n;
      await s.b.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: cx, y: cy, deltaX: 0, deltaY: d }, s.b.page);
      await s.pause(160);
      return (await read()).n - a;
    };
    check('the wheel: up louder, down quieter', (await wheel(-100)) === 5 && (await wheel(100)) === -5);
    const key = async (k: string, vk: number): Promise<number> => {
      const a = (await read()).n;
      await s.b.key(k, k, vk);
      await s.pause(60);
      return (await read()).n - a;
    };
    await s.b.click(640, 300).catch(() => undefined);
    s.done();

    const t = await visit(songHost);
    await t.pressInStream(`[data-view="${tok('uncleaned')}"]`);
    await t.until(() => t.cls('ready'));
    await t.pressInView('#lbShow');
    await t.running();
    await t.pause(500);
    const n = (): Promise<number> => t.v<number>(`+document.getElementById('lbStr').getAttribute('aria-valuenow')`);
    await t.b.key('ArrowUp', 'ArrowUp', 38);
    const up = await n();
    await t.b.key('ArrowDown', 'ArrowDown', 40);
    await t.b.key('ArrowDown', 'ArrowDown', 40);
    check('the arrow keys up and down, wherever the keyboard is', up === 65 && (await n()) === 55, `${String(up)} ${String(await n())}`);
    await t.v(`document.getElementById('lbStr').focus()`);
    await t.b.key('ArrowRight', 'ArrowRight', 39);
    const right = await n();
    const same = await t.v<string>(`document.getElementById('lbText').textContent`);
    await t.b.key('End', 'End', 35);
    const end = await n();
    await t.b.key('Home', 'Home', 36);
    check('on the string itself it is a slider: the arrows, End and Home', right === 60 && end === 100 && (await n()) === 0 && same === 'Served as it came.', `${String(right)} ${String(end)} ${same}`);
    check('  and is told as one', (await t.v<string>(`(function(){var c=document.getElementById('lbStr');return [c.getAttribute('role'),c.getAttribute('aria-label'),c.getAttribute('aria-valuetext')].join('|')})()`)) === 'slider|Volume|0 percent');
    await t.pressInView('#lbSpk');
    await t.pause(80);
    check('the speaker turns it off', (await t.v<string>(`document.getElementById('lbStr').getAttribute('aria-valuetext')`)) === '0 percent, Sound is off');
    await t.b.key('ArrowUp', 'ArrowUp', 38);
    await t.pause(120);
    check('changing the level while it is off turns it on', (await n()) === 5 && (await t.v<string>(`document.getElementById('lbSpk').getAttribute('aria-pressed')`)) === 'true');
    check('no error in any document', s.b.errors.concat(t.b.errors).length === 0, s.b.errors.concat(t.b.errors).join(' | '));
    t.done();
    b = { ...b };
    void key;
  }

  /* ══ 9. The band ══════════════════════════════════════════════════════════ */
  async function band(): Promise<void> {
    const check = checker('9. The instrument and the picture share the screen');
    const s = await visit(songHost);
    await s.pressInStream('.show-start');
    await s.running();
    await s.at(640, 380);
    await s.pause(900);
    const look = (): Promise<Stand> => s.v<Stand>(STAND);
    const shown = await look();
    check('while it is shown the picture ends above it', shown.up && shown.t + shown.h <= shown.bar, JSON.stringify(shown));
    await s.v(`(function(){window.__way=[];(function g(){var c=document.getElementById('lbFrame'),m=/translate3d\\([-\\d.]+px, ?([-\\d.]+)px, ?0(?:px)?\\) scale\\(([\\d.]+)\\)/.exec(c.style.transform);window.__way.push([Math.round((+m[1]+parseFloat(c.style.height)*m[2]/2)*10)/10,document.getElementById('lb').classList.contains('idle')]);requestAnimationFrame(g)})()})()`);
    check('after two seconds without movement it leaves', await s.until(() => s.cls('idle'), 3000));
    await s.pause(800);
    const gone = await look();
    check('and the picture takes the middle of the screen', !gone.up && near(gone.mid, 400, 1) && shown.mid < 380, JSON.stringify([shown.mid, gone.mid]));
    const way = [...new Set((JSON.parse(await s.v<string>('JSON.stringify(window.__way)')) as [number, boolean][]).filter((x) => x[1]).map((x) => x[0]))];
    const jump = Math.max(...way.slice(1).map((x, i) => Math.abs(x - (way[i] ?? x))));
    check('it glides there: many places on the way, no jump', way.length > 12 && jump < 16, `${String(way.length)} places, largest step ${jump.toFixed(1)} px`);
    await s.shot('band-idle');
    await s.at(660, 390);
    await s.pause(800);
    const back = await look();
    check('on movement it returns, and the picture makes room again', back.up && back.t + back.h <= back.bar, JSON.stringify(back));
    await s.at(8, 300);
    check('the mouse beside the picture: the controls leave after a third of a second', await s.until(() => s.cls('away'), 900));
    await s.pause(800);
    const away = await look();
    check('  the picture is in the middle and stands straight', !away.up && near(away.mid, 400, 1) && away.tilt.every((x) => x === 0) && away.ui === 0, JSON.stringify(away));
    await s.at(640, 380);
    await s.pause(800);
    const here = await look();
    check('  back on it: the controls and the room', here.up && here.t + here.h <= here.bar && here.ui > 0.95, JSON.stringify(here));
    // Straight down from the picture to the instrument.
    for (let y = 400; y <= 750; y += 25) {
      await s.at(640, y);
      await s.pause(40);
    }
    await s.pause(2600);
    check('the way down to it and the instrument itself count as on the picture', !(await s.cls('away')) && !(await s.cls('idle')) && (await look()).up);
    await s.b.key('ArrowRight', 'ArrowRight', 39);
    await s.pause(1300);
    check('after a cut the next picture stands above it too', await s.v<boolean>(`(function(){var a=${STAND};return a.t+a.h<=a.bar})()`));
    await s.pressInView('#lbShow');
    await s.pause(900);
    const ended = await look();
    check('Stop ends the show, not the view: the instrument goes, the picture takes the middle', !(await s.hidden()) && !ended.cls.includes('show') && !ended.up && near(ended.mid, 400, 40), JSON.stringify(ended));
    s.done();

    const q = await visit(silentHost);
    await q.at(30, 300);
    await q.pressInStream('.show-start');
    await q.v(`(function(){window.__on=0;window.__off=0;(function g(){var l=document.getElementById('lb').classList;if(l.contains('show')&&!window.__on)window.__on=performance.now();if(l.contains('away')&&!window.__off)window.__off=performance.now();requestAnimationFrame(g)})()})()`);
    await q.running();
    await q.at(8, 300);
    await q.at(9, 301);
    check('begun with the mouse beside the picture, the instrument leaves by itself', await q.until(() => q.cls('away'), 5000));
    const seen = await q.v<number>('window.__off-window.__on');
    check('  but not before it was seen for 2.6 seconds', seen > 2400 && seen < 4500, String(seen));
    check('no error in any document', s.b.errors.concat(q.b.errors).length === 0, s.b.errors.concat(q.b.errors).join(' | '));
    q.done();
  }

  /* ══ 10. Texts ════════════════════════════════════════════════════════════ */
  async function words(): Promise<void> {
    const check = checker('10. Texts');
    const s = await visit(silentHost);
    await s.pressInStream('.show-start');
    await s.running();
    interface Cap { cls: string; who: string; words: string[]; seen: number; delay: string[]; room: boolean; opacity: number }
    const cap = (): Promise<Cap> =>
      s.v<Cap>(`(function(){var c=document.getElementById('lbCap'),w=[].slice.call(c.querySelectorAll('.w')),r=c.getBoundingClientRect(),f=document.getElementById('lbFrame').getBoundingClientRect();return {cls:c.className,who:(c.querySelector('.cap-who')||{}).textContent||'',words:w.map(function(x){return x.textContent}),seen:w.filter(function(x){return +getComputedStyle(x).opacity>.95}).length,delay:w.slice(0,3).map(function(x){return getComputedStyle(x).transitionDelay.split(',')[0]}),room:r.top>=f.top-1&&r.bottom<=f.bottom+1,opacity:+getComputedStyle(c).opacity};})()`);
    let c = await cap();
    check('on: the words of the picture, in their order, under the sender\'s name', c.cls === 'cap in' && c.who === 'Bob' && c.words.join(' ') === 'Served as it came.', JSON.stringify(c));
    check('one after another, 46 ms apart', c.delay.join() === '0s,0.046s,0.092s', c.delay.join());
    await s.at(640, 380);
    await s.pause(300);
    check('never over the information on the picture: while that is shown they are not', (await cap()).opacity < 0.05 || (await s.cls('idle')));
    await s.until(() => s.cls('idle'), 3000);
    await s.pause(500);
    c = await cap();
    check('once the controls are gone they are there, on the picture', c.opacity === 1 && c.room && c.seen === 4, JSON.stringify(c));
    await s.shot('caption');
    const name = (): Promise<string> => s.v<string>(`document.getElementById('lbText').textContent`);
    await s.v(`window.__caps=[];(function g(){var l=document.getElementById('lb');window.__caps.push([Math.round(performance.now()),document.getElementById('lbCap').className,l.classList.contains('cutting')]);requestAnimationFrame(g)})()`);
    await s.until(async () => (await name()) !== 'Served as it came.', 6000);
    const times = JSON.parse(await s.v<string>('JSON.stringify(window.__caps)')) as [number, string, boolean][];
    const out = times.find((x) => x[1].includes('out'))?.[0] ?? 0;
    const rush = times.find((x) => x[2])?.[0] ?? 0;
    check('they leave about half a second before the rush', rush - out > 400 && rush - out < 700, String(rush - out));
    for (let i = 0; i < 4; i++) {
      await s.b.key('ArrowRight', 'ArrowRight', 39);
      await s.pause(60);
    }
    check('a post that is only words has a slide of its own', await s.until(async () => (await name()).startsWith('Plain words'), 9000), await name());
    await s.pause(1900);
    c = await cap();
    check('its words stand large in the middle of a card', c.cls === 'cap big in' && c.words.join(' ') === 'Plain words, nothing to open.' && c.room && c.seen === c.words.length, JSON.stringify(c));
    const card = await s.v<string>(`(function(){var e=document.querySelector('#lbMedia>*'),t=document.querySelector('.cap-text');return [e.tagName,e.getAttribute('aria-label'),document.getElementById('lbText').hidden,parseFloat(getComputedStyle(t).fontSize)>40,document.getElementById('lbDown').hidden].join('|')})()`);
    check('  told to whoever cannot see it, not doubled by the picture\'s own text, nothing to download', card === 'CANVAS|Ada: Plain words, nothing to open.|true|true|true', card);
    await s.shot('words');
    const hidden = (): Promise<string> => s.b.run<string>(s.stream, `[].slice.call(document.querySelectorAll('.lb-away')).map(function(n){return n.className+' in '+n.closest('.item').id}).join()`);
    check('in the stream its own words have made room for it', (await hidden()) === `body lb-away in msg-${String(ids.text)}`, await hidden());
    await s.b.key('Escape', 'Escape', 27);
    const at = (await s.log()).length;
    check('closed from there it flies back to that post', (await s.closed()) && (await s.v<boolean>('true')) && (await hidden()) === '', String(at));
    const flew = JSON.parse(await s.b.run<string>(s.b.page, `(function(){var m=window.fullViewLog.filter(function(x){return x.data.cinderellaEmbedLightboxAt}).pop();return JSON.stringify(m.data.cinderellaEmbedLightboxAt)})()`)) as { item: string; rect: { w: number } | null };
    check('  to where its words stand', flew.item === tok('text') && (flew.rect?.w ?? 0) > 100, JSON.stringify(flew));
    s.done();

    const o = await visit(silentHost);
    await o.pressInStream(`[data-view="${tok('portrait')}"]`);
    await o.until(() => o.cls('ready'));
    await o.pause(600);
    await o.pressInView('#lbShow');
    await o.running();
    await o.pause(300);
    const text = (): Promise<string> => o.v<string>(`document.getElementById('lbText').textContent`);
    await o.b.key('ArrowRight', 'ArrowRight', 39);
    await o.until(async () => (await text()).startsWith('Plain words'), 4000);
    await o.pause(900);
    const switched = (): Promise<string> => o.v<string>(`(function(){var b=document.getElementById('lbTexts');return b.getAttribute('aria-pressed')+' '+b.title})()`);
    check('the switch stands in the top right group and says that texts are shown', (await switched()) === 'true Texts are shown');
    await o.pressInView('#lbTexts');
    check('pressed on a slide of words, that one gives way at once', await o.until(async () => !(await text()).startsWith('Plain words'), 2500), await text());
    await o.pause(1200);
    check('  and no words come', (await switched()) === 'false Texts are hidden' && !(await o.v<string>(`document.getElementById('lbCap').className`)).includes(' in'));
    await o.b.key('ArrowLeft', 'ArrowLeft', 37);
    await o.pause(700);
    const round: string[] = [];
    for (let i = 0; i < 6; i++) {
      await o.b.key('ArrowRight', 'ArrowRight', 39);
      const was = await text();
      await o.until(async () => (await text()) !== was, 4000);
      round.push(nameOf(await text()));
      await o.pause(750);
    }
    check('posts of words are skipped now', round.length === 6 && !round.includes('text') && round.includes('portrait') && round.includes('uncleaned'), round.join());
    await o.pressInView('#lbTexts');
    await o.pause(700);
    check('a second press brings the words back', (await switched()) === 'true Texts are shown' && (await o.v<string>(`document.getElementById('lbCap').className`)).startsWith('cap in'));
    check('no error in any document', s.b.errors.concat(o.b.errors).length === 0, s.b.errors.concat(o.b.errors).join(' | '));
    o.done();
  }

  /* ══ 11. Reduced motion ═══════════════════════════════════════════════════ */
  async function still(): Promise<void> {
    const check = checker('11. Reduced motion');
    const s = await visit(songHost, { extra: ['--force-prefers-reduced-motion'] });
    await s.pressInStream(`[data-view="${tok('animated')}"]`);
    await s.until(() => s.cls('ready'));
    await s.awaited(() => lit(s));
    await s.pause(1500);
    // The light is asked whether it still changes by comparing two pictures of the same corner.
    const corner = async (n: string): Promise<Buffer> => {
      const file = join(stage.mediaRoot, `${n}.png`);
      await s.b.shot(file);
      return sharp(file).extract({ left: 10, top: 10, width: 200, height: 200 }).removeAlpha().raw().toBuffer();
    };
    const a = await corner('rm1');
    await s.pause(700);
    const b = await corner('rm2');
    check('the light is there and stands still', a.equals(b) && a.some((x) => x > 30), String(a.equals(b)));
    const text = (): Promise<string> => s.v<string>(`document.getElementById('lbText').textContent`);
    await s.v(`window.__m=[];(function g(){window.__m.push(document.getElementById('lbFrame').style.transform.replace(/.*scale/,''));requestAnimationFrame(g)})()`);
    await s.b.key('ArrowRight', 'ArrowRight', 39);
    check('by hand: a plain swap', (await s.until(async () => (await text()).startsWith('A small square'), 2000)) && (await s.v<number>(`document.querySelectorAll('.lb-old').length`)) === 0 && [...new Set(JSON.parse(await s.v<string>('JSON.stringify(window.__m)')) as string[])].every((x) => x === '(1)'));
    await s.pause(400);
    await s.pressInView('#lbShow');
    await s.running();
    await s.pause(200);
    const first = await s.v<Stand>(STAND);
    check('the instrument is simply there, and the picture above it', first.up && first.t + first.h <= first.bar, JSON.stringify(first));
    const w = await s.v<string>(`(function(){var c=document.getElementById('lbCap');return c.className+' '+[].slice.call(c.querySelectorAll('.w')).every(function(x){return +getComputedStyle(x).opacity===1})})()`);
    check('the words are simply there', w === 'cap in true', w);
    await s.until(() => s.cls('idle'), 3000);
    await s.pause(60);
    const gone = await s.v<Stand>(STAND);
    check('and when it goes the picture stands in the middle, without a glide', !gone.up && near(gone.mid, 400, 1), JSON.stringify(gone));
    check('no error in any document', s.b.errors.length === 0, s.b.errors.join(' | '));
    s.done();
  }

  /* ══ 12. Late steps ═══════════════════════════════════════════════════════ */
  async function late(): Promise<void> {
    const check = checker('12. A step that comes late changes nothing');
    // The same walk twice: a cut by hand, the controls leaving, a pause in the show and its cut.
    const walk = async (tardy: boolean): Promise<{ drawn: string[]; took: number }> => {
      const s = await visit(silentHost, { late: tardy });
      await s.pressInStream(`[data-view="${tok('animated')}"]`);
      await s.until(() => s.cls('ready'));
      await s.pause(1500);
      const drawn: string[] = [];
      const film = async (frames: number): Promise<void> => {
        for (let i = 0; i < frames; i++) {
          await s.pause(FRAME);
          drawn.push(await s.v<string>(`(function(){var l=__look(),f=document.getElementById('lbFrame').style.transform.replace(/-?[\\d.]+/g,function(x){return (+x).toFixed(1)});return [l.text.slice(0,12),l.z.toFixed(2),l.a.toFixed(2),l.f,document.getElementById('lb').className,f].join('|')})()`));
        }
      };
      const began = Date.now();
      await s.b.key('ArrowRight', 'ArrowRight', 39);
      await film(80);
      await s.b.key(' ', 'Space', 32);
      await film(40);
      const took = Date.now() - began;
      s.done();
      return { drawn, took };
    };
    const onTime = await walk(false);
    const tardy = await walk(true);
    const first = onTime.drawn.findIndex((x, i) => x !== tardy.drawn[i]);
    check('frame for frame the same is drawn', first < 0, `frame ${String(first)}: ${onTime.drawn[first] ?? ''} / ${tardy.drawn[first] ?? ''}`);
    check('CONTROL: something moved, and a cut was in it', new Set(onTime.drawn).size > 40 && new Set(onTime.drawn.map((x) => x.split('|')[0])).size >= 2, String(new Set(onTime.drawn).size));
    check('CONTROL: the steps were late', tardy.took > onTime.took + 1500, `${String(onTime.took)} ${String(tardy.took)}`);
  }

  /* ══ 5. Taken back, and switched off ══════════════════════════════════════ */
  async function gone(): Promise<void> {
    const check = checker('5. A picture that is taken back, and the setting switched off');
    const s = await visit(silentHost);
    await s.pressInStream('.show-start');
    await s.running();
    await s.seconds(1);
    // The next one is on the view's own desk by now: decoded, one second into the drift.
    await s.pause(900);
    await s.seconds(0.5);
    await db.query('UPDATE messages SET deleted = TRUE WHERE id = $1', [ids.animated]);
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) seen.push(nameOf((await s.pass('text', 14)).look.text));
    check('taken back while it was already decoded, it never comes', !seen.includes('animated') && new Set(seen).size === 5, seen.join());
    await db.query('UPDATE messages SET deleted = FALSE WHERE id = $1', [ids.animated]);
    s.done();

    await set(stage.limited, (x) => ({ ...x, enabled: false }));
    const o = await visit(silentHost);
    check('switched off: no button above the stream', (await o.b.run<number>(o.stream, `document.querySelectorAll('.show-start').length`)) === 0);
    await o.pressInStream(`[data-view="${tok('uncleaned')}"]`);
    await o.until(() => o.cls('ready'));
    check('and no control in the view', await o.v<boolean>(`document.getElementById('lbShow').hidden`));
    await o.b.key(' ', 'Space', 32);
    await o.pause(150);
    check('and the space bar does not start one', !(await o.cls('show')));
    o.done();
    await set(stage.limited, (x) => ({ ...x, enabled: true }));
    check('no error in any document', s.b.errors.concat(o.b.errors).filter((e) => !/404/.test(e)).length === 0, s.b.errors.concat(o.b.errors).join(' | '));
  }

  const parts: Record<string, () => Promise<void>> = { motion, hands, sound, others, cut: byHand, light, string, band, texts: words, still, late, gone };
  const asked = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const want = (n: string): boolean => asked.length === 0 || asked.includes(n);
  // One browser at a time: somebody works on this machine. The last part changes what the others
  // look at.
  const queue = Object.keys(parts).filter((n) => n !== 'gone' && want(n));
  for (const n of queue) await parts[n]?.();
  if (want('gone')) await gone();
  for (const [part, lines] of Object.entries(say)) console.log(`\n${part}\n${lines.join('\n')}`);
  console.log(failures === 0 ? '\nAll slideshow browser checks passed.' : `\n${String(failures)} slideshow browser check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  for (const [part, lines] of Object.entries(say)) console.log(`\n${part}\n${lines.join('\n')}`);
  console.error(e);
  process.exit(1);
});
