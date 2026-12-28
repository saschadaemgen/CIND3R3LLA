/**
 * The Admin Panel in a real Chrome (CCB-S6-035, D-300).
 *
 * What a markup check cannot see and this can:
 *
 *   1. EVERY PAGE at 390, 1280 and 2560 px: nothing scrolls sideways, no text is cut off by
 *      its own box, no line of text runs across a wide screen, no browser error.
 *   2. THE KEYBOARD ALONE, from the sign-in page: signing in, finding a setting with the
 *      search, changing it, saving it. No click is sent and no script presses anything; the
 *      value is read back out of the database.
 *   3. A SECOND PRESS CLOSES what the first one opened: a group, an "Advanced", the search.
 *   4. LEAVING with something unsaved asks first.
 *   5. REDUCED MOTION: the same things happen, and nothing moves.
 *   6. WITHOUT JAVASCRIPT a page can be read, opened out and saved.
 *
 * It needs Chrome and is not in the offline set. It cannot judge whether a page is pleasant;
 * that is seen by looking (`npx tsx scripts/panel-shots.ts`).
 *
 *   npx tsx scripts/verify-panel-browser.ts [--only /system/settings] [--part pages|keys]
 */

import type { FastifyInstance } from 'fastify';
import { launch, sleep, type Browser } from './lib/chrome.js';
import { ALL_PAGES } from '../src/web/panel/structure.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

/** `--part pages` or `--part keys`: only that half. */
const part = process.argv.includes('--part') ? process.argv[process.argv.indexOf('--part') + 1] : undefined;
const PORT = part === 'keys' ? 8943 : 8942;
const BASE = `http://127.0.0.1:${String(PORT)}`;

/** Runs in the page. Everything wrong with how it fits, in words. */
const MEASURE = `(() => {
  const out = { sideways: 0, cut: [], wide: [] };
  const doc = document.scrollingElement;
  out.sideways = doc.scrollWidth - doc.clientWidth;
  const main = document.querySelector('main');
  if (!main) return { ...out, cut: ['no main'] };
  const name = (e) => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/)[0] : '') + ' "' + (e.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 30) + '"';
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== 'hidden'; };
  const closed = (e) => { for (let d = e.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) { if (!d.open && !e.closest('summary')) return true; } return false; };
  for (const e of document.querySelectorAll('main *, header *')) {
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim() !== '');
    if (!own || !shown(e) || closed(e)) continue;
    const s = getComputedStyle(e);
    const clipsX = s.overflowX === 'hidden' || s.overflowX === 'clip';
    // An ellipsis with the whole text in its title is a shortening somebody can undo.
    const told = s.textOverflow === 'ellipsis' && (e.title || (e.closest('[title]') || {}).title);
    if (clipsX && e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 2 && !told && !e.classList.contains('vh')) out.cut.push(name(e));
    if (e.closest('main') && s.display !== 'inline' && !/^(PRE|CODE|TD|TH|TEXTAREA|SELECT|OPTION|BUTTON)$/.test(e.tagName) && !e.closest('pre, .code')) {
      const range = document.createRange(); range.selectNodeContents(e);
      const w = range.getBoundingClientRect().width;
      if (w > 1000 && (e.textContent || '').trim().length > 90) out.wide.push(name(e) + ' ' + Math.round(w) + 'px');
    }
  }
  for (const e of document.querySelectorAll('main input:not([type=hidden]):not([type=checkbox]):not([type=radio]), main select, main button, main a')) {
    if (!shown(e) || closed(e)) continue;
    const r = e.getBoundingClientRect();
    const scroller = e.closest('.tw, [data-scroll], .overflow-x-auto');
    if (!scroller && (r.right > innerWidth + 1 || r.left < -1)) out.cut.push(name(e) + ' off the screen');
  }
  return out;
})()`;

const KEYS: Record<string, [string, number, string?]> = {
  Tab: ['Tab', 9],
  Enter: ['Enter', 13, '\r'],
  Space: [' ', 32, ' '],
  Escape: ['Escape', 27],
  ArrowDown: ['ArrowDown', 40],
};
async function press(b: Browser, name: keyof typeof KEYS | string, modifiers = 0): Promise<void> {
  const k = KEYS[name] as [string, number, string?];
  const common = { key: k[0], code: name, windowsVirtualKeyCode: k[1], modifiers };
  await b.send('Input.dispatchKeyEvent', { type: k[2] ? 'keyDown' : 'rawKeyDown', ...common, ...(k[2] ? { text: k[2] } : {}) }, b.page);
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', ...common }, b.page);
}
async function type(b: Browser, words: string): Promise<void> {
  await b.send('Input.insertText', { text: words }, b.page);
}

async function main(): Promise<void> {
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : undefined;
  const { buildPreviewApp } = await import('./lib/preview-app.js');
  const { app, db, password } = await buildPreviewApp(PORT, true);
  await (app as FastifyInstance).listen({ host: '127.0.0.1', port: PORT });

  const go = async (b: Browser, path: string, wait = 350): Promise<void> => {
    await b.send('Page.navigate', { url: BASE + path }, b.page);
    for (let i = 0; i < 60; i++) {
      await sleep(50);
      const ready = await b.run<boolean>(b.page, `document.readyState === 'complete' && location.href !== 'about:blank'`).catch(() => false);
      if (ready) break;
    }
    await sleep(wait);
  };
  const until = async (b: Browser, expression: string, ms = 8000): Promise<boolean> => {
    for (let t = 0; t < ms; t += 100) {
      if (await b.run<boolean>(b.page, expression).catch(() => false)) return true;
      await sleep(100);
    }
    return false;
  };

  const pages = ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href])).filter((h) => only === undefined || h === only);

  // ── 1 ──────────────────────────────────────────────────────────────────────
  // One browser at a time: somebody works on this machine.
  const atWidth = async (width: number, chromePort: number): Promise<void> => {
    const said: (() => void)[] = [];
    const b = await launch({ width, height: width === 390 ? 844 : 900, port: chromePort, mobile: width === 390, extra: ['--force-prefers-reduced-motion'] });
    try {
      await go(b, '/preview-login');
      const extra: string[] = [];
      if (only === undefined) {
        for (const list of ['/publishing/streams', '/character/book']) {
          await go(b, list);
          const one = await b.run<string | null>(b.page, `(document.querySelector('main a[data-index]') || {getAttribute: () => null}).getAttribute('href')`);
          if (one) extra.push(one);
        }
      }
      const sideways: string[] = [];
      const cut: string[] = [];
      const wide: string[] = [];
      const errors: string[] = [];
      for (const href of [...pages, ...extra]) {
        const from = b.errors.length;
        await go(b, href, 40);
        // Everything that opens is opened: what is hidden in an "Advanced" must fit as well.
        for (const open of [false, true]) {
          if (open) await b.run(b.page, `document.querySelectorAll('main details').forEach((d) => { d.open = true; d.classList.add('on'); })`);
          if (open) await sleep(60);
          const m = await b.run<{ sideways: number; cut: string[]; wide: string[] }>(b.page, MEASURE);
          const tag = open ? `${href} (opened)` : href;
          if (m.sideways > 0) sideways.push(`${tag} +${String(m.sideways)}px`);
          if (m.cut.length > 0) cut.push(`${tag}: ${m.cut.slice(0, 2).join(', ')}`);
          if (m.wide.length > 0) wide.push(`${tag}: ${m.wide.slice(0, 2).join(', ')}`);
        }
        const news = b.errors.slice(from);
        if (news.length > 0) errors.push(`${href}: ${news[0]?.slice(0, 120) ?? ''}`);
      }
      const n = pages.length + extra.length;
      said.push(() => console.log(`\n1. Every page at ${String(width)} px`));
      said.push(() => check(`nothing scrolls sideways (${String(n)} pages, closed and opened)`, sideways.length === 0, sideways.slice(0, 10).join(' | ')));
      said.push(() => check('no text is cut off and no control is off the screen', cut.length === 0, cut.slice(0, 10).join(' | ')));
      said.push(() => check('no line of text runs across the glass', wide.length === 0, wide.slice(0, 8).join(' | ')));
      said.push(() => check('no browser error', errors.length === 0, errors.slice(0, 6).join(' | ')));
    } finally {
      b.close();
    }
    for (const line of said) line();
  };
  if (part !== 'keys') for (const [width, chromePort] of [[390, 9942], [1280, 9946], [2560, 9947]] as const) await atWidth(width, chromePort);

  if (only === undefined && part !== 'pages') {
    // ── 2 ────────────────────────────────────────────────────────────────────
    console.log('\n2. The keyboard alone: sign in, search, one change, save');
    const b = await launch({ width: 1280, height: 900, port: 9943 });
    const focus = (): Promise<string> =>
      b.run<string>(b.page, `(() => { const e = document.activeElement; return e ? e.tagName.toLowerCase() + '|' + (e.getAttribute('name') || '') + '|' + (e.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40) + '|' + (e.getAttribute('href') || '') : ''; })()`);
    const tabTo = async (what: (f: string) => boolean, most = 80): Promise<string | null> => {
      for (let i = 0; i < most; i++) {
        const f = await focus();
        if (what(f)) return f;
        await press(b, 'Tab');
        await sleep(25);
      }
      return null;
    };
    try {
      await go(b, '/login', 600);
      await db.query(`DELETE FROM settings WHERE key = 'fileTimeoutMinutes'`);
      check('the way in without a passkey is reached by Tab', (await tabTo((f) => f.startsWith('summary') && /password/i.test(f))) !== null, await focus());
      await press(b, 'Enter');
      await sleep(700);
      check('the name', (await tabTo((f) => f.startsWith('input|username'))) !== null, await focus());
      await type(b, 'operator');
      await press(b, 'Tab');
      await type(b, password);
      await press(b, 'Enter');
      check('Enter signs in and Home opens', await until(b, `location.pathname === '/home' && document.readyState === 'complete'`), await b.run<string>(b.page, 'location.pathname'));
      await sleep(900);
      await press(b, 'Tab');
      check('the first stop is the way past the sidebar', /^a\|\|.*\|#main$/.test(await focus()), await focus());
      const ring = await b.run<string>(b.page, `(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle + ' ' + s.outlineWidth; })()`);
      check('and what is focused can be seen', !ring.startsWith('none') && !ring.endsWith(' 0px'), ring);
      check('the search is reached', (await tabTo((f) => f.startsWith('input|q'))) !== null, await focus());
      await type(b, 'wait for a file');
      check('it finds the setting', await until(b, `[...document.querySelectorAll('#search-results a.sr')].some((a) => a.getAttribute('href').includes('s-filetimeoutminutes'))`, 40000));
      await press(b, 'Enter');
      check('Enter opens it there', await until(b, `location.pathname === '/system/settings' && location.hash === '#s-filetimeoutminutes' && document.readyState === 'complete'`), await b.run<string>(b.page, 'location.pathname + location.hash'));
      await sleep(1200);
      const inView = await b.run<boolean>(b.page, `(() => { const r = document.querySelector('#s-filetimeoutminutes').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`);
      check('and the setting is on the screen', inView);
      check('its field is reached', (await tabTo((f) => f.startsWith('input|fileTimeoutMinutes'))) !== null, await focus());
      await b.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2, commands: ['selectAll'] }, b.page);
      await type(b, '9');
      check('the bar counts it', await until(b, `/^1 /.test((document.querySelector('[data-save-text]') || {}).textContent.trim()) && document.querySelector('[data-savebar]').getBoundingClientRect().height > 20`));
      check('"Save changes" is reached', (await tabTo((f) => f.startsWith('button') && /Save changes/.test(f), 160)) !== null, await focus());
      await press(b, 'Enter');
      await until(b, `document.readyState === 'complete' && /saved/.test((document.querySelector('[data-save-text]') || {textContent: ''}).textContent)`);
      await sleep(600);
      const row = await db.query<{ value: unknown }>(`SELECT value FROM settings WHERE key = 'fileTimeoutMinutes'`);
      check('and it is in the database', Number(row.rows[0]?.value) === 9, JSON.stringify(row.rows[0] ?? null));

      // ── 3 ──────────────────────────────────────────────────────────────────
      console.log('\n3. A second press closes what the first one opened');
      const point = (sel: string): Promise<{ x: number; y: number }> =>
        b.run(b.page, `(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 60), y: r.top + r.height / 2 }; })()`);
      const height = (sel: string): Promise<number> => b.run(b.page, `document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().height`);
      for (const [what, summary, body] of [
        ['a group', '#menu details.grp:not([open]) > summary', '#menu details.grp:not([open])'],
        ['an "Advanced"', '#files-from-members-advanced > summary', '#files-from-members-advanced'],
      ] as const) {
        await b.run(b.page, `document.querySelectorAll('[data-probe]').forEach((e) => e.removeAttribute('data-probe')); document.querySelector(${JSON.stringify(body)}).setAttribute('data-probe', '')`);
        const at = await point(summary);
        await sleep(200);
        const h0 = await height('[data-probe]');
        await b.click(at.x, at.y);
        const mid: number[] = [];
        for (let i = 0; i < 8; i++) {
          await sleep(55);
          mid.push(await height('[data-probe]'));
        }
        await sleep(500);
        const h1 = await height('[data-probe]');
        check(`${what} slides open`, h1 > h0 + 20 && mid.some((h) => h > h0 + 2 && h < h1 - 2), `${String(Math.round(h0))} -> ${mid.map((m) => Math.round(m)).join(' ')} -> ${String(Math.round(h1))}`);
        await b.click(at.x, at.y);
        await sleep(900);
        const h2 = await height('[data-probe]');
        check('  and the second press closes it', Math.abs(h2 - h0) < 2, `${String(Math.round(h2))}`);
      }

      // ── 4 ──────────────────────────────────────────────────────────────────
      console.log('\n4. A page is not left with something unsaved without asking');
      await b.run(b.page, `(() => { const i = document.querySelector('input[name=fileTimeoutMinutes]'); i.focus(); i.select(); })()`);
      await type(b, '11');
      await sleep(800);
      await b.run(b.page, `document.querySelector('#menu a[href="/home"]').scrollIntoView({ block: 'center' })`);
      const home = await point('#menu a[href="/home"]');
      let asked = false;
      const poll = (async () => {
        for (let i = 0; i < 30; i++) {
          await sleep(100);
          // A dialog blocks the page; dismissing one that is not there is refused, and that is the test.
          const r = await b.send('Page.handleJavaScriptDialog', { accept: false }, b.page).then((x) => x['error'] === undefined, () => false);
          if (r) return true;
        }
        return false;
      })();
      const clicked = b.click(home.x, home.y).catch(() => undefined);
      asked = await poll;
      await Promise.race([clicked, sleep(1500)]);
      check('a link asks in the save bar, and no window of the browser opens', !asked && (await b.run<boolean>(b.page, `/Leave this page\\?/.test(document.querySelector('[data-save-text]').textContent) && document.activeElement.textContent === 'Stay'`)));
      await b.run(b.page, `document.activeElement.click()`);
      await sleep(1200);
      // Closing the tab, or an address typed by hand, is the browser's to ask about.
      const typed = b.run(b.page, `location.href = '/home'`).catch(() => undefined);
      let own = false;
      for (let i = 0; i < 30 && !own; i++) {
        await sleep(100);
        own = await b.send('Page.handleJavaScriptDialog', { accept: false }, b.page).then((x) => x['error'] === undefined, () => false);
      }
      await Promise.race([typed, sleep(1500)]);
      await sleep(400);
      check('leaving any other way still brings up the browser\'s own question', own);
      check('and "stay" stays, with the change still there', (await b.run<string>(b.page, `location.pathname + '|' + document.querySelector('input[name=fileTimeoutMinutes]').value`)) === '/system/settings|11');
      await b.run(b.page, `document.querySelector('[data-save-discard]').click()`);
      await sleep(900);
      check('"Discard" puts the old value back', (await b.run<string>(b.page, `document.querySelector('input[name=fileTimeoutMinutes]') ? document.querySelector('input[name=fileTimeoutMinutes]').value : ''`)) === '9');
    } finally {
      b.close();
    }
    await sleep(400);

    // ── 4b ───────────────────────────────────────────────────────────────────
    console.log('\n4b. A #name of something that has moved leads on');
    const moved = await launch({ width: 1280, height: 900, port: 9948 });
    try {
      await go(moved, '/preview-login');
      for (const [from, to] of [['/conversation/addressing#start-over', '/system/settings#start-over'], ['/conversation/replies#language', '/character/language#language']] as const) {
        await go(moved, from);
        check(`${from} -> ${to}`, await until(moved, `location.pathname + location.hash === '${to}'`), await moved.run<string>(moved.page, 'location.pathname + location.hash'));
        await go(moved, '/home');
      }
    } finally {
      moved.close();
    }

    // ── 5 ────────────────────────────────────────────────────────────────────
    console.log('\n5. Reduced motion: it works, and nothing moves');
    const calm = await launch({ width: 1280, height: 900, port: 9944, extra: ['--force-prefers-reduced-motion'] });
    try {
      await calm.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, calm.page);
      await go(calm, '/preview-login');
      await go(calm, '/system/settings', 500);
      check('the browser asks for reduced motion', await calm.run<boolean>(calm.page, `matchMedia('(prefers-reduced-motion: reduce)').matches`));
      const r = await calm.run<{ h0: number; h1: number; h2: number; moving: number }>(
        calm.page,
        `(async () => { const d = document.querySelector('#files-from-members-advanced'); const s = d.querySelector('summary'); const h = () => d.getBoundingClientRect().height; const two = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
          const h0 = h(); s.click(); await two(); const h1 = h(); const moving = document.getAnimations().filter((a) => a.playState === 'running').length; s.click(); await two(); return { h0, h1, h2: h(), moving }; })()`,
      );
      check('an "Advanced" is open at once', r.h1 > r.h0 + 20, `${String(r.h0)} -> ${String(r.h1)}`);
      check('and closed at once', Math.abs(r.h2 - r.h0) < 2, String(r.h2));
      check('no animation runs', r.moving === 0, String(r.moving));
    } finally {
      calm.close();
    }
    await sleep(400);

    // ── 6 ────────────────────────────────────────────────────────────────────
    console.log('\n6. Without JavaScript');
    const plain = await launch({ width: 1280, height: 900, port: 9945 });
    try {
      await go(plain, '/preview-login');
      await plain.send('Emulation.setScriptExecutionDisabled', { value: true }, plain.page);
      await go(plain, '/system/settings', 500);
      const box = async (sel: string): Promise<{ x: number; y: number; w: number; h: number } | null> => {
        const doc = (await plain.send('DOM.getDocument', { depth: 0 }, plain.page)) as { root: { nodeId: number } };
        const q = (await plain.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel }, plain.page)) as { nodeId: number };
        if (!q.nodeId) return null;
        await plain.send('DOM.scrollIntoViewIfNeeded', { nodeId: q.nodeId }, plain.page).catch(() => undefined);
        const m = (await plain.send('DOM.getBoxModel', { nodeId: q.nodeId }, plain.page).catch(() => null)) as { model: { content: number[]; width: number; height: number } } | null;
        if (!m) return null;
        const c = m.model.content as [number, number, number, number, number, number, number, number];
        return { x: (c[0] + c[4]) / 2, y: (c[1] + c[5]) / 2, w: m.model.width, h: m.model.height };
      };
      const field = await box('input[name=fileTimeoutMinutes]');
      check('the settings are there to read', field !== null && field.h > 10);
      const adv = await box('#files-from-members-advanced > summary');
      if (adv) await plain.click(adv.x, adv.y);
      await sleep(500);
      const inside = await box('#files-from-members-advanced input[name=fileAlertHours]');
      check('an "Advanced" opens', inside !== null && inside.h > 10 && inside.w > 10, JSON.stringify(inside));
      const again = await box('input[name=fileTimeoutMinutes]');
      if (again) {
        await plain.click(again.x, again.y);
        await plain.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2, commands: ['selectAll'] }, plain.page);
        await type(plain, '6');
      }
      const button = await box('#files-from-members .sa-nojs button');
      check('there is a Save button', button !== null && button.h > 10);
      if (button) await plain.click(button.x, button.y);
      await sleep(1200);
      const kept = await db.query<{ value: unknown }>(`SELECT value FROM settings WHERE key = 'fileTimeoutMinutes'`);
      check('and it saves', Number(kept.rows[0]?.value) === 6, JSON.stringify(kept.rows[0] ?? null));
    } finally {
      plain.close();
    }
  }

  await (app as FastifyInstance).close();
  console.log(failures === 0 ? '\nPanel in a browser: PASSED\n' : `\nPanel in a browser: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
