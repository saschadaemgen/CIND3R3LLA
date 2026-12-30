/**
 * The panel over a database of the size of the real one, in a real Chrome that writes down when
 * something is to be seen (CCB-S6-059). Shared by `measure-panel.ts` and `verify-speed-browser.ts`.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { buildPreviewApp } from './preview-app.js';
import { launch, sleep, type Browser } from './chrome.js';
import type { Queryable } from '../../src/db/pool.js';

export interface Step {
  name: string;
  /** From the press to the first change on the screen, to the new state, and until nothing moves. */
  first: number | null;
  done: number | null;
  still: number | null;
  /** From the page's answer (its last byte) until it is complete and readable. Only for a page change. */
  arrived: number | null;
  server: number;
  questions: number;
  /** How many whole pages the browser asked for. */
  pages: number;
}
export interface Lost {
  after: number;
  from: string;
  to: string;
  why: string;
  seen: string;
}
export interface Stage {
  b: Browser;
  db: Queryable;
  run<T>(js: string): Promise<T>;
  go(path: string): Promise<void>;
  steps(only?: RegExp): Promise<Step[]>;
  menu(presses: number, seed: number): Promise<{ presses: number; lost: Lost[] }>;
  /** Told every address the browser asks for. */
  asked: ((url: string) => void) | null;
  /** How long the server waits before it begins, for a press that has to wait. */
  slow: number;
  close(): Promise<void>;
}

/** Invented content, as many rows as the real archive holds (2026-12-30). */
async function fill(db: Queryable): Promise<void> {
  await db.query(`INSERT INTO consent (member_id, opted_in_at, approved_at)
    SELECT 'size-member-' || n, now() - interval '300 days', now() - interval '300 days' FROM generate_series(1, 38) n ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO messages (group_id, group_msg_id, shared_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json)
    SELECT 1 + n % 10, 1000000 + n, 'size-' || n, 'size-member-' || (n % 95), 'Member ' || (n % 95), now() - n * interval '40 minutes', 'text',
           'Invented words number ' || n || ' about the lamp in the hall and the ferry at noon.', jsonb_build_object('n', n, 'x', repeat('x', 400))
      FROM generate_series(1, 6400) n`);
  await db.query(`INSERT INTO messages (group_id, group_msg_id, shared_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json, is_bot, bot_category, mentions_scanned, search_body, bridge_channel_key, bridge_channel_name)
    SELECT 4, 2000000 + n, 'size-c-' || n, 'preview-bot-member', 'CIND3R3LLA', now() - n * interval '3 hours', 'text', 'Announcement number ' || n, '{}'::jsonb, TRUE, 'bridge', TRUE, 'Announcement number ' || n, p.channel_key, p.channel_name
      FROM generate_series(1, 110) n
      JOIN (SELECT *, row_number() OVER (ORDER BY channel_key) AS r, count(*) OVER () AS c FROM cinderella_bridge_channel_publication) p ON p.r = 1 + n % p.c`);
  await db.query('ANALYZE');
}

/** Runs in every page: evaluates what is looked for in every frame and writes down when it came true. */
const WATCH = `(() => {
  const now = () => performance.timeOrigin + performance.now();
  const read = () => { try { return JSON.parse(localStorage.getItem('speed') || 'null'); } catch (e) { return null; } };
  const write = (m) => localStorage.setItem('speed', JSON.stringify(m));
  const test = (js) => { try { return Boolean((0, eval)(js)); } catch (e) { return false; } };
  addEventListener('pointerup', () => { const m = read(); if (m && !m.at) { m.at = now(); write(m); } }, true);
  addEventListener('pointerdown', (e) => { const l = JSON.parse(localStorage.getItem('presses') || '[]'); l.push(['down', where(e)]); localStorage.setItem('presses', JSON.stringify(l.slice(-12))); }, true);
  const where = (e) => { const a = e.target.closest && e.target.closest('a, summary'); return location.pathname + ' > ' + (a ? a.getAttribute('href') || a.textContent.trim().slice(0, 12) : e.target.className || e.target.tagName); };
  for (const type of ['pointerup', 'click']) addEventListener(type, (e) => { const l = JSON.parse(localStorage.getItem('presses') || '[]'); l.push([type === 'click' ? 'click' : 'up', where(e)]); localStorage.setItem('presses', JSON.stringify(l.slice(-12))); }, true);
  const moving = () => document.getAnimations().some((a) => a.playState === 'running' && a.effect && a.effect.getComputedTiming().iterations !== Infinity && !/^(lit|left-out)$/.test(a.animationName || ''));
  let calm = 0;
  const frame = () => {
    const m = read();
    if (m && m.at && document.body) {
      const t = now();
      let change = false;
      if (!m.first && test(m.look)) { m.first = t; change = true; }
      if (!m.done && test(m.want)) { m.done = t; const n = performance.getEntriesByType('navigation')[0]; m.answer = m.page ? performance.timeOrigin + n.responseEnd : null; change = true; }
      if (m.done && !m.still) { calm = moving() || document.readyState !== 'complete' ? 0 : calm + 1; if (calm > 2) { m.still = t; change = true; } }
      if (change) write(m);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})()`;

/** The parts of the page can be read: nothing still on its way in is faint. */
const READABLE = `[...document.querySelectorAll('.in')].every((e) => +getComputedStyle(e).opacity > 0.94)`;

export async function stage(port: number, debug: number): Promise<Stage> {
  const { app, db } = await buildPreviewApp(port, true);
  await fill(db);
  const turn = new AsyncLocalStorage<{ q: number }>();
  const query = db.query.bind(db);
  db.query = ((text: string, values?: readonly unknown[]) => {
    const t = turn.getStore();
    if (t) t.q++;
    return query(text, values);
  }) as typeof db.query;
  const self = { asked: null as Stage['asked'], slow: 0 };
  let seen: { url: string; method: string; ms: number; q: number; html: boolean }[] = [];
  app.addHook('onRequest', (req, reply, done) => {
    // A page the server draws into the answer to a step is asked for by nobody.
    if (req.socket.remotePort === undefined) {
      done();
      return;
    }
    const from = performance.now();
    const t = { q: 0 };
    reply.raw.on('finish', () => {
      if (/^\/assets\/|live\.json|index\.json/.test(req.url)) return;
      seen.push({ url: req.url, method: req.method, ms: performance.now() - from, q: t.q, html: String(reply.getHeader('content-type') ?? '').startsWith('text/html') });
    });
    self.asked?.(req.url);
    turn.run(t, () => (self.slow > 0 && !/^\/assets\//.test(req.url) ? void setTimeout(done, self.slow) : done()));
  });
  await app.listen({ host: '127.0.0.1', port });
  const base = `http://127.0.0.1:${String(port)}`;
  const b = await launch({ width: 1280, height: 900, port: debug });
  await b.send('Page.setBypassCSP', { enabled: true }, b.page);
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH }, b.page);
  await b.send('Network.enable', {}, b.page);
  await b.send('Network.emulateNetworkConditions', { offline: false, latency: 32, downloadThroughput: -1, uploadThroughput: -1 }, b.page);

  const run = async <T>(js: string): Promise<T> => {
    // Between two pages there is no document to ask. The next one is.
    for (let i = 0; ; i++) {
      try {
        return await b.run<T>(b.page, js);
      } catch (err) {
        if (i > 40) throw err;
        await sleep(10);
      }
    }
  };
  const until = async (js: string, ms = 8000): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await run<boolean>(js)) return true;
    return false;
  };
  const go = async (path: string): Promise<void> => {
    // Out of the menu: what is open there stays open while the pointer is in it.
    await b.mouse('mouseMoved', 760, 450);
    await sleep(30);
    await b.send('Page.navigate', { url: base + path }, b.page);
    await until(`location.pathname === ${JSON.stringify(path.split(/[?#]/)[0])} && document.readyState === 'complete'`);
    await until(`document.querySelectorAll('.in').length === 0`);
    await sleep(120);
  };
  const at = (sel: string): Promise<{ x: number; y: number } | null> =>
    run(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return r.height === 0 ? null : { x: r.left + Math.min(r.width / 2, 90), y: r.top + r.height / 2 }; })()`);
  const press = async (sel: string): Promise<void> => {
    const p = await at(sel);
    if (!p) throw new Error(`Nothing to press: ${sel}`);
    await b.mouse('mouseMoved', p.x, p.y);
    await sleep(80);
    await b.mouse('mousePressed', p.x, p.y);
    await sleep(60);
    await b.mouse('mouseReleased', p.x, p.y);
  };

  /** One step: `look` is the first change, `want` the new state. Both are asked in every frame. */
  const step = async (name: string, o: { sel: string; look: string; want: string; page?: boolean }): Promise<Step> => {
    seen = [];
    await run(`localStorage.setItem('speed', JSON.stringify(${JSON.stringify({ look: o.look, want: o.want, page: o.page === true })}))`);
    await press(o.sel);
    await until(`(() => { const m = JSON.parse(localStorage.getItem('speed')); return m && m.still; })()`, 12000);
    await sleep(250);
    const m = await run<{ at: number; first?: number; done?: number; still?: number; answer?: number | null }>(`JSON.parse(localStorage.getItem('speed'))`);
    await run(`localStorage.removeItem('speed')`);
    const since = (t: number | undefined): number | null => (t === undefined ? null : t - m.at);
    return {
      name,
      first: since(m.first),
      done: since(m.done),
      still: since(m.still),
      arrived: m.answer && m.done ? m.done - m.answer : null,
      server: seen.reduce((s, r) => s + r.ms, 0),
      questions: seen.reduce((s, r) => s + r.q, 0),
      pages: seen.filter((r) => r.html && r.method === 'GET').length,
    };
  };
  const open = (name: string, sel: string, path: string): Promise<Step> =>
    step(name, { sel, look: `document.querySelector('.nv.at, .bt.at, .gh.at') || location.pathname === ${JSON.stringify(path)}`, want: `location.pathname === ${JSON.stringify(path)} && ${READABLE}`, page: true });
  const openGroup = async (g: string): Promise<void> => {
    if (await run<boolean>(`document.querySelector('.grp[data-g=${g}]').classList.contains('on')`)) return;
    await run(`document.querySelector('.grp[data-g=${g}] > summary').click()`);
    await sleep(800);
  };

  await go('/preview-login');

  const steps = async (only = /./): Promise<Step[]> => {
    const out: Step[] = [];
    const did = async (name: string, f: () => Promise<Step>): Promise<void> => {
      if (!only.test(name)) return;
      try {
        out.push(await f());
      } catch (err) {
        console.log(`${name}: ${err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err)}`);
      }
    };
    await did('Open Home', async () => {
      await go('/character/personality');
      return open('Open Home', '.gh-home', '/home');
    });
    await did('Open Personality', async () => {
      await go('/home');
      await openGroup('character');
      return open('Open Personality', 'a.nv[href="/character/personality"]', '/character/personality');
    });
    await did('Open Consent', async () => {
      await go('/home');
      await openGroup('publishing');
      return open('Open Consent', 'a.nv[href="/publishing/consent"]', '/publishing/consent');
    });
    await did('Open Streams', async () => {
      await go('/publishing/consent');
      return open('Open Streams', 'a.nv[href="/publishing/streams"]', '/publishing/streams');
    });
    await did('Open a stream', async () => {
      await go('/publishing/streams');
      const path = await run<string>(`document.querySelector('a.bt[href^="/publishing/streams/"]').getAttribute('href')`);
      return open('Open a stream', `a.bt[href="${path}"]`, path);
    });
    await did('Save a setting', async () => {
      await go('/character/personality');
      await run(`(() => { const e = document.querySelector('main input[type=range]'); e.value = e.value === '3' ? '4' : '3'; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(800);
      return step('Save a setting', { sel: '[data-save-go]', look: `/^Saving/.test(document.querySelector('[data-save-text]').textContent)`, want: `document.querySelector('.chg.kept') && document.querySelector('.sv.on') && / saved$/.test(document.querySelector('[data-save-text]').textContent)` });
    });
    await did('Turn a switch', async () => {
      await go('/abilities/channel-bridge');
      const id = await run<string>(`(() => { const f = [...document.querySelectorAll('form[data-switch]')].find((f) => f.querySelector('input[type=checkbox]').checked); f.scrollIntoView({ block: 'center' }); return f.id; })()`);
      await sleep(300);
      return step('Turn a switch', { sel: `#${id} .sw, #${id} input[type=checkbox]`, look: `!document.querySelector('#${id} input[type=checkbox]').checked`, want: `!document.querySelector('#${id} input[type=checkbox]').checked && !document.querySelector('#${id} [aria-busy], #${id}.works') && document.querySelector('#${id} [data-line]').textContent !== ${JSON.stringify(await run<string>(`document.querySelector('#${id} [data-line]').textContent`))}` });
    });
    await did('A step that asks', async () => {
      await go('/abilities/channel-bridge');
      const row = await run<string>(`(() => { document.querySelectorAll('.ch-d').forEach((d) => { d.open = true; d.classList.add('on'); }); const x = document.querySelector('form[action$="/delete"] [data-ask]'); x.closest('.rw').scrollIntoView({ block: 'center' }); return x.closest('.rw').id; })()`);
      await sleep(900);
      await run(`document.querySelector('#${row} [data-ask]').click()`);
      await sleep(900);
      return step('A step that asks', { sel: '.ask .yes', look: `document.querySelector('.ask.works') || !document.getElementById('${row}')`, want: `!document.getElementById('${row}') || document.getElementById('${row}').getBoundingClientRect().height < 4` });
    });
    await did('Add something', async () => {
      await go('/publishing/streams');
      await run(`document.querySelector('[data-add]').click()`);
      await sleep(1100);
      await run(`document.querySelector('[data-add-screen] input[name=name]').value = 'A new lamp'`);
      return step('Add something', { sel: '[data-add-screen] button[type=submit]', look: `document.querySelector('[data-add-screen] .works') || !document.querySelector('[data-add-screen].on')`, want: `[...document.querySelectorAll('main .rl, main h1')].some((e) => e.textContent.includes('A new lamp') && e.getBoundingClientRect().height > 10) && !document.querySelector('[data-add-screen].on')` });
    });
    await did('Open a menu group', async () => {
      await go('/home');
      return step('Open a menu group', { sel: '.grp[data-g=publishing] > summary', look: `document.querySelector('.grp[data-g=publishing] .gp').getBoundingClientRect().height > 1 && document.querySelector('.grp[data-g=publishing]').open`, want: `document.querySelector('.grp[data-g=publishing] .dzc').getBoundingClientRect().height > document.querySelector('.grp[data-g=publishing] .gp').scrollHeight - 2` });
    });
    return out;
  };

  /**
   * Presses at random moments during and after a page change, as a hand does it: the eye takes the
   * place of a line, and the press comes 150 ms later at that place.
   */
  const menu = async (presses: number, seed: number): Promise<{ presses: number; lost: Lost[] }> => {
    let dice = seed;
    const random = (): number => {
      dice = (dice * 1103515245 + 12345) % 2147483648;
      return dice / 2147483648;
    };
    await go('/publishing/consent');
    const lost: Lost[] = [];
    let last = Date.now();
    let opened = false;
    for (let i = 0; i < presses; i++) {
      await sleep(Math.floor(random() * 900));
      // Nobody aims at a line while a group they have just opened by hand pushes it down.
      if (opened) await until(`document.getAnimations().every((a) => !/grid-template-rows/.test(a.transitionProperty || ''))`, 1500);
      const pick = Math.floor(random() * 1000);
      // Any line that can be seen; now and then a group is opened first, so that groups change.
      const found = await run<{ x: number; y: number; href: string; from: string; open: boolean } | null>(`(() => {
        localStorage.setItem('presses', '[]');
        const side = document.querySelector('.side'); if (!side) return null;
        const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.left + 90, y: r.top + r.height / 2, h: r.height }; };
        const inView = (p) => p.h > 20 && p.y > 70 && p.y < 690 && document.elementFromPoint(p.x, p.y);
        const lines = [...side.querySelectorAll('.grp a.nv')].filter((a) => a.closest('details').open && !a.hasAttribute('aria-current') && a.pathname !== location.pathname).map((a) => [a, box(a)]).filter(([a, p]) => inView(p) && a.contains(document.elementFromPoint(p.x, p.y)));
        if (${String(pick)} % 4 === 0) { const g = [...side.querySelectorAll('.grp:not([open]) > summary')].map((s) => [s, box(s)]).filter(([, p]) => inView(p)); const c = g[${String(pick)} % g.length]; if (c) return { ...c[1], href: c[0].parentElement.dataset.g, from: location.pathname, open: true }; }
        const c = lines[${String(pick)} % lines.length]; return c ? { ...c[1], href: c[0].pathname, from: location.pathname, open: false } : null;
      })()`);
      if (!found) {
        i--;
        await sleep(100);
        continue;
      }
      const after = Date.now() - last;
      await b.mouse('mouseMoved', found.x, found.y);
      await sleep(150);
      await b.mouse('mousePressed', found.x, found.y);
      await sleep(70);
      await b.mouse('mouseReleased', found.x, found.y);
      last = Date.now();
      opened = found.open;
      const want = found.open ? `document.querySelector('.grp[data-g="${found.href}"]')?.open === true` : `location.pathname === ${JSON.stringify(found.href)}`;
      if (await until(want, 2500)) continue;
      const seenAt = await run<[string, string][]>(`JSON.parse(localStorage.getItem('presses') || '[]')`);
      const kinds = seenAt.map(([k]) => k).join();
      const down = seenAt.find(([k]) => k === 'down')?.[1];
      const up = seenAt.find(([k]) => k === 'up')?.[1];
      const why = !down && !up ? 'neither the press nor its end reached a page' : !down ? 'it began on the old page and ended on the new one' : !up ? 'it ended where no page listened' : down.split(' > ')[0] !== up.split(' > ')[0] ? 'it began on the old page and ended on the new one' : down !== up ? 'the line moved between its beginning and its end' : !down.endsWith(found.href) && !found.open ? 'another line had moved under the pointer' : kinds.includes('click') ? 'it was clicked and nothing followed' : 'no click was made of it';
      lost.push({ after, from: found.from, to: found.href, why, seen: seenAt.map((x) => x.join(' ')).join('; ') });
      await until(`document.readyState === 'complete'`);
    }
    return { presses, lost };
  };

  return Object.assign(self, {
    b,
    db,
    run,
    go,
    steps,
    menu,
    async close() {
      b.close();
      await app.close();
    },
  });
}
