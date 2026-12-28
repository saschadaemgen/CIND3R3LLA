/**
 * The channel's face and the row of sources in a real Chrome (CCB-S6-043, D-309), framed as the
 * website frames it. The companion of `verify:channel-look`. NOT in the offline set: it needs a
 * Chrome (CHROME_PATH) and Node 22. `LOOK_SHOTS=<folder>` keeps the stills, because whether a
 * channel is told from a member at a glance is seen by looking.
 *
 *   npx tsx scripts/verify-channel-look-browser.ts
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import sharp from 'sharp';
import { ADA, BOB, buildStage, DEMO, FOREIGN } from './lib/full-view-stage.js';
import { serveHost } from './lib/full-view-host.js';
import { findChrome, launch, sleep, type Browser } from './lib/chrome.js';
import { upsertMessage } from '../src/db/messages.js';
import { stripAndRecord } from '../src/media/pipeline.js';
import { createEmbedInstance, getEmbedInstance } from '../src/db/embeds.js';
import { noteSource } from '../src/db/source-pictures.js';
import { ensureChannelPublication, setChannelPublication } from '../src/plugins/channel-bridge/publication.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}
const SHOTS = process.env['LOOK_SHOTS'];
const GROUPS = ['Harbour walkers', 'Night shift', 'Garden club', 'Book circle', 'Repair café', 'Sunday cooks'];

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
  const draw = async (w: number, h: number, a: string, b: string, inner: string): Promise<Buffer> =>
    sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${String(w)}" height="${String(h)}" viewBox="0 0 ${String(w)} ${String(h)}"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>${inner}</svg>`)).jpeg().toBuffer();
  const uri = (b: Buffer): string => `data:image/jpg;base64,${b.toString('base64')}`;
  // Black, as the real signs are: on a dark stream its edge was not to be seen (CCB-S6-047).
  const bell = await draw(192, 192, '#000', '#000', '<path d="M96 44c-24 0-36 18-36 42v26l-14 20h100l-14-20V86c0-24-12-42-36-42zM82 142a14 14 0 0 0 28 0z" fill="#fff"/>');
  const wave = await draw(192, 192, '#0ea5e9', '#1e3a8a', '<path d="M20 110q19-26 38 0t38 0 38 0 38 0" stroke="#fff" stroke-width="12" fill="none"/>');
  const add = async (key: string, name: string, image: Buffer | null, open: boolean): Promise<string> => {
    const { publicId } = await ensureChannelPublication(db, key, name);
    await setChannelPublication(db, key, { publish: true, openLink: open }, 'check');
    await noteSource(db, { channelKey: key, groupId: 0, image: image ? uri(image) : undefined, link: 'https://smp.example.test/c#town' });
    return publicId;
  };
  const town = await add('link:aaaaaaaaaaaaaaaa', 'Town News', bell, true);
  const ferry = await add('link:bbbbbbbbbbbbbbbb', 'Ferry Times', null, false);
  await noteSource(db, { channelKey: null, groupId: DEMO, image: uri(wave) });
  const minutes = (n: number): string => new Date(Date.now() - n * 60_000).toISOString();
  let seq = 7000;
  const said = (group: number, who: string, name: string, text: string, ago: number): Promise<number> =>
    upsertMessage(db, { groupId: group, groupMsgId: ++seq, sharedMsgId: null, senderMemberId: who, senderDisplayName: name, sentAt: minutes(ago), type: 'text', textBody: text, linksText: null, rawJson: {} });
  const channelPost = async (key: string, name: string, text: string, ago: number, picture?: Buffer): Promise<number> => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json, is_bot, bot_category, bot_lang, search_body, mentions_scanned, bridge_channel_key, bridge_channel_name, channel_post, channel_post_ref)
       VALUES (77, $1, 'channel', $2, $3, $4::message_type, $5, '{}'::jsonb, TRUE, 'bridge', 'en', $5, TRUE, $6, $2, TRUE, $7) RETURNING id`,
      [++seq, name, minutes(ago), picture ? 'image' : 'text', text, key, `r-${String(seq)}`]);
    const id = Number(rows[0]?.id);
    if (picture) {
      const rel = `in/channel-${String(id)}.jpg`;
      writeFileSync(join(stage.mediaRoot, rel), picture);
      await db.query(`UPDATE messages SET media_path = $2, media_mime = 'image/jpeg', media_size = $3 WHERE id = $1`, [id, rel, picture.length]);
      await stripAndRecord(db, stage.mediaRoot, id, rel, 'image/jpeg');
    }
    return id;
  };
  await said(DEMO, ADA, 'Ada', 'Is the market on this week?', 60);
  const poster = await draw(1280, 720, '#14532d', '#365314', '<text x="640" y="390" font-size="120" fill="#fff" text-anchor="middle" font-family="sans-serif" font-weight="700">Market day</text>');
  const first = await channelPost('link:aaaaaaaaaaaaaaaa', 'Town News', 'Market day moves to Saturday. Stalls open at nine.', 50, poster);
  const member = await said(FOREIGN, BOB, 'Bob', 'Good, Saturday suits me.', 40);
  const words = await channelPost('link:bbbbbbbbbbbbbbbb', 'Ferry Times', 'The 18:40 ferry leaves ten minutes later today.', 30);
  const newest = await said(DEMO, ADA, 'Ada', 'See you there!', 10);
  for (const [i] of GROUPS.entries()) if (i > 1) await said(100 + i, ADA, 'Ada', `Hello from group ${String(i)}`, 100 + i);

  const base = (await getEmbedInstance(db, stage.open))?.settings;
  if (!base) throw new Error('no stage');
  const groups = GROUPS.map((name, i) => ({ id: `group-id-${String(i)}-000000`, ids: [i === 0 ? DEMO : i === 1 ? FOREIGN : 100 + i], name }));
  const inst = await createEmbedInstance(db, 'Look', { ...base, channelIds: [town, ferry], sources: { choose: true, groups, channels: {} } });
  await stage.app.listen({ port, host: '127.0.0.1' });
  const host = await serveHost(0, `${STREAM}/embed/${inst.id}`);
  const HOST = `http://localhost:${String((host.address() as AddressInfo).port)}`;

  const open = async (width: number, height: number, mobile: boolean): Promise<{ b: Browser; f: string }> => {
    const b = await launch({ width, height, mobile, port: mobile ? 9374 : 9373 });
    await b.send('Page.navigate', { url: HOST }, b.page);
    const f = await b.frame((u) => u.includes('/embed/'));
    await sleep(2200);
    return { b, f };
  };
  /** The middle of an element, on the host's page. */
  const at = async (b: Browser, f: string, sel: string): Promise<{ x: number; y: number }> => {
    const r = await b.run<{ x: number; y: number }>(f, `(function(){var r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    const o = await b.run<{ x: number; y: number }>(b.page, `(function(){var r=document.getElementById('cinderella-stream').getBoundingClientRect();return {x:r.left,y:r.top};})()`);
    return { x: r.x + o.x, y: r.y + o.y };
  };
  const idsNow = (b: Browser, f: string): Promise<string> => b.run(f, `[...document.querySelectorAll('ul.items li.item')].map(function(l){return l.id.slice(4)}).join()`);

  console.log('\nOn a wide screen');
  {
    const { b, f } = await open(1280, 1000, false);
    const face = await b.run<{ ch: number[]; me: number[]; chR: string; meR: string; loaded: boolean }>(f, `(function(){var c=document.querySelector('#msg-${String(first)} .ava'),m=document.querySelector('#msg-${String(newest)} .ava');function s(e){var r=e.getBoundingClientRect();return [r.width,r.height];}return {ch:s(c),me:s(m),chR:getComputedStyle(c).borderRadius,meR:getComputedStyle(m).borderRadius,loaded:c.naturalWidth===96};})()`);
    check("the channel's picture is there, as large as a member's and of another shape", face.loaded && face.ch.join() === face.me.join() && face.chR !== face.meR, JSON.stringify(face));
    const colours = await b.run<string[]>(f, `['#msg-${String(first)} .chan','#msg-${String(first)} .who','#msg-${String(member)} .who'].map(function(q){return getComputedStyle(document.querySelector(q)).color})`);
    check('one accent: the mark, and not the name', colours[0] === 'rgb(232, 56, 159)' && colours[1] === colours[2], colours.join(' | '));
    const row = (): Promise<{ h: number; more: boolean; n: number }> => b.run(f, `(function(){var r=document.querySelector('.src-tags');return {h:Math.round(r.getBoundingClientRect().height),more:!document.querySelector('.src-more').hidden,n:r.children.length};})()`);
    const closed = await row();
    check('nine tags, one line, and a way to the rest', closed.n === 9 && closed.h <= 44 && closed.more, JSON.stringify(closed));
    const ringed = await b.run<string[]>(f, `['#msg-${String(first)} .ava','[data-src="${town}"] img'].map(function(q){var s=getComputedStyle(document.querySelector(q));return s.borderTopWidth+' '+s.borderTopColor+' '+s.backgroundColor})`);
    check('a black sign stands on a light ring and ground, in the post and in the row', ringed.every((s) => s === '2px rgb(232, 232, 236) rgb(232, 232, 236)'), ringed.join(' | '));
    const fits = await b.run<{ over: number; cut: boolean; w: number }>(f, `(function(){var t=document.querySelector('[data-src="${town}"]'),n=t.querySelector('.src-name'),was=n.textContent;n.textContent='CIND3R3LLA AI Bot News Channel';var r={over:Math.round(n.getBoundingClientRect().right-t.getBoundingClientRect().right),cut:n.scrollWidth>n.clientWidth,w:Math.round(t.getBoundingClientRect().width)};${SHOTS ? '' : 'n.textContent=was;'}return r;})()`);
    check('the name of a long channel fits into its frame, whole', fits.over < 0 && !fits.cut, JSON.stringify(fits));
    if (SHOTS) await b.shot(join(SHOTS, 'stream-1280.png'));
    let p = await at(b, f, '.src-more');
    await b.click(p.x, p.y);
    await sleep(400);
    const opened = await row();
    check('a press opens it', opened.h > closed.h + 30, JSON.stringify(opened));
    const everything = await idsNow(b, f);
    for (const id of [town, ferry]) { p = await at(b, f, `[data-src="${id}"]`); await b.click(p.x, p.y); await sleep(900); }
    check('two pressed: both channels and nothing else, count and address with it', (await idsNow(b, f)) === [words, first].join() && (await b.run<string>(f, `document.querySelector('.find-count').textContent+location.search`)) === `2 posts?view=frame&src=${town}&src=${ferry}`, await b.run<string>(f, `document.querySelector('.find-count').textContent+location.search`));
    if (SHOTS) await b.shot(join(SHOTS, 'sources-open-1280.png'));
    p = await at(b, f, `[data-src="${ferry}"]`); await b.click(p.x, p.y); await sleep(900);
    check('a second press takes one out', (await idsNow(b, f)) === String(first));
    p = await at(b, f, `[data-src="${town}"]`); await b.click(p.x, p.y); await sleep(900);
    check('the last one out is All', (await idsNow(b, f)) === everything && (await b.run<string>(f, `document.querySelector('[data-src=""]').getAttribute('aria-pressed')+location.search`)) === 'true?view=frame');
    const link = await b.run<string>(f, `document.querySelector('#msg-${String(first)} .who a').href+' '+(document.querySelector('#msg-${String(words)} .who a')===null)`);
    check('the name leads to the channel only where it may', link === 'https://smp.example.test/c#town true', link);
    await b.run(f, `document.querySelector('#msg-${String(first)}').scrollIntoView();1`);
    await sleep(500);
    p = await at(b, f, `#msg-${String(first)} img.media`);
    await b.click(p.x, p.y);
    await sleep(2200);
    const v = await b.frame((u) => u.includes('view=lightbox'));
    const seen = await b.run<string>(v, `(function(){var a=document.getElementById('lbAuthor');return [a.querySelector('img.lb-ava').naturalWidth,a.querySelector('a.lb-who').textContent,a.querySelector('.chan').textContent,!!a.querySelector('.chan svg path')].join();})()`);
    check('the full view: picture, name that leads there, megaphone and word', seen === '96,Town News,Channel,true', seen);
    await b.mouse('mouseMoved', 640, 500);
    await sleep(500);
    if (SHOTS) await b.shot(join(SHOTS, 'full-view-1280.png'));
    await b.run(v, `document.getElementById('lbShow').click();1`);
    await sleep(3500);
    const cap = await b.run<string>(v, `(function(){var c=document.querySelector('.cap-who');return c?[c.textContent,!!c.querySelector('img'),!!c.querySelector('svg')].join():'none';})()`);
    check('the slideshow says it too', cap === 'Town NewsChannel,true,true', cap);
    if (SHOTS) await b.shot(join(SHOTS, 'slideshow-1280.png'));
    const loud = b.errors.filter((e) => !/fonts\//.test(e));
    check('no error on the page', loud.length === 0, loud.slice(0, 2).join(' | '));
    await b.quit();
  }

  console.log('\nOn a phone');
  {
    const { b, f } = await open(390, 844, true);
    check('nothing is wider than the phone', await b.run<boolean>(f, 'document.documentElement.scrollWidth<=document.documentElement.clientWidth'));
    const p = await at(b, f, '.src-tags');
    const before = await b.run<number>(f, `document.querySelector('.src-tags').scrollLeft`);
    await b.swipe(p.x + 100, p.y, p.x - 140, p.y, 250);
    await sleep(600);
    const moved = await b.run<{ left: number; h: number }>(f, `(function(){var r=document.querySelector('.src-tags');return {left:r.scrollLeft,h:r.getBoundingClientRect().height};})()`);
    check('a finger moves the row, which stays one line', before === 0 && moved.left > 60 && moved.h <= 44, JSON.stringify(moved));
    const small = await b.run<number>(f, `(function(){var t=document.querySelector('[data-src="${town}"]'),n=t.querySelector('.src-name');n.textContent='CIND3R3LLA AI Bot News Channel and a good deal more than that';return n.getBoundingClientRect().right-t.getBoundingClientRect().right;})()`);
    check('and one too long for a phone ends inside its frame', small < 0, String(small));
    if (SHOTS) await b.shot(join(SHOTS, 'stream-390.png'));
    await b.quit();
  }

  host.close();
  await stage.close();
  console.log(failures === 0 ? '\nPASS' : `\nFAIL (${String(failures)})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
