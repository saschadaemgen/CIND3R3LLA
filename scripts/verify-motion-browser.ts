/**
 * How the panel moves, in a REAL Chrome (CCB-S6-047, D-312, quicker since CCB-S6-059, D-323): what only
 * a browser can say.
 *
 *   1. CHANGING PAGES: the old page fades and does not travel, the new one settles from 12 px in at
 *      most ten steps and can be read from its first frame, from the left on the way back; the head stands still between tabs; reading a
 *      page again moves nothing; a press and a scroll work while it settles.
 *   2. ASKING: the answer in the button's place, a double click that confirms nothing, the keyboard,
 *      nine seconds, Escape, a refusal said in the row, a removed row that closes while its word stays.
 *   3. EVERY PLACE that asks is pressed. A window of the browser's own turns this red.
 *   4. Without motion everything is there at once; without the browser's page change it settles the same.
 *
 * What moves is read off the animations themselves and not waited for, so a busy machine cannot turn
 * this red. Needs Chrome and Node 22; not in the offline set. `MOTION_SHOTS=<folder>` keeps pictures.
 */

import { join } from 'node:path';
import { buildPreviewApp } from './lib/preview-app.js';
import { launch, sleep, type Browser } from './lib/chrome.js';
import { ALL_PAGES } from '../src/web/panel/structure.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

const PORT = 8973;
const BASE = `http://127.0.0.1:${String(PORT)}`;
const SHOTS = process.env['MOTION_SHOTS'];

/** Holds what a page change moves, the moment it begins, and writes down what it is. */
const HOLD = `(() => {
  window.confirm = window.alert = window.prompt = () => { (window.__windows ??= []).push(1); return false; };
  const look = () => {
    const all = document.getAnimations();
    window.__moves = all.map((a) => ({ name: a.animationName ?? '', on: a.effect.pseudoElement ?? a.effect.target.className, part: a.effect.target.className ?? '',
      ms: a.effect.getTiming().duration, wait: a.effect.getTiming().delay, from: JSON.stringify(a.effect.getKeyframes()[0]), to: JSON.stringify(a.effect.getKeyframes().at(-1)) }));
    window.__root = document.documentElement.className;
  };
  window.addEventListener('pagereveal', (e) => { requestAnimationFrame(() => requestAnimationFrame(look)); });
  if (!('onpagereveal' in window)) addEventListener('DOMContentLoaded', () => requestAnimationFrame(look));
})()`;
interface Move {
  name: string;
  on: string;
  part: string;
  ms: number;
  wait: number;
  from: string;
  to: string;
}

async function main(): Promise<void> {
  const { app, db } = await buildPreviewApp(PORT, true);
  await app.listen({ host: '127.0.0.1', port: PORT });
  const open = async (port: number, before = ''): Promise<Browser> => {
    const b = await launch({ width: 1280, height: 900, port });
    await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `${before};${HOLD}` }, b.page);
    return b;
  };
  let b = await open(9973);
  const run = <T>(js: string): Promise<T> => b.run<T>(b.page, js);
  const until = async (js: string, ms = 8000): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await run<boolean>(js).catch(() => false)) return true;
    return false;
  };
  const go = async (path: string): Promise<void> => {
    // Out of the menu: what is open there stays open while the pointer is in it.
    await b.mouse('mouseMoved', 760, 450);
    await sleep(30);
    await b.send('Page.navigate', { url: BASE + path }, b.page);
    await until(`location.pathname === ${JSON.stringify(path.split(/[?#]/)[0])} && document.readyState === 'complete'`);
  };
  const still = (on: boolean) => b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] }, b.page);
  const at = (sel: string) => run<{ x: number; y: number }>(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const press = async (sel: string): Promise<void> => {
    const p = await at(sel);
    await b.click(p.x, p.y);
  };
  const shot = async (name: string): Promise<void> => {
    if (SHOTS) await b.shot(join(SHOTS, `${name}.png`));
  };
  /** Follows a link by a real press and gives what moved. */
  const change = async (sel: string, path: string): Promise<Move[]> => {
    await press(sel);
    await until(`location.pathname === ${JSON.stringify(path)} && Array.isArray(window.__moves)`);
    return run<Move[]>('window.__moves');
  };
  const quiet = (): Promise<boolean> => until(`document.querySelectorAll('.in').length === 0`);
  const settles = (m: Move[]): Move[] => m.filter((x) => x.name === 'settle');

  await still(true);
  await go('/preview-login');
  await still(false);

  console.log('\n1. Changing pages');
  await go('/abilities/channel-bridge');
  await quiet();
  let m = await change('a.nv[href="/abilities/music"]', '/abilities/music');
  await shot('1-half-way');
  const old = m.filter((x) => x.on.includes('::view-transition-old(page)'));
  check('the old page fades where it stands, in 120 ms', old.length === 1 && old[0]?.ms === 120 && old[0].to.includes('"opacity":"0"') && !m.some((x) => x.on.includes('view-transition') && /translate|scale|brightness/.test(x.from + x.to)), JSON.stringify(old));
  let s = settles(m);
  const waits = [...new Set(s.map((x) => Math.round(x.wait)))].sort((x, y) => x - y);
  check('the new one settles part after part, 10 ms apart, 220 ms each, at most ten steps, and can be read at once', s.length > 6 && waits.length > 4 && waits.length <= 10 && waits[0] === 0 && waits.every((w, i) => i === 0 || w - (waits[i - 1] ?? 0) === 10) && s.every((x) => x.ms === 220 && x.from.includes('"opacity":"0.6"')), `${String(s.length)} parts, ${waits.join()}`);
  check('each from 12 px to the right, and nothing else travels', s.every((x) => x.from.includes('translateX(12px)')) && !m.some((x) => /translateX\((?!12px)/.test(x.from) && x.name !== 'tul-glide' && !/lv-go/.test(x.name)), s[0]?.from);
  const rail = m.find((x) => x.name === 'rail-to');
  // It set off when it was pressed, so it is somewhere on its way.
  check('the line in the menu goes on to its new length from where it was', rail !== undefined && parseFloat(/"height":"([\d.]+)px"/.exec(rail.from)?.[1] ?? '0') > 100, rail?.from ?? 'it does not move');

  await go('/home');
  await quiet();
  await press('.grp[data-g=publishing] > summary');
  await until(`getComputedStyle(document.querySelector('.grp[data-g=publishing] > .dzc')).gridTemplateRows !== '0px' && document.querySelector('a.nv[href="/publishing/retention"]').getBoundingClientRect().height > 30`);
  await sleep(700);
  m = await change('a.nv[href="/publishing/retention"]', '/publishing/retention');
  check('in another group it grows anew, and its branch after it', m.some((x) => x.name === 'rail-to' && x.from.includes('"height":"0px"')) && m.some((x) => x.name === 'arm-to'), m.filter((x) => /rail|arm/.test(x.name)).map((x) => x.from).join());

  // While it is still settling: a real press into a field and a real turn of the wheel. A third of a
  // second is too short for a hand of this check, so the movement is held in its middle.
  await go('/abilities/channel-bridge');
  await quiet();
  await run(`document.querySelector('.grp[data-g=moderation] > summary').click()`);
  await sleep(700);
  await change('a.nv[href="/moderation/access"]', '/moderation/access');
  await run(`document.querySelectorAll('.sl *').forEach((e) => e.matches('main .ph, main .bn, main .rw') && e.classList.add('in')); document.getAnimations().forEach((a) => a.animationName === 'settle' && a.pause())`);
  await press('main input[name=displayName]');
  const pressedIt = await run<{ in: string; moving: number }>(`({ in: document.activeElement.name ?? '', moving: document.querySelectorAll('.in').length })`);
  check('a press works while the page still settles', pressedIt.in === 'displayName' && pressedIt.moving > 0, JSON.stringify(pressedIt));
  await b.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 700, y: 500, deltaX: 0, deltaY: 300 }, b.page);
  check('and so does the wheel', await until('scrollY > 100', 1500));
  await run(`document.getAnimations().forEach((a) => a.animationName === 'settle' && a.finish()); document.querySelectorAll('.in').forEach((e) => e.classList.remove('in'))`);

  await go('/abilities/channel-bridge');
  await quiet();
  m = await change('.tab[href^="/abilities/channel-bridge/log"]', '/abilities/channel-bridge/log');
  s = settles(m);
  check('between tabs the head and the tabs stand still, and the content settles', s.length > 2 && !s.some((x) => /\bph\b|\btabs\b/.test(x.part)), s.map((x) => x.part).slice(0, 4).join());
  check('the line under them glides from the tab one was on', m.some((x) => x.name === 'tul-glide' && /translateX\(-\d/.test(x.from)), m.find((x) => x.name === 'tul-glide')?.from ?? 'it does not');
  const clip = await run<string>(`document.documentElement.style.getPropertyValue('--old-top')`);
  check('and the old page is drawn below them only', parseFloat(clip) > 200, clip);
  await quiet();
  await run('history.back()');
  await until(`location.pathname === '/abilities/channel-bridge' && Array.isArray(window.__moves)`);
  m = await run<Move[]>('window.__moves');
  check('going back is the same from the left', settles(m).length > 2 && settles(m).every((x) => x.from.includes('translateX(-12px)')), settles(m)[0]?.from ?? 'nothing settles');
  await quiet();
  await run('window.__moves = undefined; location.reload()');
  await until('Array.isArray(window.__moves)');
  m = await run<Move[]>('window.__moves');
  check('reading it again moves nothing', settles(m).length === 0 && !m.some((x) => /old\(page\)|rail-to|tul-glide/.test(x.on + x.name)), m.map((x) => x.name).join());

  console.log('\n2. Asking');
  await go('/abilities/channel-bridge');
  await quiet();
  await run(`document.querySelectorAll('.ch-d').forEach((d) => { d.open = true; d.classList.add('on'); })`);
  await sleep(700);
  const REMOVE = 'form[action$="/delete"] [data-ask]';
  await run(`document.querySelector('${REMOVE}').scrollIntoView({ block: 'center' })`);
  await shot('2-before');
  const hint = await run<string>(`document.querySelector('${REMOVE}').closest('.rw').querySelector('.rh').textContent.trim()`);
  await press(REMOVE);
  const asked = await run<{ q: string; focus: string; said: string; yes: string }>(`(() => { const r = document.querySelector('.rw.asking'), f = document.activeElement; return { q: r.querySelector('.rh').textContent, focus: f.textContent, said: document.getElementById(f.getAttribute('aria-describedby')).textContent, yes: r.querySelector('.yes').textContent }; })()`);
  check('the question stands in the row\'s own line, the answer names it, and "Keep it" is focused and says the question', /^Forget .+\?/.test(asked.q) && asked.yes === 'Yes, forget it' && asked.focus === 'Keep it' && asked.said === asked.q, JSON.stringify(asked));
  const mappings = async (): Promise<number> => (await db.query('SELECT 1 FROM cinderella_bridge_mappings')).rows.length;
  const had = await mappings();
  // Where the button was stands the answer after the slide; a double click lands on it at once.
  await run(`document.querySelector('.ask .yes').click()`);
  check('a press within the first 300 ms does nothing', (await run<boolean>(`document.querySelector('.ask.q') !== null && !document.querySelector('.works')`)) && (await mappings()) === had);
  await sleep(800);
  await shot('2-asking');
  await b.key('Escape', 'Escape', 27);
  check('Escape goes back, with the old line and the focus on the button', (await until(`document.querySelector('.ask') === null && document.activeElement.matches('[data-ask]')`)) && (await run<string>(`document.activeElement.closest('.rw').querySelector('.rh').textContent.trim()`)) === hint);
  await b.key('Enter', 'Enter', 13);
  await run(`document.activeElement.matches('.no') || document.querySelector('${REMOVE}').click()`);
  await sleep(750);
  await run(`document.querySelector('.ask .no').click()`);
  check('"Keep it" does too', (await until(`document.querySelector('.ask') === null && document.activeElement.matches('[data-ask]')`)) && (await mappings()) === had);
  await press(REMOVE);
  const line = await run<{ ms: number; name: string }>(`(() => { const a = document.querySelector('.ask .left').getAnimations()[0]; return { ms: a.effect.getTiming().duration, name: a.animationName }; })()`);
  await sleep(8200);
  const waiting = await run<boolean>(`document.querySelector('.ask.q') !== null`);
  check('without an answer it goes back by itself after nine seconds, which a line shows', line.ms === 9000 && line.name === 'left-out' && waiting && (await until(`document.querySelector('.ask') === null`, 2500)) && (await mappings()) === had, JSON.stringify(line));

  await run(`document.querySelector('${REMOVE}').form.action = '/bridge/mappings/99999/delete'`);
  await press(REMOVE);
  await sleep(750);
  await run(`document.querySelector('.ask .yes').click()`);
  check('what failed says why in the same place, and the button is back', (await until(`document.querySelector('.ask') === null && /no longer goes into/.test(document.querySelector('.rh .ask-bad')?.textContent ?? '')`)) && (await run<boolean>(`document.activeElement.matches('[data-ask]')`)));
  await run(`document.querySelector('${REMOVE}').form.setAttribute('action', '/bridge/mappings/1/delete')`);
  await run('window.__same = 1');
  await press(REMOVE);
  await sleep(750);
  await run(`(() => { const f = window.fetch; window.fetch = (...a) => new Promise((ok) => setTimeout(ok, 400)).then(() => { window.fetch = f; return f(...a); }); })()`);
  await press('.ask .yes');
  check('it fills up while it works', await until(`document.querySelector('.ask.works .run') !== null`, 1000));
  await shot('2-works');
  // Its whole block goes with it here, so the word stands beside what is left around it.
  const WORD = `document.querySelector('main .said-ok')`;
  check('then the row is gone and a word in green stands in its place', await until(`document.querySelector('#route-1') === null && ${WORD} && getComputedStyle(${WORD}).color === 'rgb(74, 222, 158)'`), await run<string>(`${WORD}?.textContent ?? 'no word'`));
  await sleep(300);
  await shot('2-done');
  check('and the record is gone', (await mappings()) === had - 1);
  check('the page is the same one and did not move', (await run<number>('window.__same')) === 1 && (await run<number>(`document.querySelectorAll('.in').length`)) === 0);
  await sleep(2000);
  check('the word stays long enough to be read', await run<boolean>(`${WORD} !== null`));

  console.log('\n3. Every place that asks');
  await still(true);
  const pages = ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href]));
  const odd: string[] = [];
  let pressed = 0;
  for (const path of [...pages, '/abilities/music/tracks/1', '/abilities/music/playlists/1', '/publishing/reports/holds?view=live']) {
    await go(path);
    const n = await run<number>(`document.querySelectorAll('[data-ask]').length`);
    for (let i = 0; i < n; i++) {
      const r = await run<string>(`(async () => {
        const e = document.querySelectorAll('[data-ask]')[${String(i)}], wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
        for (let d = e.closest('details'); d; d = d.parentElement.closest('details')) { d.open = true; d.classList.add('on'); }
        const u = e.dataset.askUnless, sel = u && e.form.elements.namedItem(u.split('=')[0]);
        if (sel) { const other = [...sel.options].find((o) => o.value !== u.split('=')[1]); if (!other) return ''; sel.value = other.value; }
        e.click();
        const box = e.closest('.ask'), no = document.activeElement;
        if (!box || !no.matches('.no')) return 'no answer in its place';
        const q = document.getElementById(no.getAttribute('aria-describedby'));
        if (!q || !q.textContent.includes('?') || /[{}]/.test(q.textContent)) return 'no question: ' + (q && q.textContent);
        if (!q.checkVisibility() || q.getBoundingClientRect().height < 15) return 'the question is not to be seen';
        const b = box.querySelector('.ask-b').getBoundingClientRect(), v = box.querySelector('.ask-v').getBoundingClientRect();
        if (b.width > v.width + 1) return 'the answer is cut off ' + b.width + ' of ' + v.width;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        await wait(90);
        return document.querySelector('.ask, .ask-tr, .asking') || document.activeElement !== e ? 'it did not go back' : 'ok';
      })()`);
      if (r === 'ok') pressed++;
      else if (r !== '') odd.push(`${path} ${r}`);
    }
    if ((await run<number>(`(window.__windows ?? []).length`)) > 0) odd.push(`${path} opened a window of the browser's`);
  }
  check(`each turns into its answer in its place and back (${String(pressed)} pressed)`, odd.length === 0 && pressed >= 25, odd.slice(0, 6).join(' | '));

  console.log('\n4. Without motion, and without the browser\'s page change');
  await go('/abilities/channel-bridge');
  await run(`document.querySelector('a.nv[href="/abilities/music"]').click()`);
  await until(`location.pathname === '/abilities/music' && Array.isArray(window.__moves)`);
  check('for somebody who asked for no motion everything is there at once', settles(await run<Move[]>('window.__moves')).length === 0 && (await run<string>(`getComputedStyle(document.querySelector('.ph')).opacity`)) === '1');
  const errors = b.errors.filter((e) => !/status of 40[34]/.test(e));
  b.close();
  b = await open(9974, `delete window.onpagereveal; delete Window.prototype.onpagereveal; delete window.onpageswap; delete Window.prototype.onpageswap`);
  await go('/preview-login');
  await go('/abilities/channel-bridge');
  await quiet();
  m = await change('.tab[href^="/abilities/channel-bridge/log"]', '/abilities/channel-bridge/log');
  check('a browser that cannot carry a page over gets the same settling', (await run<boolean>(`!('onpagereveal' in window)`)) && settles(m).length > 2 && m.some((x) => x.name === 'tul-glide'), m.map((x) => x.name).slice(0, 5).join());
  check('no page reported an error', errors.length + b.errors.filter((e) => !/status of 40[34]/.test(e)).length === 0, errors.slice(0, 3).join(' | '));
  b.close();
  await app.close();
  console.log(failures === 0 ? '\nMotion in a browser: PASSED\n' : `\nMotion in a browser: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
