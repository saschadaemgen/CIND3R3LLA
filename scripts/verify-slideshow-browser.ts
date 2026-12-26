/**
 * The slideshow in a real Chrome (CCB-S6-027, D-289). The companion of `verify:slideshow`, for
 * what only a browser can decide: the real server with real pictures, the stream framed in a
 * host page of another origin.
 *
 *   - both ways of starting it, and the contract with the host unchanged by a word;
 *   - the picture's real scale on the screen and the real pixels at the cut, with the page's
 *     clock held by this check, so "0.65 s" is 0.65 s;
 *   - a picture that is still loading delays the cut; one that was taken back never comes;
 *   - pause, continue, Previous, Next, the wrap, every way of closing;
 *   - the song: where Chrome lets it sound and where not, one sound at a time, its end;
 *   - reduced motion, a phone, the setting off, and nothing stored. Full screen only against a
 *     stand-in: a headless Chrome grants it to no page.
 *
 * NOT in the offline set: it needs a Chrome (CHROME_PATH), Node 22 and ffmpeg. It cannot judge
 * how the motion looks. `SHOW_SHOTS=<folder>` keeps the stills around the cuts for that.
 *
 * `SHOW_SONG=<file.mp3>` plays that song instead of a drawn-up note.
 *
 *   npx tsx scripts/verify-slideshow-browser.ts
 */

import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { buildStage, releaseTrack } from './lib/full-view-stage.js';
import { serveHost } from './lib/full-view-host.js';
import { findChrome, launch, sleep, type Browser } from './lib/chrome.js';
import { viewToken } from '../src/web/front/full-view.js';
import { getEmbedInstance, updateEmbedInstance, type EmbedSettings } from '../src/db/embeds.js';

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
const near = (a: number, b: number, by: number): boolean => Math.abs(a - b) <= by;

/**
 * Takes the page's clock: time passes only when `__step(ms)` says so, and every step draws one
 * frame. Pictures and answers still arrive in real time.
 */
const CLOCK = `(function(){if(window.__step)return;var real=window.requestAnimationFrame.bind(window),V=performance.now(),q=[];
window.__real=real;performance.now=function(){return V;};window.requestAnimationFrame=function(f){q.push(f);return q.length;};
window.__look=function(){var c=document.getElementById('lbBlur'),f=document.getElementById('lbFrame'),m=/scale\\(([\\d.]+)\\)/.exec(f.style.transform);var name=document.querySelector('#lbText').textContent;
  return {z:m?+m[1]:0,a:+c.style.opacity||0,f:+f.style.opacity,text:name,idle:document.getElementById('lb').classList.contains('idle')};};
window.__step=function(ms){V+=ms;var r=q;q=[];r.forEach(function(f){f(V);});return window.__look();};
/* Sixty frames a second until the picture changes ('text'), the zoom is at its peak ('peak') or the time is up. */
window.__pass=async function(stop,most){var before=window.__look(),moved=0,blurred=0,n=Math.round(most*60);
  for(var i=1;i<=n;i++){var l=window.__step(1000/60);if(l.z!==1)moved++;if(l.a!==0)blurred++;
    if(stop==='text'&&l.text!==before.text||stop==='peak'&&l.z>=2.3999)return {s:i/60,look:l,before:before,moved:moved,blurred:blurred};
    before=l;if(i%4===0)await new Promise(function(r){setTimeout(r,6)});}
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
  const stage = await buildStage({ origin: STREAM });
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
  await set(stage.open, (s) => ({ ...s, trackId: songId }));
  const songHost = await hostFor(stage.open);
  const tok = (n: keyof typeof ids): string => viewToken(ids[n]);
  const shots = process.env['SHOW_SHOTS'] ?? null;
  if (shots) mkdirSync(shots, { recursive: true });
  let port = 9700 + Math.floor(Math.random() * 200);
  const errors: string[] = [];

  async function visit(host: string, o: { width?: number; height?: number; mobile?: boolean; extra?: string[]; path?: string } = {}) {
    const width = o.width ?? 1280;
    const height = o.height ?? 800;
    const b: Browser = await launch({ port: port++, width, height, ...(o.mobile ? { mobile: true } : {}), ...(o.extra ? { extra: o.extra } : {}) });
    await b.send('Page.navigate', { url: host + (o.path ?? '/dark') }, b.page);
    const stream = await b.frame((u) => u.includes('view=frame'));
    const until = async (what: () => Promise<boolean>, ms = 8000): Promise<boolean> => {
      for (let waited = 0; waited < ms; waited += 60) {
        if (await what().catch(() => false)) return true;
        await sleep(60);
      }
      return false;
    };
    await until(() => b.run<boolean>(stream, `!!window.cinderellaStream&&document.querySelectorAll('[data-view]').length>0`));
    await sleep(700);
    const place = async (session: string, sel: string) =>
      JSON.parse(await b.run<string>(session, `(function(){var e=document.querySelector(${JSON.stringify(sel)});if(!e)return 'null';var r=e.getBoundingClientRect();return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height});})()`)) as { x: number; y: number; w: number; h: number } | null;
    const press = (x: number, y: number): Promise<void> => (o.mobile ? b.tap(x, y) : b.click(x, y));
    const pressInStream = async (sel: string): Promise<void> => {
      const f = JSON.parse(await b.run<string>(b.page, `(function(){var r=document.getElementById('cinderella-stream').getBoundingClientRect();return JSON.stringify({x:r.left,y:r.top})})()`)) as { x: number; y: number };
      const p = await place(stream, sel);
      if (!p) throw new Error(`${sel} is not in the stream`);
      const down = f.y + p.y - height / 2;
      if (f.y + p.y > height - 60 || f.y + p.y < 20) {
        await b.run(b.page, `scrollTo(0, scrollY + ${String(down)})`);
        await sleep(900);
        return pressInStream(sel);
      }
      await press(f.x + p.x, f.y + p.y);
    };
    let session: string | null = null;
    const view = async (): Promise<string> => (session ??= await b.frame((u) => u.includes('view=lightbox')));
    const v = async <T>(e: string): Promise<T> => b.run<T>(await view(), e);
    const cls = async (c: string): Promise<boolean> => v<boolean>(`document.getElementById('lb').classList.contains('${c}')`);
    const pressInView = async (sel: string): Promise<void> => {
      if (!o.mobile) await b.mouse('mouseMoved', width / 2 + 3, height / 2 + 3);
      await sleep(60);
      const p = await place(await view(), sel);
      if (!p || p.w === 0) throw new Error(`${sel} is not shown`);
      await press(p.x, p.y);
      await sleep(80);
    };
    const running = (): Promise<boolean> => until(() => cls('show'));
    const hidden = (): Promise<boolean> => v<boolean>(`document.getElementById('lb').hidden`);
    const closed = (): Promise<boolean> => until(hidden);
    const pass = (stop: 'text' | 'peak' | 'time', most = 20): Promise<Passed> => v<Passed>(`__pass('${stop}',${String(most)})`);
    const seconds = async (n: number): Promise<Look> => (await pass('time', n)).look;
    const shot = async (name: string): Promise<void> => {
      if (!shots) return;
      await v(`new Promise(function(r){(window.__real||requestAnimationFrame)(function(){(window.__real||requestAnimationFrame)(function(){r(1)})})})`);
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
    return { b, stream, width, height, until, place, press, pressInStream, pressInView, view, v, cls, running, hidden, closed, pass, seconds, shot, log, done };
  }

  const TEXT: Record<string, string> = {
    uncleaned: 'Served as it came.',
    animated: 'It moves.',
    square: 'A small square picture',
    wide: 'A wide one.',
    portrait: 'A portrait picture',
  };
  const ORDER = ['uncleaned', 'animated', 'square', 'wide', 'portrait'];
  const nameOf = (text: string): string => ORDER.find((k) => text.startsWith(TEXT[k] ?? '?')) ?? text;

  /* ══ 1. From above the stream, held by the clock ══════════════════════════ */
  async function motion(): Promise<void> {
    const check = checker('1. Started above the stream; the motion on the screen');
    const s = await visit(silentHost);
    await s.pressInStream('.show-start');
    check('it starts', await s.running());
    await s.v(CLOCK);
    const first = await s.v<Look>('__look()');
    check('with the newest picture, sharp', nameOf(first.text) === 'uncleaned' && first.a === 0 && first.z < 1.06, JSON.stringify(first));
    const order = await s.log();
    check(
      'the contract with the host is the one there was',
      order.filter((m) => m !== 'view>LightboxReady').join(' ') ===
        'stream>EmbedLightboxWarm stream>EmbedLightbox >streamEmbedLightboxOpened >viewLightboxShow view>LightboxShown >streamEmbedLightboxShown',
      order.join(' '),
    );
    check('without a song there is no sound control', await s.v<boolean>(`document.getElementById('lbSong').hidden`));
    check('the play control has become a pause', (await s.v<string>(`document.getElementById('lbShow').title`)) === 'Pause the slideshow');
    const seen = [nameOf(first.text)];
    for (let c = 1; c <= 6; c++) {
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
      // Pictures load and the server confirms them in real time, and this clock runs faster
      // than that: a little late is this check's doing. The exact five are in the other one.
      await sleep(500);
      const peak = await s.pass('peak');
      const due = 0.7 + (c === 1 ? 2 : 0) + peak.s;
      check(`cut ${String(c)}: the next one is due five seconds after it`, due > 4.9 && due < 5.4, String(due));
      await s.shot(`cut${String(c)}-e-last`);
    }
    check('the order is the stream\'s, without videos and covers, and it goes round', seen.join() === [...ORDER, 'uncleaned', 'animated'].join(), seen.join());

    // The next picture is held back on its way: this one keeps drifting.
    await s.seconds(0.7);
    await s.v(`(function(){var f=window.fetch;window.__held=[];window.fetch=function(u,o){if(!/\\/media\\//.test(u))return f(u,o);return new Promise(function(ok,no){window.__held.push(function(){f(u,o).then(ok,no)})})};
      var d=HTMLImageElement.prototype.decode;HTMLImageElement.prototype.decode=function(){var me=this;return new Promise(function(ok,no){window.__held.push(function(){d.call(me).then(ok,no)})})};window.__let=function(){window.fetch=f;HTMLImageElement.prototype.decode=d;window.__held.forEach(function(g){g()});};})()`);
    // The one after the next has not been asked for yet, so take one cut first.
    await s.pass('text');
    const at = await s.seconds(0.7);
    const wait = await s.seconds(6.5);
    check('a picture that is not there yet: no cut, no blank, the drift goes on', wait.text === at.text && wait.z > 1.08 && wait.a === 0 && wait.f === 1, JSON.stringify(wait));
    await s.v('__let()');
    await sleep(500);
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
      await sleep(150);
    };
    await open();
    check('the view stands open as before, with one more control', !(await s.cls('show')) && !(await s.v<boolean>(`document.getElementById('lbShow').hidden`)) && (await s.v<string>(`document.getElementById('lbShow').title`)) === 'Slideshow');
    check('and none of the show\'s own', await s.v<boolean>(`document.getElementById('lbFull').hidden&&document.getElementById('lbSong').hidden`));
    await s.shot('view-control');
    await s.pressInView('#lbShow');
    check('its press starts the show with the picture that is open', (await s.running()) && nameOf((await s.v<string>(`document.getElementById('lbText').textContent`))) === 'uncleaned');
    await sleep(1200);
    const z = (): Promise<string> => s.v<string>(`document.getElementById('lbFrame').style.transform`);
    const a0 = await z();
    await sleep(120);
    check('CONTROL: the picture moves', (await z()) !== a0);
    await s.b.key(' ', 'Space', 32);
    await sleep(60);
    const still = await z();
    await sleep(700);
    check('the space bar holds it where it is', (await z()) === still && !still.includes('scale(1)') && !(await s.cls('running')), still);
    await s.shot('paused');
    await sleep(2200);
    check('while it stands the controls stay', !(await s.cls('idle')));
    await s.b.key('ArrowRight', 'ArrowRight', 39);
    check('Next while paused: the cut, and it stays paused', (await s.until(async () => nameOf(await s.v<string>(`document.getElementById('lbText').textContent`)) === 'animated', 4000)) && !(await s.cls('running')));
    await sleep(900);
    await s.b.key(' ', 'Space', 32);
    await sleep(80);
    check('and again: it goes on', await s.cls('running'));
    await s.v(`window.__t=null;(function g(){var c=+document.getElementById('lbBlur').style.opacity||0;if(c>0&&window.__t===null)window.__t=performance.now();if(document.getElementById('lbText').textContent!==window.__was&&window.__was&&!window.__cut)window.__cut=performance.now();window.__was=window.__was||document.getElementById('lbText').textContent;requestAnimationFrame(g)})()`);
    await sleep(1300);
    await s.pressInView('#lbNext');
    await s.until(async () => (await s.v<number>('window.__cut||0')) > 0, 3000);
    const took = await s.v<number>('window.__cut-window.__t');
    check('Next during the drift: the cut within the shortened rush', took > 100 && took < 420, String(took));
    check('and it carries on from there', nameOf(await s.v<string>(`document.getElementById('lbText').textContent`)) === 'square' && (await s.cls('running')));
    await sleep(900);
    await s.pressInView('#lbPrev');
    check('Previous goes back', await s.until(async () => nameOf(await s.v<string>(`document.getElementById('lbText').textContent`)) === 'animated', 3000));
    await sleep(700);
    await s.b.mouse('mouseMoved', 500, 420);
    check('the controls leave after two seconds without movement', await s.until(() => s.cls('idle'), 2600));
    await s.shot('idle');
    await s.b.mouse('mouseMoved', 520, 430);
    await sleep(60);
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
          await sleep(16);
        }
        await s.b.mouse('mouseReleased', cx + 10, cy + 160);
      }],
    ];
    for (const [name, act] of ways) {
      if (await s.hidden()) {
        await open();
        await s.pressInView('#lbShow');
        await s.running();
        await sleep(500);
      }
      const from = (await s.log()).length;
      await act();
      const gone = await s.closed();
      await sleep(300);
      const these = (await s.log()).slice(from).filter((m) => !/Shown/.test(m));
      const ended = await s.v<boolean>(`!document.getElementById('lb').classList.contains('show')&&(+document.getElementById('lbBlur').style.opacity||0)===0&&document.getElementById('lbUi').parentNode.id==='lbSlide'`);
      check(`${name}: closes the view and ends the show`, gone && ended && these.join(' ') === CLOSE, `${String(gone)} ${String(ended)} ${these.join(' ')}`);
      check(`${name}: every row picture is back`, (await s.b.run<number>(s.stream, `document.querySelectorAll('.lb-away').length`)) === 0);
    }
    await open();
    check('opened again it is the ordinary view, at its own size', (await s.until(async () => /scale\(1\)/.test(await z()), 3000)) && !(await s.cls('show')), await z());
    // Closing in the very middle of a cut.
    await s.pressInView('#lbShow');
    await s.running();
    await sleep(700);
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
      s.v<Heard>(`(function(){var a=window.__audio[0],b=document.getElementById('lbSong');return {n:window.__audio.length,paused:a?a.paused:true,volume:a?a.volume:0,loop:a?a.loop:false,at:a?a.currentTime:0,src:a?a.src:'',off:b.classList.contains('off'),title:b.title,hidden:b.hidden};})()`);
    await s.pressInStream(`[data-view="${tok('uncleaned')}"]`);
    await s.until(() => s.cls('ready'));
    await s.v(SPY);
    await s.b.run(s.stream, `(function(){var q=window.cinderellaStream.quiet;window.__quiet=0;window.cinderellaStream.quiet=function(){window.__quiet++;q();}})()`);
    await s.pressInView('#lbShow');
    await s.running();
    check('started inside the view, Chrome lets it sound', await s.until(async () => { const h = await heard(); return !h.paused && !h.off && near(h.volume, 0.4, 0.001); }, 3000), JSON.stringify(await heard()));
    let h = await heard();
    await sleep(400);
    check('at 40 percent of full volume, and no louder', near((await heard()).volume, 0.4, 0.001), String((await heard()).volume));
    await s.v('(function(){var a=window.__audio[0];a.currentTime=a.duration-0.6;})()');
    const wrapped = await s.until(async () => { const x = await heard(); return !x.paused && x.at > 0.1 && x.at < 2; }, 4000);
    check('from its end it goes back to its start and plays on', wrapped, JSON.stringify(await heard()));
    check('the control is there and says so', !h.hidden && h.title === 'Sound is on', h.title);
    check('it loops, and it is the instance\'s own address with no track in it', h.loop && h.src.endsWith('/slideshow/song'), h.src);
    check('it silenced the stream', (await s.b.run<number>(s.stream, 'window.__quiet')) > 0);
    await s.b.key(' ', 'Space', 32);
    await sleep(250);
    h = await heard();
    check('a pause fades it: after 250 ms it is quieter and still there', !h.paused && h.volume < 0.34 && h.volume > 0.05, JSON.stringify(h));
    check('and then it is paused', await s.until(async () => (await heard()).paused, 1500));
    const stood = (await heard()).at;
    await s.b.key(' ', 'Space', 32);
    check('continued, it goes on where it was', await s.until(async () => { const x = await heard(); return !x.paused && x.at > stood && near(x.volume, 0.4, 0.001); }, 3000));
    await s.pressInView('#lbSong');
    check('the control turns it off', (await s.until(async () => (await heard()).paused, 1500)) && (await heard()).title === 'Sound is off' && (await s.cls('running')));
    await s.pressInView('#lbSong');
    check('and on again', await s.until(async () => { const x = await heard(); return !x.paused && !x.off; }, 1500));
    await s.v('window.cinderellaQuiet()');
    check('a sound that starts in the stream silences the song', (await s.until(async () => (await heard()).paused, 1500)) && (await heard()).off);
    await s.pressInView('#lbSong');
    await s.until(async () => (await heard()).volume > 0.36, 2000);
    await s.b.key('Escape', 'Escape', 27);
    await s.closed();
    check('closing the view ends it, after its fade', (await s.until(async () => (await heard()).paused, 1500)) && (await heard()).n === 1);
    s.done();

    const t = await visit(songHost);
    await t.pressInStream('.show-start');
    await t.running();
    await sleep(500);
    const state = (): Promise<{ off: boolean; hidden: boolean; title: string }> => t.v(`(function(){var b=document.getElementById('lbSong');return {off:b.classList.contains('off'),hidden:b.hidden,title:b.title}})()`);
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
    check('a device that ignores the volume a page sets (an iPhone): the same 40 percent, another way', await i.until(async () => { const l = await level(); return l.state === 'running' && near(l.v, 0.4, 0.001); }, 3000), JSON.stringify(await level()));
    await i.b.key('Escape', 'Escape', 27);
    check('and it fades out there too', await i.until(async () => (await level()).v < 0.001, 2000));
    i.done();

    // A page nobody has pressed anything on: the browser refuses.
    const u = await visit(songHost);
    await u.b.send('Page.navigate', { url: `${STREAM}/embed/${stage.open}?view=lightbox&item=${tok('uncleaned')}` }, u.b.page);
    await u.until(() => u.b.run<boolean>(u.b.page, `document.getElementById('lb').classList.contains('ready')`));
    await u.b.run(u.b.page, `document.getElementById('lbShow').click()`);
    await sleep(700);
    const mute = (): Promise<{ off: boolean; title: string; runs: boolean }> => u.b.run(u.b.page, `(function(){var b=document.getElementById('lbSong');return {off:b.classList.contains('off'),title:b.title,runs:document.getElementById('lb').classList.contains('running')}})()`);
    const no = await mute();
    check('where the browser refuses, the show runs silent and the control says that plainly', no.off && no.title === 'Sound is off' && no.runs, JSON.stringify(no));
    if (shots) await u.b.shot(join(shots, 'sound-off.png'));
    const p = await u.place(u.b.page, '#lbSong');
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
    await r.v(CLOCK);
    const cut = await r.pass('text');
    check('reduced motion: one picture gives way to the next', nameOf(cut.look.text) === 'animated');
    check('with no zoom and no blur in any frame', cut.moved === 0 && cut.blurred === 0, `${String(cut.moved)} ${String(cut.blurred)}`);
    check('in a fade: for its time both are there', (await r.v<number>(`document.querySelectorAll('.lb-old').length`)) === 1 && (await r.v<number>(`document.querySelector('.lb-old').getAnimations()[0].effect.getTiming().duration`)) === 400);
    await sleep(600);
    check('and then only the new one', (await r.v<number>(`document.querySelectorAll('.lb-old').length`)) === 0);
    r.done();

    const m = await visit(silentHost, { width: 390, height: 844, mobile: true });
    await m.pressInStream('.show-start');
    check('a phone: it starts', await m.running());
    await sleep(500);
    await m.shot('phone-running');
    check('the picture is whole on the screen', await m.v<boolean>(`(function(){var r=document.getElementById('lbFrame').getBoundingClientRect();return r.left>=-6&&r.right<=innerWidth+6&&r.top>=0&&r.bottom<=innerHeight})()`));
    check('the information leaves after two seconds', await m.until(() => m.cls('idle'), 3000));
    await sleep(500);
    const op = (sel: string): Promise<number> => m.v<number>(`+getComputedStyle(document.querySelector('${sel}')).opacity`);
    check('the controls stay, faint: without a hover nothing else could bring them back', (await op('#lbDock')) === 0 && near(await op('.lb-tools'), 0.5, 0.01) && (await op('#lbUi')) === 1);
    await m.shot('phone-idle');
    const pause = await m.place(await m.view(), '#lbShow');
    await m.press(pause?.x ?? 0, pause?.y ?? 0);
    await sleep(100);
    check('so a tap on Pause pauses', !(await m.cls('running')) && !(await m.hidden()));
    await m.press(195, 420);
    check('and a tap on the picture closes', await m.closed());
    m.done();

    const q = await visit(silentHost, { path: '/silent' });
    await q.pressInStream('.show-start');
    // Here the view is a frame inside the stream's own document.
    const inside = (e: string): Promise<boolean> => q.b.run<boolean>(q.stream, `(function(){var f=document.querySelector('iframe.lb-view');var d=f&&f.contentDocument;return !!d&&${e}})()`);
    check('a host that does not answer: the show runs inside the stream frame', await q.until(() => inside(`d.getElementById('lb').classList.contains('running')`)));
    q.done();
    check('no error in any document', [r, m, q].every((x) => x.b.errors.length === 0), [r, m, q].flatMap((x) => x.b.errors).join(' | '));
  }

  /* ══ 5. Taken back, and switched off ══════════════════════════════════════ */
  async function gone(): Promise<void> {
    const check = checker('5. A picture that is taken back, and the setting switched off');
    const s = await visit(silentHost);
    await s.pressInStream('.show-start');
    await s.running();
    await s.v(CLOCK);
    await s.seconds(1);
    // The next one is on the view's own desk by now: decoded, one second into the drift.
    await sleep(900);
    await s.seconds(0.5);
    await db.query('UPDATE messages SET deleted = TRUE WHERE id = $1', [ids.animated]);
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) seen.push(nameOf((await s.pass('text', 14)).look.text));
    check('taken back while it was already decoded, it never comes', !seen.includes('animated') && new Set(seen).size === 4, seen.join());
    await db.query('UPDATE messages SET deleted = FALSE WHERE id = $1', [ids.animated]);
    s.done();

    await set(stage.limited, (x) => ({ ...x, enabled: false }));
    const o = await visit(silentHost);
    check('switched off: no button above the stream', (await o.b.run<number>(o.stream, `document.querySelectorAll('.show-start').length`)) === 0);
    await o.pressInStream(`[data-view="${tok('uncleaned')}"]`);
    await o.until(() => o.cls('ready'));
    check('and no control in the view', await o.v<boolean>(`document.getElementById('lbShow').hidden`));
    await o.b.key(' ', 'Space', 32);
    await sleep(150);
    check('and the space bar does not start one', !(await o.cls('show')));
    o.done();
    await set(stage.limited, (x) => ({ ...x, enabled: true }));
    check('no error in any document', s.b.errors.concat(o.b.errors).filter((e) => !/404/.test(e)).length === 0, s.b.errors.concat(o.b.errors).join(' | '));
  }

  // Two browsers at a time; the last part changes what the others look at, so it goes alone.
  await Promise.all([motion().then(others), sound().then(hands)]);
  await gone();
  for (const [part, lines] of Object.entries(say)) console.log(`\n${part}\n${lines.join('\n')}`);
  console.log(failures === 0 ? '\nAll slideshow browser checks passed.' : `\n${String(failures)} slideshow browser check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  for (const [part, lines] of Object.entries(say)) console.log(`\n${part}\n${lines.join('\n')}`);
  console.error(e);
  process.exit(1);
});
