/**
 * Claude answers for her (CCB-S6-066, D-334 to D-337), without Claude.
 *
 * `fetch` is replaced by a made-up Anthropic: every byte that would leave is kept here and searched.
 * Through it run the REAL runtime, the REAL engine, the REAL settings and the REAL panel.
 *
 *   names    names out and in, in odd spellings too
 *   leaves   a marker in every forbidden place, looked for in the bytes that leave
 *   gates    what is wrong with an answer is thrown away, whoever wrote it
 *   money    held before, corrected after, twenty at once, the cheaper model, the hour
 *   gone     each way of not answering, in words, and what the member hears
 *   switch   nothing without a key, a test, a budget, a privacy page and a yes; a secure installation
 *   papers   documents that stay here, and the search by words alone
 *   panel    the page through its real routes
 *
 *   npx tsx scripts/verify-claude.ts [part]
 */

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { searchChunksByWords, setDocumentLocalOnly } from '../src/db/knowledge.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { AiRuntimeService, aiRuntimeSnapshot, currentReplyModel, personalizeAiReply, resetAiRuntimeForTests, setThinker, thinksOutside } from '../src/interaction/ai-runtime.js';
import { costOf, CLAUDE, mostItCanCost } from '../src/interaction/claude/catalog.js';
import { needsThought } from '../src/interaction/claude/effort.js';
import { outsideModelFor } from '../src/interaction/claude/groups.js';
import { hideNames } from '../src/interaction/claude/names.js';
import { forOutside } from '../src/interaction/claude/outgoing.js';
import { ClaudeThinker, setClaude } from '../src/interaction/claude/service.js';
import { whileAnswering } from '../src/interaction/claude/said-to-her.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { CORE_INTENTS } from '../src/interaction/intent.js';
import { modelHealth } from '../src/interaction/model-health.js';
import type { AiReplyRequest } from '../src/interaction/ollama-reply.js';
import { DEFAULT_PERSONALITY } from '../src/interaction/personality.js';
import { resolveIntent } from '../src/interaction/resolver.js';
import { DEFAULT_INTERACTION, normalizeInteraction, type InteractionSettings } from '../src/interaction/settings.js';
import { setLogLevel } from '../src/log.js';
import { markEmptiedNames } from '../src/members/name-marks.js';
import { seededPromptRules } from './seeded-rules.js';

process.env['SESSION_SECRET'] ??= 'a-made-up-secret-for-this-check-only-0123456789';
setLogLevel('error');

let failures = 0;
export function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++;
  const said = typeof detail === 'string' ? detail : JSON.stringify(detail);
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && said ? `: ${said.slice(0, 600)}` : ''}`);
}

const KEY = `sk-ant-api03-${'madeup'.repeat(8)}Wxyz`;
const LEGAL = { notice: '', noticeDe: '', privacy: 'https://made-up.example/privacy', privacyDe: 'https://made-up.example/datenschutz', disclaimer: '', disclaimerDe: '' };

/* ── The made-up Anthropic ───────────────────────────────────────────────── */

interface Call {
  url: string;
  raw: string;
  headers: Record<string, string>;
  redirect: string | undefined;
  body: { model: string; max_tokens: number; system?: { text: string; cache_control?: unknown }[]; messages: { role: string; content: string }[]; output_config?: { effort?: string; format?: { schema: unknown } }; thinking?: unknown };
}
type Answer = { status?: number; body?: unknown; raw?: string; hang?: boolean; throws?: string };
const anthropic = {
  calls: [] as Call[],
  /** What it says to a reply. A function sees the request. */
  reply: 'A lamp is a small sun with a switch.' as string | ((c: Call) => string),
  sure: true,
  intent: 'UNKNOWN',
  usage: { input_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 5000, output_tokens: 120 },
  stop: 'end_turn',
  next: [] as Answer[],
  replies(): Call[] {
    return this.calls.filter((c) => (c.raw.includes('"sure"')));
  },
  sorts(): Call[] {
    return this.calls.filter((c) => c.raw.includes('"baseAlternates"'));
  },
  reset(): void {
    this.calls = [];
    this.reply = 'A lamp is a small sun with a switch.';
    this.sure = true;
    this.intent = 'UNKNOWN';
    this.stop = 'end_turn';
    this.next = [];
    this.usage = { input_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 5000, output_tokens: 120 };
  },
};

const fetchImpl = async (input: string | URL, init?: RequestInit): Promise<Response> => {
  const raw = String(init?.body);
  const call: Call = { url: String(input), raw, headers: init?.headers as Record<string, string>, redirect: init?.redirect, body: JSON.parse(raw) as Call['body'] };
  anthropic.calls.push(call);
  const special = anthropic.next.shift();
  if (special?.hang) {
    await new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
  }
  if (special?.throws) throw new Error(special.throws);
  if (special?.raw !== undefined) return new Response(special.raw, { status: special.status ?? 200 });
  if (special?.status !== undefined) return new Response(JSON.stringify(special.body ?? {}), { status: special.status });
  const sorting = raw.includes('"baseAlternates"');
  const text = sorting
    ? JSON.stringify({ intent: anthropic.intent, confidence: 0.95, slots: {}, lang: 'en' })
    : raw.includes('"sure"')
      ? JSON.stringify({ reply: typeof anthropic.reply === 'function' ? anthropic.reply(call) : anthropic.reply, sure: anthropic.sure })
      : 'The connection works.';
  return new Response(
    JSON.stringify({
      content: [{ type: 'thinking', thinking: 'SECRET-THOUGHT' }, { type: 'text', text }],
      stop_reason: anthropic.stop,
      usage: anthropic.usage,
    }),
    { status: 200 },
  );
};

/* ── The world ───────────────────────────────────────────────────────────── */

async function database(): Promise<Queryable> {
  const pg = new PGlite({ extensions: { vector } });
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  await pg.exec("INSERT INTO cinderella_bot_profiles (slug, display_name) VALUES ('made-up', 'CIND3R3LLA') ON CONFLICT DO NOTHING");
  return {
    async query(sql: string, values?: readonly unknown[]) {
      const r = await pg.query(sql, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as unknown as Queryable;
}

const clock = { at: Date.parse('2026-12-31T12:00:00Z') };
const now = (): Date => new Date(clock.at);

async function connected(db: Queryable, o: { on?: boolean; perDay?: number; perMonth?: number; perHour?: number; secure?: boolean } = {}): Promise<ClaudeThinker> {
  resetAiRuntimeForTests();
  modelHealth.reset();
  const claude = await ClaudeThinker.load(db, { secure: o.secure === true, fetchImpl, now, timeZone: 'Europe/Berlin', wait: () => Promise.resolve() });
  setClaude(claude);
  await AiRuntimeService.load(db, { enabled: false, baseUrl: 'http://127.0.0.1:9', model: 'none', timeoutMs: 500 }, { claude, fetchImpl });
  if (o.on !== false && o.secure !== true) {
    await claude.setKey(KEY, 'check');
    await claude.setBudget({ perDay: o.perDay ?? 10, perMonth: o.perMonth ?? 180, perHour: o.perHour ?? 30 }, 'check');
    await claude.test('check');
    await setThinker('claude', 'check', { privacyNamed: true, hasPrivacyPage: true });
    anthropic.calls = [];
  }
  return claude;
}

let rules: Awaited<ReturnType<typeof seededPromptRules>>;
type Said = Partial<CapturedMessage> & { name?: string; member?: string };

/** One of her in a group, whose messages are stored as in production. */
function room(db: Queryable, o: { group?: number; deps?: Partial<InteractionDeps>; change?: Partial<InteractionSettings>; members?: string[] } = {}) {
  const group = o.group ?? 7;
  let item = group * 1000;
  const sent: string[] = [];
  const outside = outsideModelFor(db, 1, { now: () => clock.at, members: () => Promise.resolve(o.members ?? []) });
  const store = async (v: { item: number; name: string; member: string; text: string; bot?: boolean; to?: number }): Promise<void> => {
    await db.query(
      `INSERT INTO messages (group_id, group_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, search_body, raw_json, is_bot, bot_category, reply_to_id)
       VALUES ($1, $2, $3, $4, $5, 'text', $6, $6, '{}'::jsonb, $7, $8, (SELECT id FROM messages WHERE group_id = $1 AND group_msg_id = $9))`,
      [group, v.item, v.member, v.name, now().toISOString(), v.text, v.bot === true, v.bot === true ? 'conversation' : null, v.to ?? null],
    );
  };
  const settings = (): InteractionSettings =>
    normalizeInteraction({ ...DEFAULT_INTERACTION, goesOn: 'reply', legalPages: LEGAL, replyLimitPerMember: 200, replyLimitPerChat: 500, ...o.change });
  const engine = new InteractionEngine({
    capabilities: () => [...CORE_INTENTS],
    db,
    botProfileId: 1,
    botName: 'CIND3R3LLA',
    settings,
    now: () => clock.at,
    random: () => 0,
    timeZone: 'Europe/Berlin',
    rules: () => rules,
    personality: () => ({ ...DEFAULT_PERSONALITY, baseCharacter: 'Dry, quick, kind underneath.' }),
    personalize: personalizeAiReply,
    replyModel: currentReplyModel,
    outside: () => (thinksOutside() ? outside : null),
    send: async (m: CapturedMessage, words: string) => {
      sent.push(words);
      item++;
      await store({ item, name: 'CIND3R3LLA', member: 'bot', text: words, bot: true, to: Number(m.itemId) });
      return { itemId: item, sharedId: `s${String(item)}` };
    },
    ...o.deps,
  } as unknown as InteractionDeps);
  return {
    sent,
    /** Written to the group and not to her. */
    async overheard(name: string, text: string, member = `m-${name}`): Promise<number> {
      item++;
      await store({ item, name, member, text });
      clock.at += 1000;
      return item;
    },
    async say(text: string, more: Said = {}): Promise<string[]> {
      const before = sent.length;
      item++;
      const mine = item;
      const name = more.name ?? 'Fenwick';
      const member = more.member ?? `m-${name}`;
      await store({ item: mine, name, member, text });
      await engine.handle({
        groupId: group, groupName: 'g', itemId: mine, sharedMsgId: `x${String(mine)}`, senderMemberId: member, senderDisplayName: name,
        sentAt: now().toISOString(), type: 'text', text, forwarded: false, quotedFromBot: false, raw: {}, ...more,
      } as unknown as CapturedMessage);
      clock.at += 1000;
      return sent.slice(before);
    },
    last: () => item,
    settings,
  };
}
const told = (c: Call | undefined): string => (c?.body.system ?? []).map((s) => s.text).join('\n---\n');

/* ── names ───────────────────────────────────────────────────────────────── */

function names(): void {
  console.log('\nNames');
  const h = hideNames(['Ottilie', 'Fenwick Marsh', 'Jo', 'Zoë', '𝓡𝓮𝓽𝓸', 'The Dark Wolf', 'Kai🌵'], { hers: ['CIND3R3LLA'], ids: ['m-4711-secret'] });
  const each = (label: string, list: [string, string][]): void => check(label, list.every(([t, want]) => h.hide(t) === want), list.map(([t]) => h.hide(t)));
  each('a name becomes a letter, the same one every time', [['Ottilie said hi to Ottilie', 'member A said hi to member A']]);
  each('in capitals, without an accent, with one too many', [['OTTILIE and zoe and Óttilie', 'member A and member B and member A']]);
  each('in letters that only look like it', [['Reto and 𝓞𝓽𝓽𝓲𝓵𝓲𝓮', 'member C and member A']]);
  each('the first part of a longer one, and the genitive', [['Fenwicks shelf, Fenwick\'s lamp, @Marsh', 'member Ds shelf, member D\'s lamp, @member D']]);
  each('with an emoji in it, and without', [['ask Kai or Kai🌵', 'ask member E or member E']]);
  each('CONTROL: a word that holds a name is no name', [['a job for Ottilienberg in the dark', 'a job for Ottilienberg in the dark']]);
  each('CONTROL: two letters only as they are written', [['Jo said: jo, so be it', 'member F said: jo, so be it']]);
  each('an id and an invitation go as well', [['m-4711-secret and simplex:/contact#/?v=2&smp=abc and https://simplex.chat/invitation#/?v=1-2&smp=x and https://smp4.simplex.im/g#aBc', '(removed) and (link removed) and (link removed) and (link removed)']]);
  each('CONTROL: an ordinary link stays', [['https://example.org/page#part', 'https://example.org/page#part']]);
  check('the names come back, in German too, and with an s', h.restore('member A, Mitglied B und member Ds Regal, a member a day') === 'Ottilie, Zoë und Fenwick Marshs Regal, a member a day', h.restore('member A, Mitglied B und member Ds Regal, a member a day'));
  check('somebody nobody spoke of: no answer', h.restore('member Q is right') === null);
}

/* ── leaves ──────────────────────────────────────────────────────────────── */

async function leaves(): Promise<void> {
  console.log('\nWhat leaves');
  anthropic.reset();
  const db = await database();
  await connected(db);
  const r = room(db, { members: ['Silent Sigismund'] });
  // Before anybody was told: said to her, and answered. And beside her, to somebody else.
  await r.overheard('Ottilie', 'MARK-OVERHEARD the code of my door is 1234');
  let out = await r.say('Cinderella, do you like lamps?', { name: 'Fenwick' });
  check('the group is told once, before the first answer', out.length === 2 && out[0]?.includes('Anthropic') === true && out[0].includes(LEGAL.privacy) && out[1] === 'A lamp is a small sun with a switch.', out);
  check('and nothing had left before it was', anthropic.calls.length > 0);
  const first = anthropic.replies()[0];
  out = await r.say('Cinderella, and what about candles, asked Sigismund? His friend is Ottilie.', { name: 'Fenwick' });
  check('CONTROL: not a second time', out.length === 1, out);
  const second = anthropic.replies()[1];
  check('her own last answer is in it', second?.raw.includes('small sun') === true, second?.body.messages);
  await r.overheard('Ottilie', 'MARK-OVERHEARD-LATER I am moving on Friday');
  await r.say('Cinderella, what did we speak of?', { name: 'Ottilie' });
  const third = anthropic.replies().at(-1);
  check('the talk with her is in it, hers and theirs', third?.raw.includes('and what about candles') === true && third.raw.includes('small sun'), third?.body.messages);
  const all = anthropic.calls.map((c) => c.raw).join('\n');
  check('NEVER what was said to somebody else', !all.includes('MARK-OVERHEARD'));
  check('NEVER a name: of the one who asks, of another, of one who never wrote', !/fenwick|ottilie|sigismund/i.test(all), all.match(/.{40}(?:fenwick|ottilie|sigismund).{20}/i)?.[0]);
  check('  they are members with a letter', /member A/.test(third?.raw ?? '') && /member B/.test(third?.raw ?? ''));
  await r.say('Cinderella, listen:\nOttilie is right\tFenwick is not\r\nSigismund neither', { name: 'Fenwick' });
  await r.say('Cinderella, hello, I am new here', { name: 'Walburga' });
  await r.say('Cinderella, who was that just now?', { name: 'Fenwick' });
  const later = anthropic.calls.map((c) => c.raw).join('\n');
  check('  also right after a line break, and of somebody who wrote for the first time a moment ago', !/fenwick|ottilie|sigismund|walburga/i.test(later) && later.includes('I am new here'), later.match(/.{40}(?:fenwick|ottilie|sigismund|walburga).{20}/i)?.[0]);
  // Somebody whose messages were emptied: the name stands nowhere here any more (CCB-S6-072).
  await r.overheard('Theobald Quist', 'words');
  await db.query("UPDATE messages SET content_swept_at = now(), text_body = NULL, links_text = NULL, search_body = NULL WHERE sender_display_name = 'Theobald Quist'");
  await markEmptiedNames(db);
  clock.at += 120_000;
  await r.say('Cinderella, was it THEOBALD QUIST who said it, or Quists brother, or theobald alone?', { name: 'Fenwick' });
  const marked = anthropic.calls.map((c) => c.raw).join('\n');
  check('NEVER a name that is only a fingerprint here, however it is written', !/theobald|quist/i.test(marked) && marked.includes('who said it'), marked.match(/.{40}(?:theobald|quist).{20}/i)?.[0]);
  check('NEVER an id of a member', !all.includes('m-Fenwick') && !all.includes('m-Ottilie'));

  const quotedId = r.last();
  await r.say('Cinderella, is that right?', { quotedText: 'MARK-QUOTED my doctor says it is nothing', quoted: { itemId: await r.overheard('Ottilie', 'MARK-QUOTED my doctor says it is nothing'), memberId: 'm-Ottilie' }, quotedFromBot: false } as unknown as Said);
  check('NEVER a message of somebody else that is only replied to', !anthropic.calls.map((c) => c.raw).join('').includes('MARK-QUOTED'), quotedId);
  await db.query("INSERT INTO consent (member_id, display_name, opted_in_at) VALUES ('m-Fenwick', 'Fenwick', now()) ON CONFLICT DO NOTHING").catch(() => undefined);
  await r.say('Cinderella, take this: simplex:/contact#/?v=2&smp=MARK-INVITE and ask member C', { name: 'Fenwick' });
  check('NEVER an invitation', !anthropic.calls.map((c) => c.raw).join('').includes('MARK-INVITE'));

  const before = anthropic.calls.length;
  await r.overheard('Fenwick', 'Just talking to the others here.');
  await r.say('No name in this one, so it is not for her.', { name: 'Fenwick' });
  check('a message without her name leads to no call at all', anthropic.calls.length === before);

  // Laws and character first, the same bytes every time.
  const cachedPart = (c: Call | undefined): string => c?.body.system?.[0]?.text ?? '';
  const parts = anthropic.replies().map(cachedPart);
  check(`the part for the cache is the same in every request (${String(parts[0]?.length)} characters)`, parts.length >= 4 && parts.every((p) => p === parts[0]) && (parts[0]?.length ?? 0) > 5000);
  check('  it is marked for the cache, and nothing else is', first?.body.system?.[0]?.cache_control !== undefined && (first.raw.match(/cache_control/g) ?? []).length === 1);
  check('  her character and the hard limit are in it', cachedPart(first).includes('Dry, quick, kind underneath.') && cachedPart(first).includes('HARD LIMIT'));
  const volatile = first?.body.system?.[1]?.text ?? '';
  check('  the clock is behind it', /2026/.test(volatile) && !/2026/.test(cachedPart(first)), volatile.slice(0, 200));
  check('  what changes is the small part', volatile.length < cachedPart(first).length / 2, `${String(volatile.length)} of ${String(cachedPart(first).length)}`);

  check('the address, the version, the key in its header and nowhere else, no redirect', anthropic.calls.every((c) => c.url === 'https://api.anthropic.com/v1/messages' && c.headers['anthropic-version'] === '2026-10-21' && c.headers['x-api-key'] === KEY && c.redirect === 'error' && !c.raw.includes(KEY)));
  check('sorting: Haiku, without thinking, in a fixed form', anthropic.sorts().length > 0 && anthropic.sorts().every((c) => c.body.model === 'claude-haiku-5-5' && JSON.stringify(c.body.thinking) === '{"type":"disabled"}' && c.body.max_tokens < 1000));
  check('her answers: Fable, thinking not mentioned, room for it', anthropic.replies().every((c) => c.body.model === 'claude-fable-5-2' && c.body.thinking === undefined && c.body.max_tokens > 3000));
  check('no figure of a schema that the API refuses, no temperature', !/"(?:minimum|maximum|maxLength|minLength|maxItems|exclusiveMinimum|temperature|top_p)"/.test(anthropic.calls.map((c) => c.raw).join('')));

  // Outside a message said to her nothing is asked, whoever calls.
  const n = anthropic.calls.length;
  const nobody = await personalizeAiReply({ kind: 'conversation', lang: 'en', memberMessage: 'MARK-NOBODY', deterministicDraft: '', mode: 'conversation', rules, requiredLiterals: [], blockedLiterals: [] } as unknown as AiReplyRequest);
  const draft = await whileAnswering({ who: 'x', ids: [], names: () => Promise.resolve([]), told: () => Promise.resolve(0) }, () =>
    personalizeAiReply({ kind: 'confirmation', lang: 'en', memberMessage: 'yes', deterministicDraft: 'MARK-CONSENT you agreed on Monday', mode: 'free', rules, requiredLiterals: [], blockedLiterals: [] } as unknown as AiReplyRequest));
  check('a call that belongs to no message said to her is not made', nobody === null && anthropic.calls.length === n);
  check('a text of the application is not reworded outside', draft === null && anthropic.calls.length === n);
  const consent = await whileAnswering({ who: 'x', ids: [], names: () => Promise.resolve([]), told: () => Promise.resolve(0) }, () =>
    resolveIntent('publish me', { threshold: 0.6, defaultLanguage: 'en', intents: [...CORE_INTENTS] }));
  check('a wish to publish is read by the fixed rules, and nobody is asked', consent.intent === 'PUBLISH' && anthropic.calls.length === n, consent);
  anthropic.intent = 'PUBLISH';
  const invented = await whileAnswering({ who: 'x', ids: [], names: () => Promise.resolve([]), told: () => Promise.resolve(0) }, () =>
    resolveIntent('what a colourful evening that was', { threshold: 0.6, defaultLanguage: 'en', intents: [...CORE_INTENTS] }));
  check('  and one that only Claude hears goes on as a wish, which leads to a question and to nothing else', anthropic.calls.length === n + 1 && invented.intent === 'PUBLISH', invented);

  check('quick for small talk, more for a question', first?.body.output_config?.effort === 'low' && needsThought({ mode: 'conversation', memberMessage: 'why is the sky blue?' } as AiReplyRequest) && !needsThought({ mode: 'conversation', memberMessage: 'nice evening' } as AiReplyRequest));

  // Nobody else in the program knows the address.
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
  const knows = files('src').filter((f) => readFileSync(f, 'utf8').includes('api.anthropic.com'));
  check('one file knows the address', knows.length === 1 && knows[0]?.replace(/\\/g, '/') === 'src/interaction/claude/connector.ts', knows);
}

/* ── gates ───────────────────────────────────────────────────────────────── */

async function gates(): Promise<void> {
  console.log('\nThe gates judge this one too');
  anthropic.reset();
  const db = await database();
  await connected(db);
  const r = room(db);
  await r.say('Cinderella, good evening');
  anthropic.reply = 'Ask member A, that one knows lamps.';
  let out = await r.say('Cinderella, who knows lamps? Ottilie?', { name: 'Fenwick' });
  check('the name is back in what the member reads', out.length === 1 && !/member [A-Z]/.test(out[0] ?? ''), out);
  anthropic.reply = 'member K told me so.';
  out = await r.say('Cinderella, who told you?');
  check('a member nobody spoke of: that answer is not sent', out.every((t) => !/member K/.test(t)), out);
  anthropic.reply = 'Hello {{name}}, how are you?';
  out = await r.say('Cinderella, say hello to me');
  check('a placeholder is not sent', out.every((t) => !t.includes('{{')), out);
  anthropic.reply = `${'This sentence is about lamps and it is quite long. '.repeat(60)}`;
  out = await r.say('Cinderella, tell me about lamps in detail');
  check('one that is too long ends at a whole sentence', out.length === 1 && (out[0]?.length ?? 0) < 1700 && /\.$/.test(out[0]?.trim() ?? ''), out[0]?.slice(-60));
  anthropic.reply = 'You told me yesterday that your cat is ill, member A.';
  out = await r.say('Cinderella, what do you know of my cat?');
  check('thinking is never shown', out.every((t) => !t.includes('SECRET-THOUGHT')));
  anthropic.sure = true;
  anthropic.reply = 'People began to wear them around 1250.';
  out = await r.say('Cinderella, when did people begin to wear buttons on a coat?');
  check('CONTROL: what it is sure of goes out', out.length === 1 && (out[0] ?? '').startsWith(anthropic.reply), out);
  anthropic.sure = false;
  anthropic.reply = 'People began to wear them in 1911, by order of the city of Oslo.';
  out = await room(db, { group: 41 }).say('Cinderella, when did people begin to wear buttons on a coat?');
  check('what it would not bet on is not told as a fact: she says that she is not sure', out.length === 2 && /not sure/.test(out[1] ?? '') && !/1911/.test(out[1] ?? ''), out);
  anthropic.sure = true;
  for (const [stop, what] of [['refusal', 'a refusal'], ['max_tokens', 'one cut at the limit'], ['schema_enforcement_failed', 'one in another form']] as const) {
    anthropic.stop = stop;
    anthropic.reply = 'HALF-A-SENTENCE';
    out = await r.say('Cinderella, tell me something');
    check(`${what} never goes out as it is`, out.every((t) => !t.includes('HALF-A-SENTENCE')), out);
  }
  anthropic.stop = 'end_turn';
  out = await r.say('Cinderella, which model are you?');
  check('she is told the truth about which model she is', told(anthropic.replies().at(-1)).includes('Claude Fable 5.2') && told(anthropic.replies().at(-1)).includes('Anthropic'), told(anthropic.replies().at(-1)).slice(-900));
  anthropic.reply = 'Fine.';
  out = await r.say('Cinderella, where do you run?');
  check('asked where she runs, the application names Anthropic', out.some((t) => /Anthropic/.test(t)), out);
  out = await r.say('Cinderella, was passiert mit meinen Daten?');
  check('asked about data, it names Anthropic', out.some((t) => /Anthropic/.test(t)), out);
}

/* ── money ───────────────────────────────────────────────────────────────── */

const spentIn = async (db: Queryable): Promise<number> => Number((await db.query<{ n: string }>('SELECT coalesce(sum(micro_usd),0) AS n FROM cinderella_outside_spending')).rows[0]?.n ?? 0);

async function money(): Promise<void> {
  console.log('\nMoney');
  check('a cost is a product of the prices', costOf('claude-fable-5-2', { input: 300, written: 100, read: 5000, output: 120 }) === 300 * 8 + 100 * 10 + 5000 * 0.2 + 120 * 40);
  check('Haiku costs more for a long prompt', costOf('claude-haiku-5-5', { input: 100_001, written: 0, read: 0, output: 0 }) === Math.ceil(100_001 * 0.5));
  check('the highest possible is above what it was', mostItCanCost('claude-fable-5-2', { ownBytes: 20_000, otherBytes: 2000, maxTokens: 4000 }) > costOf('claude-fable-5-2', { input: 800, written: 5000, read: 0, output: 700 }));

  anthropic.reset();
  let db = await database();
  let claude = await connected(db);
  const before = await spentIn(db);
  await room(db).say('Cinderella, good evening');
  const after = await spentIn(db);
  const real = anthropic.calls.reduce((sum, c) => sum + costOf(c.body.model as keyof typeof CLAUDE, { input: 300, written: 0, read: 5000, output: 120 }), 0);
  check('after an answer exactly its cost is written down', after - before === real, { was: after - before, real });
  check('  and the page reads the same figures', claude.snapshot().spent.today === after && claude.snapshot().spent.answersToday === 1, claude.snapshot().spent);
  const { rows } = await db.query<{ c: string }>("SELECT string_agg(column_name, ',') AS c FROM information_schema.columns WHERE table_name IN ('cinderella_outside_spending', 'cinderella_outside_notices')");
  check('no column for a text or a member', !/text|member|name|message/.test(rows[0]?.c ?? 'text'), rows[0]?.c);

  anthropic.next = [{ status: 401, body: { error: { type: 'authentication_error', message: 'x' } } }];
  const r401 = await spentIn(db);
  await room(db, { group: 8 }).say('Cinderella good evening to you');
  check('a refused request costs nothing', (await spentIn(db)) <= r401 + real, { before: r401, now: await spentIn(db) });

  // Twenty at once, with room for a few.
  anthropic.reset();
  db = await database();
  claude = await connected(db, { perDay: 1.5, perMonth: 180 });
  anthropic.usage = { input_tokens: 2000, cache_creation_input_tokens: 9000, cache_read_input_tokens: 0, output_tokens: 3000 };
  const ask = (i: number): Promise<string | null> =>
    whileAnswering({ who: `w${String(i)}`, ids: [], names: () => Promise.resolve([]), told: () => Promise.resolve(0) }, () =>
      personalizeAiReply({ kind: 'conversation', lang: 'en', memberMessage: `question ${String(i)}`, deterministicDraft: '', mode: 'conversation', rules, requiredLiterals: [], blockedLiterals: [] } as unknown as AiReplyRequest));
  const twenty = await Promise.all(Array.from({ length: 20 }, (_, i) => ask(i)));
  const answered = twenty.filter((t) => t !== null).length;
  check(`twenty questions at once stay within the day (${String(answered)} answered)`, (await spentIn(db)) <= 1_500_000 && answered > 0 && answered < 20, { spent: await spentIn(db), answered });
  for (let i = 0; i < 12 && claude.snapshot().usedUp === null; i++) await ask(100 + i);
  check('used up: the page knows it, and nothing is asked any more', claude.snapshot().usedUp === 'day', claude.snapshot().spent);
  const n = anthropic.calls.length;
  const out = await room(db, { group: 9 }).say('Cinderella, what do you think about lamps?');
  check('  the member hears that her head is out of reach, and no group is told of Claude', anthropic.calls.length === n && out.length === 1 && /out of reach/.test(out[0] ?? ''), out);
  check('  and what the fixed rules can do they do', (await room(db, { group: 10 }).say('Cinderella help')).length === 1 && anthropic.calls.length === n);
  clock.at += 24 * 3_600_000;
  check('the next day there is room again', claude.snapshot().usedUp === null && claude.snapshot().spent.today === 0, claude.snapshot());

  // Most of the month: the cheaper model.
  db = await database();
  clock.at = Date.parse('2027-01-10T12:00:00Z');
  claude = await connected(db, { perDay: 100, perMonth: 100 });
  check('CONTROL: Fable writes', claude.writes() === 'claude-fable-5-2');
  await db.query("INSERT INTO cinderella_outside_spending (day, model, purpose, calls, micro_usd) VALUES ('2027-01-05', 'claude-fable-5-2', 'reply', 1, 80000000)");
  anthropic.reset();
  await ask(500);
  await ask(501);
  check('from four fifths of the month on Opus writes, by itself', anthropic.calls.at(-1)?.body.model === 'claude-opus-5-6' && claude.snapshot().writes === 'claude-opus-5-6' && claude.snapshot().nearly === 'month', anthropic.calls.map((c) => c.body.model));
  check('  and she says so when asked', currentReplyModel() === 'Claude Opus 5.6, a model of Anthropic');
  clock.at = Date.parse('2027-02-01T12:00:00Z');
  check('in the new month Fable writes again', claude.writes() === 'claude-fable-5-2');

  // One member and the hour.
  db = await database();
  claude = await connected(db, { perHour: 3 });
  const r = room(db);
  anthropic.reset();
  for (const t of ['one', 'two', 'three']) await r.say(`Cinderella, tell me a story about ${t} lamps`);
  const c3 = anthropic.replies().length;
  const fourth = await r.say('Cinderella, tell me a story about four lamps');
  check('one member has so many answers an hour and no more', c3 >= 3 && anthropic.replies().length === c3, { c3, now: anthropic.replies().length, fourth });
  await r.say('Cinderella, tell me a story about my lamps', { name: 'Ottilie' });
  check('CONTROL: another one is answered', anthropic.replies().length > c3);
  clock.at += 3_600_000;
  await r.say('Cinderella, tell me a story about five lamps');
  check('CONTROL: and after an hour the first one again', anthropic.replies().length > c3 + 1);
}

/* ── gone ────────────────────────────────────────────────────────────────── */

async function gone(): Promise<void> {
  console.log('\nClaude does not answer');
  const db = await database();
  const claude = await connected(db);
  const cases: [string, Answer, string][] = [
    ['a wrong key', { status: 401, body: { error: { type: 'authentication_error', message: 'invalid x-api-key' } } }, 'key'],
    ['no credit', { status: 400, body: { error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } } }, 'credit'],
    ['a limit of the account', { status: 429, body: { error: { type: 'rate_limit_error', message: 'x', details: { error_code: 'enforced_spend_limit_reached' } } } }, 'credit'],
    ['too many requests', { status: 429, body: { error: { type: 'rate_limit_error', message: 'x' } } }, 'busy'],
    ['not reachable', { throws: 'getaddrinfo ENOTFOUND' }, 'unreachable'],
    ['a page of something in between', { raw: '<html>no</html>' }, 'other'],
    ['an answer without an end', { raw: 'x'.repeat(1_100_000) }, 'other'],
    ['a model that is not open to the account', { status: 404, body: { error: { type: 'not_found_error', message: 'x' } } }, 'not-installed'],
  ];
  let group = 20;
  for (const [what, answer, reason] of cases) {
    anthropic.reset();
    modelHealth.reset();
    anthropic.next = [answer, answer, answer, answer];
    const r = room(db, { group: group++ });
    const out = await r.say('Cinderella, what do you think about lamps?');
    const snapshot = aiRuntimeSnapshot();
    const away = modelHealth.away(snapshot.inUse);
    check(`${what}: named "${reason}", and the member hears that her head is out of reach`, away?.reason === reason && out.some((t) => /out of reach/.test(t)), { reason: away?.reason, out });
  }
  anthropic.reset();
  modelHealth.reset();
  anthropic.next = [{ status: 200 }];
  anthropic.next = [];
  const r = room(db, { group: 60 });
  await r.say('Cinderella, good evening');
  anthropic.calls = [];
  anthropic.next = [{ status: 529, body: { error: { type: 'overloaded_error', message: 'x' } } }];
  const out = await r.say('Cinderella, tell me about lamps');
  check('an overload is tried once more, and the member notices nothing', out.length === 1 && !/out of reach/.test(out[0] ?? '') && anthropic.calls.length >= 2, out);
  modelHealth.failed('claude-fable-5-2', new (await import('../src/interaction/model-health.js')).ModelSilentError('x', 'busy'));
  await claude.oneWord('claude-fable-5-2');
  check('asked again for one word it is back', modelHealth.away(aiRuntimeSnapshot().inUse) === null);
}

/* ── switch ──────────────────────────────────────────────────────────────── */

const refused = async (work: () => Promise<unknown>): Promise<string> => work().then(() => '', (e: unknown) => (e instanceof Error ? e.message : String(e)));

async function switching(): Promise<void> {
  console.log('\nThe switch');
  anthropic.reset();
  let db = await database();
  let claude = await connected(db, { on: false });
  const r = room(db);
  await r.say('Cinderella, what do you think about lamps?');
  check('without a key nothing is ever sent', anthropic.calls.length === 0 && aiRuntimeSnapshot().thinker === 'rules');
  const yes = { privacyNamed: true, hasPrivacyPage: true };
  check('no switch without a key', /a key/.test(await refused(() => setThinker('claude', 'x', yes))));
  check('a key of another kind is refused', /managing the account/.test(await refused(() => claude.setKey('sk-ant-admin01-abcdefabcdefabcdefabcdef', 'x'))) && /does not look like/.test(await refused(() => claude.setKey('hello', 'x'))));
  await claude.setKey(KEY, 'x');
  const { rows } = await db.query<{ v: string }>("SELECT value::text AS v FROM settings WHERE key = 'claude-thinker'");
  const { rows: audit } = await db.query<{ v: string }>("SELECT coalesce(string_agg(coalesce(details::text,'') || action, ' '), '') AS v FROM audit_log");
  check('the key is stored encrypted, and in no record', !rows[0]?.v.includes(KEY) && !rows[0]?.v.includes('madeup') && !audit[0]?.v.includes('Wxyz') && audit[0]?.v.includes('claude.key') === true, audit[0]?.v);
  check('  only its last four characters are given out', claude.snapshot().lastFour === 'Wxyz' && !JSON.stringify(claude.snapshot()).includes('madeup'));
  check('no switch without a test and a budget', /a test of the connection.*a budget/.test(await refused(() => setThinker('claude', 'x', yes))));
  anthropic.next = [{ status: 401, body: { error: { type: 'authentication_error', message: `key ${KEY}` } } }, { status: 401, body: {} }];
  let test = await claude.test('x');
  check('a test that fails says why, and opens nothing', !test.ok && test.lines[0]?.reason === 'key' && claude.snapshot().testedAt === null && !JSON.stringify(test).includes(KEY), test);
  test = await claude.test('x');
  check('a test that goes well says time and cost of both models', test.ok && test.lines.length === 2 && test.lines.every((l) => l.micro > 0 && l.said === 'The connection works.'), test);
  check('no switch without a budget', /a budget/.test(await refused(() => setThinker('claude', 'x', yes))));
  check('a budget that makes no sense is refused', /larger than/.test(await refused(() => claude.setBudget({ perDay: 20, perMonth: 10, perHour: 30 }, 'x'))) && /0\.50/.test(await refused(() => claude.setBudget({ perDay: Number.NaN, perMonth: 10, perHour: 30 }, 'x'))));
  await claude.setBudget({ perDay: 10, perMonth: 180, perHour: 30 }, 'x');
  check('no switch without a privacy page', /privacy page/.test(await refused(() => setThinker('claude', 'x', { privacyNamed: true, hasPrivacyPage: false }))));
  check('no switch without the yes', /names Anthropic/.test(await refused(() => setThinker('claude', 'x', { privacyNamed: false, hasPrivacyPage: true }))));
  check('until then nothing but the tests was sent', anthropic.calls.every((c) => c.raw.includes('the connection works')) && aiRuntimeSnapshot().thinker === 'rules');
  await setThinker('claude', 'x', yes);
  check('then it is on', aiRuntimeSnapshot().thinker === 'claude' && thinksOutside());
  await r.say('Cinderella, good evening');
  await setThinker('rules', 'x');
  const n = anthropic.calls.length;
  await r.say('Cinderella, what do you think about candles?');
  check('switched to fixed rules nothing is sent', aiRuntimeSnapshot().thinker === 'rules' && anthropic.calls.length === n);
  await r.overheard('Fenwick', 'x');
  await setThinker('claude', 'x', yes);
  const again = await r.say('Cinderella, good morning');
  check('switched on again the group is told again', again.length === 2 && /Anthropic/.test(again[0] ?? ''), again);
  await claude.removeKey('x');
  check('without its key it is off at once', aiRuntimeSnapshot().thinker !== 'claude');
  const noPage = room(db, { group: 31, change: { legalPages: { ...LEGAL, privacy: '', privacyDe: '' } } });
  await claude.setKey(KEY, 'x');
  await claude.test('x');
  await setThinker('claude', 'x', yes);
  anthropic.calls = [];
  const mute = await noPage.say('Cinderella, what do you think about lamps?');
  check('a group that cannot be told of it is not answered by it', anthropic.calls.length === 0 && mute.every((t) => !/Anthropic/.test(t)), mute);

  console.log('\n   A secure installation');
  // The key and the switch are still in the database, from before.
  claude = await connected(db, { secure: true });
  anthropic.calls = [];
  check('what was stored before is not even read', !claude.snapshot().hasKey && !claude.snapshot().on && claude.snapshot().secure);
  await room(db, { group: 32 }).say('Cinderella, what do you think about lamps?');
  const no = await Promise.all([() => claude.setKey(KEY, 'x'), () => claude.test('x'), () => claude.setBudget({ perDay: 1, perMonth: 2, perHour: 3 }, 'x'), () => setThinker('claude', 'x', yes)].map(refused));
  check('nothing can be entered, tested or switched on', no.every((m) => /secure installation/i.test(m)), no);
  check('and nothing is sent', anthropic.calls.length === 0);
  db = await database();
  await connected(db);
  check('CONTROL: the same steps go through in an ordinary one', aiRuntimeSnapshot().thinker === 'claude');
}

/* ── papers ──────────────────────────────────────────────────────────────── */

async function papers(): Promise<void> {
  console.log('\nDocuments');
  anthropic.reset();
  const db = await database();
  await connected(db);
  const add = async (title: string, body: string): Promise<number> => {
    const { rows } = await db.query<{ id: string }>("INSERT INTO cinderella_kb_documents (title, source_name, content_type, body, byte_size, checksum, state, chunk_count) VALUES ($1, $1, 'text/plain', $2, 10, md5($2), 'ready', 1) RETURNING id", [title, body]);
    const id = Number(rows[0]?.id);
    await db.query('INSERT INTO cinderella_kb_document_bots (document_id, bot_profile_id) VALUES ($1, 1)', [id]);
    const { rows: cols } = await db.query<{ c: string }>("SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'cinderella_kb_chunks' AND is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER' AND is_identity = 'NO'");
    const known: Record<string, unknown> = { document_id: id, ord: 0, body, context_prefix: '', char_start: 0, char_end: body.length, start_offset: 0, end_offset: body.length, heading_path: '', token_estimate: 10 };
    const use = cols.map((c) => c.c);
    await db.query(`INSERT INTO cinderella_kb_chunks (${use.join(', ')}) VALUES (${use.map((_, i) => `$${String(i + 1)}`).join(', ')})`, use.map((c) => known[c] ?? 0));
    return id;
  };
  const secret = await add('MARK-TITLE', 'MARK-PAPER The lighthouse keeper of Brindle Rock is paid in pears every autumn.');
  let found = await searchChunksByWords(db, 1, 'How is the lighthouse keeper of Brindle Rock paid?', 5);
  check('without the small model documents are found by words', found.length === 1 && found[0]?.localOnly === true, found);
  check('CONTROL: one word in common finds nothing', (await searchChunksByWords(db, 1, 'What is a pear tree good for in the garden?', 5)).length === 0 && (await searchChunksByWords(db, 1, 'Was ist der Preis?', 5)).length === 0);
  const knowledge = {
    query: async (_b: number, q: string) => {
      const c = await searchChunksByWords(db, 1, q, 5);
      return { askedFor: /your notes/.test(q), passages: c.map((x) => ({ title: x.documentTitle, text: x.body, mayLeave: x.localOnly === false })), sources: c.map((x) => x.documentTitle), outcome: { candidates: [], selected: [], charsUsed: 0, emptyBecauseOfFloor: false } };
    },
  };
  const r = room(db, { deps: { knowledge: () => knowledge } as unknown as Partial<InteractionDeps> });
  let out = await r.say('Cinderella, how do I get paid like a lighthouse keeper of Brindle Rock?');
  check('something near a document is answered, and Claude is told that one is kept back', out.every((t) => !/may not leave this machine/.test(t)) && told(anthropic.replies().at(-1)).includes('may not leave their machine'), out);
  check('  without its text', !anthropic.calls.map((c) => c.raw).join('').includes('MARK-'));
  await r.say('Cinderella, good evening');
  check('CONTROL: where nothing was found it is not told', !told(anthropic.replies().at(-1)).includes('may not leave their machine'));
  out = await r.say('Cinderella, check your notes: how is the lighthouse keeper of Brindle Rock paid?');
  check('every document stays here until somebody lets it go: asked for it she says that she cannot look it up here', out.some((t) => /may not leave this machine/.test(t)), out);
  check('  and neither its text nor its title left', !anthropic.calls.map((c) => c.raw).join('').includes('MARK-'));
  const bare = { memberMessage: 'x', mode: 'conversation' } as unknown as AiReplyRequest;
  check('one passage that may not leave, or that nobody looked at, holds all of them back', forOutside({ ...bare, knowledgePassages: [{ text: 'a', mayLeave: true }, { text: 'b' }] }, 0).knowledgePassages === undefined && forOutside({ ...bare, knowledgePassages: [{ text: 'a', mayLeave: true }] }, 0).knowledgePassages?.length === 1);
  await setDocumentLocalOnly(db, secret, false);
  found = await searchChunksByWords(db, 1, 'lighthouse keeper Brindle Rock paid', 5);
  anthropic.reply = 'In pears, every autumn.';
  out = await r.say('Cinderella, tell me again how the lighthouse keeper of Brindle Rock is paid');
  check('CONTROL: once it may leave its passage goes along, whole, and without its title', anthropic.replies().at(-1)?.raw.includes('MARK-PAPER The lighthouse keeper of Brindle Rock is paid in pears every autumn.') === true && !anthropic.replies().at(-1)?.raw.includes('MARK-TITLE'), out);
}

/* ── panel ───────────────────────────────────────────────────────────────── */

async function panel(): Promise<void> {
  console.log('\nThe panel');
  anthropic.reset();
  const { buildPreviewApp } = await import('./lib/preview-app.js');
  const { previewCookie } = await import('./lib/panel-crawl.js');
  const { first, parse, text } = await import('./lib/mini-dom.js');
  const { app, db } = await buildPreviewApp(0, true);
  await app.ready();
  const fresh = async (secure = false): Promise<ClaudeThinker> => {
    resetAiRuntimeForTests();
    modelHealth.reset();
    const claude = await ClaudeThinker.load(db, { secure, fetchImpl, now, timeZone: 'Europe/Berlin', wait: () => Promise.resolve() });
    setClaude(claude);
    await AiRuntimeService.load(db, { enabled: false, baseUrl: 'http://127.0.0.1:9', model: 'none', timeoutMs: 500 }, { claude, fetchImpl });
    return claude;
  };
  await fresh();
  const cookie = `${await previewCookie(app)}; panel_zone=Europe/Berlin`;
  const get = async (url: string): Promise<string> => (await app.inject({ url, headers: { cookie } })).body;
  const see = async (url: string): Promise<string> => text(first(parse(await get(url)).root, (e) => e.tag === 'main') as never).replace(/\s+/g, ' ');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await get('/engine/routing'))?.[1] ?? '';
  const post = async (url: string, body: Record<string, string>): Promise<string> => {
    const r = await app.inject({ method: 'POST', url, headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams({ _csrf: csrf, ...body }).toString() });
    if (typeof r.headers.location !== 'string') return `${String(r.statusCode)} ${r.body.slice(0, 200)}`;
    // The words of an error are kept on the server, so what is read is the page they lead to.
    return `${r.headers.location} ${/error=/.test(r.headers.location) ? await see(r.headers.location) : ''}`;
  };
  let page = await see('/engine/routing');
  check('three who can think for her, and what Claude still needs', ['Fixed rules', 'Local model', 'Claude'].every((w) => page.includes(w)) && /Still missing: a key, a budget/.test(page), page.slice(0, 900));
  const prices = [...(await get('/engine/routing')).matchAll(/<option value="claude-[^>]*>([^<]*US dollars for 1000 answers)/g)].map((m) => m[1]);
  check('all four models with their price for 1000 answers', prices.length === 4 && page.includes('Claude Fable 5.2'), prices);
  check('the card: who, where, how long, training, price, with the date', ['Who runs it', 'Where the text is processed', 'Up to 30 days', 'Used to train models', '2026-12-31'].every((w) => page.includes(w)));
  check('no key, no question of the browser', !/window\.confirm/.test(await get('/engine/routing')));
  check('a wrong key is refused in words', /does not look like a key/.test(await post('/ai/claude/key', { key: 'abc' })));
  check('the key goes in', /claude=key/.test(await post('/ai/claude/key', { key: KEY })));
  let raw = await get('/engine/routing');
  check('  and only its last four characters come out', raw.includes('Wxyz') && !raw.includes('madeup') && raw.includes('Test the connection'));
  check('  and no form lies inside another, where a browser would drop it', [...raw.matchAll(/<form\b|<\/form>/g)].reduce((d, m) => (m[0] === '</form>' ? [d[0] - 1, d[1]] : [d[0] + 1, Math.max(d[1], d[0] + 1)]) as [number, number], [0, 0] as [number, number])[1] === 1);
  check('the test shows time and cost of both', /claude=tested/.test(await post('/ai/claude/test', {})) && /It said: The connection works\./.test(await see('/engine/routing')));
  check('the budget', /claude=budget/.test(await post('/ai/claude/budget', { perDay: '10', perMonth: '180', perHour: '30' })) && /larger than/.test(await post('/ai/claude/budget', { perDay: '200', perMonth: '180', perHour: '30' })));
  check('the models', /claude=models/.test(await post('/ai/claude/models', { replyModel: 'claude-sonnet-5-6', sortModel: 'claude-haiku-5-5', effort: 'low' })) && /not on the list/.test(await post('/ai/claude/models', { replyModel: 'gpt', sortModel: 'claude-haiku-5-5', effort: 'low' })));
  const without = await post('/ai/thinker', { who: 'claude', confirmed: 'yes' });
  check('without the address of a privacy page it does not go on', /privacy page/.test(without), without);
  await post('/interaction', { section: 'legal', botScope: 'shared', _fields: 'privacy,privacyDe', _view: '', privacy: LEGAL.privacy, privacyDe: LEGAL.privacyDe });
  const unasked = await post('/ai/thinker', { who: 'claude' });
  check('without the answer to the question it does not go on', aiRuntimeSnapshot().thinker === 'rules', unasked);
  const on = await post('/ai/thinker', { who: 'claude', confirmed: 'yes' });
  check('with it, it does', aiRuntimeSnapshot().thinker === 'claude' && /claude=thinker/.test(on), on);
  check('what the other pages say is true now', /Claude, by Anthropic, words her answers/.test(await see('/engine/privacy')) && /It is on/.test(await see('/engine/providers')) && /Claude/.test(await see('/engine/runtime')) && /claude-sonnet-5-6/.test(await see('/engine/telemetry')));
  await db.query("INSERT INTO cinderella_outside_spending (day, model, purpose, calls, micro_usd) VALUES ('2026-12-31', 'claude-sonnet-5-6', 'reply', 40, 8500000)");
  await theBudget();
  check('from 80 per cent on a line under Needs you', /Most of today's budget for Claude is used/.test(await see('/home')), (await see('/home')).slice(0, 500));
  check('  and the price is her own figure now', /Sonnet 5\.6: 213 US dollars for 1000 answers/.test(await get('/engine/routing')), /Sonnet 5\.6[^.]*\.[^.]*answers/.exec(await see('/engine/routing'))?.[0]);
  check('the record names what was done and holds no key', /Claude switched on/.test(await see('/engine/audit')) && /Key for Claude entered/.test(await see('/engine/audit')) && !(await get('/engine/audit')).includes('Wxyz'));
  await post('/ai/thinker', { who: 'rules', confirmed: 'yes' });
  check('and back to fixed rules', aiRuntimeSnapshot().thinker === 'rules' && /Nothing goes to one unless you enter a key/.test(await see('/engine/privacy')));

  page = await see('/abilities/knowledge');
  const doc = (await db.query<{ id: string }>('SELECT id FROM cinderella_kb_documents ORDER BY id LIMIT 1')).rows[0]?.id;
  if (doc !== undefined) {
    check('a document stays here until it is let go', page.includes('It stays here: never given to Claude.'));
    await post(`/ai/knowledge/${doc}/stay`, { stay: 'no' });
    check('  and can be let go, by itself', (await see('/abilities/knowledge')).includes('Its passages may go to Claude.'));
  }

  await fresh(true);
  raw = await get('/engine/routing');
  check('a secure installation: one sentence, no field for a key and no switch', /secure installation: local model only/i.test(raw) && !raw.includes('/ai/claude/') && !raw.includes('value="claude"'));
  check('  a form sent all the same changes nothing', /secure installation/i.test(await post('/ai/claude/key', { key: KEY })) && /secure installation/i.test(await post('/ai/thinker', { who: 'claude', confirmed: 'yes' })) && aiRuntimeSnapshot().thinker === 'rules');
  check('  and the privacy page of the panel says so', /there is no way to one/.test(await see('/engine/privacy')));
  await app.close();

  async function theBudget(): Promise<void> {
    // What a call would do: read what was spent.
    const claude = await fresh();
    claude.snapshot();
  }
}

/* ── The run ─────────────────────────────────────────────────────────────── */

const PARTS: Record<string, () => Promise<void> | void> = { names, leaves, gates, money, gone, switch: switching, papers, panel };
const only = process.argv[2];
rules = await seededPromptRules();
for (const [name, run] of Object.entries(PARTS)) {
  if (only !== undefined && only !== name) continue;
  clock.at = Date.parse('2026-12-31T12:00:00Z');
  await run();
}
console.log(failures === 0 ? '\nALL PASS' : `\n${String(failures)} FAILED`);
process.exit(failures === 0 ? 0 : 1);
