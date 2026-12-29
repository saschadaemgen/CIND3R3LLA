/**
 * A linked video plays or says why (CCB-S6-029, D-291), without a browser.
 *
 * The real server over a real stream. What YouTube answers is played by a stand-in with the
 * status codes measured on 2026-12-26. Proven: what each answer means and that no answer is not
 * a "no"; who is asked about and how often; the card with and without a Play, in every view; and
 * which pages name the player's origin.
 *
 * What only a browser can decide, the press above all, is in `verify-stream-browser.ts`.
 *
 *   npx tsx scripts/verify-video-cards.ts
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildStage, SILENT } from './lib/full-view-stage.js';
import { placeHold } from '../src/db/holds.js';
import { stripAndRecord } from '../src/media/pipeline.js';
import { fetchStill } from '../src/media/thumbnail.js';
import { matchVideoUrl } from '../src/media/video.js';
import { renewStills } from '../src/media/video-stills.js';
import { askYouTube, playability, setVideoAsk, type Playable } from '../src/media/video-playable.js';
import { getEmbedInstance, updateEmbedInstance, type EmbedSettings } from '../src/db/embeds.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
// A run that ends before its last line has not passed: with nothing left to wait for, Node ends
// it quietly and with success.
let finished = false;
process.on('exit', () => {
  if (!finished) {
    console.log('\nENDED BEFORE THE LAST CHECK.');
    process.exitCode = 1;
  }
});
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const ALLOWED = 'jNQXAC9IVRw';
const FORBIDDEN = '9kDV4z9cabs';
const REMOVED = 'yZIXLfi8CZQ';
const MUTE = 'zzzzzzzzzzz';
const PLAYER = 'https://www.youtube-nocookie.com';

async function main(): Promise<void> {
  setLogLevel('error');

  console.log('\n1. What YouTube says');
  const status = (code: number): typeof fetch => ((url: string) => {
    seen = url;
    return Promise.resolve(new Response('x', { status: code }));
  }) as unknown as typeof fetch;
  let seen = '';
  const says = async (code: number): Promise<Playable | null> => askYouTube(ALLOWED, status(code));
  check('200: it plays on other sites', (await says(200)) === 'plays');
  check('401: its owner forbids it', (await says(401)) === 'blocked');
  check('403 and 404: private, removed, or never there', (await says(403)) === 'gone' && (await says(404)) === 'gone');
  check('429, 500, 302: it did not say, which is not a no', (await says(429)) === null && (await says(500)) === null && (await says(302)) === null);
  check('nor is a network that fails', (await askYouTube(ALLOWED, (() => Promise.reject(new Error('down'))) as unknown as typeof fetch)) === null);
  check('it is asked on the published address, for that video', seen === `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ALLOWED}`)}`, seen);

  const stage = await buildStage();
  const { app, db, ids } = stage;
  const cols = (await db.query<{ c: string }>(`SELECT string_agg(quote_ident(column_name), ',') AS c FROM information_schema.columns WHERE table_name = 'messages' AND is_generated = 'NEVER' AND is_identity = 'NO' AND column_name NOT IN ('id', 'group_msg_id', 'shared_msg_id', 'video_id', 'sent_at', 'sender_member_id')`)).rows[0]?.c ?? '';
  let n = 9000;
  const post = async (video: string, member: string | null = null): Promise<number> => {
    n += 1;
    const r = await db.query<{ id: string }>(
      `INSERT INTO messages (group_msg_id, video_id, sent_at, sender_member_id, ${cols})
       SELECT $2::bigint, $3, m.sent_at + ($2::bigint)::int * interval '1 second', COALESCE($4, m.sender_member_id), ${cols.split(',').map((c) => `m.${c}`).join(',')} FROM messages m WHERE m.id = $1 RETURNING id`,
      [ids.link, n, video, member],
    );
    return Number(r.rows[0]?.id);
  };
  const get = async (path: string, instance = stage.limited): Promise<string> => (await app.inject({ url: `/embed/${instance}${path}` })).body;
  const card = (body: string, id: number): string => {
    const at = body.indexOf(`id="msg-${String(id)}"`);
    return at < 0 ? '' : body.slice(at, body.indexOf('</li>', at));
  };

  console.log('\n2. Who is asked about, and how often');
  const asked: string[] = [];
  const plays = await post(ALLOWED);
  const forbidden = await post(FORBIDDEN);
  const removed = await post(REMOVED);
  const mute = await post(MUTE);
  await post('hiddenVideo', SILENT);
  await db.query('UPDATE messages SET video_title = $2 WHERE id = $1', [forbidden, 'Dark Jazz']);
  let page = await get('?view=frame');
  check('nothing is asked where nobody has switched the asking on, and every card offers its Play', (await db.query('SELECT 1 FROM video_playability')).rows.length === 0 && card(page, forbidden).includes('class="video-play"'));
  setVideoAsk((id) => {
    asked.push(id);
    return Promise.resolve<Playable | null>(id === FORBIDDEN ? 'blocked' : id === REMOVED ? 'gone' : id === MUTE ? null : 'plays');
  });
  page = await get('?view=frame');
  check('one question for each video in the public stream', [...asked].sort().join() === ['dQw4w9WgXcQ', ALLOWED, FORBIDDEN, REMOVED, MUTE].sort().join(), asked.join());
  check('a video of somebody who agreed to nothing is not asked about', !asked.includes('hiddenVideo'));
  const first = asked.length;
  await Promise.all([get('?view=frame'), get(''), get('/page'), get(`/m/${String(forbidden)}`)]);
  check('and none a second time, not even for the one that gave no answer', asked.length === first, asked.slice(first).join());
  await db.query("UPDATE video_playability SET checked_at = now() - interval '8 days' WHERE video_id = $1", [FORBIDDEN]);
  await get('?view=frame');
  await new Promise((r) => setTimeout(r, 50));
  check('after a week it is asked again', asked.length === first + 1 && asked[first] === FORBIDDEN);
  await db.query('DELETE FROM messages WHERE id = $1', [removed]);
  await db.query('DELETE FROM video_playability WHERE video_id = $1', [ALLOWED]);
  await get('?view=frame');
  check('what was said about a video that no message carries any more is forgotten', (await db.query('SELECT 1 FROM video_playability WHERE video_id = $1', [REMOVED])).rows.length === 0);
  const removed2 = await post(REMOVED);
  let release: (v: Playable | null) => void = () => undefined;
  setVideoAsk((id) => (id === 'slowSlowSlo' ? new Promise((r) => { release = r; }) : Promise.resolve('plays')));
  const slow = await post('slowSlowSlo');
  const t0 = Date.now();
  page = await get('?view=frame');
  const waited = Date.now() - t0;
  check('a page waits for an answer, and not for long', waited >= 1400 && waited < 3500 && card(page, slow).includes('class="video-play"'), String(waited));
  release('blocked');
  await new Promise((r) => setTimeout(r, 50));
  check('the answer that came late is kept for the next one', !card(await get('?view=frame'), slow).includes('video-play"'));
  setVideoAsk((id) => Promise.resolve(id === FORBIDDEN ? 'blocked' : id === REMOVED ? 'gone' : 'plays'));
  await db.query('DELETE FROM video_playability WHERE video_id = $1', [REMOVED]);
  check('CONTROL: the same through its own door', (await playability(db, [{ provider: 'youtube', videoId: FORBIDDEN }])).get(`youtube ${FORBIDDEN}`) === 'blocked');

  console.log('\n3. The card');
  const views: [string, () => Promise<string>][] = [
    ['the framed look', () => get('?view=frame')],
    ['the ordinary look', () => get('')],
    ['loaded later', async () => (JSON.parse(await get('/page?view=frame')) as { html: string }).html],
    ['refreshed in place', async () => `<li id="msg-${String(forbidden)}">${(JSON.parse(await get(`/card/${String(forbidden)}?view=frame`)) as { html: string }).html.replace(/^\s*<li[^>]*>/, '')}`],
  ];
  for (const [name, read] of views) {
    const c = card(await read(), forbidden);
    check(`${name}: no Play, one plain line, and the way there`, c !== '' && !c.includes('video-play') && !c.includes('data-embed') && c.includes('YouTube does not allow this video on other sites.') && !c.includes('Playing loads') && c.includes(`class="video-open" href="https://www.youtube.com/watch?v=${FORBIDDEN}`), c.slice(0, 400));
  }
  page = await get('?view=frame');
  check('one that is gone says that instead', card(page, removed2).includes('This video is private on YouTube or no longer there.') && !card(page, removed2).includes('video-play'));
  check('CONTROL: one that plays has its Play', card(page, plays).includes('class="video-play"') && card(page, plays).includes(`data-embed="${PLAYER}/embed/${ALLOWED}`));
  check('and so has one YouTube said nothing about', card(page, mute).includes('class="video-play"'));
  check('every way there opens a tab that learns nothing of this page', [...page.matchAll(/class="video-(?:open|still)"[^>]*>/g)].every((m) => m[0].includes('target="_blank"') && m[0].includes('rel="nofollow noopener noreferrer"')));
  check('no address of the provider stands where a browser would load it', !/(?:src|srcset|href)="https?:\/\/[^"]*(?:ytimg|youtube-nocookie|ggpht)/.test(page) && !/<link[^>]*(?:youtube|ytimg)/.test(page));

  console.log('\n4. Which page names the player\'s origin');
  const frames = async (path: string, instance = stage.limited): Promise<string> =>
    /frame-src ([^;]+)/.exec(String((await app.inject({ url: `/embed/${instance}${path}` })).headers['content-security-policy']))?.[1] ?? '';
  const set = async (change: (s: EmbedSettings) => EmbedSettings): Promise<void> => {
    const i = await getEmbedInstance(db, stage.limited);
    if (i) await updateEmbedInstance(db, stage.limited, i.name, change(i.settings));
  };
  const nothing = '?view=frame&q=portrait';
  check('CONTROL: this response holds no video link', !(await get(nothing)).includes('video-card"'));
  check('a stream page does, with or without one in its first response', (await frames(nothing)) === `'self' ${PLAYER}` && (await frames('?q=portrait')) === `'self' ${PLAYER}` && (await frames('?view=teaser')) === `'self' ${PLAYER}`, await frames(nothing));
  check('a single post does only when it is one', (await frames(`/m/${String(plays)}`)) === `'self' ${PLAYER}` && (await frames(`/m/${String(ids.portrait)}`)) === "'self'", `${await frames(`/m/${String(ids.portrait)}`)}`);
  check('the channel block, which does not grow, keeps the narrow rule', (await frames('/channels')) === "'self'", await frames('/channels'));
  await set((s) => ({ ...s, video: { ...s.video, embed: false } }));
  check('with embedding switched off no page does, and there is no card', (await frames('?view=frame')) === "'self'" && !(await get('?view=frame')).includes('class="video-card'));
  await set((s) => ({ ...s, video: { ...s.video, embed: true }, media: { ...s.media, link: false } }));
  check('nor where links are not shown at all', (await frames('?view=frame')) === "'self'");

  console.log('\n5. The stills (CCB-S6-055)');
  await set((s) => ({ ...s, media: { ...s.media, link: true } }));
  const jpeg = async (w: number, h: number): Promise<Buffer> => sharp({ create: { width: w, height: h, channels: 3, background: '#345' } }).jpeg().toBuffer();
  const [max, sd, hq, grey, odd] = await Promise.all([jpeg(1280, 720), jpeg(640, 480), jpeg(480, 360), jpeg(120, 90), jpeg(1000, 700)]);
  let named: string[] = [];
  /** What the provider has: status and picture for each of the three names, or a dead network. */
  const provider = (has: Record<string, [number, Buffer]> | null): typeof fetch => ((url: string) => {
    named.push(url);
    if (has === null) return Promise.reject(new Error('down'));
    const [status, body] = has[url.split('/').pop() ?? ''] ?? [404, grey];
    return Promise.resolve(new Response(new Uint8Array(body), { status, headers: { 'content-type': 'image/jpeg' } }));
  }) as unknown as typeof fetch;
  const stills = matchVideoUrl(`https://youtu.be/${ALLOWED}`)?.stills ?? [];
  check('the largest first: maxres, sd, hq', stills.map((x) => `${x.url.split('/').pop() ?? ''} ${String(x.width)}x${String(x.height)}`).join() === 'maxresdefault.jpg 1280x720,sddefault.jpg 640x480,hqdefault.jpg 480x360');
  const width = async (has: Record<string, [number, Buffer]> | null): Promise<string> => {
    const r = await fetchStill(stills, provider(has));
    return r.kind === 'got' ? String(r.width) : r.kind;
  };
  check('the large one when there is one', (await width({ 'maxresdefault.jpg': [200, max] })) === '1280');
  check('the grey placeholder of a missing one is not taken for it', (await width({ 'sddefault.jpg': [200, sd] })) === '640');
  check('nor a picture of another size, however it is answered', (await width({ 'maxresdefault.jpg': [200, odd], 'sddefault.jpg': [200, odd], 'hqdefault.jpg': [200, hq] })) === '480');
  check('none at all is "none"', (await width({})) === 'none');
  check('a network that fails is "unreachable", and no smaller one is settled for', (await width(null)) === 'unreachable' && (await width({ 'maxresdefault.jpg': [503, grey], 'hqdefault.jpg': [200, hq] })) === 'unreachable');

  // Videos with a small still of their own, in public and not, held and free.
  const small = async (video: string, member: string | null = null): Promise<number> => {
    const id = await post(video, member);
    const rel = `in/thumb-${String(id)}.jpg`;
    writeFileSync(join(stage.mediaRoot, rel), await jpeg(320, 180));
    await db.query('UPDATE messages SET media_path = $2, media_mime = \'image/jpeg\', media_width = NULL, media_height = NULL WHERE id = $1', [id, rel]);
    await stripAndRecord(db, stage.mediaRoot, id, rel, 'image/jpeg');
    return id;
  };
  await db.query('UPDATE messages SET media_width = 1 WHERE video_id IS NOT NULL');
  const free = await small('AAAAAAAAAA1');
  const held = await small('AAAAAAAAAA2');
  const hidden = await small('AAAAAAAAAA3', 'member-never-000000000000');
  await placeHold(db, held, 'report', null);
  const sized = async (id: number): Promise<string> => String((await db.query<{ w: number | null }>('SELECT media_width AS w FROM messages WHERE id = $1', [id])).rows[0]?.w ?? 'none');
  check('a card with a small still says so', card(await get('?view=frame&look=new'), free).includes('small-still'));
  check('  and the rows keep their card as it was', card(await get('?view=frame'), free).includes('class="video-card"'));
  named = [];
  await renewStills(db, stage.mediaRoot, { fetchImpl: provider(null), pauseMs: 0 });
  check('nobody answers: it is left for the next round', (await sized(free)) === 'none');
  named = [];
  const done = await renewStills(db, stage.mediaRoot, { fetchImpl: provider({ 'maxresdefault.jpg': [200, max] }), pauseMs: 0 });
  check('the public one gets the large still, once', done.renewed === 1 && (await sized(free)) === '1280', JSON.stringify(done));
  check('a held one is not touched, and an unpublished one is not even named', (await sized(held)) === 'none' && (await sized(hidden)) === 'none' && named.every((u) => u.includes('AAAAAAAAAA1')), named.join());
  check('and its card is not small any more', card(await get('?view=frame&look=new'), free).includes('class="video-card"'));
  const served = await app.inject({ url: `/embed/${stage.limited}/media/${String(free)}` });
  check('what the stream serves is the large one', (await sharp(served.rawPayload).metadata()).width === 1280, String(served.statusCode));
  named = [];
  await renewStills(db, stage.mediaRoot, { fetchImpl: provider({ 'maxresdefault.jpg': [200, max] }), pauseMs: 0 });
  check('and it is not named about again', named.length === 0, named.join());

  setVideoAsk(null);
  await stage.close();
  finished = true;
  console.log(failures === 0 ? '\nAll video card checks passed.' : `\n${String(failures)} CHECK(S) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
