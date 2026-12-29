/**
 * A stream with one of everything the conversation look draws (CCB-S6-048), on the REAL server:
 * questions with answers, pictures sent together, a song that is playing right now, two channels,
 * two groups, a video, a voice message, a file, a link, and days that end with loved posts.
 *
 * Every date is counted from now, because midnight, "today" and "right now" are about now.
 * Pictures are drawn here and names are placeholders.
 */

import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import sharp from 'sharp';
import { ADA, BOB, buildStage, DEMO, FOREIGN, type Stage } from './full-view-stage.js';
import { refreshCaptureRooms } from '../../src/capture/room-service.js';
import { insertBotMessage } from '../../src/db/bot-messages.js';
import { recordOptIn } from '../../src/db/consent.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS, type EmbedSettings } from '../../src/db/embeds.js';
import { updateMedia, upsertMessage } from '../../src/db/messages.js';
import { applyReaction, grantReactionConsent, type Reaction } from '../../src/db/reactions.js';
import { noteChannelLook } from '../../src/plugins/channel-bridge/looks.js';
import { channelKeyFor } from '../../src/plugins/channel-bridge/origin.js';
import { ensureChannelPublication, setChannelPublication } from '../../src/plugins/channel-bridge/publication.js';
import { upsertBridgeChannel } from '../../src/plugins/channel-bridge/store.js';
import { stripAndRecord } from '../../src/media/pipeline.js';
import { DEFAULT_ARCHIVE } from '../../src/archive/settings.js';
import type { ChannelPost } from '../../src/bot/parse.js';

const run = promisify(execFile);
const HOUR = 3_600_000;
const CRIER = 77;
const HARBOUR = 78;

export interface TalkStage extends Stage {
  /** Dark, framed, with everything on. */
  talk: string;
  /** The same as rows, to look at with `?look=new`. */
  rows: string;
  /** The default colours, which are light, and not part of a website. */
  light: string;
  /** Posts by what they are for. */
  posts: Record<'question' | 'answer' | 'older' | 'olderAnswer' | 'song' | 'album1' | 'album2' | 'album3' | 'crier' | 'harbour' | 'other' | 'loved' | 'private' | 'privateAnswer' | 'loner', number>;
  crier: string;
  /** Puts one more in, as the group would. */
  ask(member: string, name: string, text: string, at?: number, replyTo?: number): Promise<number>;
  /** Nine turns with her, with another member's post and a channel's in between (CCB-S6-058). */
  evening(): Promise<Evening>;
  say(text: string, replyTo: number | null, at?: number): Promise<number>;
  react(id: number, reaction: Reaction, times: number): Promise<void>;
  /** A member's picture of a given size (CCB-S6-054). */
  picture(member: string, name: string, width: number, height: number, at: number, text?: string): Promise<number>;
  /** A channel's post with a picture, a round one or a video of a given size. */
  channelFile(kind: 'picture' | 'round' | 'video', width: number, height: number, at: number): Promise<number>;
  /** A channel's picture post whose file is still on its way; `arrive` brings it (CCB-S6-055). */
  channelArriving(width: number, height: number, at: number): Promise<{ id: number; arrive(): Promise<void> }>;
}

/** One evening: `order` is how it has to be read, `turns` the member's word and her answer. */
export interface Evening {
  turns: { q: number; a: number | null }[];
  order: number[];
  between: { bob: number; channel: number };
  /** Her answer to the last word, which is not there yet. */
  answerLast(): Promise<number>;
}

/** A drawn picture that is not flat: a figure in a lit room. */
async function portrait(hue: number, w = 900, h = 1150): Promise<Buffer> {
  const c = (dh: number, s: number, l: number): string => `hsl(${String((hue + dh) % 360)} ${String(s)}% ${String(l)}%)`;
  return sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 115" width="${String(w)}" height="${String(h)}" preserveAspectRatio="xMidYMid slice"><defs><radialGradient id="g" cx=".5" cy=".3" r=".9"><stop offset="0" stop-color="${c(0, 70, 42)}"/><stop offset=".6" stop-color="${c(30, 60, 16)}"/><stop offset="1" stop-color="${c(50, 50, 6)}"/></radialGradient></defs><rect width="90" height="115" fill="url(#g)"/><path d="M8 115C10 84 28 76 45 76s35 8 37 39z" fill="${c(180, 40, 20)}"/><path d="M36 62h18v18H36z" fill="${c(20, 45, 58)}"/><ellipse cx="45" cy="48" rx="17" ry="21" fill="${c(20, 50, 68)}"/><path d="M26 50C24 22 36 18 46 18s22 6 19 34c-4-14-14-20-20-20s-15 6-19 18z" fill="${c(200, 45, 18)}"/><path d="M36 48h6M49 48h6" stroke="#111" stroke-width="2" stroke-linecap="round"/><path d="M39 59q6 4 12 0" stroke="#7a2036" stroke-width="1.600" fill="none" stroke-linecap="round"/></svg>`),
  )
    .jpeg({ quality: 88 })
    .toBuffer();
}

export async function buildTalkStage(opts: { origin?: string } = {}): Promise<TalkStage> {
  const stage = await buildStage({ ...(opts.origin ? { origin: opts.origin } : {}), realVideo: true });
  const { db, mediaRoot, musicRoot } = stage;
  await stage.archive.save(
    { ...DEFAULT_ARCHIVE, publishBotMessages: true, categories: { ...DEFAULT_ARCHIVE.categories, music: true, conversation: true } },
    'talk-stage',
  );
  const now = Date.now();
  // Her face: the stage's own is a coloured square, and this one stands large.
  writeFileSync(join(musicRoot, 'avatar.jpg'), await portrait(330, 900, 900));
  const wave = join(musicRoot, 'long.mp3');
  await run(ffmpegPath as unknown as string, ['-y', '-nostdin', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=22050:duration=260', '-b:a', '16k', wave], { timeout: 60_000, windowsHide: true });
  writeFileSync(join(musicRoot, 'long.jpg'), await portrait(28, 600, 820));
  const track = await db.query<{ id: string }>(
    `INSERT INTO cinderella_tracks (kind, title, artist, file_path, file_size, mime, cover_path, duration_seconds)
     VALUES ('music', 'The Last Dance', 'Placeholder Orchestra', $1, $2, 'audio/mpeg', $3, 260) RETURNING id`,
    [wave, readFileSync(wave).length, join(musicRoot, 'long.jpg')],
  );
  const trackId = Number(track.rows[0]?.id);

  let item = 40_000;
  const sharedOf = new Map<number, string>();
  const message = async (o: {
    group?: number; member: string; name: string; text: string | null; at: number; replyTo?: number | undefined;
    file?: { bytes: Buffer; type: 'image' | 'video' | 'voice' | 'file'; ext: string; mime: string };
  }): Promise<number> => {
    item += 1;
    const groupId = o.group ?? DEMO;
    const id = await upsertMessage(db, {
      groupId, groupMsgId: item, sharedMsgId: `shared-${String(item)}`, senderMemberId: o.member, senderDisplayName: o.name,
      sentAt: new Date(o.at).toISOString(), type: o.file?.type ?? 'text', textBody: o.text, linksText: null,
      // As the core reports a member's reply: the message is named, its words are not stored.
      rawJson: { chatItem: {
        ...(o.file ? { content: { msgContent: {} }, file: { fileId: 1 } } : {}),
        ...(o.replyTo === undefined ? {} : { quotedItem: { sharedMsgId: sharedOf.get(o.replyTo), chatDir: { type: 'groupSnd' } } }),
      } },
    });
    sharedOf.set(id, `shared-${String(item)}`);
    if (o.file) {
      mkdirSync(join(mediaRoot, 'talk'), { recursive: true });
      const rel = `talk/${String(id)}.${o.file.ext}`;
      writeFileSync(join(mediaRoot, rel), o.file.bytes);
      await updateMedia(db, groupId, item, { mediaPath: rel, mediaMime: o.file.mime, mediaSize: o.file.bytes.length });
      await stripAndRecord(db, mediaRoot, id, rel, o.file.mime);
    }
    return id;
  };
  const hers = async (text: string, replyTo: number | null, at: number, song = false): Promise<number> => {
    item += 1;
    const shared = `shared-${String(item)}`;
    const id = await insertBotMessage(db, {
      groupId: DEMO, groupMsgId: item, sharedMsgId: shared, senderMemberId: 'bot', senderDisplayName: 'Cinderella',
      sentAt: new Date(at).toISOString(), text, category: song ? 'music' : 'conversation', lang: 'en', searchBody: text,
      mentions: [], replyToId: replyTo, ...(song ? { musicTrackId: trackId } : {}), rawJson: {},
    });
    sharedOf.set(id, shared);
    return id;
  };
  const voters = Array.from({ length: 9 }, (_, i) => `member-voter-${String(i)}-000000000000`);
  for (const v of voters) {
    await recordOptIn(db, v, '2026-07-01T00:00:00Z');
    await grantReactionConsent(db, v, '2026-07-01T00:00:00Z');
  }

  /* the two channels */
  const { rows } = await db.query<{ id: string }>(`INSERT INTO cinderella_bot_profiles (slug, display_name, enabled) VALUES ('talk', 'Talk', TRUE) RETURNING id`);
  const bot = Number(rows[0]?.id);
  const channel = async (groupId: number, name: string, link: string): Promise<{ key: string; id: string }> => {
    await upsertBridgeChannel(db, { botProfileId: bot, sourceGroupId: groupId, channelName: name, link });
    const key = channelKeyFor(link, bot, groupId);
    const id = (await ensureChannelPublication(db, key, name)).publicId;
    await setChannelPublication(db, key, { publish: true }, 'talk-stage');
    return { key, id };
  };
  const crier = await channel(CRIER, 'Town Crier', 'https://simplex.chat/c#talk-placeholder-one');
  const harbour = await channel(HARBOUR, 'Harbour News', 'https://simplex.chat/c#talk-placeholder-two');
  await noteChannelLook(db, bot, {
    groupId: CRIER, viaLink: 'https://simplex.chat/c#talk-placeholder-one',
    channelPicture: `data:image/jpg;base64,${(await sharp(await portrait(200, 192, 192)).jpeg({ quality: 70 }).toBuffer()).toString('base64')}`,
  } as unknown as ChannelPost);
  const announce = async (c: { key: string }, name: string, groupId: number, text: string, at: number): Promise<number> => {
    item += 1;
    const r = await db.query<{ id: string }>(
      `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json,
         is_bot, bot_category, bot_lang, search_body, mentions_scanned, bridge_channel_key, bridge_channel_name, channel_post, channel_post_ref)
       VALUES ($1, $2, $3, $4, $5, 'text', $6, '{}'::jsonb, TRUE, 'bridge', 'en', $6, TRUE, $7, $4, TRUE, $8) RETURNING id`,
      [groupId, item, `channel:${c.key}`, name, new Date(at).toISOString(), text, c.key, `ref-${String(item)}`],
    );
    return Number(r.rows[0]?.id);
  };
  await refreshCaptureRooms(
    {
      bots: [{ botProfileId: bot, simplexUserId: 1, displayName: 'Talk' }],
      listGroups: async () =>
        [[DEMO, 'Demo'], [FOREIGN, 'Workshop']].map(([groupId, n]) => ({
          groupId, localDisplayName: n, groupProfile: { displayName: n }, membership: { memberStatus: 'connected', memberRole: 'member' },
        })) as never[],
      listMembers: async (_u, g) => [{ memberId: `m-${String(g)}` }],
    },
    () => true,
    [],
  );

  const theme: EmbedSettings['theme'] = { mode: 'dark', colorAccent: '#e8389f', colorBackground: '#04050d', colorText: '#ffffff' };
  const settings: EmbedSettings = {
    ...DEFAULT_EMBED_SETTINGS,
    look: 'conversation',
    seamless: true,
    listenAlong: true,
    theme,
    groupIds: [FOREIGN, DEMO].sort((a, b) => a - b),
    channelIds: [crier.id, harbour.id].sort(),
    sources: { choose: true, groups: [{ id: 'talk-demo-group-01', ids: [DEMO], name: 'Demo' }, { id: 'talk-other-group-1', ids: [FOREIGN], name: 'Workshop' }], channels: {} },
    share: { enabled: true, alwaysVisible: false, networks: ['x', 'reddit', 'telegram'] },
  };
  const talk = await createEmbedInstance(db, 'Activity stream', settings);
  const asRows = await createEmbedInstance(db, 'Rows', { ...settings, look: 'rows' });
  const light = await createEmbedInstance(db, 'Light', { ...settings, seamless: false, theme: DEFAULT_EMBED_SETTINGS.theme });

  /* yesterday at noon and earlier, counted in UTC, which is the streams' zone */
  const midnight = Math.floor(now / (24 * HOUR)) * 24 * HOUR;
  const past = (days: number, hour: number): number => midnight - days * 24 * HOUR + hour * HOUR;
  // Everything of today lies in the hours that are over, however early it is.
  const span = now - midnight;
  const today = (share: number): number => midnight + span * share;
  const jpg = (bytes: Buffer) => ({ bytes, type: 'image' as const, ext: 'jpg', mime: 'image/jpeg' });

  for (let d = 3; d < 55; d++) {
    const n = [2, 0, 3, 1, 4, 2, 6, 1, 3, 5][d % 10] ?? 0;
    for (let i = 0; i < n; i++) await message({ member: i % 2 ? BOB : ADA, name: i % 2 ? 'Bob' : 'Ada', text: `Day ${String(d)}, thought ${String(i + 1)}: the tower clock is late again.`, at: past(d, 9 + i) });
  }
  await message({ member: ADA, name: 'Ada', text: 'Is anybody else here only for the music?', at: past(2, 10) });
  await message({ member: BOB, name: 'Bob', text: null, at: past(2, 12), file: { bytes: readFileSync(join(musicRoot, 'voice.m4a')), type: 'voice', ext: 'm4a', mime: 'audio/mp4' } });

  const older = await message({ member: ADA, name: 'Ada', text: 'When will summer start?', at: past(1, 9) });
  const olderAnswer = await hers('On 21 June 2027. Until then, wear a coat.', older, past(1, 9) + 20_000);
  const film = readFileSync(join(musicRoot, 'wide.mp4'));
  await message({ member: BOB, name: 'Bob', text: 'The orange one, finally in motion.', at: past(1, 11), file: { bytes: film, type: 'video', ext: 'mp4', mime: 'video/mp4' } });
  const loner = await message({ member: ADA, name: 'Ada', text: 'Look at this light.', at: past(1, 13), file: jpg(await portrait(120, 1400, 900)) });
  const q = await message({ member: BOB, name: 'Bob', text: 'Cinderella, when does the ball end?', at: past(1, 22) });
  const loved = await hers('At midnight. You have two minutes. Dance faster.', q, past(1, 22) + 9_000);
  const link = await message({ member: ADA, name: 'Ada', text: 'https://gazette.example/royal-ball', at: past(1, 15) });
  await db.query(`UPDATE messages SET type = 'link' WHERE id = $1`, [link]);
  await db.query(`INSERT INTO links (message_id, url, title) VALUES ($1, 'https://gazette.example/royal-ball', 'Coverage of the royal ball')`, [link]);

  const harbourPost = await announce(harbour, 'Harbour News', HARBOUR, 'This is a second channel, so that you can switch it off and watch it leave.', today(0.1));
  const other = await message({ group: FOREIGN, member: BOB, name: 'Bob', text: 'I just asked her for the time in Tokyo. She knew it.', at: today(0.2) });
  // Somebody who never agreed asks. The question is nowhere, and neither is her answer to it.
  const secret = await message({ member: 'member-never-000000000000', name: 'Nobody', text: 'SECRET-QUESTION that is not public', at: today(0.3) });
  const privateAnswer = await hers('Ask me again tomorrow.', secret, today(0.3) + 1);
  const album1 = await message({ member: ADA, name: 'Ada', text: null, at: today(0.5), file: jpg(await portrait(10)) });
  const album2 = await message({ member: ADA, name: 'Ada', text: null, at: today(0.5) + 1, file: jpg(await portrait(210)) });
  const album3 = await message({ member: ADA, name: 'Ada', text: 'New portraits for the court.', at: today(0.5) + 2, file: jpg(await portrait(285)) });
  const crierPost = await announce(crier, 'Town Crier', CRIER, 'New today: she understands which message you reply to. Sums, dates and the time anywhere in the world are worked out, not guessed.', today(0.7));
  const question = await message({ member: BOB, name: 'Bob', text: 'Are you awake?', at: today(0.8) });
  const answer = await hers('Always. The ball never really ends for me.', question, today(0.8) + 1);
  const wish = await message({ member: ADA, name: 'Ada', text: 'Play something slow.', at: Math.max(today(0.9), now - 40_000) });
  const song = await hers('The Last Dance - Placeholder Orchestra', wish, Math.max(today(0.95), now - 30_000), true);

  const react = async (id: number, reaction: Reaction, times: number): Promise<void> => {
    const { rows: at } = await db.query<{ group_id: string; group_msg_id: string }>('SELECT group_id, group_msg_id FROM messages WHERE id = $1', [id]);
    for (const memberId of voters.slice(0, times)) {
      await applyReaction(db, { groupId: Number(at[0]?.group_id), groupMsgId: Number(at[0]?.group_msg_id), memberId, reaction, at: new Date().toISOString(), added: true });
    }
  };
  await react(loved, '😂', 6);
  await react(loved, '❤', 3);
  await react(loved, '🚀', 1);
  await react(loved, '✅', 1);
  await react(loner, '❤', 7);
  await react(olderAnswer, '👍', 4);
  await react(answer, '❤', 2);
  await react(album3, '❤', 7);
  await react(album3, '🚀', 3);
  await react(album2, '❤', 2);
  await react(song, '❤', 8);
  await react(crierPost, '🚀', 5);
  await react(other, '👍', 3);

  const channelFile = async (kind: 'picture' | 'round' | 'video', width: number, height: number, at: number): Promise<number> => {
    const id = await announce(crier, 'Town Crier', CRIER, `A ${kind} of ${String(width)} by ${String(height)}.`, at);
    const n = item;
    let bytes: Buffer;
    let ext = 'jpg';
    let mime = 'image/jpeg';
    if (kind === 'video') {
      ext = 'mp4';
      mime = 'video/mp4';
      const out = join(musicRoot, `size-${String(id)}.mp4`);
      await run(ffmpegPath as unknown as string, ['-y', '-nostdin', '-f', 'lavfi', '-i', `testsrc=size=${String(width)}x${String(height)}:rate=10:duration=1`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', out], { timeout: 60_000, windowsHide: true });
      bytes = readFileSync(out);
    } else if (kind === 'round') {
      bytes = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}"><rect width="100%" height="100%" fill="#000"/><circle cx="${String(width / 2)}" cy="${String(height / 2)}" r="${String(width / 2 - 1)}" fill="#c0408a"/></svg>`)).jpeg({ quality: 90 }).toBuffer();
    } else bytes = await portrait((width % 300) + 20, width, height);
    mkdirSync(join(mediaRoot, 'talk'), { recursive: true });
    const rel = `talk/${String(id)}.${ext}`;
    writeFileSync(join(mediaRoot, rel), bytes);
    await updateMedia(db, CRIER, n, { mediaPath: rel, mediaMime: mime, mediaSize: bytes.length });
    await db.query('UPDATE messages SET type = $2, media_width = $3, media_height = $4 WHERE id = $1', [id, kind === 'video' ? 'video' : 'image', kind === 'video' ? width : null, kind === 'video' ? height : null]);
    await stripAndRecord(db, mediaRoot, id, rel, mime);
    return id;
  };

  const channelArriving = async (width: number, height: number, at: number): Promise<{ id: number; arrive(): Promise<void> }> => {
    const id = await announce(crier, 'Town Crier', CRIER, `A picture of ${String(width)} by ${String(height)}, on its way.`, at);
    const n = item;
    const bytes = await portrait(40, width, height);
    const preview = await sharp(bytes).resize(64).jpeg({ quality: 60 }).toBuffer();
    await db.query(`UPDATE messages SET type = 'image', raw_json = $2::jsonb, captured_at = now() WHERE id = $1`, [
      id,
      JSON.stringify({ chatItem: { file: { fileId: 1 }, content: { msgContent: { image: `data:image/jpg;base64,${preview.toString('base64')}` } } } }),
    ]);
    return {
      id,
      arrive: async () => {
        mkdirSync(join(mediaRoot, 'talk'), { recursive: true });
        const rel = `talk/${String(id)}.jpg`;
        writeFileSync(join(mediaRoot, rel), bytes);
        await updateMedia(db, CRIER, n, { mediaPath: rel, mediaMime: 'image/jpeg', mediaSize: bytes.length });
        await stripAndRecord(db, mediaRoot, id, rel, 'image/jpeg');
      },
    };
  };

  return {
    ...stage,
    channelFile,
    channelArriving,
    picture: async (member, name, width, height, at, text) =>
      message({ member, name, text: text ?? null, at, file: jpg(await portrait((width % 300) + 40, width, height)) }),
    talk: talk.id,
    rows: asRows.id,
    light: light.id,
    crier: crier.id,
    posts: { question, answer, older, olderAnswer, song, album1, album2, album3, crier: crierPost, harbour: harbourPost, other, loved, private: secret, privateAnswer, loner },
    ask: async (member, name, text, at = Date.now(), replyTo = undefined) => {
      if (member !== ADA && member !== BOB) await recordOptIn(db, member, '2026-07-01T00:00:00Z');
      return message({ member, name, text, at, replyTo });
    },
    evening: async () => {
      // The same member asked for a song a moment ago, which would go on with this evening.
      await db.query(`UPDATE messages SET sent_at = sent_at - interval '3 hours' WHERE id = ANY($1::bigint[])`, [[wish, song]]);
      // Minutes, or less where today is not that old yet.
      const unit = Math.min(60_000, (Date.now() - midnight) / 14);
      const start = Date.now() - 10 * unit;
      const at = (n: number): number => Math.round(start + n * unit);
      const words: [string, string, string, number, 'reply' | 'name', string][] = [
        [ADA, 'Ada', 'Cinderella, memory test. What did I order at the bar?', 0, 'name', 'A lemonade, no ice. You said ice is for skating.'],
        [ADA, 'Ada', 'Fair. And the time before that?', 1, 'reply', 'Before that I was not listening. I will not make something up.'],
        [ADA, 'Ada', 'Cinderella, wie spät ist es?', 2, 'name', 'Spät genug für ein letztes Lied.'],
        [ADA, 'Ada', 'Only one?', 3, 'reply', 'One good one. Quality has a clock too.'],
        [ADA, 'Ada', 'Cinderella, quelle heure est-il ?', 4, 'name', 'L’heure de danser.'],
        [BOB, 'Bob', 'Do you do that in every language?', 5, 'reply', 'In the ones people ask me in.'],
        [ADA, 'Ada', 'She showed off, I love it.', 6, 'reply', 'Showing off would be a waltz.'],
        [ADA, 'Ada', 'Cinderella, are you tired?', 7, 'name', 'I am a program with good shoes.'],
        [ADA, 'Ada', 'Then one more round.', 8, 'reply', ''],
      ];
      const turns: Evening['turns'] = [];
      let bob = 0;
      let paper = 0;
      for (const [member, name, text, minute, how, reply] of words) {
        const last = turns[turns.length - 1]?.a;
        const q = await message({ member, name, text, at: at(minute), replyTo: how === 'reply' && last ? last : undefined });
        turns.push({ q, a: reply ? await hers(reply, q, at(minute + 0.1)) : null });
        if (minute === 2) paper = await announce(harbour, 'Harbour News', HARBOUR, 'The last boat leaves at midnight.', at(2.5));
        if (minute === 6) bob = await message({ member: BOB, name: 'Bob', text: 'Has anybody seen my hat?', at: at(5.5) });
      }
      const end = turns[turns.length - 1];
      return {
        turns,
        order: turns.flatMap((t) => (t.a === null ? [t.q] : [t.q, t.a])),
        between: { bob, channel: paper },
        answerLast: async () => hers('One more. Then the coach.', end?.q ?? 0, Date.now() - 1000),
      };
    },
    say: (text, replyTo, at = Date.now()) => hers(text, replyTo, at),
    react,
  };
}
