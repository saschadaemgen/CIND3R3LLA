/**
 * Every page of the Admin Panel renews itself (CCB-S6-079, D-366), without a browser.
 *
 *   1. EVERY PAGE that says something which changes by itself carries what renews it. The rule is asked of
 *      what stands on the page and not of its code, so a page that is added later is found as well. Taken
 *      away from a page, this turns red.
 *   2. THE QUESTION a page asks by itself: nothing where nothing changed, the page where it did, no longer
 *      session, no page of the sign-in, the bot the page shows and not the one another tab went on to.
 *   3. WHAT CHANGES on its own is told: a proposal, a request, a report, a name that waited, a document,
 *      a bot that starts, a backup.
 *   4. AT WORK: what is marked so, and nothing that asks for the page in a way of its own.
 *
 * That only what changed moves, that typing stays and a hidden tab rests: `verify:renews-browser`.
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { previewCookie } from './lib/panel-crawl.js';
import { all, first, parse, text } from './lib/mini-dom.js';
import { tempDir } from './lib/temp.js';
import { createReport } from '../src/db/reports.js';
import { proposeOwnName } from '../src/db/name-proposals.js';
import { ALL_PAGES } from '../src/web/panel/structure.js';
import { BOT_HEADER, CHANGES_BY_ITSELF, RENEW_HEADER, standsStill } from '../src/web/panel/renew.js';
import { status } from '../src/web/status.js';

let failures = 0;
function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++;
  const said = typeof detail === 'string' ? detail : JSON.stringify(detail);
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && said ? `: ${said.slice(0, 900)}` : ''}`);
}

const folder = tempDir('cinderella-renews-');
process.env['BACKUP_STATUS_PATH'] = join(folder, 'backup-status.json');
process.env['BACKUP_REQUEST_PATH'] = join(folder, 'backup-request');
const { buildPreviewApp } = await import('./lib/preview-app.js');
const { app, db, botIds } = await buildPreviewApp(0, true);
await app.ready();
const cookie = await previewCookie(app);
const get = (url: string, more: Record<string, string> = {}) => app.inject({ url, headers: { cookie, accept: 'text/html', ...more } });
const markOn = (body: string): string => /data-page-layer data-renew="([^"]*)"/u.exec(body)?.[1] ?? '';
const again = (url: string, body: string, more: Record<string, string> = {}) => get(url, { [RENEW_HEADER]: markOn(body), ...more });
/** What the page itself says, without the line above every page. */
const own = (body: string): string => mainOf(body.replace(/<div class="nts[^]*?<\/div>/u, ''));
const mainOf = (body: string): string => { const m = first(parse(body).root, (e) => e.tag === 'main'); return m ? text(m).replace(/\s+/gu, ' ') : ''; };

console.log('\n1. Every page');
const addresses = new Set(ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href])));
// And every page that is reached from one of them: an entry, a stream, a document, a law.
for (const at of [...addresses]) {
  const seen = new Set<string>();
  for (const [, href = ''] of (await get(at)).body.matchAll(/href="(\/[^"#]+)/gu)) {
    const url = href.replace(/&amp;/gu, '&');
    const shape = url.replace(/\d+|[0-9a-f-]{20,}/gu, 'N');
    if (/^\/(?:assets|embed|en|media|login|logout|face|faces|search)(?:\/|\?|$)/u.test(url) || seen.has(shape)) continue;
    seen.add(shape);
    addresses.add(url);
  }
}
const still: string[] = [];
const changing: string[] = [];
const restless: string[] = [];
const pages: { url: string; body: string }[] = [];
for (const url of addresses) {
  const r = await get(url);
  if (r.statusCode !== 200 || !String(r.headers['content-type']).startsWith('text/html')) continue;
  pages.push({ url, body: r.body });
  const says = CHANGES_BY_ITSELF.exec(own(r.body))?.[0];
  if (says !== undefined) changing.push(url);
  const why = standsStill(r.body);
  // The steps of a new bot are filled in by whoever sits there, and nothing of it changes by itself.
  if (why !== null && !(r.body.includes('data-setup-form') && url.includes('new=1'))) still.push(`${url}: ${why}`);
  const second = await again(url, r.body);
  if (second.statusCode !== 204) restless.push(`${url} (${String(second.statusCode)})`);
  else if (second.body !== '') restless.push(`${url} said something`);
}
check(`every page renews itself (${String(pages.length)} pages, ${String(changing.length)} with a word of a state that changes)`, pages.length > 60 && changing.length > 15 && still.length === 0, still);
check('and is silent where nothing changed', restless.length === 0, restless);
const sample = pages.find((p) => p.url === '/abilities/public-names')?.body ?? '';
check('CONTROL: without its mark or its script a page is found', standsStill(sample) === null && standsStill(sample.replace(/ data-renew="[^"]*"/u, '')) !== null && standsStill(sample.replace('/assets/panel-renew.js', '')) !== null && CHANGES_BY_ITSELF.test(mainOf(sample)));
// A decision is no setting: its button is there before anything is changed (also in `verify:panel`, which does not
// open a single entry).
const hidden = pages.flatMap(({ url, body }) => all(parse(body).root, (e) => e.tag === 'form' && 'data-save' in e.attrs).filter((f) => !all(f, (e) => e.tag === 'button').some((b) => /^(?:Save|Set)(?!\p{L})/u.test(text(b).trim()))).map(() => url));
check('and none hides the button of a decision in the save bar', hidden.length === 0 && pages.some((p) => p.url.includes('?proposal=')) && pages.some((p) => p.url.includes('?entry=')), hidden);

console.log('\n2. The question');
const AT = '/abilities/public-names';
let page = (await get(AT)).body;
const seen = async (): Promise<number> => new Date((await db.query<{ at: string }>('SELECT max(last_seen_at) AS at FROM admin_sessions')).rows[0]?.at ?? 0).getTime();
await db.query("UPDATE admin_sessions SET last_seen_at = now() - interval '5 minutes'");
const before = await seen();
await again(AT, page);
check('it does not lengthen the session', (await seen()) === before, [before, await seen()]);
await get(AT);
check('CONTROL: a page somebody opens does', (await seen()) > before);
let r = await app.inject({ url: AT, headers: { accept: 'text/html', [RENEW_HEADER]: markOn(page) } });
check('signed out it is told so, and gets no page to sign in', r.statusCode === 401 && !r.body.includes('<form'), r.body.slice(0, 300));
r = await again(AT, page);
check('nothing changed: an answer without a word', r.statusCode === 204 && r.body === '' && r.headers['content-type'] === undefined, r.headers);
check('it widens no policy', !/unsafe|https?:|\*/u.test(/connect-src[^;]*/u.exec(String((await get(AT)).headers['content-security-policy']))?.[0] ?? ''), (await get(AT)).headers['content-security-policy']);
const [one = 0, two = 0] = botIds;
const VOICE = '/character/personality';
await app.inject({ method: 'POST', url: '/console/select-bot', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams({ _csrf: /data-csrf="([^"]+)"/u.exec(page)?.[1] ?? '', botProfileId: String(one), returnTo: VOICE }).toString() });
page = (await get(VOICE)).body;
check('the page says which bot it shows', page.includes(`data-bot="${String(one)}"`));
await app.inject({ method: 'POST', url: '/console/select-bot', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams({ _csrf: /data-csrf="([^"]+)"/u.exec(page)?.[1] ?? '', botProfileId: String(two), returnTo: VOICE }).toString() });
check('another tab went on to another bot: this one keeps its own', (await again(VOICE, page, { [BOT_HEADER]: String(one) })).statusCode === 204);
check('CONTROL: without saying which, it would have become the other one', (await again(VOICE, page)).body.includes(`data-bot="${String(two)}"`));
check('and the other tab keeps its own as well', (await get(VOICE)).body.includes(`data-bot="${String(two)}"`));

console.log('\n3. What changes by itself is told');
async function tells(what: string, url: string, change: () => Promise<unknown>, says: RegExp): Promise<void> {
  const was = (await get(url)).body;
  await change();
  const now = await again(url, was);
  check(what, now.statusCode === 200 && says.test(mainOf(now.body)) && !says.test(mainOf(was)), [now.statusCode, mainOf(now.body).slice(0, 400)]);
}
const propose = (name: string) => () => proposeOwnName(db, { botProfileId: 1, groupId: 4, groupName: 'Harbour Lights', memberId: `m-${name}`, displayName: name }, 'weaver');
await tells('a proposed name, on Home', '/home', propose('Anselm Quay'), /Anselm Quay wants to be on the list of public names, as: weaver/u);
await tells('a proposed name, on its page', AT, propose('Berit Loom'), /Berit Loom wants to be on the list/u);
await tells('a name that waited is in use', AT, () => db.query("UPDATE cinderella_public_name_carriers SET told_at = now(), told_how = 'operator', failed_at = NULL"), /carries it and knows about it/u);
await tells('a report, above every page', '/abilities/music', async () => createReport(db, { messageId: Number((await db.query<{ id: string }>('SELECT id FROM published_messages WHERE id NOT IN (SELECT message_id FROM reports WHERE message_id IS NOT NULL) LIMIT 1')).rows[0]?.id), reason: 'spam', note: '', reporterHash: 'x', reporterSource: null } as never), /[2-9] reports awaiting review/u);
status.botState = 'starting';
await tells('a bot that started', '/home', () => { status.botState = 'running'; return Promise.resolve(); }, /about itself\. running/u);
await tells('a backup that was asked for', '/system/backups', () => { writeFileSync(join(folder, 'backup-request'), `requested-at=${new Date().toISOString()}\nrequested-by=check\n`); return Promise.resolve(); }, /Waiting for the host to pick it up/u);

console.log('\n4. At work');
check('what is at work is marked, so that it is looked at more often', (await get('/system/backups')).body.includes('data-soon'));
const scripts = readdirSync('assets').filter((f) => /\.js$/u.test(f) && !['panel-renew.js', 'panel-live.js', 'htmx.min.js'].includes(f)).filter((f) => /setInterval\(|hx-trigger/u.test(readFileSync(join('assets', f), 'utf8')));
const views = readdirSync('src/web/views').filter((f) => /hx-trigger|[Rr]eload this page|(?:[Ll]oad|[Oo]pen) this page again/u.test(readFileSync(join('src/web/views', f), 'utf8')));
check('no page asks for itself in a way of its own, and none tells somebody to load it again', scripts.length === 0 && views.length === 0, [scripts, views]);
const script = readFileSync('assets/panel-renew.js', 'utf8');
const every = Number(/EVERY = (\d+)/u.exec(script)?.[1]);
const soon = Number(/SOON = (\d+)/u.exec(script)?.[1]);
check(`an open page asks ${String(60_000 / every)} times a minute, and ${String(60_000 / soon)} times while something is at work`, 60_000 / every <= 4 && 60_000 / soon <= 12);

await app.close();
console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
