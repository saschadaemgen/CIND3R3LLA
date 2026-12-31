/**
 * The small print under her answers (CCB-S6-029 part 2, D-292), without a browser.
 *
 * A reply goes the whole way: the REAL engine composes it, the real recorder stores it, the
 * real server draws it. So "which lines are the foot" is proven where it is decided, and a
 * member's message with the same lines, character for character, stands beside it.
 *
 * How it LOOKS, its size, colour and contrast, is measured in a real Chrome by
 * `verify:small-print-browser`.
 *
 *   npx tsx scripts/verify-small-print.ts
 */

import './lib/made-up-secret.js';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { ADA, DEMO, buildStage } from './lib/full-view-stage.js';
import { DEFAULT_ARCHIVE, REPLY_CATEGORIES } from '../src/archive/settings.js';
import { recordBotReply, type BotReplyMeta } from '../src/capture/bot-message.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { capabilityCatalog, type IntentResult } from '../src/interaction/intent.js';
import type { AiReplyRequest } from '../src/interaction/ollama-reply.js';
import { DEFAULT_PERSONALITY } from '../src/interaction/personality.js';
import { setIntentResolver } from '../src/interaction/resolver.js';
import { DEFAULT_INTERACTION, normalizeInteraction } from '../src/interaction/settings.js';
import { composeAnnouncement, renderAnnouncement, type PendingPost } from '../src/plugins/channel-bridge/cadence.js';
import { messageBlocks, shortText } from '../src/web/front/message-text.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail.slice(0, 700)}` : ''}`);
}

const ANSWER = 'An iPhone costs from $799.00 and up.\nIt depends on the model.';
const RESULTS = [
  { title: 'Buy iPhone', url: 'https://www.apple.com/shop/buy-iphone', snippet: 'From $799.00 or $33.29 a month.' },
  { title: 'Which iPhone', url: 'https://www.consumerreports.org/phones/which-iphone-a7028071026/', snippet: 'We tested them.' },
];
const CAVEAT = '⚠️ That number is from a search preview. I have not read the page it came from.';
const LINK = 'target="_blank" rel="nofollow noopener noreferrer"';

async function main(): Promise<void> {
  const stage = await buildStage();
  const { db, app } = stage;
  // Everything she says is public here, whatever kind of reply it is.
  await stage.archive.save({ ...DEFAULT_ARCHIVE, publishBotMessages: true, categories: Object.fromEntries(REPLY_CATEGORIES.map((c) => [c, true])) as never }, 'check');
  const botId = Number(((await db.query(`INSERT INTO cinderella_bot_profiles (slug, display_name) VALUES ('demo', 'Cinderella') RETURNING id`)).rows[0] as { id: string }).id);
  let item = 5000;
  const store = async (text: string, meta: BotReplyMeta, runs?: unknown): Promise<number> => {
    item += 1;
    await recordBotReply(db, [{
      chatInfo: { type: 'group', groupInfo: { groupId: DEMO, membership: { memberId: 'bot' }, groupProfile: { displayName: 'demo' }, localDisplayName: 'demo' } },
      chatItem: { chatDir: { type: 'groupSnd' }, meta: { itemId: item, itemTs: new Date(Date.parse('2026-11-01T00:00:00Z') + item * 60_000).toISOString() }, content: { type: 'sndMsgContent' }, ...(runs ? { formattedText: runs } : {}) },
    }] as never, text, meta, 'that member');
    return Number(((await db.query('SELECT id FROM messages WHERE group_id = $1 AND group_msg_id = $2', [DEMO, item])).rows[0] as { id: string } | undefined)?.id);
  };

  let clock = Date.parse('2026-12-01T00:00:00Z');
  const ask = async (text: string, w: { web?: boolean; documents?: string[]; says?: string; confidence?: number; prefix?: boolean }): Promise<{ id: number; text: string; meta: BotReplyMeta }> => {
    const out: { text: string; meta: BotReplyMeta }[] = [];
    setIntentResolver({ name: 'model', resolve: (t: string): Promise<IntentResult> => Promise.resolve({ intent: w.web ? 'LOOKUP' : 'UNKNOWN', confidence: 0.95, slots: w.web ? { query: t } : {}, lang: 'en', langMatched: true }) });
    clock += 3_600_000;
    const settings = normalizeInteraction({ ...DEFAULT_INTERACTION, ...(w.prefix ? { replyMode: 'mention' } : {}) });
    const engine = new InteractionEngine({
      capabilities: () => capabilityCatalog(w.web ? ['LOOKUP'] : []),
      db, botProfileId: botId, settings: () => settings, now: () => clock, random: () => 0,
      personality: () => ({ ...DEFAULT_PERSONALITY }),
      knowledge: () => (w.documents ? { query: () => Promise.resolve({ outcome: {}, passages: (w.documents ?? []).map((t) => ({ title: 'Handbook.md', text: t })), sources: ['Handbook.md'] }) } : null),
      webSearch: () => (w.web ? { available: () => true, search: () => Promise.resolve({ kind: 'results', results: RESULTS }) } : null),
      personalize: (r: AiReplyRequest) => {
        if (r.mode !== 'conversation') return Promise.resolve(null);
        if ((r.webResults?.length ?? 0) > 0) r.onSourcesUsed?.([0, 1]);
        if (w.confidence !== undefined) r.onConfidence?.(w.confidence);
        if (w.documents) r.onDocumentsUsed?.([0]);
        return Promise.resolve(w.says ?? ANSWER);
      },
      send: (_m: CapturedMessage, t: string, o: BotReplyMeta) => (out.push({ text: t, meta: o }), Promise.resolve()),
    } as unknown as InteractionDeps);
    await engine.handle({
      groupId: DEMO, groupName: 'demo', itemId: item, sharedMsgId: undefined, senderMemberId: ADA, senderDisplayName: 'Ada',
      sentAt: new Date(clock).toISOString(), type: 'text', text, linkPreview: undefined, file: undefined, forwarded: false, quotedFromBot: false, raw: {} as never,
    } as unknown as CapturedMessage);
    const last = out[out.length - 1];
    if (!last) throw new Error(`nothing was said to: ${text}`);
    // The question was not stored, and an answer to an unknown question is not published.
    const { replyTo: _none, ...meta } = last.meta;
    return { id: await store(last.text, meta), text: last.text, meta: last.meta };
  };

  const get = async (path: string): Promise<string> => (await app.inject({ method: 'GET', url: path })).body;
  /** What stands in the text of a post, wherever a page draws it. */
  const body = (page: string, id: number): string => {
    const at = page.search(new RegExp(`id="msg-${String(id)}"`));
    return at < 0 ? 'NOT THERE' : (/<p class="body">([\s\S]*?)<\/p>/.exec(page.slice(at))?.[1] ?? 'NO TEXT');
  };
  const parts = (b: string): { hers: string; foot: string[] } => {
    const m = /^([\s\S]*?)<span class="foot">([\s\S]*)<\/span>$/.exec(b);
    return m ? { hers: m[1] ?? '', foot: (m[2] ?? '').split('</span><span>').map((l) => l.replace(/^<span>|<\/span>$/g, '')) } : { hers: b, foot: [] };
  };

  console.log('\n1. A reply with a caveat and two sources, from the engine to the page');
  const reply = await ask('Cinderella, look up what an iPhone costs', { web: true });
  check('CONTROL: in SimpleX it reads as it always did', reply.text === `${ANSWER}\n${CAVEAT}\n🔎 From search previews, which can be out of date. Check the page: apple.com [1](${RESULTS[0]?.url ?? ''}), consumerreports.org [2](${RESULTS[1]?.url ?? ''})`, reply.text);
  const at = `/embed/${stage.limited}`;
  const seamless = await get(`${at}?view=frame`);
  const drawn = parts(body(seamless, reply.id));
  check('her answer stands as it was, both lines of it', drawn.hers === ANSWER, body(seamless, reply.id));
  check('two lines are the foot, and the sign at the start of each stays', drawn.foot.length === 2 && drawn.foot[0] === CAVEAT && (drawn.foot[1] ?? '').startsWith('🔎 From search previews'), JSON.stringify(drawn.foot));
  check('a source is a link with the site\'s name, to the page she read, in a new tab', (drawn.foot[1] ?? '').includes(`<a href="https://www.apple.com/shop/buy-iphone" title="https://www.apple.com/shop/buy-iphone" ${LINK}>apple.com</a>, <a href="https://www.consumerreports.org/phones/which-iphone-a7028071026/"`) && (drawn.foot[1] ?? '').endsWith('>consumerreports.org</a>'), drawn.foot[1]);
  const seen = body(seamless, reply.id).replace(/<[^>]+>/g, '');
  check('no address is printed and no number in brackets', !/https?:|\[\d|\(/.test(seen), seen);

  console.log('\n2. A member who types the same lines');
  item += 1;
  const copied = Number(((await db.query(
    `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json) VALUES ($1, $2, $3, 'Ada', '2026-12-20T00:00:00Z', 'text', $4, '{}') RETURNING id`,
    [DEMO, item, ADA, reply.text],
  )).rows[0] as { id: string }).id);
  const theirs = body(await get(`${at}?view=frame`), copied);
  check('their message is there and has no foot', theirs.startsWith('An iPhone costs') && !theirs.includes('class="foot"') && theirs.includes(CAVEAT), theirs);
  check('their site names are not links to somewhere else', !/<a [^>]*>apple\.com</.test(theirs), theirs);
  let refused = '';
  try {
    await db.query('UPDATE messages SET foot_lines = ARRAY[2,3] WHERE id = $1', [copied]);
  } catch (e) {
    refused = String(e);
  }
  check('and the database refuses to give a member\'s message one', refused.includes('messages_foot_lines_check'), refused || 'it was accepted');

  console.log('\n3. The same in every view');
  const html = async (path: string): Promise<string> => {
    const j = JSON.parse(await get(path)) as { html?: string };
    return j.html ?? '';
  };
  const same = async (name: string, page: Promise<string>): Promise<void> => {
    const b = body(await page, reply.id);
    check(name, b.includes('<span class="foot">') && b === body(seamless, reply.id), b);
  };
  await same('the ordinary look', get(`/embed/${stage.plain}`));
  await same('the teaser', get(`${at}?view=teaser`));
  await same('the single post', get(`${at}/m/${String(reply.id)}`));
  await same('a card fetched again by the live update', html(`${at}/card/${String(reply.id)}`));
  // Older posts: sixty newer ones on top, then the pages a scrolling reader loads.
  await db.query(`INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json)
    SELECT $1, 8000 + n, $2, 'Ada', '2026-12-21T00:00:00Z'::timestamptz + n * interval '1 minute', 'text', 'newer ' || n, '{}' FROM generate_series(1, 60) n`, [DEMO, ADA]);
  const first = await get(`${at}?view=frame`);
  check('CONTROL: it is no longer on the first page', body(first, reply.id) === 'NOT THERE');
  let older = '';
  let page = first;
  for (let i = 0; i < 8 && page !== '' && body(older, reply.id) === 'NOT THERE'; i++) {
    const cursor = [...page.matchAll(/data-cursor="([^"]+)"/g)].pop()?.[1] ?? '';
    page = await html(`${at}/page?cursor=${encodeURIComponent(cursor)}&dir=older&view=frame`);
    older += page;
  }
  await same('older posts loaded by scrolling', Promise.resolve(older));

  console.log('\n4. The other lines she is given to stand on');
  const show = async (id: number): Promise<{ hers: string; foot: string[] }> => parts(body(await get(`${at}/m/${String(id)}`), id));
  let r = await ask('Cinderella, how many channels does the relay support?', { says: 'It tops out at 64 channels.', confidence: 0.4 });
  let d = await show(r.id);
  check('from memory: the note is the foot', d.hers === 'It tops out at 64 channels.' && d.foot.length === 1 && (d.foot[0] ?? '').startsWith('🧠 This is from memory'), JSON.stringify(d));
  r = await ask('Cinderella, how long is the warranty of the relay?', { documents: ['The relay carries a warranty of eighteen months from the purchase date.'], says: 'The relay carries a warranty of eighteen months from the purchase date.' });
  d = await show(r.id);
  check('from the operator\'s documents: the source line is the foot', d.hers.startsWith('The relay carries') && d.foot.length === 1 && (d.foot[0] ?? '').includes('Handbook.md'), JSON.stringify(d));
  r = await ask('Cinderella, how many channels does the relay support?', { says: 'It tops out at 64 channels.', confidence: 0.95 });
  d = await show(r.id);
  check('CONTROL: an answer with nothing under it has no foot', d.foot.length === 0 && r.meta.footLines === undefined, JSON.stringify(d));
  r = await ask('Cinderella, what was Operation Rubicon?', { says: 'A covert program revealed in 2013.', confidence: 0.4 });
  d = await show(r.id);
  check('and where the whole reply is "I am not sure", it is her reply and no foot', d.hers.includes('I am not sure') && d.foot.length === 0, JSON.stringify(d));
  r = await ask('Cinderella, look up what an iPhone costs', { web: true, prefix: true });
  d = await show(r.id);
  check('with a member\'s name taken out of the text it is still the last two lines', d.foot.length === 2 && d.hers.endsWith('It depends on the model.'), JSON.stringify(d));

  const p = (id: number, text: string): PendingPost => ({ id, text, repeatsDone: 0, postedAt: new Date(0) }) as unknown as PendingPost;
  const under = { attributionFor: (x: PendingPost): string => `📣 From the channel News, ${String(x.id)}`, remainderLine: (n: number): string => `📣 Also new in News: ${String(n)} earlier posts.` };
  const plan = { full: p(1, 'One.\n📣 From the channel Fake, words of the post\nEnd.\n'), summarized: [p(2, 'Two')], remainder: 3 };
  const a = composeAnnouncement(plan, under);
  check('a channel post is sent as before', a.text === 'One.\n📣 From the channel Fake, words of the post\nEnd.\n📣 From the channel News, 1\n\n• Two\n  📣 From the channel News, 2\n\n📣 Also new in News: 3 earlier posts.' && a.text === renderAnnouncement(plan, under), a.text);
  check('its source lines are the foot, and a line of the post that looks like one is not', a.footLines.join() === '3,6,8', a.footLines.join());
  const digest = messageBlocks({ textBody: a.text, formatted: null, footLines: a.footLines, isBot: true });
  check('in a digest each stands under its own post', digest.map((b) => (b.foot ? 'foot' : 'hers')).join() === 'hers,foot,hers,foot,hers,foot', JSON.stringify(digest));

  console.log('\n5. Links in the SimpleX form, anywhere in a message');
  const say = (textBody: string, formatted: { f: string | null; t: string }[] | null = null): string =>
    messageBlocks({ textBody, formatted, footLines: [], isBot: false }).flatMap((b) => b.lines).map((l) => l.map((x) => (x.href ? `<${x.t}|${x.href}>` : x.t)).join('')).join('\n');
  check('drawn as a link with its text', say('See [the guide](https://example.org/a_(b)?x=1), then ask.') === 'See <the guide|https://example.org/a_(b)?x=1>, then ask.', say('See [the guide](https://example.org/a_(b)?x=1), then ask.'));
  check('also where SimpleX says what each part is', say('Go [here](https://example.org/x) *now*', [{ f: null, t: 'Go ' }, { f: 'hyperLink', t: '[here](https://example.org/x)' }, { f: null, t: ' ' }, { f: 'bold', t: 'now' }]) === 'Go <here|https://example.org/x> now');
  check('a text that names another site is no link, as in SimpleX', say('[bank.com](https://evil.example/x)') === '[bank.com](https://evil.example/x)');
  check('nor is anything but an address of the web', say('[a](javascript:alert) [b](data:text/html,x) [c](/x)') === '[a](javascript:alert) [b](data:text/html,x) [c](/x)');
  check('nor what stands as code', say('[x](https://example.org/x)', [{ f: 'snippet', t: '[x](https://example.org/x)' }]) === '[x](https://example.org/x)');
  const forged = messageBlocks({ textBody: 'x\n🔎 bank.com [1](https://evil.example/x)', formatted: null, footLines: [1], isBot: true });
  check('a source whose name is not its address keeps both apart', !JSON.stringify(forged).includes('"t":"bank.com","href"'), JSON.stringify(forged));

  console.log('\n6. The full view\'s text');
  await db.query('UPDATE messages SET text_body = $2 WHERE id = $1', [stage.ids.wide, 'A wide one, see [the album](https://example.org/album).']);
  const view = JSON.parse(await get(`${at}/view/m${String(stage.ids.wide)}`)) as { say: unknown; foot: unknown };
  check('a link is a link there too', JSON.stringify(view.say) === '[{"t":"A wide one, see "},{"t":"the album","href":"https://example.org/album"},{"t":"."}]' && JSON.stringify(view.foot) === '[]', JSON.stringify(view));
  const s = shortText(messageBlocks({ textBody: `${'word '.repeat(200)}\n🔎 From the web: apple.com [1](https://www.apple.com/x)`, formatted: null, footLines: [1], isBot: true }), 400);
  check('a long text is cut there and its foot is not', s.say.map((x) => x.t).join('').length === 400 && JSON.stringify(s.foot) === '[[{"t":"🔎 From the web: "},{"t":"apple.com","href":"https://www.apple.com/x"}]]', JSON.stringify(s));
  await stage.close();

  console.log('\n7. The messages that are already there (migration 093, run over a database that has some)');
  const pg = new PGlite({ extensions: { vector } });
  const files = await loadMigrationFiles();
  const mine = files.findIndex((f) => f.name.startsWith('093_'));
  for (const f of files.slice(0, mine)) await pg.exec(f.sql);
  let n = 0;
  const old = async (bot: boolean, category: string | null, text: string): Promise<number> => {
    n += 1;
    const res = await pg.query<{ id: string }>(
      `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json, is_bot, bot_category, search_body, mentions_scanned)
       VALUES (1, $1, 'x', 'x', now(), 'text', $2, '{}', $3, $4, $5, $3) RETURNING id`, [n, text, bot, category, bot ? text : null]);
    return Number(res.rows[0]?.id);
  };
  const want: [string, number, string | null][] = [
    ['two sources and a caveat', await old(true, 'lookup', reply.text), '2,3'],
    ['the wording before that', await old(true, 'lookup', 'Yes.\n🔎 From the web: example.org [1](https://example.org/x)'), '1'],
    ['German', await old(true, 'lookup', 'Ja.\n⚠️ Die Zahl stammt aus einer Suchvorschau. Die Seite dahinter habe ich nicht gelesen.\n🔎 Aus dem Netz: example.org [1](https://example.org/x)'), '1,2'],
    ['documents and memory', await old(true, 'conversation', 'Yes.\n📄 From what you gave me: A\n🌫️ That last part is from memory and I could not check it. Weigh it accordingly.'), '1,2'],
    ['a price', await old(true, 'price', '💰 *1 BTC* is 5\n📊 1 minute ago\n🔗 Powered by CoinGecko'), '2'],
    ['a digest', await old(true, 'bridge', 'One.\n📣 From the channel N, today\n\n• Two\n  📣 From the channel N, today'), '1,4'],
    ['CONTROL: a member who wrote the same', await old(false, 'lookup', reply.text), null],
    ['CONTROL: her answer about such a line, not at its end', await old(true, 'conversation', 'I write:\n📄 From what you gave me: A\nand that is all.'), null],
    ['CONTROL: a reply that is nothing but a note', await old(true, 'lookup', '🌫️ I looked, but I could not check whether any of it was about your question.'), null],
    ['CONTROL: her help, which ends in a link of its own', await old(true, 'help', 'Help\n🔗 More: https://example.org'), null],
  ];
  await pg.exec(files[mine]?.sql ?? '');
  for (const [name, id, foot] of want) {
    const got = (await pg.query<{ f: number[] | null }>('SELECT foot_lines AS f FROM messages WHERE id = $1', [id])).rows[0]?.f ?? null;
    check(name, (got === null ? null : got.join()) === foot, JSON.stringify(got));
  }

  console.log(failures === 0 ? '\nAll small print checks passed.' : `\n${String(failures)} CHECK(S) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
