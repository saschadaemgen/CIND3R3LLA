/**
 * The panel answers at once, in a REAL Chrome over a database of the size of the real one (CCB-S6-059,
 * D-323).
 *
 *   1. THE TIMES of the table the operator gave, with limits wide enough for a slow machine, and that
 *      a save, a switch and a step ask for no page.
 *   2. A PAGE TAKEN OVER is the page a browser would have got: every page of the panel, also turned
 *      into the page of the other bot, compared part by part.
 *   3. WHAT IS NOT SAVED stays, also with a second tab open; a refusal stands beside what was pressed.
 *   4. THE MENU: presses at random moments during and after page changes, none lost; the pressed line
 *      is marked at once; pressing it again asks once; what is open above the pointer stays.
 *
 *   PART=times|same|kept|menu runs one part. PRESSES=200 for the number the briefing asks for.
 * Needs Chrome and Node 22; not in the offline set. How it feels is seen by using it.
 */

import { sleep } from './lib/chrome.js';
import { stage, type Step } from './lib/speed-stage.js';
import { ALL_PAGES } from '../src/web/panel/structure.js';

const PART = process.env['PART'] ?? '';
const part = (name: string): boolean => PART === '' || PART === name;
let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

const s = await stage(8963, 9963);
const { run, go, b } = s;
const until = async (js: string, ms = 6000): Promise<boolean> => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await run<boolean>(js)) return true;
  return false;
};
const point = (sel: string): Promise<{ x: number; y: number }> =>
  run(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + Math.min(90, r.width / 2), y: r.top + r.height / 2 }; })()`);
const ms = (n: number | null): string => (n === null ? 'never' : `${String(Math.round(n))} ms`);

if (part('times')) {
  console.log('\n1. The times');
  const all = await s.steps();
  const of = (name: string): Step => {
    const it = all.find((x) => x.name === name);
    if (!it) throw new Error(`Not measured: ${name}`);
    return it;
  };
  check('a press is to be seen at once, on all of them', all.length === 10 && all.every((x) => x.first !== null && x.first < 150), all.map((x) => ms(x.first)).join());
  for (const x of all.filter((y) => y.name.startsWith('Open') && y.name !== 'Open a menu group')) check(`${x.name}: complete and readable soon after its answer`, x.arrived !== null && x.arrived < 900, ms(x.arrived));
  for (const name of ['Save a setting', 'Turn a switch', 'A step that asks', 'Add something']) {
    const x = of(name);
    check(`${name}: the new state stands with the server's answer, and no page is asked for`, x.done !== null && x.done < x.server + 700 && x.pages === 0, `${ms(x.done)}, the server took ${ms(x.server)}, ${String(x.pages)} pages`);
  }
  check('nothing moves for longer than a second', all.every((x) => x.still !== null && x.done !== null && x.still - x.done < 1000), all.map((x) => ms((x.still ?? 9e9) - (x.done ?? 0))).join());
}

/** The page without what is no part of it: what stands open, what a script noted, the word about a step. */
const PLAIN = `((layer) => {
  const c = layer.cloneNode(true);
  c.querySelectorAll('[data-apart], [data-savebar], .fw > .face:last-child:not(:only-child)').forEach((e) => e.remove());
  c.querySelectorAll('details').forEach((e) => { e.removeAttribute('open'); e.classList.remove('on', 'dz-stays'); });
  c.querySelectorAll('*').forEach((e) => { for (const a of ['data-initial', 'data-stepup-done', 'disabled', 'style']) e.removeAttribute(a); e.classList.remove('in', 'lit'); if (!e.className) e.removeAttribute('class'); });
  c.querySelectorAll('[data-personality-value], [data-personality-guidance], [data-model-item], [data-image-upload-status]').forEach((e) => { e.textContent = ''; e.hidden = false; });
  c.normalize();
  return c.innerHTML.replace(/ class=" *([^"]*?) *"/g, (_, v) => v.trim() ? ' class="' + v.trim().split(/\\s+/).sort().join(' ') + '"' : '').replace(/\\d+ (?:ms|seconds?|minutes?)\\b|\\d\\d:\\d\\d(?::\\d\\d)?/g, 'T').replace(/\\s+/g, ' ');
})`;

if (part('same')) {
  console.log('\n2. A page taken over is the page');
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, b.page);
  const pages = ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href]));
  const stream = `/publishing/streams/${(await s.db.query<{ id: string }>('SELECT id FROM embed_instances ORDER BY created_at LIMIT 1')).rows[0]?.id ?? ''}`;
  const odd: string[] = [];
  let taken = 0;
  let values = 0;
  for (const path of [...pages, stream]) {
    await go(path);
    const r = await run<{ no?: boolean; diff: string; values: string; n: number }>(`(async () => {
      if (!PanelTake.can()) return { no: true, diff: '', values: '', n: 0 };
      const plain = ${PLAIN}, get = async (u) => (await fetch(u, { headers: { accept: 'text/html' } })).text();
      const state = (root) => [...root.querySelectorAll('input:not([type=hidden], [type=file]), select, textarea')].map((e) => e.name + '=' + PanelTake.valueOf(e)).join('|');
      const cut = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i === a.length && i === b.length ? '' : a.slice(Math.max(0, i - 60), i + 80) + ' <> ' + b.slice(Math.max(0, i - 60), i + 80); };
      let diff = '', wrong = '', n = 0;
      for (const q of ['?bot=2', '?bot=1', '']) {
        const text = await get(location.pathname + q);
        const page = new DOMParser().parseFromString(text, 'text/html').querySelector('[data-page-layer]');
        document.querySelectorAll('body > [data-add-screen]').forEach((e) => e.remove());
        if (!PanelTake.page(text, null)) return { diff: 'it was not taken', values: '', n };
        const here = document.querySelector('[data-page-layer]');
        diff = diff || cut(plain(here), plain(page));
        wrong = wrong || cut(state(here), state(page));
        n++;
      }
      return { diff, values: wrong, n };
    })()`);
    if (r.no) continue;
    taken += r.n;
    if (r.values !== '') values++;
    if (r.diff !== '' || r.values !== '') odd.push(`${path} ${r.diff || r.values}`);
  }
  check(`every page, as three pages one after another (${String(taken)} taken)`, taken > 150 && odd.length === 0, odd.slice(0, 5).join('\n      '));
  check('and what its fields hold is what is stored', values === 0);
  check('no page reported an error', b.errors.filter((e) => !/status of 40[34]/.test(e)).length === 0, b.errors.slice(0, 3).join(' | '));
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }, b.page);
}

if (part('kept')) {
  console.log('\n3. What is not saved stays');
  const set = (name: string, value: string): Promise<void> =>
    run(`(() => { const e = document.querySelector('main [name="${name}"]'); if (e.type === 'checkbox') e.checked = ${JSON.stringify(value)} === '1'; else e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await go('/character/personality');
  const dials = await run<string[]>(`[...document.querySelectorAll('main input[type=range]')].map((e) => e.name)`);
  const [first = '', second = ''] = dials;
  await run(`window.__same = 1; scrollTo(0, 200)`);
  await set(first, '2');
  // Changed while the first is on its way: it is a new change and not overwritten by the answer.
  await run(`document.querySelector('[data-save-go]').click()`);
  await set(second, '9');
  check('a change made while another is being saved is still there, and counted', (await until(`document.querySelector('.chg.kept')`)) && (await run<string>(`document.querySelector('main [name="${second}"]').value`)) === '9' && (await run<string>(`document.querySelector('[data-savebar]').dataset.dirty`)) === '1');
  check('the page is the same one, where it stood', (await run<number>('window.__same')) === 1 && Math.abs((await run<number>('scrollY')) - 200) < 2, String(await run<number>('scrollY')));
  const stored = await run<string>(`fetch(location.pathname).then((r) => r.text()).then((t) => new DOMParser().parseFromString(t, 'text/html').querySelector('main [name="${first}"]').getAttribute('value'))`);
  check('what was saved is stored', stored === '2', stored);
  await run(`document.querySelector('[data-save-go]').click()`);
  await until(`document.querySelector('[data-savebar]').dataset.dirty === '0'`);
  await sleep(100);

  // Another tab saves a dial of the same page; this one saves a different setting.
  await go('/conversation/replies');
  const boxes = await run<string[]>(`[...document.querySelectorAll('main form[data-save] input[type=checkbox]:not(:disabled)')].map((e) => e.name)`);
  const [one = '', two = ''] = boxes;
  const before = await run<boolean>(`document.querySelector('main [name="${two}"]').checked`);
  await run(`(async () => {
    const t = new DOMParser().parseFromString(await (await fetch(location.href)).text(), 'text/html');
    const e = t.querySelector('main [name="${two}"]'); e.checked = !e.checked;
    await fetch(e.form.getAttribute('action'), { method: 'POST', headers: { 'x-csrf-token': document.body.dataset.csrf, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(new FormData(e.form)).toString() });
  })()`);
  const other = await run<string>(`document.querySelector('main [name="${one}"]').form === document.querySelector('main [name="${two}"]').form ? 'one form' : 'two forms'`);
  await run(`document.querySelector('main [name="${one}"]').click()`);
  await run(`document.querySelector('[data-save-go]').click()`);
  await until(`document.querySelector('.chg.kept')`);
  const now = await run<{ here: boolean; stored: boolean }>(`fetch(location.href).then((r) => r.text()).then((t) => ({ here: document.querySelector('main [name="${two}"]').checked, stored: new DOMParser().parseFromString(t, 'text/html').querySelector('main [name="${two}"]').checked }))`);
  check('with two tabs, this one shows after its own save what is stored', now.here === now.stored, `${other}, before ${String(before)}, ${JSON.stringify(now)}`);

  // A step on a page with something unsaved: both stay.
  await go('/abilities/channel-bridge');
  await run(`document.querySelectorAll('.ch-d').forEach((d) => { d.open = true; d.classList.add('on'); })`);
  const field = await run<string>(`(() => { const e = [...document.querySelectorAll('main input[type=number]')].find((x) => x.form && x.form.hasAttribute('data-save')); window.__f = e; e.value = String(Number(e.value) + 1); e.dispatchEvent(new Event('input', { bubbles: true })); return e.value; })()`);
  await run(`(() => { const x = [...document.querySelectorAll('form[data-switch] input[name=on]')].find((e) => e.checked); window.__x = x; x.click(); })()`);
  await until(`!window.__x.form.dataset.at`);
  check('a switch leaves what was typed beside it', (await run<string>('window.__f.isConnected ? window.__f.value : "gone"')) === field && !(await run<boolean>('window.__x.checked')));
  // Refused: the switch goes back and says why.
  await run(`(() => { const f = window.__x.form; f.querySelector('[name=destGroupId]').value = '99999'; window.__x.click(); })()`);
  await until(`!window.__x.form.dataset.at`);
  await sleep(300);
  const why = await run<string>(`window.__x.form.querySelector('[data-line]').textContent`);
  check('what the server refuses is taken back, with the reason beside it', !(await run<boolean>('window.__x.checked')) && why.length > 20, why);
  await sleep(4000);
  check('and the reason stays', (await run<string>(`window.__x.form.querySelector('[data-line]').textContent`)) === why);
}

if (part('menu')) {
  console.log('\n4. The menu');
  const r = await s.menu(Number(process.env['PRESSES'] ?? 60), 7);
  check(`${String(r.presses)} presses at random moments, none lost`, r.lost.length === 0, r.lost.slice(0, 5).map((l) => `${l.why} (${l.seen})`).join(' | '));

  await go('/publishing/consent');
  const asked: string[] = [];
  s.asked = (url) => void (/^\/publishing\/streams$/.test(url) && asked.push(url));
  s.slow = 600;
  // The page itself writes it down: from outside it cannot be asked while the next one is on its way.
  await run(`document.addEventListener('click', (e) => { if (!e.isTrusted) return; const l = e.target.closest('a'); requestAnimationFrame(() => {
    sessionStorage.setItem('marked', JSON.stringify({ at: l.classList.contains('at'), colour: getComputedStyle(l).color === getComputedStyle(document.querySelector('.rail')).backgroundColor, busy: l.getAttribute('aria-busy') }));
    for (const ms of [120, 260, 400]) setTimeout(() => { sessionStorage.setItem('again', String(1 + Number(sessionStorage.getItem('again') || 0))); l.click(); }, ms);
  }); })`);
  const at = await point('a.nv[href="/publishing/streams"]');
  await b.click(at.x, at.y);
  await until(`location.pathname === '/publishing/streams' && document.readyState === 'complete'`);
  const marked = await run<{ at: boolean; colour: boolean; busy: string | null; again: number }>(`({ ...JSON.parse(sessionStorage.getItem('marked')), again: Number(sessionStorage.getItem('again')) })`);
  check('the pressed line is marked in the next frame, while the server is still at work', marked.at && marked.colour && marked.busy === 'true', JSON.stringify(marked));
  check('pressing it three times more does not begin anew', asked.length === 1 && marked.again === 3, `${String(asked.length)} requests, pressed ${String(marked.again)} times more`);
  s.slow = 0;

  // From a page of one group into one of the group below it, with the pointer in the menu.
  await go('/character/voice');
  await run(`document.querySelector('.grp[data-g=conversation] > summary').click()`);
  await sleep(500);
  const to = await point('a.nv[href="/conversation/memory"]');
  await b.click(to.x, to.y);
  await until(`location.pathname === '/conversation/memory' && document.readyState === 'complete'`);
  await sleep(450);
  const still = await point('a.nv[href="/conversation/memory"]');
  check('what is under the pointer has not moved, although its group is another one now', Math.abs(still.y - to.y) < 1 && (await run<boolean>(`document.querySelector('.grp[data-g=character]').open`)), `${String(Math.round(to.y))} and ${String(Math.round(still.y))}`);
  await b.mouse('mouseMoved', 800, 400);
  check('the group one came from closes when the pointer leaves', await until(`!document.querySelector('.grp[data-g=character]').open && document.querySelector('.grp[data-g=conversation]').open`, 2000));
  check('no page reported an error', b.errors.filter((e) => !/status of 40[34]/.test(e)).length === 0, b.errors.slice(0, 3).join(' | '));
}

await s.close();
console.log(failures === 0 ? '\nThe panel answers at once: PASSED\n' : `\nThe panel answers at once: ${String(failures)} FAILED\n`);
process.exit(failures === 0 ? 0 : 1);
