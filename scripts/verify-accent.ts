/**
 * The panel's accent colour and the groups a person chooses from (CCB-S6-042, D-302).
 *
 *   1. THE RULE. What is readable is accepted, what is not or looks like a warning is refused with
 *      a sentence; and `#rrggbb` is all that ever passes.
 *   2. THE SETTING, through the real form: kept, read back after a restart, audited, refused.
 *   3. HOW IT REACHES A PAGE: a stylesheet of this origin in the head, the policy byte for byte the
 *      one of before, the sign-in page included, and no public page touched.
 *   4. THE GROUPS: what she is in first and by name, what she left apart and not to be chosen, two
 *      of one name told apart, and the same refused when it is sent anyway.
 *
 * Every refusal stands beside something that is accepted. The look and the motion are
 * `verify:accent-browser`.
 */

import { ACCENT_PRESETS, DEFAULT_ACCENT, accentCss, accentHref, accentRefusal, parseAccent } from '../src/web/panel/accent.js';
import { groupSelectOptions, groupsOf, refuseLeftGroup } from '../src/web/panel/groups.js';
import { captureRoomState, resetCaptureRooms } from '../src/capture/room-service.js';
import { SettingsService } from '../src/settings/service.js';
import { DEFAULT_CSP } from '../src/security/settings.js';
import { buildPreviewApp } from './lib/preview-app.js';
import { previewCookie } from './lib/panel-crawl.js';
import { all, first, hasClass, parse, text, type El } from './lib/mini-dom.js';
import { answerOf } from './lib/admin-form.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}

async function main(): Promise<void> {
  console.log('\n1. The rule');
  for (const p of ACCENT_PRESETS) check(`${p.label} ${p.value} is accepted`, accentRefusal(p.value) === null, accentRefusal(p.value) ?? '');
  check('the default is the first of them, the magenta of the two 3s', DEFAULT_ACCENT === '#EB4C8C' && ACCENT_PRESETS[0]?.value === DEFAULT_ACCENT);
  for (const dark of ['#000000', '#1A1A1A', '#8B0000', '#0000FF', '#B0306A']) check(`${dark} is too dark`, /too dark/.test(accentRefusal(dark) ?? ''));
  for (const amber of ['#F2A23A', '#F2C88A', '#FFA500', '#FFD700', '#FF8C1A', '#FFE066']) check(`${amber} looks like a warning`, /amber/.test(accentRefusal(amber) ?? ''));
  for (const fine of ['#FF7A7A', '#7FE0A0', '#C0C0C0', '#9AE6FF', '#FF9EC7', '#B8E986']) check(`${fine} is a colour of one's own`, accentRefusal(fine) === null, accentRefusal(fine) ?? '');
  const hostile = ['', 'red', '#fff', '#12345', '#1234567', 'EB4C8C', '#EB4C8C;}', '#EB4C8C}body{display:none', '#GGGGGG', ' #EB4C8C', '#EB4C8C\n', 'url(x)', null, 7, ['#EB4C8C']];
  check('nothing but #rrggbb passes', hostile.every((v) => parseAccent(v) === null) && parseAccent('#eb4c8c') === '#EB4C8C');
  check('nor into the stylesheet', accentCss('eb4c8c') === ':root{--ac:#EB4C8C}' && ['', 'eb4c8', 'eb4c8c}', '../../x'].every((v) => accentCss(v) === null));

  const { app, db, botIds } = await buildPreviewApp(0, true);
  await app.ready();
  const cookie = await previewCookie(app);
  const get = (url: string, signedIn = true) => app.inject({ url, headers: signedIn ? { cookie } : {} });
  const csrf = /data-csrf="([^"]+)"/.exec((await get('/system/settings')).body)?.[1] ?? '';
  const post = (url: string, fields: Record<string, string>) =>
    app.inject({ method: 'POST', url, headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams(fields).toString() });
  const linked = async (url: string, signedIn = true): Promise<string> => /href="(\/assets\/accent[^"]*)"/.exec((await get(url, signedIn)).body)?.[1] ?? 'none';

  console.log('\n2. The setting');
  check('a panel nobody has touched is magenta', (await linked('/home')) === '/assets/accent-eb4c8c.css');
  const saved = async (fields: Record<string, string>): Promise<string> => answerOf(cookie, (await post('/settings', fields)).headers['location'] ?? '');
  check('a preset is kept', (await saved({ panelAccent: '#45BDD1' })).includes('saved=1') && (await linked('/home')) === '/assets/accent-45bdd1.css');
  check('one of my own is kept, however it is written', (await saved({ panelAccent: 'own', panelAccentOwn: ' #7fe0a0 ' })).includes('saved=1') && (await linked('/home')) === '/assets/accent-7fe0a0.css');
  check('a preset ignores what stands in the field of my own', (await saved({ panelAccent: '#A78BFA', panelAccentOwn: '#123456' })).includes('saved=1') && (await linked('/home')) === '/assets/accent-a78bfa.css');
  check('a dark one is refused in plain words', /too dark to be read/.test(await saved({ panelAccent: 'own', panelAccentOwn: '#333333' })));
  check('an amber one is refused in plain words', /amber of a warning/.test(await saved({ panelAccent: 'own', panelAccentOwn: '#F2A23A' })));
  check('what is no colour is refused', /written as #/.test(await saved({ panelAccent: 'own', panelAccentOwn: '#EB4C8C}body{display:none' })) && /written as #/.test(await saved({ panelAccent: 'own' })));
  check('and nothing of that was kept', (await linked('/home')) === '/assets/accent-a78bfa.css');
  const again = await SettingsService.load(db, 'info');
  check('it is there after a restart', again.get().panelAccent === '#A78BFA', again.get().panelAccent);
  await db.query(`UPDATE settings SET value = '"red;}"'::jsonb WHERE key = 'panelAccent'`);
  check('a stored value that is no colour falls back to magenta', (await SettingsService.load(db, 'info')).get().panelAccent === DEFAULT_ACCENT);
  const audits = (await db.query<{ n: string }>(`SELECT count(*) AS n FROM audit_log WHERE target = 'setting:panelAccent'`)).rows[0]?.n;
  check('each change is in the record, a refused one is not', Number(audits) === 3, String(audits));
  const settingsPage = parse((await get('/system/settings')).body).root;
  const radios = all(settingsPage, (e) => e.tag === 'input' && e.attrs['name'] === 'panelAccent');
  check('the page offers the six and one of my own, and marks the one in use', radios.length === 7 && radios.filter((r) => 'checked' in r.attrs).map((r) => r.attrs['value']).join() === '#A78BFA');
  const asked = JSON.parse((await get('/system/settings/accent?c=%23F2A23A')).body) as { why: string | null };
  check('the page can ask before saving, and the answer is the same rule', asked.why === accentRefusal('#F2A23A') && (JSON.parse((await get('/system/settings/accent?c=%2345BDD1')).body) as { why: string | null }).why === null);
  check('nobody who is not signed in is answered', (await get('/system/settings/accent?c=%2345BDD1', false)).statusCode === 302);

  console.log('\n3. How it reaches a page');
  const home = await get('/home');
  const head = home.body.slice(0, home.body.indexOf('</head>'));
  check('as a stylesheet in the head, behind the panel\'s own, before any script', head.indexOf('/assets/app.css') > 0 && head.indexOf('/assets/app.css') < head.indexOf('/assets/accent-') && head.indexOf('/assets/accent-') < head.indexOf('<script'));
  check('the page policy is the shipped one', home.headers['content-security-policy'] === DEFAULT_CSP, String(home.headers['content-security-policy']).slice(0, 60));
  check('the sign-in page has it too', (await linked('/login', false)) === '/assets/accent-a78bfa.css');
  const css = await get('/assets/accent-a78bfa.css', false);
  check('the address answers with that colour and nothing else', css.statusCode === 200 && css.body === ':root{--ac:#A78BFA}' && String(css.headers['content-type']).startsWith('text/css'), css.body);
  check('and may be kept, because the colour is in the address', String(css.headers['cache-control']).includes('max-age') && accentHref('#a78bfa') === '/assets/accent-a78bfa.css');
  const bad = await Promise.all(['zzzzzz', 'fff', 'a78bfa%7Dbody%7B', 'a78bfa0'].map(async (h) => (await get(`/assets/accent-${h}.css`, false)).statusCode));
  check('an address without a colour in it is not served', bad.every((s) => s === 404), bad.join());
  check('the two 3s follow it', !/style="color:#EB4C8C"/i.test(home.body) && (home.body.match(/class="wm3"/g) ?? []).length === 2);
  const streams = (await db.query<{ id: string }>('SELECT id FROM embed_instances')).rows.map((r) => r.id);
  const publicPages = await Promise.all(streams.flatMap((id) => [`/embed/${id}`, `/embed/${id}/channels`]).map((u) => get(u, false)));
  check(`no public page knows of it (${String(publicPages.length)})`, publicPages.length >= 4 && publicPages.every((r) => r.statusCode === 200 && !/accent-[0-9a-f]{6}|--ac\b|A78BFA/i.test(r.body)));

  console.log('\n4. The groups to choose from');
  const [bot, other] = botIds;
  // Two she is in that share a name, one that was left, one nobody has a name for.
  await db.query(`UPDATE messages SET group_id = 777 WHERE group_msg_id = 3`);
  const list = await groupsOf(db, bot);
  check('it is known which groups she is in', list.known);
  check('those she is in are named', list.current.map((g) => g.groupId).sort().join() === '4,6' && list.current.every((g) => g.name !== null), list.current.map((g) => g.label).join(' | '));
  check('the one she left stands apart', list.left.some((g) => g.groupId === 1) && !list.current.some((g) => g.groupId === 1));
  check('a number nobody has a name for says so and is never "group 777" alone', /^A group whose name was not kept, last message 2026-07-14 \(group 777\)$/.test(list.left.find((g) => g.groupId === 777)?.label ?? ''), list.left.map((g) => g.label).join(' | '));
  check('no channel and no group of the other bot is among them', ![...list.current, ...list.left].some((g) => [901, 902, 903, 5].includes(g.groupId)));
  const both = await groupsOf(db, null);
  const same = both.current.filter((g) => g.name === 'Cyb3rD3sk');
  check('two of one name are told apart by their last message', same.length === 2 && new Set(same.map((g) => g.label.replace(/ \(group \d+\)$/, ''))).size === 2, same.map((g) => g.label).join(' | '));
  const options = groupSelectOptions(list);
  check('what she left can be seen and not chosen', options.filter(([, , m]) => m?.disabled).map(([v]) => v).sort().join() === '1,777' && options.filter(([, , m]) => !m?.disabled).length === 2);
  check('a stored one she left stays, so saving beside it loses nothing', groupSelectOptions(list, 1).find(([v]) => v === '1')?.[2]?.disabled === false);

  const bridge = parse((await get(`/abilities/channel-bridge?bot=${String(bot)}`)).body).root;
  const channel = first(bridge, (e) => e.attrs['id'] === 'channel-902') as El;
  const switches = all(channel, (e) => e.tag === 'form' && 'data-switch' in e.attrs);
  check('under a channel stands a switch for exactly those', switches.map((f) => /-into-(\d+)$/.exec(f.attrs['id'] ?? '')?.[1]).join() === '6,4', switches.map((f) => f.attrs['id']).join());
  const cannot = all(channel, (e) => /^channel-902-not-\d+$/.test(e.attrs['id'] ?? ''));
  check('one she left stands under Details without a switch, and says why', cannot.map((e) => e.attrs['id']).join() === 'channel-902-not-1' && all(cannot[0] as El, (e) => e.tag === 'input').length === 0 && /no longer in it/.test(text(cannot[0] as El)), cannot.map((e) => text(e)).join(' | '));
  const rows = async (): Promise<number> => Number((await db.query<{ n: string }>('SELECT count(*) AS n FROM cinderella_bridge_mappings')).rows[0]?.n);
  const before = await rows();
  const pair = (dest: string) => post('/bridge/switch', { botProfileId: String(bot), sourceGroupId: '902', destGroupId: dest, on: 'on', older: 'leave' });
  const refused = answerOf(cookie, (await pair('1')).headers['location']);
  check('one she left is refused when it is sent anyway, and nothing is written', /not in that group any more/.test(refused) && (await rows()) === before, refused.slice(0, 120));
  check('one she is in is accepted', String((await pair('6')).headers['location']).includes('saved=1') && (await rows()) === before + 1);
  const log = parse((await get('/abilities/channel-bridge/log')).body).root;
  const filter = first(log, (e) => e.tag === 'select' && e.attrs['name'] === 'dest') as El;
  check('the record may be narrowed to a group she left: looking back is not choosing', all(filter, (e) => e.tag === 'option' && 'disabled' in e.attrs).length === 0 && /Every group/.test(text(filter)));
  const music = parse((await get('/abilities/music/assignments')).body).root;
  const room = first(music, (e) => e.tag === 'select' && e.attrs['name'] === 'destGroupId') as El;
  check('the room she plays into: the same list', all(room, (e) => e.tag === 'option' && 'disabled' in e.attrs).length === 2);
  const assignment = /music\/assignments\/(\d+)\/cadence/.exec((await get('/abilities/music/assignments')).body)?.[1] ?? '0';
  const played = answerOf(cookie, (await post(`/music/assignments/${assignment}/cadence`, { destGroupId: '1', intervalMinutes: '60' })).headers['location']);
  check('  and the same refusal', /not in that group any more/.test(played), played.slice(0, 100));
  const approvals = parse((await get('/publishing/approvals')).body).root;
  const approvalRows = all(approvals, (e) => /^group-\d+$/.test(e.attrs['id'] ?? ''));
  const leftRow = approvalRows.find((r) => r.attrs['id'] === 'group-1');
  check('Approvals: a switch for each group she is in, none for one she left, no channel', approvalRows.length === 5 && all(leftRow as El, (e) => e.tag === 'input').length === 0 && /no longer in this group/.test(text(leftRow as El)), approvalRows.map((r) => r.attrs['id']).join());
  check('  and those she left stand last', approvalRows.slice(-2).every((r) => ['group-1', 'group-777'].includes(r.attrs['id'] ?? '')));
  await post('/ai/profiles', { action: 'create-profile', displayName: 'A list', slug: 'a-list' });
  const access = parse((await get('/moderation/access')).body).root;
  const add = first(access, (e) => e.tag === 'select' && e.attrs['name'] === 'simplexGroupId');
  check('Who may use her: a list of names in place of a number to type', add !== null && /Cyb3rD3sk/.test(text(add)) && all(add, (e) => e.tag === 'option' && 'disabled' in e.attrs).length === 2);
  check('no row anywhere is called by a bare number', ![bridge, music, approvals, access, log].some((d) => all(d, (e) => (e.tag === 'option' || hasClass(e, 'rn')) && /^group \d+$/i.test(text(e))).length > 0));
  const { rooms } = captureRoomState();
  check('each bot for itself: 5 is the other bot\'s group', refuseLeftGroup(rooms, bot, 5) !== null && refuseLeftGroup(rooms, other, 5) === null);
  resetCaptureRooms();
  const unread = await groupsOf(db, bot);
  check('while nothing has been read, nothing is called left and nothing refused', !unread.known && refuseLeftGroup([], bot, 1) === null && groupSelectOptions(unread).every(([, , m]) => !m?.disabled));

  await app.close();
  console.log(failures === 0 ? '\nAccent and groups: PASSED\n' : `\nAccent and groups: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
