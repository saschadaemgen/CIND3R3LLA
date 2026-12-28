/**
 * Every public page that holds a channel's posts opens, whatever the channel writes
 * (CCB-S6-043). The REAL server over an in-process Postgres.
 *
 * The share link cuts a post at 99 characters. An emoji lay across that place in one post of a
 * real channel, and the announcements page and three streams answered with an error for a night.
 *
 *   npx tsx scripts/verify-channel-pages.ts
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildStage, DEMO } from './lib/full-view-stage.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';
import { ensureChannelPublication, setChannelPublication } from '../src/plugins/channel-bridge/publication.js';
import { stripAndRecord } from '../src/media/pipeline.js';
import { cut } from '../src/web/front/cut.js';
import { shareUrl } from '../src/web/share.js';
import { status } from '../src/web/status.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

async function main(): Promise<void> {
  const stage = await buildStage();
  const { app, db, archive } = stage;
  const KEY = 'link:0123456789abcdef';
  const channel = (await ensureChannelPublication(db, KEY, 'TownCrier')).publicId;
  await setChannelPublication(db, KEY, { publish: true }, 'check');
  await archive.save({ ...archive.get(), categories: { ...archive.get().categories, bridge: true } }, 'check');

  let item = 9000;
  const add = async (text: string, isPost: boolean): Promise<number> => {
    item += 1;
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json,
         is_bot, bot_category, bot_lang, search_body, mentions_scanned, bridge_channel_key, bridge_channel_name, channel_post, channel_post_ref)
       VALUES ($1, $2, 'bot', $3, '2026-09-01T00:00:00Z', 'text', $4, '{}'::jsonb, TRUE, 'bridge', 'en', $4, TRUE, $5, 'TownCrier', $6, $7) RETURNING id`,
      [isPost ? 77 : DEMO, item, isPost ? 'TownCrier' : 'CIND3R3LLA', text, KEY, isPost, `ref-${String(item)}`],
    );
    return Number(rows[0]?.id);
  };
  // An emoji across every place where a page cuts a text: 68, 69, 79, 80, 99, 200 characters.
  const cuts = [68, 69, 79, 80, 99, 200];
  const ids: number[] = [];
  for (const at of cuts) for (const isPost of [false, true]) ids.push(await add(`${'x'.repeat(at - 1)}\u{1F680} and more words ${'y'.repeat(120)}`, isPost));
  const pictured = await add('A post with a picture \u{1F680}', true);
  const announcedPicture = await add('An announcement with a picture \u{1F680}', false);
  const jpeg = await sharp({ create: { width: 320, height: 200, channels: 3, background: '#2266aa' } }).jpeg().toBuffer();
  for (const id of [pictured, announcedPicture]) {
    const rel = `in/channel-${String(id)}.jpg`;
    writeFileSync(join(stage.mediaRoot, rel), jpeg);
    await db.query(`UPDATE messages SET type = 'image', media_path = $2, media_mime = 'image/jpeg', media_size = $3 WHERE id = $1`, [id, rel, jpeg.length]);
    await stripAndRecord(db, stage.mediaRoot, id, rel, 'image/jpeg');
  }

  console.log('\n1. Every page with a public channel opens');
  const share = { ...DEFAULT_EMBED_SETTINGS.share, enabled: true };
  const make = async (over: object): Promise<string> => (await createEmbedInstance(db, 'x', { ...DEFAULT_EMBED_SETTINGS, share, ...over })).id;
  const streams = {
    'every group': await make({}),
    'one group and the channel': await make({ groupIds: [DEMO], channelIds: [channel] }),
    'the same, seamless': await make({ groupIds: [DEMO], channelIds: [channel], seamless: true }),
  };
  for (const [name, id] of Object.entries(streams)) {
    for (const path of ['', '/channels', '/channels?page=1', `/channels?c=${channel}`, '?view=frame', '?view=teaser', '/page?dir=older', '/state', '/feed.xml', '/sitemap.xml']) {
      const res = await app.inject({ url: `/embed/${id}${path}` });
      check(`${name}: ${path || 'the page'}`, res.statusCode === 200 && res.body.isWellFormed(), `${String(res.statusCode)} ${res.body.slice(0, 120)}`);
    }
  }
  const id = streams['every group'];
  const block = (await app.inject({ url: `/embed/${id}/channels` })).body;
  check('CONTROL: that page really holds the announcements, with and without a picture', ids.filter((_, i) => i % 2 === 0).every((m) => block.includes(`msg-${String(m)}"`)) && block.includes(`/embed/${id}/media/${String(announcedPicture)}"`));
  const media = [...new Set([...block.matchAll(/(?:src|href)="(https:\/\/[^"]*\/embed\/[^"]*)"/g)].map((m) => m[1] ?? ''))].filter((u) => !u.includes('page='));
  const broken: string[] = [];
  for (const u of media) {
    const res = await app.inject({ url: new URL(u).pathname + new URL(u).search });
    if (res.statusCode !== 200) broken.push(`${String(res.statusCode)} ${new URL(u).pathname}`);
  }
  check('every picture and link of its own that this page names is there', media.length > 0 && broken.length === 0, broken.slice(0, 4).join(', '));
  check('its report form and share links lead to the post', block.includes(`action="https://archive.example.test/embed/${id}/report"`) && block.includes(`/embed/${id}/m/${String(ids[0])}"`) && !block.includes('/channels/m/') && !block.includes('/channels/report'));
  const single = streams['one group and the channel'];
  for (const m of [...ids, pictured]) {
    const res = await app.inject({ url: `/embed/${single}/m/${String(m)}` });
    if (res.statusCode !== 200) check(`the page of post ${String(m)}`, false, `${String(res.statusCode)} ${res.body.slice(0, 100)}`);
  }
  check('a search cut inside an emoji', (await app.inject({ url: `/embed/${id}?q=${encodeURIComponent(`${'z'.repeat(199)}\u{1F680}`)}` })).statusCode === 200);

  console.log('\n2. The cut');
  check('never half of an emoji, and nothing else changed', cut(`ab\u{1F680}`, 3) === 'ab' && cut(`ab\u{1F680}`, 4) === `ab\u{1F680}` && cut('abc', 2) === 'ab');
  let threw = false;
  try { shareUrl('x', 'https://example.test', `ab\u{1F680}`.slice(0, 3)); } catch { threw = true; }
  check('COUNTER-TEST: the old cut breaks the share link', threw);

  console.log('\n3. A page that breaks is said');
  const real = db.query.bind(db);
  (db as { query: unknown }).query = async (sql: string, p?: unknown[]) => {
    if (sql.includes('FROM embed_instances')) throw new Error('made to fail');
    return real(sql, p);
  };
  const told = (): number => status.recentErrors.filter((e) => e.message.includes('GET /embed/:id')).length;
  const quiet = told();
  const err = console.error;
  const lines: string[] = [];
  console.error = (...a: unknown[]) => void lines.push(a.join(' '));
  await app.inject({ url: '/embed/abc?q=what-a-visitor-looked-for' });
  await app.inject({ url: '/embed/abc' });
  console.error = err;
  (db as { query: unknown }).query = real;
  check('on the dashboard once, in the log every time, and never what a visitor searched for', quiet === 0 && told() === 1 && lines.filter((l) => l.includes('made to fail')).length === 2 && !lines.join().includes('what-a-visitor'), lines.join(' | ').slice(0, 200));

  await stage.close();
  console.log(failures === 0 ? '\nPASS' : `\nFAIL (${String(failures)})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
