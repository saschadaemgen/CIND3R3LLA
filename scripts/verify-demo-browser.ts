/**
 * The public demo in a REAL Chrome (CCB-S6-037, D-319): every page is opened, every action of the
 * panel is pressed, and every request the browser makes is written down.
 *
 *   npm run verify:demo-browser                 everything
 *   PART=publishing npm run verify:demo-browser one group (home, character, conversation, abilities,
 *                                               publishing, moderation, engine, system, stream, keeps, links)
 *   DEMO=<folder>                               a demo that is built already
 *
 * What must be true:
 *   - no page and no action ends in an error, and none leads out of the demo;
 *   - an action sends something and is answered, or changes the page, as in the panel;
 *   - the browser fetches files of the demo and nothing else: never another address, never by any
 *     other method, and never an address or a body with a word somebody typed;
 *   - nothing is stored but the tab's own list of changes, and no cookie.
 *
 * What it cannot see is how it looks and moves. That is seen by using it.
 * Needs Chrome and Node 22; not in the offline set.
 */

import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildDemo } from '../demo/build.js';
import { NOTES } from '../demo/sample/notes.js';
import { PAGES } from '../demo/sample/pages.js';
import { launch, sleep, type Browser } from './lib/chrome.js';
import { serveDemo } from './lib/demo-server.js';
import { tempDir } from './lib/temp.js';

const PART = process.env['PART'] ?? '';
const PORT = 8930;
/** Typed into every field that takes words. It must never be seen outside the browser. */
const TYPED = 'zebrafinch';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

/** Runs in the frame around the demo. Finds what can be pressed on a page, and presses it. */
const HANDS = String.raw`(() => {
  const W = () => document.querySelector('iframe').contentWindow;
  const D = () => W().document;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms) => { const end = Date.now() + ms; for (;;) { let r = null; try { r = f(); } catch (e) {} if (r) return r; if (Date.now() > end) return null; await wait(20); } };
  const T = { sent: [], said: [] };
  const ask = demo.ask;
  demo.ask = (q, follow) => { const e = { method: q.method, url: q.url, body: String(q.body || '').slice(0, 300), status: 0, answer: '' }; if (!/live\.json/.test(q.url)) T.sent.push(e); T.open = (T.open || 0) + 1;
    return ask(q, follow).then((a) => { e.status = a.status; e.answer = (a.headers.location || '') + ' ' + (/json/.test(a.headers['content-type'] || '') ? a.body.slice(0, 300) : ''); T.open--; return a; }); };
  const say = demo.say; demo.say = (w) => { T.said.push(w); say(w); };
  T.go = async (url) => { const old = D(); demo.go(W(), url, 'push');
    const ok = await until(() => D() !== old && D().readyState === 'complete' && T.where().split('?')[0] === url.split('?')[0] && D().querySelector('h1, .lg, .st, [data-stream], main') && !D().body.classList.contains('wait'), 6000);
    const last = D(); await wait(60); if (D() !== last) await until(() => D().readyState === 'complete', 4000); return ok ? '' : 'did not open'; };
  T.where = () => W().demoAt ? W().demoAt.pathname + W().demoAt.search : W().location.pathname;
  const shape = (u) => u.split('?')[0].replace(/\/(?:\d+|[0-9a-f]{12,}|sample-[\w-]+|link:[^/]+|harbour|garden)(?=\/|$)/g, '/:id').replace(/\/law\/[^/]+|\/rule\/[^/]+/g, '/rule/:id').replace(/\/chapter\/[^/]+/g, '/chapter/:id');
  const kindOf = (form) => ['section', 'action', 'op', 'mode', 'intent'].map((n) => { const i = form.querySelector('input[type=hidden][name=' + n + ']'); return i ? n + '=' + i.value : ''; }).filter(Boolean).join(' ');
  const words = (el) => (el.textContent || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().replace(/\d+/g, 'n').replace(/ editing now$/, '').slice(0, 40);
  // A question names the one thing it is about. The step is the same for all of them.
  const worth = (b) => (/botProfileId/.test(b.name) ? 'n' : b.name === '_ask' ? 'a question' : b.value);
  /** Everything on this page that sends something, each by a name that is the same on every page. */
  T.list = () => {
    const out = [];
    D().querySelectorAll('form').forEach((form) => {
      const at = shape(form.getAttribute('action') || W().demoAt.pathname);
      const kind = kindOf(form);
      const key = (form.method === 'post' ? 'POST ' : 'GET ') + at + (kind ? ' [' + kind + ']' : '');
      if (form.hasAttribute('data-save')) { if ([...form.elements].some((e) => e.name && e.type !== 'hidden' && !e.disabled)) out.push('save ' + key); return; }
      const buttons = [...form.elements].filter((e) => e.type === 'submit' && !e.disabled && (!/^.embed/.test(W().demoAt.pathname) || e.getClientRects().length));
      if (/^.embed/.test(W().demoAt.pathname) && !buttons.length) return;
      if (form.hasAttribute('data-switch')) { out.push('switch ' + key); return; }
      (buttons.length ? buttons : [null]).forEach((b) => out.push('press ' + key + (b && b.getAttribute('formaction') ? ' to ' + shape(b.getAttribute('formaction')) : '') + (b && b.name ? ' ' + b.name + '=' + worth(b) : '') + (b ? ' "' + words(b) + '"' : '')));
    });
    D().querySelectorAll('main button[type=button], [data-add-screen] button[type=button]').forEach((b) => {
      const name = [...b.attributes].map((a) => a.name).find((n) => n.startsWith('data-')) || b.id;
      if (name && !/data-save|data-search|data-tid/.test(name)) out.push('button ' + name + ' "' + words(b) + '"');
    });
    return [...new Set(out)];
  };
  const bytes = (n) => { const wav = new Uint8Array(44 + 8000); const v = new DataView(wav.buffer); [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']].forEach(([at, s]) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))); v.setUint32(4, 8036, true); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); v.setUint32(40, 8000, true); for (let i = 0; i < 8000; i++) wav[44 + i] = 128 + 60 * Math.sin(i / 6); return wav; };
  const picture = async () => { const c = document.createElement('canvas'); c.width = 64; c.height = 48; const x = c.getContext('2d'); x.fillStyle = '#3a7'; x.fillRect(0, 0, 64, 48); return new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer()); };
  const tell = (el) => { ['input', 'change'].forEach((n) => el.dispatchEvent(new (W().Event)(n, { bubbles: true }))); };
  const set = (el, v) => { el.value = v; tell(el); };
  T.typed = '';
  const file = async (el) => { const a = el.accept || ''; const F = W().File; const t = new (W().DataTransfer)();
    t.items.add(/audio|mp3/.test(a) || /track|audio/.test(el.name + el.id) ? new F([bytes()], T.typed + '.wav', { type: 'audio/wav' }) : /image/.test(a) ? new F([await picture()], T.typed + '.png', { type: 'image/png' }) : new F(['# ' + T.typed + '\n\nThe harbour bell rings at noon and again at six in the evening.\n'], T.typed + '.md', { type: 'text/markdown' }));
    el.files = t.files; tell(el); await wait(150); };
  const fill = async (form) => { for (const el of [...form.elements]) {
    if (el.disabled || el.type === 'hidden' || el.type === 'submit' || el.type === 'button') continue;
    if (el.type === 'file') { await file(el); continue; }
    if (el.type === 'checkbox') { if ((el.required || /track|ids?$/i.test(el.name)) && !el.checked) { el.checked = true; tell(el); } continue; }
    if (el.type === 'radio') continue;
    if (el.tagName === 'SELECT') { if (el.required && !el.value) { const o = [...el.options].find((x) => x.value); if (o) set(el, o.value); } continue; }
    if (el.type === 'number' || el.type === 'range') { if (!el.value) set(el, el.min || '1'); continue; }
    if (el.type === 'color') continue;
    const n = (el.name + ' ' + el.id + ' ' + (el.placeholder || '')).toLowerCase();
    if (el.type === 'date') { set(el, new Date().toISOString().slice(0, 10)); continue; }
    if (el.value && !/reason|note|name|q$|text/.test(n)) continue;
    const v = /book\/new/.test(form.getAttribute('action') || '') && el.name === 'id' ? 'grounding.' + T.typed : /link|simplex\.chat/.test(n) ? 'https://simplex.chat/c#' + T.typed : /totp|code|token/.test(n) ? '123456' : /url|https/.test(n) || el.type === 'url' ? 'https://example.org/' + T.typed : /slug|key|^id|rule_?id/.test(n) ? T.typed + (/book/.test(W().demoAt.pathname) ? 'x' : '-' + String(Date.now()).slice(-5)) : /simplex(group|member)?id|groupid|memberid/.test(n) && el.inputMode === 'numeric' ? '77' : /user/.test(n) ? 'operator' : T.typed + ' words';
    const max = el.maxLength > 0 ? el.maxLength : 400; set(el, v.slice(0, max));
  } };
  const change = (form) => { const el = [...form.elements].find((e) => e.name && e.type !== 'hidden' && e.type !== 'submit' && e.type !== 'button' && e.type !== 'file' && !e.disabled && !e.readOnly && !(e.type === 'radio' && e.checked)); if (!el) return false;
    if (el.type === 'checkbox' || el.type === 'radio') { el.checked = !el.checked || el.type === 'radio'; tell(el); }
    else if (el.tagName === 'SELECT') { const o = [...el.options].find((x) => !x.selected && !x.disabled); if (!o) return false; set(el, o.value); }
    else if (el.type === 'number' || el.type === 'range') { const n = Number(el.value || el.min || 0); const step = Number(el.step) || 1; set(el, String(el.max !== '' && n + step > Number(el.max) ? n - step : n + step)); }
    else if (el.type === 'color') set(el, '#336699'); else if (el.type === 'url') set(el, 'https://example.org/' + T.typed);
    else if (/simplex\.chat|https?:/.test(el.value + el.placeholder)) set(el, 'https://example.org/' + T.typed);
    else set(el, (el.value ? el.value + (el.tagName === 'TEXTAREA' ? '\n' : ' ') : '') + T.typed);
    return true; };
  const errors = () => [...D().querySelectorAll('[data-error], .nb-warn[role=alert], [data-add-error], .wd-bad, [data-save-error]')].filter((e) => !e.hidden && e.getClientRects().length && e.textContent.trim()).map((e) => e.textContent.replace(/\s+/g, ' ').trim());
  /** Presses one thing of the list, as a person would, and says what came of it. */
  T.press = async (key) => {
    const forms = [...D().querySelectorAll('form')];
    const old = D(); T.sent.length = 0; T.said.length = 0; const from = T.where();
    const settle = async (sends) => { if (sends) await until(() => T.sent.length > 0, 1500); await until(() => !T.open && !D().querySelector('.works'), 9000); await wait(60); await until(() => !T.open && D().readyState === 'complete', 5000); await wait(30); };
    let el = null; let form = null;
    if (key.startsWith('button ')) {
      el = [...D().querySelectorAll('main button[type=button], [data-add-screen] button[type=button]')].find((b) => { const n = [...b.attributes].map((a) => a.name).find((x) => x.startsWith('data-')) || b.id; return 'button ' + n + ' "' + words(b) + '"' === key; });
      if (!el) return { gone: true };
      el.click(); await settle(false); await wait(120);
    } else {
      for (const f of forms) { const at = shape(f.getAttribute('action') || W().demoAt.pathname); const kind = kindOf(f); const base = (f.method === 'post' ? 'POST ' : 'GET ') + at + (kind ? ' [' + kind + ']' : '');
        if (key === 'save ' + base || key === 'switch ' + base) { form = f; break; }
        const b = [...f.elements].filter((e) => e.type === 'submit' && !e.disabled);
        const hit = (b.length ? b : [null]).find((x) => 'press ' + base + (x && x.getAttribute('formaction') ? ' to ' + shape(x.getAttribute('formaction')) : '') + (x && x.name ? ' ' + x.name + '=' + worth(x) : '') + (x ? ' "' + words(x) + '"' : '') === key);
        if (hit !== undefined) { form = f; el = hit; break; } }
      if (!form) return { gone: true };
      const screen = form.closest('[data-add-screen]');
      if (screen && W().Panel) { const opener = D().querySelector('[data-add="' + screen.id + '"], [data-add-open="' + screen.id + '"], [aria-controls="' + screen.id + '"], [data-add]'); if (opener) { opener.click(); await wait(200); } }
      form.closest('details') && (form.closest('details').open = true);
      if (key.startsWith('save ')) { if (!change(form)) return { nothing: true }; await wait(40); const go = D().querySelector('[data-save-go]'); if (go && D().querySelector('[data-savebar].on')) go.click(); else form.requestSubmit(); await settle(true); }
      else if (key.startsWith('switch ')) { change(form); await wait(40); const go = D().querySelector('[data-save-go]'); if (go && D().querySelector('[data-savebar].on')) go.click(); await settle(true); }
      else { await fill(form); const asks = el && el.getAttribute('data-ask') ? el.getAttribute('data-yes') : null; if (el) el.click(); else form.requestSubmit();
        // A step that asks first: the answer stands where the button was.
        if (asks !== null) { const yes = await until(() => [...D().querySelectorAll('.ask-b button')].find((x) => x.textContent.trim().startsWith(asks) && x.getClientRects().length), 1500); if (yes) { await wait(700); yes.click(); } }
        await settle(true); }
    }
    const bad = T.sent.filter((s) => s.status >= 400 || s.status === 0);
    const refused = T.sent.map((s) => /"refused":"([^"]+)"/.exec(s.answer) || /[?&](?:error|problem)=([^& ]+)/.exec(s.answer)).filter(Boolean).map((m) => decodeURIComponent(m[1]).replace(/\+/g, ' '));
    // Between two pages there is a moment with a document that holds nothing yet. A page is empty when it stays so.
    const stands = () => Boolean(D().querySelector('main, .lg, .st, body *'));
    if (!stands()) await until(stands, 9000);
    return { sent: T.sent.map((s) => s.method + ' ' + s.url.split('?')[0] + ' ' + s.status), bad: bad.map((s) => s.method + ' ' + s.url + ' ' + s.status + ' ' + s.answer), refused, errors: errors(), moved: D() !== old || T.where() !== from, where: T.where(), broken: !stands(), said: T.said.slice() };
  };
  T.outside = () => [...D().querySelectorAll('a[href^="http"]')].filter((a) => a.getClientRects().length && new URL(a.href).origin !== location.origin);
  T.hrefs = () => [...D().querySelectorAll('a[href^="/"]')].map((a) => a.getAttribute('href').split('#')[0]);
  window.T = T; return true;
})()`;

const ID: [RegExp, string] = [/\/\d+(?=\/|$)/g, '/:id'];
const LAW: [RegExp, string] = [/\/law\/.*/, '/law/:id'];
const STREAM: [RegExp, string] = [/^(\/publishing\/streams)\/[\w-]+$/, '$1/:id'];

interface Came { gone?: boolean; nothing?: boolean; sent?: string[]; bad?: string[]; refused?: string[]; errors?: string[]; moved?: boolean; where?: string; broken?: boolean; said?: string[] }

/** Ends the session, takes something away, or changes what the other steps stand on: pressed last. */
const LAST = /delete|remove|clear|leave|logout|sign out|forget|sweep|reset|withdraw|others|"no"|refuse|reject|undo|lift/i;
/** What is right to be refused with made-up words, and why. */
const MAY_REFUSE: [RegExp, string][] = [
  [/ai\/claude\/key .*does not look like a key/, 'a key has a form of its own'],
  [/ai\/thinker .*Still missing/, 'Claude needs a key, a test and a budget first'],
  // Said by a save as well since the answer to one says what became of it (CCB-S6-059).
  [/A rhythm needs a room to play into/, 'a rhythm alone, without the room'],
  [/The page policy has to be one line/, 'a second line put into the page policy'],
  [/mappings\/:id\/now.*Nothing is waiting there any more/, 'The same step stands on the page twice, and the first press brought the only post that waited.'],
];

export async function open(b: Browser, path: string): Promise<void> {
  await b.send('Page.navigate', { url: `http://127.0.0.1:${String(PORT)}${path}` }, b.page);
  for (let i = 0; i < 200; i++) {
    await sleep(60);
    if (await b.run<boolean>(b.page, `Boolean(window.demo && demo.ready() && document.querySelector('iframe').contentWindow.document.readyState === 'complete' && !document.querySelector('iframe').contentWindow.document.body.classList.contains('wait'))`).catch(() => false)) break;
  }
  await sleep(250);
  await b.run(b.page, `${HANDS}; T.typed = ${JSON.stringify(TYPED)}; 1`);
}

async function again(b: Browser): Promise<void> {
  await b.run(b.page, `document.querySelector('[data-again]').click(); 1`);
  for (let i = 0; i < 200; i++) {
    await sleep(60);
    if (await b.run<boolean>(b.page, `demo.ready()`)) break;
  }
  // The page that came with the site is drawn anew then, once.
  await sleep(900);
  // What was still asked of the engine that is gone will never be answered.
  await b.run(b.page, 'T.open = 0; 1');
}

/** What a visitor is promised beside the pressing: it holds, it shows everywhere, and it goes back. */
async function keeps(b: Browser, asked: { url: string }[]): Promise<void> {
  const W = "document.querySelector('iframe').contentWindow";
  const text = (): Promise<string> => b.run<string>(b.page, `${W}.document.body.innerText`);
  const go = (url: string): Promise<string> => b.run<string>(b.page, `T.go(${JSON.stringify(url)})`);
  const press = (key: string): Promise<Came> => b.run<Came>(b.page, `T.press(${JSON.stringify(key)})`);
  const find = async (re: RegExp): Promise<string> => (await b.run<string[]>(b.page, 'T.list()')).find((k) => re.test(k)) ?? '';

  await open(b, '/home');
  const waiting = async (): Promise<string> => /Needs you: (\d)/i.exec(await text())?.[1] ?? '';
  const before = await waiting();
  await go('/publishing/approvals');
  await press(await find(/approvals\/:id\/approve/));
  await press(await find(/approvals\/:id\/(?:approve|refuse)/));
  await go('/home');
  check('what is decided on one page shows on another', before === '4' && (await waiting()) === '3', `waiting ${before}, then ${await waiting()}`);

  await go('/character/personality');
  await b.run(b.page, `(() => { const w = ${W}; const t = w.document.querySelector('textarea'); t.value = 'A host called ${TYPED}.'; t.dispatchEvent(new w.Event('input', { bubbles: true })); w.document.querySelector('[data-save-go]').click(); })()`);
  await sleep(1500);
  await go('/character/told');
  check('a changed character stands in what she is told', (await text()).includes(`A host called ${TYPED}`));

  await go('/publishing/streams/harbour');
  const face = `(() => { const i = [...${W}.document.querySelectorAll('img')].map((x) => x.src); return JSON.stringify(i); })()`;
  const was = await b.run<string>(b.page, face);
  const sent = await press(await find(/\/portraits(?: "|$)/));
  if (process.env['SHOW']) console.log(JSON.stringify(sent));
  await sleep(2500);
  const is = await b.run<string>(b.page, face);
  const shown = await b.run<boolean>(b.page, `(async () => { const i = [...${W}.document.querySelectorAll('img')].find((x) => x.src.startsWith('blob:')); if (!i) return false; i.loading = 'eager'; await i.decode(); return i.naturalWidth === 64; })()`);
  check("a chosen picture is shown out of the browser's own memory", was !== is && shown, shown ? '' : is.split(',').slice(-2).join());

  await b.send('Page.reload', {}, b.page);
  await sleep(300);
  for (let i = 0; i < 200 && !(await b.run<boolean>(b.page, 'Boolean(window.demo && demo.ready())').catch(() => false)); i++) await sleep(60);
  await sleep(900);
  await b.run(b.page, `${HANDS}; T.typed = ${JSON.stringify(TYPED)}; 1`);
  await go('/character/told');
  check('a page that is loaded anew finds the changes again', (await text()).includes(`A host called ${TYPED}`));

  await go(`/search?q=${TYPED}`);
  const bar = await b.run<string>(b.page, `location.href + ' ' + ${W}.location.href + ' ' + ${W}.demoAt.search`);
  check('a searched word is known to the page and stands in no address of the browser', bar.endsWith(`?q=${TYPED}`) && !bar.split(' ').slice(0, 2).join(' ').includes(TYPED), bar);

  /* a stream: in the panel's own tab here, with everything a visitor of it can press */
  await open(b, '/embed/harbour');
  const posts = (): Promise<number> => b.run<number>(b.page, `${W}.document.querySelectorAll('ul.items > li').length`);
  const all = await posts();
  await b.run(b.page, `(() => { const w = ${W}; const i = w.document.querySelector('input[type=search], input[name=q]'); i.value = 'ferry'; i.dispatchEvent(new w.Event('input', { bubbles: true })); i.form && i.form.requestSubmit(); })()`);
  await sleep(1800);
  const few = await b.run<string[]>(b.page, `[...${W}.document.querySelectorAll('ul.items > li')].map((l) => l.innerText)`);
  const hits = few.filter((t) => /ferry/i.test(t)).length;
  check('a stream shows its posts and searches in them', all > 5 && hits > 2 && few.length <= hits * 2, `${String(all)} posts, then ${String(few.length)}, of them ${String(hits)} with the word`);
  const broken = await b.run<string[]>(b.page, `(async () => { const w = ${W}; const out = []; for (const i of w.document.images) { if (!i.getAttribute('src') || i.loading === 'lazy' && !i.complete) continue; await i.decode().catch(() => 0); if (!i.naturalWidth && i.src !== 'data:,') out.push(i.src); } return out; })()`);
  check('every picture of the stream is there', broken.length === 0, broken.join(', '));

  await open(b, '/abilities/music');
  await b.run(b.page, `(() => { const w = ${W}; w.document.querySelector('[data-play-track]').click(); })()`);
  await sleep(1500);
  check('a song has its sound', asked.some((a) => /\/files\/[0-9a-f]+\.mp3$/.test(a.url)));

  const out = await press(await find(/POST \/logout/));
  await b.run(b.page, `T.said.length = 0; (() => { const f = ${W}.document.querySelector('form'); f.elements.username.value = '${TYPED}'; f.elements.password.value = '${TYPED}'; f.requestSubmit(); })()`);
  await sleep(1200);
  const inside = await b.run<string>(b.page, "T.where() + ' ' + T.said.join()");
  check('any name and any password let you in again', (out.said ?? []).join().startsWith('Signed out') && inside.startsWith('/home In the demo everybody'), inside);

  await b.run(b.page, "document.querySelector('[data-again]').click(); 1");
  for (let i = 0; i < 200 && !(await b.run<boolean>(b.page, 'demo.ready()')); i++) await sleep(60);
  await sleep(900);
  await go('/character/told');
  const end = await text();
  check('"Start again" puts everything back', !end.includes(TYPED) && end.includes('A calm host') && (await b.run<string>(b.page, "sessionStorage.getItem('demo-changes') || ''")) === '');
}

/** The three addresses outside that open, before the demo has started and on a phone, and one of the many that do not. */
const LEGAL = ['https://cind3r3lla.com/en/legal', 'https://cind3r3lla.com/en/legal/privacy', 'https://cind3r3lla.com/en/legal#liability'];
async function links(b: Browser): Promise<void> {
  const tabs = async (): Promise<{ targetId: string; url: string }[]> => ((await b.send('Target.getTargets'))['targetInfos'] as { targetId: string; url: string; type: string }[]).filter((t) => t.type === 'page');
  const press = async (box: string): Promise<string[]> => {
    const had = new Set((await tabs()).map((t) => t.targetId));
    const [x, y] = await b.run<number[]>(b.page, box) as [number, number];
    for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, b.page);
    await sleep(700);
    const came = (await tabs()).filter((t) => !had.has(t.targetId));
    for (const t of came) await b.send('Target.closeTarget', { targetId: t.targetId });
    return came.map((t) => t.url);
  };
  // The engine never arrives here: what is pressed now has to work without it.
  const noted = b.errors.length;
  await b.send('Network.enable', {}, b.page);
  await b.send('Network.setBlockedURLs', { urls: ['*/demo/panel-*'] }, b.page);
  for (const [width, height] of [[1440, 900], [641, 900], [390, 844], [320, 640]] as const) {
    await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, b.page);
    await b.send('Page.navigate', { url: `http://127.0.0.1:${String(PORT)}/home` }, b.page);
    await sleep(1500);
    const at = await b.run<{ ready: boolean; all: string[]; bad: string[]; wide: boolean; high: number }>(b.page, `(() => {
      const box = (e) => e.getBoundingClientRect(); const bar = document.querySelector('.bar'); const parts = [document.querySelector('[data-line]'), ...bar.querySelectorAll('a, button')]; const bad = [];
      parts.forEach((e, i) => { const r = box(e); if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > box(bar).bottom || r.height < 10) bad.push(e.textContent + ' is cut'); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (top !== e) bad.push(e.textContent + ' is covered');
        parts.slice(i + 1).forEach((o) => { const s = box(o); if (r.left < s.right && s.left < r.right && r.top < s.bottom && s.top < r.bottom) bad.push(e.textContent + ' on ' + o.textContent); }); });
      const again = box(bar.querySelector('button')); const last = [...bar.querySelectorAll('a')].pop(); if (box(last).right > again.left) bad.push('not left of Start again');
      return { ready: demo.ready(), all: [...document.querySelectorAll('a')].map((a) => a.textContent + ' ' + a.getAttribute('href') + ' ' + a.target + ' ' + a.rel), bad, wide: document.documentElement.scrollWidth > innerWidth, high: box(bar).height }; })()`);
    check(`at ${String(width)} pixels the line holds its words, three links and the button`, !at.ready && at.bad.length === 0 && !at.wide && at.high < 64 && at.all.join('|') === ['Legal notice', 'Privacy', 'Disclaimer'].map((w, i) => `${w} ${LEGAL[i] ?? ''} _blank noopener`).join('|'), [...at.bad, `${String(at.high)} high`].join('; '));
    if (process.env['SHOTS']) await b.shot(join(process.env['SHOTS'], `line-${String(width)}.png`));
    if (width !== 1440 && width !== 390) continue;
    const went: string[] = [];
    for (let i = 0; i < 3; i++) went.push(...(await press(`(() => { const r = document.querySelectorAll('.law a')[${String(i)}].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`)));
    check('each opens its address in a new tab, without the engine', went.join() === LEGAL.join(), went.join());
  }
  await b.send('Network.setBlockedURLs', { urls: [] }, b.page);
  // That the engine is missing was written down, and was meant.
  b.errors.splice(noted);
  await b.send('Emulation.clearDeviceMetricsOverride', {}, b.page);
  // The panel's own links to other sites, on the page that has the line of the maker under it.
  await open(b, '/home');
  await sleep(900);
  const inside = await b.run<{ href: string; n: number }>(b.page, `(() => { const a = [...T.outside()]; if (a[0]) a[0].scrollIntoView({ block: 'center' }); return { href: a[0] ? a[0].href : '', n: a.length }; })()`);
  const out = await press(`(() => { const f = document.querySelector('iframe').getBoundingClientRect(); const r = T.outside()[0].getClientRects()[0]; return [f.left + r.left + r.width / 2, f.top + r.top + r.height / 2]; })()`);
  const said = await b.run<string>(b.page, "document.querySelector('[data-line]').textContent");
  check('a link of the panel to another site still does not open, and says so', inside.n > 0 && out.length === 0 && said.startsWith('This link leads to another site'), `${inside.href}: ${out.join() || said}`);
}

async function main(): Promise<void> {
  const given = process.env['DEMO'];
  const folder = given ? resolve(given) : join(tempDir('cinderella-demo-check-'), 'site');
  if (!given) await buildDemo(folder, () => undefined);
  const { server, asked } = await serveDemo(folder, PORT);
  const b = await launch({ port: 9430, width: 1440, height: 1000, extra: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] });
  const pressed = new Set<string>();
  const seen = new Set<string>();
  const wrong: string[] = [];
  const told = new Set<string>();
  const counts = { pages: 0, actions: 0 };
  await open(b, '/home');

  const group = (href: string): string => href.split('/')[1] ?? '';
  const pages = Object.keys(PAGES).filter((h) => (PART === '' || group(h) === PART) && (process.env['ONLY'] ?? h) === h);
  if (PART === '' || PART === 'stream') pages.push('/embed/harbour', '/embed/garden');
  const began = Date.now();
  while (pages.length > 0) {
    if (Date.now() - began > 600_000) {
      wrong.push(`the walk found no end; left: ${pages.join(', ')}`);
      break;
    }
    const url = pages.shift() as string;
    const pattern = url.split('?')[0]?.replace(...ID).replace(...LAW).replace(...STREAM) ?? '';
    if (seen.has(pattern + (url.includes('?') ? url.slice(url.indexOf('?')) : ''))) continue;
    seen.add(pattern + (url.includes('?') ? url.slice(url.indexOf('?')) : ''));
    // The panel opens a stream in a tab of its own, so it is opened by itself here too.
    if (url.startsWith('/embed')) await open(b, url);
    const how = await b.run<string>(b.page, `T.go(${JSON.stringify(url)})`);
    if (how !== '') { wrong.push(`${url}: ${how}`); continue; }
    counts.pages++;
    // One of each kind of page that is only reached from here: one law, one track, one stream.
    for (const h of await b.run<string[]>(b.page, 'T.hrefs()')) {
      // A page of its own that hangs on the same address: a proposal and an entry of the public names.
      if (/^\/abilities\/public-names\?(?:proposal|entry)=\d+$/.test(h)) {
        if (!seen.has(h) && !pages.includes(h) && group(h) === group(url)) pages.unshift(h);
        continue;
      }
      const p = h.split('?')[0]?.replace(...ID).replace(...LAW).replace(...STREAM) ?? '';
      if (h.includes('?') || h in PAGES || seen.has(p) || group(h) !== group(url) || /^\/(?:en|assets|files|embed)/.test(h)) continue;
      if (!pages.some((x) => x.replace(...ID).replace(...LAW).replace(...STREAM) === p)) pages.unshift(h);
    }
    const list = (await b.run<string[]>(b.page, 'T.list()')).filter((k) => !pressed.has(k)).sort((x, y) => Number(LAST.test(x)) - Number(LAST.test(y)));
    let took = false;
    let hard = false;
    const retried = new Set<string>();
    for (let i = 0; i < list.length; i++) {
      const key = list[i] as string;
      if (/logout/.test(key) && pages.length > 0) continue;
      if (process.env['SHOW']) console.log(`    ... ${key}`);
      const r = await Promise.race([b.run<Came>(b.page, `T.press(${JSON.stringify(key)})`), sleep(25_000).then((): Came => ({ bad: ['no end within 25 seconds'] }))]);
      if (r.gone) {
        // What stood in the way of it was pressed before: from the beginning, and once more.
        if (!took || retried.has(key)) { wrong.push(`${url}: ${key}: not there any more`); continue; }
        retried.add(key);
        await again(b);
        took = false;
        await b.run(b.page, `T.go(${JSON.stringify(url)})`);
        list.splice(i + 1, 0, key);
        continue;
      }
      pressed.add(key);
      counts.actions++;
      if (process.env['SHOW']) console.log(`    ${((Date.now() - began) / 1000).toFixed(1)}  ${url}  ${key}  ${JSON.stringify(r)}`);
      for (const w of r.said ?? []) told.add(w);
      const why = [
        ...(r.bad ?? []), ...(r.broken ? ['the page is empty'] : []),
        ...(r.refused ?? []).filter((x) => !MAY_REFUSE.some(([re]) => re.test(`${key} ${x}`))).map((x) => `refused: ${x}`),
        ...(r.nothing || key.startsWith('button ') || (r.sent ?? []).length > 0 || r.moved ? [] : [`nothing happened${(r.errors ?? []).length > 0 ? ` (${(r.errors ?? []).join('; ')})` : ''}`]),
      ];
      if (why.length > 0) wrong.push(`${url}: ${key}: ${why.join(' | ')}`);
      took = true;
      if (LAST.test(key) || /press POST/.test(key)) hard = true;
      await b.run(b.page, `T.go(${JSON.stringify(url)})`);
    }
    if (hard) await again(b);
  }
  if (PART === '' || PART === 'keeps') await keeps(b, asked);
  if (PART === '' || PART === 'links') await links(b);
  console.log(`  ${String(counts.pages)} pages opened, ${String(counts.actions)} actions pressed in ${((Date.now() - began) / 1000).toFixed(0)} s`);
  check('every page opens and every action is answered', wrong.length === 0, wrong.length > 0 ? `\n      ${wrong.join('\n      ')}` : '');
  // What only plays a sample says so. Signing out and in is pressed and read in the part "keeps".
  const silent = NOTES.filter(([when, words]) => !told.has(words) && !/\/log(?:in|out)/.test(when));
  if (PART === '') check('whatever only plays a sample says so', silent.length === 0, silent.map(([when]) => when).join(', '));
  else console.log(`  said here: ${[...told].map((w) => w.split(/[:.]/)[0]).join(' | ') || 'nothing'}`);
  // Chrome's own remarks about a check that presses without a hand: a page left with unsent words, a form sent
  // from a step that is folded away, and the way back to a stream that was just deleted, which is no page of the panel any more.
  const said = [...new Set(b.errors)].filter((e) => !/never had a user gesture|is not focusable|ViewTransition opt-in disabled/.test(e));
  check('no page wrote an error', said.length === 0, said.slice(0, 12).join('\n      '));

  /* ── what the browser asked for ── */
  const files = new Set(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(folder.length).replace(/\\/g, '/')));
  const strange = asked.filter((a) => a.method !== 'GET' || a.body !== '' || a.status >= 400 || !(files.has(a.url.replace(/\?(?:v=[0-9a-f]+|\d+)$/, '')) || files.has(`${a.url.replace(/\?\d+$/, '')}.html`) || a.url === '/' || a.url === '/favicon.ico'));
  check('the browser fetched files of the demo and nothing else', strange.length === 0 && asked.length > 20, `${String(asked.length)} requests${strange.slice(0, 8).map((a) => `\n      ${a.method} ${a.url} ${String(a.status)}`).join('')}`);
  check('no request carried a typed word', !asked.some((a) => decodeURIComponent(a.url + a.body).includes(TYPED)));
  // The door itself is tried, with the browser's own means and not the demo's: the policy has to be what holds.
  const door = await b.run<string>(b.page, `(async () => { const f = document.createElement('iframe'); document.body.append(f); const w = f.contentWindow; const out = []; for (const u of [location.origin + '/robots.txt?${TYPED}', 'https://example.org/${TYPED}']) out.push(await w.fetch(u).then(() => 'open', () => 'shut')); out.push(w.navigator.sendBeacon(location.origin + '/x?${TYPED}', 'x') ? 'sent' : 'shut'); f.remove(); return out.join(' '); })()`);
  await sleep(300);
  check('the browser itself refuses every connection', door.startsWith('shut shut') && !asked.some((a) => a.url.includes(TYPED)), door);
  const kept = await b.run<string>(b.page, `JSON.stringify({ cookie: Object.getOwnPropertyDescriptor(Document.prototype, 'cookie').get.call(document), local: localStorage.length })`);
  check('no cookie and nothing kept beyond the tab', kept === '{"cookie":"","local":0}', kept);
  const cookies = (await b.send('Network.getAllCookies', {}, b.page))['cookies'] as unknown[];
  check('the browser holds no cookie of the demo', cookies.length === 0, String(cookies.length));

  b.close();
  server.close();
  console.log(failures === 0 ? 'verify:demo-browser: all green' : `verify:demo-browser: ${String(failures)} failed`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
