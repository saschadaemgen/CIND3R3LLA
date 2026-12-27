/**
 * The size of the group in a real Chrome (CCB-S6-032, D-297): where it stands, that it fits, that
 * a number rolls to the next one without a reload, and the two switches of the Admin Panel under
 * a mouse. The companion of `verify:group-size`. NOT in the offline set: it needs a Chrome
 * (CHROME_PATH) and Node 22. `SIZE_SHOTS=<folder>` keeps the stills.
 *
 *   npx tsx scripts/verify-group-size-browser.ts
 */

import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { buildStage, DEMO } from './lib/full-view-stage.js';
import { serveHost } from './lib/full-view-host.js';
import { findChrome, launch, sleep } from './lib/chrome.js';
import { refreshCaptureRooms } from '../src/capture/room-service.js';
import { setGroupSizeSource } from '../src/capture/group-size.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}
const SHOTS = process.env['SIZE_SHOTS'];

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
  const { db } = stage;
  const host = await serveHost(0, `${STREAM}/embed/${stage.limited}`);
  const HOST = `http://localhost:${String((host.address() as AddressInfo).port)}`;
  await stage.app.listen({ port, host: '127.0.0.1' });

  let count = 127;
  const role = (i: number): string => (i < 2 ? 'owner' : i < 5 ? 'moderator' : 'member');
  const core = {
    listGroups: () => Promise.resolve([{ groupId: DEMO, localDisplayName: 'demo', groupProfile: { displayName: 'Demo' }, membership: { memberStatus: 'connected', memberRole: 'admin' } }]),
    listMembers: () => Promise.resolve(Array.from({ length: count }, (_, i) => ({ memberId: `m${String(i)}`, memberStatus: 'connected', memberRole: role(i) }))),
  };
  await refreshCaptureRooms({ bots: [{ botProfileId: 1, simplexUserId: 1, displayName: 'Bot' }], ...core }, () => true, []);
  const set = async (show: boolean, roles: boolean): Promise<void> => {
    await db.query("UPDATE embed_instances SET settings = jsonb_set(jsonb_set(settings, '{groupSize}', $2::jsonb), '{listenAlong}', 'true') WHERE id = $1", [stage.limited, JSON.stringify({ show, roles })]);
    setGroupSizeSource(core);
  };
  const say = `[].filter.call(document.querySelectorAll('.size .fact'),function(f){return !f.hidden}).map(function(f){return f.textContent.trim()}).join(', ')`;

  for (const phone of [false, true]) {
    const name = phone ? '390' : '1280';
    console.log(`\n${phone ? '2' : '1'}. In the website's frame at ${name} px`);
    const tops: number[] = [];
    for (const [show, roles, want] of [[false, false, ''], [true, false, '128 members'], [true, true, '128 members, 3 administrators, 3 moderators']] as const) {
      count = 127;
      await set(show, roles);
      const b = await launch({ port: 9200 + Math.floor(Math.random() * 400), width: phone ? 390 : 1280, height: phone ? 844 : 900, ...(phone ? { mobile: true } : {}) });
      await b.send('Page.navigate', { url: `${HOST}/dark` }, b.page);
      const doc = await b.frame((u) => u.includes('view=frame'));
      await sleep(1900);
      const label = !show ? 'both off' : !roles ? 'the first on' : 'both on';
      check(`${label}: "${want || 'nothing'}"`, (await b.run<string>(doc, say)) === want, await b.run<string>(doc, say));
      const box = JSON.parse(await b.run<string>(doc, `(function(){var l=document.getElementById('listen').getBoundingClientRect(),s=document.querySelector('.size'),r=s&&s.getBoundingClientRect();return JSON.stringify([l.top,document.documentElement.scrollWidth-innerWidth,r?r.right-innerWidth:0,r?r.height:0])})()`)) as [number, number, number, number];
      tops.push(box[0]);
      check('  it fits the page', box[1] <= 0 && box[2] <= 0.5, box.join());
      if (roles) check('  on one line', box[3] < 45, String(box[3]));
      if (SHOTS) await b.shot(`${SHOTS}/${name}-${show ? (roles ? 'both' : 'members') : 'off'}.png`);
      if (roles) {
        count = 136;
        setGroupSizeSource(core);
        await b.run(doc, `(function(){window.__stay=1;window.__w=[];var e=document.querySelector('.size b');(function f(){__w.push([e.children.length,e.textContent]);if(__w.length<400)requestAnimationFrame(f);})();document.dispatchEvent(new Event('visibilitychange'));})()`);
        await sleep(260);
        if (SHOTS) await b.shot(`${SHOTS}/${name}-rolling.png`);
        await sleep(1300);
        const way = JSON.parse(await b.run<string>(doc, 'JSON.stringify(__w)')) as [number, string][];
        check('  nine more come: the number rolls to the new one, without a reload', (await b.run<string>(doc, say)).startsWith('137 members') && way.some((w) => w[0] === 2) && (await b.run<number>(doc, '__stay')) === 1);
        count = 3;
        setGroupSizeSource(core);
        await b.run(doc, `(function(){window.__y=[];(function f(){__y.push(document.getElementById('listen').getBoundingClientRect().top);if(__y.length<300)requestAnimationFrame(f);})();document.dispatchEvent(new Event('visibilitychange'));})()`);
        await sleep(1300);
        const y = JSON.parse(await b.run<string>(doc, 'JSON.stringify(__y)')) as number[];
        const jump = Math.max(...y.slice(1).map((v, i) => Math.abs(v - (y[i] ?? v))));
        check('  what stands below glides up', (y[0] ?? 0) > 20 && (y[y.length - 1] ?? 99) < 1 && jump < 22, `${String(y[0])} to ${String(y[y.length - 1])}, ${String(jump)}`);
        check('  the group shrinks to four: the line goes', (await b.run<string>(doc, say)) === '');
        check('  no error in any document', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
      }
      b.close();
    }
    check('switched off, the controls stand where they always stood', (tops[0] ?? 1) < 1 && (tops[1] ?? 0) > 20 && tops[1] === tops[2], tops.join());
  }

  console.log('\n3. Reduced motion, and the switches');
  {
    count = 127;
    await set(true, false);
    const b = await launch({ port: 9200 + Math.floor(Math.random() * 400), width: 1280, height: 1000, extra: ['--force-prefers-reduced-motion'] });
    await b.send('Page.navigate', { url: `${STREAM}/embed/${stage.limited}` }, b.page);
    await sleep(1500);
    count = 128;
    setGroupSizeSource(core);
    await b.run(b.page, `(function(){window.__w=0;new MutationObserver(function(){__w=Math.max(__w,document.querySelector('.size b').children.length)}).observe(document.querySelector('.size b'),{childList:true,subtree:true});document.dispatchEvent(new Event('visibilitychange'));})()`);
    await sleep(700);
    check('reduced motion: it is simply the new number', (await b.run<string>(b.page, say)) === '129 members' && (await b.run<number>(b.page, '__w')) === 0);

    await b.send('Page.navigate', { url: `${STREAM}/login` }, b.page);
    await sleep(900);
    await b.run(b.page, `(function(){var f=document.querySelector('form');f.elements.username.value='operator';f.elements.password.value='verify-full-view-password';f.requestSubmit();})()`);
    await sleep(1800);
    await b.send('Page.navigate', { url: `${STREAM}/publishing/streams/${stage.limited}` }, b.page);
    await sleep(1500);
    const press = async (box: string): Promise<void> => {
      const p = JSON.parse(await b.run<string>(b.page, `(function(){var e=document.querySelector('[name=${box}]');e.scrollIntoView({block:'center',behavior:'instant'});var r=e.getBoundingClientRect();return JSON.stringify([r.left+r.width/2,r.top+r.height/2])})()`)) as [number, number];
      await sleep(250);
      await b.click(p[0], p[1]);
      await sleep(250);
    };
    const boxes = `[document.querySelector('[name=size_show]').checked,document.querySelector('[name=size_roles]').checked,document.querySelector('[name=size_roles]').disabled].join()`;
    await press('size_roles');
    check('the second can be ticked while the first is', (await b.run<string>(b.page, boxes)) === 'true,true,false', await b.run<string>(b.page, boxes));
    if (SHOTS) await b.shot(`${SHOTS}/admin.png`);
    await press('size_show');
    if (SHOTS) await b.shot(`${SHOTS}/admin-off.png`);
    check('  and it looks like it', Number(await b.run<string>(b.page, `getComputedStyle(document.querySelector('[name=size_roles]').closest('label').querySelector('.trk')).opacity`)) < 0.7);
    check('the first unticked: the second is not to be had', (await b.run<string>(b.page, boxes)).endsWith(',true') && (await b.run<string>(b.page, boxes)).startsWith('false'));
    await press('size_show');
    check('  and is again', (await b.run<string>(b.page, boxes)) === 'true,true,false');
    b.close();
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
