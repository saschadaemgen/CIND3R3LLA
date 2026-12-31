/**
 * Every step that asks, and the pictures behind the sign-in (CCB-S6-047, D-312). Offline.
 *
 *   1. THE BROWSER'S WINDOW IS GONE: no script and no page of the panel opens one, and the search
 *      that says so finds one that is planted.
 *   2. EVERY PLACE THAT ASKS, collected from the pages themselves: the question ends in a question
 *      mark, the answer names what happens and is never "OK", and every red button is one of them.
 *      Every place written in the source is on a page of this check, or it is named as missing.
 *   3. WITHOUT A SCRIPT each of them leads to a page that asks, sends nothing on, changes nothing,
 *      and leads back; the answer there carries everything the form carried.
 *   4. WITH THE SCRIPT the answer is told what became of it: done and what was said, or refused and why.
 *   5. THE PICTURES of channels and groups are given to whoever is signed in and to nobody else.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildPreviewApp } from './lib/preview-app.js';
import { crawl, previewCookie } from './lib/panel-crawl.js';
import { ALL_PAGES } from '../src/web/panel/structure.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail && !ok ? `: ${detail}` : ''}`);
}

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|js)$/.test(f) ? [p] : [];
  });
const plain = (s: string): string =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** A window of the browser's own, however it is asked for. Comments do not open one. */
const WINDOW = /(?:^|[^\w.$])(?:window\s*\.\s*)?(?:confirm|alert|prompt)\s*\(|data-confirm|hx-confirm|<dialog|showModal/;
const opens = (source: string): boolean =>
  source.split('\n').some((line) => !/^\s*(\*|\/\/|\/\*)/.test(line) && WINDOW.test(line));

interface Ask {
  page: string;
  action: string;
  ask: string;
  yes: string;
  done: string;
  value: string;
  fields: [string, string][];
}

function asksOf(page: string, body: string): { asks: Ask[]; bare: string[] } {
  const asks: Ask[] = [];
  const bare: string[] = [];
  const forms = [...body.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)].map((m) => ({ at: m.index, end: m.index + m[0].length, tag: m[1] ?? '', inner: m[2] ?? '' }));
  for (const m of body.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const tag = m[1] ?? '';
    const attr = (name: string): string | null => {
      const v = new RegExp(`\\s${name}="([^"]*)"`).exec(` ${tag}`);
      return v ? plain(v[1] ?? '') : null;
    };
    const ask = attr('data-ask');
    if (ask === null) {
      if (/\bb3\b/.test(attr('class') ?? '')) bare.push(`${page}: ${(m[2] ?? '').replace(/<[^>]*>/g, '').trim()}`);
      continue;
    }
    const own = attr('form');
    const form = forms.find((f) => (own === null ? f.at < m.index && m.index < f.end : f.tag.includes(`id="${own}"`)));
    asks.push({
      page,
      action: /action="([^"]*)"/.exec(form?.tag ?? '')?.[1] ?? '',
      ask,
      yes: attr('data-yes') ?? '',
      done: attr('data-done') ?? '',
      value: attr('value') ?? '',
      fields: [
        ...[...(form?.inner ?? '').matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"/g)].map((f): [string, string] => [f[1] ?? '', plain(f[2] ?? '')]),
        ...[...(form?.inner ?? '').matchAll(/<select name="([^"]*)"[\s\S]*?<option value="([^"]*)"/g)].map((f): [string, string] => [f[1] ?? '', f[2] ?? '']),
      ],
    });
  }
  return { asks, bare };
}

async function main(): Promise<void> {
  console.log('\n1. The browser\'s own window');
  const sources = [...files('assets'), ...files('src/web').filter((f) => !/[\\/]front[\\/]/.test(f))];
  const found = sources.filter((f) => opens(readFileSync(f, 'utf8')));
  check(`nothing of the panel opens one (${String(sources.length)} files)`, found.length === 0, found.join(', '));
  check('the search finds one that is planted', opens("  if (!window.confirm('Sure?')) return;") && opens('<button data-confirm="x">') && !opens('function confirmed(x) {'));

  const { app, db, botIds } = await buildPreviewApp(8971, true);
  const cookie = await previewCookie(app);
  const get = async (url: string, as = cookie): Promise<{ status: number; body: string; type: string }> => {
    const r = await app.inject({ url, headers: { cookie: as } });
    return { status: r.statusCode, body: r.body, type: String(r.headers['content-type'] ?? '') };
  };
  const csrf = /data-csrf="([^"]+)"/.exec((await get('/home')).body)?.[1] ?? '';
  const post = (url: string, fields: [string, string][], headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url,
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html', ...headers },
      payload: new URLSearchParams([['_csrf', csrf], ...fields.filter(([n]) => n !== '_csrf')]).toString(),
    });
  /** What is there before and after: a press that only asks must leave both alike. */
  const written = async (): Promise<string> =>
    JSON.stringify((await db.query('SELECT count(*)::int AS n, max(id)::text AS last FROM audit_log')).rows);

  // What the preview does not hold by itself, made the way the operator makes it.
  await post('/ai/profiles', [['action', 'create-profile'], ['displayName', 'Main groups'], ['slug', 'main-groups']]);
  const list = String((await db.query<{ id: unknown }>('SELECT max(id) AS id FROM cinderella_profiles')).rows[0]?.id);
  await post('/ai/profiles', [['action', 'add-group'], ['profileId', list], ['returnProfileId', list], ['simplexGroupId', '4'], ['localDisplayName', 'Desk'], ['kind', 'member']]);
  const group = String((await db.query<{ id: unknown }>('SELECT max(id) AS id FROM cinderella_groups')).rows[0]?.id);
  await post('/ai/profiles', [['action', 'set-group-authority'], ['groupId', group], ['returnProfileId', list], ['simplexMemberId', 'member-carol-000'], ['displayLabel', 'Carol'], ['role', 'member']]);

  console.log('\n2. Every place that asks');
  const start = ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href]));
  const inv = await crawl({ app, cookie, start });
  const all: Ask[] = [];
  const bare: string[] = [];
  for (const url of new Set([...start, ...inv.pages.map((p) => p.url)])) {
    const r = await get(url);
    if (r.status !== 200 || !r.type.includes('html')) continue;
    const f = asksOf(url, r.body);
    all.push(...f.asks);
    bare.push(...f.bare);
  }
  const unique = [...new Map(all.map((a) => [`${a.action} ${a.yes}`, a])).values()];
  for (const a of unique) console.log(`      ${a.page.padEnd(44)} ${a.yes.padEnd(28)} ${a.action}`);
  check('there are many', unique.length >= 18, String(unique.length));
  const poor = unique.filter((a) => !a.ask.includes('?') || !/^Yes, \w+/.test(a.yes) || /\bok\b/i.test(a.yes) || a.done === '' || a.action === '');
  check('each asks a question, and its answer names what happens', poor.length === 0, poor.map((a) => `${a.page} ${a.yes}`).join(' | '));
  check('no red button does its work unasked', bare.length === 0, bare.join(' | '));
  const inSource = new Set(files('src/web/views').flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/yes:[^\n]*?'(Yes, [^']+)'(?:[^\n]*?'(Yes, [^']+)')?/g)].flatMap((m) => [m[1], m[2]].filter((x): x is string => x !== undefined))));
  const unseen = [...inSource].filter((y) => !unique.some((a) => a.yes === y));
  // These need what a preview has not: a model in use, a running core, a mute, an app that is set up.
  const elsewhere = ['Yes, switch to fixed rules', 'Yes, fixed rules', 'Yes, delete them', 'Yes, lift it', 'Yes, apply it', 'Yes, set it up again', 'Yes, switch it off', 'Yes, remove it'];
  check('every place written in the source is on a page here, or named as one that needs more', unseen.every((y) => elsewhere.includes(y)), unseen.join('; '));
  console.log(`      only in the source: ${unseen.join('; ') || 'none'}`);

  console.log('\n3. Without a script');
  const before = await written();
  const wrong: string[] = [];
  for (const a of unique) {
    // One that depends on what is chosen is asked by its route: tried below.
    if (a.ask.includes('{')) continue;
    await get(a.page);
    const r = await post(a.action, [...a.fields, ['_ask', a.value]]);
    const said = plain(r.body.replace(/\s+/g, ' '));
    const kept = a.fields.filter(([n]) => n !== '_csrf').every(([n, v]) => said.includes(`name="${n}" value="${v}"`));
    const back = /<a class="bt b2" href="([^"]*)">Keep it<\/a>/.exec(r.body)?.[1] ?? '';
    if (r.statusCode !== 200 || !said.includes(a.yes) || !said.includes('name="confirmed" value="yes"') || !kept || plain(back) !== a.page.split('#')[0])
      wrong.push(`${a.page} ${a.yes} (${String(r.statusCode)}, back to ${back})`);
  }
  check('each is asked on a page of its own, with the whole form in it and the way back', wrong.length === 0, wrong.join(' | '));
  check('and nothing was changed by it', (await written()) === before);
  const shared = all.find((a) => a.action === '/capture/assign');
  const other = await post('/capture/assign', [...(shared?.fields ?? []).filter(([n]) => n !== 'botProfileId'), ['botProfileId', String(botIds[1])], ['_ask', shared?.value ?? '']]);
  check('giving a room to another bot is asked with both names in it', other.statusCode === 200 && /Switch recording to SupportDesk\? /.test(plain(other.body).replace(/<\/h1>\s*<p>/, ' ')) && other.body.includes('CIND3R3LLA stops recording') && (await written()) === before, String(other.statusCode));
  const strange = await post('/bridge/retention/sweep', [['_ask', '<script>x</script>?\nYes, <b>go</b>']]);
  check('what is asked is text and never markup', !strange.body.includes('<script>x') && !strange.body.includes('<b>go'));

  console.log('\n   Where the pictures stand');
  const stream = /href="(\/publishing\/streams\/[^"]+)" data-index="Demo Chat"/.exec((await get('/publishing/streams')).body)?.[1] ?? '';
  const without: string[] = [];
  for (const [url, atLeast] of [
    ['/abilities/channel-bridge', 3], ['/abilities/channel-bridge/log', 2], ['/publishing/archive/rooms', 5], ['/publishing/streams', 3],
    [stream, 6], ['/publishing/announcements', 2], ['/moderation/access', 1],
  ] as const) {
    const n = ((await get(url)).body.match(/class="face[ "]/g) ?? []).length;
    if (n < atLeast) without.push(`${url} ${String(n)}`);
  }
  check('they stand in every list of channels and groups', without.length === 0, without.join(' | '));
  check('and in the pickers', /data-letter="[^"]+"/.test((await get('/abilities/channel-bridge/log')).body) && /data-letter/.test((await get('/moderation/access')).body));

  console.log('\n4. The answer to the script');
  const mapping = all.find((a) => a.action.includes('/bridge/mappings/') && a.yes === 'Yes, forget it');
  const id = /mappings\/(\d+)/.exec(mapping?.action ?? '')?.[1] ?? '0';
  const there = async (): Promise<number> => (await db.query('SELECT 1 FROM cinderella_bridge_mappings WHERE id = $1', [Number(id)])).rows.length;
  const unasked = await post(`/bridge/mappings/${id}/delete`, [], { 'x-panel-ask': '1' });
  check('one that was not asked is refused, and says why', /not answered/.test((unasked.json() as { refused: string }).refused) && (await there()) === 1, unasked.body);
  const yes = await post(`/bridge/mappings/${id}/delete`, [['confirmed', 'yes']], { 'x-panel-ask': '1' });
  const told = yes.json() as { to: string; refused: string | null };
  check('one that was is done, and tells where the page is now', yes.statusCode === 200 && told.refused === null && told.to.startsWith('/abilities/channel-bridge?') && (await there()) === 0, yes.body);
  const again = await post(`/bridge/mappings/${id}/delete`, [['confirmed', 'yes']], { 'x-panel-ask': '1' });
  check('a second time it says why not', /no longer goes into that group/.test((again.json() as { refused: string }).refused), again.body);
  const lead = await post('/console/select-bot', [['botProfileId', String(botIds[0])], ['returnTo', '/home']]);
  check('any other form is still led to its page', lead.statusCode === 302);

  console.log('\n5. The pictures');
  const channels = (await get('/abilities/channel-bridge')).body;
  const src = /<img class="face" src="([^"]+)"/.exec(channels)?.[1] ?? '';
  const picture = await get(plain(src));
  check('a channel with a picture shows it, and one without shows its letter', picture.status === 200 && picture.type === 'image/jpeg' && /<span class="face"[^>]*>H<\/span>/.test(channels), `${src} ${String(picture.status)}`);
  const stranger = await get(plain(src), '');
  check('nobody who is not signed in gets it', stranger.status === 302 && !stranger.type.includes('image'), String(stranger.status));
  check('an address that is of no source gives nothing', (await get(`/media/source/${'0'.repeat(32)}`)).status === 404 && (await get('/media/source/link:x')).status === 404);

  await app.close();
  console.log(failures === 0 ? '\nAsking and pictures: PASSED\n' : `\nAsking and pictures: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
