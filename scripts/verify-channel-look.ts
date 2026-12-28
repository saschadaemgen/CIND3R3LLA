/**
 * A channel's post looks like the channel, and visitors choose groups and channels (CCB-S6-043,
 * D-309). The REAL server, the real panel forms and the real intake over an in-process Postgres.
 * What it cannot show: how it looks, and that the app opens the link.
 *
 *   npx tsx scripts/verify-channel-look.ts
 */

import sharp from 'sharp';
import { ADA, buildStage, DEMO, FOREIGN } from './lib/full-view-stage.js';
import { signIn } from './lib/admin-form.js';
import { refreshCaptureRooms } from '../src/capture/room-service.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS, getEmbedInstance, normalizeEmbedSettings } from '../src/db/embeds.js';
import { upsertMessage } from '../src/db/messages.js';
import { webLink } from '../src/db/source-pictures.js';
import { upsertBridgeChannel } from '../src/plugins/channel-bridge/store.js';
import { ensureChannelPublication, setChannelPublication } from '../src/plugins/channel-bridge/publication.js';
import { channelKeyFor } from '../src/plugins/channel-bridge/origin.js';
import { noteChannelLook, noteListedSources } from '../src/plugins/channel-bridge/looks.js';
import type { ChannelPost } from '../src/bot/parse.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const CRIER = 77;
const HARBOUR = 78;
const JOINED = 'https://simplex.chat/c#crier-placeholder';
const JOINED2 = 'https://simplex.chat/c#harbour-placeholder';
const OPEN = 'https://smp.example.test/c#crier-public';
const SECRET = 'EXIF-CHANNEL-FACE';

async function main(): Promise<void> {
  const stage = await buildStage();
  const { app, db } = stage;
  const get = (url: string) => app.inject({ url });
  const { rows } = await db.query<{ id: string }>(`INSERT INTO cinderella_bot_profiles (slug, display_name, enabled) VALUES ('look','Look',TRUE) RETURNING id`);
  const bot = Number(rows[0]?.id);
  await db.query(`INSERT INTO cinderella_plugin_overrides (bot_profile_id, plugin_id, setting_key, value) VALUES ($1, 'channel-bridge', 'enabled', 'true'::jsonb)`, [bot]);

  const face = async (colour: string): Promise<string> =>
    `data:image/jpg;base64,${(await sharp({ create: { width: 192, height: 192, channels: 3, background: colour } }).withExif({ IFD0: { Copyright: SECRET } }).jpeg().toBuffer()).toString('base64')}`;
  const red = await face('#cc2020');
  const blue = await face('#2030cc');
  const channel = (groupId: number, name: string, via: string, image: string | undefined, link: string | undefined, status = 'connected') => ({
    groupId, localDisplayName: name, useRelays: true, viaGroupLinkUri: via,
    groupProfile: { displayName: name, image, publicGroup: { groupType: 'channel', groupLink: link } }, membership: { memberStatus: status, memberRole: 'observer' },
  });
  const group = (groupId: number, name: string, image?: string) => ({
    groupId, localDisplayName: name, groupProfile: { displayName: name, image }, membership: { memberStatus: 'connected', memberRole: 'member' },
  });
  let listed = [channel(CRIER, 'TownCrier', JOINED, red, OPEN), channel(HARBOUR, 'Harbour', JOINED2, undefined, undefined), group(DEMO, 'Real demo name', blue), group(FOREIGN, 'Real other name')];
  const readCore = async (): Promise<void> => {
    await noteListedSources(db, bot, listed);
    await refreshCaptureRooms({
      bots: [{ botProfileId: bot, simplexUserId: 1, displayName: 'Look' }],
      listGroups: async () => listed as never[],
      listMembers: async (_u, g) => [{ memberId: `m-${String(g === 12 ? DEMO : g)}` }],
    }, () => true, []);
  };
  await upsertBridgeChannel(db, { botProfileId: bot, sourceGroupId: CRIER, channelName: 'TownCrier', link: JOINED });
  await upsertBridgeChannel(db, { botProfileId: bot, sourceGroupId: HARBOUR, channelName: 'Harbour', link: JOINED2 });
  const crierKey = channelKeyFor(JOINED, bot, CRIER);
  const harbourKey = channelKeyFor(JOINED2, bot, HARBOUR);
  const crier = (await ensureChannelPublication(db, crierKey, 'TownCrier')).publicId;
  const harbour = (await ensureChannelPublication(db, harbourKey, 'Harbour')).publicId;
  for (const k of [crierKey, harbourKey]) await setChannelPublication(db, k, { publish: true }, 'check');
  await readCore();

  let item = 9000;
  const post = async (key: string, name: string, groupId: number, text: string, at: string): Promise<number> => {
    item += 1;
    const r = await db.query<{ id: string }>(
      `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json,
         is_bot, bot_category, bot_lang, search_body, mentions_scanned, bridge_channel_key, bridge_channel_name, channel_post, channel_post_ref)
       VALUES ($1, $2, $3, $4, $5, 'text', $6, '{}'::jsonb, TRUE, 'bridge', 'en', $6, TRUE, $7, $4, TRUE, $8) RETURNING id`,
      [groupId, item, `channel:${key}`, name, at, text, key, `ref-${String(item)}`],
    );
    return Number(r.rows[0]?.id);
  };
  const crierPost = await post(crierKey, 'TownCrier', CRIER, 'CRIER says the market opens', '2026-09-01T00:00:00Z');
  const harbourPost = await post(harbourKey, 'Harbour', HARBOUR, 'HARBOUR says the ferry waits', '2026-09-02T00:00:00Z');
  const base = { ...DEFAULT_EMBED_SETTINGS, seamless: true, groupIds: [DEMO], channelIds: [crier, harbour] };
  const one = (await createEmbedInstance(db, 'One', base)).id;
  const without = (await createEmbedInstance(db, 'Without', { ...base, channelIds: [] })).id;
  const card = async (id: string, m: number, q = '?view=frame'): Promise<string> => (await get(`/embed/${id}/card/${String(m)}${q}`)).json<{ html: string }>().html;
  const pic = `/embed/${one}/source/${crier}`;

  console.log("\n1. The channel's own picture");
  const served = await get(pic);
  const meta = await sharp(served.rawPayload).metadata();
  check('served from here, small, and without what the file hid', served.statusCode === 200 && served.headers['content-type'] === 'image/jpeg' && meta.width === 96 && meta.exif === undefined && !served.rawPayload.includes(SECRET));
  check('CONTROL: the core has it with that', Buffer.from(red.split(',')[1] ?? '', 'base64').includes(SECRET));
  const has = (b: string): boolean => b.includes(`/source/${crier}"`);
  for (const [name, path] of [['the framed stream', '?view=frame'], ['the teaser', '?view=teaser'], ['its own address', ''], ['a later page', '/page?dir=older&view=frame'], ['the page of the post', `/m/${String(crierPost)}`]] as const) {
    check(`beside the post in ${name}`, has((await get(`/embed/${one}${path}`)).body.replaceAll('\\"', '"')));
  }
  const show = await get(`/embed/${one}/view/m${String(crierPost)}?show=2`);
  const v = show.json<{ avatar: string; channel: string | null; link: string | null; name: string; bot: boolean }>();
  check('in the full view and the slideshow, with the word', v.avatar.endsWith(`/source/${crier}`) && v.channel === 'Channel' && !v.bot, show.body.slice(0, 200));
  check('without a picture the letter stays', (await card(one, harbourPost)).includes('ava-ini" aria-hidden="true">H<') && (await get(`/embed/${one}/source/${harbour}`)).statusCode === 404);
  check('a stream without the channel does not serve it', (await get(`/embed/${without}/source/${crier}`)).statusCode === 404);
  listed = [channel(CRIER, 'TownCrier', JOINED, blue, OPEN), channel(5, 'TownCrier', JOINED, red, OPEN, 'left'), ...listed.slice(1)];
  await readCore();
  const second = (await get(pic)).rawPayload;
  const { dominant } = await sharp(second).stats();
  check('it follows the channel, and an old record of it does not bring the old one back', dominant.b > dominant.r, JSON.stringify(dominant));
  const p = { groupId: CRIER, viaLink: JOINED, channelPicture: red, channelLink: OPEN } as unknown as ChannelPost;
  await noteChannelLook(db, bot, p);
  check('a post brings the picture of its time', !(await get(pic)).rawPayload.equals(second));
  await noteChannelLook(db, bot, { ...p, channelPicture: 'data:image/svg+xml;base64,PHN2Zy8+' });
  check('an SVG is not drawn, and a channel without a picture has the letter again', (await get(pic)).statusCode === 404);
  await noteChannelLook(db, bot, p);
  await noteChannelLook(db, bot, { groupId: CRIER, viaLink: JOINED } as unknown as ChannelPost);
  check('COUNTER-TEST: a post that says nothing of it takes nothing away', (await get(pic)).statusCode === 200);

  console.log('\n2. At a glance a channel');
  const c = await card(one, crierPost);
  const member = await card(one, stage.ids.text);
  check('megaphone and word beside the name', /class="chan"><svg class="horn"[\s\S]*?<\/svg>Channel</.test(c) && c.includes('from-channel') && (await card(one, crierPost, '?view=frame&lang=de')).includes('</svg>Kanal<'));
  check("CONTROL: a member's post has neither", !member.includes('horn') && !member.includes('from-channel'));
  check('the same size as a member\'s', /class="ava" src="[^"]*source[^"]*" alt="" width="48" height="48"/.test(c));

  console.log('\n3. The name leads to the channel, when it may');
  const admin = await signIn(app, 'operator', 'verify-full-view-password');
  const places = ['?view=frame', '?view=teaser', '', '/page?dir=older', '/state', '/feed.xml', '/sitemap.xml', '/channels', `/m/${String(crierPost)}`, `/view/m${String(crierPost)}?show=2`];
  const bodies = async (): Promise<string[]> => Promise.all(places.map(async (x) => (await get(`/embed/${one}${x}`)).body.replaceAll('\\"', '"')));
  check('off: the link is on no page', (await bodies()).every((b) => !b.includes('crier-public') && !b.includes('crier-placeholder')));
  const announcements = '/publishing/announcements';
  // The same address is posted to by a form for each channel: this channel's own.
  const page = await admin.get(announcements);
  check('the switch stands on the page of the channel, off', /name="openLink"/.test(page) && !/name="openLink"[^>]*\schecked/.test(page));
  await admin.send('/bridge/publication/open', { _csrf: /name="_csrf" value="([a-f0-9]{64})"/.exec(page)?.[1] ?? '', channelKey: crierKey, openLink: 'on' });
  check('pressed: on for this channel alone', (await db.query('SELECT 1 FROM cinderella_bridge_channel_publication WHERE open_link')).rows.length === 1);
  const after = await bodies();
  const count = (b: string): number => b.split('crier-public').length - 1;
  check('the name leads there, once for its post and nowhere else', after.map(count).join() === '1,1,1,1,0,0,0,0,1,1', after.map(count).join());
  check('in a new window, telling nobody where from', /<a class="to-channel" href="https:\/\/smp\.example\.test\/c#crier-public" target="_blank" rel="noopener noreferrer nofollow"/.test(after[0] ?? ''));
  check('the link it was joined by is never the one shown', after.every((b) => !b.includes('crier-placeholder')));
  check('only a web address is a link', webLink('simplex:/contact#/?v=1') === 'https://simplex.chat/contact#/?v=1' && webLink('javascript:alert(1)') === null && webLink('http://a.test') === null && webLink(null) === null);

  console.log('\n4. Without its name');
  await setChannelPublication(db, crierKey, { anonymise: true }, 'check');
  const unnamed = await bodies();
  check('no name, no picture, no link', unnamed.every((b) => !b.includes('TownCrier') && !b.includes('crier-public') && !b.includes(`/source/${crier}`)) && (await get(pic)).statusCode === 404);
  await setChannelPublication(db, crierKey, { anonymise: false }, 'check');

  console.log('\n5. The page says what is missing');
  const settingsPage = `/publishing/streams/${one}`;
  const top = async (): Promise<string> => { const b = await admin.get(settingsPage); return b.slice(0, b.indexOf('class="cb st-toc"')); };
  await setChannelPublication(db, harbourKey, { publish: false }, 'check');
  let head = await top();
  check('a channel that is not public and not carried: both, with both buttons', head.includes('Harbour is not in the stream yet') && head.includes('it is not carried into a group, and it is not public') && head.includes(`value="publish:${harbour}@top"`) && head.includes(`value="carry:${harbour}@${String(bot)}:${String(DEMO)}@top"`) && head.includes('Carry it into Real demo name'));
  const token = /name="_csrf" value="([a-f0-9]{64})"/.exec(await admin.get(settingsPage))?.[1] ?? '';
  await admin.send(`/embeds/${one}`, { _csrf: token, part: 'step', step: `publish:${harbour}@top` });
  await admin.send(`/embeds/${one}`, { _csrf: token, part: 'step', step: `carry:${harbour}@${String(bot)}:${String(DEMO)}@top` });
  head = await top();
  check('both pressed: nothing is missing, and it says how many stand in the stream', head.includes('Harbour: 1 post in this stream') && !head.includes(`${harbour}@top`));
  check('the other one is still told apart', head.includes('TownCrier: 1 post in this stream, and nothing new arrives'));

  console.log('\n6. Visitors choose');
  const names = ['Real demo name', 'Real other name'];
  const every = (await createEmbedInstance(db, 'Every', { ...DEFAULT_EMBED_SETTINGS, seamless: true, channelIds: [crier, harbour] })).id;
  const all = async (id: string): Promise<string> => (await Promise.all(['?view=frame', '', '/page?dir=older', '/channels', `/m/${String(stage.ids.foreign)}`, `/view/m${String(stage.ids.foreign)}`].map(async (x) => (await get(`/embed/${id}${x}`)).body))).join();
  const offBodies = await all(every);
  check('off as it is: no row, and the name of no group anywhere', !(await all(every)).includes('class="tag" data-src=') && !names.some((n) => offBodies.includes(n)));
  const at = `/publishing/streams/${every}`;
  let form = await admin.get(at);
  check('every name stands there with its real value, and that anybody can read it', names.every((n) => form.includes(`value="${n}"`)) && form.includes('can be seen by anybody'));
  await admin.save(`/embeds/${every}`, form, { src_choose: 'on', [`src_g_${String(FOREIGN)}`]: 'The other place', [`src_c_${harbour}`]: '' });
  const stored = (await getEmbedInstance(db, every))?.settings.sources;
  check('saved', stored?.choose === true && stored.groups.map((g) => g.name).sort().join() === 'Real demo name,The other place' && Object.keys(stored.channels).length === 0, JSON.stringify(stored));
  const ids = new Map((stored?.groups ?? []).map((g) => [g.name, g.id]));
  const demoId = ids.get('Real demo name') ?? '';
  const otherId = ids.get('The other place') ?? '';
  const stream = (await get(`/embed/${every}?view=frame`)).body;
  const tags = [...stream.matchAll(/<button type="button" class="tag" data-src="([^"]*)"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => ({ id: m[1], text: (m[2] ?? '').replace(/<[^>]*>/g, '').trim(), horn: (m[2] ?? '').includes('horn'), img: (m[2] ?? '').includes('<img') }));
  check('All, the groups, then the channels; megaphone and picture where they belong', tags.map((t) => t.text).join() === 'All,Real demo name,The other place,Harbour,TownCrier' && tags.map((t) => t.horn).join() === 'false,false,false,true,true' && tags.map((t) => t.img).join() === 'false,true,false,false,true', JSON.stringify(tags));
  check('the real name of a renamed group is nowhere', !(await all(every)).includes('Real other name'));
  check("a group's picture is served by its tag only", (await get(`/embed/${every}/source/${demoId}`)).statusCode === 200 && (await get(`/embed/${one}/source/${demoId}`)).statusCode === 404);
  check("a member's post says which group it is from", (await card(every, stage.ids.foreign)).includes('class="from-group">in The other place<') && !(await card(every, crierPost)).includes('from-group'));

  const state = async (q: string, id = every): Promise<number[]> => (await get(`/embed/${id}/state?${q}`)).json<{ ids: number[] }>().ids;
  const src = (...x: string[]): string => x.map((i) => `src=${i}`).join('&');
  const whole = await state('');
  check('one group', JSON.stringify([...await state(src(otherId))].sort()) === JSON.stringify([stage.ids.foreign, stage.ids.foreignCover].sort()), (await state(src(otherId))).join());
  check('a group and a channel together', (await state(src(otherId, crier))).length === 3 && (await state(src(otherId, crier))).includes(crierPost));
  const parts = [demoId, otherId, crier, harbour];
  check('all of them are the whole stream', (await state(src(...parts))).join() === whole.join() && whole.length > 10);
  check('with kind, search and time', (await state(`${src(otherId)}&type=image`)).join() === String(stage.ids.foreign) && (await state(`${src(crier, demoId)}&q=CRIER`)).join() === String(crierPost) && (await state(`${src(crier, harbour)}&since=2026-09-02`)).join() === String(harbourPost));
  check('with the order', (await state(`${src(demoId)}&sort=top-all`))[0] === stage.ids.portrait && !(await state(`${src(otherId)}&sort=top-all`)).includes(stage.ids.portrait));
  const total = (await get(`/embed/${every}/page?${src(otherId)}&view=frame`)).json<{ total: number }>().total;
  check('the number of posts follows', total === 2, String(total));
  const walk = async (q: string): Promise<{ prev: string | null; next: string | null }> => (await get(`/embed/${every}/view/m${String(stage.ids.wide)}?${q}`)).json();
  const near = await walk(src(demoId));
  const other = await walk(src(otherId));
  check('the full view and the slideshow walk the same choice', near.prev !== null && near.next === `m${String(stage.ids.portrait)}` && other.next === null && other.prev === `m${String(stage.ids.foreign)}`, JSON.stringify([near, other]));
  check('the slideshow begins in it', (await get(`/embed/${every}/slideshow?${src(demoId)}`)).json<{ first: string }>().first === `m${String(stage.ids.uncleaned)}` && (await get(`/embed/${every}/slideshow?${src(crier)}`)).json<{ first: string | null }>().first === null);
  await setChannelPublication(db, harbourKey, { anonymise: true }, 'check');
  const answers = await Promise.all(['AAAAAAAAAAAAAAAA', harbour, 'x', "';--"].map(async (x) => (await get(`/embed/${every}/state?src=${encodeURIComponent(x)}`)).body));
  check('made up, unnamed or no id at all: the same empty answer', new Set(answers).size === 1 && answers[0]?.includes('"ids":[]') === true, answers.join());
  check('a channel without its name is not offered, and its posts stay in the stream', !(await get(`/embed/${every}?view=frame`)).body.includes(`data-src="${harbour}"`) && (await state('')).includes(harbourPost));
  await setChannelPublication(db, harbourKey, { anonymise: false }, 'check');
  check('a choice of another stream is nothing here', (await state(src(crier), without)).length === (await state('', without)).length && (await state(src(crier), without)).length > 0);
  check('the teaser has no row and no choice', !(await get(`/embed/${every}?view=teaser&${src(crier)}`)).body.includes('class="tag" data-src=') && (await get(`/embed/${every}?view=teaser&${src(crier)}`)).body.includes(`msg-${String(harbourPost)}"`));
  const plain = (await get(`/embed/${every}?${src(crier)}`)).body;
  check('without scripts the same choice is in the form', new RegExp(`name="src" value="${crier}" checked`).test(plain) && !new RegExp(`name="src" value="${harbour}" checked`).test(plain));

  console.log('\n7. A name of its own, a new group, a rejoin, a single source');
  form = await admin.get(at);
  await admin.save(`/embeds/${every}`, form, { [`src_c_${crier}`]: 'Market news' });
  const renamed = (await get(`/embed/${every}?view=frame`)).body;
  check('a channel under another name: tag and posts alike', renamed.split('Market news').length >= 3 && !/>TownCrier</.test(renamed));
  check('the ids in the address stay', (await getEmbedInstance(db, every))?.settings.sources.groups.find((g) => g.name === 'The other place')?.id === otherId);
  const say = (groupId: number, n: number, text: string): Promise<number> =>
    upsertMessage(db, { groupId, groupMsgId: n, sharedMsgId: null, senderMemberId: ADA, senderDisplayName: 'Ada', sentAt: '2026-09-03T00:00:00Z', type: 'text', textBody: text, linksText: null, rawJson: {} });
  listed = [...listed, group(12, 'Real demo name'), group(13, 'A new secret group')];
  await readCore();
  const again = await say(12, 1, 'After the rejoin');
  const fresh = await say(13, 1, 'In a new group');
  check('after a rejoin the new record belongs to its group', (await state(src(demoId))).includes(again));
  const now = (await get(`/embed/${every}?view=frame`)).body;
  check('a group that came later is not named before the page was saved', now.includes(`msg-${String(fresh)}"`) && !now.includes('A new secret group') && (await admin.get(at)).includes('Not offered to visitors yet'));
  const lone = (await createEmbedInstance(db, 'Lone', { ...base, channelIds: [], sources: { choose: true, groups: [{ id: demoId, ids: [DEMO], name: 'Only one' }], channels: {} } })).id;
  check('one source only: no row, and no name', !(await all(lone)).includes('class="tag" data-src=') && !(await all(lone)).includes('Only one'));
  const narrow = (await createEmbedInstance(db, 'Narrow', { ...base, sources: { choose: true, groups: [{ id: demoId, ids: [DEMO], name: 'Inside' }, { id: otherId, ids: [FOREIGN], name: 'Outside' }], channels: {} } })).id;
  await noteListedSources(db, bot, [group(FOREIGN, 'Real other name', blue)]);
  check('a stream limited to one group says nothing of another that was named for it', !(await all(narrow)).includes('Outside') && !(await all(narrow)).includes('in Inside') && (await get(`/embed/${narrow}/source/${demoId}`)).statusCode === 200 && (await get(`/embed/${narrow}/source/${otherId}`)).statusCode === 404);
  await admin.save(`/embeds/${every}`, await admin.get(at), { src_choose: null });
  check('switched off again: every name is gone, and an address with a choice shows the stream', !/The other place|Real demo name|class="tag" data-src=/.test(await all(every)) && (await state(src(otherId))).length === (await state('')).length);
  check('an instance stored before has it off', !normalizeEmbedSettings({}).sources.choose);

  await stage.close();
  console.log(failures === 0 ? '\nPASS' : `\nFAIL (${String(failures)})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
