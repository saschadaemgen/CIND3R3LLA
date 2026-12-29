/**
 * A stream with one of everything the full view meets (CCB-S6-025), on the REAL server over
 * an in-process Postgres with real files. Shared by `verify-full-view.ts` (routes, no
 * browser), `verify-full-view-browser.ts` (a real browser) and the local preview.
 *
 * Pictures go through the real strip, so "Metadata removed" is decided here the way it is
 * decided in production: by what the public route would serve.
 */

import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import * as argon2 from 'argon2';
import ffmpegPath from 'ffmpeg-static';
import sharp from 'sharp';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { FastifyInstance } from 'fastify';
import type { Queryable } from '../../src/db/pool.js';
import { loadMigrationFiles } from '../../src/db/migrate.js';
import { preApproveConsents } from './pre-approved.js';
import { updateMedia, upsertMessage } from '../../src/db/messages.js';
import { recordOptIn } from '../../src/db/consent.js';
import { grantPictureConsent, noteMemberPicture } from '../../src/db/member-pictures.js';
import { applyReaction, grantReactionConsent } from '../../src/db/reactions.js';
import { insertBotMessage } from '../../src/db/bot-messages.js';
import { stripAndRecord } from '../../src/media/pipeline.js';
import {
  createEmbedInstance,
  DEFAULT_EMBED_SETTINGS,
  type EmbedSettings,
} from '../../src/db/embeds.js';
import { buildServer, registerNav } from '../../src/web/server.js';
import { registerAdminViews } from '../../src/web/views/index.js';
import { SettingsService } from '../../src/settings/service.js';
import { SecurityService } from '../../src/security/settings.js';
import { PluginService } from '../../src/plugins/service.js';
import { ArchiveService, DEFAULT_ARCHIVE } from '../../src/archive/settings.js';
import { InteractionService } from '../../src/interaction/settings.js';
import type { AdminConfig, Config } from '../../src/config.js';
import { setLogLevel } from '../../src/log.js';
import { tempDir } from './temp.js';

const run = promisify(execFile);

export const DEMO = 10;
export const FOREIGN = 4;
export const ADA = 'member-ada-00000000000000';
export const BOB = 'member-bob-00000000000000';
export const SILENT = 'member-never-000000000000';

/** A marker written into a picture's EXIF, to prove what the public file no longer holds. */
export const EXIF_SECRET = 'EXIF-MARKER-do-not-publish';

export interface StageOptions {
  /** The address the browser will use; every address in the markup is built from it. */
  origin?: string;
  /** Real, playable videos (needs ffmpeg; a few seconds). Otherwise a few bytes. */
  realVideo?: boolean;
  /** Videos to use in place of generated ones (`realVideo` is then not needed). */
  videos?: { wide: Buffer; upright: Buffer };
  /** Pictures to use in place of the drawn ones, by name. */
  pictures?: Partial<Record<'portrait' | 'wide' | 'square' | 'animated', Buffer>>;
}

export interface Stage {
  app: FastifyInstance;
  pg: PGlite;
  db: Queryable;
  archive: ArchiveService;
  interaction: InteractionService;
  mediaRoot: string;
  musicRoot: string;
  /** The one track of the library. It is in no playlist until a check puts it in one. */
  trackId: number;
  /** Instances: every group, limited to DEMO, and one in the ordinary look with Download
   * and Share off. */
  open: string;
  limited: string;
  plain: string;
  /** Message ids by name. */
  ids: Record<
    | 'text'
    | 'portrait'
    | 'wide'
    | 'voice'
    | 'file'
    | 'square'
    | 'animated'
    | 'video'
    | 'upright'
    | 'cover'
    | 'silent'
    | 'foreign'
    | 'uncleaned'
    | 'link'
    | 'foreignCover',
    number
  >;
  close(): Promise<void>;
}

function drawn(w: number, h: number, a: string, b: string, label: string): ReturnType<typeof sharp> {
  const r = Math.round(Math.min(w, h) / 3);
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.68}" cy="${h * 0.36}" r="${r}" fill="#fff" fill-opacity=".16"/><circle cx="${w * 0.3}" cy="${h * 0.7}" r="${r * 0.6}" fill="#000" fill-opacity=".2"/><text x="${w / 2}" y="${h / 2}" font-family="sans-serif" font-size="${Math.round(Math.min(w, h) / 9)}" fill="#fff" text-anchor="middle">${label}</text></svg>`,
    ),
  );
}

async function gif(w: number, h: number, n: number): Promise<Buffer> {
  const frames: Buffer[] = [];
  for (let f = 0; f < n; f++) {
    const x = Math.round((w * (f + 0.5)) / n);
    frames.push(
      await sharp(
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#1b2140"/><circle cx="${x}" cy="${h / 2}" r="${h / 5}" fill="#ffd24a"/></svg>`,
        ),
      )
        .removeAlpha()
        .raw()
        .toBuffer(),
    );
  }
  return sharp(Buffer.concat(frames), { raw: { width: w, height: h * n, channels: 3, pageHeight: h } })
    .gif({ delay: Array<number>(n).fill(120), loop: 0 })
    .toBuffer();
}

/** Puts a track in a playlist of an enabled bot: what releases it (CCB-S6-027). */
export async function releaseTrack(db: Queryable, trackId: number): Promise<void> {
  const bot = await db.query<{ id: string }>('SELECT id FROM cinderella_bot_profiles ORDER BY id LIMIT 1');
  let botId = bot.rows[0]?.id;
  if (!botId) {
    const made = await db.query<{ id: string }>(
      `INSERT INTO cinderella_bot_profiles (slug, display_name, enabled) VALUES ('stage', 'Stage', TRUE) RETURNING id`,
    );
    botId = made.rows[0]?.id;
  }
  await db.query('UPDATE cinderella_bot_profiles SET enabled = TRUE WHERE id = $1', [botId]);
  const list = await db.query<{ id: string }>(
    `INSERT INTO cinderella_playlists (name) VALUES ('Stage') ON CONFLICT (name) DO UPDATE SET name = 'Stage' RETURNING id`,
  );
  await db.query('INSERT INTO cinderella_playlist_tracks (playlist_id, track_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [list.rows[0]?.id, trackId]);
  await db.query('INSERT INTO cinderella_playlist_assignments (bot_profile_id, playlist_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [botId, list.rows[0]?.id]);
}

/** A second of real sound, as a voice message is stored. */
async function tone(out: string): Promise<Buffer> {
  await run(ffmpegPath as unknown as string, ['-y', '-nostdin', '-f', 'lavfi', '-i', 'sine=sample_rate=44100:duration=1', '-c:a', 'aac', out], { timeout: 120_000, windowsHide: true });
  return readFileSync(out);
}

export async function film(w: number, h: number, tone: number, out: string, seconds = 6): Promise<Buffer> {
  // The same film every time, so it is made once and kept beside the system's other temporary
  // files. Written under a name of its own first: two checks may want it at once.
  const kept = join(tmpdir(), `cinderella-film-1-${String(w)}x${String(h)}-${String(tone)}-${String(seconds)}.mp4`);
  if (existsSync(kept)) {
    copyFileSync(kept, out);
    return readFileSync(out);
  }
  const binary: unknown = ffmpegPath;
  if (typeof binary !== 'string') throw new Error('ffmpeg-static resolved no binary');
  await run(
    binary,
    [
      '-y', '-nostdin',
      '-f', 'lavfi', '-i', `testsrc2=size=${String(w)}x${String(h)}:rate=30`,
      '-f', 'lavfi', '-i', `sine=frequency=${String(tone)}:sample_rate=44100`,
      '-t', String(seconds), '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-movflags', '+faststart', out,
    ],
    { timeout: 120_000, windowsHide: true },
  );
  const own = `${kept}.${String(process.pid)}`;
  copyFileSync(out, own);
  renameSync(own, kept);
  return readFileSync(out);
}

export async function buildStage(opts: StageOptions = {}): Promise<Stage> {
  setLogLevel('error');
  const origin = opts.origin ?? 'https://archive.example.test';
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const res = await pg.query(text, values ? [...values] : undefined);
      return { rows: res.rows as never[], rowCount: res.affectedRows ?? res.rows.length };
    },
  } as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await preApproveConsents((sql) => pg.exec(sql));

  const mediaRoot = tempDir('cinderella-fullview-media-');
  const musicRoot = tempDir('cinderella-fullview-music-');
  mkdirSync(join(mediaRoot, 'in'), { recursive: true });

  const archive = await ArchiveService.load(db);
  await archive.save(
    {
      ...DEFAULT_ARCHIVE,
      publishBotMessages: true,
      categories: { ...DEFAULT_ARCHIVE.categories, music: true },
    },
    'stage',
  );

  for (const member of [ADA, BOB]) await recordOptIn(db, member, '2026-07-01T00:00:00Z');
  await grantPictureConsent(db, ADA, '2026-07-01T00:00:00Z');
  await grantReactionConsent(db, ADA, '2026-07-01T00:00:00Z');
  await grantReactionConsent(db, BOB, '2026-07-01T00:00:00Z');
  const face = await drawn(96, 96, '#3b82f6', '#22d3ee', 'A').jpeg().toBuffer();
  await noteMemberPicture(db, ADA, `data:image/jpeg;base64,${face.toString('base64')}`);

  const theme: EmbedSettings['theme'] = {
    mode: 'dark',
    colorAccent: '#e8389f',
    colorBackground: '#04050d',
    colorText: '#ffffff',
  };
  const seamless: EmbedSettings = {
    ...DEFAULT_EMBED_SETTINGS,
    seamless: true,
    theme,
    player: { ...DEFAULT_EMBED_SETTINGS.player, showDownload: true },
    share: { enabled: true, alwaysVisible: false, networks: ['x', 'reddit', 'telegram'] },
  };
  const open = await createEmbedInstance(db, 'Open', seamless);
  const limited = await createEmbedInstance(db, 'Limited', { ...seamless, groupIds: [DEMO] });
  const plain = await createEmbedInstance(db, 'Plain', {
    ...DEFAULT_EMBED_SETTINGS,
    player: { ...DEFAULT_EMBED_SETTINGS.player, showDownload: false },
    share: { ...DEFAULT_EMBED_SETTINGS.share, enabled: false },
  });

  let seq = 100;
  let day = 0;
  const thumb = async (w: number, h: number): Promise<string> =>
    `data:image/jpg;base64,${(await drawn(w, h, '#f97316', '#7c2d12', '').jpeg({ quality: 60 }).toBuffer()).toString('base64')}`;
  const post = async (
    groupId: number,
    member: string,
    name: string,
    type: 'text' | 'image' | 'video' | 'voice' | 'file',
    text: string | null,
    file?: { bytes: Buffer; ext: string; mime: string; raw?: Record<string, unknown> },
  ): Promise<number> => {
    seq += 1;
    day += 1;
    const id = await upsertMessage(db, {
      groupId,
      groupMsgId: seq,
      sharedMsgId: null,
      senderMemberId: member,
      senderDisplayName: name,
      sentAt: `2026-08-${String(day).padStart(2, '0')}T12:00:00Z`,
      type,
      textBody: text,
      linksText: null,
      rawJson: file?.raw ?? {},
    });
    if (file) {
      const rel = `in/${String(id)}.${file.ext}`;
      writeFileSync(join(mediaRoot, rel), file.bytes);
      await updateMedia(db, groupId, seq, { mediaPath: rel, mediaMime: file.mime, mediaSize: file.bytes.length });
      await stripAndRecord(db, mediaRoot, id, rel, file.mime);
    }
    return id;
  };
  const wire = (preview: string): Record<string, unknown> => ({
    chatItem: { content: { msgContent: { image: preview } }, file: { fileId: 1 } },
  });

  const portrait =
    opts.pictures?.portrait ??
    (await drawn(1100, 1500, '#7c3aed', '#db2777', 'portrait')
      .withExif({ IFD0: { Copyright: EXIF_SECRET } })
      .jpeg({ quality: 88 })
      .toBuffer());
  const wide = opts.pictures?.wide ?? (await drawn(1600, 700, '#0ea5e9', '#22c55e', 'wide').png().toBuffer());
  const square = opts.pictures?.square ?? (await drawn(600, 600, '#f59e0b', '#ef4444', 'square').jpeg().toBuffer());
  const animated = opts.pictures?.animated ?? (await gif(480, 320, 12));
  const sniff = (b: Buffer): { ext: string; mime: string } =>
    b.subarray(0, 4).toString('latin1') === 'RIFF'
      ? { ext: 'webp', mime: 'image/webp' }
      : b[0] === 0x89
        ? { ext: 'png', mime: 'image/png' }
        : b.subarray(0, 3).toString('latin1') === 'GIF'
          ? { ext: 'gif', mime: 'image/gif' }
          : { ext: 'jpg', mime: 'image/jpeg' };
  const wideFilm = opts.videos?.wide ?? (opts.realVideo ? await film(1280, 720, 440, join(musicRoot, 'wide.mp4')) : await film(320, 180, 440, join(musicRoot, 'wide.mp4'), 1));
  const uprightFilm =
    opts.videos?.upright ?? (opts.realVideo ? await film(720, 1280, 660, join(musicRoot, 'upright.mp4')) : await film(180, 320, 660, join(musicRoot, 'upright.mp4'), 1));

  const ids = {} as Stage['ids'];
  ids.text = await post(DEMO, ADA, 'Ada', 'text', 'Plain words, nothing to open.');
  ids.portrait = await post(DEMO, ADA, 'Ada', 'image', 'A portrait picture, taken on the way up the hill before the weather turned.', { bytes: portrait, ...sniff(portrait) });
  ids.wide = await post(DEMO, BOB, 'Bob', 'image', 'A wide one.', { bytes: wide, ...sniff(wide) });
  ids.voice = await post(DEMO, ADA, 'Ada', 'voice', null, { bytes: await tone(join(musicRoot, 'voice.m4a')), ext: 'm4a', mime: 'audio/mp4' });
  ids.file = await post(DEMO, ADA, 'Ada', 'file', 'A file.', { bytes: Buffer.from('plain text'), ext: 'txt', mime: 'text/plain' });
  ids.square = await post(DEMO, BOB, 'Bob', 'image', 'A small square picture with a text that runs to a second line, so that the information is taller than the picture can carry.', { bytes: square, ...sniff(square) });
  ids.animated = await post(DEMO, ADA, 'Ada', 'image', 'It moves.', { bytes: animated, ...sniff(animated) });
  ids.video = await post(DEMO, ADA, 'Ada', 'video', 'A wide video.', { bytes: wideFilm, ext: 'mp4', mime: 'video/mp4', raw: wire(await thumb(192, 108)) });
  ids.upright = await post(DEMO, BOB, 'Bob', 'video', 'An upright video with sound.', { bytes: uprightFilm, ext: 'mp4', mime: 'video/mp4', raw: wire(await thumb(108, 192)) });

  // Her song, with a cover.
  writeFileSync(join(musicRoot, 'song.mp3'), Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(400, 7)]));
  writeFileSync(join(musicRoot, 'cover.jpg'), await drawn(800, 800, '#111827', '#e8389f', 'cover').jpeg().toBuffer());
  writeFileSync(join(musicRoot, 'avatar.jpg'), await drawn(256, 256, '#e8389f', '#7c3aed', 'C').jpeg().toBuffer());
  const track = await db.query<{ id: string }>(
    `INSERT INTO cinderella_tracks (kind, title, artist, file_path, file_size, mime, cover_path)
     VALUES ('music', 'Midnight Carriage', 'cannatoshi', $1, 404, 'audio/mpeg', $2) RETURNING id`,
    [join(musicRoot, 'song.mp3'), join(musicRoot, 'cover.jpg')],
  );
  const song = async (groupId: number): Promise<number> => {
    seq += 1;
    day += 1;
    return insertBotMessage(db, {
      groupId,
      groupMsgId: seq,
      sharedMsgId: null,
      senderMemberId: 'bot',
      senderDisplayName: 'CIND3R3LLA',
      sentAt: `2026-08-${String(day).padStart(2, '0')}T12:00:00Z`,
      text: 'Midnight Carriage - cannatoshi',
      category: 'music',
      lang: 'en',
      searchBody: 'Midnight Carriage - cannatoshi',
      mentions: [],
      musicTrackId: Number(track.rows[0]?.id),
      rawJson: {},
    });
  };
  ids.cover = await song(DEMO);

  const plainJpeg = await drawn(400, 300, '#334155', '#0f172a', 'other').jpeg().toBuffer();
  ids.silent = await post(DEMO, SILENT, 'Nobody', 'image', 'Never agreed to anything.', { bytes: plainJpeg, ext: 'jpg', mime: 'image/jpeg' });
  ids.foreign = await post(FOREIGN, ADA, 'Ada', 'image', 'In another group.', { bytes: plainJpeg, ext: 'jpg', mime: 'image/jpeg' });
  // The newest picture. Its name is from before D-298, when a file could be served as it came;
  // every served picture is a cleaned copy now.
  ids.uncleaned = await post(DEMO, BOB, 'Bob', 'image', 'Served as it came.', { bytes: plainJpeg, ext: 'jpg', mime: 'image/jpeg' });
  // An outside provider's video: a card of its own, never the full view.
  ids.link = await post(DEMO, ADA, 'Ada', 'text', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await db.query(
    `UPDATE messages SET type = 'link', video_provider = 'youtube', video_id = 'dQw4w9WgXcQ', video_start = 0 WHERE id = $1`,
    [ids.link],
  );

  // Her song in the OTHER group: a cover has no member's file behind it, so the item read's
  // own group limit is the only thing between it and a limited instance.
  ids.foreignCover = await song(FOREIGN);

  for (const [member, reaction] of [[ADA, '❤'], [BOB, '❤'], [BOB, '🚀']] as const) {
    const row = await db.query<{ group_msg_id: string }>('SELECT group_msg_id FROM messages WHERE id = $1', [ids.portrait]);
    await applyReaction(db, {
      groupId: DEMO,
      groupMsgId: Number(row.rows[0]?.group_msg_id),
      memberId: member,
      reaction,
      at: '2026-09-01T00:00:00Z',
      added: true,
    });
  }

  const host = new URL(origin).hostname;
  const adminCfg: AdminConfig = {
    adminPort: 0,
    adminUsername: 'operator',
    adminPasswordHash: await argon2.hash('verify-full-view-password'),
    sessionSecret: 'verify-full-view-session-secret-0123456789',
    publicOrigin: origin,
    rpId: host,
    webauthnOrigin: origin,
    rpName: 'Cinderella',
  };
  const cfg = {
    botDisplayName: 'Cinderella',
    simplexDbPrefix: './state/simplex/cinderella',
    simplexFilesFolder: './state/files',
    groupName: 'test',
    mediaRoot,
    musicRoot,
    assetRoot: musicRoot,
    avatarPath: join(musicRoot, 'avatar.jpg'),
    databaseUrl: 'postgres://x',
    logLevel: 'error',
  } as Config;
  registerNav();
  const interaction = await InteractionService.load(db);
  const app = buildServer({
    interaction,
    db,
    adminCfg,
    cfg,
    settings: await SettingsService.load(db, cfg.logLevel),
    security: await SecurityService.load(db),
    archive,
    mediaRoot,
    plugins: PluginService.withDefaults(db),
    registerViews: registerAdminViews,
  });
  await app.ready();
  return {
    app,
    pg,
    db,
    archive,
    interaction,
    mediaRoot,
    musicRoot,
    trackId: Number(track.rows[0]?.id),
    open: open.id,
    limited: limited.id,
    plain: plain.id,
    ids,
    close: async () => {
      await app.close();
      await pg.close();
    },
  };
}
