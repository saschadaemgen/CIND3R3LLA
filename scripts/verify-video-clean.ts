/**
 * A published video is a cleaned copy (D-288).
 *
 * A real video is made with a place written into it in every spot this repository knows of:
 * container tags, a `uuid` box, the free space, a track of its own, chapters, and messages
 * inside the picture stream, where some dash cameras put coordinates. Then the real capture
 * path, the real public route and the real migration are driven over it.
 *
 * What is proven beside "it is gone": the picture and the sound are the same, frame for frame
 * and packet for packet, the video stands the right way up, the member's original is
 * untouched, and a video that cannot be cleaned is withheld and not served as it came.
 *
 * It cannot see a spot nobody has thought of. The reader it relies on states what a clean
 * file may contain and reports everything else, which is the best answer to that there is.
 *
 *   npx tsx scripts/verify-video-clean.ts
 */

import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, utimesSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { buildStage } from './lib/full-view-stage.js';
import { cleanVideo, isCleanableVideo, sweepCleanScratch, videoTraces } from '../src/media/video-clean.js';
import { checkPublishedMedia, ensureDerivative, stripAndRecord } from '../src/media/pipeline.js';
import { recentMediaFailures } from '../src/media/failures.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { viewToken } from '../src/web/front/full-view.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const run = promisify(execFile);
const ff = async (args: string[]): Promise<string> =>
  (await run(ffmpegPath as unknown as string, ['-y', '-nostdin', '-v', 'error', ...args], { maxBuffer: 32 * 1024 * 1024, windowsHide: true })).stdout;
/** What stands where in these files. Every one of them must be gone. */
const PLACE = 'PLACE48.137N11.575E';

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'cinderella-vclean-'));
  const at = (n: string): string => join(dir, n);

  console.log('\n1. A video with a place in seven spots');
  writeFileSync(at('chapters.txt'), `;FFMETADATA1\ntitle=${PLACE}\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=500\ntitle=${PLACE}\n`);
  writeFileSync(at('track.srt'), `1\n00:00:00,000 --> 00:00:00,900\n${PLACE}\n`);
  await ff([
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-f', 'lavfi', '-i', 'sine=sample_rate=44100', '-i', at('track.srt'), '-i', at('chapters.txt'),
    '-map', '0:v', '-map', '1:a', '-map', '2:s', '-map_metadata', '3', '-t', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-c:s', 'mov_text', '-movflags', 'use_metadata_tags',
    '-bsf:v', `h264_metadata=sei_user_data=086f3693b7b34f2c965321492feee5b8+${PLACE}`,
    '-metadata', `location=${PLACE}`, '-metadata', 'com.apple.quicktime.make=Apple', '-metadata', 'creation_time=2026-08-01T10:00:00Z', at('plain.mp4'),
  ]);
  // The turn a phone writes instead of turning the picture.
  await ff(['-display_rotation', '90', '-i', at('plain.mp4'), '-map', '0', '-c', 'copy', '-metadata', 'creation_time=2026-08-01T10:00:00Z', '-movflags', 'use_metadata_tags', at('turned.mp4')]);
  const box = (type: string, body: string): Buffer => {
    const b = Buffer.alloc(8 + body.length);
    b.writeUInt32BE(b.length, 0);
    b.write(type, 4, 'latin1');
    b.write(body, 8, 'latin1');
    return b;
  };
  const source = Buffer.concat([readFileSync(at('turned.mp4')), box('uuid', `0123456789abcdef${PLACE}`), box('free', PLACE)]);
  writeFileSync(at('source.mp4'), source);
  const before = await videoTraces(at('source.mp4'));
  for (const spot of ['the tag location', 'the tag title', 'a date', 'a udta box', 'a uuid box', 'something in the free space', 'a message inside the picture stream', 'chapters'])
    check(`CONTROL: the reader finds ${spot} in the original`, before.includes(spot), before.join(' | '));
  check('CONTROL: and the track beside picture and sound', before.some((t) => t.endsWith('track')), before.join(' | '));

  await cleanVideo(source, 'video/mp4', at('clean.mp4'));
  const clean = readFileSync(at('clean.mp4'));
  check('the copy holds none of them', (await videoTraces(at('clean.mp4'))).length === 0, (await videoTraces(at('clean.mp4'))).join(' | '));
  for (const secret of [PLACE, 'Apple', 'x264', '2026-08-01', 'creation_time'])
    check(`nor ${JSON.stringify(secret)} anywhere in its bytes`, !clean.includes(Buffer.from(secret)) && !clean.includes(Buffer.from(secret, 'utf16le')));
  check('CONTROL: the original holds the place many times over', source.toString('latin1').split(PLACE).length > 6, String(source.toString('latin1').split(PLACE).length - 1));

  console.log('\n2. The same picture, the same sound, the right way up');
  const pictures = async (f: string): Promise<string> => (await ff(['-i', f, '-map', '0:v:0', '-f', 'framemd5', '-'])).split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').at(-1)?.trim()).join();
  const sound = async (f: string): Promise<string> => (await ff(['-i', f, '-map', '0:a:0', '-c', 'copy', '-f', 'framemd5', '-'])).split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').at(-1)?.trim()).join();
  const [p0, p1, s0, s1] = await Promise.all([pictures(at('source.mp4')), pictures(at('clean.mp4')), sound(at('source.mp4')), sound(at('clean.mp4'))]);
  check('every frame decodes to the same picture', p0 === p1 && p0.split(',').length === 25, `${String(p0.split(',').length)} / ${String(p1.split(',').length)}`);
  check('every sound packet is the same', s0 === s1 && s0.length > 100);
  const shape = async (f: string): Promise<string> => run(ffmpegPath as unknown as string, ['-hide_banner', '-nostdin', '-i', f]).then(() => '', (e: { stderr: string }) => /rotation of -?\d+/.exec(e.stderr)?.[0] ?? 'none');
  check('the turn is kept', (await shape(at('clean.mp4'))) === (await shape(at('source.mp4'))) && (await shape(at('clean.mp4'))) !== 'none', await shape(at('clean.mp4')));
  check('it starts to play before it is loaded whole', clean.indexOf('moov') < clean.indexOf('mdat'));

  console.log('\n3. The other kinds of video');
  await Promise.all([
    ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10', '-t', '1', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=none', '-tag:v', 'hvc1', '-c:a', 'aac', '-metadata', `title=${PLACE}`, at('h.mov')]),
    ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10', '-t', '1', '-c:v', 'libvpx', '-deadline', 'realtime', '-metadata', `title=${PLACE}`, at('w.webm')]),
    ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10', '-t', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-metadata', `title=${PLACE}`, at('k.mkv')]),
  ]);
  check('CONTROL: an HEVC video keeps messages in its configuration too', (await videoTraces(at('h.mov'))).includes('a message in the picture configuration'), (await videoTraces(at('h.mov'))).join(' | '));
  for (const [file, mime] of [['h.mov', 'video/quicktime'], ['w.webm', 'video/webm'], ['k.mkv', 'video/x-matroska']] as const) {
    await cleanVideo(readFileSync(at(file)), mime, at(`out-${file}`));
    const out = readFileSync(at(`out-${file}`));
    check(`${mime}: clean, and the same picture`, !out.includes(Buffer.from(PLACE)) && !out.includes(Buffer.from('x265')) && (await pictures(at(file))) === (await pictures(at(`out-${file}`))));
  }
  check('a voice message or a document is still reported as not cleanable', !isCleanableVideo('audio/mp4') && !isCleanableVideo('application/pdf') && !isCleanableVideo(null));
  let refused = '';
  await cleanVideo(Buffer.from('this is no video'), 'video/mp4', at('bad.mp4')).catch((e: unknown) => (refused = String(e)));
  check('what is no video is refused, and leaves no file', refused !== '' && !existsSync(at('bad.mp4')));
  check('the reason names no file', !refused.includes(dir) && !refused.includes('cinderella-clean'), refused);
  const scratch = (): string[] => readdirSync(tmpdir()).filter((n) => n.startsWith('cinderella-clean-'));
  check('no plain copy of an original is left behind', scratch().length === 0, scratch().join());
  const stale = join(tmpdir(), 'cinderella-clean-stale-check');
  mkdirSync(stale, { recursive: true });
  utimesSync(stale, new Date(0), new Date(0));
  check('and one a crash left is removed at the next boot', (await sweepCleanScratch()) >= 1 && !existsSync(stale));

  console.log('\n4. Captured, published, served');
  const stage = await buildStage({ videos: { wide: source, upright: source } });
  const { app, db, ids, mediaRoot } = stage;
  const row = async (id: number) => (await db.query<{ media_path: string; media_derived_path: string | null; media_strip_skipped: string | null }>('SELECT media_path, media_derived_path, media_strip_skipped FROM messages WHERE id = $1', [id])).rows[0]!;
  const media = `/embed/${stage.open}/media/${String(ids.video)}`;
  const captured = await row(ids.video);
  check('capture makes the copy, and the mark "no stripper" is gone', captured.media_derived_path !== null && captured.media_strip_skipped === null);
  let served = await app.inject({ method: 'GET', url: media });
  check('the public file is the copy', served.statusCode === 200 && served.headers['content-type'] === 'video/mp4' && !served.rawPayload.includes(Buffer.from(PLACE)) && served.rawPayload.length > 1000);
  const part = await app.inject({ method: 'GET', url: media, headers: { range: 'bytes=0-99' } });
  check('in pieces too, which every player asks for', part.statusCode === 206 && part.rawPayload.length === 100 && part.rawPayload.equals(served.rawPayload.subarray(0, 100)));
  check('the member\'s original is untouched', readFileSync(join(mediaRoot, captured.media_path)).includes(Buffer.from(PLACE)));
  const item = async (): Promise<{ cleaned: boolean }> => (await app.inject({ method: 'GET', url: `/embed/${stage.open}/view/${viewToken(ids.video)}` })).json();
  check('the full view may now say "Metadata removed" on it', (await item()).cleaned === true);

  console.log('\n5. Videos published before this');
  const mark = 'no stripper for this format on this instance';
  const asBefore = async (id: number): Promise<void> => void (await db.query('UPDATE messages SET media_derived_path = NULL, media_strip_skipped = $2 WHERE id = $1', [id, mark]));
  await asBefore(ids.video);
  await db.query('UPDATE messages SET media_strip_skipped = $2 WHERE id = $1', [ids.voice, mark]);
  served = await app.inject({ method: 'GET', url: media });
  check('CONTROL: as it was, the original went out', served.rawPayload.includes(Buffer.from(PLACE)) && (await item()).cleaned === false);
  const migration = (await loadMigrationFiles()).find((m) => m.sql.includes('A published video is a cleaned copy'));
  await stage.pg.exec(migration?.sql ?? 'SELECT 1/0');
  check('the migration takes the mark from the video', (await row(ids.video)).media_strip_skipped === null);
  check('and leaves it on the voice message', (await row(ids.voice)).media_strip_skipped === mark);
  const many = await Promise.all(Array.from({ length: 5 }, () => app.inject({ method: 'GET', url: media, headers: { range: 'bytes=0-999' } })));
  check('asked for at once by five, before the boot has got to it: the copy, five times', many.every((r) => r.statusCode === 206 && !r.rawPayload.includes(Buffer.from(PLACE))) && new Set(many.map((r) => r.rawPayload.toString('hex'))).size === 1, many.map((r) => r.statusCode).join());
  await db.query('UPDATE messages SET media_derived_path = NULL WHERE id = $1', [ids.video]);
  const jobs = [ensureDerivative(db, mediaRoot, ids.video, captured.media_path, 'video/mp4'), ensureDerivative(db, mediaRoot, ids.video, captured.media_path, 'video/mp4')];
  check('and it is made once, not five times', jobs[0] === jobs[1]);
  await Promise.all(jobs);
  await asBefore(ids.video);
  await asBefore(ids.upright);
  await stage.pg.exec(migration?.sql ?? '');
  const boot = await checkPublishedMedia(db, mediaRoot);
  check('the boot cleans every one that is left', boot.healed >= 2 && (await row(ids.video)).media_derived_path !== null && (await row(ids.upright)).media_derived_path !== null, JSON.stringify(boot));

  console.log('\n6. One that cannot be cleaned');
  writeFileSync(join(mediaRoot, captured.media_path), Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.from(PLACE)]));
  await db.query('UPDATE messages SET media_derived_path = NULL WHERE id = $1', [ids.video]);
  const out = await stripAndRecord(db, mediaRoot, ids.video, captured.media_path, 'video/mp4');
  served = await app.inject({ method: 'GET', url: media });
  check('it is withheld, never served as it came', !out.stripped && out.skipped === null && served.statusCode === 404, String(served.statusCode));
  check('and reported to the operator', recentMediaFailures().some((f) => f.messageId === ids.video && f.reason === 'strip-failed'));

  await stage.close();
  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${String(failures)} CHECK(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
