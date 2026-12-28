/**
 * A channel goes into a group by a switch (CCB-S6-049, D-313), driven through the real panel, the real
 * bridge and a core that answers as the real one was measured to. How it looks and moves is seen by
 * looking, and by `verify:channel-manage-browser`.
 *
 *   npm run verify:channel-switch
 */

import { buildPreviewApp } from './lib/preview-app.js';
import { signIn, type AdminBrowser } from './lib/admin-form.js';
import { ChannelCore, type CoreGroup } from './lib/channel-core.js';
import { joinTiming } from '../src/bot/runtime/admin-actions.js';
import { linkKeyOf, linkKind, linkRefusal } from '../src/plugins/channel-bridge/link.js';
import { insertBridgePost, listBridgeMappings, waitingRoutes } from '../src/plugins/channel-bridge/store.js';
import { runBridgeTick, type BridgeDeps } from '../src/plugins/channel-bridge/service.js';
import { NEW_PAIRING } from '../src/plugins/channel-bridge/cadence.js';
import { setLogLevel } from '../src/log.js';
import sharp from 'sharp';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail && !ok ? ` - ${detail.slice(0, 500)}` : ''}`);
}
const LIST = '/abilities/channel-bridge';
const link = (n: string): string => `https://smp.example.net/c#${n}`;
const DESK = 4;
const ALLOTMENTS = 6;

async function main(): Promise<void> {
  joinTiming.lookMs = 10;
  joinTiming.answerMs = 200;
  const { app, db, botIds, password } = await buildPreviewApp(8797, true);
  setLogLevel('error');
  const [bot, other] = botIds;
  const web: AdminBrowser = await signIn(app, 'operator', password);
  await db.query('DELETE FROM cinderella_bridge_channels');
  await db.query(`INSERT INTO cinderella_plugin_overrides (bot_profile_id, plugin_id, setting_key, value) VALUES ($1, 'channel-bridge', 'enabled', 'true'::jsonb) ON CONFLICT DO NOTHING`, [bot]);
  const groups: CoreGroup[] = [
    { user: 1, groupId: DESK, name: 'Cyb3rD3sk', status: 'connected', channel: false },
    { user: 1, groupId: ALLOTMENTS, name: 'Riverside', status: 'connected', channel: false },
    { user: 1, groupId: 7, name: 'Reading Circle', status: 'removed', channel: false },
    { user: 1, groupId: 9, name: 'Town News', status: 'connected', channel: true, short: link('town'), prepared: true, tried: true },
    { user: 1, groupId: 10, name: 'Night Watch', status: 'connected', channel: true, short: link('night'), prepared: true, tried: true },
  ];
  const core = new ChannelCore(groups, [
    { botProfileId: bot, simplexUserId: 1, displayName: 'CIND3R3LLA' },
    { botProfileId: other, simplexUserId: 2, displayName: 'SupportDesk' },
  ]);
  core.known = { [link('fresh')]: 'Fresh <b>News</b>', [link('slow')]: 'Slow News' };
  const red = await sharp({ create: { width: 96, height: 96, channels: 3, background: '#c33' } }).withExif({ IFD0: { Artist: 'SECRETAUTHOR' } }).jpeg().toBuffer();
  core.pictures = { [link('fresh')]: `data:image/jpeg;base64,${red.toString('base64')}` };
  await core.install(db);

  const page = (q = ''): Promise<string> => web.get(`${LIST}?bot=${String(bot)}${q}`);
  const channelOf = (body: string, name: string): string => body.split('<article class="ch ').slice(1).map((r) => r.split('</article>')[0] ?? '').find((r) => r.slice(0, 700).includes(`data-find="${name}"`)) ?? '';
  const head = async (name: string): Promise<{ kind: string; said: string }> => {
    const c = channelOf(await page(), name);
    return { kind: /^ch-(\w+)/.exec(c)?.[1] ?? '', said: /data-said>([^<]*)</.exec(c)?.[1] ?? '' };
  };
  const into = async (name: string, group: number): Promise<{ on: boolean; said: string; now: boolean; there: boolean }> => {
    const f = channelOf(await page(), name).split('<form class="gr"').slice(1).map((x) => x.split('</form>')[0] ?? '').find((x) => x.slice(0, 200).includes(`-into-${String(group)}"`));
    return { there: f !== undefined, on: /name="on"[^>]* checked/.test(f ?? ''), said: /data-line>([^<]*)</.exec(f ?? '')?.[1] ?? '', now: (f ?? '').includes('Bring it now') };
  };
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page())?.[1] ?? '';
  /** As the page's script sends it. */
  const send = (url: string, fields: Record<string, string | string[]>): Promise<Record<string, unknown>> => web.ask(url, { _csrf: csrf, botProfileId: String(bot), ...fields });
  const flip = (source: number, dest: number, on: boolean, older?: string) =>
    send('/bridge/switch', { sourceGroupId: String(source), destGroupId: String(dest), ...(on ? { on: 'on' } : {}), ...(older ? { older } : {}) });
  const routes = () => listBridgeMappings(db, bot);
  const sent: { group: number; text: string }[] = [];
  let item = 70_000;
  const deps: BridgeDeps = {
    db,
    port: () =>
      ({
        sendText: (group: number, text: string) => {
          sent.push({ group, text });
          return Promise.resolve({ itemId: ++item, sharedMsgId: `s-${String(item)}`, raw: null });
        },
      }) as unknown as ReturnType<BridgeDeps['port']>,
    isEnabledFor: () => true,
    linesFor: () => ({ lang: 'en', attributionFor: (n) => `From ${n}`, remainderLine: (_n, k) => `and ${String(k)} more` }),
    storeMedia: null,
    maxFileBytes: () => 1000,
    mediaRetention: () => ({ enabled: false, days: 30 }),
    mediaRoot: null,
  };
  let nr = 0;
  const post = (source: number, text: string, hoursAgo = 0) =>
    insertBridgePost(db, { botProfileId: bot, sourceGroupId: source, sharedMsgId: `p-${String(++nr)}`, itemId: nr, text, postedAt: new Date(Date.now() - hoursAgo * 3_600_000) });
  const until = async (what: () => Promise<boolean>): Promise<boolean> => {
    for (let i = 0; i < 200; i++) {
      if (await what()) return true;
      await new Promise((r) => setTimeout(r, 10));
    }
    return false;
  };

  console.log('1. The page shows what is there');
  let body = await page();
  const main = body.slice(body.indexOf('data-page-layer'), body.indexOf('data-add-screen'));
  check('every channel once, and nowhere a form to set one up', main.split('<article class="ch ').length === 3 && !/name="link"|Join a channel|<select[^>]*sourceGroupId/.test(main));
  check('no band and no word "pairing"', !main.includes('class="bn"') && !/pairing|goes where/i.test(body));
  check('one button at the head adds', body.split('data-add="add"').length === 2 && /<div class="ph">[\s\S]*?data-add="add"[\s\S]*?<\/div>/.test(body));
  check('the old addresses lead here', (await app.inject({ url: '/healthz' })).statusCode === 200 && (await web.where('/abilities/channel-bridge/mappings?bot=1')) === `${LIST}?bot=1` && (await web.where('/bridge/mappings')) === LIST);
  check('connected and going nowhere is amber, and says so', (await head('Town News')).kind === 'warn' && (await head('Town News')).said === 'Connected, but it goes nowhere. Switch a group on.');
  check('every group she is in has a switch, off', !(await into('Town News', DESK)).on && !(await into('Town News', ALLOTMENTS)).on && (await into('Town News', ALLOTMENTS)).there);
  check('one she left has none, and says why under Details', !(await into('Town News', 7)).there && /id="channel-9-not-7"[\s\S]*?no longer in it/.test(channelOf(body, 'Town News')));

  console.log('2. The switch');
  check('on: it is done at once', (await flip(9, DESK, true))['refused'] === null && (await into('Town News', DESK)).on);
  check('  and its row says what now happens', (await into('Town News', DESK)).said === 'New posts arrive here within about a minute.' && (await head('Town News')).kind === 'ok');
  check('  as a new one starts: at once, and once', (await routes()).length === 1 && (await routes())[0]?.intervalMinutes === NEW_PAIRING.intervalMinutes && (await routes())[0]?.maxRepeats === 1);
  const id = (await routes())[0]?.id ?? 0;
  await web.send(`/bridge/mappings/${String(id)}/cadence`, { _csrf: csrf, when: 'rhythm', intervalMinutes: '90', messageCount: '', maxAgeHours: '48', maxRepeats: '2' });
  check('a rhythm is said in the row', (await into('Town News', DESK)).said === 'New posts arrive here every 90 minutes, and each post up to 2 times.', (await into('Town News', DESK)).said);
  await db.query(`INSERT INTO cinderella_bridge_forwards (mapping_id, post_id, kind, origin) SELECT $1, $2, 'featured', '{"v":1,"source":"simplex-channel","channelKey":"k","channelName":"Town News","postedAt":"2026-12-28T10:00:00Z","sharedMsgId":"x"}'::jsonb`, [id, (await post(9, 'Heard already.')).id]);
  await db.query(`UPDATE cinderella_bridge_posts SET resolution = 'completed', resolved_at = now()`);
  await flip(9, DESK, false);
  check('off: nothing is deleted, neither rhythm nor record', (await routes())[0]?.enabled === false && (await routes())[0]?.intervalMinutes === 90 && (await db.query('SELECT 1 FROM cinderella_bridge_forwards WHERE mapping_id = $1', [id])).rows.length === 1);
  await flip(9, DESK, true);
  check('on again: the same one with its rhythm', (await routes()).length === 1 && (await routes())[0]?.id === id && (await routes())[0]?.enabled === true && (await routes())[0]?.intervalMinutes === 90 && (await routes())[0]?.maxAgeHours === 48);
  check('twice the same is no error', (await flip(9, DESK, true))['refused'] === null && (await routes()).length === 1);
  check('a group she left is refused when it is sent anyway', /not in that group any more/.test(String((await flip(9, 7, true))['refused'])) && (await routes()).length === 1);
  check('a channel can never be the group', /It is a channel and not a group/.test(String((await flip(9, 10, true))['refused'])));
  await web.send(`/bridge/mappings/${String(id)}/cadence`, { _csrf: csrf, when: 'at-once' });

  console.log('3. What waits, and what is in the way');
  await post(9, 'The fair opens.');
  check('a waiting post is said in the row of the group, with the way to bring it', /^1 post waits for this group and goes in at the next look/.test((await into('Town News', DESK)).said) && (await into('Town News', DESK)).now, (await into('Town News', DESK)).said);
  check('  and not in a group that is off', !(await into('Town News', ALLOTMENTS)).now);
  await db.query(`UPDATE cinderella_plugin_overrides SET value = 'false'::jsonb WHERE bot_profile_id = $1 AND plugin_id = 'channel-bridge'`, [bot]);
  check('the bridge is off for the bot: the row says so and what to do', /Channel Bridge is off for this bot. Switch it on at the top/.test((await into('Town News', DESK)).said) && (await page()).includes('The Channel Bridge is off for'));
  await db.query(`UPDATE cinderella_plugin_overrides SET value = 'true'::jsonb WHERE bot_profile_id = $1 AND plugin_id = 'channel-bridge'`, [bot]);

  console.log('4. Posts from before');
  await post(9, 'Rain on Sunday.', 2);
  await post(9, 'Three days old.', 72);
  let answer = await flip(9, ALLOTMENTS, true);
  const ask = answer['ask'] as { words: string; bring: string; leave: string; keep: string } | undefined;
  check('switching a second group on says how many would go in, and which group', ask?.words === '2 older posts would go into Riverside right away. Bring them in?', JSON.stringify(answer));
  check('  and nothing was switched on by asking', (await routes()).length === 1);
  const plainPage = await web.post('/bridge/switch', { _csrf: csrf, botProfileId: String(bot), sourceGroupId: '9', destGroupId: String(ALLOTMENTS), on: 'on' });
  check('  without a script it is a page with the same three answers', plainPage.includes('2 older posts would go into Riverside') && plainPage.includes('value="bring"') && plainPage.includes('value="leave"') && plainPage.includes('Keep it off') && (await routes()).length === 1);
  answer = await flip(9, ALLOTMENTS, true, 'leave');
  check('left out: the older ones still go into the first group, and say so', (await page()).includes('Into Cyb3rD3sk: at the next look') && !(await page()).includes('Into Riverside: '));
  check('left out: the group is on, and nothing waits for it', answer['refused'] === null && (await into('Town News', ALLOTMENTS)).said === 'New posts arrive here within about a minute.', (await into('Town News', ALLOTMENTS)).said);
  await post(9, 'Just now.');
  sent.length = 0;
  await runBridgeTick(deps);
  const heard = (g: number): string => sent.filter((x) => x.group === g).map((x) => x.text).join('\n');
  check('  the older ones go into the first group only, the new one into both', heard(DESK).includes('Rain on Sunday') && heard(DESK).includes('The fair opens') && heard(DESK).includes('Just now.') && heard(ALLOTMENTS).includes('Just now.') && !/Rain|fair/.test(heard(ALLOTMENTS)), JSON.stringify(sent));
  await runBridgeTick(deps);
  const open = async (): Promise<number> => (await db.query('SELECT 1 FROM cinderella_bridge_posts WHERE resolution IS NULL')).rows.length;
  check('  and every one of them has ended, none waits for ever', (await open()) === 0, String(await open()));
  await post(10, 'Only this one.', 1);
  await flip(10, DESK, true, 'leave');
  check('one that no group is left for no longer waits, from the very press', !channelOf(await page(), 'Night Watch').includes('Only this one.') && (await open()) === 0);
  sent.length = 0;
  await runBridgeTick(deps);
  const why = (await db.query<{ reason: string }>('SELECT reason FROM cinderella_bridge_suppressions ORDER BY id DESC LIMIT 1')).rows[0]?.reason;
  check('one that no group is left for ends with its record', sent.length === 0 && (await open()) === 0 && why === 'left-out', String(why));
  check('  which the log says in words', (await web.get(`${LIST}/log`)).includes('was from before a group was switched on'));
  await flip(10, DESK, false);
  await post(10, 'Bring me.', 1);
  await flip(10, DESK, true, 'bring');
  sent.length = 0;
  await runBridgeTick(deps);
  check('CONTROL: brought in when that was the answer', heard(DESK).includes('Bring me.'));

  console.log('5. A link, before anything is joined');
  check('its kind is read off it', linkKind(link('x')) === 'channel' && linkKind('simplex:/g#abc?h=a.example') === 'group' && linkKind('https://smp.example.net/a#abc') === 'address' && linkKind('https://simplex.chat/contact#/?v=2') === 'long' && linkKind('hello') === 'none');
  check('and every wrong one is refused in words of its own', new Set(['https://x.example/g#a', 'https://x.example/a#a', 'https://x.example/i#a', 'https://x.example/r#a', 'hello'].map(linkRefusal)).size === 5 && linkRefusal(link('x')) === null);
  check('the same channel through another server name is the same', linkKeyOf('simplex:/c#abc?h=one.example') === linkKeyOf('https://two.example/c#abc') && linkKeyOf('https://two.example/c#abd') !== linkKeyOf('https://two.example/c#abc'));
  core.did.length = 0;
  const wrong = await send('/bridge/look', { link: 'https://smp.example.net/g#abc' });
  check('a wrong link is refused without asking the core', /^That is the link of a group/.test(String(wrong['why'])) && core.did.length === 0);
  const seen = await send('/bridge/look', { link: link('fresh') });
  check('a right one gives the channel\'s own name', seen['name'] === 'Fresh <b>News</b>' && seen['before'] === null, JSON.stringify(seen).slice(0, 200));
  const picture = Buffer.from(String(seen['picture'] ?? '').split(',')[1] ?? '', 'base64');
  check('  and its picture, cleaned', (await sharp(picture).metadata()).format === 'jpeg' && !picture.includes('SECRETAUTHOR') && red.includes('SECRETAUTHOR'));
  check('  and nothing was joined or prepared', core.did.join() === 'plan' && groups.length === 5);
  check('one she is in is said to be there already', /is in "Town News" already/.test(String((await send('/bridge/look', { link: link('town') }))['why'])));
  check('one that nobody runs is refused', String((await send('/bridge/look', { link: link('nobody') }))['why']).length > 20);

  console.log('6. Adding');
  core.ending = 'waits';
  const added = await send('/bridge/add', { link: link('slow'), into: [String(DESK), String(ALLOTMENTS)] });
  const slow = Number(added['groupId']);
  check('joining is begun, and the answer names the record', added['started'] === true && slow > 10, JSON.stringify(added));
  check('meanwhile its row says "Connecting", with the groups already on', (await head('Slow News')).kind === 'busy' && (await into('Slow News', DESK)).on && (await into('Slow News', DESK)).said === 'New posts go here as soon as it is connected.');
  check('  and nothing goes there yet', !(await routes()).some((m) => m.sourceGroupId === slow));
  await flip(slow, ALLOTMENTS, false);
  check('a group can be switched while it connects', !(await into('Slow News', ALLOTMENTS)).on && (await into('Slow News', DESK)).on);
  core.ending = 'joins';
  core.release();
  check('through: it goes where it was meant to', await until(async () => (await head('Slow News')).kind === 'ok'));
  const now = (await routes()).filter((m) => m.sourceGroupId === slow);
  check('  into the chosen group and not into the other', now.find((m) => m.destGroupId === DESK)?.enabled === true && now.find((m) => m.destGroupId === ALLOTMENTS)?.enabled === false && (await waitingRoutes(db, bot)).length === 0, JSON.stringify(now));
  await post(slow, 'From before she came.', 1);
  await post(slow, 'After she came.');
  sent.length = 0;
  await runBridgeTick(deps);
  check('  what the channel had said before is left out, what comes now goes in', heard(DESK).includes('After she came.') && !heard(DESK).includes('From before'), JSON.stringify(sent));
  check('nothing chosen is allowed too', (await send('/bridge/add', { link: link('fresh') }))['started'] === true && (await until(async () => (await head('Fresh &lt;b&gt;News&lt;/b&gt;')).said.startsWith('Connected, but it goes nowhere'))));
  check('  and its name is text on the page', !(await page()).includes('Fresh <b>News'));

  console.log('7. Removed, and added again');
  await web.send(`/bridge/mappings/${String(now.find((m) => m.destGroupId === DESK)?.id)}/cadence`, { _csrf: csrf, when: 'rhythm', intervalMinutes: '45', messageCount: '', maxAgeHours: '24', maxRepeats: '1' });
  await web.send('/bridge/channel/remove', { _csrf: csrf, botProfileId: String(bot), groupId: String(slow), confirmed: 'yes' });
  check('removed: no row and no route', channelOf(await page(), 'Slow News') === '' && !(await routes()).some((m) => m.sourceGroupId === slow));
  const kept = JSON.stringify((await db.query('SELECT * FROM cinderella_bridge_kept_routes')).rows);
  check('  what is kept of it holds neither its name nor its link', kept.length > 20 && !kept.includes('Slow') && !kept.includes('c#'), kept);
  // The same channel through another server name: another long link, and the same short one.
  core.known[`${link('slow')}?h=other.example`] = 'Slow News';
  const back = await send('/bridge/look', { link: `${link('slow')}?h=other.example` });
  check('its link pasted again offers the groups it went into', JSON.stringify(back['before']) === JSON.stringify([DESK]), JSON.stringify(back['before'] ?? back['why']));
  await send('/bridge/add', { link: link('slow'), into: String(DESK) });
  await until(async () => (await head('Slow News')).kind === 'ok');
  const again = (await routes()).find((m) => m.enabled && m.destGroupId === DESK && ![9, 10].includes(m.sourceGroupId));
  check('  and with the group its rhythm is back', again?.intervalMinutes === 45, JSON.stringify(again));
  check('  and nothing is kept twice', (await db.query('SELECT 1 FROM cinderella_bridge_kept_routes')).rows.length === 0);

  console.log('8. A join that fails');
  core.ending = 'fails';
  core.known[link('bay')] = 'Silent Bay';
  const bay = Number((await send('/bridge/add', { link: link('bay'), into: String(ALLOTMENTS) }))['groupId']);
  const state = async (): Promise<{ channels: Record<string, string>; why: Record<string, string> }> => JSON.parse(await web.get(`${LIST}/state.json?bot=${String(bot)}`)) as never;
  check('the page\'s script is told why', await until(async () => /smp5\.example\.net could not be reached/.test((await state()).why[String(bay)] ?? '')));
  check('  its row says it, and keeps the group that was chosen', (await head('Silent Bay')).kind === 'warn' && (await into('Silent Bay', ALLOTMENTS)).on && /not connected/.test((await into('Silent Bay', ALLOTMENTS)).said));
  core.ending = 'joins';
  const retry = await send('/bridge/channel/connect', { groupId: String(bay) });
  check('  connected again it goes there', /open=\d+/.test(String(retry['to'])) && (await until(async () => (await head('Silent Bay')).kind === 'ok')) && (await into('Silent Bay', ALLOTMENTS)).on);

  console.log('9. Without a script');
  const own = await page('&add=1');
  check('adding is a page of its own, with the link and the groups', /<h1>Add a channel<\/h1>/.test(own) && own.includes('name="link"') && own.split('name="into"').length === 3 && !own.includes('data-add-screen'));
  check('  a refusal comes back to it', (await web.post('/bridge/add', { _csrf: csrf, botProfileId: String(bot), link: 'https://smp.example.net/g#abc' })).includes('That is the link of a group'));
  check('every switch has a button of its own', (body = await page()).split('data-switch').length - 1 === body.split('class="bt b2 bt-s sa-nojs"').length - 1 - (body.match(/Save the rhythm<\/button>/g) ?? []).length);

  console.log(`\n${failures === 0 ? 'ALL PASSED' : `${String(failures)} CHECK(S) FAILED`} - a channel goes into a group by a switch.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
