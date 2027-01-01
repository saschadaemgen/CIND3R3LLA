/**
 * Her model is gone: she says so, and the operator sees it (CCB-S6-057, D-324).
 *
 * A small server in the place of the real one, in the state that lasted eight hours: it answers its
 * version and lists its models, and every call to a model comes back with an error. Through it run
 * the REAL runtime, the REAL engine and the REAL panel. The real model server is never asked.
 *
 *   member   who gets the line and who does not, in both languages, once in ten minutes
 *   panel    menu, Home, Telemetry, Testing and Ignored messages in that state, and after it
 *   watch    not one extra call in a healthy hour, the rhythm after a failure, the operator told
 *   search   a relevance check that hangs once, and one that hangs twice
 *   echo     the member's own sentence is not said back
 *   words    what is a question to her and what a remark about her; what the server says of itself
 *
 *   npx tsx scripts/verify-model-gone.ts [part]
 *
 * What is new is loaded by name, so that the same file also runs against the code before it, where
 * member, panel, search and echo have to be red.
 */

import './lib/made-up-secret.js';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import type { CapturedMessage } from '../src/capture/message.js';
import { AiRuntimeService, personalizeAiReply, resetAiRuntimeForTests } from '../src/interaction/ai-runtime.js';
import { recentConversations, clearConversations } from '../src/interaction/conversation-log.js';
import { InteractionEngine, type InteractionDeps } from '../src/interaction/engine.js';
import { CORE_INTENTS } from '../src/interaction/intent.js';
import { modelQueue } from '../src/interaction/model-queue.js';
import { clearNearMisses, recentNearMisses } from '../src/interaction/near-misses.js';
import type { AiReplyRequest } from '../src/interaction/ollama-reply.js';
import { DEFAULT_PERSONALITY } from '../src/interaction/personality.js';
import { DEFAULT_INTERACTION, normalizeInteraction, type InteractionSettings } from '../src/interaction/settings.js';
import { Embedder, EMBEDDING_DIMENSIONS } from '../src/knowledge/embed.js';
import { WebSearchService } from '../src/plugins/web-search/service.js';
import { WEB_SEARCH_DEFAULTS } from '../src/plugins/web-search/settings.js';
import { setLogLevel } from '../src/log.js';
import { first, parse, text } from './lib/mini-dom.js';
import { seededPromptRules } from './seeded-rules.js';

type Health = typeof import('../src/interaction/model-health.js');
type Watch = typeof import('../src/interaction/model-watch.js');
type Spoken = typeof import('../src/interaction/spoken-to.js');
const load = <T>(name: string): Promise<T | null> => import(`../src/interaction/${name}.js`).then((m) => m as T, () => null);

let failures = 0;
function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++;
  const said = typeof detail === 'string' ? detail : JSON.stringify(detail);
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && said ? `: ${said}` : ''}`);
}

const MIN = 60_000;
const MODEL = 'qwen3:14b';
const SMALL = 'nomic-embed-text:latest';

/* ── The server ────────────────────────────────────────────────────────── */

const server = {
  chat: 'broken' as 'broken' | 'ok' | 'hang' | 'missing',
  small: 'ok' as 'ok' | 'broken' | 'hang' | 'hang-once',
  reply: 'Courage is what is left when the clock has stopped.',
  calls: [] as { path: string; body: Record<string, unknown> }[],
  asked(path: RegExp): number {
    return this.calls.filter((c) => path.test(c.path)).length;
  },
};
const CHAT = /chat|generate/;
const SMALL_PATH = /embed/;
/** What the real one said, with a path in it that has a space and a name. */
const SERVER_ERROR = 'error starting llama-server: exec: "C:\\\\Users\\\\Jane Doe\\\\Ollama\\\\lib\\\\llama-server.exe": file does not exist';

const http = createServer((req, res) => {
  let raw = '';
  req.on('data', (d: Buffer) => (raw += d.toString()));
  req.on('end', () => {
    const path = req.url ?? '';
    const body = raw === '' ? {} : (JSON.parse(raw) as Record<string, unknown>);
    const json = (value: unknown, status = 200): void => {
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    };
    if (path === '/api/version') return json({ version: '0.30.0' });
    if (path === '/api/tags') return json({ models: [{ name: MODEL }, { name: SMALL }] });
    server.calls.push({ path, body });
    if (SMALL_PATH.test(path)) {
      if (server.small === 'hang' || server.small === 'hang-once') {
        // Both halves of one check hang; the next check goes through.
        if (server.small === 'hang-once') setTimeout(() => (server.small = 'ok'), 30);
        return;
      }
      if (server.small === 'broken') return json({ error: SERVER_ERROR }, 500);
      const v = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0));
      return json({ embeddings: (body['input'] as string[]).map(() => v) });
    }
    if (server.chat === 'hang') return;
    if (server.chat === 'broken') return json({ error: SERVER_ERROR }, 500);
    if (server.chat === 'missing') return json({ error: `model '${MODEL}' not found` }, 404);
    if (path === '/api/chat') {
      return json({ message: { role: 'assistant', content: JSON.stringify({ reply: server.reply, usedResults: [], usedDocuments: [] }) }, done: true });
    }
    return json({ choices: [{ message: { role: 'assistant', content: JSON.stringify({ intent: 'UNKNOWN', confidence: 0.3, lang: 'en', slots: {} }) } }] });
  });
});

function reset(health: Health | null): void {
  server.chat = 'broken';
  server.small = 'ok';
  server.calls = [];
  health?.modelHealth.reset();
  modelQueue.reset();
  clearNearMisses();
  clearConversations();
}

async function database(): Promise<Queryable> {
  const pg = new PGlite({ extensions: { vector } });
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  return {
    async query(sql: string, values?: readonly unknown[]) {
      const r = await pg.query(sql, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: r.affectedRows ?? r.rows.length };
    },
  } as unknown as Queryable;
}

type Said = Partial<CapturedMessage>;

/** One of her in one chat after another, with a clock that is turned by hand. */
function her(db: Queryable, rules: unknown, lang: string, over: Partial<InteractionDeps> = {}, change: Partial<InteractionSettings> = {}) {
  let clock = Date.parse('2026-12-29T09:23:00Z');
  let item = 100;
  const sent: string[] = [];
  const settings = (): InteractionSettings =>
    normalizeInteraction({ ...DEFAULT_INTERACTION, defaultLanguage: lang, replyLimitPerMember: 100, replyLimitPerChat: 500, ...change });
  const engine = new InteractionEngine({
    capabilities: () => [...CORE_INTENTS],
    db,
    botProfileId: 1,
    botName: 'Cinderella',
    settings,
    now: () => clock,
    random: () => 0,
    timeZone: 'Europe/Berlin',
    rules: () => rules,
    personality: () => ({ ...DEFAULT_PERSONALITY }),
    personalize: personalizeAiReply,
    send: (_m: CapturedMessage, words: string) => {
      sent.push(words);
      return Promise.resolve({ itemId: item++, sharedId: `s${String(item)}` });
    },
    ...over,
  } as unknown as InteractionDeps);
  return {
    pass: (ms: number) => (clock += ms),
    now: () => clock,
    async say(group: number, words: string, more: Said = {}): Promise<string[]> {
      const before = sent.length;
      await engine.handle({
        groupId: group, groupName: 'g', itemId: item++, sharedMsgId: undefined, senderMemberId: 'member-ada', senderDisplayName: 'Ada',
        sentAt: new Date(clock).toISOString(), type: 'text', text: words, forwarded: false, quotedFromBot: false, raw: {}, ...more,
      } as unknown as CapturedMessage);
      clock += 1000;
      return sent.slice(before);
    },
  };
}

const LINE = {
  en: '🕯️ I heard you, but my head is out of reach right now. Please ask me again later.',
  de: '🕯️ Ich habe dich gehört, aber mein Kopf ist gerade nicht erreichbar. Frag mich bitte später noch einmal.',
};

/* ── member ────────────────────────────────────────────────────────────── */

async function member(baseUrl: string, health: Health | null): Promise<void> {
  const db = await database();
  const rules = await seededPromptRules();
  await AiRuntimeService.load(db, { enabled: true, baseUrl, model: MODEL, timeoutMs: 2000 });

  const T = {
    en: {
      ask: 'Cinderella what time is courage?', more: 'Cinderella, tell me a story', about: 'Cinderella is awake again.', middle: 'I asked what Cinderella thinks?',
      hey: 'Hey Cinderella', reply: 'And why is that?', thanks: 'Cinderella, thank you!', unclear: 'Cinderella purple lamps tonight', help: 'Cinderella help', plain: 'Cinderella I had a long day',
    },
    de: {
      ask: 'Cinderella wie spät ist Mut?', more: 'Cinderella, erzähl mir eine Geschichte', about: 'Cinderella ist wieder wach.', middle: 'Ich frage mich was Cinderella denkt?',
      hey: 'Hallo Cinderella', reply: 'Und warum ist das so?', thanks: 'Cinderella, danke schön!', unclear: 'Cinderella lila Lampen heute', help: 'Cinderella hilfe', plain: 'Cinderella ich hatte einen langen Tag',
    },
  } as const;
  for (const lang of ['en', 'de'] as const) {
    console.log(`\nmember, ${lang}`);
    reset(health);
    const w = T[lang];
    const line = LINE[lang];
    const is = (got: string[]): boolean => got.length === 1 && got[0] === line;
    const h = her(db, rules, lang);
    let got = await h.say(1, w.ask);
    check(`"${w.ask}" gets the line, word for word`, is(got), got);
    check('the turn stands in the list with its bot', recentConversations(1)[0]?.botProfileId === 1 && recentConversations(1)[0]?.outcome === 'unavailable', recentConversations(1));
    got = await h.say(1, w.more);
    check('a second one within ten minutes gets nothing', got.length === 0, got);
    const miss = recentNearMisses(1)[0];
    check('and the panel is told why, and that nobody sorted it', miss?.reason === ('no-model' as never) && miss.intent === undefined && miss.botProfileId === 1, miss);
    got = await h.say(2, w.more);
    check('another chat has its own line', is(got), got);
    h.pass(9 * MIN);
    check('after nine minutes still nothing', (await h.say(1, w.ask)).length === 0);
    h.pass(MIN);
    got = await h.say(1, w.ask);
    check('after ten minutes once more', is(got), got);
    server.chat = 'ok';
    server.reply = lang === 'de' ? 'Mut ist, was bleibt, wenn die Uhr stehen geblieben ist.' : 'Courage is what is left when the clock has stopped.';
    got = await h.say(1, w.ask);
    check('once the model is back she answers, and says nothing about it', got.length === 1 && got[0] === server.reply, got);

    server.chat = 'broken';
    const each = her(db, rules, lang);
    let group = 10;
    const alone = async (words: string, more: Said = {}): Promise<string[]> => each.say(group++, words, more);
    check('a greeting gets it', is(await alone(w.hey)));
    check('somebody who tells her something gets it', is(await alone(w.plain)));
    got = await alone(w.reply, { quotedFromBot: true, quotedText: 'So be it.' });
    check('a question in reply to her gets it', is(got), got);
    for (const [what, words, more] of [
      ['a remark about her', w.about, {}],
      ['her name in the middle', w.middle, {}],
      ['a forwarded message', w.ask, { forwarded: true }],
      ['a thank-you', w.thanks, {}],
      ['what is unclear, while the switch is on', w.unclear, {}],
    ] as const) {
      got = await alone(words, more);
      check(`${what} gets nothing`, got.length === 0, got);
    }
    check('what is unclear is listed as unanswered by the model', recentNearMisses(1)[0]?.reason === ('no-model' as never), recentNearMisses(1));
    const off = her(db, rules, lang, {}, { addressing: { ...DEFAULT_INTERACTION.addressing, silenceOnUnknown: false } });
    check('with the switch off it gets the line', is(await off.say(1, w.unclear)));
    check('and a remark about her still nothing', (await off.say(2, w.about)).length === 0);
    got = await alone(w.help);
    check('help needs no model and comes as always', got.length === 1 && got[0] !== line && (got[0]?.length ?? 0) > 100, got);

    server.chat = 'ok';
    server.reply = 'I would say {name} knows.';
    health?.modelHealth.reset();
    got = await alone(w.ask);
    const noWords = DEFAULT_INTERACTION.persona[lang]?.['noWords' as never] as string | undefined;
    check('an answer that cannot be sent is another line, and the model was there', got.length === 1 && got[0] === noWords && got[0] !== line && !!health && health.modelHealth.outage(MODEL) === null, got);
  }
  const rulesOnly = her(db, rules, 'en', { personalize: undefined });
  clearNearMisses();
  check('without a model at all everything is as it was', (await rulesOnly.say(1, 'Cinderella purple lamps tonight')).length === 0 && recentNearMisses(1)[0]?.reason === 'weak-signal-unknown', recentNearMisses(1));
  resetAiRuntimeForTests();
}

/* ── panel ─────────────────────────────────────────────────────────────── */

async function panel(baseUrl: string, health: Health | null): Promise<void> {
  console.log('\npanel');
  reset(health);
  const { buildPreviewApp } = await import('./lib/preview-app.js');
  const { previewCookie } = await import('./lib/panel-crawl.js');
  const { status } = await import('../src/web/status.js');
  const { app, db, botIds } = await buildPreviewApp(0, true);
  await app.ready();
  await AiRuntimeService.load(db, { enabled: true, baseUrl, model: MODEL, timeoutMs: 2000 });
  status.botRunning([]);
  const cookie = `${await previewCookie(app)}; panel_zone=Europe/Berlin`;
  const get = async (url: string): Promise<string> => (await app.inject({ url, headers: { cookie } })).body;
  const see = async (url: string): Promise<string> => text(first(parse(await get(url)).root, (e) => e.tag === 'main') as never).replace(/\s+/g, ' ');
  const menu = async (): Promise<{ value: string; trouble: boolean; word: string }> => {
    const l = JSON.parse(await get('/panel/live.json')) as { state: { word: string }; lines: { id: string; value: string; trouble: boolean }[] };
    const m = l.lines.find((x) => x.id === 'model');
    return { value: m?.value ?? '', trouble: m?.trouble ?? false, word: l.state.word };
  };
  const dot = async (): Promise<boolean> => {
    // The frame keeps what rarely changes for a few seconds. A press of any kind throws it away.
    const csrf = /data-csrf="([^"]+)"/.exec(await get('/home'))?.[1] ?? '';
    await app.inject({ method: 'POST', url: '/ai/models/refresh', headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/x-www-form-urlencoded' }, payload: '' });
    const page = await get('/publishing/consent');
    check('  (the menu has a place for that dot)', page.includes('data-wd="engine:telemetry"'));
    return page.includes('data-wd="engine:telemetry" data-on') && page.includes('data-wd="engine" data-on');
  };

  check('before anything was asked: no claim', (await menu()).value === 'no answer yet');
  const h = her(db, await seededPromptRules(), 'en', { botProfileId: botIds[0], now: () => Date.now() });
  const begun = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }).format(new Date());
  await h.say(4, 'Cinderella what time is courage?');
  await h.say(4, 'Cinderella, tell me a story');

  for (let i = 0; i < 2; i++) {
    const m = await menu();
    check(i === 0 ? 'menu: not answering, since when, marked' : 'and stays so, though the server says its version', /^not answering since \d\d:\d\d$/.test(m.value) && m.trouble && m.word === 'Model not answering', m);
  }
  let home = await see('/home');
  const title = /Her model has not answered since (\d\d:\d\d)/.exec(home);
  check('Home: the first line, with the time and the reason in plain words', title !== null && Math.abs(Number(title[1]?.slice(3)) - Number(begun.slice(3))) <= 1 && home.includes('The model server answers, but it cannot start the model.'), home.slice(0, 400));
  const firstLine = first(parse(await get('/home')).root, (e) => /attention|needs/i.test(e.attrs['id'] ?? ''));
  check('and nothing stands above it', firstLine === undefined || text(firstLine as never).replace(/\s+/g, ' ').indexOf('Her model has not answered') < 200);
  check('it leads to Telemetry', (await get('/home')).includes('href="/engine/telemetry#answering"'));
  let tele = await see('/engine/telemetry');
  check('Telemetry: since when, why, the number of the error', tele.includes('Does not answer') && tele.includes('cannot start the model') && tele.includes('The server answered with error 500'));
  check('and not the words of the server, because a member\'s message was in that call', !tele.includes('In its own words'));
  const ignored = await see('/conversation/ignored');
  check('Ignored messages: her model did not answer, and nothing under what she took it for', ignored.includes('Her model did not answer') && !ignored.includes('UNKNOWN') && !ignored.includes('Not understood'), ignored.slice(-300));
  const own = await see('/conversation/replies');
  check('the failed turn has its bot', !/no bot/.test(own.slice(own.indexOf('What happened'))), own.slice(own.indexOf('What happened')).slice(0, 200));

  const press = async (): Promise<string> => {
    const csrf = /data-csrf="([^"]+)"/.exec(await get('/home'))?.[1] ?? '';
    const res = await app.inject({ method: 'POST', url: '/ai/test', headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/x-www-form-urlencoded' }, payload: '' });
    return String(res.headers['location'] ?? res.body);
  };
  let to = await press();
  let test = await see('/engine/testing');
  check('Check now: fails, though the list is there', to.includes('tested=failed') && test.includes('Failed') && test.includes('No answer') && /after \d+(?:\.\d)? m?s/.test(test) && test.includes('cannot start the model'), `${to} ${test.slice(0, 500)}`);
  tele = await see('/engine/telemetry');
  check('now the words of the server are there, without the path and the name in it', tele.includes('In its own words') && tele.includes('error starting llama-server') && !/Jane|Users|C:/.test(tele), tele.slice(0, 600));
  check('the page in the menu has its dot', await dot());

  if (health) {
    health.modelHealth.failed(health.SMALL_MODEL, new health.ModelSilentError('x', 'timeout'));
    home = await see('/home');
    check('the small model is a line of its own', home.includes('The small model that checks search results has not answered since') && home.includes('The model took too long to answer.'));
    health.modelHealth.answered(health.SMALL_MODEL);
  }
  server.chat = 'missing';
  await press();
  check('a model that is not installed is said as that', (await see('/home')).includes('The model is not installed on the model server.'));

  server.chat = 'ok';
  to = await press();
  test = await see('/engine/testing');
  check('Check now: both jobs answered, and how long it took', to.includes('tested=1') && test.includes('Passed') && /Answered after \d+(?:\.\d)? m?s/.test(test), `${to} ${test.slice(0, 400)}`);
  check('the menu is back by itself', !(await menu()).trouble && (await menu()).word === 'Awake', await menu());
  home = await see('/home');
  check('Home is back by itself', !home.includes('has not answered'));
  check('Telemetry is back by itself', !(await see('/engine/telemetry')).includes('Does not answer'));
  check('and the dot is gone', !(await dot()));
  await app.close();
  resetAiRuntimeForTests();
}

/* ── watch ─────────────────────────────────────────────────────────────── */

async function watching(baseUrl: string, H: Health, W: Watch): Promise<void> {
  console.log('\nwatch');
  reset(H);
  server.chat = 'ok';
  let clock = Date.parse('2026-12-29T09:00:00Z');
  const health = new H.ModelHealth(() => clock);
  const chosen = { enabled: true, routing: { intentModel: MODEL, replyModel: MODEL }, baseUrl };
  const told: string[] = [];
  let stored: InstanceType<typeof Object> | null = null;
  let way: 'open' | 'nobody' | 'broken' = 'open';
  const small: string[][] = [];
  const make = (h: InstanceType<Health['ModelHealth']>): InstanceType<Watch['ModelWatch']> =>
    new W.ModelWatch({
      chosen: () => chosen,
      small: {
        used: () => true,
        ask: async (texts) => {
          small.push([...texts]);
          await H.askModel({ part: H.SMALL_MODEL, name: 'x', fetchImpl: fetch, endpoint: new URL('/api/embed', baseUrl), body: { input: texts }, timeoutMs: 500, own: true, health: h });
        },
      },
      tell: (t) => (way === 'broken' ? Promise.reject(new Error('not sent')) : (way === 'open' && told.push(t), Promise.resolve(way === 'open'))),
      stored: { read: () => Promise.resolve(W.readTold(stored)), write: (t) => ((stored = t), Promise.resolve()) },
      health: h,
    });
  const watch = make(health);
  await watch.load();
  const run = async (w: InstanceType<Watch['ModelWatch']>, ms: number): Promise<number[]> => {
    const at: number[] = [];
    for (const end = clock + ms; clock < end; ) {
      clock += 5000;
      const before = server.asked(CHAT);
      await w.tick();
      if (server.asked(CHAT) > before) at.push(clock);
    }
    return at;
  };

  await run(watch, 60 * MIN);
  check('a healthy hour: not one call to the model, and one check of the small one', server.asked(CHAT) === 0 && server.asked(SMALL_PATH) === 1, server.calls.map((c) => c.path));
  check('with several texts as long as real results', (small[0]?.length ?? 0) >= 3 && (small[0] ?? []).every((t) => t.length > 350 && t.length < 600), small[0]?.map((t) => t.length));

  server.chat = 'broken';
  server.calls = [];
  const fail = (h = health): void => h.failed(MODEL, new H.ModelSilentError('x', 'cannot-start', 500));
  fail();
  const since = clock;
  const asked = await run(watch, 40 * MIN);
  const gaps = asked.map((t, i) => (t - (asked[i - 1] ?? since)) / 1000);
  check('after a failure it asks after 30 s, then less and less often, at most every five minutes', gaps[0] === 30 && gaps.slice(1, 4).join() === '60,120,240' && gaps.slice(4).length > 3 && gaps.slice(4).every((g) => g >= 295 && g <= 305), gaps);
  const probe = server.calls.find((c) => CHAT.test(c.path))?.body ?? {};
  const options = (probe['options'] ?? {}) as Record<string, unknown>;
  check('the smallest question, to the chosen model, with no context size of its own', probe['model'] === MODEL && options['num_predict'] === 1 && !('num_ctx' in options) && !('keep_alive' in probe), probe);
  check('no check of the small model meanwhile', server.asked(SMALL_PATH) === 0);
  check('the operator is told once, after ten minutes, and why', told.length === 1 && told[0]?.includes('has not answered for 10 minutes. The model server answers, but it cannot start the model.') === true, told);

  // A restart in the middle of it.
  const after = new H.ModelHealth(() => clock);
  const second = make(after);
  await second.load();
  check('after a restart it is known that it was away, and since when', after.away(chosen)?.since === since);
  await run(second, MIN);
  check('and nobody is told a second time', told.length === 1);
  server.chat = 'ok';
  server.calls = [];
  await run(second, 10 * MIN);
  check('an answer ends it, and the operator is told once how long it was', after.away(chosen) === null && told.length === 2 && /answers again\. It was away for 4\d minutes\./.test(told[1] ?? ''), told);
  check('one check of the small model after it, and one question to the model', server.asked(SMALL_PATH) === 1 && server.asked(CHAT) === 1, server.calls.map((c) => c.path));
  await run(second, 60 * MIN);
  // The look at what the server has loaded (CCB-S6-052) asks no model: once after her call, and not again.
  const looks = server.calls.filter((c) => c.path === '/api/ps').length;
  check('then it is quiet again', server.calls.length - looks === 2 && looks === 1 && told.length === 2, server.calls.map((c) => c.path));

  fail(after);
  await run(second, 2 * MIN);
  check('a short one is not written about', told.length === 2 && after.away(chosen) === null);

  // It waits for a member's call and gives way to one.
  server.chat = 'broken';
  fail(after);
  server.calls = [];
  const done = after.begin();
  await run(second, 5 * MIN);
  check('beside a member\'s call it asks nothing', server.calls.length === 0);
  done();
  server.chat = 'hang';
  clock += 10_000;
  const busy = second.tick();
  for (let i = 0; i < 100 && server.asked(CHAT) === 0; i++) await new Promise((r) => setTimeout(r, 10));
  const failuresBefore = after.outage(MODEL)?.failures;
  after.begin()();
  await busy;
  check('and stops its own question when one begins, which is no failure', server.asked(CHAT) === 1 && after.outage(MODEL)?.failures === failuresBefore);
  server.chat = 'ok';
  await run(second, MIN);
  check('then asks again', after.away(chosen) === null);

  // Nobody chosen, and a message that does not go out.
  told.length = 0;
  way = 'broken';
  server.chat = 'broken';
  fail(after);
  await run(second, 14 * MIN);
  way = 'open';
  await run(second, 6 * MIN);
  check('a message that did not go out is tried again', told.length === 1);
  chosen.enabled = false;
  const calls = server.calls.length;
  await run(second, 30 * MIN);
  check('switched off by the operator: no calls and no message', told.length === 1 && server.calls.length === calls && stored === null && after.away(chosen) === null);
  check('how long, in words', W.lasted(10 * MIN) === '10 minutes' && W.lasted(61 * MIN) === '1 hour 1 minute' && W.lasted(491 * MIN) === '8 hours 11 minutes' && W.lasted(120 * MIN) === '2 hours');

  const { writeToOperator, NOTIFY_SETTING } = await import('../src/consent/approval-notices.js');
  const out: string[] = [];
  let target: unknown = null;
  const db = { query: () => Promise.resolve({ rows: target === null ? [] : [{ value: target }], rowCount: 1 }) } as unknown as Queryable;
  const channel = () => ({ transport: { sendDirect: (id: number, t: string) => (out.push(`${String(id)} ${t}`), Promise.resolve(null)), openDirect: () => Promise.resolve(9) }, sendGroup: () => (out.push('GROUP'), Promise.resolve()) });
  const deps = { db, channel, saveTarget: () => Promise.resolve() } as never;
  const nobody = await writeToOperator(deps, 'x');
  target = { botProfileId: 1, groupId: 4, groupMemberId: 5, contactId: 7, name: 'Op' };
  const somebody = await writeToOperator(deps, 'x');
  check(`it goes privately to whoever is chosen under Approvals (${NOTIFY_SETTING}), and never into a group`, !nobody && somebody && out.join() === '7 x', out);
}

/* ── search ────────────────────────────────────────────────────────────── */

async function searching(baseUrl: string, health: Health | null): Promise<void> {
  console.log('\nsearch');
  const limits: number[] = [];
  // The limits are the service's own; the waiting is done at a fiftieth of them.
  const embedder = new Embedder({ config: { baseUrl, timeoutMs: 2000 }, timeoutMs: 300 });
  const quick = (call?: { timeoutMs?: number }): { timeoutMs: number } => {
    limits.push(call?.timeoutMs ?? 15_000);
    return { timeoutMs: (call?.timeoutMs ?? 15_000) / 50 };
  };
  const make = (): WebSearchService =>
    new WebSearchService({
      settings: () => ({ ...WEB_SEARCH_DEFAULTS }),
      provider: { name: 'fake', isConfigured: () => true, search: () => Promise.resolve([{ title: 'Tidal locking', snippet: 'Why one side of the moon always faces us.', url: 'https://page.example/a' }]) } as never,
      embed: { embedQuery: (t: string, c?: { timeoutMs?: number }) => embedder.embedQuery(t, quick(c)), embedDocuments: (t: readonly string[], c?: { timeoutMs?: number }) => embedder.embedDocuments(t, quick(c)) },
    } as never);
  const ask = () => make().search('what is tidal locking?', { groupId: 1, memberId: 'm' });

  reset(health);
  check('a check that works is made once', (await ask()).kind === 'results' && server.asked(SMALL_PATH) === 2, server.calls.length);
  reset(health);
  server.small = 'hang-once';
  let got = await ask();
  check('one that hangs is made once more, and the member gets the results', got.kind === 'results', got);
  check('and the small model counts as there', !!health && health.modelHealth.outage(health.SMALL_MODEL) === null);
  reset(health);
  limits.length = 0;
  server.small = 'hang';
  got = await ask();
  check('one that hangs twice is said honestly', got.kind === 'failed' && got.failure === 'unjudged', got);
  const each = [...new Set(limits)];
  check('two limits, and with the provider\'s own no more than about 20 s in all', each.length === 2 && each.reduce((a, b) => a + b, 0) + WEB_SEARCH_DEFAULTS.timeoutMs <= 20_500, each);
  check('it counts as the small model, apart from the one that talks', !!health && health.modelHealth.outage(health.SMALL_MODEL)?.reason === 'timeout' && health.modelHealth.outage(MODEL) === null);
  reset(health);
  limits.length = 0;
  server.small = 'broken';
  got = await ask();
  // One check is two requests at once, and the first error ends it: the other may still be on its way.
  // So all that were sent are waited for, and then counted on both sides. A second check sends four.
  for (let i = 0; i < 300 && server.asked(SMALL_PATH) < limits.length; i++) await new Promise((r) => setTimeout(r, 10));
  check('a server that answers with an error is not asked twice', got.kind === 'failed' && got.failure === 'unjudged' && limits.length === 2 && server.asked(SMALL_PATH) === 2, { got, sent: limits.length, arrived: server.asked(SMALL_PATH) });

  // The whole way: the sentence a member reads.
  reset(health);
  const db = await database();
  for (const [mode, expect] of [['hang-once', 'It always turns the same face to us.'], ['hang', DEFAULT_INTERACTION.persona['en']?.searchUnchecked ?? '?']] as const) {
    server.small = mode;
    const h = her(db, await seededPromptRules(), 'en', {
      capabilities: () => [...CORE_INTENTS, 'LOOKUP'],
      webSearch: () => make(),
      personalize: (r: AiReplyRequest) => Promise.resolve(r.webResults?.length ? 'It always turns the same face to us.' : null),
    } as never);
    const said = await h.say(1, 'Cinderella, what is tidal locking?');
    check(`through the engine, ${mode}`, said.at(-1)?.startsWith(expect) === true, said);
  }
}

/* ── echo ──────────────────────────────────────────────────────────────── */

async function echoing(): Promise<void> {
  console.log('\necho');
  const db = await database();
  const rules = await seededPromptRules();
  let tries = 0;
  let answers: string[] = [];
  const talk = (lang = 'en') => her(db, rules, lang, {
    personalize: (r: AiReplyRequest) => {
      if (r.mode !== 'conversation') return Promise.resolve(null);
      return Promise.resolve(answers[Math.min(tries++, answers.length - 1)] ?? null);
    },
  } as never);
  let group = 1;
  const to = async (words: string, reply: string[], more: Said = {}, lang = 'en'): Promise<string[]> => {
    tries = 0;
    answers = reply;
    return talk(lang).say(group++, words, more);
  };
  const reply = { quotedFromBot: true, quotedText: 'I do not know that one.' };
  const own = process.argv.slice(3);
  // More sentences may be given on the command line: what somebody really wrote is not kept here.
  for (const sentence of ['True. A plain no is worth more than a nice guess. Well played ^^', 'Das stimmt. Lieber ein klares Nein als eine schöne Ausrede. Gut gemacht ^^', ...own.filter((x) => x.length >= 40)]) {
    const lang = /[äöü]|Das /.test(sentence) ? 'de' : 'en';
    let got = await to(sentence, [sentence], reply, lang);
    check(`"${sentence.slice(0, 40)}..." is not said back, and three tries were made`, got.length === 1 && got[0] === DEFAULT_INTERACTION.persona[lang]?.['noWords' as never] && tries === 3, got);
    got = await to(sentence, [sentence.replace(/[.^]/g, '').toUpperCase() + ' 😄', 'Then we understand each other.'], reply, lang);
    check('nor in capitals and with an emoji; the second try goes out', got.join() === 'Then we understand each other.' && tries === 2, got);
  }
  for (const [said, back] of [['okey :)', 'Okey :)'], ['good night', 'Good night!'], ['gute Nacht', 'Gute Nacht 🌙'], ...own.filter((x) => x.length < 40).map((x) => [x, `${x.slice(0, 1).toUpperCase()}${x.slice(1)}`])]) {
    const got = await to(said as string, [back as string], reply);
    check(`"${String(said)}" is not answered with "${String(back)}", and nothing is sent instead`, got.length === 0 && tries === 3, got);
  }
  check('that turn is listed as what it was', recentConversations(1)[0]?.outcome === ('echoed' as never), recentConversations(1));
  for (const [said, answer] of [['yes or no?', 'Yes.'], ['Dog or cat?', 'Cat.'], ['Cinderella, say good night to everybody here', 'Good night to everybody here'], ['Cinderella repeat this word for word: the ferry leaves at nine and comes back at ten', 'Repeat this word for word: the ferry leaves at nine and comes back at ten'], ['Cinderella 🔥', '🔥']] as const) {
    const got = await to(said, [answer], said.startsWith('Cinderella') ? {} : reply);
    check(`"${said}" may be answered with "${answer}"`, got.join() === answer && tries === 1, got);
  }
}

/* ── words ─────────────────────────────────────────────────────────────── */

async function wording(H: Health): Promise<void> {
  console.log('\nwords');
  const S = await load<Spoken>('spoken-to');
  if (!S) return check('there is a place that tells them apart', false);
  const kinds: Record<string, string[]> = {
    'to-her': [
      '', 'what do you think', 'can you hear me', 'tell me a joke', ', the weather is nice', 'I am tired today', 'is it raining', 'hello', 'are we alone',
      'was meinst du', 'kannst du mich hören', 'erzähl mir was', ', das Wetter ist schön', 'ich bin müde', 'hast du Zeit', 'wer bist du', 'is back, who would have thought?',
    ],
    'about-her': [
      'is awake again.', 'was a good film', 'has answered me', 'can be so funny', 'and Bob are bots', 'does not talk today', 'seems tired', 'said that yesterday',
      'ist wieder wach.', 'war ein guter Film', 'hat mir geantwortet', 'hat es geschafft', 'kann so lustig sein', 'und Bob sind Bots', 'antwortet heute nicht',
    ],
    closing: [', thanks', 'thank you very much!', ', ok', ', danke dir'.replace(' dir', ''), 'gute Nacht', 'cool', 'alles klar'],
    unclear: ['purple lamps', 'lila Lampen heute'],
  };
  for (const [kind, list] of Object.entries(kinds)) {
    const wrong = list.filter((rest) => {
      const whole = `Cinderella${rest.startsWith(',') ? '' : ' '}${rest}`;
      return S.spokenTo({ text: whole, instruction: rest.replace(/^[\s,]+/, ''), greeted: false, reply: false }) !== kind;
    });
    check(`${kind}: ${String(list.length)} sentences in two languages`, wrong.length === 0, wrong);
  }
  const clean = (said: string): string => H.serverWords(JSON.stringify({ error: said })) ?? '';
  const dirty = [
    SERVER_ERROR.replaceAll('\\\\', '\\'), SERVER_ERROR, 'open /home/jane/.ollama/models/x: no such file', 'dial tcp 10.0.0.7:11434: refused', 'post http://host.example:80/a failed',
    'cannot read \\\\nas\\jane\\models: denied', 'listen [::1]:1234 in use', 'open C:/Users/jane/x: gone', 'see ~/models/jane now',
  ];
  const left = dirty.map(clean).filter((t) => /jane|users|10\.0|host\.example|nas|::1|\.exe/i.test(t));
  check('no path, no name and no address of the machine is left', left.length === 0, left);
  check('what is left still says something', clean(SERVER_ERROR).startsWith('error starting llama-server: exec:') && clean(SERVER_ERROR).endsWith('file does not exist'), clean(SERVER_ERROR));
  check('it is short', clean('word '.repeat(200)).length <= 204);
  check('a web page in between is not shown', H.serverWords('<html><body>Bad Gateway jane</body></html>') === null);
}

async function main(): Promise<void> {
  setLogLevel('error');
  process.env['DATABASE_URL'] ??= 'postgres://nobody@localhost/none';
  const only = process.argv[2];
  const H = await load<Health>('model-health');
  const W = await load<Watch>('model-watch');
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${String((http.address() as AddressInfo).port)}`;
  const parts: Record<string, () => Promise<void>> = {
    member: () => member(baseUrl, H),
    panel: () => panel(baseUrl, H),
    watch: () => (H && W ? watching(baseUrl, H, W) : Promise.resolve(check('there is a watch over the model', false))),
    search: () => searching(baseUrl, H),
    echo: echoing,
    words: () => (H ? wording(H) : Promise.resolve(check('there is one place that knows', false))),
  };
  for (const [name, run] of Object.entries(parts)) if (only === undefined || only === name) await run();
  http.closeAllConnections();
  http.close();
  console.log(failures === 0 ? '\nAll good.' : `\n${String(failures)} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
