/**
 * The stream as part of the host page (CCB-S6-004, D-268).
 *
 * Real server, PGlite, real files. What is proven: the framed view of an instance with the
 * setting on has no chrome, the direct address and a setting-off instance are unchanged, the
 * teaser is five posts and nothing else, the group filter and consent hold for all of it,
 * and a song's cover and audio are public exactly when its post is.
 *
 *   npx tsx scripts/verify-seamless.ts
 */

import * as argon2 from 'argon2';
import sharp from 'sharp';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { preApproveConsents } from './lib/pre-approved.js';
import { updateMedia, upsertMessage } from '../src/db/messages.js';
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import { grantPictureConsent, noteMemberPicture } from '../src/db/member-pictures.js';
import { insertBotMessage } from '../src/db/bot-messages.js';
import {
  createEmbedInstance,
  DEFAULT_EMBED_SETTINGS,
  normalizeEmbedSettings,
} from '../src/db/embeds.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import { ArchiveService, DEFAULT_ARCHIVE } from '../src/archive/settings.js';
import type { AdminConfig, Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

const DEMO = 10;
const FOREIGN = 4;
const MEMBER = 'member-a-0000000000000000';
const SILENT = 'member-never-0000000000000';
const LEAVER = 'member-c-0000000000000000';

async function main(): Promise<void> {
  setLogLevel('error');
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const res = await pg.query(text, values ? [...values] : undefined);
      return { rows: res.rows as never[], rowCount: res.affectedRows ?? res.rows.length };
    },
  } as Queryable;
  const migrations = await loadMigrationFiles();
  const last = migrations.findIndex((m) => m.name.startsWith('079_'));
  for (const m of migrations.slice(0, last)) await pg.exec(m.sql);

  const mediaRoot = mkdtempSync(join(tmpdir(), 'cinderella-seamless-media-'));
  const musicRoot = mkdtempSync(join(tmpdir(), 'cinderella-seamless-music-'));
  const jpeg = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#e8389f' } })
    .jpeg()
    .toBuffer();
  // An MP3 with an ID3v2 tag carrying a marker that must not be served.
  const sound = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(400, 7)]);
  const tag = Buffer.from('TAGMARKER-private-comment');
  const id3 = Buffer.concat([Buffer.from('ID3'), Buffer.from([3, 0, 0, 0, 0, 0, tag.length]), tag]);
  writeFileSync(join(musicRoot, 'song.mp3'), Buffer.concat([id3, sound]));
  writeFileSync(join(musicRoot, 'cover.jpg'), jpeg);

  await ArchiveService.load(db).then((s) =>
    s.save({ ...DEFAULT_ARCHIVE, publishBotMessages: true, categories: { ...DEFAULT_ARCHIVE.categories, music: true, conversation: true } }, 'v'),
  );
  const track = await db.query<{ id: string }>(
    `INSERT INTO cinderella_tracks (kind, title, artist, file_path, file_size, mime, cover_path)
     VALUES ('music', 'The Book of Eli', 'cannatoshi', $1, 1, 'audio/mpeg', $2) RETURNING id`,
    [join(musicRoot, 'song.mp3'), join(musicRoot, 'cover.jpg')],
  );
  const trackId = Number(track.rows[0]?.id);
  const bot = await db.query<{ id: string }>(
    `INSERT INTO cinderella_bot_profiles (slug, display_name) VALUES ('seam-bot', 'Cinderella') RETURNING id`,
  );

  // Written as these rows were then: the schema here is still the one before 079.
  await db.query(
    "INSERT INTO consent (member_id, opted_in_at) VALUES ($1, '2026-07-01T00:00:00Z'), ($2, '2026-07-01T00:00:00Z')",
    [MEMBER, LEAVER],
  );
  let seq = 100;
  const post = async (
    groupId: number,
    member: string,
    text: string,
    day: number,
    type: 'text' | 'image' = 'text',
  ): Promise<number> => {
    seq += 1;
    const id = await upsertMessage(db, {
      groupId,
      groupMsgId: seq,
      sharedMsgId: null,
      senderMemberId: member,
      senderDisplayName: 'Ada',
      sentAt: `2026-08-${String(day).padStart(2, '0')}T12:00:00Z`,
      type,
      textBody: text,
      linksText: null,
      rawJson: {},
    });
    if (type === 'image') {
      mkdirSync(join(mediaRoot, 'derived'), { recursive: true });
      writeFileSync(join(mediaRoot, `derived/${String(seq)}.jpg`), jpeg);
      await updateMedia(db, groupId, seq, {
        mediaPath: `derived/${String(seq)}.jpg`,
        mediaMime: 'image/jpeg',
        mediaSize: jpeg.length,
      });
      await db.query('UPDATE messages SET media_derived_path = media_path WHERE id = $1', [id]);
    }
    return id;
  };

  const caption = 'The Book of Eli - cannatoshi';
  const song = async (groupId: number, day: number): Promise<number> => {
    seq += 1;
    const sentAt = `2026-08-${String(day).padStart(2, '0')}T12:00:00Z`;
    const id = await insertBotMessageBefore079(groupId, seq, sentAt);
    await db.query(
      `INSERT INTO cinderella_track_plays (track_id, bot_profile_id, group_id, requested, kind_at_play, played_at)
       VALUES ($1, $2, $3, TRUE, 'music', $4)`,
      [trackId, Number(bot.rows[0]?.id), groupId, sentAt],
    );
    return id;
  };
  // Posted before migration 079, as every song on production was.
  async function insertBotMessageBefore079(groupId: number, msg: number, sentAt: string): Promise<number> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at,
         type, text_body, raw_json, is_bot, bot_category, bot_lang, search_body, mentions_scanned)
       VALUES ($1, $2, 'bot', 'CIND3R3LLA', $3, 'text', $4, '{}'::jsonb, TRUE, 'music', 'en', $4, TRUE)
       RETURNING id`,
      [groupId, msg, sentAt, caption],
    );
    return Number(rows[0]?.id);
  }

  const first = await post(DEMO, MEMBER, 'ALPHA the oldest', 1);
  for (let d = 2; d <= 6; d++) await post(DEMO, MEMBER, `ALPHA number ${String(d)}`, d);
  const picture = await post(DEMO, MEMBER, 'ALPHA picture', 7, 'image');
  const leaver = await post(DEMO, LEAVER, 'ALPHA from the leaver', 8);
  const silent = await post(DEMO, SILENT, 'SILENT never published', 9);
  const oldSong = await song(DEMO, 10);
  const foreignSong = await song(FOREIGN, 11);
  await post(FOREIGN, MEMBER, 'BRAVO elsewhere', 12);
  // Her reply to a member, to be quoted in one quiet line.
  seq += 1;
  const reply = await insertBotMessageBefore079(DEMO, seq, '2026-08-13T12:00:00Z');
  await db.query(
    `UPDATE messages SET bot_category = 'conversation', reply_to_id = $2, text_body = 'ALPHA answer' WHERE id = $1`,
    [reply, first],
  );

  console.log('\n1. Migration 079 links the songs already posted');
  for (const m of migrations.slice(last)) await pg.exec(m.sql);
  await preApproveConsents((sql) => pg.exec(sql));
  const linked = await db.query<{ n: string }>(
    'SELECT count(*) AS n FROM messages WHERE music_track_id = $1',
    [trackId],
  );
  check('both earlier song posts name their track', Number(linked.rows[0]?.n) === 2);
  check(
    'a post that is not a song is left alone',
    (await db.query('SELECT 1 FROM messages WHERE id = $1 AND music_track_id IS NULL', [reply])).rows.length === 1,
  );
  seq += 1;
  const fresh = await insertBotMessage(db, {
    groupId: DEMO,
    groupMsgId: seq,
    sharedMsgId: null,
    senderMemberId: 'bot',
    senderDisplayName: 'CIND3R3LLA',
    sentAt: '2026-08-14T12:00:00Z',
    text: caption,
    category: 'music',
    lang: 'en',
    searchBody: caption,
    mentions: [],
    musicTrackId: trackId,
    rawJson: {},
  });
  check(
    'a new song post names it at once',
    (await db.query('SELECT 1 FROM messages WHERE id = $1 AND music_track_id = $2', [fresh, trackId])).rows.length === 1,
  );

  const adminCfg: AdminConfig = {
    adminPort: 0,
    adminUsername: 'operator',
    adminPasswordHash: await argon2.hash('verify-seamless-password'),
    sessionSecret: 'verify-seamless-session-secret-0123456789',
    publicOrigin: 'https://archive.example.test',
    rpId: 'archive.example.test',
    webauthnOrigin: 'https://archive.example.test',
    rpName: 'Cinderella',
  };
  const cfg: Config = {
    botDisplayName: 'Cinderella',
    simplexDbPrefix: './state/simplex/cinderella',
    simplexFilesFolder: './state/files',
    groupName: 'test',
    mediaRoot,
    musicRoot,
    assetRoot: musicRoot,
    avatarPath: join(musicRoot, 'cover.jpg'),
    databaseUrl: 'postgres://x',
    logLevel: 'error',
  } as Config;
  const settings = await SettingsService.load(db, cfg.logLevel);
  const security = await SecurityService.load(db);
  registerNav();
  const app = buildServer({
    db,
    adminCfg,
    cfg,
    settings,
    security,
    mediaRoot,
    plugins: PluginService.withDefaults(db),
    registerViews: registerAdminViews,
  });
  await app.ready();

  const theme = { mode: 'dark' as const, colorAccent: '#e8389f', colorBackground: '#04050d', colorText: '#ffffff' };
  const base = { ...DEFAULT_EMBED_SETTINGS, theme, groupIds: [DEMO] };
  const seam = await createEmbedInstance(db, 'Seamless', { ...base, seamless: true });
  const plain = await createEmbedInstance(db, 'Plain', base);
  const open = await createEmbedInstance(db, 'Everything', { ...base, seamless: true, groupIds: [] });
  const mute = await createEmbedInstance(db, 'Silent', {
    ...base,
    seamless: true,
    media: { ...base.media, voice: false },
  });

  const get = (url: string, headers: Record<string, string> = {}) =>
    app.inject({ method: 'GET', url, headers });
  const framed = (url: string) => get(url, { 'sec-fetch-dest': 'iframe' });
  const body = (html: string): string =>
    html.replace(/<(style|script)\b[\s\S]*?<\/\1>/g, '').replace(/<head>[\s\S]*?<\/head>/, '');
  const stable = (html: string): string => html.replace(/nonce="[^"]*"/g, '').replace(/nonce-[^';]+/g, '');

  console.log('\n2. The setting');
  check('off by default', !normalizeEmbedSettings({}).seamless);

  console.log('\n3. Framed, with the setting on: no chrome of its own');
  const page = (await framed(`/embed/${seam.id}`)).body;
  const seen = body(page);
  for (const [label, needle] of [
    ['title header', 'class="arch"'],
    ['heading', '<h1'],
    ['theme switch', 'theme-toggle'],
    ['footer', 'powered by'],
    ['share bar', 'share-bar'],
    ['card column', 'class="wrap"'],
  ] as const) {
    check(`no ${label}`, !seen.includes(needle));
  }
  check('background is the instance colour', page.includes('--bg:#04050d'));
  check('the controls are there', seen.includes('class="filters"') && seen.includes('>From<input'));
  check('the posts are there, with an avatar', seen.includes('ALPHA picture') && seen.includes('class="ava"'));
  check('the reply says what it answers', seen.includes('↩ Ada: ALPHA the oldest'));
  check('?view=frame gives it without the header', body((await get(`/embed/${seam.id}?view=frame`)).body) === seen);
  check('a filter keeps the view', seen.includes('name="view" value="frame"'));

  console.log('\n3b. Its own typefaces, from its own origin');
  const res = await framed(`/embed/${seam.id}`);
  const teaserRes = await get(`/embed/${seam.id}?view=teaser`);
  for (const [label, r] of [['framed', res], ['teaser', teaserRes]] as const) {
    const urls = [...r.body.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1] ?? '');
    check(
      `${label}: asks for both families, from this origin`,
      urls.join() === '/embed/fonts/source-sans-3.ttf,/embed/fonts/jetbrains-mono.ttf' && r.body.includes('font-display:swap'),
      urls.join(),
    );
    check(`${label}: the policy allows fonts from itself only`, String(r.headers['content-security-policy']).includes("font-src 'self';"));
    check(`${label}: nothing is loaded from elsewhere`, !/fonts\.(googleapis|gstatic)|url\(\s*['"]?https?:/.test(r.body));
  }
  const directRes = await get(`/embed/${seam.id}`);
  check(
    'the standalone page keeps its type',
    !directRes.body.includes('@font-face') && !String(directRes.headers['content-security-policy']).includes('font-src'),
  );
  for (const name of ['source-sans-3.ttf', 'jetbrains-mono.ttf']) {
    const br = await get(`/embed/fonts/${name}`, { 'accept-encoding': 'br, gzip' });
    const plain = await get(`/embed/fonts/${name}`);
    check(
      `${name} is served, compressed when asked`,
      br.statusCode === 200 && br.headers['content-encoding'] === 'br' && br.rawPayload.length < plain.rawPayload.length &&
        brotliDecompressSync(br.rawPayload).equals(plain.rawPayload) && plain.rawPayload.readUInt32BE(0) === 0x00010000,
    );
  }
  check('no other file is reachable', (await get('/embed/fonts/OFL.txt')).statusCode === 404 && (await get('/embed/fonts/..%2F..%2Fpackage.json')).statusCode === 404);

  console.log('\n4. The direct address and a setting-off instance stay as they were');
  const direct = (await get(`/embed/${seam.id}`)).body;
  check('direct: title, intro and theme switch', direct.includes('<h1>') && direct.includes('theme-toggle'));
  const off = stable((await get(`/embed/${plain.id}`)).body);
  check('setting off: framed equals direct', stable((await framed(`/embed/${plain.id}`)).body) === off);
  check(
    'setting off: the teaser and frame parameters change nothing',
    body((await get(`/embed/${plain.id}?view=teaser`)).body) === body(off),
  );
  check('setting off: no avatar route', (await get(`/embed/${plain.id}/avatar`)).statusCode === 404);
  check('setting on: the avatar is served', (await get(`/embed/${seam.id}/avatar`)).statusCode === 200);

  console.log('\n5. The teaser: five posts, no controls');
  const teaser = body((await get(`/embed/${seam.id}?view=teaser&q=BRAVO&page=3`)).body);
  check('five posts', (teaser.match(/<li class="item/g) ?? []).length === 5);
  check(
    'no filter, pager or older-posts button',
    !teaser.includes('class="filters"') && !teaser.includes('class="pager"'),
  );
  const asked = (await get(`/embed/${seam.id}/page?view=teaser&q=BRAVO&dir=older`)).body;
  check('the live requests of a teaser ignore filters too', asked.includes('ALPHA answer'));
  check('newest of the group, visitor filters ignored', teaser.includes('ALPHA answer') && !teaser.includes('BRAVO'));

  console.log('\n6. Group filter and consent hold for every seamless read');
  const reads = async (id: string): Promise<string> => {
    const parts = [
      (await framed(`/embed/${id}`)).body,
      (await get(`/embed/${id}?view=teaser`)).body,
      (await get(`/embed/${id}/page?view=frame`)).body,
    ];
    return parts.join('\n');
  };
  const filtered = await reads(seam.id);
  check('nothing from the other group', !filtered.includes('BRAVO') && !filtered.includes(`msg-${String(foreignSong)}`));
  check('control: the unfiltered instance shows it', (await reads(open.id)).includes('BRAVO'));
  check('nothing from a member who never opted in', !filtered.includes('SILENT') && !filtered.includes(`msg-${String(silent)}`));
  const older = (await get(`/embed/${seam.id}/page?view=frame`)).json<{ html: string }>().html;
  check('older posts come in the seamless form', older.includes('class="ava') && !older.includes('share-bar'));
  const card = (await get(`/embed/${seam.id}/card/${String(picture)}?view=frame`)).json<{ html: string }>().html;
  check('a refreshed card does too', card.includes('class="ava'));
  check('the picture has its size reserved', card.includes('width="40" height="20"') && card.includes('class="zoom fill"') && card.includes('class="sizer" width="40" height="20"'));

  console.log('\n7. A song shows cover, title and player, public only with its post');
  check('cover, title and artist', seen.includes(`media/${String(oldSong)}?part=cover`) && seen.includes('Cover of The Book of Eli by cannatoshi'));
  check('a player', seen.includes(`<audio src="https://archive.example.test/embed/${seam.id}/media/${String(oldSong)}?part=audio"`));
  check('the title line is not repeated', !seen.includes(caption));
  const media = (id: number, part: string, inst = seam.id, headers: Record<string, string> = {}) =>
    get(`/embed/${inst}/media/${String(id)}?part=${part}`, headers);
  const cover = await media(oldSong, 'cover');
  check('cover served', cover.statusCode === 200 && cover.headers['content-type'] === 'image/jpeg');
  const audio = await media(oldSong, 'audio');
  check(
    'audio served without the file tags',
    audio.statusCode === 200 && audio.rawPayload.equals(sound) && !audio.rawPayload.includes('TAGMARKER'),
    `${String(audio.statusCode)} ${String(audio.rawPayload.length)}/${String(sound.length)}`,
  );
  const ranged = await media(oldSong, 'audio', seam.id, { range: 'bytes=0-9' });
  check('a byte range works', ranged.statusCode === 206 && ranged.rawPayload.equals(sound.subarray(0, 10)));
  for (const part of ['cover', 'audio']) {
    check(`foreign group: ${part} 404`, (await media(foreignSong, part)).statusCode === 404);
    check(`  control: unfiltered serves it`, (await media(foreignSong, part, open.id)).statusCode === 200);
    check(`not a song: ${part} 404`, (await media(first, part)).statusCode === 404);
  }
  check('voice switched off: no audio', (await media(oldSong, 'audio', mute.id)).statusCode === 404);
  check('  and no player', !body((await framed(`/embed/${mute.id}`)).body).includes('<audio'));

  console.log('\n7b. "Music" in the kind menu lists song posts only');
  const ids = async (url: string): Promise<number[]> =>
    [...(await get(url)).body.matchAll(/id="msg-(\d+)"/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
  check('the menu offers it', seen.includes('value="music"'));
  const only = await ids(`/embed/${seam.id}?view=frame&type=music`);
  check('songs of the group, nothing else', only.join() === [oldSong, fresh].sort((a, b) => a - b).join(), only.join());
  check('control: unfiltered holds the other group’s song too', (await ids(`/embed/${open.id}?view=frame&type=music`)).includes(foreignSong));
  const texts = await ids(`/embed/${seam.id}?view=frame&type=text`);
  check('"Text" lists no song', texts.length > 0 && !texts.includes(oldSong) && !texts.includes(fresh));
  const polled = (await get(`/embed/${seam.id}/state?type=music`)).json<{ ids: (number | string)[] }>().ids.map(Number);
  check('the live poll agrees', polled.sort((a, b) => a - b).join() === only.join(), polled.join());

  console.log('\n8. A withdrawn consent leaves at once');
  check('the leaver is there first', (await reads(seam.id)).includes(`msg-${String(leaver)}`));
  await recordOptOut(db, LEAVER, '2026-08-20T00:00:00Z');
  check('and then is gone', !(await reads(seam.id)).includes(`msg-${String(leaver)}`));
  await (await ArchiveService.load(db)).save(DEFAULT_ARCHIVE, 'v');
  check('a song withdrawn from publication takes its cover with it', (await media(oldSong, 'cover')).statusCode === 404);
  check('  and its audio', (await media(oldSong, 'audio')).statusCode === 404);
  check('  and "Music" no longer lists it', (await ids(`/embed/${seam.id}?view=frame&type=music`)).length === 0);

  console.log('\n9. Faces: only with a consent that names them (CCB-S6-008)');
  const face = `data:image/jpg;base64,${(await sharp({ create: { width: 300, height: 200, channels: 3, background: '#336699' } }).withMetadata().jpeg().toBuffer()).toString('base64')}`;
  await recordOptIn(db, 'old-member', '2026-07-01T00:00:00Z');
  await recordOptIn(db, 'new-member', '2026-07-01T00:00:00Z');
  await recordOptIn(db, 'far-member', '2026-07-01T00:00:00Z');
  const oldPost = await post(10, 'old-member', 'words from before', 21);
  const newPost = await post(10, 'new-member', 'words with a face', 22);
  const farPost = await post(77, 'far-member', 'another group', 23);
  await grantPictureConsent(db, 'new-member', '2026-08-22T00:00:00Z');
  await grantPictureConsent(db, 'far-member', '2026-08-22T00:00:00Z');
  for (const member of ['old-member', 'new-member', 'far-member']) await noteMemberPicture(db, member, face);
  const stored = await db.query<{ member_id: string; public_id: string; picture: Uint8Array }>('SELECT * FROM member_pictures ORDER BY member_id');
  check('the old consent stores no picture', stored.rows.map((r) => r.member_id).join() === 'far-member,new-member');
  const mine = stored.rows.find((r) => r.member_id === 'new-member');
  const meta = await sharp(Buffer.from(mine?.picture ?? [])).metadata();
  check('kept small, with the metadata gone', meta.width === 96 && meta.height === 96 && meta.exif === undefined && meta.icc === undefined);
  const entry = async (id: number, instance = seam.id): Promise<string> =>
    new RegExp(`<li class="item[^"]*" id="msg-${String(id)}"[\\s\\S]*?</li>`).exec((await framed(`/embed/${instance}`)).body)?.[0] ?? '';
  check('old consent: the letter disc', (await entry(oldPost)).includes('ava-ini'));
  const address = (id: string, instance = seam.id): string => `/embed/${instance}/picture/${id}`;
  check('new consent: the picture, with its space reserved', (await entry(newPost)).includes(`picture/${mine?.public_id ?? ''}" alt="" width="48" height="48"`));
  const served = await get(address(mine?.public_id ?? ''));
  check('served from the stream itself, never cached', served.statusCode === 200 && served.headers['content-type'] === 'image/jpeg' && served.headers['cache-control'] === 'no-store');
  const far = stored.rows.find((r) => r.member_id === 'far-member');
  check('a foreign group: 404 on the filtered instance', (await get(address(far?.public_id ?? ''))).statusCode === 404, String(farPost));
  check('  control: 200 on an instance that shows every group', (await get(address(far?.public_id ?? '', open.id))).statusCode === 200);
  const faceless = await createEmbedInstance(db, 'No faces', { ...base, seamless: true, memberPictures: false });
  check('the setting off: the disc, and the address is 404', (await entry(newPost, faceless.id)).includes('ava-ini') && (await get(address(mine?.public_id ?? '', faceless.id))).statusCode === 404);
  await noteMemberPicture(db, 'new-member', undefined);
  check('a picture removed from the profile is removed here', (await get(address(mine?.public_id ?? ''))).statusCode === 404);
  await noteMemberPicture(db, 'new-member', face);
  const again = (await db.query<{ public_id: string }>(`SELECT public_id FROM member_pictures WHERE member_id = 'new-member'`)).rows[0]?.public_id ?? '';
  await recordOptOut(db, 'new-member', '2026-08-24T00:00:00Z');
  check('after /unpublish the picture address answers 404', (await get(address(again))).statusCode === 404);
  await recordOptIn(db, 'new-member', '2026-08-25T00:00:00Z');
  await noteMemberPicture(db, 'new-member', face);
  check('opting in again brings no picture back by itself', (await db.query(`SELECT 1 FROM member_pictures WHERE member_id = 'new-member'`)).rows.length === 0);

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nPASS' : `\n${String(failures)} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
