/**
 * A conversation in the stream reads from top to bottom (CCB-S6-058, D-321), without a browser: the
 * rules of what hangs together, the order the server and the page's script put posts in, every page
 * of a stream full of conversations, and the live check. On the REAL server over an in-process
 * Postgres, with invented members.
 *
 *   npx tsx scripts/verify-conversation.ts            all parts, about half a minute
 *   PART=rules|pages|evening npx tsx ...              one of them
 *
 * What it cannot show is what moves: that is `verify:conversation-browser`.
 */

import { runInNewContext } from 'node:vm';
import { ADA, BOB, DEMO, FOREIGN } from './lib/full-view-stage.js';
import { buildTalkStage } from './lib/talk-stage.js';
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import { insertBotMessage } from '../src/db/bot-messages.js';
import { AGAIN_WITHIN_MS, arrange, linkUp, listTalkByCursor, listTalkPage, talkState, type Place, type Standing } from '../src/db/conversations.js';
import { createEmbedInstance, getEmbedInstance, type EmbedSettings } from '../src/db/embeds.js';
import { upsertMessage } from '../src/db/messages.js';
import { ARCHIVE_TYPES, decodeCursor, listPublishedItems, selectionFilters, type Cursor } from '../src/db/public-archive.js';
import { ARRANGE_CORE } from '../src/web/front/talk-client.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}
const PART = process.env['PART'] ?? 'rules,pages,evening';

/** The same numbers in every run. */
function dice(seed: number): (n: number) => number {
  let s = seed;
  return (n) => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((s / 2_147_483_648) * n);
  };
}

/** Pairs of which the answer stands above what it answers. A copy right above the answer counts. */
function upsideDown(list: readonly { id: number; copy?: number | undefined }[], to: ReadonlyMap<number, number>): string[] {
  const at = new Map(list.map((x, i) => [x.id, i]));
  return list.flatMap((x, i) => {
    const q = to.get(x.id);
    const there = q === undefined ? undefined : at.get(q);
    return there === undefined || there < i || x.copy === q ? [] : [`${String(x.id)} above ${String(q)}`];
  });
}

/* ── what hangs together ──────────────────────────────────────────────────── */

function rules(): void {
  console.log('\n1. What hangs together');
  const T = Date.parse('2026-12-28T18:00:00Z');
  const make = (rows: [who: string, seconds: number, to?: number, extra?: Partial<Place>][]): (number | null)[] => {
    const places = rows.map(([who, s, to, extra], i): Place => ({
      id: i + 1, at: (T + s * 1000) * 1000, cursor: '', day: '2026-12-28', chat: 1, who, hers: who.startsWith('BOT'), channel: false, elsewhere: false,
      replyTo: who.startsWith('BOT') ? (to ?? null) : null, shared: `s${String(i + 1)}`, quotes: who.startsWith('BOT') || to === undefined ? null : `s${String(to)}`, hit: true, up: null, ...extra,
    }));
    linkUp(places);
    return places.map((p) => p.up);
  };
  const is = (label: string, got: (number | null)[], want: (number | null)[]): void => check(label, got.join() === want.join(), `${got.join()} and not ${want.join()}`);
  is('her answer, a reply to it, and her answer to that', make([['A', 0], ['BOT', 4, 1], ['A', 60, 2], ['BOT', 64, 3]]), [null, 1, 2, 3]);
  is('a reply after hours still belongs to it', make([['A', 0], ['BOT', 4, 1], ['A', 9000, 2]]), [null, 1, 2]);
  is('a second member who replies belongs to it, and one who replies to a member', make([['A', 0], ['BOT', 4, 1], ['B', 60, 2], ['C', 70, 3]]), [null, 1, 2, 3]);
  const bound = AGAIN_WITHIN_MS / 1000;
  is('the same member again by name, ten minutes after her answer', make([['A', 0], ['BOT', 4, 1], ['A', 4 + bound, undefined], ['BOT', 700, 3]]), [null, 1, 1, 3]);
  is('CONTROL: a second later it is a new conversation', make([['A', 0], ['BOT', 4, 1], ['A', 5 + bound, undefined], ['BOT', 700, 3]]), [null, 1, null, 3]);
  is('two questions before she answers either', make([['A', 0], ['A', 3], ['BOT', 5, 1], ['BOT', 7, 2]]), [null, 1, 1, 2]);
  is('not when somebody else wrote in that chat meanwhile', make([['A', 0], ['BOT', 4, 1], ['B', 10], ['A', 20], ['BOT', 24, 4]]), [null, 1, null, null, 4]);
  is('nor when it was between her question and her answer', make([['A', 0], ['B', 2], ['BOT', 4, 1], ['A', 20], ['BOT', 24, 4]]), [null, null, 1, null, 4]);
  is('nor when she said something unasked', make([['A', 0], ['BOT', 4, 1], ['BOT', 10], ['A', 20], ['BOT', 24, 4]]), [null, 1, null, null, 4]);
  is('a post in another chat is not in between', make([['A', 0], ['BOT', 4, 1], ['B', 10, undefined, { chat: 2 }], ['A', 20], ['BOT', 24, 4]]), [null, 1, null, 1, 4]);
  is("nor is a channel's post, which was not said in a chat", make([['A', 0], ['BOT', 4, 1], ['X', 10, undefined, { channel: true, elsewhere: true }], ['A', 20], ['BOT', 24, 4]]), [null, 1, null, 1, 4]);
  is('another member by name is a conversation of its own', make([['A', 0], ['BOT', 4, 1], ['B', 10], ['BOT', 12, 3]]), [null, 1, null, 3]);
  is('another bot too', make([['A', 0], ['BOT', 4, 1], ['A', 10], ['BOT2', 12, 3]]), [null, 1, null, 3]);
  is('words she did not answer were not to her', make([['A', 0], ['BOT', 4, 1], ['A', 10]]), [null, 1, null]);
  is('nothing hangs together across midnight', make([['A', 0], ['BOT', 4, 1, { day: '2026-12-29' }], ['A', 10, 2, { day: '2026-12-29' }], ['A', 20, undefined, { day: '2026-12-30' }], ['BOT', 21, 4, { day: '2026-12-30' }]]), [null, null, 2, null, 4]);
  is('a reply to an announcement of a channel is not part of one', make([['BOT', 0, undefined, { channel: true }], ['A', 10, 1]]), [null, null]);

  console.log('\n2. The order, on the server and in the page');
  const page = runInNewContext(`(${ARRANGE_CORE})`) as (posts: Standing[]) => Standing[][][];
  let same = 0;
  let wrong = 0;
  let lost = 0;
  let apart = 0;
  const RUNS = 1500;
  for (let n = 0; n < RUNS; n++) {
    const roll = dice(n + 1);
    const posts = Array.from({ length: 1 + roll(40) }, (_, i): Standing => ({
      id: i + 1,
      // Clocks that are wrong and posts of the same moment are among them.
      at: 1000 * i + (roll(5) === 0 ? -roll(9000) : 0) - (roll(6) === 0 ? 1000 : 0),
      up: i > 0 && roll(3) > 0 ? (roll(12) === 0 ? 900 + roll(9) : 1 + roll(i)) : null,
      hers: roll(2) === 0,
    }));
    const mixed = [...posts].sort((a, b) => ((a.id * 7919) % 41) - ((b.id * 7919) % 41));
    const mine = arrange(mixed);
    const theirs = page(mixed);
    if (JSON.stringify(mine) === JSON.stringify(theirs)) same++;
    const flat = mine.flat(2);
    wrong += upsideDown(flat, new Map(posts.flatMap((p) => (p.up === null ? [] : [[p.id, p.up] as const])))).length;
    if (new Set(flat.map((p) => p.id)).size !== posts.length || flat.length !== posts.length) lost++;
    // Her answer stands right under what it answers, with only other answers of hers between.
    for (const e of mine.flat()) if (e.slice(1).some((p) => !p.hers || p.up !== e[0]?.id)) apart++;
  }
  check(`${String(RUNS)} streams of dice: both put them in the same order`, same === RUNS, `${String(RUNS - same)} differ`);
  check('nothing stands above what it answers, also with wrong clocks', wrong === 0, String(wrong));
  check('no post is lost and none is there twice', lost === 0, String(lost));
  check('an exchange is one word and her answers to it', apart === 0, String(apart));
}

/* ── every page of a full stream ──────────────────────────────────────────── */

async function pages(): Promise<void> {
  console.log('\n3. All pages of a stream full of conversations');
  const stage = await buildTalkStage();
  const { db } = stage;
  const roll = dice(58);
  const people = [ADA, BOB, 'member-carl-000000000000', 'member-dora-000000000000'];
  for (const p of people) await recordOptIn(db, p, '2026-07-01T00:00:00Z');
  // Five days, some busy: replies, words by name, members among themselves, silent members.
  let item = 90_000;
  let clock = Date.now() - 5 * 86_400_000;
  const said: { id: number; shared: string; hers: boolean }[] = [];
  for (let n = 0; n < 420; n++) {
    clock += (roll(9) === 0 ? 3_600_000 * (1 + roll(5)) : 1000 * (2 + roll(200))) * 0.5;
    if (clock > Date.now() - 60_000) break;
    const long = n > 120 && n < 190;
    const group = !long && roll(9) === 0 ? FOREIGN : DEMO;
    const silent = !long && roll(12) === 0;
    const to = (long || roll(3) > 0) && group === DEMO ? said[said.length - 1 - (long ? 0 : roll(6))] : undefined;
    item += 1;
    const q = await upsertMessage(db, {
      groupId: group, groupMsgId: item, sharedMsgId: `p-${String(item)}`, senderMemberId: silent ? 'member-silent-0000000000' : (people[long ? 0 : roll(4)] ?? ADA), senderDisplayName: 'Somebody',
      sentAt: new Date(clock).toISOString(), type: 'text', textBody: `Word ${String(n)}`, linksText: null, rawJson: to ? { chatItem: { quotedItem: { sharedMsgId: to.shared } } } : {},
    });
    if (group === DEMO) said.push({ id: q, shared: `p-${String(item)}`, hers: false });
    if (group === DEMO && (long || roll(3) > 0)) {
      item += 1;
      const a = await insertBotMessage(db, {
        groupId: DEMO, groupMsgId: item, sharedMsgId: `p-${String(item)}`, senderMemberId: 'bot', senderDisplayName: 'Cinderella', sentAt: new Date(clock + 900).toISOString(),
        text: `Answer ${String(n)}`, category: 'conversation', lang: 'en', searchBody: `Answer ${String(n)}`, mentions: [], replyToId: q, rawJson: {},
      });
      said.push({ id: a, shared: `p-${String(item)}`, hers: true });
    }
  }
  const s = (await getEmbedInstance(db, stage.talk))?.settings as EmbedSettings;
  const f = { ...selectionFilters(s), zone: s.timeZone };
  const types = [...ARCHIVE_TYPES];
  const day = await db.query<{ id: string; to: string | null; d: string; dto: string | null }>(
    `SELECT r.id, coalesce(r.reply_to_id, p.id) AS to, to_char(r.sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d,
            to_char(coalesce(p.sent_at, h.sent_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS dto
       FROM messages r LEFT JOIN messages p ON p.group_id = r.group_id AND p.shared_msg_id = r.quoted_shared_id LEFT JOIN messages h ON h.id = r.reply_to_id`,
  );
  const to = new Map(day.rows.flatMap((r) => (r.to !== null && r.d === r.dto ? [[Number(r.id), Number(r.to)] as const] : [])));

  for (const [name, filters] of [['everything', f], ['only text of one group', { ...f, type: 'text' as const, from: { src: [], groups: [DEMO], channels: [] } }], ['two days', { ...f, since: new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10), until: new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10) }]] as const) {
    const all = await listPublishedItems(db, types, { ...filters, page: 1, pageSize: 2000 });
    const want = all.items.map((i) => i.id).sort((a, b) => a - b).join();
    const first = await listTalkPage(db, types, filters, 1, 16);
    const walked = [...first.ids];
    const up = new Map(first.up);
    let size = first.ids.length;
    let next = first.nextCursor;
    let count = 1;
    for (let more = first.hasMore; more && next; count++) {
      const p = await listTalkByCursor(db, types, filters, decodeCursor(next) as Cursor, 'older', 16);
      walked.push(...p.ids);
      p.up.forEach((v, k) => up.set(k, v));
      size = Math.max(size, p.ids.length);
      [more, next] = [p.hasMore, p.nextCursor];
      if (count > 300) break;
    }
    check(`${name}: ${String(count)} pages hold the ${String(all.total)} posts of the list of today, none twice`, new Set(walked).size === walked.length && [...walked].sort((a, b) => a - b).join() === want && first.total === all.total, `${String(walked.length)} walked, ${String(new Set(walked).size)} different, total ${String(first.total)}`);
    const at = new Map(all.items.map((i) => [i.id, i]));
    const order = arrange(walked.map((id) => ({ id, at: Date.parse(at.get(id)?.sentAt ?? ''), up: up.get(id) ?? null, hers: at.get(id)?.isBot === true }))).flat(2);
    const wrong = upsideDown(order, to);
    check(`${name}: nothing stands above what it answers`, wrong.length === 0, wrong.slice(0, 5).join(', '));
    const numbered: number[] = [];
    for (let n = 1; n <= Math.ceil(all.total / 30); n++) numbered.push(...(await listTalkPage(db, types, filters, n, 30)).ids);
    check(`${name}: pages by number hold the same, none twice`, numbered.length === all.total && [...numbered].sort((a, b) => a - b).join() === want, String(numbered.length));
    if (name === 'everything') {
      const before = upsideDown(all.items.map((i) => ({ id: i.id, copy: i.replyToId ?? undefined })), to);
      check(`CONTROL: by time alone there are many (${String(before.length)})`, before.length > 20);
      check(`the largest page has ${String(size)} posts`, size <= 16 + 24 + 8);
      const back = await listTalkByCursor(db, types, filters, decodeCursor(first.nextCursor ?? '') as Cursor, 'newer', 16);
      check('and the way back up gives posts of the first page', back.ids.length > 0 && back.ids.every((id) => first.ids.includes(id)));
      const items = all.items.filter((i) => first.ids.includes(i.id));
      const top = items[0];
      const state = await talkState(db, types, filters, first.ids, decodeCursor(first.nextCursor ?? '') as Cursor, decodeCursor(top?.cursor ?? '') as Cursor);
      check('the live check of the first page finds nothing missing and nothing new', state.missing.length === 0 && !state.hasNewer, JSON.stringify(state.missing));
      check('and the same links', JSON.stringify(state.up) === JSON.stringify(Object.fromEntries([...first.up].sort(([a], [b]) => a - b))) || Object.entries(state.up).every(([k, v]) => first.up.get(Number(k)) === v), '');
    }
  }
  await stage.close();
}

/* ── the evening ──────────────────────────────────────────────────────────── */

async function evening(): Promise<void> {
  console.log('\n4. One evening on the page, without scripts');
  const stage = await buildTalkStage();
  const { app, db } = stage;
  const e = await stage.evening();
  const get = async (path: string, id = stage.talk): Promise<string> => (await app.inject({ url: `/embed/${id}${path}` })).body;
  type Row = { id: number; hidden: boolean; copy: number | undefined; goes: boolean; cut: boolean; html: string };
  const rows = (body: string): Row[] =>
    [...body.matchAll(/<li class="item([^"]*)" id="msg-(\d+)"([^>]*)>[\s\S]*?\n {6}<\/li>/g)].map((m) => {
      const copy = /class="st-m [^"]*asked" data-of="(\d+)"( hidden)?/.exec(m[0]);
      return { id: Number(m[2]), hidden: / hidden/.test(m[3] ?? ''), copy: copy && !copy[2] ? Number(copy[1]) : undefined, goes: / goes/.test(m[1] ?? ''), cut: / cut/.test(m[1] ?? ''), html: m[0] };
    });
  /** What a visitor reads, from the top. */
  const read = (body: string): number[] => rows(body).filter((r) => !r.hidden).flatMap((r) => (r.copy === undefined ? [r.id] : [r.copy, r.id]));
  const of = (list: number[]): number[] => list.filter((id) => e.order.includes(id));
  const frame = await get('?view=frame');
  check('nine turns stand in the order they were said', of(read(frame)).join() === e.order.join(), `${of(read(frame)).join()} and not ${e.order.join()}`);
  const seen = read(frame);
  const span = seen.slice(seen.indexOf(e.order[0] ?? 0), seen.indexOf(e.order[e.order.length - 1] ?? 0) + 1);
  check('and nothing stands between them, neither the other member nor the channel', span.length === e.order.length);
  check('those two stand below the conversation, whose last word is newer', seen.indexOf(e.between.bob) > seen.indexOf(e.order[0] ?? 0) && seen.indexOf(e.between.channel) > seen.indexOf(e.between.bob));
  check('every message stands there once', new Set(seen).size === seen.length, seen.filter((x, i) => seen.indexOf(x) !== i).join());
  const mine = rows(frame).filter((r) => e.order.includes(r.id) && !r.hidden);
  check('close together inside, and the distance of today after the last', mine.slice(0, -1).every((r) => r.goes) && mine[mine.length - 1]?.goes === false, mine.map((r) => `${String(r.id)}${r.goes ? '+' : ''}`).join());
  check('one line at the beginning and none inside', mine.map((r) => r.cut).slice(1).every((c) => !c));
  check('without a script everything is open and no button stands there', !frame.replace(/<script[\s\S]*?<\/script>/g, '').includes('class="earlier"'));
  const chunk = JSON.parse(await get('/page?dir=older&view=frame')) as { html: string; joined: boolean };
  check('the page the script asks for has the same order', of(read(chunk.html)).join() === e.order.join() && chunk.joined);
  check('the window of a home page too', of(read(await get('?view=teaser'))).join() === e.order.join());
  check("and the stream's own page", of(read(await get(''))).join() === e.order.join());

  console.log('\n5. Where a visitor asked for something else');
  const hits = JSON.parse(await get('/page?dir=older&view=frame&q=Cinderella')) as { html: string; joined: boolean };
  check('a search gives its hits, the newest first, with single exchanges', !hits.joined && !hits.html.includes('data-up=') && !hits.html.includes(' goes'));
  const best = JSON.parse(await get('/page?dir=older&view=frame&sort=top-all')) as { html: string; joined: boolean };
  check('the best rated stay in their order', !best.joined && rows(best.html).every((r) => !r.hidden));
  check('the rows are not touched', !(await get('?view=frame', stage.rows)).includes('data-up'));
  const slides = JSON.parse(await get(`/view/m${String(e.order[2])}?show=2`)) as { older?: { token?: string } | null; error?: string };
  check('the slideshow goes by time as ever', slides.error === undefined, JSON.stringify(slides).slice(0, 200));

  console.log('\n6. Live');
  const held = rows(frame).map((r) => r.id);
  const cursor = (id: number): string => new RegExp(`id="msg-${String(id)}" data-cursor="([^"]+)"`).exec(frame)?.[1] ?? '';
  const ends = `&cursor=${/data-next-cursor="([^"]*)"/.exec(frame)?.[1] ?? ''}&top=${cursor(e.order[e.order.length - 1] ?? 0)}`;
  type State = { hash: string; ids: number[]; hasNewer: boolean; up: Record<string, number> };
  const state = async (): Promise<State> => JSON.parse(await get(`/state?view=frame&ids=${held.join()}${ends}`)) as State;
  const quiet = await state();
  check('nothing happened: the live check agrees with the page', quiet.hash === /data-hash="([^"]*)"/.exec(frame)?.[1] && !quiet.hasNewer && quiet.ids.length === held.length, JSON.stringify([quiet.hash, quiet.hasNewer, quiet.ids.length, held.length]));
  const last = await e.answerLast();
  const news = await state();
  check('she answers: something newer, and every post of the page is still there', news.hasNewer && news.ids.length === held.length);
  const fresh = JSON.parse(await get(`/page?view=frame&dir=newer${ends.replace(/&cursor=[^&]*/, '').replace('&top=', '&cursor=')}`)) as { html: string };
  check('what is fetched then is the whole conversation, with the new answer at its end', of(read(fresh.html)).length >= e.order.length && read(fresh.html).at(-1) === last, read(fresh.html).join());
  check('after a reload it stands there too', read(await get('?view=frame')).filter((id) => e.order.includes(id) || id === last).join() === [...e.order, last].join());
  const card = JSON.parse(await get(`/card/${String(e.order[2])}?view=frame`)) as { html: string };
  check('a card by itself knows its conversation', card.html.includes(`data-up="${String(e.order[1])}"`));

  console.log('\n7. Withdrawn in the middle');
  const limited = (await createEmbedInstance(db, 'Berlin', { ...((await getEmbedInstance(db, stage.talk))?.settings as EmbedSettings), timeZone: 'Pacific/Auckland' })).id;
  await recordOptOut(db, BOB, new Date().toISOString());
  const after = await get('?view=frame');
  const without = [...e.order.filter((id) => id !== e.turns[5]?.q && id !== e.turns[5]?.a), last];
  check('the rest stays in order', read(after).filter((id) => e.order.includes(id) || id === last).join() === without.join(), read(after).join());
  const told = await state();
  check('an open page is told, and how the rest hangs together', !told.ids.includes(e.turns[5]?.q ?? 0) && told.hash !== news.hash);
  const strip = (body: string): string => body.replace(/nonce="[^"]*"|data-now="[^"]*"|nonce-[^']*'|<div class="cdt"[\s\S]*?<\/p><\/div>/g, '');
  const gone = [e.turns[5]?.a, e.turns[5]?.q, e.between.bob];
  const talk = (body: string): string => rows(strip(body)).filter((r) => e.order.includes(r.id) || r.id === last).map((r) => r.html).join('');
  const withRows = talk(after);
  await db.query('DELETE FROM messages WHERE id = ANY($1::bigint[])', [gone]);
  check('the page is the same as if it had never been said, byte for byte', withRows === talk(await get('?view=frame')) && withRows.length > 5000);

  console.log('\n8. Midnight');
  const place = await getEmbedInstance(db, limited);
  check("the days are the stream's own", place?.settings.timeZone === 'Pacific/Auckland' && read(await get('?view=frame', limited)).length > 0);
  const night = Math.floor(Date.now() / 86_400_000) * 86_400_000 - 2 * 86_400_000;
  const q1 = await stage.ask(ADA, 'Ada', 'Cinderella, is it still today?', night - 60_000);
  const a1 = await stage.say('For one more minute.', q1, night - 50_000);
  const q2 = await stage.ask(ADA, 'Ada', 'And now?', night + 10_000, a1);
  const a2 = await stage.say('Now it is tomorrow.', q2, night + 20_000);
  const q3 = await stage.ask(ADA, 'Ada', 'Cinderella, count to three.', night - 5000);
  const a3 = await stage.say('One, two, three.', q3, night + 5000);
  const over: number[] = [];
  let list = JSON.parse(await get('/page?dir=older&view=frame')) as { html: string; nextCursor: string | null; hasMore: boolean };
  for (let n = 0; n < 12; n++) {
    over.push(...read(list.html).filter((id) => [q1, a1, q2, a2, q3, a3].includes(id)));
    if (!list.nextCursor) break;
    list = JSON.parse(await get(`/page?dir=older&view=frame&cursor=${list.nextCursor}`)) as typeof list;
  }
  check('what lies before midnight is a conversation of its own', over.join() === [q2, a2, q3, a3, q1, a1].join(), `${over.join()} and not ${[q2, a2, q3, a3, q1, a1].join()}`);
  await stage.close();
}

async function main(): Promise<void> {
  if (PART.includes('rules')) rules();
  if (PART.includes('pages')) await pages();
  if (PART.includes('evening')) await evening();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error('verify-conversation threw:', err);
  process.exit(1);
});
