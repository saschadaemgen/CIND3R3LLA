/**
 * What the server does so that the panel answers at once (CCB-S6-059, D-323). Offline.
 *
 *   1. THE ANSWER TO A STEP brings the page as it is afterwards, and only where it is the page the step
 *      was pressed on: not when it was refused, not when it leads elsewhere, not without the header.
 *   2. THE QUESTIONS TO THE DATABASE: the same numbers as before from fewer questions, and no page asks
 *      more than it may.
 *   3. WHAT IS KEPT of the frame is thrown away by every change, and a failure is not remembered.
 *   4. THE TIMES are measured for each route, told only to who is signed in, and name no address.
 */

import { buildPreviewApp } from './lib/preview-app.js';
import { previewCookie } from './lib/panel-crawl.js';
import { consentOverview } from '../src/db/admin-queries.js';
import { listEmbedInstances } from '../src/db/embeds.js';
import { ARCHIVE_TYPES, countPublished, publishedLastmod, selectionFilters, streamHoldings } from '../src/db/public-archive.js';
import type { Queryable } from '../src/db/pool.js';
import { listChannelPublications } from '../src/plugins/channel-bridge/publication.js';
import { ANSWER_HEADER, byScript, inHead, samePage } from '../src/web/panel/ask.js';
import { Kept } from '../src/web/panel/kept.js';
import { forgetTimes, keepTime, timesOfTheDay } from '../src/web/panel/timing.js';
import { ALL_PAGES } from '../src/web/panel/structure.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail && !ok ? `: ${detail}` : ''}`);
}

const { app, db } = await buildPreviewApp(8964, true);
await app.ready();
const cookie = await previewCookie(app);
const get = (url: string) => app.inject({ method: 'GET', url, headers: { cookie, accept: 'text/html' } });
const csrf = /data-csrf="([^"]+)"/.exec((await get('/home')).body)?.[1] ?? '';
const post = (url: string, body: Record<string, string>, at?: string) =>
  app.inject({
    method: 'POST',
    url,
    headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/x-www-form-urlencoded', ...(at === undefined ? {} : { 'x-panel-ask': at }) },
    payload: new URLSearchParams(body).toString(),
  });

console.log('\n1. The answer to a step');
const LIST = '/publishing/streams';
let r = await post('/embeds', { name: 'A lamp in the hall' }, LIST);
const head = JSON.parse(decodeURIComponent(String(r.headers[ANSWER_HEADER] ?? 'null'))) as { to: string; refused: string | null; said: string | null } | null;
check('it is the page, with the outcome in its head', r.statusCode === 200 && String(r.headers['content-type']).startsWith('text/html') && head !== null && head.refused === null && head.to.startsWith(LIST), JSON.stringify(head));
check('as it is afterwards, and the same a browser gets', r.body.includes('A lamp in the hall') && r.body.replace(/\d+ ms|\d\d:\d\d:\d\d/g, '') === (await get(LIST)).body.replace(/\d+ ms|\d\d:\d\d:\d\d/g, ''));
check('it leads nowhere by itself', r.headers['location'] === undefined);
r = await post('/embeds', { name: 'Another one' }, '1');
check('who asks for the outcome alone gets that', String(r.headers['content-type']).includes('json') && (r.json() as { refused: string | null }).refused === null && !r.body.includes('<html'));
r = await post('/embeds', { name: 'A third one' }, '/home');
check('pressed on another page there is no page in it', String(r.headers['content-type']).includes('json') && r.headers[ANSWER_HEADER] === undefined);
r = await post('/embeds', { name: '' }, LIST);
check('refused, it says why and draws nothing', String(r.headers['content-type']).includes('json') && String((r.json() as { refused: string | null }).refused).length > 5, r.body.slice(0, 200));
r = await post('/embeds', { name: 'A fourth one' });
check('without a script it is a redirect as ever', r.statusCode === 302 && String(r.headers['location']).startsWith(LIST));
r = await app.inject({ method: 'POST', url: '/embeds', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', 'x-panel-ask': LIST }, payload: 'name=x' });
check('without the token it is refused like any other', r.statusCode === 403 && !r.body.includes('<html'));
r = await app.inject({ method: 'POST', url: '/embeds', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-panel-ask': LIST }, payload: 'name=x' });
check('and without a session it draws no page', r.statusCode === 401 && !r.body.includes('<html'));
const switched = (older?: string) => post('/bridge/switch', { botProfileId: '1', sourceGroupId: '901', destGroupId: '6', on: 'on', ...(older ? { older } : {}) }, '/abilities/channel-bridge');
r = await switched();
check('a route that asks back does so whichever way the script calls', String(r.headers['content-type']).includes('json') && typeof (r.json() as { ask?: unknown }).ask === 'object' && byScript({ headers: { 'x-panel-ask': '1' } }) && !byScript({ headers: {} }), r.body.slice(0, 200));
check('what the page would say about the step is taken out of its address', samePage('/a/b?saved=1&bot=2&notice=~x#c', '/a/b') === '/a/b?bot=2' && samePage('/a/b', '/a') === null && samePage('/a/b', undefined) === null);
check('too many words for the head go into the body', inHead({ to: '/a', refused: null, said: 'ä'.repeat(900) }) === null && inHead({ to: '/a', refused: null, said: 'Done' }) !== null);

console.log('\n2. The questions to the database');
const streams = await listEmbedInstances(db);
const kindsOf = (s: (typeof streams)[number]['settings']) => ARCHIVE_TYPES.filter((t) => s.media[t]);
const together = await streamHoldings(db, streams.map((i) => ({ kinds: kindsOf(i.settings), filters: selectionFilters(i.settings) })));
const alone = await Promise.all(
  streams.map(async (i) => {
    const kinds = kindsOf(i.settings);
    return { posts: await countPublished(db, kinds, { page: 1, pageSize: 1, ...selectionFilters(i.settings) }), newest: await publishedLastmod(db, kinds, i.settings) };
  }),
);
check('all streams in one question give what each gave by itself', JSON.stringify(together) === JSON.stringify(alone) && alone.some((x) => x.posts > 0), `${JSON.stringify(together)} ${JSON.stringify(alone)}`);
check('a stream that shows no kind of post holds none, and none at all asks nothing', JSON.stringify(await streamHoldings(db, [{ kinds: [], filters: {} }, { kinds: ['text'], filters: {} }])).startsWith('[{"posts":0,"newest":null},{"posts":') && (await streamHoldings({ query: () => Promise.reject(new Error('asked')) } as unknown as Queryable, [])).length === 0);
const channels = await listChannelPublications(db);
const byHand = await db.query<{ id: string; n: string }>(
  `SELECT p.public_id AS id, (SELECT count(*) FROM published_message_index m WHERE m.bridge_channel_public_id = p.public_id AND NOT m.channel_post) AS n FROM cinderella_bridge_channel_publication p`,
);
check('a channel counts the same public announcements', channels.length > 1 && channels.some((c) => c.published > 0) && channels.every((c) => c.published === Number(byHand.rows.find((x) => x.id === c.publicId)?.n)), JSON.stringify(channels.map((c) => c.published)));
const members = await consentOverview(db);
const memberByHand = await db.query<{ id: string; n: string }>('SELECT member_id AS id, (SELECT count(*) FROM published_messages p WHERE p.sender_member_id = c.member_id) AS n FROM consent c');
check('a member counts the same public posts', members.some((m) => m.publishedCount > 0) && members.every((m) => m.publishedCount === Number(memberByHand.rows.find((x) => x.id === m.memberId)?.n)));

const pages = ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href]));
const many: string[] = [];
let judged = 0;
const query = db.query.bind(db);
for (const path of [...pages, `${LIST}/${streams[0]?.id ?? ''}`]) {
  let asked = 0;
  let whole = 0;
  db.query = ((text: string, values?: readonly unknown[]) => {
    asked++;
    if (/published_message|message_publish_state/.test(text)) whole++;
    return query(text, values);
  }) as typeof db.query;
  await get(path);
  judged = Math.max(judged, whole);
  if (asked > 32 || whole > 4) many.push(`${path} ${String(asked)} (${String(whole)} over the whole archive)`);
}
db.query = query as typeof db.query;
check('no page asks more than 32 times, nor judges the whole archive more than four times', many.length === 0 && judged > 0, many.join(', '));

console.log('\n3. What is kept');
const kept = new Kept();
let reads = 0;
const read = (): Promise<number> => Promise.resolve(++reads);
check('asked twice, read once', (await kept.get('a', read)) === 1 && (await kept.get('a', read)) === 1);
kept.forget();
check('after a change it is read again', (await kept.get('a', read)) === 2);
await kept.get('b', () => Promise.reject(new Error('away'))).catch(() => undefined);
check('a failure is not remembered', (await kept.get('b', () => Promise.resolve(5))) === 5);
await get('/home');
await db.query(`UPDATE cinderella_bot_profiles SET display_name = 'Renamed' WHERE id = (SELECT max(id) FROM cinderella_bot_profiles)`);
await post('/embeds', { name: 'A fifth one' });
check('every step in the panel throws the frame away', (await get('/home')).body.includes('Renamed'));

console.log('\n4. The times');
const home = await get('/home');
check('who is signed in gets them with the page', /^total;dur=[\d.]+, db;dur=[\d.]+;desc="\d+ questions"$/.test(String(home.headers['server-timing'])) && !/desc="0 /.test(String(home.headers['server-timing'])), String(home.headers['server-timing']));
const publicPage = await app.inject({ method: 'GET', url: `/embed/${streams[0]?.id ?? ''}?q=zebrafinch` });
check('a visitor does not, and neither does the sign-in page', publicPage.statusCode === 200 && publicPage.headers['server-timing'] === undefined && (await app.inject({ method: 'GET', url: '/login' })).headers['server-timing'] === undefined);
const times = timesOfTheDay();
check('a public page is measured by its route, never by its address', times.some((t) => t.route === 'GET /embed/:id') && !JSON.stringify(times).includes('zebrafinch') && !JSON.stringify(times).includes(streams[0]?.id ?? 'x'));
await get('/nowhere/zebrafinch');
check('an address that leads nowhere is not kept', !JSON.stringify(timesOfTheDay()).includes('zebrafinch'));
const table = (await get('/engine/telemetry')).body;
check('Telemetry shows them, by the names of the pages', table.includes('id="page-times"') && (table.match(/data-route-row/g) ?? []).length > 5 && table.includes('<span'));
forgetTimes();
const now = Date.now();
keepTime('GET /old', 5, 1, now - 25 * 3_600_000);
for (let i = 1; i <= 100; i++) keepTime('GET /a', i, 3, now);
const [a, ...rest] = timesOfTheDay(now);
check('one day is kept, with the middle and the slow end', rest.length === 0 && a?.count === 100 && a.median === 51 && a.slow === 96 && a.questions === 3, JSON.stringify(a));
for (let i = 0; i < 25_000; i++) keepTime('GET /b', 1, 1, now);
check('and never more than fits', timesOfTheDay(now).reduce((n, t) => n + t.count, 0) <= 20_000);

await app.close();
console.log(failures === 0 ? '\nThe server answers at once: PASSED\n' : `\nThe server answers at once: ${String(failures)} FAILED\n`);
process.exit(failures === 0 ? 0 : 1);
