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
  await app.close();
  console.log(failures === 0 ? '\nAdding in a browser: PASSED\n' : `\nAdding in a browser: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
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
