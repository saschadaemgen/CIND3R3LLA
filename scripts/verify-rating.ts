/**
 * The stream sorted by rating (CCB-S6-031, D-296). Real routes over PGlite, fixed posts and
 * reactions, and the order worked out by hand here. How the control moves, and that a list on
 * the page stays still, is `verify:rating-browser`.
 *
 *   npx tsx scripts/verify-rating.ts
 */

import { buildStage, DEMO } from './lib/full-view-stage.js';
import { signIn } from './lib/admin-form.js';
import { upsertMessage } from '../src/db/messages.js';
import { recordOptIn, recordOptOut } from '../src/db/consent.js';
import { applyReaction, grantReactionConsent, type Reaction } from '../src/db/reactions.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS, getEmbedInstance } from '../src/db/embeds.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const ROOM = 31;
const HOUR = 3_600_000;

async function main(): Promise<void> {
  const stage = await buildStage();
  const { app, db, ids } = stage;
  const now = Date.now();
  const fans = ['fan-1', 'fan-2', 'fan-3', 'fan-4'];
  for (const m of ['author', ...fans]) {
    await recordOptIn(db, m, '2026-01-01T00:00:00Z');
    await grantReactionConsent(db, m, '2026-01-01T00:00:00Z');
  }
  let seq = 0;
  const at = new Map<number, { group: number; item: number }>();
  const post = async (text: string, hoursAgo: number, member = 'author', when?: string): Promise<number> => {
    seq += 1;
    const id = await upsertMessage(db, { groupId: ROOM, groupMsgId: seq, sharedMsgId: null, senderMemberId: member, senderDisplayName: 'Ada', sentAt: when ?? new Date(now - hoursAgo * HOUR).toISOString(), type: 'text', textBody: text, linksText: null, rawJson: {} });
    at.set(id, { group: ROOM, item: seq });
    return id;
  };
  const react = async (id: number, reaction: Reaction, members: readonly string[], added = true): Promise<void> => {
    let place = at.get(id);
    if (!place) {
      const r = await db.query<{ group_id: string; group_msg_id: string }>('SELECT group_id, group_msg_id FROM messages WHERE id = $1', [id]);
      place = { group: Number(r.rows[0]?.group_id), item: Number(r.rows[0]?.group_msg_id) };
    }
    for (const memberId of members)
      await applyReaction(db, { groupId: place.group, groupMsgId: place.item, memberId, reaction, at: new Date(now).toISOString(), added });
  };

  const seamless = { ...DEFAULT_EMBED_SETTINGS, seamless: true, groupIds: [ROOM] };
  const inst = await createEmbedInstance(db, 'Rated', seamless);
  const get = async (url: string, id = inst.id) => app.inject({ method: 'GET', url: `/embed/${id}${url}` });
  const cards = (html: string): number[] => [...html.matchAll(/id="msg-(\d+)"/g)].map((m) => Number(m[1]));
  interface Page { ids: number[]; total: number; next: string | null; more: boolean; status: number }
  const page = async (query: string, id = inst.id): Promise<Page> => {
    const r = await get(`/page?view=frame&${query}`, id);
    const d = r.json() as { html?: string; total?: number; nextCursor?: string | null; hasMore?: boolean };
    return { ids: cards(d.html ?? ''), total: d.total ?? -1, next: d.nextCursor ?? null, more: d.hasMore === true, status: r.statusCode };
  };
  const list = async (query: string): Promise<string> => (await page(query)).ids.join();

  console.log('\n1. The order, for each period');
  const plainNew = await post('nothing yet, one hour old', 1);
  const heartNew = await post('one heart', 2);
  const tear = await post('one tear', 3);
  const mixed = await post('two up, one down', 5);
  const three = await post('three, two days old', 48);
  const plainWeek = await post('nothing, three days old', 72);
  const down = await post('two down, four days old', 96);
  const best = await post('four, thirty days old', 720);
  const plainOld = await post('nothing, forty days old', 960);
  await react(heartNew, '❤', ['fan-1']);
  await react(tear, '😢', ['fan-1']);
  await react(mixed, '👍', ['fan-1', 'fan-2']);
  await react(mixed, '👎', ['fan-3']);
  await react(three, '🚀', ['fan-1', 'fan-2']);
  await react(three, '✅', ['fan-1']);
  await react(down, '👎', ['fan-1', 'fan-2']);
  await react(best, '😀', ['fan-1', 'fan-2', 'fan-3']);
  await react(best, '😂', ['fan-1']);
  const today = [heartNew, mixed, plainNew, tear];
  const week = [three, heartNew, mixed, plainNew, plainWeek, tear, down];
  const all = [best, three, heartNew, mixed, plainNew, plainWeek, plainOld, tear, down];
  check('Today: the last 24 hours, best first, nothing above below zero', (await list('sort=top-today')) === today.join(), await list('sort=top-today'));
  check('This week: the last seven days', (await list('sort=top-week')) === week.join(), await list('sort=top-week'));
  check('All time', (await list('sort=top-all')) === all.join(), await list('sort=top-all'));
  check('the tear and thumbs down count as minus one, below a post nobody rated', week.indexOf(tear) > week.indexOf(plainNew) && (await list('sort=top-week')).endsWith(`${String(tear)},${String(down)}`));
  check('equal ratings: the newer post first (1 and 1, 0 and 0)', (await list('sort=top-week')).includes(`${String(heartNew)},${String(mixed)},${String(plainNew)},${String(plainWeek)}`));
  const newest = [plainNew, heartNew, tear, mixed, three, plainWeek, down, best, plainOld].join();
  check('without the choice: newest first, as before', (await list('')) === newest);
  check('a value that is none of the three is the ordinary order', (await list('sort=top')) === newest && (await list('sort=top-year')) === newest);
  check('the count is that of the period', (await page('sort=top-today')).total === 4 && (await page('sort=top-week')).total === 7 && (await page('sort=top-all')).total === 9);
  for (const [r, sign] of [['👍', 1], ['😀', 1], ['😂', 1], ['❤', 1], ['🚀', 1], ['✅', 1], ['👎', -1], ['😢', -1]] as const) {
    await react(plainWeek, r, ['fan-4']);
    const o = (await page('sort=top-week')).ids;
    check(`${r} counts as ${sign > 0 ? 'plus' : 'minus'} one`, sign > 0 ? o.indexOf(plainWeek) === 3 : o.indexOf(plainWeek) === 5, o.join());
    await react(plainWeek, r, ['fan-4'], false);
  }

  console.log('\n2. A reaction taken back, a consent withdrawn');
  await react(three, '🚀', ['fan-1', 'fan-2'], false);
  await react(three, '✅', ['fan-1'], false);
  check('three reactions taken back: the post is among those at zero', (await list('sort=top-week')) === [heartNew, mixed, plainNew, three, plainWeek, tear, down].join(), await list('sort=top-week'));
  await react(three, '🚀', ['fan-1', 'fan-2']);
  await react(three, '✅', ['fan-1']);
  check('  and back when they are given again', (await list('sort=top-week')) === week.join());
  await recordOptOut(db, 'fan-1', new Date(now).toISOString());
  const without = [three, mixed, plainNew, heartNew, plainWeek, tear, down];
  // Without fan-1: three has 1, mixed 1-1=0, heartNew 0, tear 0, down -1.
  const expected = [three, plainNew, heartNew, tear, mixed, plainWeek, down];
  check('a member withdraws: every rating of theirs is out of the order at once', (await list('sort=top-week')) === expected.join() && expected.join() !== without.join(), await list('sort=top-week'));
  await recordOptIn(db, 'fan-1', '2026-01-01T00:00:00Z');
  const bys = await db.query<{ n: string }>("SELECT count(*) AS n FROM information_schema.columns WHERE column_name ~ '(rating|score)' AND table_schema = 'public' AND table_name ~ 'message'");
  check('no rating is stored beside the messages', Number(bys.rows[0]?.n) === 0);

  console.log('\n3. Page two continues page one');
  for (let i = 0; i < 60; i++) {
    const id = await post(`${i % 2 ? 'walnut' : 'almond'} number ${String(i)}`, 0, 'author', i < 20 ? '2026-06-01T10:00:00Z' : `2026-06-02T10:${String(i).padStart(2, '0')}:00Z`);
    if (i % 5 === 0) await react(id, '👍', fans.slice(1, 1 + (i % 3) + 1));
    if (i % 7 === 0) await react(id, '👎', ['fan-4']);
  }
  const truth = await db.query<{ id: string }>(
    `SELECT m.id FROM messages m WHERE m.group_id = ${String(ROOM)}
      ORDER BY (SELECT count(*) FILTER (WHERE r.reaction NOT IN ('👎','😢')) - count(*) FILTER (WHERE r.reaction IN ('👎','😢'))
                  FROM message_reactions r JOIN consent c ON c.member_id = r.member_id AND c.revoked_at IS NULL AND c.reactions_consented_at IS NOT NULL
                 WHERE r.message_id = m.id) DESC, m.sent_at DESC, m.id DESC`,
  );
  const walk = async (query: string): Promise<{ ids: number[]; pages: number }> => {
    const out: number[] = [];
    let p = await page(query);
    let pages = 1;
    out.push(...p.ids);
    while (p.more && p.next && pages < 20) {
      p = await page(`${query}&dir=older&cursor=${encodeURIComponent(p.next)}`);
      out.push(...p.ids);
      pages += 1;
    }
    return { ids: out, pages };
  };
  const walked = await walk('sort=top-all');
  check('every post once, none missing, in the order counted by hand in the database', walked.pages > 3 && walked.ids.join() === truth.rows.map((r) => Number(r.id)).join(), `${String(walked.ids.length)} of ${String(truth.rows.length)}`);
  const plainForm = await get('?sort=top-all&page=2');
  const second = cards(plainForm.body);
  check('the pages for a visitor without scripts keep the order too', second.length > 0 && second.join() === walked.ids.slice(30, 30 + second.length).join(), second.join());
  check('  and their links carry it', /href="[^"]*sort=top-all(&amp;|&)page=3/.test(plainForm.body));
  const back = cards((await get('/page?view=frame&sort=top-all')).json<{ html: string }>().html);
  const third = await page('sort=top-all');
  const twoPages = await page(`sort=top-all&dir=older&cursor=${encodeURIComponent(third.next ?? '')}`);
  const firstOfTwo = /data-cursor="([^"]+)"/.exec((await get(`/page?view=frame&sort=top-all&dir=older&cursor=${encodeURIComponent(third.next ?? '')}`)).json<{ html: string }>().html)?.[1] ?? '';
  const up = await page(`sort=top-all&dir=newer&cursor=${encodeURIComponent(firstOfTwo)}`);
  check('walking back up gives page one again', up.ids.join() === back.join() && twoPages.ids[0] !== back[0], `${up.ids.join()} / ${back.join()}`);

  console.log('\n4. Together with a filter tag and the search');
  const nuts = (await walk('sort=top-all&q=walnut')).ids;
  const isNut = new Set((await walk('q=walnut')).ids);
  check('the search narrows it and keeps the order', nuts.length === 30 && nuts.join() === walked.ids.filter((id) => isNut.has(id)).join());
  const demo = await createEmbedInstance(db, 'Demo', { ...seamless, groupIds: [DEMO] });
  await react(ids.wide, '👍', ['fan-2', 'fan-3', 'fan-4']);
  await react(ids.square, '😢', ['fan-2']);
  await react(ids.text, '👍', fans.slice(1));
  await react(ids.animated, '❤', ['fan-2']);
  // The stage gave `portrait` three hearts and rockets.
  const pictures = (await page('sort=top-all&type=image', demo.id)).ids;
  check('a filter tag and Top rated together: pictures only, best first', pictures.join() === [ids.portrait, ids.wide, ids.animated, ids.uncleaned, ids.square].join() || pictures.join() === [ids.wide, ids.portrait, ids.animated, ids.uncleaned, ids.square].join(), pictures.join());
  const tie = pictures.indexOf(ids.wide) < pictures.indexOf(ids.portrait);
  check('  and two pictures with three each: the newer first', tie, pictures.join());

  console.log('\n5. The full view and the slideshow follow the order that is shown');
  const token = (id: number): string => {
    const m = new RegExp(`id="msg-${String(id)}"[\\s\\S]*?data-view="([^"]+)"`).exec(demoCards);
    return m?.[1] ?? '';
  };
  const demoCards = (await get('/page?view=frame&sort=top-all', demo.id)).json<{ html: string }>().html;
  const start = (await get('/slideshow?lang=en&sort=top-all', demo.id)).json<{ first: string | null }>().first;
  const startNew = (await get('/slideshow?lang=en', demo.id)).json<{ first: string | null }>().first;
  check('the slideshow starts with the best picture', start !== null && start === token(ids.wide), `${String(start)} / ${token(ids.wide)}`);
  check('  and with the newest one in the ordinary order', startNew !== null && startNew !== start);
  const way: string[] = [];
  let t: string | null = start;
  while (t && way.length < 12) {
    way.push(t);
    t = (await get(`/view/${t}?lang=en&sort=top-all&show=1`, demo.id)).json<{ next: string | null }>().next;
  }
  check('Next walks the pictures from the best to the worst', way.join() === pictures.map(token).join(), way.join());
  const prev = (await get(`/view/${way[2] ?? ''}?lang=en&sort=top-all&show=1`, demo.id)).json<{ prev: string | null }>().prev;
  check('Previous is the next better one', prev === way[1]);

  console.log('\n6. What the page is told while it stands open');
  interface State { ids: number[]; hasNewer: boolean; hash: string; markers: string[] }
  const state = async (shown: readonly number[], more: boolean, q = 'sort=top-week'): Promise<State> =>
    (await get(`/state?view=frame&${q}&ids=${shown.join(',')}&more=${more ? '1' : '0'}`)).json<State>();
  const held = (await page('sort=top-week')).ids;
  const calm = await state(held, false);
  check('nothing happened: the same posts in the same order, and no news', calm.ids.join() === held.join() && !calm.hasNewer);
  const late = await post('arrived just now', 0);
  const after = await state(held, false);
  check('a post arrives: it is not named among the posts, and the page may offer to sort again', !after.ids.includes(late) && after.hasNewer);
  check('  no news when it stands below what is loaded: scrolling will bring it', !(await state(held.slice(0, 1), true)).hasNewer);
  await react(late, '❤', ['fan-2', 'fan-3', 'fan-4']);
  check('  but news once it would stand among it', (await state(held.slice(0, 1), true)).hasNewer);
  await react(late, '❤', ['fan-2', 'fan-3', 'fan-4'], false);
  const again = (await page('sort=top-week')).ids;
  check('sorted again: it stands at its place among the unrated, newest first', again.indexOf(late) === again.indexOf(plainNew) - 1 && !(await state(again, false)).hasNewer, again.join());
  await react(plainWeek, '👍', ['fan-2', 'fan-3', 'fan-4']);
  const moved = await state(again, false);
  check('a rating changes: news, with the post\'s new count told', moved.hasNewer && moved.ids.length === again.length);
  await react(plainWeek, '👍', ['fan-2', 'fan-3', 'fan-4'], false);
  await db.query('UPDATE messages SET deleted = TRUE WHERE id = $1', [three]);
  const gone = await state(again, false);
  check('a withdrawn post is not named any more, and that alone is no news', !gone.ids.includes(three) && gone.ids.length === again.length - 1 && !gone.hasNewer);
  await db.query('UPDATE messages SET deleted = FALSE WHERE id = $1', [three]);
  await db.query("UPDATE messages SET sent_at = now() - interval '25 hours' WHERE id = $1", [mixed]);
  const aged = await state(today, false, 'sort=top-today');
  check('a post that has just become a day old stays on the open page', aged.ids.includes(mixed));
  await db.query("UPDATE messages SET sent_at = now() - interval '5 hours' WHERE id = $1", [mixed]);
  const other = await state([...again, ids.portrait], false);
  check('a post of another group is never confirmed', !other.ids.includes(ids.portrait));
  check('nonsense in the list of posts does no harm', (await get('/state?view=frame&sort=top-week&ids=1;DROP,-4,abc,,99999999999999999999&more=0')).statusCode === 200);

  console.log('\n7. Addresses');
  const frame = await get('?view=frame&sort=top-week');
  check('the address alone gives the sorted page', cards(frame.body).slice(0, 7).join() === (await page('sort=top-week')).ids.slice(0, 7).join());
  check('the control offers both orders and the three periods', ['data-sort=""', 'data-sort="top"', 'data-period="today"', 'data-period="week"', 'data-period="all"'].every((x) => frame.body.includes(x)));
  check('without scripts the form has it, with the choice kept', /<select name="sort"[\s\S]*?value="top-week"\s+selected/.test(frame.body));
  check('no rating stands on the page as a number', !/rating|score/i.test(frame.body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/Top rated/g, '')));
  check('a place of one order is refused in the other', (await get(`/page?view=frame&cursor=${encodeURIComponent(third.next ?? '')}`)).statusCode === 400);
  const other2 = (await page('')).next ?? '';
  check('  both ways', (await get(`/page?view=frame&sort=top-all&cursor=${encodeURIComponent(other2)}`)).statusCode === 400);
  check('the teaser is the newest and nothing else', cards((await get('?view=teaser&sort=top-all')).body)[0] === late);
  const site = await get('?sort=top-week');
  const deep = await get('?sort=top-all&page=2');
  check('a search engine is pointed at the unsorted page', [site, deep].every((r) => /rel="canonical" href="[^"]*\/embed\/[^"?]+"/.test(r.body)));

  console.log('\n8. The Admin Panel');
  const admin = await signIn(app, 'operator', 'verify-full-view-password');
  const url = `/embeds/${inst.id}`;
  const panelPage = `/publishing/streams/${inst.id}`;
  const form = await admin.get(panelPage);
  check('one switch beside the other visitor filters, on by default', /name="f_byRating"[^>]*checked/.test(form) && form.includes('Sort by rating'));
  const offered = async (): Promise<boolean> => /data-sort="top"|name="sort"/.test((await get('?view=frame')).body);
  check('the stream offers it', await offered());
  await admin.save(url, form, { f_byRating: null });
  check('switched off: stored', (await getEmbedInstance(db, inst.id))?.settings.filters.byRating === false);
  check('  the stream has no order choice, on either page', !(await offered()) && !/data-sort="top"|name="sort"/.test((await get('')).body));
  check('  and an address that asks for it gets the ordinary order', (await list('sort=top-week')) === (await list('')));
  await admin.save(url, await admin.get(panelPage), { f_byRating: 'on' });
  check('on again: offered again', await offered());
  await admin.save(url, await admin.get(panelPage), { showReactions: null });
  check('an instance that shows no reactions does not offer it', !(await offered()) && (await list('sort=top-week')) === (await list('')));
  await db.query("UPDATE embed_instances SET settings = settings #- '{filters,byRating}' #- '{showReactions}' WHERE id = $1", [inst.id]);
  check('an instance saved before this existed has it on', await offered());

  await stage.close();
  console.log(failures === 0 ? '\nPASS' : `\n${String(failures)} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
