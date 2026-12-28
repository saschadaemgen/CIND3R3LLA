/**
 * A channel in the list says its state, can be connected again and removed (CCB-S6-046, D-311),
 * driven through the real panel over a core that answers as the real one was measured to
 * (`lib/channel-core.ts`). How the rows slide and look is seen by looking.
 *
 *   npm run verify:channel-manage
 */

import { buildPreviewApp } from './lib/preview-app.js';
import { signIn, type AdminBrowser } from './lib/admin-form.js';
import { ChannelCore, type CoreGroup } from './lib/channel-core.js';
import { joinTiming } from '../src/bot/runtime/admin-actions.js';
import { resetCaptureRooms } from '../src/capture/room-service.js';
import { STATE_WORDS } from '../src/capture/channel-state.js';
import { insertBridgeMapping, insertBridgePost, listBridgeChannels, listBridgeMappings, upsertBridgeChannel } from '../src/plugins/channel-bridge/store.js';
import { channelKeyFor } from '../src/plugins/channel-bridge/origin.js';
import { listChannelPublications, setChannelPublication } from '../src/plugins/channel-bridge/publication.js';
import { archiveCarriedPosts } from '../src/plugins/channel-bridge/stream-posts.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS, getEmbedInstance, updateEmbedInstance } from '../src/db/embeds.js';
import { setLogLevel } from '../src/log.js';
import { tempDir } from './lib/temp.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail && !ok ? ` - ${detail.slice(0, 400)}` : ''}`);
}

const LIST = '/abilities/channel-bridge';
const link = (n: string): string => `https://smp.example.net/c#${n}`;

async function main(): Promise<void> {
  joinTiming.lookMs = 10;
  joinTiming.answerMs = 200;
  const { app, db, botIds, password } = await buildPreviewApp(8799, true);
  setLogLevel('error');
  const [bot, other] = botIds;
  const web: AdminBrowser = await signIn(app, 'operator', password);
  await db.query('DELETE FROM cinderella_bridge_channels');
  const bots = [
    { botProfileId: bot, simplexUserId: 1, displayName: 'CIND3R3LLA' },
    { botProfileId: other, simplexUserId: 2, displayName: 'SupportDesk' },
  ];
  const groups: CoreGroup[] = [
    { user: 1, groupId: 4, name: 'Cyb3rD3sk', status: 'connected', channel: false },
    { user: 1, groupId: 9, name: 'Town News', status: 'connected', channel: true, short: link('town'), prepared: true, tried: true },
    { user: 1, groupId: 11, name: 'Harbour News', status: 'unknown', channel: true, short: link('harbour'), prepared: true, tried: true },
    { user: 1, groupId: 12, name: 'Old Gazette', status: 'left', channel: true, short: link('gazette') },
    { user: 1, groupId: 13, name: 'Lost Letters', status: 'removed', channel: true },
  ];
  const core = new ChannelCore(groups, bots);
  core.known = { [link('gazette')]: 'Old Gazette', [link('fresh')]: 'Fresh News', [link('mute')]: 'Mute News' };
  // As production had it: the dead record had been put on the list by hand.
  await upsertBridgeChannel(db, { botProfileId: bot, sourceGroupId: 11, channelName: 'Harbour News', link: `full:${link('harbour')}` });
  await core.install(db);

  const page = (q = ''): Promise<string> => web.get(`${LIST}?bot=${String(bot)}${q}`);
  const rowOf = (body: string, name: string): string => body.split('<article class="ch ').slice(1).map((r) => r.split('</article>')[0] ?? '').find((r) => r.slice(0, 700).includes(`data-find="${name}"`)) ?? '';
  const until = async (what: () => Promise<boolean>): Promise<boolean> => {
    for (let i = 0; i < 200; i++) {
      if (await what()) return true;
      await new Promise((r) => setTimeout(r, 10));
    }
    return false;
  };
  const stateIs = async (name: string, state: string): Promise<boolean> => rowOf(await page(), name).includes(`data-state="${state}"`);
  const keyOf = (n: string): string => channelKeyFor(`full:${link(n)}`, bot, 0);
  const pub = async (n: string) => (await listChannelPublications(db)).find((p) => p.channelKey === keyOf(n));
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page())?.[1] ?? '';
  const press = (action: string, fields: Record<string, string>): Promise<number> => web.send(action, { _csrf: csrf, botProfileId: String(bot), ...fields });
  const pressed = async (body: string, action: string, groupId: string, change: Record<string, string> = {}): Promise<void> => {
    if (!body.includes(`action="${action}"`)) throw new Error(`no such button: ${action}`);
    await press(action, { groupId, ...change });
  };

  console.log('1. Every row says its state in words, and one that needs somebody is amber');
  let body = await page();
  for (const [name, state, amber] of [
    ['Town News', 'in', false],
    ['Harbour News', 'unfinished', true],
    ['Old Gazette', 'gone', true],
    ['Lost Letters', 'gone', true],
  ] as const) {
    const line = /data-said>([^<]*)</.exec(rowOf(body, name))?.[1] ?? '';
    // The town is connected and goes nowhere yet, which is amber as well.
    check(`${name}: "${STATE_WORDS[state]}"`, line.startsWith(STATE_WORDS[state]) && rowOf(body, name).startsWith('ch-warn') === (amber || name === 'Town News'), line);
  }
  check('CONTROL: a group people talk in is no row', !body.includes('data-find="Cyb3rD3sk"'));
  check('the one she is in was put on the list by itself, the others were not', (await listBridgeChannels(db, bot)).map((c) => c.sourceGroupId).sort((a, b) => a - b).join() === '9,11');
  const lit = (b: string, id: string): boolean => b.includes(`data-wd="${id}" data-on`);
  check('the menu carries the mark at the page and at its group', lit(body, 'abilities:channel-bridge') && lit(body, 'abilities'));
  const home = await web.get('/home');
  check('and Home names them with the way there', home.includes('3 channels are not connected') && home.includes(`${LIST}?bot=${String(bot)}#channels`));

  console.log('2. What a row opens to');
  await insertBridgeMapping(db, { botProfileId: bot, sourceGroupId: 9, destGroupId: 4, intervalMinutes: 0, messageCount: null, maxAgeHours: 24, maxRepeats: 1 });
  await setChannelPublication(db, keyOf('town'), { publish: true }, 'check');
  const townId = (await pub('town'))?.publicId ?? '';
  const harbourId = (await pub('harbour'))?.publicId ?? '';
  const stream = await createEmbedInstance(db, 'Front page', { ...DEFAULT_EMBED_SETTINGS, groupIds: [4], channelIds: [townId, harbourId].sort() });
  const town = rowOf(await page('&open=9'), 'Town News');
  check('since when, where it goes, that it is public, and its stream', /Connected<\/?|Connected, since/.test(town) && town.includes('Cyb3rD3sk') && town.includes('Visitors can read') && town.includes('>Front page</a>'), town);
  check('its details open by its address, and the others are closed', /<details class="ch-d on"[^>]* open>/.test(town) && (await page('&open=9')).split('<details class="ch-d on"').length === 2);
  check('a connected one offers no connecting', !town.includes('Connect again') && town.includes('action="/bridge/channel/remove"'));
  const harbour = rowOf(await page(), 'Harbour News');
  check('an unfinished one offers it with one press and asks for no link', harbour.includes('action="/bridge/channel/connect"') && !harbour.includes('name="link"'));
  const lost = rowOf(await page(), 'Lost Letters');
  check('one whose link the core has lost leads to the screen that takes one', /data-add="add" data-again="Lost Letters"/.test(lost) && !lost.includes('action="/bridge/channel/connect"'));
  check('no link of any channel is on the page', !(await page()).includes('smp.example.net'));

  console.log('3. The stream says the same');
  const streamPage = await web.get(`/publishing/streams/${stream.id}`);
  check('the same words, and the way to the channel\'s own row', streamPage.includes(STATE_WORDS.unfinished) && streamPage.includes(`open=11#channel-11`));

  console.log('4. Connect again, as production needed it on 2026-12-27');
  core.ending = 'fails';
  core.did.length = 0;
  await insertBridgeMapping(db, { botProfileId: bot, sourceGroupId: 11, destGroupId: 4, intervalMinutes: 0, messageCount: null, maxAgeHours: 24, maxRepeats: 1 });
  await pressed(await page(), '/bridge/channel/connect', '11');
  check('a new record is made before the old one goes, and the new one is connected', core.did.join() === 'prepare 14,clear 11,connect 14', core.did.join());
  check('it fails: the row says so with the server by name', await until(async () => rowOf(await page(), 'Harbour News').includes('smp5.example.net could not be reached')));
  body = rowOf(await page(), 'Harbour News');
  check('  and shows no JSON, no key and no other address', !/errorAgent|exampleKey|onion|smp:\/\//.test(body));
  check('  and still offers one press, because the record keeps the link', body.includes('action="/bridge/channel/connect"') && body.includes('data-channel="14"'));
  core.ending = 'waits';
  core.did.length = 0;
  await pressed(await page(), '/bridge/channel/connect', '14');
  body = await page();
  check('while it is under way: "Connecting", nowhere "Saved", no mark for it', rowOf(body, 'Harbour News').includes('data-state="connecting"') && !body.includes('>Saved<') && rowOf(body, 'Harbour News').startsWith('ch-busy'));
  check('  the page\'s script is told the same', (JSON.parse(await web.get(`${LIST}/state.json?bot=${String(bot)}`)) as { channels: Record<string, string> }).channels['15'] === 'connecting');
  check('  and the stream says it too', (await web.get(`/publishing/streams/${stream.id}`)).includes('Connecting: <a'));
  await press('/bridge/channel/connect', { groupId: '15' });
  check('  a second press starts nothing', core.did.filter((d) => d.startsWith('connect')).length === 1, core.did.join());
  core.ending = 'joins';
  core.release();
  check('it gets through: "Connected" by itself', await until(() => stateIs('Harbour News', 'in')));
  check('  one row, and it goes on into its group under the new number', (await page()).split('data-find="Harbour News"').length === 2 && (await listBridgeMappings(db, bot)).some((m) => m.sourceGroupId === 15 && m.destGroupId === 4) && !(await listBridgeChannels(db, bot)).some((c) => c.sourceGroupId === 11));
  check('  and it is the same channel to the stream', (await pub('harbour'))?.publicId === harbourId);

  console.log('5. Joining by a link');
  core.did.length = 0;
  await press('/bridge/channel/connect', { groupId: '12' });
  check('one she had left: joined anew with the link the core holds, the old record cleared', (await until(() => stateIs('Old Gazette', 'in'))) && core.did.includes('clear 12') && (await page()).split('data-find="Old Gazette"').length === 2, core.did.join());
  core.ending = 'silent';
  await press('/bridge/connect', { link: link('mute') });
  check('taken and never answered: "Connecting" first', await stateIs('Mute News', 'connecting'));
  check('  then that it did not get through, with Connect again', await until(async () => {
    const r = rowOf(await page(), 'Mute News');
    return r.includes('data-state="unfinished"') && r.includes('did not answer within two minutes') && r.includes('Connect again');
  }));
  core.ending = 'joins';
  core.did.length = 0;
  await press('/bridge/connect', { link: link('mute') });
  check('the link pasted again over an unfinished join starts over, and is not refused', (await until(() => stateIs('Mute News', 'in'))) && core.did[0] === 'plan' && core.did[1]?.startsWith('prepare') === true, core.did.join());
  core.did.length = 0;
  await press('/bridge/connect', { link: link('nobody') });
  check('a link that is no channel\'s starts nothing', core.did.join() === 'plan');

  console.log('6. Removing');
  // A post of the town, announced in the group and standing in the stream.
  const post = await insertBridgePost(db, { botProfileId: bot, sourceGroupId: 9, sharedMsgId: 'town-1', itemId: 1, text: 'The market opens at nine.', postedAt: new Date() });
  await db.query('UPDATE cinderella_bridge_posts SET repeats_done = 1 WHERE id = $1', [post.id]);
  await archiveCarriedPosts({ db, archiveMediaRoot: tempDir('channel-manage-') });
  const inArchive = async (): Promise<number> => (await db.query(`SELECT 1 FROM messages WHERE bridge_channel_key = $1`, [keyOf('town')])).rows.length;
  const shown = async (): Promise<boolean> => (await app.inject({ url: `/embed/${stream.id}` })).body.includes('The market opens at nine.');
  check('PREPARATION: its post is in the archive and in the stream', (await inArchive()) > 0 && (await shown()));
  const kept = await inArchive();
  body = rowOf(await page(), 'Town News');
  check('it asks first and says what goes and what stays', body.includes('Remove Town News?') && body.includes('leaves the channel') && body.includes('no longer go into Cyb3rD3sk') && body.includes('in the archive') && body.includes('name="fromStreams"'));
  core.did.length = 0;
  await press('/bridge/channel/remove', { groupId: '9' });
  check('without the answer to the question nothing happens', core.did.length === 0 && (await stateIs('Town News', 'in')));
  await press('/bridge/channel/remove', { groupId: '9', confirmed: 'yes' });
  check('connected: she leaves and the record goes', core.did.join() === 'leave 9,clear 9', core.did.join());
  check('  no row, and it goes nowhere any more', rowOf(await page(), 'Town News') === '' && !(await listBridgeMappings(db, bot)).some((m) => m.sourceGroupId === 9));
  check('  its post stays in the archive and where visitors read it', (await inArchive()) === kept && (await shown()));
  const after = await web.get(`/publishing/streams/${stream.id}`);
  const need = after.split('class="rw st-need').slice(1).some((n) => n.slice(0, 600).includes('Town News') || n.slice(0, 600).includes(townId));
  check('  the stream says it calmly: no warning, and how to take it off', !need && after.includes('No bot is in it any more') && !after.includes('Town News is not in the stream yet'));

  await press('/bridge/connect', { link: link('fresh') });
  await until(() => stateIs('Fresh News', 'in'));
  const freshId = (await pub('fresh'))?.publicId ?? '?';
  await updateEmbedInstance(db, stream.id, 'Front page', { ...DEFAULT_EMBED_SETTINGS, groupIds: [4], channelIds: [townId, harbourId, freshId].sort() });
  const freshRow = /data-channel="(\d+)"/.exec(rowOf(await page(), 'Fresh News'))?.[1] ?? '';
  check('one that brought nothing says so and asks nothing about streams', !rowOf(await page(), 'Fresh News').includes('in the archive') && !rowOf(await page(), 'Fresh News').includes('name="fromStreams"'));
  await press('/bridge/channel/remove', { groupId: freshRow, confirmed: 'yes' });
  check('  removed: no tick, no switch, no name of it anywhere', !(await getEmbedInstance(db, stream.id))?.settings.channelIds.includes(freshId) && (await pub('fresh')) === undefined && !(await web.get('/publishing/announcements')).includes('Fresh News') && !(await web.get(`/publishing/streams/${stream.id}`)).includes('Fresh News'));
  check('  CONTROL: the other ticks stay', (await getEmbedInstance(db, stream.id))?.settings.channelIds.length === 2);

  core.did.length = 0;
  await press('/bridge/channel/remove', { groupId: '13', confirmed: 'yes' });
  check('one she is no longer in: cleared, and nobody is told she left', core.did.join() === 'clear 13' && rowOf(await page(), 'Lost Letters') === '');
  core.ending = 'fails';
  await press('/bridge/connect', { link: link('fresh') });
  await until(() => stateIs('Fresh News', 'unfinished'));
  const unfinished = /data-channel="(\d+)"/.exec(rowOf(await page(), 'Fresh News'))?.[1] ?? '';
  check('PREPARATION: an unfinished one lights the mark', lit(await page(), 'abilities:channel-bridge'));
  await press('/bridge/channel/remove', { groupId: unfinished, confirmed: 'yes' });
  body = await page();
  check('an unfinished one: gone, and with it the mark in the menu', rowOf(body, 'Fresh News') === '' && !lit(body, 'abilities:channel-bridge') && !lit(body, 'abilities'));
  check('  and Home no longer speaks of it', !(await web.get('/home')).includes('not connected</'));

  core.ending = 'waits';
  await press('/bridge/connect', { link: link('fresh') });
  const running = /data-channel="(\d+)"/.exec(rowOf(await page(), 'Fresh News'))?.[1] ?? '';
  await press('/bridge/channel/remove', { groupId: running, confirmed: 'yes' });
  core.ending = 'fails';
  core.release();
  await new Promise((r) => setTimeout(r, 60));
  check('one still connecting: given up, and its end says nothing afterwards', rowOf(await page(), 'Fresh News') === '' && !lit(await page(), 'abilities:channel-bridge'));

  console.log('7. Taking its posts out of the streams');
  core.ending = 'joins';
  core.known[link('town')] = 'Town News';
  await press('/bridge/connect', { link: link('town') });
  await until(() => stateIs('Town News', 'in'));
  check('joined again after it was removed: the decision and the posts are still its own', (await pub('town'))?.publicId === townId && (await shown()));
  const townRow = /data-channel="(\d+)"/.exec(rowOf(await page(), 'Town News'))?.[1] ?? '';
  // The other bot joins the harbour, so that one of two stays.
  groups.push({ user: 2, groupId: 90, name: 'Harbour News', status: 'connected', channel: true, short: link('harbour'), prepared: true, tried: true });
  await core.install(db);
  await press('/bridge/channel/remove', { groupId: townRow, confirmed: 'yes', fromStreams: 'on' });
  check('ticked: no visitor reads it, no stream has it, and the archive keeps it', !(await shown()) && !(await getEmbedInstance(db, stream.id))?.settings.channelIds.includes(townId) && (await inArchive()) === kept);
  const news = await web.get('/publishing/announcements');
  check('  its switch stays with the posts, off and without a warning', (await pub('town'))?.publish === false && !news.split('data-find="Public on the website"').slice(1).some((r) => r.slice(0, 900).includes('class="rwn"')));
  await press('/bridge/channel/remove', { groupId: '15', confirmed: 'yes' });
  check('one another bot is in too: that bot\'s record, the tick and the switch stay', (await listBridgeChannels(db, other)).some((c) => c.sourceGroupId === 90) && (await getEmbedInstance(db, stream.id))?.settings.channelIds.includes(harbourId) === true && (await pub('harbour')) !== undefined && groups.some((g) => g.groupId === 90));

  console.log('8. A stream is never widened by it');
  await press('/bridge/connect', { link: link('fresh') });
  await until(() => stateIs('Fresh News', 'in'));
  const again = (await pub('fresh'))?.publicId ?? '?';
  await setChannelPublication(db, keyOf('harbour'), { publish: true }, 'check');
  const open = await createEmbedInstance(db, 'Everything', { ...DEFAULT_EMBED_SETTINGS, channelIds: [again] });
  await web.send('/bridge/in-stream', { _csrf: csrf, value: 'on' });
  await press('/bridge/channel/remove', { groupId: /data-channel="(\d+)"/.exec(rowOf(await page(), 'Fresh News'))?.[1] ?? '', confirmed: 'yes' });
  check('the only tick of a stream of every group stays, or it would show every public channel', (await getEmbedInstance(db, open.id))?.settings.channelIds.join() === again);

  console.log('9. She is not running');
  resetCaptureRooms();
  body = await page();
  check('no state is claimed, nothing is amber, and nothing can be pressed', body.includes(STATE_WORDS.unknown) && !rowOf(body, 'Mute News').includes('/bridge/channel/remove') && !lit(body, 'abilities:channel-bridge'));
  const removals = (await db.query(`SELECT 1 FROM audit_log WHERE action = 'bridge.channel.remove'`)).rows.length;
  check('every removal is in the record of changes, and only those that were confirmed', removals === 8, String(removals));

  console.log(`\n${failures === 0 ? 'ALL PASSED' : `${String(failures)} CHECK(S) FAILED`} - channels can be managed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
