/**
 * Fills a fresh database with the sample world, through the panel's own functions wherever there is
 * one, and hands back what the demo carries: the rows, and the files that lie beside the pages.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import sharp from 'sharp';
import { ArchiveService, DEFAULT_ARCHIVE } from '../../src/archive/settings.js';
import { recordMembershipChange } from '../../src/db/group-memberships.js';
import { insertBotMessage } from '../../src/db/bot-messages.js';
import { recordOptIn } from '../../src/db/consent.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS, type EmbedSettings } from '../../src/db/embeds.js';
import { placeHold } from '../../src/db/holds.js';
import { setGrant, upsertDocument } from '../../src/db/knowledge.js';
import { grantPictureConsent, noteMemberPicture } from '../../src/db/member-pictures.js';
import { setModerationState, updateMedia, upsertMessage } from '../../src/db/messages.js';
import { loadMigrationFiles } from '../../src/db/migrate.js';
import type { Queryable } from '../../src/db/pool.js';
import { setOverrideRecorded } from '../../src/db/prompt-rule-overrides.js';
import { createRequest, markDecided } from '../../src/db/publication.js';
import { applyReaction, grantReactionConsent, type Reaction } from '../../src/db/reactions.js';
import { createReport } from '../../src/db/reports.js';
import { noteSource } from '../../src/db/source-pictures.js';
import { writeAudit } from '../../src/db/audit.js';
import { InteractionService } from '../../src/interaction/settings.js';
import { DEFAULT_PERSONALITY } from '../../src/interaction/personality.js';
import { listMoods, setMood } from '../../src/db/moods.js';
import { Embedder } from '../../src/knowledge/embed.js';
import { checksumOf, KnowledgeService, setKnowledgeService, singleConnectionTransaction } from '../../src/knowledge/service.js';
import { storeChapterImage } from '../../src/media/assets.js';
import { stripAndRecord } from '../../src/media/pipeline.js';
import { recordEnforcedSanction, recordSanction, recordViolation } from '../../src/moderation/store.js';
import { CHANNEL_BRIDGE_ID } from '../../src/plugins/channel-bridge/plugin.js';
import { buildOrigin, channelKeyFor } from '../../src/plugins/channel-bridge/origin.js';
import { ensureChannelPublication, setChannelPublication } from '../../src/plugins/channel-bridge/publication.js';
import { insertBridgeMapping, insertBridgePost, recordBridgeForward, resolveBridgePost, setPostMedia, touchChannelPostAt, upsertBridgeChannel } from '../../src/plugins/channel-bridge/store.js';
import { archiveCarriedPosts } from '../../src/plugins/channel-bridge/stream-posts.js';
import { KNOWLEDGE_BASE_ID } from '../../src/plugins/knowledge-base/plugin.js';
import { MUSIC_ID } from '../../src/plugins/music/plugin.js';
import { levelMeter, shapeLevels } from '../../src/plugins/music/levels.js';
import { assignPlaylist, createPlaylist, insertTrack, recordPlay, setAssignmentCadence, setPlaylistTracks } from '../../src/plugins/music/store.js';
import { PluginService } from '../../src/plugins/service.js';
import { proposeOwnName } from '../../src/db/name-proposals.js';
import { addPublicName } from '../../src/db/public-names.js';
import { WEB_SEARCH_ID } from '../../src/plugins/web-search/plugin.js';
import '../../src/plugins/crypto-prices/plugin.js';
import { claimGreeting } from '../../src/plugins/welcome/store.js';
import { addCinderellaGroup, createCinderellaProfile, upsertCinderellaGroupAuthority } from '../../src/profiles/service.js';
import { createBotOnboardingProfile, updateBotPersonality } from '../../src/profiles/bot-onboarding.js';
import { SettingsService } from '../../src/settings/service.js';
import type { Snapshot } from '../engine/database.js';
import type { SampleFile } from '../engine/samples.js';
import { sampleEmbedding } from '../engine/embedding.js';
import { bytesOf, cover, face, film, landscape, portrait, sign, song, still } from './art.js';
import { snapshotOf } from './snapshot.js';
import * as W from '../sample/world.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ACTOR = 'operator';

export interface Seeded {
  snapshot: Snapshot;
  /** The files, by the name they get beside the pages. */
  files: Map<string, { bytes: Buffer; about: Omit<SampleFile, 'url'> }>;
  /** Where the panel believes each of them lies. */
  placed: [path: string, name: string][];
  streams: { id: string; name: string }[];
}

const MIMES: Record<string, string> = { '.jpg': 'image/jpeg', '.png': 'image/png', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.m4a': 'audio/mp4', '.webp': 'image/webp' };

export async function seed(folder: string): Promise<Seeded> {
  const roots = { media: join(folder, 'media'), music: join(folder, 'music'), assets: join(folder, 'assets'), bridge: join(folder, 'bridge') };
  const work = join(folder, 'work');
  for (const d of [...Object.values(roots), work]) mkdirSync(d, { recursive: true });

  const pg = new PGlite({ extensions: { vector } });
  const db: Queryable = {
    async query(text, values) {
      const r = await pg.query(text, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows || r.rows.length };
    },
  };
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  const now = Date.now();
  const iso = (t: number): string => new Date(t).toISOString();
  const ago = (days: number, hours = 0): string => iso(now - days * DAY - hours * HOUR);
  const midnight = Math.floor(now / DAY) * DAY;
  const at = (days: number, hour: number): number => (days === 0 ? midnight + (now - midnight) * Math.min(0.95, hour / 24) : midnight - days * DAY + hour * HOUR);
  const one = async <T>(sql: string, values?: unknown[]): Promise<T> => (await db.query(sql, values)).rows[0] as T;

  /* ── the rules she does not tell, replaced before anything else is written ── */
  const { rows: withheld } = await db.query<{ id: string; rule_text: string }>('SELECT id, rule_text FROM cinderella_prompt_rules WHERE NOT nameable');
  for (const r of withheld) {
    const slots = [...new Set(r.rule_text.match(/\{\{\w+\}\}/g) ?? [])];
    await db.query('UPDATE cinderella_prompt_rules SET rule_text = $2 WHERE id = $1', [r.id, slots.length > 0 ? `${W.WITHHELD} It holds: ${slots.join(', ')}.` : W.WITHHELD]);
  }
  await db.query(`ALTER TABLE cinderella_bot_profiles ALTER COLUMN origin SET DEFAULT '${W.ORIGIN_TEXT.replace(/'/g, "''")}'`);

  /* ── the two bots ── */
  const bot = async (b: { slug: string; name: string; wake: string }): Promise<number> =>
    createBotOnboardingProfile(db, {
      slug: b.slug, displayName: b.name, wakeWord: b.wake, enabled: true, createAddress: true, updateAddress: true, updateProfile: true, autoAcceptContacts: true,
      welcomeMessage: '', businessAddress: false, allowFiles: true, commandRegistryMode: 'cinderella_defaults', customCommands: [], useBotProfile: true, logContacts: true, logNetwork: false,
      groupInvitationMode: 'manual', expectedGroupRole: 'admin', roleVerificationRequired: true, policyActivationMode: 'manual', remoteCommandsEnabled: false, persistentChangesEnabled: false,
      contactRequestRetentionHours: 168, groupInvitationRetentionHours: 168, maxPendingContactRequests: 100, personality: { ...DEFAULT_PERSONALITY },
    }, ACTOR);
  const first = await bot(W.BOTS.first);
  const second = await bot(W.BOTS.second);
  await updateBotPersonality(db, first, { ...DEFAULT_PERSONALITY, baseCharacter: W.CHARACTER, origin: W.ORIGIN_TEXT, voiceExamples: W.VOICE_EXAMPLES, sharpness: 6, warmth: 7, humor: 7, permissiveness: 4 }, ACTOR);
  await updateBotPersonality(db, second, { ...DEFAULT_PERSONALITY, baseCharacter: W.CHARACTER_TWO, origin: W.ORIGIN_TEXT_TWO, sharpness: 2, warmth: 8, humor: 2, permissiveness: 2 }, ACTOR);
  // One that stays: a mood of an evening would be over by the time somebody looks.
  await setMood(db, { botProfileId: first, groupId: W.GROUPS.cafe, memberId: null, layer: 'fixed', moodId: (await listMoods(db)).find((m) => m.slug === 'best-friend')?.id ?? null, wish: null, setBy: 'panel', setterMemberId: null, at: new Date(now - DAY), endsAt: null });
  const portraits: string[] = [];
  for (const i of [0, 1, 2]) portraits.push((await storeChapterImage(roots.assets, await portrait(i), 'portrait')).relativePath);
  const avatar = await storeChapterImage(roots.assets, await portrait(0, 640, 640), 'bot-avatar');
  const avatarTwo = await storeChapterImage(roots.assets, await cover(52), 'bot-avatar');
  await db.query(`UPDATE cinderella_bot_profiles SET simplex_user_id = $2, avatar_path = $3, full_name = $4, short_descr = $5, selected_for_runtime = $6,
      contact_address_link = $7, contact_address_user_id = $2, contact_address_created_at = $8 WHERE id = $1`, [first, 1, avatar.relativePath, 'The host of the harbour', 'Ask me about the café, the garden and the music.', true, 'https://simplex.chat/a#sample-contact-address', ago(40)]);
  await db.query('UPDATE cinderella_bot_profiles SET simplex_user_id = $2, avatar_path = $3, full_name = $4 WHERE id = $1', [second, 2, avatarTwo.relativePath, 'Help desk']);
  const chapters = await db.query<{ id: string }>('SELECT id FROM cinderella_recital_chapters ORDER BY ord LIMIT 2');
  for (const [i, c] of chapters.rows.entries()) await db.query('UPDATE cinderella_recital_chapters SET image_path = $2 WHERE id = $1', [c.id, (await storeChapterImage(roots.assets, await landscape(300 + i * 40, 960, 540), 'chapter')).relativePath]);

  /* ── settings ── */
  await SettingsService.load(db, 'info');
  const interaction = await InteractionService.load(db);
  const words = interaction.get();
  await interaction.save({ ...words, archiveUrl: W.ORIGIN, projectUrl: 'https://example.org/project', siteUrl: 'https://example.org', runFacts: { bot: 'On a small computer in the back room of the café.', model: '', hardware: 'One graphics card with 24 GB.' }, legalPages: { notice: 'https://example.org/legal-notice', noticeDe: '', privacy: 'https://example.org/privacy', privacyDe: 'https://example.org/datenschutz', disclaimer: 'https://example.org/disclaimer', disclaimerDe: '' } }, ACTOR);
  const archive = await ArchiveService.load(db);
  await archive.save({ ...DEFAULT_ARCHIVE, publishBotMessages: true, categories: { ...DEFAULT_ARCHIVE.categories, conversation: true, music: true, bridge: true } }, ACTOR);
  const plugins = await PluginService.load(db);
  for (const id of [WEB_SEARCH_ID, KNOWLEDGE_BASE_ID, CHANNEL_BRIDGE_ID, 'crypto-prices']) await plugins.setEnabled(id, true, ACTOR);
  await plugins.setEnabledForBot(second, WEB_SEARCH_ID, false, ACTOR);
  await plugins.setEnabledForBot(first, MUSIC_ID, true, ACTOR);
  await plugins.setEnabledForBot(first, 'welcome', true, ACTOR);
  await plugins.setEnabledForBot(first, 'capture', true, ACTOR);

  /* ── the members, and who agreed ── */
  const agreed: W.Who[] = ['alva', 'bruno', 'carla', 'deniz', 'ebba', 'greta', 'hugo', 'ines', 'jonas', 'kaya', 'luca'];
  for (const [i, w] of agreed.entries()) {
    const m = W.memberId(w);
    await recordOptIn(db, m, ago(30 - i));
    await db.query(`UPDATE consent SET approved_at = $2, approved_by = '${ACTOR}' WHERE member_id = $1`, [m, ago(30 - i, -1)]);
    await grantReactionConsent(db, m, ago(29 - i));
    if (i % 3 === 2) continue;
    await grantPictureConsent(db, m, ago(29 - i));
    await noteMemberPicture(db, m, `data:image/jpg;base64,${(await face(i * 47)).toString('base64')}`);
  }
  await db.query('UPDATE consent SET revoked_at = $2, revocation_mode = $3 WHERE member_id = $1', [W.memberId('kaya'), ago(0, 5), 'hide']);
  await db.query(`INSERT INTO consent_actions (member_id, action, source, at, prev_existed) SELECT member_id, 'opt_in', 'natural', opted_in_at, FALSE FROM consent`);

  /* ── what was said ── */
  let item = 5_000;
  const say = async (group: number, who: W.Who, text: string | null, t: number, file?: { bytes: Buffer; type: 'image' | 'video' | 'voice' | 'file'; ext: string }, replyTo?: string): Promise<number> => {
    item += 1;
    const id = await upsertMessage(db, { groupId: group, groupMsgId: item, sharedMsgId: null, senderMemberId: W.memberId(who), senderDisplayName: W.MEMBERS[who], sentAt: iso(t), type: file?.type ?? 'text', textBody: text, linksText: null, rawJson: replyTo ? { chatItem: { quotedItem: { sharedMsgId: replyTo } } } : {} });
    if (file) {
      const rel = `${iso(t).slice(0, 7).replace('-', '/')}/${String(id)}${file.ext}`;
      mkdirSync(join(roots.media, rel, '..'), { recursive: true });
      writeFileSync(join(roots.media, rel), file.bytes);
      const mime = MIMES[file.ext] ?? 'application/octet-stream';
      await updateMedia(db, group, item, { mediaPath: rel, mediaMime: mime, mediaSize: file.bytes.length });
      await stripAndRecord(db, roots.media, id, rel, mime);
      if (file.type !== 'voice') {
        const size = file.type === 'image' ? await sharp(file.bytes).metadata() : { width: 960, height: 540 };
        await db.query('UPDATE messages SET media_width = $2, media_height = $3 WHERE id = $1', [id, size.width, size.height]);
      }
    }
    return id;
  };
  const answer = async (group: number, text: string, to: number | null, t: number, more: Partial<Parameters<typeof insertBotMessage>[1]> = {}): Promise<number> => {
    item += 1;
    return insertBotMessage(db, { groupId: group, groupMsgId: item, sharedMsgId: null, senderMemberId: 'sample-bot', senderDisplayName: W.BOTS.first.name, sentAt: iso(t), text, category: 'conversation', lang: 'en', searchBody: text, mentions: [], replyToId: to, rawJson: {}, ...more });
  };
  const ids: number[] = [];
  const answers: number[] = [];
  const lines: [number, keyof typeof W.GROUPS, W.Who, string, string | undefined][] = [
    ...W.TALK.map(([d, h, g, w, q, a], i): [number, keyof typeof W.GROUPS, W.Who, string, string | undefined] => [at(d, h) + ((i * 7) % 50) * 60_000, g, w, q, a]),
    ...W.TODAY.map(([share, g, w, q, a]): [number, keyof typeof W.GROUPS, W.Who, string, string | undefined] => [midnight + (now - midnight) * share, g, w, q, a]),
  ];
  for (const [t, g, w, q, a] of lines) {
    const id = await say(W.GROUPS[g], w, q, t);
    ids.push(id);
    if (a) answers.push(await answer(W.GROUPS[g], a, id, Math.min(now - 1000, t + 9_000)));
  }
  // One conversation that goes on for a while, by name and by replies.
  const minute = Math.min(60_000, (now - midnight) * 0.01);
  for (const [i, [w, how, q, a]] of W.CONVERSATION.entries()) {
    const t = midnight + (now - midnight) * 0.7 + i * minute;
    const id = await say(W.GROUPS.cafe, w, q, t, undefined, how === 'reply' ? `sample-turn-${String(i - 1)}` : undefined);
    await answer(W.GROUPS.cafe, a, id, t + minute / 6, { sharedMsgId: `sample-turn-${String(i)}` });
  }
  const pictures = [
    await say(W.GROUPS.cafe, 'alva', 'The harbour, just after five.', at(1, 17), { bytes: await landscape(20, 1200, 800, true), type: 'image', ext: '.jpg' }),
    await say(W.GROUPS.garden, 'greta', 'The new shelf is up.', at(3, 11), { bytes: await still(28), type: 'image', ext: '.jpg' }),
    await say(W.GROUPS.cafe, 'hugo', 'From the hill, on the way home.', at(5, 18), { bytes: await landscape(330), type: 'image', ext: '.jpg' }),
    await say(W.GROUPS.garden, 'ebba', null, at(8, 15), { bytes: await still(74, 900, 1100), type: 'image', ext: '.jpg' }),
    await say(W.GROUPS.cafe, 'farid', 'Not for the stream: I have not asked yet.', at(2, 16), { bytes: await landscape(268, 900, 600), type: 'image', ext: '.jpg' }),
  ];

  /* ── music ── */
  const tracks: number[] = [];
  let voice = '';
  for (const [i, s] of W.SONGS.entries()) {
    const made = await song(work, `song-${String(i)}`, s.key, s.beat, s.seconds);
    if (i === 5) voice = made;
    const dir = join(roots.music, String(i + 1));
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${s.name.toLowerCase().replace(/[^a-z]+/g, '-')}.mp3`);
    writeFileSync(file, bytesOf(made));
    const picture = join(dir, 'cover.jpg');
    if (i !== 4) writeFileSync(picture, await cover(s.hue));
    const id = await insertTrack(db, { kind: s.kind ?? 'music', title: s.name, artist: s.artist, album: s.album, genre: s.genre, durationSeconds: s.seconds, filePath: file, fileSize: statSync(file).size, mime: 'audio/mpeg', coverPath: i === 4 ? null : picture, publicPlay: i < 2 });
    tracks.push(id);
    if (i === 0) {
      const meter = levelMeter();
      const pcm = readFileSync(join(work, `song-${String(i)}.raw`));
      const up = new Float32Array(pcm.length);
      for (let k = 0; k < up.length; k++) up[k] = pcm.readInt16LE((k >> 1) * 2) / 32768;
      meter.add(up);
      const { bass, high } = meter.done();
      await db.query('INSERT INTO cinderella_track_levels (track_id, file_path, fps, bass, high) VALUES ($1, $2, 60, $3, $4)', [id, file, Buffer.from(shapeLevels(bass)).toString('base64'), Buffer.from(shapeLevels(high)).toString('base64')]);
    }
  }
  const evening = await createPlaylist(db, 'Evening at the café');
  const morning = await createPlaylist(db, 'Slow mornings');
  await setPlaylistTracks(db, evening, tracks.slice(0, 5));
  await setPlaylistTracks(db, morning, [tracks[2] as number, tracks[0] as number]);
  const slot = await assignPlaylist(db, first, evening);
  await assignPlaylist(db, first, morning);
  await setAssignmentCadence(db, slot, { destGroupId: W.GROUPS.cafe, intervalMinutes: 240, messageCount: 40 });
  for (let i = 0; i < 26; i++) await recordPlay(db, { trackId: tracks[(i * i) % 5] as number, botProfileId: first, groupId: i % 3 ? W.GROUPS.cafe : W.GROUPS.garden, assignmentId: slot, requested: i % 4 !== 0, kindAtPlay: 'music', memberId: null, playedAt: new Date(now - i * 9 * HOUR) });
  const wish = await say(W.GROUPS.cafe, 'carla', 'Cinderella, play Lights on the Pier.', at(1, 21));
  const played = await answer(W.GROUPS.cafe, 'Lights on the Pier, The Quiet Lanterns', wish, at(1, 21) + 6_000, { category: 'music', musicTrackId: tracks[3] as number });
  await say(W.GROUPS.cafe, 'jonas', null, at(4, 20), { bytes: bytesOf(voice), type: 'voice', ext: '.mp3' });
  const reel = await film(work, 'film', await landscape(20, 1200, 800, true), voice, 960, 540);
  const clip = await say(W.GROUPS.cafe, 'deniz', 'Six quiet seconds from the ferry.', at(2, 8), { bytes: bytesOf(reel), type: 'video', ext: '.mp4' });

  /* ── reactions ── */
  const react = async (id: number, r: Reaction, n: number): Promise<void> => {
    const m = await one<{ group_id: string; group_msg_id: string }>('SELECT group_id, group_msg_id FROM messages WHERE id = $1', [id]);
    for (const w of agreed.slice(0, n)) await applyReaction(db, { groupId: Number(m.group_id), groupMsgId: Number(m.group_msg_id), memberId: W.memberId(w), reaction: r, at: iso(now), added: true });
  };
  await react(pictures[0] as number, '❤', 8);
  await react(pictures[1] as number, '👍', 4);
  await react(pictures[2] as number, '❤', 5);
  await react(played, '❤', 6);
  await react(clip, '🚀', 3);
  await react(answers.at(-1) as number, '😂', 7);
  await react(answers.at(-1) as number, '❤', 2);
  await react(answers[2] as number, '😂', 5);
  await react(ids.at(-3) as number, '👍', 3);

  /* ── channels ── */
  const keys: string[] = [];
  const publicIds: string[] = [];
  for (const c of W.CHANNELS.slice(0, 2)) {
    await upsertBridgeChannel(db, { botProfileId: first, sourceGroupId: c.id, channelName: c.name, link: c.link });
    const key = channelKeyFor(c.link, first, c.id);
    keys.push(key);
    publicIds.push((await ensureChannelPublication(db, key, c.name)).publicId);
    await setChannelPublication(db, key, { publish: true }, ACTOR);
  }
  const signs: [string | null, number, number, number][] = [
    ...W.CHANNELS.slice(0, 2).map((c, i): [string, number, number, number] => [keys[i] as string, c.id, c.hue, c.sign]),
    [null, W.GROUPS.cafe, 20, 4], [null, W.GROUPS.garden, 120, 3], [null, W.GROUPS.workshop, 262, 1],
  ];
  for (const [channelKey, groupId, hue, kind] of signs) await noteSource(db, { channelKey, groupId, image: `data:image/png;base64,${(await sign(hue, kind)).toString('base64')}` });
  const route = async (channel: number, dest: number, o: { interval: number; enabled?: boolean }): Promise<number> => {
    const id = await insertBridgeMapping(db, { botProfileId: first, sourceGroupId: W.CHANNELS[channel]?.id as number, destGroupId: dest, intervalMinutes: o.interval, messageCount: o.interval === 0 ? null : 30, maxAgeHours: 48, maxRepeats: o.interval === 0 ? 1 : 3 });
    if (o.enabled === false) await db.query('UPDATE cinderella_bridge_mappings SET enabled = FALSE WHERE id = $1', [id]);
    return id;
  };
  const routes = [await route(0, W.GROUPS.cafe, { interval: 120 }), await route(1, W.GROUPS.cafe, { interval: 0 })];
  await route(0, W.GROUPS.garden, { interval: 240, enabled: false });
  for (const [i, p] of W.CHANNEL_POSTS.entries()) {
    const c = W.CHANNELS[p.channel];
    const key = keys[p.channel] as string;
    const t = p.days === 0 ? midnight + (now - midnight) * 0.5 : at(p.days, p.hour);
    const shared = `sample-post-${String(i)}`;
    const post = await insertBridgePost(db, { botProfileId: first, sourceGroupId: c.id, sharedMsgId: shared, itemId: 9_100 + i, text: p.text, postedAt: new Date(t) });
    if (p.picture !== undefined) {
      const file = join(roots.bridge, `post-${String(i)}.jpg`);
      writeFileSync(file, await landscape(p.picture, 1080, 720, p.channel === 1));
      await setPostMedia(db, post.id, { state: 'stored', path: file, mime: 'image/jpeg', size: statSync(file).size });
    }
    await db.query('UPDATE cinderella_bridge_posts SET first_seen_at = $2 WHERE id = $1', [post.id, iso(t + 4_000)]);
    await touchChannelPostAt(db, first, c.id, new Date(t));
    if (i === W.CHANNEL_POSTS.length - 2) continue; // one still waits for its hour
    const message = await answer(W.GROUPS.cafe, `${p.text}\n📣 From the channel ${c.name}, @day-${String(p.days)}@`, null, t + 60_000, { category: 'bridge', bridgeChannelKey: key, bridgeChannelName: c.name, searchBody: `${p.text} From the channel ${c.name}`, footLines: [1] });
    await recordBridgeForward(db, { mappingId: routes[p.channel] as number, postId: post.id, kind: 'featured', sentItemId: item, sentSharedMsgId: `sample-sent-${String(i)}`, origin: buildOrigin({ channelKey: key, channelName: c.name, postedAt: new Date(t), sharedMsgId: shared }), messageId: message });
    await db.query('UPDATE cinderella_bridge_posts SET repeats_done = 1 WHERE id = $1', [post.id]);
    // Once at once, or every time it has: then nothing of it waits any more.
    if (p.channel === 1 || p.days > 1) await resolveBridgePost(db, post.id, 'completed', false, null);
    await db.query('UPDATE cinderella_bridge_forwards SET sent_at = $2 WHERE post_id = $1', [post.id, iso(t + 60_000)]);
  }
  await archiveCarriedPosts({ db, archiveMediaRoot: roots.media });
  const old = await insertBridgePost(db, { botProfileId: first, sourceGroupId: 901, sharedMsgId: 'sample-post-old', itemId: 9_050, text: 'The road along the river is closed for one morning.', postedAt: new Date(now - 20 * DAY) });
  await resolveBridgePost(db, old.id, 'aged-out', true, routes[0] as number);

  /* ── waiting for the operator ── */
  await createRequest(db, { kind: 'standing', state: 'pending', memberId: W.memberId('farid'), groupId: W.GROUPS.cafe, displayName: 'Farid', withPicture: true, withReactions: true, source: 'natural', lang: 'en', termsVersion: 1, requestedAt: ago(0, 6) });
  await createRequest(db, { kind: 'single', state: 'pending', memberId: W.memberId('kaya'), groupId: W.GROUPS.garden, displayName: 'Kaya', messageId: ids[29] as number, source: 'natural', lang: 'en', termsVersion: 1, requestedAt: ago(0, 2) });
  const done = await createRequest(db, { kind: 'standing', state: 'pending', memberId: W.memberId('luca'), groupId: W.GROUPS.cafe, displayName: 'Luca', withPicture: false, withReactions: true, source: 'natural', lang: 'en', termsVersion: 1, requestedAt: ago(9) });
  await markDecided(db, done.id, 'approved', ACTOR, null);
  await createReport(db, { messageId: ids[8] as number, reason: 'other', note: 'Sample report: this looks like advertising to me.', reporterHash: 'sample-reporter', reporterSource: 'sample-source' });
  await placeHold(db, ids[8] as number, 'report', new Date(now + 26 * DAY));
  await setModerationState(db, ids[12] as number, 'rejected');
  await db.query('UPDATE messages SET group_deleted = TRUE WHERE id = $1', [ids[10]]);

  /* ── moderation ── */
  for (let i = 0; i < 9; i++) {
    const who: W.Who = i % 3 === 0 ? 'hugo' : 'farid';
    await recordViolation(db, { botProfileId: first, groupId: W.GROUPS.cafe, memberId: W.memberId(who), memberDisplayName: W.MEMBERS[who], memberRole: 'member', type: 'nickname' });
  }
  for (const [action, n, threshold] of [['warn', 3, 3], ['warn', 4, 3], ['mute', 6, 6]] as const) {
    await recordSanction(db, { botProfileId: first, groupId: W.GROUPS.cafe, memberId: W.memberId('farid'), memberDisplayName: 'Farid', memberRole: 'member', action, violationType: 'nickname', violationCount: n, windowSeconds: 3600, rungThreshold: threshold, reason: `Used a nickname ${String(n)} times within an hour.`, mode: 'observed', spoken: action === 'warn' });
  }
  await db.query(`UPDATE cinderella_violations SET at = now() - (id * interval '5 hours')`);
  await db.query(`UPDATE cinderella_sanctions SET decided_at = now() - (id * interval '7 hours'), spoken_at = CASE WHEN spoken_at IS NULL THEN NULL ELSE now() - (id * interval '7 hours') END`);

  await db.query("UPDATE cinderella_bot_profiles SET moderation_mode = 'enforce' WHERE id = $1", [first]);
  await recordEnforcedSanction(db, { botProfileId: first, groupId: W.GROUPS.cafe, memberId: W.memberId('hugo'), memberDisplayName: 'Hugo', memberRole: 'member', action: 'mute', violationType: 'nickname', violationCount: 6, windowSeconds: 3600, rungThreshold: 6, reason: 'Used a nickname 6 times within an hour.', spoken: false, previousRole: 'member', groupMemberId: 4007, enforcedAt: new Date(now - 14 * 60_000), expiresAt: new Date(now + 46 * 60_000) });
  await db.query("UPDATE cinderella_sanctions SET decided_at = enforced_at WHERE mode = 'enforced'");
  const list = await createCinderellaProfile(db, { slug: 'quiet-rooms', displayName: 'Quiet rooms' }, ACTOR);
  const quiet = await addCinderellaGroup(db, { profileId: list, simplexGroupId: W.GROUPS.workshop, localDisplayName: W.GROUP_NAMES[9] as string, kind: 'member' }, ACTOR);
  await upsertCinderellaGroupAuthority(db, { groupId: quiet, simplexMemberId: W.memberId('hugo'), displayLabel: 'Hugo', role: 'blocked' }, ACTOR);

  /* ── contacts, invitations, rooms ── */
  await db.query(`INSERT INTO cinderella_bot_contact_requests (bot_profile_id, contact_request_id, simplex_user_id, requester_name, received_at) VALUES ($1, 71, 1, 'Nils', $2), ($1, 72, 1, 'Orla', $3)`, [first, ago(1), ago(0, 3)]);
  await db.query(`INSERT INTO cinderella_bot_group_invitations (bot_profile_id, group_id, simplex_user_id, group_name, inviter_name, invited_as_role, received_at) VALUES ($1, 21, 1, 'Rowing Club', 'Pella', 'member', $2)`, [first, ago(0, 8)]);
  for (const [i, [b, user, g, change]] of ([[first, 1, 1, 'joined'], [first, 1, 4, 'joined'], [first, 1, 1, 'left'], [first, 1, 6, 'joined'], [first, 1, 9, 'joined'], [second, 2, 12, 'joined']] as const).entries()) {
    await recordMembershipChange(db, { botProfileId: b, simplexUserId: user, groupId: g, groupName: W.GROUP_NAMES[g] as string, change, how: i % 2 ? 'invitation' : 'link' });
  }
  await db.query(`UPDATE cinderella_bot_group_memberships SET at = now() - ((40 - id * 4) * interval '1 day')`);
  for (const [i, w] of (['luca', 'kaya', 'jonas', 'ines'] as const).entries()) await claimGreeting(db, { memberId: W.memberId(w), botProfileId: first, groupId: W.GROUPS.cafe, groupName: W.GROUP_NAMES[4] as string, memberName: W.MEMBERS[w], isReturning: i === 2, route: i === 3 ? 'suppressed' : 'group', reason: i === 3 ? 'predates-bot' : null });
  await db.query(`UPDATE cinderella_welcome_greetings SET greeted_at = now() - (id * interval '2 days')`);

  /* ── a public name ── */
  const publicName = await addPublicName(db, { name: 'Selma Quist', meaning: 'the musician', about: 'Plays the harbour festival every August.' }, ACTOR);
  await db.query('UPDATE cinderella_public_names SET created_at = $2, checked_at = now() WHERE id = $1', [publicName, ago(6)]);
  await proposeOwnName(db, { botProfileId: first, groupId: W.GROUPS.cafe, groupName: W.GROUP_NAMES[4] as string, memberId: W.memberId('ines'), displayName: W.MEMBERS.ines }, 'the painter');

  /* ── knowledge ── */
  const knowledge = new KnowledgeService({
    db, settings: () => plugins.getKnowledge(), transaction: singleConnectionTransaction(db),
    embedder: new Embedder({ config: { baseUrl: 'http://127.0.0.1:11434', timeoutMs: 1000 }, embedImpl: (inputs) => Promise.resolve(inputs.map(sampleEmbedding)) }),
  });
  setKnowledgeService(knowledge);
  for (const d of W.DOCUMENTS) {
    const stored = await upsertDocument(db, { title: d.title, sourceName: d.file, contentType: 'text/markdown', body: d.text, checksum: checksumOf(d.text) });
    await knowledge.ingest(stored.id);
    if (d.grant) await setGrant(db, stored.id, first, true);
  }

  /* ── one law switched off for the second bot, and a few changes on the record ── */
  const law = await one<{ id: string; rule_text: string; enabled: boolean; ord: number; nameable: boolean }>(`SELECT id, rule_text, enabled, ord, nameable FROM cinderella_prompt_rules WHERE tier = 'standard' AND enabled AND nameable AND NOT critical ORDER BY ord LIMIT 1`);
  await setOverrideRecorded(db, { botProfileId: second, ruleId: law.id, enabled: false, text: null, sharedText: law.rule_text, sharedEnabled: law.enabled, sharedOrd: Number(law.ord), sharedNameable: law.nameable }, ACTOR);
  const { rows: told } = await db.query<{ id: string }>('SELECT id FROM cinderella_prompt_rules WHERE nameable ORDER BY ord LIMIT 6');
  for (const [i, r] of told.entries()) await db.query(`INSERT INTO cinderella_rule_invocations (rule_id, group_id, kind, category, occurred_at) VALUES ($1, $2, $4, NULL, $3)`, [r.id, W.GROUPS.cafe, ago(i, 2), i % 2 ? 'disclosure' : 'moderation']);
  // The coins are made up as well: the shipped ones are real, with real addresses.
  await db.query('DELETE FROM asset_mappings');
  for (const [i, c] of W.COINS.entries()) await db.query('INSERT INTO asset_mappings (symbol, display_name, chain, contract, provider_ids, source, locked, resolved_by, last_used_at, created_at) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10)', [c.symbol, c.name, c.chain, c.contract, JSON.stringify({ coingecko: c.id }), c.source, c.source === 'manual', ACTOR, ago(i, 3), ago(20 - i)]);
  await writeAudit(db, ACTOR, 'local-ai.routing.update', 'local-ai', { intentModel: 'qwen3:8b', replyModel: 'qwen3:14b' });
  await writeAudit(db, ACTOR, 'local-ai.toggle', 'local-ai', { enabled: true, intentModel: 'qwen3:14b', replyModel: 'qwen3:14b' });
  await writeAudit(db, ACTOR, 'auth.login', 'method:passkey', {});
  await writeAudit(db, ACTOR, 'publication.approved', `request:${String(done.id)}`, { kind: 'standing' });
  await db.query(`UPDATE audit_log SET at = now() - ((SELECT max(id) FROM audit_log) - id) * interval '97 minutes' - interval '11 minutes'`);
  await db.query(`INSERT INTO webauthn_credentials (credential_id, public_key, counter, transports, aaguid, name, backed_up, device_type, created_at, last_used_at) VALUES ('c2FtcGxlLXBhc3NrZXk', $1, 41, ARRAY['internal'], NULL, 'Laptop', TRUE, 'multiDevice', $2, $3)`, [Buffer.alloc(32), ago(60), ago(0, 4)]);

  /* ── the streams ── */
  const stream = (more: Partial<EmbedSettings>): EmbedSettings => ({
    ...DEFAULT_EMBED_SETTINGS, look: 'conversation', seamless: true, listenAlong: true, portraits, timeZone: 'Europe/Berlin',
    theme: { mode: 'dark', colorAccent: '#e8389f', colorBackground: '#04050d', colorText: '#ffffff' },
    attribution: { enabled: true, label: '(sample bot)', url: 'https://example.org/project' },
    seo: { ...DEFAULT_EMBED_SETTINGS.seo, description: 'What the harbour talks about. Sample data.' },
    ...more,
  });
  const main = await createEmbedInstance(db, 'Harbour stream', stream({
    groupIds: [W.GROUPS.cafe, W.GROUPS.garden, W.GROUPS.workshop], channelIds: [...publicIds].sort(),
    groupSize: { show: true, roles: true, bots: true },
    sources: { choose: true, groups: [{ id: 'sample-source-cafe-1', ids: [W.GROUPS.cafe], name: 'Harbour Café' }, { id: 'sample-source-garden', ids: [W.GROUPS.garden], name: 'Garden Club' }, { id: 'sample-source-works', ids: [W.GROUPS.workshop], name: 'Workshop' }], channels: {} },
  }));
  const garden = await createEmbedInstance(db, 'Garden Club', stream({ look: 'rows', groupIds: [W.GROUPS.garden], theme: { mode: 'light', colorAccent: '#2f7d4f', colorBackground: '#ffffff', colorText: '#16201a' } }));
  // An address of its own for each, the same after every build.
  for (const [id, to] of [[main.id, 'harbour'], [garden.id, 'garden']]) await db.query('UPDATE embed_instances SET id = $2 WHERE id = $1', [id, to]);
  await db.query('UPDATE embed_instances SET last_visited_on = current_date, created_at = $1', [ago(30)]);
  await db.query(`UPDATE messages SET captured_at = sent_at + interval '2 seconds'`);
  await db.query('UPDATE cinderella_tracks SET uploaded_at = now() - ((10 - id) * interval \'2 days\')');
  await db.query('DELETE FROM jobs');
  await db.query('DELETE FROM admin_sessions');

  /* ── what lies beside the pages ── */
  const files: Seeded['files'] = new Map();
  const placed: Seeded['placed'] = [];
  const place = async (path: string, bytes: Buffer, seconds?: number): Promise<void> => {
    const ext = extname(path);
    const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}${ext}`;
    placed.push([path, name]);
    if (files.has(name)) return;
    const about: Omit<SampleFile, 'url'> = { mime: MIMES[ext] ?? 'application/octet-stream', size: bytes.length, ...(seconds ? { seconds } : {}) };
    if (about.mime.startsWith('image/')) {
      const p = sharp(bytes);
      const m = await p.metadata();
      const { data } = await p.resize(1, 1, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      Object.assign(about, { width: m.width, height: m.height, colour: [data[0], data[1], data[2]] });
    }
    files.set(name, { bytes, about });
  };
  for (const [kind, root] of Object.entries(roots)) {
    for (const f of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!f.isFile()) continue;
      const full = join(f.parentPath, f.name);
      const rel = relative(root, full).replace(/\\/g, '/');
      const track = kind === 'music' && rel.endsWith('.mp3') ? W.SONGS[Number(rel.split('/')[0]) - 1] : undefined;
      await place(`${W.ROOT}/${kind}/${rel}`, readFileSync(full), track?.seconds);
    }
  }
  // Two that nothing holds yet: a video the panel makes on request, and a picture.
  files.set('sample-film.mp4', { bytes: bytesOf(reel), about: { mime: 'video/mp4', size: statSync(reel).size, width: 960, height: 540, seconds: 6 } });

  const snapshot = await snapshotOf(pg as never, now);
  // Paths of this machine become paths of the sample world.
  const here = JSON.stringify(folder).slice(1, -1);
  const text = JSON.stringify(snapshot.tables).split(JSON.stringify(here).slice(1, -1)).join(W.ROOT).split(here).join(W.ROOT);
  snapshot.tables = JSON.parse(text, (_k, v: unknown) => (typeof v === 'string' && (v.startsWith(W.ROOT) || /^\d{4}\\\d\d\\/.test(v)) ? v.replace(/\\/g, '/') : v)) as Snapshot['tables'];
  await pg.close();
  return { snapshot, files, placed, streams: [{ id: 'harbour', name: 'Harbour stream' }, { id: 'garden', name: 'Garden Club' }] };
}
