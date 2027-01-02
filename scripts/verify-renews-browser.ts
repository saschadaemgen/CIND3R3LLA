/**
 * A page that renews itself, in a REAL Chrome (CCB-S6-079, D-366).
 *
 *   only what changed changes, and nothing that is being looked at moves; what is typed stays, with the
 *   cursor in it; what was at work lights up when it is done; a question that stands open is left alone;
 *   a hidden tab rests and looks at once when it is shown; without the server the page says from when it
 *   is; signed out it says so and asks no more. And a proposed name is approved as it stands.
 *
 * The times are made shorter on the way to the browser. Needs Chrome and Node 22; not in the offline set.
 */

import { proposeOwnName, waitingProposals } from '../src/db/name-proposals.js';
import { listPublicNames } from '../src/db/public-names.js';
import { PublicNameKeeper, setPublicNameKeeper } from '../src/members/public-names.js';
import { status } from '../src/web/status.js';
import { buildPreviewApp } from './lib/preview-app.js';
import { launch, sleep, type Browser } from './lib/chrome.js';

let failures = 0;
function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++;
  const said = typeof detail === 'string' ? detail : JSON.stringify(detail);
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && said ? `: ${said.slice(0, 600)}` : ''}`);
}
const PORT = 8941;
const BASE = `http://127.0.0.1:${String(PORT)}`;
const NAMES = '/abilities/public-names';

async function main(): Promise<void> {
  const { app, db } = await buildPreviewApp(PORT, true);
  const asked: { url: string; code: number }[] = [];
  app.addHook('onSend', async (req, _reply, body) => {
    if (!req.url.startsWith('/assets/panel-renew.js') || body === null) return body;
    const chunks: Buffer[] = [];
    if (typeof body === 'string' || Buffer.isBuffer(body)) chunks.push(Buffer.from(body));
    else for await (const c of body as AsyncIterable<Buffer>) chunks.push(Buffer.from(c));
    const faster = Buffer.concat(chunks).toString('utf8').replace('EVERY = 15000', 'EVERY = 700').replace('SOON = 5000', 'SOON = 250').replace('LATER = 1500', 'LATER = 200');
    _reply.removeHeader('content-length').removeHeader('etag');
    return faster;
  });
  app.addHook('onResponse', (req, reply, done) => {
    if (req.headers['x-panel-renew'] !== undefined) asked.push({ url: req.url, code: reply.statusCode });
    done();
  });
  await app.listen({ host: '127.0.0.1', port: PORT });
  status.botRunning([]);
  const b: Browser = await launch({ width: 1280, height: 700, port: 9941 });
  const run = <T>(js: string): Promise<T> => b.run<T>(b.page, js);
  const until = async (js: string, ms = 6000): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) if (await run<boolean>(js)) return true;
    return false;
  };
  const go = async (path: string): Promise<void> => {
    await b.send('Page.navigate', { url: `${BASE}${path}` }, b.page);
    await sleep(300);
    await until(`document.readyState === 'complete' && typeof Panel === 'object' && document.querySelector('[data-page-layer]')`);
  };
  const propose = (name: string): Promise<void> => proposeOwnName(db, { botProfileId: 1, groupId: 4, groupName: 'Harbour Lights', memberId: `m-${name}`, displayName: name }, 'weaver');
  const press = async (sel: string): Promise<void> => {
    const p = await run<{ x: number; y: number }>(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 }, b.page);
  };

  console.log('\n1. What changed, and nothing else');
  await go('/preview-login');
  await go(NAMES);
  await run(`scrollTo(0, 420); window.same = document.querySelector('#list'); window.top0 = window.same.getBoundingClientRect().top; window.touched = [];
    new MutationObserver((l) => { for (const m of l) touched.push((m.target.closest ? m.target : m.target.parentElement).closest('section')?.id || 'page'); }).observe(document.querySelector('[data-page-layer]'), { childList: true, subtree: true, characterData: true })`);
  await propose('Anselm Quay');
  check('a new proposal stands there by itself', await until(`document.querySelector('#proposed').textContent.includes('Anselm Quay')`));
  await sleep(150);
  check('what was being looked at did not move, and is the same part', await run<boolean>(`same.isConnected && Math.abs(same.getBoundingClientRect().top - top0) < 2`), await run(`[same.isConnected, same.getBoundingClientRect().top, top0]`));
  check('and nothing outside its section was touched', await run<boolean>(`touched.length > 0 && touched.every((x) => x === 'proposed') && !document.getAnimations().some((a) => a.effect?.target?.closest?.('#list, #for, .ph'))`), await run(`[...new Set(touched)]`));
  await run('touched.length = 0');
  const quiet = asked.length;
  await sleep(1600);
  check('nothing changed: it asked, heard nothing, and touched nothing', asked.length > quiet && asked.slice(quiet).every((x) => x.code === 204) && (await run<number>('touched.length')) === 0, asked.slice(quiet));

  console.log('\n2. What somebody is doing');
  const open = (await waitingProposals(db)).find((p) => p.name === 'Anselm Quay');
  await go(`${NAMES}?proposal=${String(open?.id)}`);
  await run(`document.querySelector('[name=about]').focus()`);
  await b.send('Input.insertText', { text: 'Weaves sails for' }, b.page);
  await run(`document.querySelector('[name=about]').setSelectionRange(3, 3)`);
  await db.query("UPDATE cinderella_public_name_proposals SET group_name = 'Lamp Room' WHERE id = $1", [open?.id]);
  check('the page goes on', await until(`document.querySelector('.ph').textContent.includes('Lamp Room')`));
  check('and what is being typed stays, with the cursor in it', await run<boolean>(`(() => { const e = document.querySelector('[name=about]'); return e.value === 'Weaves sails for' && document.activeElement === e && e.selectionStart === 3; })()`));
  await press(`[data-decide] button.b2`);
  check('a question stands open', await until(`document.querySelector('.ask.q')`));
  await db.query("UPDATE cinderella_public_name_proposals SET group_name = 'Quiet Room' WHERE id = $1", [open?.id]);
  await sleep(1200);
  check('the page is left alone under it', await run<boolean>(`document.querySelector('.ask.q') !== null && !document.querySelector('.ph').textContent.includes('Quiet Room')`));
  await press(`.ask.q .no`);
  check('and goes on once it is answered', await until(`document.querySelector('.ph').textContent.includes('Quiet Room')`));

  console.log('\n3. What was at work is done');
  const members = [{ memberId: 'm-Anselm Quay', groupMemberId: 1, name: 'Anselm Quay' }];
  let holdUp: Promise<void> | null = null;
  setPublicNameKeeper(new PublicNameKeeper(db, { rooms: async () => { await holdUp; return [{ botProfileId: 1, groupId: 4, groupName: 'Harbour Lights', members }]; }, tell: () => Promise.resolve(true), lang: () => 'en' }));
  const corvane = (await listPublicNames(db)).find((e) => e.name === 'Corvane');
  await db.query('UPDATE cinderella_public_names SET checked_at = NULL WHERE id = $1', [corvane?.id]);
  await go(NAMES);
  const row = `#p-${String(corvane?.id)}`;
  check('it says that she is looking', await run<boolean>(`document.querySelector('${row} [data-soon]') !== null`), await run(`document.querySelector('${row}').textContent`));
  await db.query('DELETE FROM cinderella_public_name_carriers WHERE entry_id = $1', [corvane?.id]);
  await db.query('UPDATE cinderella_public_names SET checked_at = now() WHERE id = $1', [corvane?.id]);
  check('then that it is in use, and the row lights up', await until(`document.querySelector('${row} .tag-on') && document.querySelector('${row}').getAnimations({ subtree: true }).length + document.querySelectorAll('.lit').length > 0`), await run(`document.querySelector('${row}').outerHTML`));

  console.log('\n4. Approved as it stands');
  await go(`${NAMES}?proposal=${String(open?.id)}`);
  check('both answers can be seen without scrolling, and no save bar', await run<boolean>(`[...document.querySelectorAll('[data-decide] button')].map((x) => x.textContent.trim()).join() === 'Approve,Decline' && [...document.querySelectorAll('[data-decide] button')].every((x) => { const r = x.getBoundingClientRect(); return r.width > 40 && r.top > 0 && r.bottom < innerHeight; }) && !document.querySelector('[data-savebar]').classList.contains('on')`));
  await press(`[data-decide] .b1`);
  check('one press: it says what happened, and the list says "in use"', await until(`document.body.textContent.includes('Approved. She may talk about Anselm Quay now.') && [...document.querySelectorAll('tr')].some((x) => x.textContent.includes('Anselm Quay') && x.textContent.includes('in use'))`), await run(`document.querySelector('main').innerText.slice(0, 700)`));
  await propose('Berit Loom');
  members.push({ memberId: 'm-Berit Loom', groupMemberId: 2, name: 'Berit Loom' });
  const berit = (await waitingProposals(db)).find((p) => p.name === 'Berit Loom');
  await go('/home');
  await press(`[data-decide="${String(berit?.id)}"] .b1`);
  check('and on Home, without opening anything', await until(`document.body.textContent.includes('She may talk about Berit Loom now.') && !document.querySelector('[data-decide="${String(berit?.id)}"]')`), await run(`document.querySelector('main').innerText.slice(0, 500)`));
  holdUp = null;

  console.log('\n5. Nobody looks, nobody answers, nobody is signed in');
  await go(NAMES);
  await run(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.away === true }); window.away = true; document.dispatchEvent(new Event('visibilitychange'))`);
  await sleep(300);
  let n = asked.length;
  await sleep(1800);
  check('a hidden tab asks nothing', asked.length === n, asked.length - n);
  await propose('Cosmo Reed');
  await run(`window.away = false; document.dispatchEvent(new Event('visibilitychange'))`);
  check('shown again, it looks at once', await until(`document.querySelector('#proposed')?.textContent.includes('Cosmo Reed')`, 1500));
  await b.send('Network.enable', {}, b.page);
  const line = (offline: boolean) => b.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, b.page);
  await line(true);
  check('without the server it says from when it is', await until(`/^No connection to the server\\. What stands here is from \\d\\d:\\d\\d( [AP]M)?\\.$/.test(document.querySelector('[data-old]')?.textContent ?? '')`), await run(`document.querySelector('[data-old]')?.textContent ?? ''`));
  await propose('Dora Finch');
  await line(false);
  check('with it again, it goes on and the line is gone', await until(`document.querySelector('#proposed').textContent.includes('Dora Finch') && !document.querySelector('[data-old]')`));
  await db.query('DELETE FROM admin_sessions');
  check('signed out it says so, with the way in', await until(`document.querySelector('[data-old] a[href="/login"]') && document.querySelector('[data-old]').textContent.startsWith('You are signed out.')`));
  n = asked.length;
  await sleep(1600);
  check('and asks no more', asked.length === n, asked.length - n);
  check('no page reported an error', b.errors.filter((e) => !/status of 401|ERR_INTERNET_DISCONNECTED|Failed to (?:fetch|load)/.test(e)).length === 0, b.errors);

  setPublicNameKeeper(null);
  await b.close();
  await app.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
