/**
 * Animated GIFs stay animated in the stream (CCB-S6-012, D-277).
 *
 * The stripper on real animations carrying comments, XMP, EXIF and trailing bytes, the limits,
 * and the real routes over PGlite: the still behind the post's gate, the Play control, the
 * too-large label. That it moves, waits off screen and holds for reduced motion is seen only in
 * a browser.
 *
 *   npx tsx scripts/verify-gifs.ts
 */

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { updateMedia, upsertMessage } from '../src/db/messages.js';
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';
import { buildServer, registerNav } from '../src/web/server.js';
import { registerAdminViews } from '../src/web/views/index.js';
import { SettingsService } from '../src/settings/service.js';
import { SecurityService } from '../src/security/settings.js';
import { PluginService } from '../src/plugins/service.js';
import { ensureDerivative } from '../src/media/pipeline.js';
import { ANIMATION_LIMITS, animationOf, stripAnimation, tooLargeToPlay } from '../src/media/animation.js';
import { GIF_WORDS } from '../src/web/front/gifs.js';
import type { Config } from '../src/config.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

/** Frames of a moving bar, so no two are alike. */
async function animation(format: 'gif' | 'webp', width: number, height: number, frames: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * frames * 3, 40);
  for (let f = 0; f < frames; f++) {
    for (let y = 0; y < height; y++) {
      const x = Math.floor((f * width) / frames);
      raw.fill(230, (f * height + y) * width * 3 + x * 3, (f * height + y) * width * 3 + Math.min(width, x + 8) * 3);
    }
  }
  const image = sharp(raw, { raw: { width, height: height * frames, channels: 3, pageHeight: height } });
  const delay = Array.from({ length: frames }, (_, i) => 50 + i * 10);
  return format === 'gif'
    ? await image.gif({ delay, loop: 3 }).toBuffer()
    : await image.webp({ delay, loop: 3 }).toBuffer();
}

const SECRET = 'SECRET-LOCATION';

/** A comment, an XMP block, a private application block and bytes after the end. */
function dirtyGif(clean: Buffer): Buffer {
  const at = 13 + (clean[10]! & 0x80 ? 3 * 2 ** ((clean[10]! & 7) + 1) : 0);
  const sub = (s: string): Buffer => Buffer.concat([Buffer.from([s.length]), Buffer.from(s), Buffer.from([0])]);
  const app = (name: string): Buffer => Buffer.concat([Buffer.from([0x21, 0xff, 11]), Buffer.from(name), sub(SECRET)]);
  return Buffer.concat([
    clean.subarray(0, at),
    Buffer.from([0x21, 0xfe]), sub(SECRET),
    app('XMP DataXMP'),
    app('NETSCAPE2.1'),
    clean.subarray(at),
    Buffer.from(SECRET),
  ]);
}

const loopAndDelays = async (b: Buffer): Promise<string> => {
  const m = await sharp(b, { animated: true }).metadata();
  return `${m.pages} frames, loop ${m.loop}, ${m.delay?.join('/')}`;
};

async function main(): Promise<void> {
  setLogLevel('error');
  const root = mkdtempSync(join(tmpdir(), 'cinderella-gifs-'));

  console.log('\n1. The published copy: every frame and its timing, nothing else');
  const clean = await animation('gif', 120, 80, 6);
  const dirty = dirtyGif(clean);
  check('the test file carries the hidden text and still plays', dirty.includes(SECRET) && (await loopAndDelays(dirty)) === (await loopAndDelays(clean)));
  const gif = stripAnimation(dirty);
  check('GIF: same frames, delays and loop count', !!gif && (await loopAndDelays(gif.out)) === (await loopAndDelays(clean)), gif ? await loopAndDelays(gif.out) : 'null');
  check('GIF: comment, XMP, application data and trailing bytes are gone', !!gif && !gif.out.includes(SECRET) && !gif.out.includes('XMP Data'));
  check('GIF: the frames are the same pixels', !!gif && (await sharp(gif.out, { animated: true }).raw().toBuffer()).equals(await sharp(clean, { animated: true }).raw().toBuffer()));
  const webpSource = await sharp(await animation('webp', 120, 80, 5), { animated: true })
    .withExif({ IFD0: { Copyright: SECRET } })
    .withXmp(`<x:xmpmeta xmlns:x="adobe:ns:meta/">${SECRET}</x:xmpmeta>`)
    .webp({ lossless: true })
    .toBuffer();
  check('the WebP test file carries EXIF and XMP', webpSource.includes(SECRET) && (await sharp(webpSource).metadata()).pages === 5);
  const webp = stripAnimation(webpSource);
  check('WebP: same frames, delays and loop count', !!webp && (await loopAndDelays(webp.out)) === (await loopAndDelays(webpSource)));
  check('WebP: no EXIF, XMP or profile', !!webp && !webp.out.includes(SECRET) && !webp.out.includes('EXIF') && !webp.out.includes('XMP ') && !webp.out.includes('ICCP'));
  check('a single-frame GIF is not an animation', stripAnimation(await animation('gif', 40, 40, 1)) === null);
  check('a cut-off GIF is not passed through', animationOf(clean.subarray(0, clean.length - 40)) === null);

  console.log('\n2. The limits');
  const a = { kind: 'gif' as const, frames: 10, width: 640, height: 480 };
  check('an ordinary GIF plays', !tooLargeToPlay(a, 1_000_000));
  check('too many bytes', tooLargeToPlay(a, ANIMATION_LIMITS.bytes + 1));
  check('too many frames', tooLargeToPlay({ ...a, frames: ANIMATION_LIMITS.frames + 1 }, 1));
  check('too many pixels', tooLargeToPlay({ ...a, width: 1001, height: 1000 }, 1));

  console.log('\n3. In the stream');
  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await recordOptIn(db, 'm', '2026-07-01T00:00:00Z');
  await recordOptIn(db, 'leaver', '2026-07-01T00:00:00Z');
  mkdirSync(join(root, 'in'));
  let seq = 0;
  const post = async (bytes: Buffer, member = 'm'): Promise<number> => {
    seq += 1;
    const id = await upsertMessage(db, {
      groupId: 1, groupMsgId: seq, sharedMsgId: null, senderMemberId: member, senderDisplayName: 'Ada',
      sentAt: new Date(Date.parse('2026-08-01T00:00:00Z') + seq * 60_000).toISOString(), type: 'image', textBody: null, linksText: null,
      rawJson: { chatItem: { content: { msgContent: { type: 'image' } }, file: { fileName: 'IMG.gif' } } },
    });
    writeFileSync(join(root, 'in', `${id}.gif`), bytes);
    await updateMedia(db, 1, seq, { mediaPath: `in/${id}.gif`, mediaMime: 'image/gif', mediaSize: bytes.length });
    await ensureDerivative(db, root, id, `in/${id}.gif`, 'image/gif');
    return id;
  };
  const small = await post(dirty);
  const large = await post(await animation('gif', 1100, 1000, 3));
  const still = await post(await animation('gif', 100, 100, 1));
  const gone = await post(clean, 'leaver');

  const cfg = { botDisplayName: 'Cinderella', simplexDbPrefix: './x', simplexFilesFolder: './x', groupName: 't', mediaRoot: root, musicRoot: root, assetRoot: root, avatarPath: '', databaseUrl: 'postgres://x', logLevel: 'error' } as Config;
  registerNav();
  const app = buildServer({ db, adminCfg: { adminPort: 0, adminUsername: 'operator', adminPasswordHash: 'x', sessionSecret: 'verify-gifs-session-secret-0123456789', publicOrigin: 'https://archive.example.test', rpId: 'archive.example.test', webauthnOrigin: 'https://archive.example.test', rpName: 'C' }, cfg, settings: await SettingsService.load(db, 'error'), security: await SecurityService.load(db), mediaRoot: root, plugins: PluginService.withDefaults(db), registerViews: registerAdminViews });
  await app.ready();
  const seam = await createEmbedInstance(db, 'S', { ...DEFAULT_EMBED_SETTINGS, seamless: true, groupIds: [1] });
  const noDl = await createEmbedInstance(db, 'N', { ...DEFAULT_EMBED_SETTINGS, player: { showDownload: false } });
  const other = await createEmbedInstance(db, 'O', { ...DEFAULT_EMBED_SETTINGS, groupIds: [2] });
  const get = (url: string) => app.inject({ method: 'GET', url });

  const derived = readFileSync(join(root, 'derived', 'in', `${small}.gif`));
  check('captured through the pipeline: all frames, no hidden text', animationOf(derived)?.frames === 6 && !derived.includes(SECRET));

  for (const [look, url] of [['framed', `/embed/${seam.id}?view=frame`], ['teaser', `/embed/${seam.id}?view=teaser`], ['standalone', `/embed/${noDl.id}`], ['single post', `/embed/${noDl.id}/m/${small}`]] as const) {
    const html = (await get(url)).body;
    check(`${look}: the still, the animation beside it, a Play control, the script`, html.includes(`media/${small}?part=still`) && new RegExp(`data-anim="[^"]*/media/${small}"`).test(html) && html.includes('class="gif-play"') && html.includes("querySelectorAll('img[data-anim]')"));
  }
  const card = async (instance: string, id: number, query = ''): Promise<string> => ((await get(`/embed/${instance}/card/${id}${query}`)).json() as { html: string }).html;
  const big = await card(seam.id, large, '?view=frame');
  check('too large: first frame, the label and the link, nothing that plays', big.includes(GIF_WORDS.en.large) && big.includes(GIF_WORDS.en.open) && big.includes(`media/${large}?part=still`) && !big.includes('data-anim'));
  const bigNoDl = await card(noDl.id, large);
  check('too large without downloads: the label, no link to the file', bigNoDl.includes(GIF_WORDS.en.large) && !bigNoDl.includes(GIF_WORDS.en.open) && !new RegExp(`href="[^"]*/media/${large}"`).test(bigNoDl));
  check('German words with lang=de', (await card(seam.id, large, '?view=frame&lang=de')).includes(GIF_WORDS.de.large));
  const plain = await card(seam.id, still, '?view=frame');
  check('a still GIF is an ordinary picture', !plain.includes('part=still') && !plain.includes('gif-play'));

  console.log('\n4. The same gate as every picture');
  const first = await get(`/embed/${seam.id}/media/${small}?part=still`);
  const meta = await sharp(first.rawPayload).metadata();
  check('the still is one frame, a PNG, not cached', first.statusCode === 200 && meta.format === 'png' && (meta.pages ?? 1) === 1 && first.headers['cache-control'] === 'no-store');
  check('the file served is the animation', animationOf((await get(`/embed/${seam.id}/media/${small}`)).rawPayload)?.frames === 6);
  check('another group\'s stream: 404 for both', (await get(`/embed/${other.id}/media/${small}?part=still`)).statusCode === 404 && (await get(`/embed/${other.id}/media/${small}`)).statusCode === 404);
  check('published before withdrawal', (await get(`/embed/${seam.id}/media/${gone}?part=still`)).statusCode === 200);
  await recordOptOut(db, 'leaver', new Date().toISOString());
  check('withdrawn: the still and the file are 404', (await get(`/embed/${seam.id}/media/${gone}?part=still`)).statusCode === 404 && (await get(`/embed/${seam.id}/media/${gone}`)).statusCode === 404);

  await app.close();
  await pg.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
