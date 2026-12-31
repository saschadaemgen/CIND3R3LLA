/**
 * The living menu, the browser's time zone, and a channel post at once (CCB-S6-042, D-303, D-304).
 *
 *   1. THE PULSE: one beat for a message, however many of her bots hear it; she is at work from the
 *      first call to the model until she is done; no text and no name can get into it.
 *   2. WHAT THE MENU SAYS: every state and every line from its source, and nothing where nothing was
 *      read.
 *   3. THE REQUEST: only signed in, 401 and no redirect otherwise, and it does not lengthen the
 *      session. A page opened by a person does.
 *   4. TIMES in the browser's zone, on pages and in fields, across a change of summer time.
 *   5. THE BRIDGE: at once and once for a new pairing, existing ones as they were; two groups each
 *      hear a post once; when a post comes; "Bring it now" through the real button.
 */

import { nextTurn, NEW_PAIRING, dueBy, type BridgeMappingState } from '../src/plugins/channel-bridge/cadence.js';
import { runBridgeTick, type BridgeDeps } from '../src/plugins/channel-bridge/service.js';
import { insertBridgeMapping, insertBridgePost, listBridgeMappings } from '../src/plugins/channel-bridge/store.js';
import { setBridgeJobDeps } from '../src/queue/jobs/bridge.js';
import { Pulse, pulse } from '../src/live/pulse.js';
import { modelQueue } from '../src/interaction/model-queue.js';
import { ModelHealth, ModelSilentError } from '../src/interaction/model-health.js';
import type { AiRuntimeSnapshot } from '../src/interaction/ai-runtime.js';
import { LIVE_PATH, readLive, resetLive, type LiveSources } from '../src/web/panel/live.js';
import { fmtTime, fromField, inZone, validZone } from '../src/web/panel/clock.js';
import { rhythmWords, turnWords } from '../src/web/panel/bridge-words.js';
import { status } from '../src/web/status.js';
import { buildPreviewApp } from './lib/preview-app.js';
import { previewCookie } from './lib/panel-crawl.js';
import { all, first, parse, text } from './lib/mini-dom.js';
import { tempDir } from './lib/temp.js';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { answerOf } from './lib/admin-form.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

async function main(): Promise<void> {
  console.log('\n1. The pulse');
  {
    let t = 1_000_000;
    const p = new Pulse(() => t);
    p.arrived(4, 'wire-1');
    p.arrived(5, 'wire-1');
    p.arrived(4, 'wire-2');
    p.arrived(4, null);
    check('one beat for a message, though two of her bots hear it', p.since(0).beats.length === 3);
    let during: number | null | undefined;
    const done = p.handling(4, async () => {
      check('hearing a message is not work', p.since(0).spans.length === 0);
      p.modelCalled();
      t += 500;
      p.modelCalled();
      during = p.since(0).spans[0]?.to;
      await Promise.resolve();
      p.sent(4);
      t += 100;
    });
    await done;
    const { spans, beats } = p.since(0);
    check('she is at work from the first call to the model until she is done', during === null && spans.length === 1 && spans[0]?.to === t && spans[0].groupId === 4);
    check('the answer is a beat of its own', beats.at(-1)?.kind === 'out');
    await p.handling(4, () => Promise.reject(new Error('x'))).catch(() => undefined);
    await p.handling(9, () => { p.modelCalled(); return Promise.reject(new Error('x')); }).catch(() => undefined);
    check('a fault ends the work too', p.since(0).spans.every((x) => x.to !== null));
    p.modelCalled();
    check('a call outside a message is nobody\'s work', p.since(0).spans.length === 2);
    t += 61_000;
    check('after a minute nothing is left', p.since(0).beats.length === 0 && p.since(0).spans.length === 0);
  }

  const state = tempDir('cinderella-live-');
  const backupFile = join(state, 'backup.json');
  process.env['BACKUP_STATUS_PATH'] = backupFile;
  const { app, db, botIds } = await buildPreviewApp(0, true);
  await app.ready();
  const cookie = await previewCookie(app);
  const bot = botIds[0];

  console.log('\n2. What the menu says');
  const NOW = Date.parse('2026-12-27T21:00:00Z');
  const model = (over: Partial<AiRuntimeSnapshot>): AiRuntimeSnapshot =>
    ({ enabled: true, baseUrl: 'http://127.0.0.1:9', routing: { replyModel: 'qwen3:14b', intentModel: 'qwen3:8b' }, inUse: { enabled: over.enabled ?? true, routing: over.routing ?? { replyModel: 'qwen3:14b', intentModel: 'qwen3:8b' } }, ...over }) as unknown as AiRuntimeSnapshot;
  let clock = NOW;
  const health = new ModelHealth(() => clock);
  const silent = new ModelSilentError('x', 'timeout');
  const src = (ai: AiRuntimeSnapshot, over: Partial<LiveSources> = {}): LiveSources => ({
    mediaRoot: state,
    backupStatusPath: backupFile,
    now: () => clock,
    ai: () => ai,
    health,
    statfsImpl: (() => Promise.resolve({ blocks: 100, bavail: 40, bsize: 2 * 1024 ** 3 })) as unknown as LiveSources['statfsImpl'],
    ...over,
  });
  const at = (s: LiveSources) => inZone('Europe/Berlin', () => readLive(s));
  const line = (l: Awaited<ReturnType<typeof at>>, id: string) => l.lines.find((x) => x.id === id);
  status.botStateAt = NOW - 3_600_000;
  status.botState = 'starting';
  check('starting is said, and is no trouble yet', (await at(src(model({})))).state.word === 'Starting');
  check('no line for SimpleX before the core has said its version', line(await at(src(model({}))), 'simplex') === undefined);
  status.botRunning([]);
  status.botStateAt = NOW - 3_600_000;
  status.simplex.version = '7.2.0.0';
  resetLive();
  let l = await at(src(model({})));
  check('awake, and since when, in the browser\'s time', l.state.word === 'Awake' && l.state.more === 'since 21:00' && !l.state.trouble, l.state.more);
  check('SimpleX with its version; whether she is connected is not claimed before the core said so', line(l, 'simplex')?.name === 'SimpleX 7.2.0.0' && line(l, 'simplex')?.value === 'running');
  status.simplex.servers.set('one', true).set('two', false);
  check('connected while one server is', line(await at(src(model({}))), 'simplex')?.value === 'connected');
  status.simplex.servers.set('one', false);
  l = await at(src(model({})));
  check('not connected once none is, and that is trouble', line(l, 'simplex')?.value === 'not connected' && line(l, 'simplex')?.trouble === true);
  check('the model with its name, and no answer yet', line(l, 'model')?.name === 'qwen3:14b' && line(l, 'model')?.value === 'no answer yet');
  const call = modelQueue.start(null);
  l = await at(src(model({})));
  check('while it works it says so, with a bar', line(l, 'model')?.value === 'working' && line(l, 'model')?.busy === true);
  modelQueue.finish(call, true, 20);
  check('then how long the answer took', /^last answer \d+ ms$/.test(line(await at(src(model({}))), 'model')?.value ?? ''), line(await at(src(model({}))), 'model')?.value);
  check('fixed rules are said as what they are', line(await at(src(model({ enabled: false }))), 'model')?.value === 'off, fixed rules');
  resetLive();
  const iso = (ms: number): string => new Date(ms).toISOString();
  health.failed('qwen3:14b', silent);
  l = await at(src(model({})));
  check('a call that ran out of time counts at once: trouble, and since when', l.state.word === 'Model not answering' && l.state.trouble && l.state.more === 'since 22:00' && line(l, 'model')?.value === 'not answering since 22:00' && line(l, 'model')?.trouble === true, l.state.more);
  clock += 60_000;
  health.failed('qwen3:14b', silent);
  check('a second one leaves the time where it began', (await at(src(model({})))).state.more === 'since 22:00');
  check('it is nothing for fixed rules', (await at(src(model({ enabled: false })))).state.word === 'Awake');
  health.answered('qwen3:14b');
  check('an answer ends it', (await at(src(model({})))).state.word === 'Awake');
  health.failed('qwen3:8b', silent);
  check('the model that sorts counts as well', (await at(src(model({})))).state.more === 'since 22:01');
  health.answered('qwen3:8b');
  health.failed('small', silent);
  check('the small one that checks search results does not: she can talk', (await at(src(model({})))).state.word === 'Awake');
  l = await at(src(model({})));
  check('the disk: free space, and a bar for what is used', line(l, 'disk')?.value === '80 GB free' && line(l, 'disk')?.share === 0.6 && !line(l, 'disk')?.trouble, line(l, 'disk')?.value);
  resetLive();
  const tight = src(model({}), { statfsImpl: (() => Promise.resolve({ blocks: 1000, bavail: 10, bsize: 1024 ** 2 })) as unknown as LiveSources['statfsImpl'] });
  check('almost full is trouble', line(await at(tight), 'disk')?.trouble === true && (line(await at(tight), 'disk')?.value ?? '').startsWith('almost full'));
  resetLive();
  check('a disk that cannot be read has no line', line(await at(src(model({}), { statfsImpl: (() => Promise.reject(new Error('x'))) as unknown as LiveSources['statfsImpl'] })), 'disk') === undefined);
  check('a backup that never ran', line(await at(src(model({}))), 'backup')?.value === 'never ran');
  const run = (result: string, hoursAgo: number): void => writeFileSync(backupFile, JSON.stringify({ stamp: '', finishedAt: iso(clock - hoursAgo * 3_600_000), result, exitCode: result === 'ok' ? 0 : 2, stage: 'dump', backupDir: '', retain: 7, archives: [], warnings: [] }));
  for (const [result, hours, say, bad] of [['ok', 2, '20:01, worked', false], ['failed', 2, '20:01, it failed', true], ['ok', 50, '2026-12-25 20:01, run missing', true]] as const) {
    run(result, hours);
    resetLive();
    const b = line(await at(src(model({}))), 'backup');
    check(`a backup: ${say}`, b?.value === say && b.trouble === bad, b?.value);
  }
  pulse.arrived(4, 'x1');
  // Held until it was looked at: with a time of its own, a busy machine was late and found her awake.
  let handled = (): void => undefined;
  const answering = pulse.handling(4, () => { pulse.modelCalled(); return new Promise<void>((r) => { handled = r; }); });
  l = await inZone('UTC', () => readLive({ ...src(model({})), now: () => Date.now() }));
  check('answering, and in which group by its name', l.state.word === 'Answering' && l.state.more === 'in Cyb3rD3sk', l.state.more);
  handled();
  await answering;
  const sent = JSON.stringify(l);
  check('what goes out holds moments and kinds, no number of a group and no member', l.beats.length > 0 && !/groupId|member|text|x1/i.test(sent) && Object.keys(l.beats[0] ?? {}).sort().join() === 'at,kind');
  status.botFailed('the core did not start');
  l = await at(src(model({})));
  check('not running comes before everything else', l.state.word === 'Not running' && l.state.trouble);
  status.botRunning([]);
  check('every line leads to a page', (await Promise.all(l.lines.map(async (x) => (await app.inject({ url: x.href.split('#')[0] as string, headers: { cookie } })).statusCode))).every((c) => c === 200));

  console.log('\n3. The request');
  const seen = async (): Promise<number> => new Date((await db.query<{ t: string }>('SELECT max(last_seen_at) AS t FROM admin_sessions')).rows[0]?.t ?? 0).getTime();
  await db.query(`UPDATE admin_sessions SET last_seen_at = now() - interval '5 minutes'`);
  const before = await seen();
  const live = await app.inject({ url: LIVE_PATH, headers: { cookie } });
  check('it answers', live.statusCode === 200 && (JSON.parse(live.body) as { state: unknown }).state !== undefined && String(live.headers['cache-control']).includes('no-store'));
  check('and leaves the session as old as it was', (await seen()) === before);
  await app.inject({ url: '/home', headers: { cookie } });
  check('a page opened by a person makes it new', (await seen()) > before);
  const anon = await app.inject({ url: LIVE_PATH });
  check('nobody else is answered, and is told so in a way the page understands', anon.statusCode === 401 && !anon.body.includes('beats'));
  await db.query(`UPDATE admin_sessions SET last_seen_at = now() - interval '400 days'`);
  check('a session that has run out is not brought back by it', (await app.inject({ url: LIVE_PATH, headers: { cookie } })).statusCode === 401);
  const again = await previewCookie(app);
  const page = await app.inject({ url: '/home', headers: { cookie: again } });
  check('the page arrives with the values in it', /data-live-word>Awake</.test(page.body) && (page.body.match(/data-live-line=/g) ?? []).length >= 3 && !page.body.includes('cinderella-live'));

  console.log('\n4. Times');
  const winter = '2026-12-27T21:30:00Z';
  const summer = '2026-07-01T21:30:00Z';
  check('in the browser\'s zone, and saying which', inZone('Europe/Berlin', () => fmtTime(winter)) === '2026-12-27 22:30 CET' && inZone('Europe/Berlin', () => fmtTime(summer)) === '2026-07-01 23:30 CEST');
  check('west of it the day before', inZone('America/New_York', () => fmtTime('2026-12-28T02:00:00Z')).startsWith('2026-12-27 21:00'));
  check('UTC for a browser that names none, or nonsense', [undefined, '', 'Mars/Base', 'x'.repeat(200), '../etc', '<script>'].every((z) => inZone(z, () => fmtTime(winter)) === '2026-12-27 21:30 UTC') && validZone('Europe/Berlin') === 'Europe/Berlin');
  check('a date field means that zone, on both sides of summer time', inZone('Europe/Berlin', () => fromField('2026-12-27T22:30')?.toISOString()) === '2026-12-27T21:30:00.000Z' && inZone('Europe/Berlin', () => fromField('2026-07-01T23:30')?.toISOString()) === '2026-07-01T21:30:00.000Z');
  check('and what is no date is none', fromField('2026-02-30T10:00') === null && fromField('x') === null);
  const zoned = async (url: string): Promise<string> => (await app.inject({ url, headers: { cookie: `${again}; panel_zone=Europe/Berlin` } })).body;
  const { ALL_PAGES } = await import('../src/web/panel/structure.js');
  const utc: string[] = [];
  let local = 0;
  for (const href of ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href]))) {
    // The name of a zone in a list to choose from is no time.
    const main = first(parse((await zoned(href)).replace(/<option[\s\S]*?<\/option>/g, '')).root, (e) => e.tag === 'main');
    const says = main ? text(main) : '';
    local += (says.match(/\d\d:\d\d(:\d\d)? CES?T/g) ?? []).length;
    const m = /\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d)?(\.\d+)?(Z| UTC)|\bUTC\b/.exec(says);
    if (m) utc.push(`${href}: ${m[0]}`);
  }
  check(`no page says a time in UTC any more, and ${String(local)} times are local`, utc.length === 0 && local > 40, utc.slice(0, 6).join(' | '));
  const found = async (since: string): Promise<number> => Number(/(\d+) messages?, page/.exec(text(parse(await zoned(`/publishing/archive?since=${since}`)).root))?.[1] ?? 0);
  // Alice's post of 12:00 UTC on 15 July is 14:00 in Berlin.
  check('the filter of the archive counts in the same zone', (await found('2026-07-15T14:00')) === (await found('2026-07-15T14:01')) + 1, `${String(await found('2026-07-15T14:00'))} / ${String(await found('2026-07-15T14:01'))}`);

  console.log('\n5. The bridge');
  const old: BridgeMappingState = { intervalMinutes: 60, messageCount: 30, maxAgeHours: 24, maxRepeats: 3, lastSentAt: new Date(NOW - 40 * 60_000), createdAt: new Date(0) };
  check('a group switched on anew: at once, and once', NEW_PAIRING.intervalMinutes === 0 && NEW_PAIRING.messageCount === null && NEW_PAIRING.maxRepeats === 1);
  check('at once is due at every look', dueBy({ ...NEW_PAIRING, lastSentAt: new Date(NOW), createdAt: new Date(NOW) }, new Date(NOW), 0) === 'interval');
  inZone('Europe/Berlin', () => {
    const say = (m: BridgeMappingState, messages: number): string => turnWords(nextTurn(m, new Date(NOW), messages), new Date(NOW));
    check('when: by the clock, or after so many messages', say(old, 18) === 'in about 20 minutes, at 22:20 CET, or after 12 more messages from members', say(old, 18));
    check('when: messages alone', say({ ...old, intervalMinutes: null }, 29) === 'after 1 more message from members');
    check('when: at once', say({ ...old, ...NEW_PAIRING }, 0) === 'at the next look, within about a minute');
  });
  check('the rhythm in words', rhythmWords(NEW_PAIRING) === 'at once, within about a minute, and each post once' && rhythmWords(old) === 'every 60 minutes or after 30 messages from members, whichever comes first, and each post up to 3 times');

  const text4: string[] = [];
  let item = 50_000;
  const sentTo: { group: number; text: string }[] = [];
  const deps: BridgeDeps = {
    db,
    port: () => ({
      sendText: (group: number, words: string) => {
        sentTo.push({ group, text: words });
        text4.push(words);
        return Promise.resolve({ itemId: ++item, sharedMsgId: `sent-${String(item)}`, raw: null });
      },
      sendFile: (group: number, _path: string, words: string) => {
        sentTo.push({ group, text: words });
        return Promise.resolve({ itemId: ++item, sharedMsgId: `sent-${String(item)}`, raw: null });
      },
    }) as unknown as ReturnType<BridgeDeps['port']>,
    isEnabledFor: () => true,
    linesFor: () => ({ lang: 'en', attributionFor: (n) => `From ${n}`, remainderLine: (_n, k) => `and ${String(k)} more` }),
    storeMedia: null,
    maxFileBytes: () => 1000,
    mediaRetention: () => ({ enabled: false, days: 30 }),
    mediaRoot: null,
  };
  const csrf = /data-csrf="([^"]+)"/.exec((await app.inject({ url: '/home', headers: { cookie: again } })).body)?.[1] ?? '';
  const post = async (url: string, fields: Record<string, string>): Promise<string> =>
    answerOf(again, (await app.inject({ method: 'POST', url, headers: { cookie: again, 'x-csrf-token': csrf, 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams(fields).toString() })).headers['location']);
  const existing = (await listBridgeMappings(db))[0];
  check('what was set before keeps its values', existing?.intervalMinutes === 60 && existing.maxRepeats === 3, JSON.stringify(existing));
  const made = await post('/bridge/switch', { botProfileId: String(bot), sourceGroupId: '902', destGroupId: '6', on: 'on', older: 'leave' });
  const fresh = (await listBridgeMappings(db)).find((m) => m.sourceGroupId === 902);
  check('the switch makes one that goes in at once', made.includes('saved=1') && fresh?.intervalMinutes === 0 && fresh.messageCount === null && fresh.maxRepeats === 1, made);
  const second = await insertBridgeMapping(db, { botProfileId: bot, sourceGroupId: 902, destGroupId: 4, ...NEW_PAIRING });
  await db.query(`UPDATE cinderella_bridge_posts SET resolution = 'completed', resolved_at = now() WHERE resolution IS NULL`);
  const p1 = await insertBridgePost(db, { botProfileId: bot, sourceGroupId: 902, sharedMsgId: 'live-1', itemId: 9101, text: 'The ferry runs again.', postedAt: new Date() });
  const show = async (): Promise<string> => text(first(parse(await zoned(`/abilities/channel-bridge?bot=${String(bot)}`)).root, (e) => e.attrs['id'] === 'channel-902') as never);
  check('the page says when it comes, for each group', ((await show()).match(/Into [^:]+: at the next look, within about a minute/g) ?? []).length === 2 && ((await show()).match(/1 post waits for this group and goes in at the next look/g) ?? []).length === 2, (await show()).slice(-220));
  await runBridgeTick(deps);
  check('two groups each hear it once', sentTo.map((x) => x.group).sort().join() === '4,6', JSON.stringify(sentTo));
  await runBridgeTick(deps);
  const after = (await db.query<{ resolution: string | null }>('SELECT resolution FROM cinderella_bridge_posts WHERE id = $1', [p1.id])).rows[0]?.resolution;
  check('and no more than once', sentTo.length === 2 && after === 'completed', String(after));

  await post(`/bridge/mappings/${String(second)}/cadence`, { when: 'rhythm', intervalMinutes: '60', messageCount: '', maxAgeHours: '24', maxRepeats: '2' });
  await post('/bridge/switch', { botProfileId: String(bot), sourceGroupId: '902', destGroupId: '6' });
  const p2 = await insertBridgePost(db, { botProfileId: bot, sourceGroupId: 902, sharedMsgId: 'live-2', itemId: 9102, text: 'The market moves.', postedAt: new Date() });
  await insertBridgePost(db, { botProfileId: bot, sourceGroupId: 902, sharedMsgId: 'live-3', itemId: 9103, text: 'The well is open.', postedAt: new Date() });
  const said = await show();
  check('a rhythm says its time, in the browser\'s zone', /in about (59|60) minutes, at \d\d:\d\d CES?T/.test(said), said.slice(-300));
  check('a group that is off says so, and keeps its rhythm', /Its posts do not go here/.test(said) && /Switched off\. With the switch it comes back as it was/.test(said));
  sentTo.length = 0;
  await runBridgeTick(deps);
  check('nothing goes before its turn', sentTo.length === 0);
  setBridgeJobDeps(null);
  check('"Bring it now" while she is not running says so', /She is not running/.test(await post(`/bridge/mappings/${String(second)}/now`, { postId: String(p2.id) })));
  setBridgeJobDeps(() => deps);
  const root = parse(await zoned(`/abilities/channel-bridge?bot=${String(bot)}`)).root;
  const buttons = all(root, (e) => (e.tag === 'form' && e.attrs['action'] === `/bridge/mappings/${String(second)}/now`) || e.attrs['formaction'] === `/bridge/mappings/${String(second)}/now`);
  check('it stands beside each waiting post and once in the group\'s own row', buttons.length === 3, String(buttons.length));
  const brought = await post(`/bridge/mappings/${String(second)}/now`, { postId: String(p2.id) });
  check('one post is brought, alone', /Brought/.test(brought) && sentTo.length === 1 && sentTo[0]?.text.startsWith('The market moves.') === true && !sentTo[0].text.includes('well'), JSON.stringify(sentTo));
  await post(`/bridge/mappings/${String(second)}/now`, {});
  check('and for a group everything that waits', sentTo.length === 2 && sentTo[1]?.text.includes('The well is open.') === true, sentTo[1]?.text);
  check('a group that is off is refused', /switched off/.test(await post(`/bridge/mappings/${String(fresh?.id)}/now`, {})));
  sentTo.length = 0;
  await Promise.all([post(`/bridge/mappings/${String(second)}/now`, {}), post(`/bridge/mappings/${String(second)}/now`, {}), post(`/bridge/mappings/${String(second)}/now`, {})]);
  check('pressed three times at once it is brought once', sentTo.length === 1, String(sentTo.length));
  const stream = (await db.query<{ id: string }>(`SELECT id FROM embed_instances ORDER BY created_at`)).rows;
  const offers = await Promise.all(stream.map(async (s) => text(parse(await zoned(`/publishing/streams/${s.id}`)).root)));
  check('no page promises an hour for a group switched on anew', offers.every((o) => !/every\s+60 minutes or 30 messages/.test(o)));

  await app.close();
  console.log(failures === 0 ? '\nLive menu, times and bridge: PASSED\n' : `\nLive menu, times and bridge: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
