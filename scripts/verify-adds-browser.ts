/**
 * Adding something, and doing something, in a REAL Chrome (CCB-S6-049, D-313): what only a browser can say.
 *
 *   1. EVERY PLACE THAT ADDS: the page's one button opens the full screen; what is in it stands in the
 *      window's middle, across and down; the focus stays inside; a refusal is said in it; what was added is
 *      in the list, IN SIGHT, lit once, with the word about it beside it. A new thing that is out of sight
 *      turns this red.
 *   2. ANY OTHER STEP leaves the page where it was pressed, and what it says stands beside it.
 *   3. LEAVING with something unsaved asks in the save bar, and each of its three answers does what it says.
 *
 * Needs Chrome and Node 22; not in the offline set. `ADDS_SHOTS=<folder>` keeps pictures to look at.
 * `ADDS_ONLY` runs a part of it, each about a minute: `desktop` or `phone`, with `:adds` or `:rest` behind it.
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import { tempDir } from './lib/temp.js';
import { buildPreviewApp } from './lib/preview-app.js';
import { launch, sleep, type Browser } from './lib/chrome.js';
import { ALL_PAGES } from '../src/web/panel/structure.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
const began = Date.now();
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(5)} s  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail && !ok ? `: ${detail.slice(0, 500)}` : ''}`);
}
const PORT = 8977;
const SHOTS = process.env['ADDS_SHOTS'];
const [ONLY, PART] = (process.env['ADDS_ONLY'] ?? '').split(':');

interface Adds {
  name: string;
  page: string;
  /** Fills the form in the screen. */
  fill: Record<string, string>;
  /** What the page shows afterwards that is new, by its text. */
  shows: string;
  /** Sent once before with this left out: what is then said in the screen. */
  refused?: { fill: Record<string, string>; says: RegExp };
  /** A sound file to choose, made here. */
  sound?: boolean;
  /** Presses on the way to the last button. */
  steps?: number;
  /** Its page is loaded anew: a bot's setup lays out its steps from the beginning. */
  anew?: boolean;
  /** It is there already the second time: nothing on the page is new, and the bar says what was done. */
  once?: boolean;
}
const ADDS: Adds[] = [
  { name: 'a stream', page: '/publishing/streams', fill: { name: 'Garden Gate' }, shows: 'Garden Gate' },
  { name: 'a track', page: '/abilities/music', fill: { title: 'Morning Bells' }, shows: 'Morning Bells', sound: true },
  { name: 'a playlist', page: '/abilities/music/playlists', fill: { name: 'Rainy Sunday' }, shows: 'Rainy Sunday', refused: { fill: { name: '*' }, says: /already exists/ } },
  { name: 'a playlist given to a bot', page: '/abilities/music/assignments', fill: { botProfileId: '*other', playlistId: '*first' }, shows: 'SupportDesk', once: true },
  { name: 'a document', page: '/abilities/knowledge', fill: { title: 'Opening hours', documentText: 'The shed is open from nine to five' }, shows: 'Opening hours', refused: { fill: { title: 'Nothing in it', documentText: '' }, says: /No document text arrived/ } },
  { name: 'a coin', page: '/abilities/crypto-prices', fill: { symbol: 'ZETA', displayName: 'Zeta Garden', providerIds: 'coingecko=zeta' }, shows: 'Zeta Garden' },
  { name: 'a law', page: '/character/book', fill: { text: 'Say which day it is when somebody asks for the opening hours.', id: 'ceiling.zz-hours' }, shows: 'ceiling.zz-hours', refused: { fill: { text: 'No family.', id: 'nowhere.at-all' }, says: /./ } },
  { name: 'a bot', page: '/system/bots', fill: { displayName: 'Gardener', wakeWord: 'Gardener', slug: 'gardener' }, shows: 'Gardener', steps: 3, anew: true },
];

/** Half a second of silence, as a file somebody would choose. */
function soundFile(): string {
  const file = join(tempDir('adds-sound-'), 'morning.mp3');
  const made = spawnSync(String(ffmpeg), ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '0.5', '-c:a', 'libmp3lame', file], { windowsHide: true });
  if (made.status !== 0) throw new Error(`no sound file: ${String(made.stderr)}`);
  return file;
}

async function main(): Promise<void> {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const { app } = await buildPreviewApp(PORT, true);
  setLogLevel('error');
  await app.listen({ host: '127.0.0.1', port: PORT });
  for (const [size, width, height, mobile] of [['desktop', 1280, 900, false], ['phone', 390, 844, true]] as const) {
    if (ONLY && ONLY !== size) continue;
    const b = await launch({ width, height, mobile, port: PORT + 1000 });
    try {
      await round(b, size);
    } finally {
      b.close();
    }
  }
  // Three widths, moving and not: `ADDS_ONLY=1440:bar` runs one of them.
  for (const [width, height, mobile] of PART === undefined || PART === 'bar' ? ([[1440, 900, false], [1000, 800, false], [390, 844, true]] as const) : []) {
    if (ONLY && ONLY !== String(width)) continue;
    const b = await launch({ width, height, mobile, port: PORT + 1000 });
    try {
      await b.send('Page.navigate', { url: `http://127.0.0.1:${String(PORT)}/preview-login` }, b.page);
      await sleep(1500);
      for (const calm of [false, true]) await pressedAgain(b, width, height, mobile, calm);
    } finally {
      b.close();
    }
  }
  await app.close();
  console.log(failures === 0 ? '\nAdding in a browser: PASSED\n' : `\nAdding in a browser: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

/**
 * A question that is open while somebody goes on pressing (CCB-S6-062): one entry of the menu after
 * another without an answer, "Stay" and an entry straight after it, and the same for a step that asks.
 */
async function pressedAgain(b: Browser, width: number, height: number, mobile: boolean, calm: boolean): Promise<void> {
  const run = <T>(js: string): Promise<T> => b.run<T>(b.page, js);
  const until = async (js: string, ms = 6000): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await run<boolean>(js).catch(() => false)) return true;
    return false;
  };
  const go = async (path: string): Promise<void> => {
    await b.send('Page.navigate', { url: `http://127.0.0.1:${String(PORT)}${path}` }, b.page);
    await until(`location.pathname === ${JSON.stringify(path)} && document.readyState === 'complete' && document.querySelectorAll('.in').length === 0`);
  };
  const wide = (w: number) => b.send('Emulation.setDeviceMetricsOverride', { width: w, height, deviceScaleFactor: 1, mobile }, b.page);
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: calm ? 'reduce' : 'no-preference' }] }, b.page);
  console.log(`\n${String(width)} pixels${calm ? ', without motion' : ''}: a question while somebody goes on pressing`);
  const ENTRIES = ['/conversation/memory', '/character/book', '/publishing/consent', '/moderation/rules', '/system/bots'];
  const HERE = '/character/personality';
  const press = (path: string) => run(`document.querySelector('a.nv[href="${path}"]').click()`);
  const change = async (n: number): Promise<void> => {
    await run(`(() => { const e = document.querySelectorAll('main input[type=range]')[${String(n)}]; e.value = String(e.value === '9' ? 8 : Number(e.value) + 1); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  };
  interface Bar { boxes: number; words: string; names: string[]; whole: boolean; right: number; focus: string; old: string[]; oldWhole: boolean; off: string }
  /**
   * What stands in the bar, and whether each button can be seen whole inside what clips it. On a phone
   * the answers stand in two rows: then it is their view that ends where the two buttons ended.
   */
  const bar = (): Promise<Bar> =>
    run<Bar>(`(() => { const s = document.querySelector('[data-savebar]'), v = s.querySelector('.ask-v'); const c = v ? v.getBoundingClientRect() : { left: 0, right: innerWidth, top: 0, bottom: innerHeight };
      const seen = (x) => { const q = x.getBoundingClientRect(); return q.width > 30 && q.height > 30 && q.left >= c.left - 1 && q.right <= c.right + 1 && q.left >= 0 && q.right <= innerWidth + 1 && q.bottom <= innerHeight + 1 && getComputedStyle(x).visibility === 'visible'; };
      const b = [...s.querySelectorAll('.ask-b button')], o = [...s.querySelectorAll('[data-save-discard], [data-save-go]')];
      return { boxes: s.querySelectorAll('.ask').length, words: s.querySelector('[data-save-text]').textContent, names: b.map((x) => x.textContent), whole: b.length > 0 && b.every(seen), right: Math.round(new Set(b.map((x) => x.getBoundingClientRect().top)).size > 1 ? c.right : Math.max(...(b.length ? b : o).map((x) => x.getBoundingClientRect().right))),
        focus: document.activeElement.textContent, old: o.map((x) => x.textContent), oldWhole: o.length === 2 && o.every(seen), off: JSON.stringify([c.left, c.right, ...b.map((x) => [Math.round(x.getBoundingClientRect().left), Math.round(x.getBoundingClientRect().right)])]) }; })()`);
  const right = (x: Bar, n = 1): boolean =>
    x.boxes === 1 && x.names.join() === 'Save and go,Leave without saving,Stay' && x.whole && x.focus === 'Stay' && x.words === (n === 1 ? '1 change is' : `${String(n)} changes are`) + ' not saved. Leave this page?';
  const plain = (x: Bar): boolean => x.boxes === 0 && x.old.join() === 'Discard,Save changes' && x.oldWhole && /^\d+ unsaved changes?$/.test(x.words);
  const settled = async (): Promise<Bar> => {
    await sleep(420);
    return bar();
  };
  const stay = () => run(`[...document.querySelectorAll('[data-savebar] .ask-b button')].find((x) => x.textContent === 'Stay').click()`);

  await go(HERE);
  await change(0);
  await until(`document.querySelector('[data-savebar].on') !== null`);
  await sleep(500);
  const edge = (await bar()).right;
  const ways: [string, number, number][] = [];
  for (const n of [1, 2, 3, 5]) for (const gap of n === 1 ? [0] : [1000, 100]) ways.push([`${String(n)} pressed${n === 1 ? '' : `, ${String(gap)} ms apart`}`, n, gap]);
  ways.push(['one pressed twice at once', 2, 0]);
  for (const [name, n, gap] of ways) {
    const wrong: string[] = [];
    for (let i = 0; i < n; i++) {
      if (i > 0 && gap > 0) await sleep(gap);
      await press(gap === 0 ? (ENTRIES[0] as string) : (ENTRIES[i] as string));
      if (gap === 1000) {
        const x = await settled();
        if (!right(x)) wrong.push(`after press ${String(i + 1)}: ${JSON.stringify(x)}`);
      }
    }
    const x = await settled();
    if (!right(x) || Math.abs(x.right - edge) > 1) wrong.push(`${String(edge)} ${JSON.stringify(x)}`);
    check(`${name}: one question with its three answers, where the two buttons were`, wrong.length === 0, wrong[0]);
    await stay().catch(() => undefined);
    const y = await settled();
    check('  "Stay", and the two buttons are there', plain(y) && Math.abs(y.right - edge) <= 1, JSON.stringify(y));
    if (!plain(y)) {
      // What follows is judged by itself and not by what this one left behind.
      await run('window.onbeforeunload = null');
      await go('/home').catch(() => undefined);
      await go(HERE);
      await change(0);
      await sleep(600);
    }
  }
  for (const gap of [50, 150, 400]) {
    await press(ENTRIES[0] as string);
    await settled();
    await stay();
    await sleep(gap);
    await press(ENTRIES[1] as string);
    const x = await settled();
    check(`"Stay", and an entry ${String(gap)} ms later: it asks again, whole`, right(x) && Math.abs(x.right - edge) <= 1, JSON.stringify(x));
    await stay().catch(() => undefined);
    check('  and "Stay" again', plain(await settled()), JSON.stringify(await bar()));
  }

  await press(ENTRIES[0] as string);
  await settled();
  if (SHOTS) await b.shot(join(SHOTS, `${String(width)}-asks.png`));
  await change(1);
  check('another change while it asks: the number rises and it is still the question', right(await settled(), 2), JSON.stringify(await bar()));
  await wide(width === 390 ? 340 : width - 260);
  const narrow = await settled();
  await wide(width);
  const again = await settled();
  check('made narrower and wider again, the answers stay whole', right(narrow, 2) && right(again, 2) && Math.abs(again.right - edge) <= 1, `${JSON.stringify(narrow)} ${JSON.stringify(again)}`);
  await run(`document.querySelectorAll('main input[type=range]').forEach((e) => { if (e.dataset.initial !== e.value) { e.value = e.dataset.initial; e.dispatchEvent(new Event('input', { bubbles: true })); } })`);
  check('everything put back while it asks: there is nothing to ask any more', await until(`document.querySelector('[data-savebar] .ask') === null && !document.querySelector('[data-savebar]').classList.contains('on')`, 2000), JSON.stringify(await bar()));

  await change(0);
  await sleep(500);
  await press(ENTRIES[0] as string);
  await sleep(100);
  await press(ENTRIES[1] as string);
  await settled();
  await stay().catch(() => undefined);
  await settled();
  await run(`document.querySelector('[data-save-go]')?.click()`);
  check('saving works afterwards', await until(`/^1 change saved$/.test(document.querySelector('[data-save-text]').textContent) && document.querySelector('[data-savebar]').dataset.dirty === '0'`, 3000));
  for (const [what, name] of [['Leave without saving', '"Leave without saving"'], ['Save and go', '"Save and go"']] as const) {
    await go(HERE);
    await change(0);
    await sleep(500);
    for (const i of [0, 1, 2]) {
      await press(ENTRIES[i] as string);
      await sleep(100);
    }
    await settled();
    await run(`[...document.querySelectorAll('[data-savebar] .ask-b button')].find((x) => x.textContent === ${JSON.stringify(what)})?.click()`);
    check(`${name} leads to the entry pressed last`, await until(`location.pathname === ${JSON.stringify(ENTRIES[2])}`, 4000), await run<string>('location.pathname'));
  }

  // A step that asks first, pressed again while its question is just closing.
  await go('/abilities/crypto-prices');
  await run(`(() => { const x = document.querySelectorAll('main [data-ask]'); x[2].id = 'one'; x[3].id = 'other'; x[2].scrollIntoView({ block: 'center', behavior: 'instant' }); })()`);
  interface Row { boxes: number; lines: number; asks: string; whole: boolean; focus: string; button: boolean }
  const row = (id: string): Promise<Row> =>
    run<Row>(`(() => { const e = document.getElementById('${id}'), tr = e.closest('tr'), l = tr.nextElementSibling, v = tr.querySelector('.ask-v'), c = v && v.getBoundingClientRect(), b = [...tr.querySelectorAll('.ask-b button')];
      return { boxes: tr.querySelectorAll('.ask').length, lines: document.querySelectorAll('.ask-tr').length, asks: l && l.matches('.ask-tr') ? l.textContent : '', whole: b.length === 2 && b.every((x) => { const q = x.getBoundingClientRect(); return q.width > 30 && q.left >= c.left - 1 && q.right <= c.right + 1; }), focus: document.activeElement.textContent, button: e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 30 }; })()`);
  const asksWell = (x: Row): boolean => x.boxes === 1 && x.lines === 1 && x.asks.includes('?') && x.whole && x.focus === 'Keep it';
  for (const gap of [0, 60, 150, 400]) {
    await run(`document.getElementById('one').click()`);
    await sleep(420);
    await b.key('Escape', 'Escape', 27);
    if (gap > 0) await sleep(gap);
    await run(`document.getElementById('one').click()`);
    await sleep(420);
    const x = await row('one');
    await b.key('Escape', 'Escape', 27);
    await sleep(420);
    const y = await row('one');
    check(`a step asked again ${String(gap)} ms after it was let go: one question, whole, and its button afterwards`, asksWell(x) && y.boxes === 0 && y.lines === 0 && y.button, `${JSON.stringify(x)} ${JSON.stringify(y)}`);
  }
  for (const id of ['one', 'other', 'one', 'other']) {
    await run(`document.getElementById('${id}').click()`);
    await sleep(100);
  }
  await sleep(420);
  const [x, y] = [await row('other'), await row('one')];
  check('two steps pressed in turn: the last one asks and the other one is as before', asksWell(x) && y.boxes === 0 && y.button, `${JSON.stringify(x)} ${JSON.stringify(y)}`);
  // Chrome's own remark about a check that leaves a page with something unsaved and never touched it.
  const said = b.errors.splice(0).filter((e) => !/never had a user gesture/.test(e));
  check('the browser reported nothing', said.length === 0, said.join(' | '));
}

async function round(b: Browser, size: string): Promise<void> {
  /** An answer that does not come is a failure and not a check that never ends. */
  const run = <T>(js: string): Promise<T> =>
    Promise.race([
      b.run<T>(b.page, js),
      sleep(10_000).then((): never => {
        throw new Error(`the page did not answer: ${js.slice(0, 160)}`);
      }),
    ]);
  const until = async (js: string, ms = 8000): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await run<boolean>(js).catch(() => false)) return true;
    return false;
  };
  const go = async (path: string): Promise<void> => {
    await b.send('Page.navigate', { url: `http://127.0.0.1:${String(PORT)}${path}` }, b.page);
    await until(`location.pathname === ${JSON.stringify(path.split(/[?#]/)[0])} && document.readyState === 'complete'`);
    // The settling of a page is another check's (`verify:motion-browser`).
    await run(`document.querySelectorAll('.in').forEach((e) => e.classList.remove('in'))`);
  };
  const press = async (sel: string): Promise<void> => {
    const p = await run<{ x: number; y: number }>(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('nothing to press: ' + ${JSON.stringify(sel)}); const r0 = e.getBoundingClientRect(); if (r0.top < 70 || r0.bottom > innerHeight - 10) e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await b.click(p.x, p.y);
  };
  const shot = async (name: string): Promise<void> => {
    if (SHOTS) await b.shot(join(SHOTS, `${size}-${name}.png`));
  };
  const still = (on: boolean) => b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] }, b.page);
  /** How far what is seen in the screen stands from its middle, in pixels. */
  const middle = () =>
    run<{ x: number; y: number; tall: boolean }>(`(() => { const s = document.querySelector('.fs.on'), p = s.querySelector('.pg.on').getBoundingClientRect(); const tall = s.scrollHeight > s.clientHeight + 1; return { x: Math.round((p.left + p.right) / 2 - innerWidth / 2), y: tall ? Math.round(p.top + s.scrollTop - (s.scrollHeight - p.bottom - s.scrollTop)) : Math.round((p.top + p.bottom) / 2 - innerHeight / 2), tall }; })()`);
  const inMiddle = (m: { x: number; y: number }): boolean => Math.abs(m.x) <= 1 && Math.abs(m.y) <= 1;

  await still(true);
  await go('/preview-login');
  await still(false);
  // What is new is written down the moment it is lit, with where it stands.
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `addEventListener('animationstart', (e) => { if (e.animationName !== 'lit') return; const r = e.target.getBoundingClientRect(); (window.__lit ??= []).push({ text: e.target.textContent.replace(/\\s+/g, ' '), top: Math.round(r.top), bottom: Math.round(r.bottom), high: innerHeight }); }, true);` }, b.page);

  console.log(`\n${size}: 1. Every place that adds something`);
  const fill = async (values: Record<string, string>): Promise<void> => {
    await run(`(() => { const f = document.querySelector('.fs.on form'); for (const [n, v] of Object.entries(${JSON.stringify(values)})) { let e = f.elements.namedItem(n); if (e instanceof RadioNodeList) e = [...e].find((x) => x.type !== 'hidden'); if (v === '*') e.value = document.querySelector('main table strong').textContent; else if (v === '*first') e.selectedIndex = 0; else if (v === '*other') e.selectedIndex = [...e.options].findIndex((o) => o.textContent === 'SupportDesk'); else e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
  };
  const LAST = '.fs.on form .do button[type=submit]';
  /** The second size adds things of its own: two playlists cannot have one name. */
  const own = (v: string): string => (size === 'phone' && v !== '' && !v.startsWith('*') ? v.replace(/[A-Za-z]$/, (c) => `${c}2`) : v);
  for (const a of PART === 'rest' ? [] : ADDS.filter((x) => (process.env['ADDS_ONE'] ? x.name.includes(process.env['ADDS_ONE']) : true))) {
    await go(a.page);
    const id = await run<string>(`document.querySelectorAll('.ph .add').length === 1 ? document.querySelector('.ph .add').dataset.add : ''`);
    if (id === '') {
      check(`${a.name}: one button at the head of ${a.page}`, false);
      continue;
    }
    await press('.ph .add');
    await until(`document.querySelector('.fs.on') && getComputedStyle(document.querySelector('.fs.on')).clipPath === 'inset(0px)' && document.querySelectorAll('.fs .in').length === 0`);
    const m = await middle();
    check(`${a.name}: the screen stands in the middle${m.tall ? ', and scrolls' : ''}`, inMiddle(m), JSON.stringify(m));
    check('  the page behind it cannot be reached, and the focus is in it', await run<boolean>(`document.querySelector('[data-app]').inert && document.querySelector('.fs.on').contains(document.activeElement)`));
    if (a.name === 'a stream') {
      for (let i = 0; i < 6; i++) await b.key('Tab', 'Tab', 9);
      check('  and stays there with Tab', await run<boolean>(`document.querySelector('.fs.on').contains(document.activeElement)`));
      await b.key('Escape', 'Escape', 27);
      check('  Escape folds it back, with the focus on the button', (await until(`document.querySelector('.fs:not([hidden])') === null`)) && (await run<boolean>(`document.activeElement.matches('.ph .add') && !document.querySelector('[data-app]').inert`)));
      await press('.ph .add');
      await until(`document.querySelector('.fs.on') !== null`);
      await sleep(900);
    }
    await shot(`${a.name.replace(/ /g, '-')}-1`);
    if (a.refused) {
      await fill(a.refused.fill);
      await press(LAST);
      const said = await until(`document.querySelector('.fs.on [data-add-error]').textContent !== ''`);
      const why = await run<string>(`document.querySelector('.fs.on [data-add-error]')?.textContent ?? ''`);
      await sleep(700);
      const seen = await run<boolean>(`(() => { const r = document.querySelector('.fs.on [data-add-error]').getBoundingClientRect(); return r.height > 10 && r.top >= 0 && r.bottom <= innerHeight; })()`);
      check('  a refusal is said in it, in sight, and what was typed is still there', said && a.refused.says.test(why) && seen && (await run<string>(`document.querySelector('.fs.on form').elements.namedItem(${JSON.stringify(Object.keys(a.refused.fill)[0])}).value`)) !== '', why);
      await shot(`${a.name.replace(/ /g, '-')}-2-refused`);
    }
    if (a.sound) {
      const { root } = (await b.send('DOM.getDocument', { depth: 0 }, b.page)) as { root: { nodeId: number } };
      const { nodeId } = (await b.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.fs.on [data-mus-files]' }, b.page)) as { nodeId: number };
      await b.send('DOM.setFileInputFiles', { nodeId, files: [soundFile()] }, b.page);
      await run(`(() => { document.querySelector('.fs.on details').open = true; })()`);
      // It slides open and pushes the button down: what is pressed has to stand still.
      await until(`document.getAnimations().every((x) => !/grid-template-rows/.test(x.transitionProperty ?? ''))`);
      await sleep(400);
    }
    await fill(Object.fromEntries(Object.entries(a.fill).map(([k, v]) => [k, own(v)])));
    for (let i = 0; i < (a.steps ?? 0); i++) {
      await press('.fs.on [data-setup-next]');
      await sleep(700);
      if (i === 0) await shot(`${a.name.replace(/ /g, '-')}-2-step`);
    }
    await run('window.__before = 1; window.__lit = []');
    await press(LAST);
    if (a.once && size === 'phone' && !ONLY) {
      check('  nothing new came of it, and the bar says so', await until(`document.querySelector('[data-savebar].on') !== null && document.querySelector('[data-save-text]').textContent.length > 3`));
      await until(`document.querySelector('.fs.on') === null`);
      continue;
    }
    const lit = await until(`(window.__lit ?? []).length > 0`, 5000);
    await shot(`${a.name.replace(/ /g, '-')}-3-added`);
    const was = await run<{ text: string; top: number; bottom: number; high: number }[]>('window.__lit ?? []');
    const it = was.find((x) => x.text.includes(a.shows.slice(0, -1)));
    // Taken over in place (CCB-S6-059): the page is the one it was, unless it has to be.
    const same = (await run<number | undefined>('window.__before')) === 1 || a.anew === true;
    check('  what was added lights up, and the page was not loaded anew', lit && same && it !== undefined, `${String(same)} ${JSON.stringify(was).slice(0, 300)}`);
    check('  and is in sight', it !== undefined && it.top >= 60 && Math.min(it.bottom, it.top + 60) <= it.high, JSON.stringify(was).slice(0, 480));
    const word = await run<string>(`(() => { const s = [...document.querySelectorAll('main .said:not(.said-bad)')].filter((x) => { const r = x.getBoundingClientRect(); return r.height > 0 && r.top > 60 && r.bottom < innerHeight; }); return s.map((x) => x.textContent).join('|'); })()`);
    check('  with the word about it beside it', word !== '', 'nothing is said');
  }

  if (PART === 'adds') return;
  console.log(`\n${size}: 2. Any other step`);
  await go('/abilities/crypto-prices');
  const LOCK = `#${await run<string>(`document.querySelector('main tr:last-child form button.bt-s').closest('tr').id`)} form button.bt-s`;
  await run(`document.querySelector('${LOCK}').scrollIntoView({ block: 'center', behavior: 'instant' })`);
  const before = await run<{ y: number; row: string; top: number }>(`(() => { const r = document.querySelector('${LOCK}').closest('tr'); return { y: scrollY, row: r.id, top: Math.round(r.getBoundingClientRect().top) }; })()`);
  await run('window.__before = 1; window.__lit = []');
  await press(LOCK);
  await until(`(window.__lit ?? []).length > 0`, 3000);
  const after = await run<{ top: number; word: string }>(`(() => { const r = document.getElementById('${before.row}'); return { top: Math.round(r.getBoundingClientRect().top), word: r.nextElementSibling?.querySelector('.said')?.textContent ?? '' }; })()`);
  check('the page stands where it was pressed', Math.abs(after.top - before.top) <= 2, JSON.stringify([before, after]));
  check('the row lights up and says it', after.word !== '' && (await run<boolean>(`window.__lit.length === 1`)), JSON.stringify(after));
  await shot('other-step');
  await run(`(() => { const f = document.querySelector('${LOCK}').form; f.elements.section.value = 'no such section'; })()`);
  await press(LOCK);
  check('what was refused is said beside it, and nothing moves', (await until(`document.querySelector('main .said-bad') !== null`)) && (await run<boolean>(`(() => { const r = document.querySelector('main .said-bad').getBoundingClientRect(); return r.top > 60 && r.bottom < innerHeight; })()`)));

  console.log(`\n${size}: 3. Leaving with something unsaved`);
  const AWAY = '/conversation/memory';
  const change = async (): Promise<void> => {
    await go('/conversation/replies');
    await run(`(() => { const e = document.querySelector('form[data-save] input[type=number]'); e.value = String(Number(e.value) + 1); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await until(`document.querySelector('[data-savebar].on') !== null`);
    await sleep(600);
  };
  const leave = () => run(`document.querySelector('a.nv[href="${AWAY}"]').click()`);
  const answer = async (text: string): Promise<void> => {
    await sleep(800);
    await run(`[...document.querySelectorAll('[data-savebar] .ask-b button')].find((x) => x.textContent === ${JSON.stringify(text)}).click()`);
  };
  const value = async (): Promise<string> => run<string>(`document.querySelector('form[data-save] input[type=number]').value`);
  await change();
  const changed = await value();
  await leave();
  check('a link inside the panel asks in the save bar', (await until(`/not saved. Leave this page\\?/.test(document.querySelector('[data-save-text]').textContent) && document.querySelectorAll('[data-savebar] .ask-b button').length === 3 && document.activeElement.textContent === 'Stay'`)) && (await run<string>('location.pathname')) === '/conversation/replies');
  await sleep(900);
  await shot('leaving');
  check('  all three answers can be seen', await run<boolean>(`[...document.querySelectorAll('[data-savebar] .ask-b button')].every((x) => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.width > 30; })`));
  await answer('Stay');
  check('"Stay" stays, with the change', (await until(`document.querySelector('[data-savebar] .ask') === null && /1 unsaved change/.test(document.querySelector('[data-save-text]').textContent)`)) && (await value()) === changed);
  await leave();
  await until(`document.querySelector('[data-savebar] .ask-b') !== null`);
  await answer('Leave without saving');
  check('"Leave without saving" goes there', await until(`location.pathname === '${AWAY}'`));
  await change();
  check('  and nothing was kept', (await value()) === changed);
  await leave();
  await until(`document.querySelector('[data-savebar] .ask-b') !== null`);
  await answer('Save and go');
  check('"Save and go" goes there', await until(`location.pathname === '${AWAY}'`));
  await go('/conversation/replies');
  check('  and it is saved', (await value()) === changed);
  await run(`(() => { const e = document.querySelector('form[data-save] input[type=number]'); e.value = String(Number(e.value) - 1); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await until(`document.querySelector('[data-savebar].on') !== null`);
  // The bar slides in before it can be pressed.
  await sleep(700);
  await run('window.__before = 1; window.__lit = []');
  await press('[data-save-go]');
  check('a saved setting lights up in its row', (await until(`window.__before === 1 && (window.__lit ?? []).length > 0`)) && (await until(`document.querySelector('.chg.kept')?.textContent === 'saved'`, 2000)));

  if (size === 'desktop') {
    console.log('\n   With a passkey asked for');
    await go('/character/book');
    await run(`document.body.dataset.stepupRequired = '1'; window.CinderellaAuth = { stepUp: async () => { sessionStorage.setItem('asked', String(Number(sessionStorage.getItem('asked') ?? 0) + 1)); } }; sessionStorage.removeItem('asked')`);
    const laws = await run<number>(`document.querySelectorAll('.law').length`);
    await press('.ph .add');
    await until(`document.querySelector('.fs.on') !== null`);
    await sleep(900);
    await run(`(() => { const f = document.querySelector('.fs.on form'); f.elements.text.value = 'Only looked at.'; f.elements.id.value = 'ceiling.only-looked-at'; })()`);
    await run(`document.querySelector('.fs.on button[value=preview]').click()`);
    check('a preview asks for it once and stays a preview', (await until(`/Before it is enacted/.test(document.querySelector('h1')?.textContent ?? '')`)) && (await run<string>(`sessionStorage.getItem('asked')`)) === '1');
    await go('/character/book');
    check('  and nothing was written', (await run<number>(`document.querySelectorAll('.law').length`)) === laws);

    console.log('\n4. No page sets something new up in the middle of what is there');
    const odd: string[] = [];
    await still(true);
    for (const path of ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href]))) {
      await go(path);
      odd.push(...(await run<string[]>(`[...document.querySelectorAll('main form:not([data-save], [data-switch]) .sa button.b1')].filter((x) => !x.closest('[data-add-screen]') && /^(add|create|new|give|enact|pin|join)\\b/i.test(x.textContent.trim())).map((x) => ${JSON.stringify(path)} + ': ' + x.textContent.trim())`)));
    }
    console.log(`  (left for a later order: ${odd.length === 0 ? 'none' : odd.join('; ')})`);
    check('only the pages that were left for later do', odd.every((x) => x.startsWith('/moderation/access')), odd.join('; '));
  }
  const errors = b.errors.filter((e) => !/status of 40[034]/.test(e));
  check('no page reported an error', errors.length === 0, errors.slice(0, 3).join(' | '));
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
