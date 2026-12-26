/**
 * Videos in their own shape, and media that arrives in place (CCB-S6-009, D-274).
 *
 * The real routes over PGlite: a box of the video's own ratio before and after the file
 * completes, the failed state after the named time, the preview behind the post's gate, and the
 * header reader on built MP4 boxes. How it looks and fades is seen only in a browser.
 *
 *   npx tsx scripts/verify-arrive.ts
 */

import { PGlite } from '@electric-sql/pglite';
import { preApproveConsents } from './lib/pre-approved.js';
import { vector } from '@electric-sql/pglite-pgvector';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { upsertMessage, updateMedia } from '../src/db/messages.js';
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import { readVideoSize } from '../src/capture/video-size.js';
import { ARRIVAL_LIMIT_MINUTES, ARRIVAL_WORDS, ARRIVE_CSS } from '../src/web/front/arrive.js';
import type { Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

function box(name: string, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(name, 4, 'latin1');
  return Buffer.concat([head, body]);
}

/** A movie header only: a sound track, then a picture track of the given size and rotation. */
function mp4(width: number, height: number, turned: boolean): Buffer {
  const tkhd = (w: number, h: number): Buffer => {
    const b = Buffer.alloc(84);
    const matrix = turned && w > 0 ? [0, 1, 0, -1, 0, 0] : [1, 0, 0, 0, 1, 0];
    matrix.forEach((v, i) => b.writeInt32BE(v * 0x10000, 40 + i * 4));
    b.writeUInt32BE(w * 0x10000, 76);
    b.writeUInt32BE(h * 0x10000, 80);
    return box('tkhd', b);
  };
  return Buffer.concat([
    box('ftyp', Buffer.from('isom')),
    box('mdat', Buffer.alloc(3000)),
    box('moov', box('trak', tkhd(0, 0)), box('trak', tkhd(width, height))),
  ]);
}

async function main(): Promise<void> {
  setLogLevel('error');
  const root = mkdtempSync(join(tmpdir(), 'cinderella-arrive-'));

  console.log('\n1. The shape read from the file');
  const read = async (name: string, bytes: Buffer): Promise<string> => {
    writeFileSync(join(root, name), bytes);
    const size = await readVideoSize(join(root, name));
    return size ? `${size.width}x${size.height}` : 'none';
  };
  check('landscape', (await read('a.mp4', mp4(1920, 1080, false))) === '1920x1080');
  check('portrait stored sideways is turned', (await read('b.mp4', mp4(1920, 1080, true))) === '1080x1920');
  check('not a video: no answer, no error', (await read('c.mp4', Buffer.from('nothing here at all'))) === 'none');

  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await preApproveConsents((sql) => pg.exec(sql));
  await recordOptIn(db, 'm', '2026-07-01T00:00:00Z');
  await recordOptIn(db, 'leaver', '2026-07-01T00:00:00Z');
  const preview = async (w: number, h: number): Promise<string> =>
    `data:image/jpg;base64,${(await sharp({ create: { width: w, height: h, channels: 3, background: '#335577' } }).withMetadata().jpeg().toBuffer()).toString('base64')}`;
  let seq = 0;
  const post = async (type: 'video' | 'image' | 'voice' | 'file', w: number, h: number, opts: { text?: string; member?: string; group?: number } = {}): Promise<{ id: number; item: number; group: number }> => {
    seq += 1;
    const group = opts.group ?? 1;
    const id = await upsertMessage(db, {
      groupId: group, groupMsgId: seq, sharedMsgId: null, senderMemberId: opts.member ?? 'm', senderDisplayName: 'Ada',
      sentAt: new Date(Date.parse('2026-08-01T00:00:00Z') + seq * 60_000).toISOString(), type, textBody: opts.text ?? null, linksText: null,
      rawJson: { chatItem: { content: { msgContent: { type, ...(w ? { image: await preview(w, h) } : {}) } }, file: { fileName: 'x' } } },
    });
    return { id, item: seq, group };
  };
  const complete = async (p: { id: number; item: number; group: number }): Promise<void> => {
    writeFileSync(join(root, `${p.id}.mp4`), mp4(100, 100, false));
    await updateMedia(db, p.group, p.item, { mediaPath: `${p.id}.mp4`, mediaMime: 'video/mp4', mediaSize: 1 });
    await db.query(`UPDATE messages SET media_strip_skipped = 'no stripper' WHERE id = $1`, [p.id]);
  };

  const cfg = { botDisplayName: 'Cinderella', simplexDbPrefix: './x', simplexFilesFolder: './x', groupName: 't', mediaRoot: root, musicRoot: root, assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error' } as Config;
  registerNav();
  const app = buildServer({ db, adminCfg: { adminPort: 0, adminUsername: 'operator', adminPasswordHash: 'x', sessionSecret: 'verify-arrive-session-secret-012345678', publicOrigin: 'https://archive.example.test', rpId: 'archive.example.test', webauthnOrigin: 'https://archive.example.test', rpName: 'C' }, cfg, settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), mediaRoot: root, plugins: PluginService.withDefaults(db), registerViews: registerAdminViews });
  await app.ready();
  const seam = await createEmbedInstance(db, 'S', { ...DEFAULT_EMBED_SETTINGS, seamless: true, groupIds: [1] });
  const plain = await createEmbedInstance(db, 'P', DEFAULT_EMBED_SETTINGS);
  const get = async (url: string) => app.inject({ method: 'GET', url });
  const card = async (instance: string, id: number, query = ''): Promise<string> => {
    const r = await get(`/embed/${instance}/card/${id}${query}`);
    return r.statusCode === 200 ? (r.json() as { html: string }).html : String(r.statusCode);
  };
  const sizer = (html: string): string => /class="sizer" width="(\d+)" height="(\d+)"/.exec(html)?.slice(1).join('x') ?? 'none';
  const ratio = (html: string): number => { const [w, h] = sizer(html).split('x').map(Number); return (w ?? 0) / (h ?? 1); };

  console.log('\n2. Every video in its own ratio, in both appearances, before and after');
  for (const [name, w, h] of [['portrait', 180, 320], ['square', 240, 240], ['landscape', 320, 180]] as const) {
    const p = await post('video', w, h);
    for (const [look, instance, query] of [['seamless', seam.id, '?view=frame'], ['standalone', plain.id, '']] as const) {
      const before = await card(instance, p.id, query);
      check(`${name}, ${look}: arriving in ratio ${(w / h).toFixed(2)}`, Math.abs(ratio(before) - w / h) < 0.01 && before.includes('data-state="arriving"') && before.includes(ARRIVAL_WORDS.en.video[0]) && before.includes('?part=preview'), sizer(before));
      check(`  portrait and square are height limited`, before.includes(' tall') === h >= w);
    }
    const before = await card(seam.id, p.id, '?view=frame');
    await complete(p);
    const after = await card(seam.id, p.id, '?view=frame');
    check(`  after completion: the video, in the same box`, after.includes('data-state="ready"') && after.includes('<video') && sizer(after) === sizer(before), `${sizer(before)} / ${sizer(after)}`);
    check(`  the download button's room was held`, before.includes('dl-btn reserve') && after.includes('class="dl-btn"'));
  }
  check('German words with lang=de', (await card(seam.id, (await post('video', 16, 9)).id, '?view=frame&lang=de')).includes(ARRIVAL_WORDS.de.video[0]));
  for (const type of ['image', 'voice', 'file'] as const) {
    const html = await card(seam.id, (await post(type, type === 'image' ? 200 : 0, 300)).id, '?view=frame');
    check(`${type}: its own words while arriving`, html.includes(ARRIVAL_WORDS.en[type][0]) && html.includes('data-state="arriving"'));
  }
  check('the box heights of voice and file are fixed', /\.mbox\.voice\{height:\d+px\}/.test(ARRIVE_CSS) && /\.mbox\.file\{height:\d+px\}/.test(ARRIVE_CSS));
  check('reduced motion: nothing runs and nothing fades', /no-preference\)\{[^}]*animation/.test(ARRIVE_CSS) && /reduce\)\{[^}]*\.fade\{transition:none/.test(ARRIVE_CSS));
  const strings = JSON.stringify(ARRIVAL_WORDS);
  check('no forbidden dash in the words', !/[\u2012-\u2015]/.test(strings));

  console.log('\n3. The preview sits behind the same gate as the post, stripped');
  const q = await post('video', 180, 320);
  const served = await get(`/embed/${seam.id}/media/${q.id}?part=preview`);
  const meta = await sharp(served.rawPayload).metadata();
  check('served for a published post, without metadata', served.statusCode === 200 && meta.exif === undefined && meta.icc === undefined);
  const far = await post('video', 180, 320, { group: 7 });
  check('a foreign group: 404', (await get(`/embed/${seam.id}/media/${far.id}?part=preview`)).statusCode === 404);
  const gone = await post('video', 180, 320, { member: 'leaver' });
  await recordOptOut(db, 'leaver', '2026-08-20T00:00:00Z');
  check('after /unpublish: 404', (await get(`/embed/${seam.id}/media/${gone.id}?part=preview`)).statusCode === 404);
  const stranger = await post('video', 180, 320, { member: 'never-published' });
  check('never published: 404', (await get(`/embed/${seam.id}/media/${stranger.id}?part=preview`)).statusCode === 404);

  console.log(`\n4. A file that never comes: after ${ARRIVAL_LIMIT_MINUTES} minutes`);
  const bare = await post('video', 180, 320);
  const texted = await post('video', 180, 320, { text: 'with a line of text' });
  const list = async (): Promise<string> => (await get(`/embed/${seam.id}?view=frame`)).body;
  check('until then it is arriving', (await card(seam.id, bare.id, '?view=frame')).includes('data-state="arriving"') && (await list()).includes(`id="msg-${bare.id}"`));
  await db.query(`UPDATE messages SET captured_at = now() - interval '${ARRIVAL_LIMIT_MINUTES + 1} minutes' WHERE id = ANY($1::bigint[])`, [[bare.id, texted.id]]);
  const late = await card(seam.id, bare.id, '?view=frame');
  check('the card on screen says it did not arrive, and keeps its box', late.includes('data-state="failed"') && late.includes(ARRIVAL_WORDS.en.video[1]) && !late.includes('class="bar"') && sizer(late) !== 'none');
  const fresh = await list();
  check('on the next load a post with nothing else is gone', !fresh.includes(`id="msg-${bare.id}"`));
  check('  and one with text stays, without the box', fresh.includes(`id="msg-${texted.id}"`) && !new RegExp(`data-id="${texted.id}"`).test(fresh));
  const failed = await post('voice', 0, 0);
  await db.query(`UPDATE messages SET media_error = 'file receive failed' WHERE id = $1`, [failed.id]);
  check('a failed receipt says so at once', (await card(seam.id, failed.id, '?view=frame')).includes(ARRIVAL_WORDS.en.voice[1]));

  console.log('\n5. The live update is told');
  const r = await post('video', 180, 320);
  const hash = async (): Promise<string> => ((await get(`/embed/${plain.id}/card/${r.id}`)).json() as { html: string }).html.match(/data-marker="([^"]+)"/)?.[1] ?? '';
  const one = await hash();
  await complete(r);
  check('completion changes the card marker', one !== '' && one !== (await hash()));

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nPASS' : `\n${String(failures)} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
