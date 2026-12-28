/**
 * The list of channels in a REAL Chrome (CCB-S6-046, D-311): a row slides open and closed, one press
 * connects again, and the row changes by itself and stays open. Needs Chrome and Node 22; not in the
 * offline set.
 *
 *   npm run verify:channel-manage-browser          SHOTS=<folder> keeps pictures to look at
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildPreviewApp } from './lib/preview-app.js';
import { ChannelCore } from './lib/channel-core.js';
import { launch, sleep } from './lib/chrome.js';
import { joinTiming } from '../src/bot/runtime/admin-actions.js';
import { insertBridgeMapping, listBridgeChannels } from '../src/plugins/channel-bridge/store.js';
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
      { user: 1, groupId: 901, name: 'TownCrier', status: 'connected', channel: true, short: link('crier'), prepared: true, tried: true, createdAt: '2026-08-13T14:05:59.669Z' },
      { user: 1, groupId: 903, name: 'NightWatch', status: 'unknown', channel: true, short: link('night'), prepared: true, tried: true },
      { user: 1, groupId: 904, name: 'OldGazette', status: 'removed', channel: true },
    ],
    [
      { botProfileId: bot, simplexUserId: 1, displayName: 'CIND3R3LLA' },
      { botProfileId: other, simplexUserId: 2, displayName: 'SupportDesk' },
    ],
  );
  for (const c of await listBridgeChannels(db)) {
    if (c.sourceGroupId !== 901) await db.query('DELETE FROM cinderella_bridge_channels WHERE source_group_id = $1', [c.sourceGroupId]);
  }
  await core.install(db);
  await app.listen({ host: '127.0.0.1', port: PORT });
  const b = await launch({ width: 1280, height: 1000, port: PORT + 1000 });
  const run = <T>(js: string): Promise<T> => b.run<T>(b.page, js);
  const go = async (path: string): Promise<void> => {
    await b.send('Page.navigate', { url: `http://127.0.0.1:${String(PORT)}${path}` }, b.page);
    await sleep(900);
  };
  const shot = async (name: string): Promise<void> => {
    if (shots) await b.shot(join(shots, `${name}.png`));
  };
  const until = async (js: string, ms = 8000): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await run<boolean>(js).catch(() => false)) return true;
    return false;
  };
  /** Presses what the selector finds where it stands, as a person does. */
  const press = async (selector: string): Promise<void> => {
    const at = await run<{ x: number; y: number }>(
      `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 }; })()`,
    );
    await b.click(at.x, at.y);
  };
  const height = (id: string): Promise<number> => run<number>(`document.querySelector('#${id} > .dzc')?.getBoundingClientRect().height ?? 0`);
  /** The heights the part passes through after a press. */
  const slide = async (id: string, selector: string): Promise<number[]> => {
    await run(`window.seen = []; (function f() { window.seen.push(document.querySelector('#${id} > .dzc').getBoundingClientRect().height); if (window.seen.length < 90) requestAnimationFrame(f); })()`);
    await press(selector);
    await until('window.seen.length >= 90');
    return run<number[]>('window.seen');
  };
  const between = (seen: number[]): number => new Set(seen.filter((h) => h > 1 && h < Math.max(...seen) - 1).map(Math.round)).size;

  try {
    await go('/preview-login');
    await go(`${LIST}?bot=${String(bot)}`);
    console.log('1. A row opens and closes with a slide');
    await shot('1-list');
    const row = 'channel-901';
    check('closed at first', (await height(row)) === 0);
    const open = await slide(row, `#${row} > summary`);
    check('a press slides it open', between(open) >= 3 && (await height(row)) > 200, `${String(between(open))} heights, ends at ${String(await height(row))}`);
    await run(`document.querySelector('#${row}').scrollIntoView({ block: 'start', behavior: 'instant' }); scrollBy(0, -90)`);
    await sleep(200);
    await shot('2-opened');
    await press(`#${row} .ch-rm > summary`);
    check('the question before removing opens in the same way', await until(`document.querySelector('#${row} .ch-ask').getBoundingClientRect().height > 100 && document.querySelector('#${row} .ch-rm').classList.contains('on')`));
    await sleep(600);
    await run(`document.querySelector('#${row} .ch-rm').scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await sleep(200);
    await shot('3-question');
    check('nothing was sent by looking at it', !core.did.some((d) => d.startsWith('leave')));
    const closed = await slide(row, `#${row} > summary`);
    const shut = await until(`!document.querySelector('#${row}').open`);
    check('a further press slides it closed', between(closed) >= 3 && shut && (await height(row)) === 0, `${String(between(closed))} heights, ends at ${String(await height(row))}`);

    console.log('2. Connect again changes the row by itself');
    await insertBridgeMapping(db, { botProfileId: bot, sourceGroupId: 901, destGroupId: 4, intervalMinutes: 0, messageCount: null, maxAgeHours: 24, maxRepeats: 1 }).catch(() => 0);
    core.ending = 'waits';
    await press('#channel-903 > summary');
    await sleep(700);
    await shot('4-unfinished');
    await press('#channel-903 form[action="/bridge/channel/connect"] button');
    check('it says "Connecting", opened, and the page says it once at its top', await until(`document.querySelector('#channel-905[open] .ch-busy')?.textContent === 'Connecting' && document.querySelectorAll('[data-connecting-note]').length === 1`));
    await sleep(500);
    await shot('5-connecting');
    await run('window.here = true');
    core.ending = 'joins';
    core.release();
    check('and "Connected" without a new page, still open', await until(`window.here === true && document.querySelector('#channel-905[open]').getAttribute('data-state') === 'in' && document.querySelector('#channel-905 .rh').textContent.startsWith('Connected')`));
    check('the line at the top is gone', await run<boolean>(`document.querySelector('[data-connecting-note]') === null`));
    await press('#channel-905 .ch-rm > summary');
    check('what is new in the row slides as well', await until(`document.querySelector('#channel-905 .ch-rm.on .ch-ask')?.getBoundingClientRect().height > 100`));

    console.log('3. One without a link, and a failure');
    await go(`${LIST}?bot=${String(bot)}&open=904#channel-904`);
    check('the field for the link stands in the row', await run<boolean>(`document.querySelector('#channel-904[open] input[name="link"]').getBoundingClientRect().height > 20`));
    check('the mark is lit in the menu', await run<boolean>(`document.querySelector('[data-wd="abilities:channel-bridge"]').hasAttribute('data-on')`));
    await shot('6-needs-link');
    core.known[link('new')] = 'Harbour Notices';
    core.ending = 'fails';
    await run(`document.querySelector('#join input[name="link"]').value = ${JSON.stringify(link('new'))}`);
    await press('#join button[type="submit"]');
    check('a failure stands in the row, in a sentence', await until(`document.querySelector('[data-channel][open]')?.textContent.includes('smp5.example.net could not be reached') === true`));
    await sleep(500);
    await shot('7-failed');
    check('the address of the page holds no link', !(await run<string>('location.href')).includes('smp.example'));

    console.log('4. On a phone');
    await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, b.page);
    await go(`${LIST}?bot=${String(bot)}&open=901#channel-901`);
    check('nothing runs off its side', await run<boolean>('document.documentElement.scrollWidth <= document.documentElement.clientWidth'));
    await shot('8-phone');
    check('the browser reported nothing', b.errors.length === 0, b.errors.join(' | '));
  } finally {
    b.close();
    await app.close();
  }
  console.log(`\n${failures === 0 ? 'ALL PASSED' : `${String(failures)} CHECK(S) FAILED`} - the list of channels in a browser.`);
}

main().then(
  () => process.exit(failures === 0 ? 0 : 1),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
