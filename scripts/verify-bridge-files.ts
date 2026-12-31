/**
 * Her files are out of the core's reach, and a channel post arrives whole (CCB-S6-072, D-343).
 *
 * The core here is a small stand-in that does what the real one was MEASURED to do on throwaway
 * profiles (core 7.2.0): it remembers the path it was given for a file, removes the file at that
 * path when the message is deleted from its database, refuses a message that is too large, and an
 * edit replaces the whole content, so an edit of type "text" leaves a picture without its picture.
 *
 *   npx tsx scripts/verify-bridge-files.ts
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { T } from '@simplex-chat/types';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { Outbox } from '../src/bot/outbox.js';
import { moveOriginals, originalsAreSafe } from '../src/bot/originals.js';
import { sdkBridgePort } from '../src/bot/bridge-port.js';
import { sdkMusicPort } from '../src/bot/music-port.js';
import { sdkRecitalPort } from '../src/bot/recital-port.js';
import { MultiProfileRuntime } from '../src/bot/runtime/core.js';
import { parseChannelPost } from '../src/bot/parse.js';
import { ffmpegBinary } from '../src/media/ffmpeg.js';
import { NEW_PAIRING } from '../src/plugins/channel-bridge/cadence.js';
import {
  bringNow,
  intakeChannelEdit,
  intakeChannelPost,
  propagateForPost,
  runBridgeTick,
  type BridgeDeps,
} from '../src/plugins/channel-bridge/service.js';
import { bridgeForwardLog, endCutOffFetches, insertBridgeMapping, whyWithoutFile } from '../src/plugins/channel-bridge/store.js';
import { setLogLevel } from '../src/log.js';
import { tempDir } from './lib/temp.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${ok || !detail ? '' : `: ${detail}`}`);
}

const root = tempDir('cinderella-bridge-files-');
const dirs = { outbox: join(root, 'outbox'), bridge: join(root, 'bridge'), music: join(root, 'music'), core: join(root, 'files') };
for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });

/* ── a core that remembers paths ──────────────────────────────────────────── */

interface Held {
  itemId: number;
  content: Record<string, unknown> & { type: string; text: string };
  path: string | null;
}
const held: Held[] = [];
let refuse: ((content: Held['content']) => boolean) | null = null;
let nextItem = 1000;

const sentItem = (h: Held, groupId: number): T.AChatItem =>
  ({
    chatInfo: {
      type: 'group',
      groupInfo: {
        groupId,
        localDisplayName: 'archive',
        groupProfile: { displayName: 'archive' },
        membership: { memberId: 'bot-member', localDisplayName: 'CIND3R3LLA', memberProfile: { displayName: 'CIND3R3LLA' } },
      },
    },
    chatItem: {
      chatDir: { type: 'groupSnd' },
      meta: { itemId: h.itemId, itemTs: new Date().toISOString(), itemSharedMsgId: `s-${String(h.itemId)}` },
      content: { type: 'sndMsgContent', msgContent: h.content },
    },
  }) as never;

const MOST = 15_600;
const chat = {
  apiSendMessages: async (to: [string, number], composed: T.ComposedMessage[]): Promise<T.AChatItem[]> =>
    composed.map((m) => {
      const content = m.msgContent as Held['content'];
      if (JSON.stringify(content).length > MOST) throw Object.assign(new Error('refused'), { chatError: { type: 'error', errorType: { type: 'exception', message: 'largeMsg' } } });
      if (refuse?.(content)) throw new Error('refused');
      const h: Held = { itemId: ++nextItem, content, path: m.fileSource?.filePath ?? null };
      held.push(h);
      return sentItem(h, to[1]);
    }),
  apiUpdateChatItem: async (_t: string, _g: number, itemId: number, content: Held['content']): Promise<void> => {
    if (JSON.stringify(content).length > MOST) throw Object.assign(new Error('refused'), { chatError: { type: 'error', errorType: { type: 'exception', message: 'largeMsg' } } });
    const h = held.find((x) => x.itemId === itemId);
    if (h) h.content = content;
  },
};
/** What the core does with a message that leaves its database, whoever asked for it. */
const coreDeletes = (h: Held): void => {
  if (h.path !== null) rmSync(h.path, { force: true });
  held.splice(held.indexOf(h), 1);
};
const last = (): Held => held[held.length - 1] as Held;

/** The REAL runtime method over that core, so what is proven is the door every sender goes through. */
function runtimeOver(outbox: Outbox | undefined): MultiProfileRuntime {
  const runtime = new MultiProfileRuntime({ dbPrefix: join(root, 'db'), profiles: [], ...(outbox ? { outbox } : {}) });
  const open = runtime as unknown as { chatApiInstance: unknown; schedulerInstance: unknown };
  open.chatApiInstance = chat;
  open.schedulerInstance = { run: (_u: number, _l: string, fn: () => Promise<unknown>) => fn() };
  runtime.ownership.adopt(1, [{ groupId: 77, localDisplayName: 'archive', sharedKey: null } as never]);
  runtime.sendGroupText = async (_u, groupId, text) => chat.apiSendMessages(['group', groupId], [{ msgContent: { type: 'text', text }, mentions: {} }]);
  return runtime;
}

/* ── fixtures ─────────────────────────────────────────────────────────────── */

const ff = (args: string[]): void => {
  execFileSync(ffmpegBinary(), ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
};
const made = { jpg: join(root, 'pic.jpg'), mp4: join(root, 'clip.mp4'), webm: join(root, 'clip.webm'), mov: join(root, 'clip.mov'), gif: join(root, 'move.gif'), m4a: join(root, 'voice.m4a') };
const src = ['-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=5'];
ff([...src, '-frames:v', '1', made.jpg]);
ff([...src, '-t', '2', '-pix_fmt', 'yuv420p', made.mp4]);
ff([...src, '-t', '2', '-pix_fmt', 'yuv420p', made.mov]);
ff([...src, '-t', '1', '-c:v', 'libvpx', made.webm]);
ff([...src, '-t', '1', made.gif]);
ff(['-f', 'lavfi', '-i', 'sine=frequency=300:duration=2', '-c:a', 'aac', made.m4a]);

const CHANNEL = 901;
const DEST = 77;
const STILL = `data:image/jpg;base64,${'A'.repeat(400)}`;
let channelItemId = 0;
function channelItem(content: Record<string, unknown>, file: { path: string; size?: number } | null, at = new Date()): T.AChatItem {
  channelItemId += 1;
  return {
    chatInfo: { type: 'group', groupInfo: { groupId: CHANNEL, localDisplayName: 'Crier', useRelays: true, viaGroupLinkUri: 'https://simplex.chat/c#placeholder', groupProfile: { displayName: 'Crier', publicGroup: { groupType: 'channel' } } } },
    chatItem: {
      chatDir: { type: 'channelRcv' },
      meta: { itemId: channelItemId, itemTs: at.toISOString(), itemSharedMsgId: `c-${String(channelItemId)}` },
      content: { type: 'rcvMsgContent', msgContent: { text: '', ...content } },
      ...(file ? { file: { fileId: channelItemId, fileName: basename(file.path), fileSize: file.size ?? statSync(file.path).size } } : {}),
    },
  } as never;
}

async function main(): Promise<void> {
  setLogLevel('error');
  const pg = new PGlite({ extensions: { vector } });
  const db = {
    async query(sql: string, values?: unknown[]) {
      const r = await pg.query(sql, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: (r.affectedRows ?? r.rows.length) as number };
    },
  } as unknown as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  const bots = await db.query<{ id: string }>(`INSERT INTO cinderella_bot_profiles (slug, display_name, enabled) VALUES ('crier-bot', 'CIND3R3LLA', TRUE) RETURNING id`);
  const BOT = Number(bots.rows[0]?.id);

  console.log('\n1. Every file goes to the core as a copy');
  const outbox = new Outbox(dirs.outbox);
  const runtime = runtimeOver(outbox);
  const bridge = sdkBridgePort(runtime);
  const music = sdkMusicPort(runtime);
  const recital = sdkRecitalPort({ sendGroupText: (g, t) => runtime.sendGroupTextAsOwner(g, t), sendGroupComposedAsOwner: (g, c) => runtime.sendGroupComposedAsOwner(g, c) });
  const senders: [string, string, () => Promise<unknown>][] = [
    ['a channel picture', made.jpg, () => bridge.sendFile(DEST, made.jpg, 'x', { kind: 'image', preview: STILL, seconds: null })],
    ['a channel video', made.mp4, () => bridge.sendFile(DEST, made.mp4, 'x', { kind: 'video', preview: STILL, seconds: 2 })],
    ['a music video', made.mov, () => music.sendVideo(DEST, made.mov, 'x', made.jpg, 2)],
    ['a song without a cover', made.m4a, () => music.sendVoice(DEST, made.m4a, 2)],
    ['a picture of the Book', made.gif, () => recital.sendImage(DEST, made.gif, 'x', null)],
  ];
  for (const [what, original, send] of senders) {
    await send();
    const h = last();
    const copied = h.path !== null && h.path !== original && h.path.startsWith(dirs.outbox) && readFileSync(h.path).equals(readFileSync(original));
    const path = h.path ?? '';
    coreDeletes(h);
    check(`${what}: the core has a copy, and deleting the message leaves the original`, copied && !existsSync(path) && existsSync(original));
  }
  // The control: a core that is given the original does remove it, so the lines above can fail.
  const own = join(root, 'own.jpg');
  writeFileSync(own, readFileSync(made.jpg));
  await chat.apiSendMessages(['group', DEST], [{ fileSource: { filePath: own }, msgContent: { type: 'image', text: '', image: '' }, mentions: {} }]);
  coreDeletes(last());
  check('CONTROL: a core that is given the original removes it', !existsSync(own));
  const refused = await runtimeOver(undefined).sendGroupComposedAsOwner(DEST, [{ fileSource: { filePath: made.jpg }, msgContent: { type: 'file', text: '' }, mentions: {} }]).then(() => false, () => true);
  check('without a folder for copies no file is sent at all', refused);
  const code = (f: string): string => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => join('src', f));
  const doors = files.filter((f) => /\.apiSendMessages\(/.test(code(f)));
  check('files leave through one place: whoever else sends composed messages sends text alone',
    doors.filter((f) => !/fileSource/.test(code(f))).length === doors.length - 1 && doors.some((f) => /runtime.core\.ts$/.test(f)), doors.join(', '));

  await bridge.sendFile(DEST, made.jpg, 'x', { kind: 'image', preview: STILL, seconds: null });
  await bridge.sendFile(DEST, made.jpg, 'y', { kind: 'image', preview: STILL, seconds: null });
  const [old, fresh] = held.slice(-2) as [Held, Held];
  const past = new Date(Date.now() - 49 * 3_600_000);
  utimesSync(join(old.path ?? '', '..'), past, past);
  mkdirSync(join(dirs.outbox, 'not-ours'));
  utimesSync(join(dirs.outbox, 'not-ours'), past, past);
  await outbox.sweep();
  check('a copy goes after two days, a fresh one stays, and what is not ours is left alone', !existsSync(old.path ?? '') && existsSync(fresh.path ?? '') && existsSync(join(dirs.outbox, 'not-ours')));

  console.log('\n2. What the core was given before gets a name it has never heard');
  const known: string[] = [];
  const keep = (dir: string, name: string): string => {
    mkdirSync(dir, { recursive: true });
    const p = join(dir, name);
    writeFileSync(p, `bytes of ${name}`);
    known.push(p);
    return p;
  };
  await db.query(`INSERT INTO cinderella_bridge_channels (bot_profile_id, source_group_id, channel_name, channel_key) VALUES ($1, 5, 'Old', 'old')`, [BOT]);
  const oldPost = async (item: number, path: string): Promise<void> => {
    await db.query(`INSERT INTO cinderella_bridge_posts (bot_profile_id, source_group_id, item_id, text_body, posted_at, media_state, media_path, media_mime) VALUES ($1, 5, $2, '', now(), 'stored', $3, 'image/jpeg')`, [BOT, item, path]);
  };
  await oldPost(1, keep(join(dirs.bridge, String(BOT)), '1-a.jpg'));
  await oldPost(2, join(dirs.bridge, String(BOT), '2-gone.jpg'));
  const song = keep(join(dirs.music, '1'), 'track.mp3');
  const film = keep(join(dirs.music, '1'), 'video-v2.mp4');
  await db.query(`INSERT INTO cinderella_tracks (kind, title, file_path, file_size, mime, encoded_path, encode_version, encoded_at) VALUES ('music', 'a', $1, 1, 'audio/mpeg', $2, 2, now())`, [song, film]);
  await oldPost(3, join(root, 'outside.jpg'));
  const first = await moveOriginals(db, dirs);
  check('one that cannot be moved is a fault, and nothing counts as safe', first?.failed === 1 && !(await originalsAreSafe(db)));
  await db.query('DELETE FROM cinderella_bridge_posts WHERE item_id = 3 AND source_group_id = 5');
  const second = await moveOriginals(db, dirs);
  const { rows: now } = await db.query<{ p: string }>(`SELECT media_path AS p FROM cinderella_bridge_posts WHERE item_id = 1 AND source_group_id = 5 UNION ALL SELECT file_path FROM cinderella_tracks UNION ALL SELECT encoded_path FROM cinderella_tracks`);
  check('all of them are under new names, and the rows know them', now.length === 3 && now.every((r) => existsSync(r.p) && !known.includes(r.p)), JSON.stringify(second));
  check('and nothing lies at any path the core holds', known.every((p) => !existsSync(p)));
  check('the bytes are the same', now.every((r) => readFileSync(r.p, 'utf8').startsWith('bytes of ')));
  check('it is done once', (await originalsAreSafe(db)) && (await moveOriginals(db, dirs)) === null);
  await db.query('DELETE FROM cinderella_bridge_channels WHERE channel_key = $1', ['old']);

  console.log('\n3. A post arrives as what it is in the channel');
  let hold: Promise<void> | null = null;
  const deps: BridgeDeps = {
    db,
    port: () => bridge,
    isEnabledFor: () => true,
    linesFor: () => ({ lang: 'en', attributionFor: (c) => `From ${c}`, remainderLine: (_c, n) => `and ${String(n)} more` }),
    storeMedia: async (_b, postId, file) => {
      if (hold) await hold;
      const from = Object.values(made).find((p) => basename(p) === file.fileName) ?? made.jpg;
      const path = join(dirs.bridge, `${String(postId)}-${file.fileName}`);
      writeFileSync(path, readFileSync(from));
      return { path, mime: 'application/octet-stream', size: 1 };
    },
    maxFileBytes: () => 50_000_000,
    mediaRetention: () => ({ enabled: false, days: 30 }),
    mediaRoot: null,
  };
  const take = async (item: T.AChatItem): Promise<void> => {
    const post = parseChannelPost(item);
    if (post === null) throw new Error('no post');
    await intakeChannelPost(deps, BOT, post);
  };
  await take(channelItem({ type: 'text', text: 'hello' }, null));
  const mapping = await insertBridgeMapping(db, { botProfileId: BOT, sourceGroupId: CHANNEL, destGroupId: DEST, ...NEW_PAIRING } as never);
  const mappingId = typeof mapping === 'number' ? mapping : Number((mapping as unknown as { id: number }).id);
  await runBridgeTick(deps);
  check('CONTROL: words alone arrive as words', last().content.type === 'text' && last().path === null);

  const kinds: [string, Record<string, unknown>, string, (c: Held['content']) => boolean][] = [
    ['a picture', { type: 'image', image: STILL }, made.jpg, (c) => c.type === 'image' && c['image'] === STILL],
    ['an mp4 video, with the still and the length of the channel', { type: 'video', image: STILL, duration: 37 }, made.mp4, (c) => c.type === 'video' && c['image'] === STILL && c['duration'] === 37],
    ['a mov video', { type: 'video', image: STILL, duration: 2 }, made.mov, (c) => c.type === 'video' && c['duration'] === 2],
    ['a webm video', { type: 'video', image: STILL, duration: 1 }, made.webm, (c) => c.type === 'video'],
    ['a moving gif, as the picture it is in the channel', { type: 'image', image: STILL }, made.gif, (c) => c.type === 'image'],
    ['a voice message, with its player', { type: 'voice', duration: 2 }, made.m4a, (c) => c.type === 'voice' && c['duration'] === 2],
    ['a file stays a file', { type: 'file' }, made.m4a, (c) => c.type === 'file'],
    ['a video that came without a still gets one', { type: 'video', image: '', duration: 2 }, made.mp4, (c) => c.type === 'video' && String(c['image']).startsWith('data:image/jpg;base64,')],
  ];
  for (const [what, content, path, right] of kinds) {
    await take(channelItem({ ...content, text: what }, { path }));
    await runBridgeTick(deps);
    check(what, right(last().content) && last().content.text.startsWith(what) && last().path !== null && existsSync(last().path ?? ''), JSON.stringify(last().content).slice(0, 120));
  }
  const old114 = await bridge.sendFile(DEST, made.mp4, 'x', { kind: 'video', preview: null, seconds: null });
  check('and one that says neither still nor length is asked of the file', old114.content?.type === 'video' && old114.content.duration === 2);

  console.log('\n4. Several pictures chosen together arrive one by one');
  const at = Date.now();
  const before = held.length;
  for (let i = 0; i < 3; i++) await take(channelItem({ type: 'image', image: STILL, text: `album ${String(i)}` }, { path: made.jpg }, new Date(at + i)));
  await runBridgeTick(deps);
  const album = held.slice(before);
  check('three pictures, three messages, in their order', album.length === 3 && album.every((h, i) => h.path !== null && h.content.type === 'image' && h.content.text.startsWith(`album ${String(i)}`)), album.map((h) => h.content.text).join('|'));
  check('and nothing is sent twice', (await runBridgeTick(deps)).announcementsSent === 0);

  console.log('\n5. No post loses its file without a word');
  const log = async () => (await bridgeForwardLog(db, { limit: 5 }))[0];
  let arrive: () => void = () => undefined;
  hold = new Promise((r) => (arrive = r));
  const slow = take(channelItem({ type: 'video', image: STILL, duration: 2, text: 'slow' }, { path: made.mp4 }));
  await new Promise((r) => setTimeout(r, 100));
  const waitingFor = held.length;
  await runBridgeTick(deps);
  check('a post whose file is on its way waits', held.length === waitingFor);
  const { rows: pend } = await db.query<{ id: string }>(`SELECT id FROM cinderella_bridge_posts WHERE media_state = 'pending'`);
  check('"Bring it now" says that it waits, too', await bringNow(deps, mappingId, Number(pend[0]?.id)).then(() => false, (e: Error) => e.message.includes('still being fetched')));
  await take(channelItem({ type: 'text', text: 'overtakes' }, null));
  await runBridgeTick(deps);
  check('others are not held up by it', last().content.text.startsWith('overtakes'));
  arrive();
  await slow;
  hold = null;
  await runBridgeTick(deps);
  check('and it goes in with its file', last().content.type === 'video' && last().content.text.startsWith('slow') && (await log())?.fileNote === null);

  await take(channelItem({ type: 'video', image: STILL, duration: 90, text: 'large' }, { path: made.mp4, size: 60_000_000 }));
  await runBridgeTick(deps);
  check('larger than the limit: words alone, and the log says why', last().path === null && /larger than the limit: 57\.2 MB, and up to 47\.7 MB/.test((await log())?.fileNote ?? ''), (await log())?.fileNote ?? '');

  const failing: BridgeDeps = { ...deps, storeMedia: () => Promise.reject(new Error('the relay has it no more')) };
  await intakeChannelPost(failing, BOT, parseChannelPost(channelItem({ type: 'image', image: STILL, text: 'lost' }, { path: made.jpg })) as never);
  await runBridgeTick(deps);
  check('a fetch that failed: the log says why', /could not be fetched: the relay has it no more/.test((await log())?.fileNote ?? ''));

  await take(channelItem({ type: 'image', image: STILL, text: 'off the disk' }, { path: made.jpg }));
  const { rows: gone } = await db.query<{ media_path: string }>(`SELECT media_path FROM cinderella_bridge_posts WHERE text_body = 'off the disk'`);
  rmSync(gone[0]?.media_path ?? '');
  await runBridgeTick(deps);
  check('a file that is no longer on the disk: the words go, and the log says why', last().content.text.startsWith('off the disk') && /no longer on the disk/.test((await log())?.fileNote ?? ''));

  refuse = (c) => c.type === 'video';
  await take(channelItem({ type: 'video', image: STILL, duration: 2, text: 'refused' }, { path: made.mp4 }));
  await runBridgeTick(deps);
  check('a video SimpleX refuses goes as a file to download, and the log says so', last().content.type === 'file' && /^It arrived as a file to download/.test((await log())?.fileNote ?? ''));
  refuse = (c) => c.type !== 'text';
  await take(channelItem({ type: 'image', image: STILL, text: 'refused twice' }, { path: made.jpg }));
  await runBridgeTick(deps);
  check('and one it refuses in every form goes as words, with the reason', last().content.type === 'text' && /could not be sent/.test((await log())?.fileNote ?? ''));
  refuse = null;

  await db.query(`UPDATE cinderella_bridge_posts SET media_state = 'pending' WHERE text_body = 'refused twice'`);
  check('a fetch cut off by a stop ends as a fault and never waits for ever', (await endCutOffFetches(db, BOT)) === 1);
  check('a post that was one line of a list says so', /one line of a list/.test(whyWithoutFile('summarized', 'stored', null) ?? '') && whyWithoutFile('summarized', 'none', null) === null && whyWithoutFile('featured', 'stored', null) === null);

  console.log('\n6. An edit in the channel leaves the picture and the video in place');
  const edited = async (content: Record<string, unknown>, path: string, words: string): Promise<Held> => {
    const item = channelItem({ ...content, text: 'before' }, { path });
    await take(item);
    await runBridgeTick(deps);
    const h = last();
    const post = parseChannelPost({ ...item, chatItem: { ...item.chatItem, content: { type: 'rcvMsgContent', msgContent: { ...content, text: words } } } } as never);
    const id = await intakeChannelEdit(deps, BOT, post as never);
    await propagateForPost(deps, id as number, 'edit');
    return h;
  };
  const p = await edited({ type: 'image', image: STILL }, made.jpg, 'after');
  check('a picture', p.content.type === 'image' && p.content['image'] === STILL && p.content.text.startsWith('after'), JSON.stringify(p.content).slice(0, 80));
  const v = await edited({ type: 'video', image: STILL, duration: 12 }, made.mp4, 'after');
  check('a video, with its length', v.content.type === 'video' && v.content['duration'] === 12 && v.content.text.startsWith('after'));
  await db.query('UPDATE cinderella_bridge_forwards SET sent_content = NULL WHERE sent_item_id = $1', [p.itemId]);
  const { rows: pid } = await db.query<{ post_id: string }>('SELECT post_id FROM cinderella_bridge_forwards WHERE sent_item_id = $1 LIMIT 1', [p.itemId]);
  p.content = { type: 'text', text: 'broken' };
  await propagateForPost(deps, Number(pid[0]?.post_id), 'edit');
  check('one sent before this was stored is asked of the archive', p.content.type === 'image' && p.content['image'] === STILL);

  console.log('\n7. A still that does not fit beside the words is made smaller, not left out');
  const { buildCoverPreview } = await import('../src/bot/avatar.js');
  const noisy = join(root, 'noisy.jpg');
  ff(['-f', 'lavfi', '-i', 'nullsrc=size=400x400,geq=random(1)*255:128:128', '-frames:v', '1', noisy]);
  const big = (await buildCoverPreview(readFileSync(noisy))) ?? '';
  await bridge.sendFile(DEST, made.jpg, 'w'.repeat(MOST - big.length + 500), { kind: 'image', preview: big, seconds: null });
  check('a long text with a large still', last().content.type === 'image' && String(last().content['image']).length > 100 && String(last().content['image']).length < big.length, `${String(big.length)} -> ${String(String(last().content['image'] ?? '').length)}`);

  await pg.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
