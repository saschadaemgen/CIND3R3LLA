/**
 * A stream chooses its channels like its groups (CCB-S6-038, D-299).
 *
 * The real bridge tick, the real routes and the real Admin Panel form over PGlite, with a core
 * and a transport that do what they are told here. What it cannot show: a real channel, and how
 * the page looks.
 *
 *   npx tsx scripts/verify-stream-channels.ts
 */

import { existsSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { ADA, BOB, buildStage, DEMO, FOREIGN } from './lib/full-view-stage.js';
import { signIn } from './lib/admin-form.js';
import { refreshCaptureRooms } from '../src/capture/room-service.js';
import { setGroupSizeSource } from '../src/capture/group-size.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS, getEmbedInstance, normalizeEmbedSettings } from '../src/db/embeds.js';
import { applyReaction } from '../src/db/reactions.js';
import { decodeCursor, listPublishedItems, selectionFilters } from '../src/db/public-archive.js';
import { insertBridgeMapping, listBridgeMappings, upsertBridgeChannel } from '../src/plugins/channel-bridge/store.js';
import { ensureChannelPublication, setChannelPublication } from '../src/plugins/channel-bridge/publication.js';
import { channelKeyFor } from '../src/plugins/channel-bridge/origin.js';
import {
  intakeChannelDeletion,
  intakeChannelEdit,
  intakeChannelPost,
  propagateForPost,
  runBridgeTick,
  type BridgeDeps,
} from '../src/plugins/channel-bridge/service.js';
import type { ChannelPost } from '../src/bot/parse.js';
import { tempDir } from './lib/temp.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const CRIER = 77;
const HARBOUR = 78;
const HALF = 88;
const LINK = 'https://simplex.chat/c#crier-placeholder';
const LINK2 = 'https://simplex.chat/c#harbour-placeholder';
const LINK3 = 'https://simplex.chat/c#half-placeholder';
const SECRET = 'EXIF-CHANNEL-MARKER';
const ALL = ['text', 'image', 'video', 'voice', 'link', 'file'] as const;

async function main(): Promise<void> {
  const stage = await buildStage();
  const { app, db, archive } = stage;
  const get = (url: string) => app.inject({ url });
  const n = async (sql: string, p: unknown[] = []): Promise<number> => Number((await db.query<{ n: string }>(sql, p)).rows[0]?.n);

  /* ── the core, as far as the console and the member number ask it ──────── */
  const bot = Number((await db.query<{ id: string }>('SELECT id FROM cinderella_bot_profiles ORDER BY id LIMIT 1')).rows[0]?.id ??
    (await db.query<{ id: string }>(`INSERT INTO cinderella_bot_profiles (slug, display_name, enabled) VALUES ('stage','Stage',TRUE) RETURNING id`)).rows[0]?.id);
  const channel = (groupId: number, name: string, link: string, status = 'connected') => ({
    groupId, localDisplayName: name, useRelays: true, viaGroupLinkUri: link,
    groupProfile: { displayName: name, publicGroup: { groupType: 'channel' } }, membership: { memberStatus: status, memberRole: 'observer' },
  });
  const group = (groupId: number, name: string) => ({
    groupId, localDisplayName: name, groupProfile: { displayName: name }, membership: { memberStatus: 'connected', memberRole: 'member' },
  });
  let groups: object[] = [group(DEMO, 'Demo group'), group(FOREIGN, 'Other group'), channel(CRIER, 'TownCrier', LINK), channel(HARBOUR, 'Harbour', LINK2), channel(HALF, 'HalfJoined', LINK3, 'unknown')];
  const core = {
    listGroups: async () => groups as never[],
    listMembers: async (_u: number, g: number) =>
      Array.from({ length: g === DEMO ? 11 : 7 }, (_, i) => ({ memberId: `m-${String(g)}-${String(i)}`, memberStatus: 'connected', memberRole: 'member' })),
  };
  const rooms = async (): Promise<void> => {
    await refreshCaptureRooms({ bots: [{ botProfileId: bot, simplexUserId: 1, displayName: 'Stage' }], ...core }, () => true, []);
    setGroupSizeSource(core);
  };
  await rooms();

  /* ── the bridge ─────────────────────────────────────────────────────────── */
  const bridgeRoot = tempDir('cinderella-channels-');
  let sent = 5000;
  let on = true;
  let clock = new Date('2026-08-05T18:00:00Z');
  const said: { group: number; item: number; text: string }[] = [];
  const withdrawn: number[] = [];
  const send = (g: number, text: string): never => {
    sent += 1;
    said.push({ group: g, item: sent, text });
    return {
      itemId: sent, sharedMsgId: `sent-${String(sent)}`,
      raw: {
        chatInfo: { type: 'group', groupInfo: { groupId: g, localDisplayName: 'g', groupProfile: { displayName: 'g' }, membership: { memberId: 'bot-id', localDisplayName: 'CIND3R3LLA', memberProfile: { displayName: 'CIND3R3LLA' } } } },
        chatItem: { chatDir: { type: 'groupSnd' }, meta: { itemId: sent, itemTs: clock.toISOString(), itemSharedMsgId: `sent-${String(sent)}` }, content: { type: 'sndMsgContent', msgContent: { type: 'text', text } } },
      },
    } as never;
  };
  const port = {
    sendText: async (g: number, t: string) => send(g, t),
    sendFile: async (g: number, _p: string, t: string) => send(g, t),
    updateText: async () => undefined,
    deleteBroadcast: async (_g: number, ids: readonly number[]) => void withdrawn.push(...ids),
  };
  const deps: BridgeDeps = {
    db, port: () => port as never, isEnabledFor: () => on,
    linesFor: () => ({ lang: 'en', attributionFor: (c) => `From the channel ${c}`, remainderLine: (c, k) => `${String(k)} more in ${c}` }),
    storeMedia: async (_b, postId, file) => {
      const path = join(bridgeRoot, `${String(postId)}-${file.fileName}`);
      writeFileSync(path, picture);
      return { path, mime: 'image/jpeg', size: picture.length };
    },
    maxFileBytes: () => 10_000_000, mediaRetention: () => ({ enabled: false, days: 30 }), mediaRoot: bridgeRoot,
    archiveMediaRoot: stage.mediaRoot, now: () => clock,
    fetchImpl: async () => { throw new Error('no network here'); },
  };
  const picture = await sharp({ create: { width: 640, height: 400, channels: 3, background: '#2266aa' } })
    .withExif({ IFD0: { Copyright: SECRET } }).jpeg().toBuffer();
  const post = (itemId: number, text: string, at: string, over: Partial<ChannelPost> = {}): ChannelPost => ({
    groupId: CRIER, channelName: 'TownCrier', itemId, sharedMsgId: `post-${String(itemId)}`, postedAt: at, text,
    file: undefined, isChannelGroup: true, viaLink: LINK, ...over,
  });
  const withPicture = { file: { fileId: 1, fileName: 'poster.jpg', fileSize: picture.length, sourcePath: undefined } };
  const tick = async (): Promise<void> => {
    clock = new Date(clock.getTime() + 61 * 60_000);
    await runBridgeTick(deps);
  };

  console.log('\n1. The setting');
  const norm = normalizeEmbedSettings({ channelIds: ['abcdefgh12345678', 'abcdefgh12345678', 'short', 7, "x'; DROP TABLE a;--"] });
  check('only public ids are kept, once each', JSON.stringify(norm.channelIds) === '["abcdefgh12345678"]', JSON.stringify(norm.channelIds));
  check('an instance stored before has none', normalizeEmbedSettings({}).channelIds.length === 0);

  const base = { ...DEFAULT_EMBED_SETTINGS, seamless: true, slideshow: { ...DEFAULT_EMBED_SETTINGS.slideshow, enabled: true } };
  await upsertBridgeChannel(db, { botProfileId: bot, sourceGroupId: CRIER, channelName: 'TownCrier', link: LINK });
  await upsertBridgeChannel(db, { botProfileId: bot, sourceGroupId: HARBOUR, channelName: 'Harbour', link: LINK2 });
  const crierKey = channelKeyFor(LINK, bot, CRIER);
  const harbourKey = channelKeyFor(LINK2, bot, HARBOUR);
  const crier = (await ensureChannelPublication(db, crierKey, 'TownCrier')).publicId;
  const harbour = (await ensureChannelPublication(db, harbourKey, 'Harbour')).publicId;
  const make = async (groupIds: number[], channelIds: string[]): Promise<string> =>
    (await createEmbedInstance(db, 'x', { ...base, groupIds, channelIds })).id;
  const demoOnly = await make([DEMO], []);
  const demoCrier = await make([DEMO], [crier]);
  const demoHarbour = await make([DEMO], [harbour]);
  const every = await make([], []);
  const everyCrier = await make([], [crier]);
  const state = async (id: string, q = ''): Promise<number[]> => (await get(`/embed/${id}/state${q}`)).json<{ ids: number[] }>().ids;
  const listed = async (id: string, extra: object = {}) => {
    const s = (await getEmbedInstance(db, id))?.settings;
    if (!s) throw new Error('no instance');
    return (await listPublishedItems(db, ALL, { ...selectionFilters(s), page: 1, pageSize: 100, ...extra })).items;
  };

  console.log('\n2. Carried several times, in the stream once');
  const before = await state(demoOnly);
  for (const [k, v] of [[CRIER, 1], [HARBOUR, 1]] as const) {
    const id = await insertBridgeMapping(db, { botProfileId: bot, sourceGroupId: k, destGroupId: DEMO, intervalMinutes: 60, messageCount: null, maxAgeHours: 48, maxRepeats: 3 });
    await db.query('UPDATE cinderella_bridge_mappings SET created_at = $2 WHERE id = $1', [id * v, clock]);
  }
  await intakeChannelPost(deps, bot, post(1, 'ALPHA market opens at nine https://example.org/market', '2026-08-04T15:00:00Z'));
  await intakeChannelPost(deps, bot, post(2, 'BRAVO poster', '2026-08-05T15:00:00Z', withPicture));
  await intakeChannelPost(deps, bot, post(9, 'HARBOUR closed', '2026-08-05T16:00:00Z', { groupId: HARBOUR, channelName: 'Harbour', viaLink: LINK2 }));
  // A channel that is carried into no group: its post waits, and has no row.
  await intakeChannelPost(deps, bot, post(20, 'NOBODY heard this', '2026-08-05T16:00:00Z', { groupId: 66, channelName: 'Unheard', viaLink: 'https://simplex.chat/c#unheard-placeholder' }));
  await tick();
  check('a post no group has heard has no row', (await n(`SELECT count(*) AS n FROM messages WHERE text_body LIKE '%NOBODY%'`)) === 0);
  check('a picture is cleaned when it is stored, not when somebody first asks for it', (await n(`SELECT count(*) AS n FROM messages WHERE channel_post AND media_path IS NOT NULL AND media_derived_path IS NOT NULL`)) === 1);
  check('carried, but the channel is not public: in no stream', !(await listed(demoCrier)).some((i) => i.channel) && (await n('SELECT count(*) AS n FROM messages WHERE channel_post')) === 3);
  await setChannelPublication(db, crierKey, { publish: true }, 'check');
  await setChannelPublication(db, harbourKey, { publish: true }, 'check');
  await tick();
  await tick();
  const announced = await n(`SELECT count(*) AS n FROM messages WHERE NOT channel_post AND bridge_channel_key = $1`, [crierKey]);
  check('CONTROL: the group heard it three times', announced === 3, String(announced));
  const items = (await listed(demoCrier)).filter((i) => i.channel);
  check('each post stands in the stream once, the one a digest only mentioned too', items.length === 2 && items.map((i) => i.textBody?.slice(0, 5)).join() === 'BRAVO,ALPHA', JSON.stringify(items.map((i) => i.textBody)));
  check('at the time it was written, between the members\' messages', items[0]?.sentAt === '2026-08-05T15:00:00.000Z' && (await listed(demoCrier)).map((i) => i.id).indexOf(items[0].id) > 0);
  const row = items[0]?.id ?? 0;
  const old = items[1]?.id ?? 0;
  // The same post through another record of the channel, as after a rejoin.
  await intakeChannelPost(deps, bot, post(501, 'BRAVO poster', '2026-08-05T15:00:00Z', { groupId: 99, sharedMsgId: 'post-2' }));
  await db.query('UPDATE cinderella_bridge_posts SET repeats_done = 1 WHERE source_group_id = 99');
  await tick();
  check('heard again after a rejoin: still one', (await n(`SELECT count(*) AS n FROM messages WHERE channel_post AND channel_post_ref = 'post-2'`)) === 1);
  const doubled = await db.query(`INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, raw_json, is_bot, bot_category, bot_lang, search_body, mentions_scanned, bridge_channel_key, bridge_channel_name, channel_post, channel_post_ref)
     SELECT 1234, 1, sender_member_id, sender_display_name, sent_at, type, raw_json, is_bot, bot_category, bot_lang, search_body, mentions_scanned, bridge_channel_key, bridge_channel_name, TRUE, channel_post_ref FROM messages WHERE id = $1`, [row]).then(() => 'taken', () => 'refused');
  check('COUNTER-TEST: a second row for one post is refused by the database', doubled === 'refused', doubled);

  console.log('\n3. Ticked shows, unticked does not');
  check('a stream of the group without a ticked channel is what it was', JSON.stringify(await state(demoOnly)) === JSON.stringify(before) && before.length > 5);
  check('the other channel\'s posts are not in it', !items.some((i) => i.textBody?.includes('HARBOUR')) && (await listed(demoHarbour)).filter((i) => i.channel).map((i) => i.textBody).join() === 'HARBOUR closed');
  check('no announcement stands beside the post', !(await listed(demoCrier)).some((i) => i.channel && !i.channelPost));
  await archive.save({ ...archive.get(), categories: { ...archive.get().categories, bridge: true } }, 'check');
  const everyOn = (await listed(every)).filter((i) => i.channel);
  check('a stream of every group, none ticked: the announcements as before, never the post', everyOn.length === 6 && everyOn.every((i) => !i.channelPost && i.isBot), String(everyOn.length));
  const everyTicked = (await listed(everyCrier)).filter((i) => i.channel);
  check('ticked there: the ticks alone decide', everyTicked.length === 2 && everyTicked.every((i) => i.channelPost), String(everyTicked.length));
  check('the operator\'s switch does not change a stream with a tick, nor one limited to a group', (await listed(demoCrier)).filter((i) => i.channel).length === 2 && JSON.stringify(await state(demoOnly)) === JSON.stringify(before));
  await archive.save({ ...archive.get(), categories: { ...archive.get().categories, bridge: false } }, 'check');
  check('switched off: the announcements go, the ticked posts stay', (await listed(every)).every((i) => !i.channel) && (await listed(everyCrier)).filter((i) => i.channel).length === 2);
  for (const path of [`/m/${String(row)}`, `/card/${String(row)}`, `/media/${String(row)}`, `/view/m${String(row)}`]) {
    const codes: number[] = [];
    for (const id of [demoCrier, everyCrier, demoOnly, demoHarbour, every]) codes.push((await get(`/embed/${id}${path}`)).statusCode);
    check(`${path.split('/')[1] ?? ''}: 200 where ticked, 404 where not`, codes.join() === '200,200,404,404,404', codes.join());
  }
  for (const path of ['', '?view=frame', '?view=teaser', '/page?dir=older', '/feed.xml', '/sitemap.xml', '/channels']) {
    const [w, wo] = [(await get(`/embed/${demoCrier}${path}`)).body, (await get(`/embed/${demoOnly}${path}`)).body];
    const holds = (b: string): boolean => b.includes(`msg-${String(row)}"`) || b.includes(`/m/${String(row)}`) || b.includes(`:${String(row)}</guid>`);
    const expected = path !== '?view=teaser' && path !== '/channels';
    check(`${path || 'the page'}: ${expected ? 'the post where ticked' : 'not the post'}, nothing where not`, holds(w) === expected && !holds(wo), `${String(holds(w))} ${String(holds(wo))}`);
  }
  const block = (await get(`/embed/${everyCrier}/channels`)).body;
  check('the announcement block of every group holds the announcements and not the post beside them', block.includes('BRAVO poster') && !block.includes(`msg-${String(row)}"`));

  console.log('\n4. Named as coming from the channel');
  const card = (await get(`/embed/${demoCrier}/card/${String(row)}?view=frame`)).json<{ html: string }>().html;
  check('its name, the word Channel, and not CIND3R3LLA', card.includes('>TownCrier</strong>') && /class="chan"><svg[^>]*>.*?<\/svg>Channel</.test(card) && !card.includes('from-bot') && !card.includes('/avatar'));
  const other = (await get(`/embed/${demoCrier}/card/${String(stage.ids.text)}?view=frame`)).json<{ html: string }>().html;
  check('CONTROL: a member\'s post does not say Channel', other.includes('Ada') && !other.includes('class="chan"'));
  await setChannelPublication(db, crierKey, { anonymise: true }, 'check');
  const hidden = await Promise.all(['', '/page?dir=older', `/m/${String(row)}`, `/view/m${String(row)}`, '/feed.xml'].map(async (p) => (await get(`/embed/${demoCrier}${p}`)).body));
  check('published unnamed: the name is nowhere', hidden.every((b) => !b.includes('TownCrier')) && hidden[0]?.includes('A channel') === true);
  await setChannelPublication(db, crierKey, { anonymise: false }, 'check');

  console.log('\n5. Its picture, cleaned');
  const media = await get(`/embed/${demoCrier}/media/${String(row)}`);
  check('served, a picture, without its metadata', media.statusCode === 200 && String(media.headers['content-type']).startsWith('image/') && !media.rawPayload.includes(SECRET));
  check('CONTROL: the channel\'s file carries it', picture.includes(SECRET));
  for (const f of readdirSync(bridgeRoot)) unlinkSync(join(bridgeRoot, f));
  check('the bridge\'s own copy gone: still served', (await get(`/embed/${demoCrier}/media/${String(row)}`)).statusCode === 200);

  console.log('\n6. A post like any other');
  const found = async (extra: object): Promise<string> => (await listed(demoCrier, extra)).map((i) => i.id).join();
  check('search', (await found({ q: 'BRAVO' })) === String(row) && (await found({ q: 'ALPHA market' })) === String(old));
  check('kind of post: a picture, and a link', (await found({ type: 'image' })).split(',').includes(String(row)) && (await found({ type: 'link' })).split(',').includes(String(old)));
  check('the filter by channel', (await found({ channels: [crier] })) === `${String(row)},${String(old)}` && (await found({ channels: [harbour] })) === '');
  const lead = said.filter((s) => s.text.startsWith('BRAVO'));
  for (const s of lead) await applyReaction(db, { groupId: DEMO, groupMsgId: s.item, memberId: ADA, reaction: '🚀', at: '2026-09-01T00:00:00Z', added: true });
  await applyReaction(db, { groupId: DEMO, groupMsgId: lead[0]?.item ?? 0, memberId: BOB, reaction: '🚀', at: '2026-09-01T00:00:00Z', added: true });
  const reacted = (await listed(demoCrier)).find((i) => i.id === row);
  check('reactions in the group count under the post, a member once for all repeats', lead.length === 3 && JSON.stringify(reacted?.reactions) === '[{"reaction":"🚀","total":2}]', JSON.stringify(reacted?.reactions));
  const rated = (await listed(demoCrier, { rated: 'all' })).map((i) => i.id);
  check('best rated: beside the picture with three, above every post with none', rated.indexOf(row) === 1 && rated[0] === stage.ids.portrait, rated.join());
  await applyReaction(db, { groupId: DEMO, groupMsgId: lead[0]?.item ?? 0, memberId: BOB, reaction: '🚀', at: '2026-09-01T00:00:00Z', added: false });
  check('a reaction taken back leaves the post too', (await listed(demoCrier)).find((i) => i.id === row)?.reactions[0]?.total === 1);
  const view = (await get(`/embed/${demoCrier}/view/m${String(row)}?show=1`)).json<{ name: string; bot: boolean; prev: string | null; next: string | null; show: boolean }>();
  check('the full view and the slideshow: its name, neighbours on both sides', view.name === 'TownCrier' && !view.bot && view.prev !== null && view.next !== null && view.show, JSON.stringify(view));
  const back = (await get(`/embed/${demoCrier}/view/${view.next ?? ''}?show=1`)).json<{ prev: string | null }>();
  check('and its neighbour leads back to it', back.prev === `m${String(row)}`, String(back.prev));
  check('a place in the stream like any other', decodeCursor(reacted?.cursor ?? '')?.id === row);

  console.log('\n7. Changed and deleted in the channel');
  const edited = await intakeChannelEdit(deps, bot, post(1, 'ALPHA market opens at TEN https://example.org/ten', '2026-08-04T15:00:00Z'));
  const now1 = (await listed(demoCrier)).find((i) => i.id === old);
  check('changed: the stream says the new words and the new link', now1?.textBody?.includes('TEN') === true && now1.links.map((l) => l.url).join() === 'https://example.org/ten' && (await found({ q: 'nine' })) === '', JSON.stringify(now1?.textBody));
  await propagateForPost(deps, edited ?? 0, 'edit');
  check('and so do the archived announcements', (await n(`SELECT count(*) AS n FROM messages WHERE NOT channel_post AND text_body LIKE '%opens at nine%'`)) === 0 && (await n(`SELECT count(*) AS n FROM messages WHERE NOT channel_post AND text_body LIKE '%opens at TEN%'`)) > 0);
  const gone = await intakeChannelDeletion(deps, bot, CRIER, [2]);
  check('deleted: out of the stream at once, by every address', !(await state(demoCrier)).includes(row) && (await get(`/embed/${demoCrier}/m/${String(row)}`)).statusCode === 404 && (await get(`/embed/${demoCrier}/media/${String(row)}`)).statusCode === 404);
  check('COUNTER-TEST: the other post stays', (await state(demoCrier)).includes(old));
  await propagateForPost(deps, gone[0] ?? 0, 'withdraw');
  check('its words are in no archived announcement either', (await n(`SELECT count(*) AS n FROM messages WHERE NOT channel_post AND NOT group_deleted AND text_body LIKE '%BRAVO%'`)) === 0);
  // An announcement that held only the deleted post.
  const harbourGone = await intakeChannelDeletion(deps, bot, HARBOUR, [9]);
  await propagateForPost(deps, harbourGone[0] ?? 0, 'withdraw');
  check('an announcement with nothing left in it is gone from the archive\'s public part', withdrawn.length > 0 && (await n(`SELECT count(*) AS n FROM published_messages WHERE text_body LIKE '%HARBOUR%'`)) === 0);
  await tick();
  check('and no later pass brings it back', !(await state(demoCrier)).includes(row));
  on = false;
  await intakeChannelDeletion(deps, bot, CRIER, [1]);
  check('deleted while the bridge is switched off: gone too', !(await state(demoCrier)).includes(old));
  on = true;

  console.log('\n8. The number of members');
  const size = async (groupIds: number[], channelIds: string[]): Promise<number | null> => {
    const e = await createEmbedInstance(db, 'size', { ...base, groupIds, channelIds, groupSize: { show: true, roles: false } });
    return (await get(`/embed/${e.id}/members`)).json<{ size: { members: number } | null }>().size?.members ?? null;
  };
  check('one group and two channels: the group\'s', (await size([DEMO], [crier, harbour])) === 12);
  check('a channel still stored among the groups does not switch it off', (await size([DEMO, CRIER], [])) === 12);
  check('COUNTER-TEST: two groups have no one size, and a channel alone has none', (await size([DEMO, FOREIGN], [crier])) === null && (await size([CRIER], [])) === null);

  console.log('\n9. The Admin Panel: groups and channels apart');
  const admin = await signIn(app, 'operator', 'verify-full-view-password');
  const part = (page: string, title: string): string => {
    const at = page.indexOf(`>${title}<`);
    return page.slice(at, page.indexOf('</section>', at));
  };
  const fresh = await createEmbedInstance(db, 'Demo Chat', { ...base, groupIds: [DEMO] });
  const url = `/embeds/${fresh.id}`;
  const at = `/publishing/streams/${fresh.id}`;
  const stored = async (id = fresh.id) => (await getEmbedInstance(db, id))?.settings ?? base;
  let page = await admin.get(at);
  check('no channel is offered as a group, not even one the bridge does not know', part(page, 'Groups in this stream').includes('Demo group') && !/TownCrier|Harbour|HalfJoined/.test(part(page, 'Groups in this stream')));
  check('every channel is offered as one, that one too', ['TownCrier', 'Harbour', 'HalfJoined'].every((x) => part(page, 'Channels in this stream').includes(x)) && !part(page, 'Channels in this stream').includes('Demo group'));
  // The settings form and the steps are two forms now (CCB-S6-035): a step button names the
  // steps form, so Enter in a field of the settings form can press none of them.
  const settingsForm = page.slice(page.indexOf(`action="${url}"`), page.indexOf('</form>', page.indexOf(`action="${url}"`)));
  const ownButtons = [...settingsForm.matchAll(/<button\b[^>]*>/g)].map((m) => m[0]).filter((b) => !/\sform="/.test(b) && !/\stype="button"/.test(b));
  check('the first button of the form, which Enter presses, is a plain Save', ownButtons.length > 0 && ownButtons.every((b) => /type="submit"/.test(b) && !/\sname=/.test(b)));
  const stepButtons = (p: string): string[] => [...p.matchAll(/<button\b[^>]*name="step"[^>]*>/g)].map((m) => m[0]);
  const stepsForm = (p: string): string => /<form\b[^>]*id="stream-steps"[^>]*>[\s\S]*?<\/form>/.exec(p)?.[0] ?? '';
  const half = /value="(new:\d+:88)"/.exec(page)?.[1] ?? '';
  await admin.save(url, page, { channels: half });
  page = await admin.get(at);
  const halfId = (await stored()).channelIds[0];
  check('ticked and saved: it has an identity now, and the line says it was never joined', halfId !== undefined && part(page, 'Channels in this stream').includes('never finished') && !page.includes(`carry:${halfId}`) && !page.includes(`publish:${halfId}`));
  check('the groups are untouched', JSON.stringify((await stored()).groupIds) === `[${String(DEMO)}]`);

  await db.query('DELETE FROM cinderella_bridge_mappings');
  await setChannelPublication(db, crierKey, { publish: false }, 'check');
  await admin.save(url, page, { channels: crier });
  page = await admin.get(at);
  let lines = part(page, 'Channels in this stream');
  check('every step button belongs to the steps form, which says it is a step and carries the token', stepButtons(page).length >= 2 && stepButtons(page).every((b) => b.includes('form="stream-steps"')) && stepsForm(page).includes(`action="${url}"`) && stepsForm(page).includes('name="part" value="step"') && /name="_csrf" value="[a-f0-9]{64}"/.test(stepsForm(page)) && page.indexOf('id="stream-steps"') > page.indexOf(`action="${url}"`));
  check('ticked: both missing steps are said and offered on the spot', lines.includes('It goes into no group yet') && lines.includes(`value="carry:${crier}"`) && lines.includes('Not public yet') && lines.includes(`value="publish:${crier}"`));
  check('nothing was made public or carried by ticking', (await n('SELECT count(*) AS n FROM cinderella_bridge_mappings')) === 0 && (await n('SELECT count(*) AS n FROM cinderella_bridge_channel_publication WHERE channel_key = $1 AND publish', [crierKey])) === 0);
  check('the bridge is off for this bot, and that is said', lines.includes('switched off for this bot'));
  await db.query(`INSERT INTO cinderella_plugin_overrides (bot_profile_id, plugin_id, setting_key, value) VALUES ($1, 'channel-bridge', 'enabled', 'true'::jsonb)`, [bot]);
  check('switched on in the store, which no cache has read yet: not said', !part(await admin.get(at), 'Channels in this stream').includes('switched off for this bot'));
  await admin.save(url, page, { step: `carry:${crier}`, name: 'Renamed on the way' });
  const maps = await listBridgeMappings(db);
  check('carried into the group of this stream by one press, and what else was typed is saved', maps.length === 1 && maps[0]?.sourceGroupId === CRIER && maps[0].destGroupId === DEMO && (await getEmbedInstance(db, fresh.id))?.name === 'Renamed on the way');
  page = await admin.get(at);
  lines = part(page, 'Channels in this stream');
  check('that step is gone, the other stays, and carrying made nothing public', !lines.includes('It goes into no group') && lines.includes('Not public yet') && (await n('SELECT count(*) AS n FROM cinderella_bridge_channel_publication WHERE channel_key = $1 AND publish', [crierKey])) === 0);
  // As the page's own button sends it: the steps form alone, with nothing of the settings.
  const untouched = JSON.stringify(await stored());
  await admin.send(url, { _csrf: /name="_csrf" value="([a-f0-9]{64})"/.exec(page)?.[1] ?? '', part: 'step', step: `publish:${crier}` });
  check('a step sent by its own form leaves every setting and the name as they were', JSON.stringify(await stored()) === untouched && (await getEmbedInstance(db, fresh.id))?.name === 'Renamed on the way');
  page = await admin.get(at);
  lines = part(page, 'Channels in this stream');
  const told = async (step: string): Promise<string> => part(await admin.get(`${at}?saved=1&done=${encodeURIComponent(step)}`), 'Channels in this stream');
  check('where the press lands, the channel says what is true now', (await told(`publish:${crier}`)).includes('TownCrier is public now') && !lines.includes('is public now'));
  check('  and only what IS true: a channel that is not public is not said to be', !(await told(`publish:${halfId ?? ''}`)).includes('is public now') && !(await told('publish:<script>')).includes('<script>'));
  check('made public by its own press', !lines.includes('Not public yet') && lines.includes('in this stream') && (await n('SELECT count(*) AS n FROM cinderella_bridge_channel_publication WHERE channel_key = $1 AND publish', [crierKey])) === 1);
  await admin.save(url, page, { step: `carry:${crier}`, [`into:${crier}`]: `${String(bot)}:${String(HARBOUR)}` });
  check('a channel can never be the group to carry into', (await listBridgeMappings(db)).length === 1);
  await db.query('UPDATE cinderella_bridge_mappings SET enabled = FALSE');
  page = await admin.get(at);
  check('a group that is switched off is said, by its name', /It goes nowhere: [^<]+ is switched off for it/.test(part(page, 'Channels in this stream')) && !/pairing|goes where/i.test(page));
  await admin.save(url, page, { step: `resume:${crier}` });
  check('and switched on again here', (await listBridgeMappings(db))[0]?.enabled === true);
  page = await admin.get(at);
  await admin.save(url, page, { channels: null });
  check('unticked: none', (await stored()).channelIds.length === 0);

  console.log('\n10. A channel already stored as a group');
  const stray = await createEmbedInstance(db, 'Stray', { ...base, groupIds: [DEMO, HALF] });
  const alone = await createEmbedInstance(db, 'Alone', { ...base, groupIds: [HALF] });
  const aloneBefore = JSON.stringify(await state(alone.id));
  page = await admin.get(`/publishing/streams/${stray.id}`);
  const move = /value="(move:[^"]+)"/.exec(page)?.[1] ?? '';
  check('shown as the mistake it is, not among the groups', part(page, 'Channels in this stream').includes('ticked as a group') && !part(page, 'Groups in this stream').includes('HalfJoined') && move !== '');
  await admin.save(`/embeds/${stray.id}`, page, {});
  check('a plain Save changes nothing about it', JSON.stringify((await stored(stray.id)).groupIds) === `[${String(DEMO)},${String(HALF)}]`);
  await admin.save(`/embeds/${stray.id}`, await admin.get(`/publishing/streams/${stray.id}`), { step: move });
  const moved = await stored(stray.id);
  check('moved by one press', JSON.stringify(moved.groupIds) === `[${String(DEMO)}]` && moved.channelIds.length === 1 && moved.channelIds[0] === halfId);
  page = await admin.get(`/publishing/streams/${alone.id}`);
  await admin.save(`/embeds/${alone.id}`, page, { step: move });
  check('COUNTER-TEST: the only tick is not taken away, which would show every group', JSON.stringify((await stored(alone.id)).groupIds) === `[${String(HALF)}]` && JSON.stringify(await state(alone.id)) === aloneBefore);
  await admin.save(`/embeds/${alone.id}`, await admin.get(`/publishing/streams/${alone.id}`), {});
  check('nor by a plain Save', JSON.stringify((await stored(alone.id)).groupIds) === `[${String(HALF)}]`);

  console.log('\n11. Nothing left behind unsaid');
  groups = groups.filter((g) => (g as { groupId: number }).groupId !== CRIER);
  await rooms();
  await db.query('DELETE FROM cinderella_bridge_channels WHERE source_group_id IN ($1, 99)', [CRIER]);
  const left = await createEmbedInstance(db, 'Left', { ...base, groupIds: [DEMO], channelIds: [crier] });
  page = await admin.get(`/publishing/streams/${left.id}`);
  check('a ticked channel no bot knows any more stays ticked and is named', part(page, 'Channels in this stream').includes('No bot is in it any more') && part(page, 'Channels in this stream').includes('TownCrier'));
  const publishing = await admin.get('/publishing/announcements');
  check('the publishing page names the stream and no longer says text only', publishing.includes(`href="/publishing/streams/${left.id}"`) && !publishing.includes('Text only, for now') && publishing.includes('there the ticks decide'));
  check('the files are where the archive keeps them', existsSync(stage.mediaRoot));

  await stage.close();
  console.log(failures === 0 ? '\nPASS' : `\nFAIL (${String(failures)})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
