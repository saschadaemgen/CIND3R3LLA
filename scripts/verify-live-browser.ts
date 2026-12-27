/**
 * The living menu in a REAL Chrome (CCB-S6-042, D-304): the pulse is read out of its own picture.
 *
 *   it runs, and a beat enters at the right and leaves to the left; amber, flat and dashed in
 *   trouble; nothing is asked for and nothing drawn while the tab is hidden, or once the session has
 *   ended; with reduced motion it stands and is drawn anew when something happens; on a phone it is
 *   in the header; on a low window the pages come first and nothing lies over them.
 *
 * Needs Chrome and Node 22; not in the offline set.
 */

import { status } from '../src/web/status.js';
import { pulse } from '../src/live/pulse.js';
import { buildPreviewApp } from './lib/preview-app.js';
import { launch, sleep, type Browser } from './lib/chrome.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}
const PORT = 8951;
const BASE = `http://127.0.0.1:${String(PORT)}`;

/** The drawn line: per column its height above the middle, how many columns are drawn, its colour. */
const LINE = (which: string): string => `(() => { const c = document.querySelector('${which}'); const w = c.width, h = c.height; if (!w) return { up: [], drawn: 0, colour: [0,0,0], w: 0 };
  const d = c.getContext('2d').getImageData(0, 0, w, h).data; const up = []; let drawn = 0, colour = [0,0,0], best = 0;
  for (let x = 0; x < w; x++) { let top = -1; for (let y = 0; y < h; y++) { const i = (y*w+x)*4; if (d[i+3] > 120) { if (top < 0) top = y; if (d[i+3] > best) { best = d[i+3]; colour = [d[i], d[i+1], d[i+2]]; } } } if (top >= 0) drawn++; up.push(top < 0 ? 0 : h/2 - top); }
  return { up, drawn, colour, w }; })()`;
interface Line { up: number[]; drawn: number; colour: number[]; w: number }
/** Where the line has a peak, from the right edge. */
const peak = (l: Line): number | null => {
  const m = Math.max(...l.up);
  return m < 7 ? null : l.w - l.up.indexOf(m);
};

async function main(): Promise<void> {
  const { app, db } = await buildPreviewApp(PORT, true);
  let asked = 0;
  app.addHook('onRequest', (req, _r, done) => {
    if (req.url === '/panel/live.json') asked++;
    done();
  });
  await app.listen({ host: '127.0.0.1', port: PORT });
  status.botRunning([]);
  status.simplex.version = '7.2.0';
  let b: Browser = await launch({ width: 1280, height: 1100, port: 9951 });
  const run = <T>(js: string): Promise<T> => b.run<T>(b.page, js);
  const go = async (path: string): Promise<void> => {
    await b.send('Page.navigate', { url: `${BASE}${path}` }, b.page);
    await sleep(700);
  };
  const until = async (is: () => Promise<boolean>, ms = 9000): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) if (await is()) return true;
    return false;
  };
  const menu = '.side [data-pulse]';
  const line = (): Promise<Line> => run<Line>(LINE(menu));

  console.log('\n1. It runs');
  await go('/preview-login');
  await go('/home');
  const quiet = await line();
  check('a line across the whole menu, in the accent, with nothing on it', quiet.drawn === quiet.w && quiet.w > 200 && peak(quiet) === null && Math.abs((quiet.colour[0] ?? 0) - 235) < 12 && Math.abs((quiet.colour[1] ?? 0) - 76) < 12, `${String(quiet.drawn)} of ${String(quiet.w)}, ${quiet.colour.join()}`);
  pulse.arrived(4, null);
  check('a message is a beat', await until(async () => peak(await line()) !== null));
  const from = peak(await line()) ?? 0;
  check('it comes in at the right', from < 60, `${String(from)} px from the right`);
  await sleep(1500);
  const then = peak(await line()) ?? 0;
  check('and runs to the left', then > from + 20, `${String(from)} px, then ${String(then)} px`);
  let release: () => void = () => undefined;
  const work = pulse.handling(4, () => {
    pulse.modelCalled();
    return new Promise<void>((r) => (release = r));
  });
  check('while she answers it says so and in which group', await until(async () => (await run<string>(`document.querySelector('.pls-t').textContent`)).replace(/\s+/g, ' ').trim() === 'Answering in Cyb3rD3sk'));
  const rough = (l: Line): number => l.up.slice(-40).slice(1).reduce((n, y, i) => n + Math.abs(y - (l.up.slice(-40)[i] ?? 0)), 0);
  check('and the line trembles', await until(async () => rough(await line()) > 25), String(rough(quiet)));
  release();
  await work;
  check('then she is awake again', await until(async () => /^Awake/.test(await run<string>(`document.querySelector('.pls-t').textContent.trim()`))));

  console.log('\n2. Trouble');
  status.botFailed('x');
  check('not running: amber, flat and dashed', await until(async () => {
    const l = await line();
    return l.drawn > l.w * 0.4 && l.drawn < l.w * 0.75 && Math.max(...l.up) <= 2 && (l.colour[0] ?? 0) > 220 && (l.colour[1] ?? 0) > 140 && (l.colour[2] ?? 255) < 90;
  }), JSON.stringify((await line()).colour));
  check('and in words', /^Not running since \d\d:\d\d$/.test((await run<string>(`document.querySelector('.pls-t').textContent`)).replace(/\s+/g, ' ').trim()));
  status.botRunning([]);
  await until(async () => /^Awake/.test(await run<string>(`document.querySelector('.pls-t').textContent.trim()`)));

  console.log('\n3. Little effort');
  const count = async (ms: number): Promise<number> => {
    const n = asked;
    await sleep(ms);
    return asked - n;
  };
  const shown = await count(8300);
  check('one request about every four seconds', shown >= 2 && shown <= 3, String(shown));
  const size = await run<number>(`fetch('/panel/live.json').then((r) => r.text()).then((t) => t.length)`);
  check('a small one', size < 2000, `${String(size)} characters`);
  const hide = (hidden: boolean): Promise<unknown> => run(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${String(hidden)} }); document.dispatchEvent(new Event('visibilitychange'))`);
  await hide(true);
  await sleep(200);
  const drawn = JSON.stringify(await line());
  check('nothing is asked for while the tab is hidden', (await count(5000)) === 0);
  check('and nothing drawn', JSON.stringify(await line()) === drawn);
  await hide(false);
  check('it goes on when the tab is seen again', await until(async () => JSON.stringify(await line()) !== drawn, 2000));
  await db.query(`UPDATE admin_sessions SET last_seen_at = now() - interval '400 days'`);
  await until(async () => /signed out/.test(await run<string>(`document.querySelector('.pls-t').textContent`)));
  check('once the session has ended it says so and asks no more', (await count(5000)) === 0);

  console.log('\n4. Reduced motion');
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, b.page);
  await go('/preview-login');
  await go('/home');
  await sleep(300);
  const stands = JSON.stringify(await line());
  await sleep(1200);
  check('the line stands', JSON.stringify(await line()) === stands && (await line()).drawn > 200);
  pulse.arrived(4, null);
  check('and is drawn anew when something happened', await until(async () => peak(await line()) !== null));

  console.log('\n5. Where it stands');
  const place = `(() => { const q = (s) => document.querySelector(s).getBoundingClientRect(); const side = document.querySelector('.side'); return { page: q('.side-scroll').bottom, foot: q('.side-foot').top, end: q('.side-foot').bottom, view: innerHeight, scrolls: side.scrollHeight > side.clientHeight + 1, over: [...document.querySelectorAll('.nv, .gh')].filter((e) => { const r = e.getBoundingClientRect(); return e.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }) && r.height > 0 && r.bottom > q('.side-foot').top + 1; }).length }; })()`;
  type Place = { page: number; foot: number; end: number; view: number; scrolls: boolean; over: number };
  let p = await run<Place>(place);
  check('the four lines stand at the foot of a high window', !p.scrolls && Math.abs(p.end - p.view) < 2 && p.over === 0, JSON.stringify(p));
  await b.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 560, deviceScaleFactor: 1, mobile: false }, b.page);
  await go('/engine/models');
  p = await run<Place>(place);
  check('on a low one the pages come first and nothing lies over them', p.scrolls && p.over === 0 && p.foot >= p.page - 1, JSON.stringify(p));
  await go('/engine/bot-setup');
  check('and the page one is on is in view', await run<boolean>(`(() => { const r = document.querySelector('.nv[aria-current=page]').getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 64; })()`));
  check('its name and the pulse stay reachable: the name on top', await run<boolean>(`document.querySelector('.side > .brand').getBoundingClientRect().top === 0`));
  b.close();

  b = await launch({ width: 390, height: 844, port: 9952, mobile: true });
  await go('/preview-login');
  await go('/home');
  const head = await run<Line>(LINE('.top [data-pulse]'));
  const top = await run<{ y: number; h: number; w: number; label: string; menu: number }>(`(() => { const r = document.querySelector('.plh').getBoundingClientRect(); return { y: r.top, h: document.querySelector('.top').offsetHeight, w: r.width, label: document.querySelector('.plh').getAttribute('aria-label'), menu: document.documentElement.scrollWidth }; })()`);
  check('on a phone the pulse stands in the header, and nothing is pushed out', head.drawn > 50 && top.y >= 0 && top.y < top.h && top.menu === 390 && /^Awake since/.test(top.label), JSON.stringify(top));
  await run(`document.querySelector('[data-menu-open]').click()`);
  await sleep(700);
  check('and the four lines in the opened menu', await run<boolean>(`[...document.querySelectorAll('.lv')].length >= 3 && document.querySelector('.lv').getBoundingClientRect().left >= 0`));
  check('no page reported an error', b.errors.filter((e) => !/40[134]/.test(e)).length === 0, b.errors.slice(0, 3).join(' | '));
  b.close();
  await app.close();
  console.log(failures === 0 ? '\nLive menu in a browser: PASSED\n' : `\nLive menu in a browser: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
