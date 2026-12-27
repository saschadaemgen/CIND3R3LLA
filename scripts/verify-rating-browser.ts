/**
 * The stream sorted by rating, pressed and scrolled in a real Chrome (CCB-S6-031, D-296). The
 * companion of `verify:rating`.
 *
 * The real server, framed by a host page of another origin as the website frames it, and by
 * itself. NOT in the offline set: it needs a Chrome (CHROME_PATH) and Node 22. It measures that
 * things move and that others do not; whether it looks right is seen by looking
 * (`RATING_SHOTS=<folder>` keeps the stills).
 *
 *   npx tsx scripts/verify-rating-browser.ts
 */

import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { buildStage, DEMO } from './lib/full-view-stage.js';
import { serveHost } from './lib/full-view-host.js';
import { findChrome, launch, sleep, type Browser } from './lib/chrome.js';
import { recordOptIn } from '../src/db/consent.js';
import { applyReaction, grantReactionConsent } from '../src/db/reactions.js';
import { upsertMessage } from '../src/db/messages.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}
const SHOTS = process.env['RATING_SHOTS'];

async function main(): Promise<void> {
  if (findChrome() === null) {
    console.error('No Chrome found: set CHROME_PATH. This check was NOT run.');
    process.exit(2);
  }
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const probe = await serveHost(0, 'http://127.0.0.1/');
  const port = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
  const STREAM = `http://127.0.0.1:${String(port)}`;
  const stage = await buildStage({ origin: STREAM });
  const { db, ids } = stage;
  const host = await serveHost(0, `${STREAM}/embed/${stage.limited}`);
  const HOST = `http://localhost:${String((host.address() as AddressInfo).port)}`;
  await stage.app.listen({ port, host: '127.0.0.1' });

  const fans = ['fan-1', 'fan-2', 'fan-3', 'fan-4'];
  for (const m of ['author', ...fans]) {
    await recordOptIn(db, m, '2026-01-01T00:00:00Z');
    await grantReactionConsent(db, m, '2026-01-01T00:00:00Z');
  }
  let seq = 5000;
  const post = async (text: string, minutesAgo: number): Promise<number> =>
    upsertMessage(db, { groupId: DEMO, groupMsgId: ++seq, sharedMsgId: null, senderMemberId: 'author', senderDisplayName: 'Grace', sentAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(), type: 'text', textBody: text, linksText: null, rawJson: {} });
  const react = async (id: number, reaction: '👍' | '👎' | '❤', n: number, added = true): Promise<void> => {
    const r = await db.query<{ group_msg_id: string }>('SELECT group_msg_id FROM messages WHERE id = $1', [id]);
    for (const memberId of fans.slice(0, n))
      await applyReaction(db, { groupId: DEMO, groupMsgId: Number(r.rows[0]?.group_msg_id), memberId, reaction, at: new Date().toISOString(), added });
  };
  // This week: sixty posts, some rated. The pictures of the stage are brought into it.
  const words = ['The harbour is quiet tonight.', 'Does anybody know a good way to split a video without losing its sound?', 'It works on the second try, every time.', 'I will be back on Thursday.', 'Look at the third picture again, there is somebody in the window.'];
  const made: number[] = [];
  for (let i = 0; i < 60; i++) made.push(await post(`${words[i % words.length] ?? ''} (${String(i + 1)})`, 200 + i * 90));
  for (const [i, n] of [[7, 3], [21, 2], [33, 2], [48, 1]] as const) await react(made[i] ?? 0, '👍', n);
  await react(made[2] ?? 0, '👎', 2);
  const pics = [ids.portrait, ids.wide, ids.square, ids.animated];
  for (const [i, id] of pics.entries()) await db.query('UPDATE messages SET sent_at = $2 WHERE id = $1', [id, new Date(Date.now() - (30 + i * 7) * 3_600_000).toISOString()]);
  await react(ids.wide, '❤', 4);
  await react(ids.animated, '👍', 1);

  const embed = `/embed/${stage.limited}`;
  const expected = async (q: string): Promise<string[]> => {
    const d = (await stage.app.inject({ url: `${embed}/page?view=frame&${q}` })).json<{ html: string }>();
    return [...d.html.matchAll(/id="(msg-\d+)"/g)].map((m) => m[1] ?? '');
  };

  async function visit(o: { framed: boolean; phone?: boolean; still?: boolean; query?: string }): Promise<{
    b: Browser;
    doc: string;
    place(sel: string): Promise<{ x: number; y: number; w: number; h: number; hit: boolean }>;
    press(sel: string): Promise<void>;
    shown(): Promise<string[]>;
    tick(): Promise<void>;
    shot(name: string): Promise<void>;
  }> {
    const b = await launch({
      port: 9200 + Math.floor(Math.random() * 400),
      width: o.phone ? 390 : 1280,
      height: o.phone ? 844 : 900,
      ...(o.phone ? { mobile: true } : {}),
      ...(o.still ? { extra: ['--force-prefers-reduced-motion'] } : {}),
    });
    await b.send('Page.navigate', { url: o.framed ? `${HOST}/dark` : `${STREAM}${embed}?${o.query ?? ''}` }, b.page);
    const doc = o.framed ? await b.frame((u) => u.includes('view=frame')) : b.page;
    await sleep(2200);
    const place = async (sel: string): Promise<{ x: number; y: number; w: number; h: number; hit: boolean }> => {
      const off = o.framed ? (JSON.parse(await b.run<string>(b.page, `(function(){var r=document.getElementById('cinderella-stream').getBoundingClientRect();return JSON.stringify([r.left,r.top])})()`)) as [number, number]) : [0, 0];
      const p = JSON.parse(await b.run<string>(doc, `(function(){var e=document.querySelector(${JSON.stringify(sel)}),r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,h=document.elementFromPoint(x,y);return JSON.stringify([x,y,r.width,r.height,!!h&&(h===e||e.contains(h))])})()`)) as [number, number, number, number, boolean];
      return { x: (off[0] ?? 0) + p[0], y: (off[1] ?? 0) + p[1], w: p[2], h: p[3], hit: p[4] };
    };
    return {
      b,
      doc,
      place,
      press: async (sel) => {
        const p = await place(sel);
        if (o.phone) await b.tap(p.x, p.y);
        else await b.click(p.x, p.y);
      },
      shown: async () => JSON.parse(await b.run<string>(doc, `JSON.stringify([].map.call(document.querySelectorAll('ul.items>li.item'),function(l){return l.id}))`)) as string[],
      tick: async () => {
        await b.run(doc, `document.dispatchEvent(new Event('visibilitychange'))`);
        await sleep(900);
      },
      shot: async (name) => {
        if (SHOTS) await b.shot(`${SHOTS}/${name}.png`);
      },
    };
  }
  const look = `(function(){var q=function(s){return document.querySelector(s)},m=q('.seg-mark'),r=m.getBoundingClientRect(),g=m.parentNode.getBoundingClientRect(),p=q('.period'),t=q('.times'),w=q('.when');return JSON.stringify({mark:r.left-g.left,width:r.width,period:!p.hidden,pop:p.hidden?0:+getComputedStyle(p).opacity,times:!t.hidden,top:t.hidden?0:+getComputedStyle(t).opacity,h:w.offsetHeight,list:q('#stream-list').getBoundingClientRect().top})})()`;
  interface Look { mark: number; width: number; period: boolean; pop: number; times: boolean; top: number; h: number; list: number }

  for (const phone of [false, true]) {
    const name = phone ? '390' : '1280';
    console.log(`\n${phone ? '2' : '1'}. In the website's frame at ${name} px`);
    const v = await visit({ framed: true, phone });
    const now = async (): Promise<Look> => JSON.parse(await v.b.run<string>(v.doc, look)) as Look;
    const before = await now();
    const newest = await v.shown();
    check('Newest is chosen, and no period is offered', !before.period && before.times && (await v.b.run<string>(v.doc, `document.querySelector('.seg [aria-pressed=true]').textContent`)) === 'Newest');
    await v.shot(`${name}-newest`);
    // Samples of the way, taken in the page itself.
    await v.b.run(v.doc, `(function(){window.__w=[];var t0=0;document.querySelector('[data-sort=top]').addEventListener('click',function(){t0=performance.now();(function f(){__w.push([performance.now()-t0,${look}]);if(performance.now()-t0<900)requestAnimationFrame(f);})();},{once:true});})()`);
    await v.press('[data-sort=top]');
    await sleep(280);
    await v.shot(`${name}-moving`);
    await sleep(1500);
    const way = (JSON.parse(await v.b.run<string>(v.doc, 'JSON.stringify(__w)')) as [number, string][]).map(([t, s]) => ({ t, ...(JSON.parse(s) as Look) }));
    const after = await now();
    const halfway = way.filter((w) => w.t > 60 && w.t < 400);
    check('the mark slides from one to the other', after.mark > 60 && halfway.some((w) => w.mark > before.mark + 8 && w.mark < after.mark - 8), JSON.stringify(halfway.map((w) => Math.round(w.mark)).slice(0, 12)));
    check('the period slides in as the time tags leave', after.period && !after.times && halfway.some((w) => w.pop > 0.05 && w.pop < 0.95) && halfway.some((w) => w.top > 0.05 && w.top < 0.95));
    const steps = way.slice(1).map((w, i) => Math.abs(w.h - (way[i]?.h ?? w.h)));
    check('the row never jumps in height', Math.max(0, ...steps) <= Math.max(2, Math.abs(after.h - before.h) * 0.6), String(Math.max(0, ...steps)));
    const top = await v.shown();
    check('the list is the week, best first', top.slice(0, 16).join() === (await expected('sort=top-week')).join() && top[0] === `msg-${String(ids.wide)}`, top.slice(0, 5).join());
    check('  and the choice is part of the address', (await v.b.run<string>(v.doc, 'location.search')).includes('sort=top-week'));
    const marks = JSON.parse(await v.b.run<string>(v.doc, `JSON.stringify([].map.call(document.querySelectorAll('.seg'),function(g){var a=g.querySelector('[aria-pressed=true]').getBoundingClientRect(),m=g.querySelector('.seg-mark').getBoundingClientRect();return [Math.abs(a.left-m.left),Math.abs(a.right-m.right)]}))`)) as number[][];
    check('each mark lies exactly on the chosen one', marks.length === 2 && marks.flat().every((d) => d <= 1.6), JSON.stringify(marks));
    const wide = JSON.parse(await v.b.run<string>(v.doc, `JSON.stringify([document.documentElement.scrollWidth,innerWidth])`)) as [number, number];
    check('nothing is wider than the page', wide[0] <= wide[1], wide.join());
    await v.shot(`${name}-top-rated`);

    await v.press('[data-kind=image]');
    await sleep(1200);
    check('a kind of post chosen as well: "Clear" finds room, and nothing is pushed down', Math.abs((await now()).list - after.list) <= 1 && (await v.place('.tags .clear')).w > 20, String((await now()).list - after.list));
    await v.shot(`${name}-pictures`);
    await v.press('[data-kind=""]');
    await sleep(1200);

    await v.press('[data-period=today]');
    await sleep(1300);
    check('another period: another list, by its own address', (await v.shown()).slice(0, 16).join() === (await expected('sort=top-today')).join() && (await v.b.run<string>(v.doc, 'location.search')).includes('sort=top-today'));
    await v.press('[data-period=week]');
    await sleep(1300);

    // More loads by itself while scrolling.
    let y = 0;
    for (let i = 0; i < 40 && (await v.shown()).length < 60; i++) {
      y += 900;
      await v.b.run(v.b.page, `scrollTo({top:${String(y)},behavior:'instant'})`);
      await sleep(260);
    }
    const loaded = await v.shown();
    check('scrolling loads more: no post twice, all in the order of the server', loaded.length >= 48 && new Set(loaded).size === loaded.length, String(loaded.length));
    const served: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 8; i++) {
      const d: { html: string; nextCursor: string | null } = (await stage.app.inject({ url: `${embed}/page?view=frame&sort=top-week${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}` })).json();
      served.push(...[...d.html.matchAll(/id="(msg-\d+)"/g)].map((m) => m[1] ?? ''));
      if (!(cursor = d.nextCursor)) break;
    }
    check('  none missing', loaded.join() === served.slice(0, loaded.length).join());

    // Something happens while the reader is far down.
    await v.b.run(v.b.page, `scrollTo({top:2600,behavior:'instant'})`);
    await sleep(700);
    const mid = `(function(){return JSON.stringify([].map.call(document.querySelectorAll('ul.items>li.item'),function(l){return [l.id,Math.round(l.getBoundingClientRect().top)]}))})()`;
    const still0 = await v.b.run<string>(v.doc, mid);
    const arrived = await post(`A post that arrives while you read (${name}).`, 0);
    await react(arrived, '❤', 3);
    await v.tick();
    check('a post arrives and is rated above the others: not one entry moves', (await v.b.run<string>(v.doc, mid)) === still0);
    const button = await v.place('.resort');
    check('a button says so, where the reader is', button.hit && button.y > 0 && button.y < (phone ? 844 : 900) && (await v.b.run<string>(v.doc, `document.querySelector('.resort').textContent`)) === 'The order has changed. Sort again', JSON.stringify(button));
    await v.shot(`${name}-order-changed`);
    await v.press('.resort');
    await sleep(1700);
    const sorted = await v.shown();
    const seen = await v.place(`#msg-${String(ids.wide)} .main, #msg-${String(ids.wide)}`);
    check('pressed: sorted again, the new post at its place, the button gone', sorted.slice(0, 16).join() === (await expected('sort=top-week')).join() && sorted.includes(`msg-${String(arrived)}`) && (await v.b.run<boolean>(v.doc, `document.querySelector('.resort').hidden`)));
    check('  and the reader is at the beginning of the list', seen.y - seen.h / 2 > -40 && seen.y - seen.h / 2 < 880, `first entry at ${String(Math.round(seen.y - seen.h / 2))}`);
    await v.shot(`${name}-sorted-again`);

    // The full view, three on, then the slideshow.
    const first = `#msg-${String(ids.wide)} img.media`;
    const p0 = await v.place(first);
    await v.b.run(v.b.page, `scrollTo({top:scrollY+${String(Math.round(p0.y - 420))},behavior:'instant'})`);
    await sleep(500);
    await v.press(first);
    const view = await v.b.frame((u) => u.includes('view=lightbox'));
    await sleep(1500);
    const titles: string[] = [];
    const say = `(document.querySelector('.lb').textContent||'').replace(/\\s+/g,' ')`;
    titles.push(await v.b.run<string>(view, say));
    for (let i = 0; i < 3; i++) {
      if (phone) await v.b.swipe(300, 400, 60, 400, 160);
      else await v.b.key('ArrowRight', 'ArrowRight', 39);
      await sleep(1300);
      titles.push(await v.b.run<string>(view, say));
    }
    const order = ['A wide one', 'A portrait picture', 'It moves', 'A small square'];
    check('the full view opened on the best picture walks on in the rated order', order.every((t, i) => titles[i]?.includes(t)), titles.map((t) => t.slice(0, 60)).join(' | '));
    await v.shot(`${name}-full-view-4th`);
    await v.b.key('Escape', 'Escape', 27);
    await sleep(1500);
    await v.b.run(v.b.page, `scrollTo({top:0,behavior:'instant'})`);
    await sleep(600);
    await v.press('.show-start');
    await sleep(2200);
    const view2 = await v.b.frame((u) => u.includes('view=lightbox'));
    check('the slideshow starts with the best picture', (await v.b.run<string>(view2, say)).includes('A wide one'), (await v.b.run<string>(view2, say)).slice(0, 80));
    await v.b.key('Escape', 'Escape', 27);
    await sleep(1500);

    await v.press('[data-sort=""]');
    await sleep(1500);
    const home = await now();
    check('back to Newest: the time tags return, the newest list, a clean address', !home.period && home.times && (await v.shown()).slice(1, 5).join() === newest.slice(0, 4).join() && !(await v.b.run<string>(v.doc, 'location.search')).includes('sort'), (await v.shown()).slice(0, 5).join());
    // The keyboard, and a second press before the first has finished.
    await v.b.run(v.doc, `document.querySelector('[data-sort=top]').focus()`);
    await v.b.key('Enter', 'Enter', 13);
    await sleep(120);
    await v.b.run(v.doc, `document.querySelector('[data-sort=""]').click();document.querySelector('[data-sort=top]').click()`);
    await sleep(1700);
    const fast = await now();
    check('the keyboard works, and pressing back and forth quickly ends in order', fast.period && !fast.times && fast.pop === 1 && (await v.shown()).slice(0, 5).join() === (await expected('sort=top-week')).slice(0, 5).join());
    // Picked dates stay, over all time.
    await v.press('[data-sort=""]');
    await sleep(900);
    await v.press('[data-time=pick]');
    await sleep(300);
    await v.b.run(v.doc, `(function(){var f=document.querySelector('.dates');f.from.value='2026-08-01';f.to.value='2026-08-31';f.requestSubmit();})()`);
    await sleep(1100);
    await v.press('[data-sort=top]');
    await sleep(1500);
    const dated = await now();
    const q = await v.b.run<string>(v.doc, 'location.search');
    check('picked dates stay on the page and in force, over all time', dated.period && dated.times && q.includes('since=2026-08-01') && q.includes('sort=top-all'), q);
    await v.shot(`${name}-dates-and-rated`);
    check('no error in any document', v.b.errors.length === 0, v.b.errors.slice(0, 3).join(' | '));
    v.b.close();
    await db.query('UPDATE messages SET deleted = TRUE WHERE id = $1', [arrived]);
  }

  console.log('\n3. By its own address, and with reduced motion');
  {
    const v = await visit({ framed: false, still: true, query: 'sort=top-today&lang=de' });
    const s = JSON.parse(await v.b.run<string>(v.doc, look)) as Look;
    check('a sorted address opens sorted, with its period chosen, in German', s.period && !s.times && (await v.b.run<string>(v.doc, `document.querySelector('.period [aria-pressed=true]').textContent`)) === 'Heute' && (await v.shown()).slice(0, 5).join() === (await expected('sort=top-today')).slice(0, 5).join());
    await v.b.run(v.doc, `document.querySelector('[data-sort=""]').click()`);
    const s2 = JSON.parse(await v.b.run<string>(v.doc, look)) as Look;
    check('reduced motion: it is simply there', !s2.period && s2.times && s2.top === 1 && s2.mark < 2, JSON.stringify(s2));
    await v.shot('direct-de');
    v.b.close();
  }

  host.close();
  await stage.close();
  console.log(failures === 0 ? '\nPASS' : `\n${String(failures)} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
