/**
 * The look of CCB-S6-042 in a REAL Chrome (D-302): what only a browser can say.
 *
 *   1. CONTRAST. Every text of every page and of the menu against the ground it stands on, at least
 *      4.5 to 1, in the default colour, in white and in a colour of one's own.
 *   2. THREE LEVELS: a section begins after an empty space, its heading is 20 px in the accent on a
 *      tinted band; the rows stand on the plain ground; "Advanced" is set in.
 *   3. THE LINE in the menu: from the icon to the page, carried to its new length on a change within
 *      a group, gone when the group is closed, absent on Home, the same on a phone, still for
 *      somebody who asked for no motion.
 *   4. BUTTONS: one shape, filled from the left under the mouse and by keyboard. Fields: no frame.
 *   5. LOOK: a choice shows at once, "Discard" takes it back, a refused one changes nothing, saving
 *      keeps it, and the first frame of the next page is already in it.
 *
 * The clock is the page's own: a movement is stopped at a point of its way and read there, so a busy
 * machine cannot turn this red. Needs Chrome and Node 22; not in the offline set.
 */

import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { buildPreviewApp } from './lib/preview-app.js';
import { launch, sleep, type Browser } from './lib/chrome.js';
import { ALL_PAGES } from '../src/web/panel/structure.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

const PORT = 8947;
const BASE = `http://127.0.0.1:${String(PORT)}`;

/** Runs in the page: the texts whose contrast with what is behind them is below 4.5. */
const LOW_CONTRAST = `(() => {
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const seen = new Map();
  const rgba = (c) => {
    if (!seen.has(c)) { cv.clearRect(0,0,1,1); cv.fillStyle = '#000'; cv.fillStyle = c; cv.fillRect(0,0,1,1); const d = cv.getImageData(0,0,1,1).data; seen.set(c, [d[0],d[1],d[2],d[3]/255]); }
    return seen.get(c);
  };
  const over = (a, b) => [0,1,2].map((i) => a[i]*a[3] + b[i]*(1-a[3])).concat(1);
  const lum = (c) => { const [r,g,b] = c.map((v) => { v/=255; return v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4; }); return .2126*r+.7152*g+.0722*b; };
  const ground = (el) => { const up = []; for (let e = el; e; e = e.parentElement) up.push(rgba(getComputedStyle(e).backgroundColor)); return up.reverse().reduce((b, c) => over(c, b), [10,10,11,1]); };
  const low = []; let n = 0;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement;
    if (!walk.currentNode.nodeValue.trim() || !el || el.closest('script,style,option,svg,.emb,[hidden],:disabled')) continue;
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || el.getClientRects().length === 0) continue;
    const s = getComputedStyle(el); n++;
    const bg = ground(el); const fg = over(rgba(s.color), bg);
    const [hi, lo] = [lum(fg.slice(0,3)), lum(bg.slice(0,3))].sort((a,b) => b-a);
    const ratio = (hi+.05)/(lo+.05);
    if (ratio < 4.5) low.push(walk.currentNode.nodeValue.trim().slice(0,30) + ' ' + ratio.toFixed(2) + ' .' + el.className);
  }
  return { n, low: [...new Set(low)] };
})()`;

async function main(): Promise<void> {
  const { app } = await buildPreviewApp(PORT, true);
  await app.listen({ host: '127.0.0.1', port: PORT });
  const open = (mobile: boolean, port: number): Promise<Browser> => launch({ width: mobile ? 390 : 1280, height: 900, port, mobile });
  let b = await open(false, 9947);
  const still = (on: boolean) => b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] }, b.page);
  const settled = async (): Promise<void> => {
    for (let i = 0; i < 100; i++) {
      if (await b.run<boolean>(b.page, `document.readyState === 'complete' && document.fonts.status === 'loaded'`).catch(() => false)) return;
      await sleep(30);
    }
  };
  const go = async (path: string): Promise<void> => {
    await b.send('Page.navigate', { url: `${BASE}${path}` }, b.page);
    await sleep(40);
    await settled();
  };
  const run = <T>(js: string): Promise<T> => b.run<T>(b.page, js);
  const keep = (colour: string) =>
    run(`fetch('/settings', { method: 'POST', headers: { 'x-csrf-token': document.body.dataset.csrf, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ panelAccent: 'own', panelAccentOwn: '${colour}' }).toString() }).then((r) => r.url)`);
  const accent = () => run<string>(`getComputedStyle(document.documentElement).getPropertyValue('--ac').trim().toUpperCase()`);
  const every = ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href]));

  await still(true);
  await go('/preview-login');
  const stream = await (async () => {
    await go('/publishing/streams');
    return run<string>(`document.querySelector('a[href^="/publishing/streams/"]').getAttribute('href')`);
  })();

  console.log('\n1. Contrast, and 2. three levels');
  for (const [name, colour, pages] of [
    ['magenta', '#EB4C8C', [...every, stream]],
    ['white', '#F2F2F2', ['/abilities/channel-bridge', '/system/settings', stream]],
    ['a colour of one\'s own', '#7FE0A0', ['/home', '/character/personality', '/system/security']],
  ] as const) {
    await keep(colour);
    const low: string[] = [];
    const flat: string[] = [];
    let texts = 0;
    for (const path of pages) {
      await go(path);
      await run(`document.querySelectorAll('main details').forEach((d) => { d.open = true; d.classList.add('on'); })`);
      const r = await run<{ n: number; low: string[] }>(LOW_CONTRAST);
      texts += r.n;
      if (r.low.length > 0) low.push(`${path}: ${r.low.slice(0, 3).join(', ')}`);
      const levels = await run<string[]>(`[...document.querySelectorAll('.sec')].filter((s) => !s.closest('[data-add-screen]')).flatMap((s) => {
        const band = s.querySelector('.bn, .cv-grp > summary'); const h = s.querySelector('.bh'); if (!band || !h) return [s.id + ' has no band'];
        const cs = getComputedStyle(h), bs = getComputedStyle(band), out = [];
        if (cs.fontSize !== '20px' || !cs.fontFamily.includes('Space Grotesk') || cs.textTransform !== 'none') out.push('heading');
        if (parseFloat(getComputedStyle(s).marginTop) < (s.matches('.cv-grp-sec') ? 20 : 44)) out.push('no space before');
        if (bs.borderTopWidth !== '3px') out.push('line');
        const adv = s.querySelector('.adv'); if (adv && adv.getBoundingClientRect().left - s.getBoundingClientRect().left < 16) out.push('Advanced not set in');
        const main = parseFloat(getComputedStyle(document.querySelector('h1')).fontSize); if (main < 26) out.push('title');
        return out.map((o) => s.id + ': ' + o);
      })`);
      if (levels.length > 0) flat.push(`${path} ${levels.slice(0, 2).join(', ')}`);
    }
    check(`${name}: every text at least 4.5 to 1 (${String(texts)} texts, ${String(pages.length)} pages)`, low.length === 0 && texts > 100, low.slice(0, 6).join(' | '));
    check(`${name}: every section has its band, its line, its space and its heading`, flat.length === 0, flat.slice(0, 5).join(' | '));
  }
  await go('/home');
  await run(`document.querySelector('.bh').style.color = '#5a3040'`);
  check('the measurement can fail: a heading made too dark is found', (await run<{ low: string[] }>(LOW_CONTRAST)).low.length > 0);
  await keep('#EB4C8C');

  console.log('\n3. The line in the menu');
  type Line = { top: number; bottom: number; icon: number; row: number; left: number; iconMid: number; arm: number; name: number } | null;
  const LINE = `(() => { const r = document.querySelector('.rail'); if (!r) return null; const q = r.getBoundingClientRect(), a = r.firstElementChild.getBoundingClientRect();
    const i = document.querySelector('.grp-here .gi').getBoundingClientRect(), n = document.querySelector('.nv[aria-current=page]').getBoundingClientRect(), t = document.querySelector('.nv[aria-current=page] .nl').getBoundingClientRect();
    return { top: q.top, bottom: q.bottom, icon: i.bottom, row: n.top + n.height / 2, left: q.left + 1, iconMid: i.left + i.width / 2, arm: a.right, name: t.left }; })()`;
  const fits = (l: Line): boolean => l !== null && l.top > l.icon && l.top - l.icon < 12 && Math.abs(l.bottom - l.row - 1) <= 1.5 && Math.abs(l.left - l.iconMid) <= 1 && l.arm < l.name && l.name - l.arm < 14;
  const off: string[] = [];
  for (const p of ALL_PAGES.filter((x) => x.id !== 'home')) {
    await go(p.href);
    const l = await run<Line>(LINE);
    if (!fits(l)) off.push(`${p.id} ${JSON.stringify(l)}`);
  }
  check(`it runs from the icon to the page, on every page (${String(ALL_PAGES.length - 1)})`, off.length === 0, off.slice(0, 3).join(' | '));
  await go('/home');
  const home = await run<{ rail: number; name: string; fill: string; weight: string }>(`(() => { const a = document.querySelector('.gh-home'); return { rail: document.querySelectorAll('.rail').length, name: getComputedStyle(a.querySelector('.gn')).color, fill: getComputedStyle(a.querySelector('.gi')).fill, weight: getComputedStyle(a.querySelector('.gn')).fontWeight }; })()`);
  check('Home has no line, and is marked by its name and a filled icon', home.rail === 0 && home.name === 'rgb(235, 76, 140)' && home.fill === 'rgb(235, 76, 140)' && home.weight === '700', JSON.stringify(home));

  await still(false);
  await go('/abilities/web-search');
  // The animations of a page change, stopped on their way and read there.
  type Held = { names: string[]; line: number; arm: number };
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.addEventListener('pagereveal', () => requestAnimationFrame(() => {
    const all = document.getAnimations().filter((a) => a.animationName);
    all.forEach((a) => { a.pause(); a.currentTime = a.animationName === 'arm-to' ? 170 : 30; });
    const r = document.querySelector('.rail');
    window.__held = { names: all.map((a) => a.animationName), line: r ? r.getBoundingClientRect().height : 0, arm: r ? r.firstElementChild.getBoundingClientRect().width : 0 };
  }));` }, b.page);
  const change = async (href: string): Promise<Held> => {
    await run(`document.querySelector('a.nv[href="${href}"]').click()`);
    for (let i = 0; i < 200; i++) {
      const held = await run<Held | null>(`location.pathname === '${href}' ? (window.__held ?? null) : null`).catch(() => null);
      if (held) return held;
      await sleep(30);
    }
    return { names: [], line: 0, arm: 0 };
  };
  // It sets off with the press, before the server has answered (CCB-S6-059): held and read there.
  await run(`document.addEventListener('click', () => { const r = document.querySelector('.rail'); void r.offsetHeight; const a = r.getAnimations(); a.forEach((x) => { x.pause(); x.currentTime = 60; }); sessionStorage.setItem('onTheWay', JSON.stringify([a.length, r.getBoundingClientRect().height])); a.forEach((x) => x.play()); })`);
  const within = await change('/abilities/channel-bridge');
  const [moves, height] = JSON.parse(await run<string>(`sessionStorage.getItem('onTheWay')`)) as [number, number];
  // Row 1 to row 5: 69 px to 221 px.
  check('within a group the line is carried: from the press on it is between its two lengths', moves === 1 && height > 75 && height < 219, `${String(height)} px`);
  check('and the branch goes with it, whole', within.arm === 18, String(within.arm));
  // Numbers do not say that it is SEEN: the menu once lay behind its own ground for the whole way.
  const picture = Buffer.from((await b.send('Page.captureScreenshot', { format: 'png' }, b.page))['data'] as string, 'base64');
  if (process.env['ACCENT_SHOT']) writeFileSync(process.env['ACCENT_SHOT'], picture);
  const { data, info } = await sharp(picture).extract({ left: 0, top: 64, width: 262, height: 560 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let bright = 0;
  let onLine = 0;
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 3;
      if ((data[i + 1] as number) > 200) bright++;
      if (x === 28 && (data[i] as number) > 200 && (data[i + 1] as number) < 110) onLine++;
    }
  check('on the way the menu and its line are to be seen in the picture', bright > 900 && onLine > 75 && onLine < 236, `${String(bright)} bright points, a line of ${String(onLine)} px`);
  await run(`document.getAnimations().forEach((a) => a.finish())`);
  await run(`document.querySelector('.grp[data-g=system] > summary').click()`);
  await sleep(50);
  await run(`document.getAnimations().forEach((a) => a.finish())`);
  const across = await change('/system/security');
  check('to another group the new line grows from nothing, and its branch after it', across.names.includes('rail-to') && across.names.includes('arm-to') && across.line > 0 && across.line < 100 && across.arm > 0 && across.arm < 18, JSON.stringify(across));
  await run(`document.getAnimations().forEach((a) => a.finish())`);
  await run(`document.querySelector('.grp-here > summary').click()`);
  await sleep(60);
  await run(`document.getAnimations().forEach((a) => a.finish())`);
  await sleep(60);
  const closed = await run<{ h: number; name: string }>(`({ h: document.querySelector('.rail').getBoundingClientRect().height, name: getComputedStyle(document.querySelector('.grp-here .gn')).color })`);
  check('a closed group has no line, and its name says where one is', closed.h === 0 && closed.name === 'rgb(235, 76, 140)', JSON.stringify(closed));

  console.log('\n4. Buttons and fields');
  await still(true);
  await go('/abilities/channel-bridge');
  const shapes: string[] = [];
  let count = 0;
  for (const path of [...every, stream]) {
    await go(path);
    await run(`document.querySelectorAll('details').forEach((d) => { d.open = true; d.classList.add('on'); })`);
    const r = await run<{ n: number; bad: string[] }>(`(() => { const out = []; let n = 0; const rgb = (c) => c.replace(/\\s/g, '');
      for (const e of document.querySelectorAll('main button, main a.bt, main a.tb, main label.bt, main summary.tb, .side-out')) {
        if (!e.checkVisibility({ visibilityProperty: true }) || e.matches('.qx')) continue; n++;
        const s = getComputedStyle(e), q = e.getBoundingClientRect();
        // The one filled button of a page, which adds something (CCB-S6-049), at its head or, for a
        // stream's pictures, at their section: the frame and the fill are the accent.
        if (e.matches('.solid')) { if (s.borderTopWidth !== '1px' || q.height < 43.5 || rgb(s.backgroundColor) !== rgb(s.borderTopColor) || rgb(s.color) !== 'rgb(10,10,11)' || [...document.querySelectorAll('main .solid')].filter((x) => !x.closest('[data-add-screen]')).length !== 1 || !e.closest('.ph, .sec')) out.push(e.textContent.trim().slice(0, 24) + ' is not the one filled button of its page'); continue; }
        if (s.borderTopWidth !== '1px' || s.borderLeftWidth !== '1px' || s.borderTopLeftRadius !== '0px' || q.height < 43.5) out.push(e.textContent.trim().slice(0, 24) + ' ' + s.borderTopWidth + ' ' + q.height);
        else if (rgb(s.borderTopColor) !== rgb(s.color)) out.push(e.textContent.trim().slice(0, 24) + ' frame and text differ');
        else if (!['rgb(235,76,140)', 'rgb(228,228,231)', 'rgb(255,107,107)', 'rgb(156,156,163)'].includes(rgb(s.color)) ) out.push(e.textContent.trim().slice(0, 24) + ' ' + s.color);
      }
      for (const e of document.querySelectorAll('main .fd')) { const s = getComputedStyle(e); if (s.borderTopWidth !== '0px') out.push('field ' + e.name); }
      return { n, bad: out }; })()`);
    count += r.n;
    if (r.bad.length > 0) shapes.push(`${path}: ${r.bad.slice(0, 3).join(', ')}`);
  }
  check(`one shape for every button, none for a field (${String(count)} buttons)`, shapes.length === 0 && count > 200, shapes.slice(0, 6).join(' | '));
  await still(false);
  await go('/abilities/channel-bridge/diagnostics');
  await run(`[...document.querySelectorAll('.sec .bt')].find((x) => /Read the list/.test(x.textContent)).scrollIntoView({ block: 'center' })`);
  await sleep(100);
  const at = await run<{ x: number; y: number }>(`(() => { const q = [...document.querySelectorAll('.sec .bt')].find((x) => /Read the list/.test(x.textContent)).getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
  await b.mouse('mouseMoved', at.x, at.y);
  await sleep(40);
  const FILL = `(() => { const e = [...document.querySelectorAll('.sec .bt')].find((x) => /Read the list/.test(x.textContent)); const an = e.getAnimations({ subtree: true }); an.forEach((a) => { a.pause(); a.currentTime = 90; }); const half = getComputedStyle(e, '::before').transform; an.forEach((a) => a.finish()); return { moves: an.length, half, full: getComputedStyle(e, '::before').transform, text: getComputedStyle(e).color, width: e.getBoundingClientRect().width }; })()`;
  const fill = await run<{ moves: number; half: string; full: string; text: string; width: number }>(FILL);
  const shift = Number(/matrix\(1, 0, 0, 1, (-?[\d.]+)/.exec(fill.half)?.[1] ?? 'NaN');
  check('under the mouse the colour comes in from the left', shift < 0 && shift > -fill.width, `${fill.half} of ${String(Math.round(fill.width))} px`);
  check('until it is full, and the text is dark', /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/.test(fill.full) && fill.text === 'rgb(10, 10, 11)', `${fill.full} ${fill.text}`);
  await b.mouse('mouseMoved', 5, 5);
  await b.key('Tab', 'Tab', 9);
  await run(`[...document.querySelectorAll('.sec .bt')].find((x) => /Read the list/.test(x.textContent)).focus()`);
  await sleep(40);
  const keyed = await run<{ full: string; text: string; outline: string }>(`(() => { const e = document.activeElement; e.getAnimations({ subtree: true }).forEach((a) => a.finish()); return { full: getComputedStyle(e, '::before').transform, text: getComputedStyle(e).color, outline: getComputedStyle(e).outlineStyle }; })()`);
  check('by keyboard it is the same, with a line around it', /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/.test(keyed.full) && keyed.text === 'rgb(10, 10, 11)' && keyed.outline === 'solid', JSON.stringify(keyed));

  console.log('\n5. Look');
  await still(true);
  await go('/system/settings');
  const until = async (want: string): Promise<boolean> => {
    for (let i = 0; i < 60; i++) {
      if ((await accent()) === want) return true;
      await sleep(30);
    }
    return false;
  };
  await run(`document.querySelector('.ac input[value="#45BDD1"]').click()`);
  check('a colour shows at once', await until('#45BDD1'), await accent());
  check('and counts as one unsaved change', /^1 unsaved change$/.test(await run<string>(`document.querySelector('[data-save-text]').textContent`)));
  await run(`document.querySelector('[data-save-discard]').click()`);
  check('"Discard" takes it back', await until('#EB4C8C'), await accent());
  const type = (v: string) => run(`(() => { const i = document.querySelector('[name=panelAccentOwn]'); i.value = '${v}'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await type('#F2A23A');
  await sleep(300);
  const why = await run<string>(`document.querySelector('[data-accent-why]').textContent`);
  check('an amber one says why and is not shown', /amber of a warning/.test(why) && (await accent()) === '#EB4C8C', why);
  await run(`document.querySelector('[data-save-go]').click()`);
  await sleep(500);
  check('saving it is refused in the same words', /amber of a warning/.test(await run<string>(`document.querySelector('[data-save-error]').textContent`)));
  await type('#7FE0A0');
  check('typing one chooses "My own" and shows it', (await until('#7FE0A0')) && (await run<boolean>(`document.querySelector('.ac input[value=own]').checked`)));
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const seen = window.__frames = []; const look = () => { if (document.body) seen.push(getComputedStyle(document.documentElement).getPropertyValue('--ac').trim()); if (seen.length < 5) requestAnimationFrame(look); }; requestAnimationFrame(look); })()` }, b.page);
  await run(`document.querySelector('[data-save-go]').click()`);
  await sleep(700);
  await settled();
  check('saving keeps it', (await accent()) === '#7FE0A0' && (await run<string>(`document.querySelector('[name=panelAccentOwn]').value`)) === '#7FE0A0');
  await go('/home');
  await sleep(150);
  const frames = await run<string[]>(`window.__frames`);
  check('and the next page is never drawn in another colour', frames.length >= 3 && frames.every((c) => c.toUpperCase() === '#7FE0A0'), frames.join(','));
  check('the two 3s follow', (await run<string>(`getComputedStyle(document.querySelector('.wm3')).color`)) === 'rgb(127, 224, 160)');
  await keep('#EB4C8C');
  const errors = b.errors.filter((e) => !/40[34]/.test(e));
  b.close();

  console.log('\n6. On a phone');
  b = await open(true, 9948);
  await still(true);
  await go('/preview-login');
  await go('/abilities/channel-bridge');
  await run(`document.querySelector('[data-menu-open]').click()`);
  await sleep(120);
  const phone = await run<Line>(LINE);
  check('the same line in the menu', fits(phone), JSON.stringify(phone));
  const wide: string[] = [];
  for (const path of [...every, stream]) {
    await go(path);
    const over = await run<string[]>(`[...document.querySelectorAll('main .bt, main .tb, main .fd')].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.closest('.tw') && !e.closest('.wzt') && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.textContent.trim().slice(0, 20) || e.name)`);
    if (over.length > 0) wide.push(`${path}: ${over.slice(0, 2).join(', ')}`);
  }
  check('no button and no field stands outside the screen', wide.length === 0, wide.slice(0, 6).join(' | '));
  check('no page reported an error', errors.length + b.errors.filter((e) => !/40[34]/.test(e)).length === 0, errors.slice(0, 3).join(' | '));
  b.close();
  await app.close();
  console.log(failures === 0 ? '\nAccent in a browser: PASSED\n' : `\nAccent in a browser: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
