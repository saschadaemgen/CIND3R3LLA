/**
 * A channel's post arriving in an open stream, in a real Chrome (CCB-S6-038, D-299). The
 * companion of `verify:stream-channels`. NOT in the offline set: it needs a Chrome (CHROME_PATH)
 * and Node 22. `CHANNEL_SHOTS=<folder>` keeps the stills, because whether it looks right is seen
 * by looking.
 *
 *   npx tsx scripts/verify-stream-channels-browser.ts
 */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildStage, DEMO } from './lib/full-view-stage.js';
import { serveHost } from './lib/full-view-host.js';
import { findChrome, launch, sleep } from './lib/chrome.js';
import { upsertMessage } from '../src/db/messages.js';
import { ADA } from './lib/full-view-stage.js';
import { createEmbedInstance, getEmbedInstance } from '../src/db/embeds.js';
import { insertBridgePost, setPostMedia, upsertBridgeChannel } from '../src/plugins/channel-bridge/store.js';
import { ensureChannelPublication, setChannelPublication } from '../src/plugins/channel-bridge/publication.js';
import { archiveCarriedPosts, withdrawStreamPosts } from '../src/plugins/channel-bridge/stream-posts.js';
import { channelKeyFor } from '../src/plugins/channel-bridge/origin.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}
const SHOTS = process.env['CHANNEL_SHOTS'];
const LINK = 'https://simplex.chat/c#crier-placeholder';
const CRIER = 77;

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
  const bots = await db.query<{ id: string }>(`INSERT INTO cinderella_bot_profiles (slug, display_name, enabled) VALUES ('stage','Stage',TRUE) RETURNING id`);
  const bot = Number(bots.rows[0]?.id);
  await upsertBridgeChannel(db, { botProfileId: bot, sourceGroupId: CRIER, channelName: 'TownCrier', link: LINK });
  const key = channelKeyFor(LINK, bot, CRIER);
  const crier = (await ensureChannelPublication(db, key, 'TownCrier')).publicId;
  await setChannelPublication(db, key, { publish: true }, 'check');
  const base = (await getEmbedInstance(db, stage.limited))?.settings;
  const inst = await createEmbedInstance(db, 'Channels', { ...base, groupIds: [DEMO], channelIds: [crier] });
  const at = (min: number): Date => new Date(Date.now() - min * 60_000);
  let seq = 7000;
  const said = (text: string, min: number): Promise<number> =>
    upsertMessage(db, { groupId: DEMO, groupMsgId: ++seq, sharedMsgId: null, senderMemberId: ADA, senderDisplayName: 'Ada', sentAt: at(min).toISOString(), type: 'text', textBody: text, linksText: null, rawJson: {} });
  const carried = async (item: number, text: string, min: number, picture?: Buffer): Promise<number> => {
    const p = await insertBridgePost(db, { botProfileId: bot, sourceGroupId: CRIER, sharedMsgId: `p-${String(item)}`, itemId: item, text, postedAt: at(min) });
    if (picture) {
      const path = join(mkdtempSync(join(tmpdir(), 'cinderella-crier-')), `${String(p.id)}-poster.jpg`);
      writeFileSync(path, picture);
      await setPostMedia(db, p.id, { state: 'stored', path, mime: 'image/jpeg', size: picture.length });
    }
    await db.query('UPDATE cinderella_bridge_posts SET repeats_done = 1 WHERE id = $1', [p.id]);
    const { failed } = await archiveCarriedPosts({ db, archiveMediaRoot: stage.mediaRoot });
    if (failed.length > 0) throw new Error(failed.join());
    return Number((await db.query<{ id: string }>(`SELECT id FROM messages WHERE channel_post_ref = $1`, [`p-${String(item)}`])).rows[0]?.id);
  };
  const poster = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="100%" height="100%" fill="#14532d"/><text x="480" y="300" font-size="90" fill="#fff" text-anchor="middle" font-family="sans-serif">Market day</text></svg>')).jpeg().toBuffer();
  const earlier = await said('Is the market on this week?', 60);
  const first = await carried(1, 'Market day moves to Saturday. Stalls open at nine.', 50, poster);
  const later = await said('Good, Saturday suits me.', 10);

  const host = await serveHost(0, `${STREAM}/embed/${inst.id}`);
  const HOST = `http://localhost:${String((host.address() as AddressInfo).port)}`;
  await stage.app.listen({ port, host: '127.0.0.1' });

  const view = async (width: number, mobile: boolean, devtools: number) => {
    const b = await launch({ width, height: 900, mobile, port: devtools });
    await b.send('Page.navigate', { url: HOST }, b.page);
    const f = await b.frame((u) => u.includes('/embed/'));
    await sleep(2500);
    const order = (): Promise<string[]> => b.run(f, `[...document.querySelectorAll('ul.items li.item')].map(function(l){return l.id.slice(4)})`);
    return { b, f, order };
  };
  const [wide, phone] = await Promise.all([view(1280, false, 9371), view(390, true, 9372)]);
  console.log('\nIn an open page, framed as the website frames it');
  check('the post stands between the two messages of its time', (await wide.order()).slice(0, 3).join() === [later, first, earlier].join(), (await wide.order()).slice(0, 4).join());
  check('its picture is there', await wide.b.run<boolean>(wide.f, `document.querySelector('#msg-${String(first)} img.media').naturalWidth>0`));
  check('nothing is wider than a phone', await phone.b.run<boolean>(phone.f, 'document.documentElement.scrollWidth<=document.documentElement.clientWidth'));
  if (SHOTS) await Promise.all([wide.b.shot(join(SHOTS, 'open-1280.png')), phone.b.shot(join(SHOTS, 'open-390.png'))]);
  await wide.b.run(wide.f, `window.kept=document.getElementById('msg-${String(first)}');1`);

  // Written half an hour ago, carried now: it belongs in the middle, not on top.
  const second = await carried(2, 'The *bakery* reopens tomorrow.', 30);
  for (let i = 0; i < 30 && !(await wide.order()).includes(String(second)); i++) await sleep(1000);
  const now = (await wide.order()).slice(0, 4);
  check('one that arrives later is put in by itself, where it belongs', now.join() === [later, second, first, earlier].join(), now.join());
  check('and what was there is not built again', await wide.b.run<boolean>(wide.f, `window.kept===document.getElementById('msg-${String(first)}')`));
  await withdrawStreamPosts(db, bot, CRIER, [2]);
  for (let i = 0; i < 30 && (await wide.order()).includes(String(second)); i++) await sleep(1000);
  check('deleted in the channel: gone from the open page', !(await wide.order()).includes(String(second)));
  const loud = wide.b.errors.filter((e) => !/fonts\//.test(e));
  check('no error on the page', loud.length === 0, loud.slice(0, 2).join(' | '));

  wide.b.close();
  phone.b.close();
  host.close();
  await stage.close();
  console.log(failures === 0 ? '\nPASS' : `\nFAIL (${String(failures)})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
