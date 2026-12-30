/**
 * The Channel Bridge page in a REAL Chrome (CCB-S6-046, CCB-S6-049): a switch works at once and says what
 * now happens, the line to its group lights up, "Add a channel" goes through every one of its steps in the
 * middle of the window, what was added slides into the list in sight, and a row changes by itself.
 * Needs Chrome and Node 22; not in the offline set.
 *
 *   npm run verify:channel-manage-browser          SHOTS=<folder> keeps pictures to look at
 *                                                  SIZE=phone or SIZE=desktop runs one of the two sizes
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildPreviewApp } from './lib/preview-app.js';
import { ChannelCore } from './lib/channel-core.js';
import sharp from 'sharp';
import { launch, sleep, type Browser } from './lib/chrome.js';
import { joinTiming } from '../src/bot/runtime/admin-actions.js';
import { insertBridgePost, listBridgeChannels, listBridgeMappings } from '../src/plugins/channel-bridge/store.js';
import type { Queryable } from '../src/db/pool.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail && !ok ? ` - ${detail}` : ''}`);
}
const PORT = 8941;
const LIST = '/abilities/channel-bridge';
const link = (n: string): string => `https://smp.example.net/c#${n}`;

async function main(): Promise<void> {
  const shots = process.env['SHOTS'];
  if (shots) mkdirSync(shots, { recursive: true });
  const { app, db, botIds } = await buildPreviewApp(PORT, true);
  setLogLevel('error');
  joinTiming.lookMs = 100;
  const [bot, other] = botIds;
  // The seeded TownCrier has a post in a stream already; the core here knows it under its number.
  const core = new ChannelCore(
    [
      { user: 1, groupId: 4, name: 'Cyb3rD3sk', status: 'connected', channel: false },
      { user: 1, groupId: 6, name: 'Riverside Allotments', status: 'connected', channel: false },
      { user: 1, groupId: 7, name: 'Old Reading Circle', status: 'removed', channel: false },
      { user: 1, groupId: 901, name: 'TownCrier', status: 'connected', channel: true, short: link('crier'), prepared: true, tried: true, createdAt: '2026-08-13T14:05:59.669Z' },
      { user: 1, groupId: 903, name: 'NightWatch', status: 'connected', channel: true, short: link('night'), prepared: true, tried: true },
      { user: 1, groupId: 904, name: 'OldGazette', status: 'unknown', channel: true, short: link('gazette'), prepared: true, tried: true },
    ],
    [
      { botProfileId: bot, simplexUserId: 1, displayName: 'CIND3R3LLA' },
      { botProfileId: other, simplexUserId: 2, displayName: 'SupportDesk' },
    ],
  );
  for (const c of await listBridgeChannels(db)) {
    if (c.sourceGroupId !== 901) await db.query('DELETE FROM cinderella_bridge_channels WHERE source_group_id = $1', [c.sourceGroupId]);
  }
  await db.query('UPDATE cinderella_bridge_mappings SET interval_minutes = 0, message_count = NULL, max_repeats = 1');
  await db.query("UPDATE cinderella_bridge_posts SET resolution = 'completed', resolved_at = now() WHERE resolution IS NULL");
  await db.query("UPDATE cinderella_bridge_channels SET last_post_at = now() - interval '40 minutes' WHERE source_group_id = 901");
  await core.install(db);
  core.pictures[link('new')] = `data:image/jpeg;base64,${(await sharp({ create: { width: 192, height: 192, channels: 3, background: '#1f6f8b' } }).composite([{ input: Buffer.from('<svg width="192" height="192"><circle cx="96" cy="96" r="52" fill="#f2c14e"/><path d="M20 130h152v40H20z" fill="#0b3142"/></svg>') }]).jpeg().toBuffer()).toString('base64')}`;
  await app.listen({ host: '127.0.0.1', port: PORT });
  for (const [size, width, height, mobile] of [['desktop', 1440, 900, false], ['phone', 390, 844, true]] as const) {
    if (process.env['SIZE'] && process.env['SIZE'] !== size) continue;
    // Each size begins as if the other had not been there.
    core.did.length = 0;
    await db.query("UPDATE cinderella_bridge_posts SET resolution = 'completed', resolved_at = now() WHERE resolution IS NULL");
    await db.query('UPDATE cinderella_bridge_mappings SET starts_after = NULL');
    const b = await launch({ width, height, mobile, port: PORT + 1000 });
    try {
      await round(b, size, bot, core, db);
    } finally {
      b.close();
    }
  }
  await app.close();
  console.log(`\n${failures === 0 ? 'ALL PASSED' : `${String(failures)} CHECK(S) FAILED`} - the list of channels in a browser.`);
}

async function round(b: Browser, size: string, bot: number, core: ChannelCore, db: Queryable): Promise<void> {
  const shots = process.env['SHOTS'];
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
    await until(`location.pathname === ${JSON.stringify(path.split(/[?#]/)[0])} && document.readyState === 'complete' && Boolean(window.Panel)`);
    await run(`document.querySelectorAll('.in').forEach((e) => e.classList.remove('in'))`);
  };
  const shot = async (name: string): Promise<void> => {
    if (shots) await b.shot(join(shots, `${size}-${name}.png`));
  };
  /** Presses what the selector finds where it stands, as a person does. */
  const press = async (selector: string): Promise<void> => {
    const at = await run<{ x: number; y: number }>(
      `(() => { const e = document.querySelector(${JSON.stringify(selector)}); const q = e.getBoundingClientRect(); if (q.top < 70 || q.bottom > innerHeight - 10) e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
    );
    await b.click(at.x, at.y);
  };
  const type = async (value: string): Promise<void> => {
    await run(`(() => { const i = document.querySelector('.fs [data-link]'); i.focus(); i.value = ''; })()`);
    await b.send('Input.insertText', { text: value }, b.page);
  };
  const middle = async (): Promise<boolean> => {
    const m = await run<{ x: number; y: number }>(`(() => { const s = document.querySelector('.fs.on'), p = s.querySelector('.pg.on').getBoundingClientRect(), tall = s.scrollHeight > s.clientHeight + 1; return { x: (p.left + p.right) / 2 - innerWidth / 2, y: tall ? p.top + s.scrollTop - (s.scrollHeight - p.bottom - s.scrollTop) : (p.top + p.bottom) / 2 - innerHeight / 2 }; })()`);
    if (Math.abs(m.x) > 1 || Math.abs(m.y) > 1) console.log('   off by', JSON.stringify(m));
    return Math.abs(m.x) <= 1 && Math.abs(m.y) <= 1;
  };
  const said = (row: string): Promise<string> => run<string>(`document.querySelector('${row} [data-line]').textContent`);
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `addEventListener('animationstart', (e) => { if (e.animationName === 'lit') (window.__lit ??= []).push(e.target.id); }, true);` }, b.page);

  await go('/preview-login');
  await go(`${LIST}?bot=${String(bot)}`);
  console.log(`\n${size}: 1. The page, and a switch`);
  check('the groups stand under each other, their pictures in one line', await run<boolean>(`[...document.querySelectorAll('.go')].every((g) => new Set([...g.querySelectorAll('.gr > .face')].map((f) => Math.round(f.getBoundingClientRect().left))).size === 1)`));
  await shot('01-page');
  const RIVER = '#channel-901-into-6';
  const lit = `getComputedStyle(document.querySelector('${RIVER}'), '::after').clipPath`;
  check('the line to a group that is off is not lit', (await run<string>(lit)) !== 'inset(0px)');
  await run(`document.querySelector('${RIVER}').scrollIntoView({ block: 'center', behavior: 'instant' })`);
  const y = await run<number>('scrollY');
  await run('window.here = 1');
  await press(`${RIVER} input[name=on]`);
  check('the line begins to light up at once', await until(`!/100%/.test(${lit})`, 600));
  await sleep(250);
  await shot('02-switch-just-pressed');
  check('its row says what now happens', (await until(`document.querySelector('${RIVER} [data-line]').textContent.startsWith('New posts arrive here')`)) && (await until(`${lit} === 'inset(0px)'`, 2000)));
  check('  the page did not move and was not read anew', (await run<number>('window.here')) === 1 && (await run<number>('scrollY')) === y);
  check('  and it is so in the bridge', (await listBridgeMappings(db, bot)).some((m) => m.sourceGroupId === 901 && m.destGroupId === 6 && m.enabled));
  await sleep(900);
  await shot('03-switched');
  await press(`${RIVER} .gt`);
  check('a press on the name switches it as well', await until(`document.querySelector('${RIVER} [data-line]').textContent.startsWith('Its posts do not go here')`));
  await press('#channel-901-into-4 input[name=on]');
  check('nowhere left: the channel turns amber and says so', await until(`document.querySelector('#channel-901').className.includes('ch-warn') && /goes nowhere/.test(document.querySelector('#channel-901 .ch-w').textContent)`));
  await sleep(900);
  await run(`document.querySelector('#channel-901').scrollIntoView({ block: 'center', behavior: 'instant' })`);
  await shot('04-goes-nowhere');

  const nr = size === 'phone' ? 2 : 1;
  for (const i of [1, 2]) await insertBridgePost(db, { botProfileId: bot, sourceGroupId: 901, sharedMsgId: `${size}-${String(i)}`, itemId: 7000 + nr * 10 + i, text: 'The market moves to Saturday.', postedAt: new Date(Date.now() - 3_600_000 * i) });
  await press('#channel-901-into-4 input[name=on]');
  check('posts from before: their number stands in the row, with three answers', (await until(`document.querySelectorAll('#channel-901-into-4 [data-now] button').length === 3`)) && /^2 older posts would go into Cyb3rD3sk/.test(await said('#channel-901-into-4')));
  await sleep(900);
  await shot('05-older-posts');
  check('  nothing was switched on meanwhile', !(await listBridgeMappings(db, bot)).some((m) => m.sourceGroupId === 901 && m.enabled));
  await b.key('Escape', 'Escape', 27);
  check('  Escape keeps it off', await until(`document.querySelector('#channel-901-into-4 input[name=on]').checked === false && /do not go here/.test(document.querySelector('#channel-901-into-4 [data-line]').textContent)`));
  await press('#channel-901-into-4 input[name=on]');
  await until(`document.querySelectorAll('#channel-901-into-4 [data-now] button').length === 3`);
  await sleep(700);
  await run(`[...document.querySelectorAll('#channel-901-into-4 [data-now] button')].find((x) => /next post/.test(x.textContent)).click()`);
  check('  "Start with the next post" switches it on and leaves them out', (await until(`document.querySelector('#channel-901-into-4 [data-line]').textContent === 'New posts arrive here within about a minute.'`)) && (await listBridgeMappings(db, bot)).some((m) => m.sourceGroupId === 901 && m.destGroupId === 4 && m.enabled && m.startsAfter !== null));

  console.log(`\n${size}: 2. Details`);
  await press('#channel-901 .ch-d > summary');
  check('they slide open', await until(`document.querySelector('#channel-901 .ch-d > .dzc').getBoundingClientRect().height > 300`, 2000));
  await sleep(600);
  await run(`(() => { document.querySelector('#channel-901').scrollIntoView({ block: 'start', behavior: 'instant' }); })()`);
  await shot('06-details');
  await run(`document.querySelector('#channel-901 .ch-b').scrollIntoView({ block: 'start', behavior: 'instant' }); scrollBy(0, -90)`);
  await shot('07-details-rhythm');
  check('a group she left stands there without a switch, and says why', await run<boolean>(`(() => { const r = document.querySelector('#channel-901-not-7'); return /no longer in it/.test(r.textContent) && r.querySelector('input') === null; })()`));
  check('nothing runs off the side', await run<boolean>('document.documentElement.scrollWidth <= innerWidth'));
  await press('#channel-901 .ch-x [data-ask]');
  check('the question before removing stands in the channel\'s own line', await until(`/^Remove TownCrier\\?/.test(document.querySelector('#channel-901.asking .ch-w')?.textContent ?? '') && document.querySelector('#channel-901 .yes')?.textContent === 'Yes, remove it'`));
  await sleep(800);
  await shot('08-remove-asks');
  await b.key('Escape', 'Escape', 27);
  check('  and nothing was sent by looking at it', (await until(`document.querySelector('#channel-901 .ask') === null`)) && !core.did.some((d) => d.startsWith('leave')));

  console.log(`\n${size}: 3. Adding a channel`);
  const name = size === 'phone' ? 'Garden Notices' : 'Harbour Notices';
  const key = size === 'phone' ? 'garden' : 'new';
  core.known[link(key)] = name;
  await go(`${LIST}?bot=${String(bot)}`);
  await press('.ph .add');
  await sleep(300);
  await shot('10-unfolds');
  await until(`document.querySelectorAll('.fs .in').length === 0 && getComputedStyle(document.querySelector('.fs.on')).clipPath === 'inset(0px)'`);
  check('the link: in the middle, with the field focused', (await middle()) && (await run<boolean>(`document.activeElement.matches('.fs [data-link]')`)));
  await shot('11-link');
  await type('https://smp.example.net/g#abc');
  check('a wrong one says at once what is wrong with it', await until(`/^That is the link of a group/.test(document.querySelector('[data-link-said]').textContent)`, 1500));
  await sleep(800);
  check('  in the middle again', await middle());
  await shot('12-wrong');
  await type(link(key));
  check('a right one shows the channel, and asks where its posts go', await until(`document.querySelector('[data-found].on') !== null && document.querySelector('[data-found-name]').textContent === '${name}'`));
  // While it grows: never a jump, always towards the middle.
  await sleep(1100);
  check('  in the middle, grown', await middle());
  await shot('13-found');
  check('  nothing was joined for it', !core.did.some((d) => d.startsWith('prepare')));
  core.ending = 'fails';
  await press('.fs.on button[type=submit]');
  check('a join that fails says why in the same place, with "Try again"', await until(`/smp5.example.net could not be reached/.test(document.querySelector('[data-step-error]').textContent) && document.querySelector('[data-step-again].on') !== null`));
  await sleep(1000);
  check('  in the middle', await middle());
  await shot('14-failed');
  core.ending = 'waits';
  await press('[data-try-again]');
  check('again: "Connecting", with the line that runs', await until(`document.querySelector('[data-step-title]').textContent === 'Connecting' && document.querySelector('.wire') !== null && !document.querySelector('.link.ok, .link.off')`));
  await sleep(1000);
  check('  in the middle', await middle());
  await shot('15-connecting');
  if (size === 'desktop') {
    await b.key('Escape', 'Escape', 27);
    check('closed while it connects: its row says "Connecting"', await until(`[...document.querySelectorAll('.ch-busy .ch-n')].some((x) => x.textContent === '${name}') && document.querySelector('.fs:not([hidden])') === null`));
    await sleep(1200);
    await shot('16-row-connects');
    await run('window.here = 1');
    core.ending = 'joins';
    core.release();
    check('  and changes by itself, without the page being read anew', (await until(`[...document.querySelectorAll('.ch-ok .ch-n')].some((x) => x.textContent === '${name}')`)) && (await run<number>('window.here')) === 1);
    // Once more to the end, with another one.
    core.known[link('last')] = 'Lantern Street';
    core.ending = 'waits';
    await press('.ph .add');
    await until(`document.querySelector('.fs.on') !== null`);
    await sleep(900);
    await type(link('last'));
    await until(`document.querySelector('[data-found].on') !== null && document.querySelector('[data-found-name]').textContent === 'Lantern Street'`);
    await sleep(900);
    await press('.fs.on button[type=submit]');
    await until(`document.querySelector('[data-step-title]').textContent === 'Connecting'`);
  }
  const last = size === 'desktop' ? 'Lantern Street' : name;
  core.ending = 'joins';
  await sleep(400);
  core.release();
  check('"Connected", and where its posts go', await until(`document.querySelector('[data-step-title]')?.textContent === 'Connected' && /^New posts of ${last} go into Cyb3rD3sk\\.$/.test(document.querySelector('[data-step-said]').textContent)`));
  await sleep(1100);
  check('  in the middle', await middle());
  await shot('17-connected');
  check('it closes by itself, and the new one lights up in the list', await until(`(window.__lit ?? []).some((id) => document.getElementById(id)?.querySelector('.ch-n')?.textContent === '${last}')`, 9000));
  await sleep(300);
  await shot('18-in-the-list');
  check('  with its details closed', await run<boolean>(`[...document.querySelectorAll('.ch')].find((x) => x.querySelector('.ch-n').textContent === '${last}').querySelector('.ch-d').open === false`));
  check('  in sight', await run<boolean>(`(() => { const r = [...document.querySelectorAll('.ch')].find((x) => x.querySelector('.ch-n').textContent === '${last}').getBoundingClientRect(); return r.top >= 60 && r.top < innerHeight - 100; })()`));
  check('the address of the page holds no link', !(await run<string>('location.href')).includes('smp.example'));
  const errors = b.errors.filter((e) => !/status of 404/.test(e));
  check('the browser reported nothing', errors.length === 0, errors.join(' | '));
}

main().then(
  () => process.exit(failures === 0 ? 0 : 1),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
