/**
 * The Admin Panel's structure, and what holds on every page of it (CCB-S6-035, D-300).
 *
 * It replaces six checks of the shell the panel had before (`verify:admin-navigation-shell`,
 * `verify:admin-mega-navigation`, `verify:admin-brand-fx`, `verify:sidebar`,
 * `verify:ai-navigation`, `verify:layout`), which asserted a top navigation, a starfield and
 * a tree of sub-menus that no longer exist. What they guarded and still matters is here:
 * every page finds its own place in the sidebar, the scripts are same-origin, the product
 * name is spelled as the product spells it, reduced motion is honoured.
 *
 * ── WHAT IS ASSERTED ─────────────────────────────────────────────────────────
 *
 *   1. THE STRUCTURE. Seven groups and Home; every page and every tab of
 *      `src/web/panel/structure.ts` is served, names itself, opens its own group and marks
 *      its own row. Every `active:` a view passes is a page of the structure.
 *   2. OLD ADDRESSES. Every address of the panel before leads to the new place of the same
 *      thing, and where it names a section, that section exists there.
 *   3. THE PROTECTIONS, ON EVERY PAGE: no page without a session; the page policy forbids
 *      inline script and no page carries any; every form that changes something carries the
 *      CSRF token; nothing is cached; nothing may be framed.
 *   4. SECTIONS. Every section says what it is for and whether it holds for this bot or for
 *      all bots; no page is one long list; an "Advanced" is closed, sits in its own section
 *      and says how many settings it holds.
 *   5. SETTINGS. Every control that is saved stands in a row with a name and one line.
 *   6. WHAT CANNOT BE USED SAYS WHY.
 *   7. HOME says what needs the operator from real data, every line leads somewhere, and
 *      with nothing waiting it says so.
 *   8. THE SEARCH finds a page and a single setting, by name and by description, and holds
 *      nothing for somebody who is not signed in.
 *   9. THE LOOK, as far as a stylesheet can be read: nothing rounded but a switch and a
 *      picture, no shadow, no gradient, no colour but amber, the accent and a deleting red;
 *      one duration and one curve; none of it under reduced motion.
 *
 * It cannot see whether a page is pleasant to look at or whether a control can be reached
 * with a mouse (D-162). That is `verify:panel-browser` and, past that, somebody looking.
 *
 *   npx tsx scripts/verify-panel.ts
 */

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { previewCookie } from './lib/panel-crawl.js';
import { all, closest, first, hasClass, parse, text, type El } from './lib/mini-dom.js';
import { ALL_PAGES, GROUPS, HOME, LEGACY_ADDRESSES, legacyTarget, pageForActive } from '../src/web/panel/structure.js';
import { ACCENT_PRESETS } from '../src/web/panel/accent.js';
import { backupProblem } from '../src/web/panel/attention.js';
import { entriesOf, searchEntries } from '../src/web/panel/search.js';
import { tempDir } from './lib/temp.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? `: ${detail}` : ''}`);
}
/** One line for a property asserted over many pages: the count, and the first few that fail. */
function each<T>(label: string, items: readonly T[], bad: (item: T) => string | null): void {
  const failed = items.map(bad).filter((x): x is string => x !== null);
  check(`${label} (${String(items.length)})`, failed.length === 0 && items.length > 0, failed.slice(0, 8).join(' | '));
}

interface Fetched {
  url: string;
  status: number;
  body: string;
  headers: Record<string, unknown>;
  location: string;
}

async function main(): Promise<void> {
  // The backup record Home reads, somewhere this check controls.
  const state = tempDir('cinderella-panel-');
  const backupFile = join(state, 'backup-status.json');
  process.env['BACKUP_STATUS_PATH'] = backupFile;

  const { buildPreviewApp } = await import('./lib/preview-app.js');
  const { app, db, botIds } = await buildPreviewApp(0, true);
  await app.ready();
  const cookie = await previewCookie(app);
  let strangers = 0;
  const get = async (url: string, withSession = true): Promise<Fetched> => {
    // Strangers one by one: a single one may not ask this often (CCB-S6-040).
    const r = await app.inject({ url, headers: withSession ? { cookie } : {}, ...(withSession ? {} : { remoteAddress: `198.51.100.${String((strangers = (strangers + 1) % 250))}` }) });
    return { url, status: r.statusCode, body: r.body, headers: r.headers, location: String(r.headers['location'] ?? '') };
  };

  // Every address of the structure: each page, and each tab of a page that has tabs.
  const addresses = ALL_PAGES.flatMap((p) =>
    p.tabs ? p.tabs.map((t) => ({ page: p, tab: t.id as string | null, href: t.href, label: t.label })) : [{ page: p, tab: null, href: p.href, label: p.label }],
  );
  const fetched = new Map<string, Fetched>();
  for (const a of addresses) fetched.set(a.href, await get(a.href));
  const dom = new Map<string, El>();
  const unbalanced: string[] = [];
  for (const [href, f] of fetched) {
    if (f.status !== 200) continue;
    const parsed = parse(f.body);
    dom.set(href, parsed.root);
    if (parsed.problems.length > 0) unbalanced.push(`${href}: ${parsed.problems.slice(0, 2).join(', ')}`);
  }
  const mainOf = (href: string): El | null => {
    const root = dom.get(href);
    return root ? first(root, (e) => e.tag === 'main') : null;
  };

  // ── 1 ──────────────────────────────────────────────────────────────────────
  console.log('\n1. The structure');
  check('seven groups', GROUPS.length === 7, GROUPS.map((g) => g.label).join(', '));
  check(
    'in the approved order: Character, Conversation, Abilities, Publishing, Moderation, Engine, System',
    GROUPS.map((g) => g.label).join(',') === 'Character,Conversation,Abilities,Publishing,Moderation,Engine,System',
  );
  check('and Home above them', HOME.href === '/home' && fetched.get('/home')?.status === 200);
  each('every page and every tab is served', addresses, (a) => (fetched.get(a.href)?.status === 200 ? null : `${a.href} -> ${String(fetched.get(a.href)?.status)}`));
  check('every page is well-formed markup', unbalanced.length === 0, unbalanced.slice(0, 4).join(' | '));
  each('every page names itself in its heading', addresses, (a) => {
    const main = mainOf(a.href);
    const h1 = main ? first(main, (e) => e.tag === 'h1') : null;
    return h1 && text(h1) === a.page.label ? null : `${a.href}: "${h1 ? text(h1) : 'no h1'}" is not "${a.page.label}"`;
  });
  each('every page says in one line what it is for', addresses, (a) => {
    const main = mainOf(a.href);
    const head = main ? first(main, (e) => hasClass(e, 'ph')) : null;
    const p = head ? first(head, (e) => e.tag === 'p') : null;
    return p && text(p).length > 12 ? null : a.href;
  });
  each('every page marks its own row in the sidebar, and only that one', addresses, (a) => {
    const root = dom.get(a.href);
    if (!root) return a.href;
    const side = first(root, (e) => e.attrs['id'] === 'menu');
    const current = side ? all(side, (e) => e.tag === 'a' && e.attrs['aria-current'] === 'page') : [];
    return current.length === 1 && current[0]?.attrs['href'] === a.page.href ? null : `${a.href}: ${current.map((c) => c.attrs['href']).join(',') || 'none'}`;
  });
  each('every page of a group opens that group, and no other', addresses.filter((a) => a.page.id !== 'home'), (a) => {
    const root = dom.get(a.href);
    if (!root) return a.href;
    const open = all(root, (e) => e.tag === 'details' && hasClass(e, 'grp') && 'open' in e.attrs);
    const mine = open.length === 1 && all(open[0] as El, (e) => e.tag === 'a' && e.attrs['href'] === a.page.href).length === 1;
    // A group rendered open must carry `on` too, or the script would slide it open on load.
    return mine && hasClass(open[0] as El, 'on') ? null : `${a.href}: ${String(open.length)} open`;
  });
  each(
    'a page with tabs marks the tab it shows',
    addresses.filter((a) => a.tab !== null),
    (a) => {
      const main = mainOf(a.href);
      const tabs = main ? first(main, (e) => hasClass(e, 'tabs')) : null;
      const current = tabs ? all(tabs, (e) => e.tag === 'a' && e.attrs['aria-current'] === 'page') : [];
      const offered = tabs ? all(tabs, (e) => e.tag === 'a').length : 0;
      return current.length === 1 && current[0]?.attrs['href']?.split('?')[0] === a.href && offered === a.page.tabs?.length
        ? null
        : `${a.href}: ${String(current.length)} current of ${String(offered)}`;
    },
  );
  // The keys are read from the SOURCE, because a list here would go stale with the next page.
  const actives: { file: string; key: string }[] = [];
  for (const dir of ['src/web/views', 'src/web/security', 'src/web/panel']) {
    for (const file of readdirSync(resolve(dir)).filter((f) => f.endsWith('.ts'))) {
      const source = readFileSync(resolve(dir, file), 'utf8');
      for (const m of source.matchAll(/\bactive:\s*'([^']+)'/g)) actives.push({ file, key: m[1] as string });
    }
  }
  each('every `active` a view passes is a page of the structure', actives, (a) => (pageForActive(a.key)?.id === a.key ? null : `${a.file}: ${a.key}`));

  // ── 2 ──────────────────────────────────────────────────────────────────────
  console.log('\n2. Every old address leads to the new place of the same thing');
  const before = JSON.parse(readFileSync(resolve('scripts/fixtures/panel-inventory-before.json'), 'utf8')) as {
    pages: { url: string }[];
    routes: string[];
  };
  const oldPages = [...new Set(before.pages.map((p) => p.url))];
  const streams = (await db.query<{ id: string }>('SELECT id FROM embed_instances ORDER BY created_at')).rows.map((r) => r.id);
  const dead: string[] = [];
  const wrong: string[] = [];
  let redirected = 0;
  for (const old of oldPages) {
    const [path] = old.split('?') as [string];
    // The two streams the baseline met have random addresses; the panel here has its own two.
    const stream = /^\/embeds\/([^/]+)$/.exec(path);
    const now = stream && stream[1] !== 'new' ? old.replace(stream[1] as string, streams[0] as string) : old;
    const target = legacyTarget(now.split('?')[0] as string);
    const r = await get(now);
    if (target === null) {
      // Not in the map: it must still be served where it was.
      if (r.status !== 200) dead.push(`${old} -> ${String(r.status)}`);
      continue;
    }
    redirected++;
    const expected = target.split('#')[0] as string;
    if (r.status !== 302 || (r.location.split('?')[0] ?? '').split('#')[0] !== expected) {
      wrong.push(`${old} -> ${String(r.status)} ${r.location} (expected ${target})`);
      continue;
    }
    const landed = await get(r.location.split('#')[0] as string);
    if (landed.status !== 200) dead.push(`${old} -> ${r.location} -> ${String(landed.status)}`);
  }
  check(`every page view of the panel before still answers (${String(oldPages.length)})`, dead.length === 0, dead.slice(0, 6).join(' | '));
  check(`and ${String(redirected)} of them are sent to their new address`, wrong.length === 0 && redirected > 200, wrong.slice(0, 6).join(' | '));
  // A target that names a section must find that section on the page it leads to.
  const fragments = Object.entries(LEGACY_ADDRESSES).filter(([from, to]) => to.includes('#') && !from.includes(':'));
  const missing: string[] = [];
  for (const [from, to] of fragments) {
    const [path, id] = to.split('#') as [string, string];
    const body = fetched.get(path)?.body ?? (await get(path)).body;
    if (!body.includes(`id="${id}"`)) missing.push(`${from} -> ${to}`);
  }
  check(`where an old address names a section, the section is there (${String(fragments.length)})`, missing.length === 0, missing.join(' | '));
  const carried = await get('/embeds?bot=shared');
  check('the query is carried to the new address', carried.status === 302 && carried.location.includes('bot=shared'), carried.location);
  const oldGetPages = before.routes
    .filter((r) => r.startsWith('GET '))
    .map((r) => r.slice(4))
    .filter((r) => legacyTarget(r.replace(/:[A-Za-z]+/g, 'x')) !== null);
  check(
    'no old page route is still registered beside its new one',
    oldGetPages.every((r) => !app.hasRoute({ method: 'GET', url: r })),
    oldGetPages.filter((r) => app.hasRoute({ method: 'GET', url: r })).join(', '),
  );
  const anon = await get('/settings', false);
  check('an old address tells somebody who is not signed in nothing but "sign in"', anon.status === 302 && anon.location.startsWith('/login'), `${String(anon.status)} ${anon.location}`);

  // ── 3 ──────────────────────────────────────────────────────────────────────
  console.log('\n3. The protections, on every page');
  const anonymous: string[] = [];
  for (const a of addresses) {
    const r = await get(a.href, false);
    if (r.status !== 302 || !r.location.startsWith('/login')) anonymous.push(`${a.href} -> ${String(r.status)}`);
    else if (r.body.includes('data-section') || r.body.includes('class="rw"')) anonymous.push(`${a.href} sends content with the redirect`);
  }
  check(`no page is served without a session (${String(addresses.length)})`, anonymous.length === 0, anonymous.slice(0, 6).join(' | '));
  const anonIndex = await get('/search/index.json', false);
  check('nor the search index', anonIndex.status === 302 && !anonIndex.body.includes('entries'), String(anonIndex.status));
  each('the page policy allows scripts from this origin only, no framing, forms to this origin only', addresses, (a) => {
    const csp = String(fetched.get(a.href)?.headers['content-security-policy'] ?? '');
    const scripts = /script-src ([^;]*)/.exec(csp)?.[1] ?? '';
    return scripts.trim() === "'self'" && csp.includes("frame-ancestors 'none'") && csp.includes("form-action 'self'") && csp.includes("base-uri 'none'") && csp.includes("default-src 'self'")
      ? null
      : `${a.href}: ${csp.slice(0, 80)}`;
  });
  each('and no page carries a script of its own, an event attribute or a javascript: link', addresses, (a) => {
    const root = dom.get(a.href);
    if (!root) return a.href;
    const inline = all(root, (e) => e.tag === 'script' && !('src' in e.attrs) && e.attrs['type'] !== 'application/json');
    const foreign = all(root, (e) => e.tag === 'script' && 'src' in e.attrs && !(e.attrs['src'] ?? '').startsWith('/assets/'));
    const handlers = all(root, (e) => Object.keys(e.attrs).some((k) => /^on[a-z]+$/.test(k)));
    const js = all(root, (e) => /^\s*javascript:/i.test(e.attrs['href'] ?? '') || /^\s*javascript:/i.test(e.attrs['action'] ?? ''));
    const n = inline.length + foreign.length + handlers.length + js.length;
    return n === 0 ? null : `${a.href}: ${String(inline.length)} inline, ${String(foreign.length)} foreign, ${String(handlers.length)} handlers, ${String(js.length)} javascript:`;
  });
  let forms = 0;
  each('every form that changes something carries the CSRF token', addresses, (a) => {
    const root = dom.get(a.href);
    if (!root) return a.href;
    const posts = all(root, (e) => e.tag === 'form' && (e.attrs['method'] ?? 'get').toLowerCase() === 'post');
    forms += posts.length;
    const bare = posts.filter((f) => {
      const id = f.attrs['id'];
      const own = all(f, (e) => e.tag === 'input' && e.attrs['name'] === '_csrf' && (e.attrs['value'] ?? '').length > 8);
      const outside = id ? all(root, (e) => e.tag === 'input' && e.attrs['name'] === '_csrf' && e.attrs['form'] === id) : [];
      return own.length + outside.length === 0;
    });
    return bare.length === 0 ? null : `${a.href}: ${bare.map((f) => f.attrs['action']).join(', ')}`;
  });
  check(`  (that was ${String(forms)} forms, so the assertion had something to assert)`, forms > 80, String(forms));
  each('every form sends to this origin', addresses, (a) => {
    const root = dom.get(a.href);
    if (!root) return a.href;
    const away = all(root, (e) => e.tag === 'form' && !/^\/(?!\/)/.test(e.attrs['action'] ?? '/'));
    return away.length === 0 ? null : `${a.href}: ${away.map((f) => f.attrs['action']).join(', ')}`;
  });
  each('nothing is cached and nothing may be framed', addresses, (a) => {
    const h = fetched.get(a.href)?.headers ?? {};
    return String(h['cache-control']).includes('no-store') && String(h['x-frame-options']).toUpperCase() === 'DENY' ? null : a.href;
  });
  // A POST without the token is refused, whatever the page. One per group of handlers.
  const refused: string[] = [];
  for (const route of ['/settings', '/interaction', '/console/select-bot', '/backup/run', '/plugins/web-search/toggle-bot']) {
    const r = await app.inject({ method: 'POST', url: route, headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, payload: 'x=1' });
    if (r.statusCode !== 403) refused.push(`${route} -> ${String(r.statusCode)}`);
  }
  check('a request that changes something is refused without the token', refused.length === 0, refused.join(' | '));

  // ── 4 ──────────────────────────────────────────────────────────────────────
  console.log('\n4. Sections');
  interface Sec {
    href: string;
    el: El;
    title: string;
  }
  const sections: Sec[] = [];
  for (const a of addresses) {
    const main = mainOf(a.href);
    if (!main) continue;
    for (const el of all(main, (e) => e.tag === 'section' && 'data-section' in e.attrs)) {
      sections.push({ href: a.href, el, title: el.attrs['data-section'] ?? '' });
    }
  }
  each(
    'every page is made of sections',
    addresses,
    // The Channel Bridge shows its channels and nothing else, without a band (CCB-S6-049).
    (a) => (sections.some((s) => s.href === a.href) || a.href === '/abilities/channel-bridge' ? null : a.href),
  );
  // Home's first section is about everything at once; every other one says whom it holds for.
  // A step of a full screen says it in the words under the screen's head.
  const inScreens = new Set(addresses.flatMap((a) => all(mainOf(a.href) as El, (e) => 'data-add-screen' in e.attrs).flatMap((s) => all(s, (e) => e.tag === 'section'))));
  const scoped = sections.filter((s) => !(s.href === '/home' && s.el.attrs['id'] === 'needs-you') && !inScreens.has(s.el));
  each('every section says whether it holds for this bot or for all bots', scoped, (s) => {
    const scope = first(s.el, (e) => hasClass(e, 'sc'));
    return scope && text(scope).length > 2 ? null : `${s.href} "${s.title}"`;
  });
  each('every section says in one line what it is for', scoped, (s) => {
    const purpose = first(s.el, (e) => hasClass(e, 'sp'));
    return purpose && text(purpose).length > 12 ? null : `${s.href} "${s.title}"`;
  });
  each('every section has an address of its own on its page', sections, (s) => {
    const id = s.el.attrs['id'] ?? '';
    const root = dom.get(s.href) as El;
    return id !== '' && all(root, (e) => e.attrs['id'] === id).length === 1 ? null : `${s.href} "${s.title}" id="${id}"`;
  });
  const isRow = (e: El): boolean => hasClass(e, 'rw') && 'data-find' in e.attrs;
  const ordinaryRows = (s: Sec): El[] => all(s.el, isRow).filter((r) => closest(r, (e) => hasClass(e, 'adv')) === null);
  // "No page is one long list." A section may hold a list of things (laws, tracks, messages);
  // what it may not hold is a wall of settings.
  each('no section is a wall of settings: at most 12 before its "Advanced"', sections, (s) => {
    const settings = ordinaryRows(s).filter((r) => all(r, (e) => ['input', 'select', 'textarea'].includes(e.tag) && e.attrs['type'] !== 'hidden').length > 0);
    // In a list of things that are closed (the topics of Limits and help) each thing is counted by itself.
    const inOne = new Map<El | null, number>();
    for (const r of settings) {
      const thing = closest(r, (e) => e.tag === 'details' && hasClass(e, 'lawgrp') && !('open' in e.attrs));
      inOne.set(thing, (inOne.get(thing) ?? 0) + 1);
    }
    const most = Math.max(0, ...inOne.values());
    return most <= 12 ? null : `${s.href} "${s.title}": ${String(most)}`;
  });
  const advanced = sections.flatMap((s) => all(s.el, (e) => e.tag === 'details' && hasClass(e, 'adv')).map((el) => ({ s, el })));
  check('the panel has sections with an "Advanced" of their own', advanced.length >= 12, String(advanced.length));
  each('an "Advanced" is closed when the page arrives', advanced, ({ s, el }) => (!('open' in el.attrs) && !hasClass(el, 'on') ? null : `${s.href} "${s.title}"`));
  each('it says how many settings it holds, and the number is right', advanced, ({ s, el }) => {
    const rows = all(el, isRow).length;
    const summary = first(el, (e) => e.tag === 'summary');
    const said = /(\d+) settings?\b/.exec(summary ? text(summary) : '')?.[1];
    return said !== undefined && Number(said) === rows && rows > 0 ? null : `${s.href} "${s.title}": says ${String(said)}, holds ${String(rows)}`;
  });
  each('it says whether one of them differs from its default, and that is right too', advanced, ({ s, el }) => {
    const changed = all(el, (e) => isRow(e) && 'data-changed' in e.attrs).length;
    const summary = text(first(el, (e) => e.tag === 'summary') as El);
    const said = /(\d+) changed from the default/.exec(summary)?.[1];
    const ok = changed === 0 ? summary.includes('all at their defaults') : Number(said) === changed;
    return ok ? null : `${s.href} "${s.title}": ${String(changed)} changed, says "${summary}"`;
  });
  each('there is one per section, never one for a whole page', sections, (s) => {
    const n = all(s.el, (e) => e.tag === 'details' && hasClass(e, 'adv')).length;
    return n <= 1 ? null : `${s.href} "${s.title}": ${String(n)}`;
  });
  each('and it comes after the ordinary settings of its section', advanced, ({ s, el }) => {
    const rows = ordinaryRows(s);
    const order = all(s.el, (e) => isRow(e) || e === el);
    const at = order.indexOf(el);
    return rows.every((r) => order.indexOf(r) < at) ? null : `${s.href} "${s.title}"`;
  });

  // ── 5 ──────────────────────────────────────────────────────────────────────
  console.log('\n5. Settings');
  interface Ctl {
    href: string;
    el: El;
    form: El;
  }
  const controls: Ctl[] = [];
  const saveForms: { href: string; form: El }[] = [];
  for (const a of addresses) {
    const main = mainOf(a.href);
    if (!main) continue;
    for (const form of all(main, (e) => e.tag === 'form' && 'data-save' in e.attrs)) {
      saveForms.push({ href: a.href, form });
      for (const el of all(form, (e) => ['input', 'select', 'textarea'].includes(e.tag) && e.attrs['type'] !== 'hidden' && 'name' in e.attrs)) {
        controls.push({ href: a.href, el, form });
      }
    }
  }
  check('the panel has settings that are saved through the bar', saveForms.length >= 30 && controls.length >= 150, `${String(saveForms.length)} forms, ${String(controls.length)} controls`);
  // A decision is no setting (CCB-S6-079): in the save bar its button is only there after a change, and whoever
  // wants to say yes to a thing as it stands finds no button at all. So what is saved there says "Save".
  each('what the save bar saves are settings, and a decision has a button of its own', saveForms, ({ href, form }) => {
    const words = all(form, (e) => e.tag === 'button' && e.attrs['type'] === 'submit' && !('formaction' in e.attrs)).map((e) => text(e).trim());
    return words.some((w) => /^(?:Save|Set)(?!\p{L})/u.test(w)) ? null : `${href}: ${words.join(', ')}`;
  });
  each('every setting stands in a row with a name', controls, (c) => {
    const row = closest(c.el, isRow);
    return row && (row.attrs['data-find'] ?? '').trim().length > 1 ? null : `${c.href} ${c.el.attrs['name'] ?? ''}`;
  });
  each('and one line saying what it does', controls, (c) => {
    const row = closest(c.el, isRow);
    return row && (row.attrs['data-hint'] ?? '').trim().length > 8 ? null : `${c.href} ${c.el.attrs['name'] ?? ''}`;
  });
  // A name only a programmer understands: camelCase, snake_case, or a bare technical word.
  const programmer = /\b[a-z]+[A-Z][a-zA-Z]*\b|\b[a-z]+_[a-z_]+\b/;
  const rows = [...dom.entries()].flatMap(([href, root]) => {
    const main = first(root, (e) => e.tag === 'main');
    return main ? all(main, isRow).map((el) => ({ href, el })) : [];
  });
  each('no setting is named in the code\'s own spelling', rows, (r) => {
    const name = r.el.attrs['data-find'] ?? '';
    return programmer.test(name) ? `${r.href} "${name}"` : null;
  });
  each('every row has an address of its own on its page', rows, (r) => {
    const id = r.el.attrs['id'] ?? '';
    const root = dom.get(r.href) as El;
    return id !== '' && all(root, (e) => e.attrs['id'] === id).length === 1 ? null : `${r.href} "${r.el.attrs['data-find'] ?? ''}" id="${id}"`;
  });
  each('a setting that differs from its default says what the default is', rows.filter((r) => 'data-changed' in r.el.attrs), (r) => {
    const note = first(r.el, (e) => hasClass(e, 'df') && hasClass(e, 'on'));
    return note && /Default: \S/.test(text(note)) ? null : `${r.href} "${r.el.attrs['data-find'] ?? ''}"`;
  });
  each('a form saved through the bar can also be saved without a script', saveForms, (f) => {
    const button = first(f.form, (e) => e.tag === 'button' && (e.attrs['type'] ?? 'submit') === 'submit');
    return button ? null : `${f.href} ${f.form.attrs['action'] ?? ''}`;
  });
  each('and never sends a file, which the bar could not carry', saveForms, (f) => {
    const file = first(f.form, (e) => e.tag === 'input' && e.attrs['type'] === 'file');
    return file === null && f.form.attrs['enctype'] === undefined ? null : `${f.href} ${f.form.attrs['action'] ?? ''}`;
  });

  // ── 6 ──────────────────────────────────────────────────────────────────────
  console.log('\n6. What cannot be used says why');
  const disabled = [...dom.entries()].flatMap(([href, root]) => {
    const main = first(root, (e) => e.tag === 'main');
    return main
      ? all(main, (e) => ['input', 'select', 'textarea', 'button'].includes(e.tag) && 'disabled' in e.attrs && e.attrs['type'] !== 'hidden').map((el) => ({ href, el }))
      : [];
  });
  each('every control that is switched off stands beside its reason', disabled, (d) => {
    // The reason is in the row (`data-blocked`), or in the nearest notice of its section.
    const row = closest(d.el, (e) => hasClass(e, 'rw'));
    const said = row ? first(row, (e) => 'data-blocked' in e.attrs) : null;
    const box = closest(d.el, (e) => 'data-blocked-by' in e.attrs);
    return said || box ? null : `${d.href} ${d.el.tag} ${d.el.attrs['name'] ?? text(d.el).slice(0, 30)}`;
  });
  const planned = /coming (soon|later)|not built yet|not yet available|planned for|will follow in a later/i;
  each('nothing that is planned and not built is shown', addresses, (a) => {
    const main = mainOf(a.href);
    const m = main ? planned.exec(text(main)) : null;
    return m ? `${a.href}: "${m[0]}"` : null;
  });
  each('"Strip metadata" is nowhere', addresses, (a) => {
    const body = fetched.get(a.href)?.body ?? '';
    return /stripMediaMetadata|Strip metadata/i.test(body) ? a.href : null;
  });
  each('no dash that is not a hyphen in anything a page says', addresses, (a) => {
    const root = dom.get(a.href);
    const m = root ? /[\u2014\u2013\u2015]/.exec(text(root)) : null;
    return m ? `${a.href}: near "${text(root as El).slice(Math.max(0, m.index - 30), m.index + 10)}"` : null;
  });

  // ── 7 ──────────────────────────────────────────────────────────────────────
  console.log('\n7. Home says what needs the operator');
  const home = mainOf('/home') as El;
  const isLine = (e: El): boolean => hasClass(e, 'rw') && 'data-attention' in e.attrs;
  const lines = all(home, isLine);
  const ids = lines.map((l) => l.attrs['data-attention']);
  check('the seeded panel has something waiting, and Home lists it', lines.length >= 3, ids.join(', '));
  check('  a request waiting for approval', ids.includes('approvals'));
  check('  a report', ids.includes('reports'));
  check('  a backup that did not run', ids.includes('backup'));
  const said = Number(text(first(home, (e) => 'data-attention-count' in e.attrs) as El));
  check('the number beside "Needs you" is the number of lines', said === lines.length, `${String(said)} / ${String(lines.length)}`);
  const leads: string[] = [];
  for (const line of lines) {
    const href = first(line, (e) => e.tag === 'a')?.attrs['href'] ?? '';
    const [path, id] = href.split('#') as [string, string | undefined];
    if (!path.startsWith('/')) {
      leads.push(`${line.attrs['data-attention'] ?? ''} leads nowhere`);
      continue;
    }
    const r = await get(path);
    if (r.status !== 200) leads.push(`${line.attrs['data-attention'] ?? ''} -> ${href} (${String(r.status)})`);
    else if (id && !r.body.includes(`id="${id}"`)) leads.push(`${line.attrs['data-attention'] ?? ''} -> ${href}: no such section`);
  }
  check('every line leads to a page, and to a section that is there', leads.length === 0, leads.join(' | '));
  // The counts are the database's, not the page's.
  const waiting = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM publication_requests WHERE state = 'pending'`)).rows[0]?.n ?? 0);
  const approvalsLine = lines.find((l) => l.attrs['data-attention'] === 'approvals');
  check('the number of waiting requests is the database\'s', waiting > 0 && approvalsLine !== undefined && text(approvalsLine).startsWith(`${String(waiting)} publication request`), String(waiting));
  // Settle everything, and Home must say that nothing is waiting.
  const now = Date.now();
  writeFileSync(backupFile, JSON.stringify({ stamp: 'x', finishedAt: new Date(now - 3600_000).toISOString(), result: 'ok', exitCode: 0, stage: 'done', backupDir: '/b', retain: 7, archives: [], warnings: [] }));
  const afterBackup = mainOf2(await get('/home'));
  check('a backup that ran takes its line away', !all(afterBackup, (e) => e.attrs['data-attention'] === 'backup').length);
  await db.query(`UPDATE publication_requests SET state = 'refused', decided_at = now() WHERE state = 'pending'`);
  await db.query(`UPDATE reports SET status = 'dismissed' WHERE status = 'open'`);
  await db.query(`UPDATE evidence_holds SET state = 'released' WHERE state IN ('active', 'escalated')`);
  await db.query(`UPDATE messages SET media_error = NULL, media_path = 'x/y' WHERE type IN ('image','video','voice','file') AND media_path IS NULL AND deleted = FALSE AND content_swept_at IS NULL`);
  await db.query(`UPDATE cinderella_public_name_carriers SET told_at = now(), told_how = 'operator'`);
  await db.query(`DELETE FROM cinderella_public_name_proposals`);
  const { publicNamesChanged } = await import('../src/members/public-names.js');
  publicNamesChanged();
  const legal = await get('/publishing/consent');
  await app.inject({
    method: 'POST', url: '/interaction', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ section: 'legal', botScope: 'shared', _fields: 'notice', notice: 'https://website.example/legal-notice', _csrf: /name="_csrf" value="([^"]+)"/.exec(legal.body)?.[1] ?? '' }).toString(),
  });
  const { status } = await import('../src/web/status.js');
  status.recentErrors.length = 0;
  status.botState = 'running';
  (await import('../src/media/failures.js')).clearMediaFailures();
  (await import('../src/capture/scope-diagnostics.js')).clearUnknownScopes();
  (await import('../src/capture/room-service.js')).resetCaptureRooms();
  const quiet = mainOf2(await get('/home'));
  const left = all(quiet, isLine).map((l) => l.attrs['data-attention']);
  check('with everything settled, no line is left', left.length === 0, left.join(', '));
  check('and Home says that nothing is waiting, in words', first(quiet, (e) => 'data-attention-none' in e.attrs) !== null && /Nothing is waiting/.test(text(quiet)));
  const dots = all(parse((await get('/system/settings')).body).root, (e) => 'data-wd' in e.attrs && 'data-on' in e.attrs);
  check('and no dot is lit in the sidebar', dots.length === 0, String(dots.length));
  // The backup line, case by case. `backupProblem` is what Home and the Backups page both ask.
  const ok = { stamp: '', finishedAt: new Date(now - 2 * 3600_000).toISOString(), result: 'ok' as const, exitCode: 0, stage: 'done', backupDir: '', retain: 7, archives: [], warnings: [] };
  check('a backup two hours old is no problem', backupProblem({ status: ok, problem: null, path: 'p' }, now) === null);
  check('one that failed is, and says at which step', /failed at the step "dump"/.test(backupProblem({ status: { ...ok, result: 'failed', stage: 'dump', exitCode: 2 }, problem: null, path: 'p' }, now) ?? ''));
  check('one that never ran is', backupProblem({ status: null, problem: 'never-run', path: 'p' }, now) !== null);
  check('one two days old is: a night was missed', /48 hours ago/.test(backupProblem({ status: { ...ok, finishedAt: new Date(now - 48 * 3600_000).toISOString() }, problem: null, path: 'p' }, now) ?? ''));
  check('a record that cannot be read is', backupProblem({ status: null, problem: 'unreadable', path: 'p' }, now) !== null);

  // ── 8 ──────────────────────────────────────────────────────────────────────
  console.log('\n8. The search');
  const indexRes = await get('/search/index.json');
  const index = JSON.parse(indexRes.body) as { entries: { kind: string; label: string; hint: string; path: string; href: string }[]; unread: number };
  check('the index could read every page', index.unread === 0, String(index.unread));
  each('every page of the structure can be found by its name', ALL_PAGES, (p) =>
    searchEntries(index.entries, p.label).some((e) => e.href === p.href) ? null : p.label,
  );
  const settings = index.entries.filter((e) => e.kind === 'Setting');
  check('and single settings, by the hundred', settings.length >= 250, String(settings.length));
  const byName = searchEntries(index.entries, 'wait for a file')[0];
  check('a setting is found by its name', byName?.href === '/system/settings#s-filetimeoutminutes', byName?.href ?? 'nothing');
  const byHint = searchEntries(index.entries, 'fetched from a relay');
  check('and by a word of its description', byHint.some((e) => e.href === '/system/settings#s-filetimeoutminutes'), byHint[0]?.href ?? 'nothing');
  for (const [what, where] of [['Restore what she ships with', '/system/settings#'], ['Default language', '/character/language#']] as const) {
    const hits = settings.filter((e) => e.label === what);
    check(`"${what}" is found once, where it stands now`, hits.length === 1 && (hits[0]?.href ?? '').startsWith(where), hits.map((h) => h.href).join(' '));
  }
  each('what has moved within the panel says where to, and is there', [['/conversation/addressing', 'start-over'], ['/conversation/replies', 'language']] as const, ([page, name]) => {
    const link = first(dom.get(page) as El, (e) => e.attrs['data-moved'] === name);
    const [path, id] = (link?.attrs['href'] ?? '').split('#');
    return link && !(fetched.get(page)?.body ?? '').includes(`id="${name}"`) && (fetched.get(path ?? '')?.body ?? '').includes(`id="${id ?? ''}"`) ? null : `${page}#${name}`;
  });
  // Its groups are unknown since the rooms were reset above, and it then offers a row more.
  const bridgeNow = (await get('/abilities/channel-bridge')).body;
  each('every hit leads to a page that is served, and to a row or section that is there', settings.filter((_, i) => i % 7 === 0), (e) => {
    const [path, id] = e.href.split('#') as [string, string | undefined];
    const body = path === '/abilities/channel-bridge' ? bridgeNow : fetched.get(path)?.body;
    if (body === undefined) return null; // a page reached through a list; asserted below
    return id === undefined || body.includes(`id="${id}"`) ? null : e.href;
  });
  const sample = entriesOf('<div data-page-layer><section class="sec" id="a" data-section="One"><div class="rw" id="s-x" data-find="A name" data-hint="What it does"></div></section></div>', 'G, P', '/p');
  check('the index reads a row off the markup: name, line, place and address', sample.length === 2 && sample[1]?.label === 'A name' && sample[1]?.hint === 'What it does' && sample[1]?.path === 'G, P, One' && sample[1]?.href === '/p#s-x', JSON.stringify(sample[1] ?? {}));
  const noScript = await get('/search?q=wait+for+a+file');
  check('without a script the same search is a page', noScript.status === 200 && noScript.body.includes('href="/system/settings#s-filetimeoutminutes"'));
  const nothing = await get('/search?q=zzzzqqqq');
  check('and it says so when nothing is called that', nothing.body.includes('Nothing is called that'));
  const hostile = await get('/search?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E');
  check('what is typed into it is shown as text, never as markup', !hostile.body.includes('<script>alert(1)') && hostile.body.includes('&lt;script&gt;'));

  // ── 8b ─────────────────────────────────────────────────────────────────────
  console.log('\n8b. The list of streams says which one is in use');
  {
    const [used, idle] = streams as [string, string];
    const day = async (id: string): Promise<string | null> =>
      (await db.query<{ d: string | null }>(`SELECT to_char(last_visited_on, 'YYYY-MM-DD') AS d FROM embed_instances WHERE id = $1`, [id])).rows[0]?.d ?? null;
    const rowOf = async (id: string): Promise<string> => {
      const main = mainOf2(await get('/publishing/streams'));
      const link = first(main, (e) => e.tag === 'a' && e.attrs['href'] === `/publishing/streams/${id}`);
      const row = link ? closest(link, (e) => hasClass(e, 'rw')) : null;
      return row ? text(row) : '';
    };
    await db.query(`UPDATE embed_instances SET last_visited_on = NULL, visits_since = CURRENT_DATE - 90`);
    await app.inject({ url: `/embed/${used}`, headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' } });
    await new Promise((r) => setTimeout(r, 150));
    check('a search engine that calls is not a visit', (await day(used)) === null);
    check('a stream nobody has opened says so', /not opened|never opened|nobody has opened|no visit/i.test(await rowOf(used)), (await rowOf(used)).slice(0, 200));
    await app.inject({ url: `/embed/${used}`, headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0' } });
    await new Promise((r) => setTimeout(r, 150));
    check('somebody opening it is recorded, as a day', (await day(used)) !== null, String(await day(used)));
    check('the other stream is not touched by it', (await day(idle)) === null);
    const [a, b] = [await rowOf(used), await rowOf(idle)];
    check('the list tells the two apart: one in use, one not', /in use/i.test(a) && !/not in use/i.test(a) && /not in use/i.test(b), `${a.slice(0, 160)} || ${b.slice(0, 160)}`);
    check('it names what the stream shows', /every group|Shows/i.test(a));
    const columns = (await db.query<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'embed_instances' ORDER BY 1`)).rows.map((r) => r.c);
    check('and nothing about a visitor is kept: one day per stream is all there is', columns.join(',') === 'created_at,id,last_visited_on,name,settings,updated_at,visits_since', columns.join(','));
  }

  // ── 9 ──────────────────────────────────────────────────────────────────────
  console.log('\n9. The look and the motion, as far as a stylesheet can be read');
  const css = readFileSync(resolve('public/assets/app.css'), 'utf8');
  check('the built stylesheet is there (run `npm run build` first)', css.length > 20000, String(css.length));
  const radii = [...css.matchAll(/border(?:-[a-z]+)*-radius:([^;}]+)/g)].map((m) => (m[1] as string).trim());
  const round = radii.filter((r) => !/^(0(px)?|inherit|var\(--radius-[a-z0-9]+\))( 0(px)?)*$/.test(r) && !/^(50%|999px|9999px|100%|calc\(infinity \* 1px\))$/.test(r));
  check('nothing is rounded but what is a full circle or a pill (a switch, a picture)', round.length === 0, [...new Set(round)].slice(0, 8).join(' | '));
  check('  and every radius of the theme is zero', [...css.matchAll(/--radius-[a-z0-9]+:([^;}]+)/g)].every((m) => /^0(px)?$/.test((m[1] as string).trim())));
  const shadows = [...css.matchAll(/box-shadow:([^;}]+)/g)].map((m) => (m[1] as string).trim()).filter((s) => !/^(none|0 0 #0000|var\(--tw-[a-z-]+\)(,\s*var\(--tw-[a-z-]+\))*)$/.test(s) && !/^0 0 0 [0-9.]+px/.test(s) && !/^inset /.test(s) && !/^(-?[0-9.]+(px)? 0 0 var\(--rule(-2)?\)(,\s*)?)+$/.test(s) && !/^0 1px 0 var\(--rule\), 0 40px 56px /.test(s));
  // A line drawn with box-shadow is a line. The one real shadow is under the search sheet, which
  // lies OVER the page, and it is the reference's own.
  check('nothing casts a shadow but the sheet that lies over the page', shadows.length === 0, [...new Set(shadows)].slice(0, 6).join(' | '));
  check('no gradient', !/(linear|radial|conic)-gradient\(/.test(css.replace(/--tw-gradient[^;}]*[;}]/g, '')), /(linear|radial|conic)-gradient\([^)]{0,60}/.exec(css)?.[0] ?? '');
  check('no blur and no glow', !/backdrop-filter:\s*blur|filter:\s*(blur|drop-shadow)\(/.test(css), /(backdrop-filter|filter):[^;}]{0,50}/.exec(css)?.[0] ?? '');
  // Colour: every colour in the sheet is a grey, an amber, the red of a button that deletes, the
  // accent, or one of the swatches the accent is chosen from (CCB-S6-042). A second colour of the
  // panel's own would be found here.
  // And the green of a step that was asked about and is done (CCB-S6-047).
  const swatches = new Set([...ACCENT_PRESETS.map((p) => p.value.slice(1).toLowerCase()), 'ff6b6b', '4ade9e']);
  const coloured = new Set<string>();
  for (const m of css.matchAll(/#([0-9a-fA-F]{3,8})\b/g)) {
    const hex = m[1] as string;
    const full = hex.length <= 4 ? [...hex.slice(0, 3)].map((c) => c + c).join('') : hex.slice(0, 6);
    if (full.length !== 6) continue;
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min <= 14) continue; // a grey
    const amber = r >= g && g >= b && r - b >= 20; // warm: red at least green at least blue
    if (!amber && !swatches.has(full.toLowerCase())) coloured.add(`#${hex}`);
  }
  check('no colour but amber, the accent and its swatches, the red of a button that deletes, and the green of done', coloured.size === 0, [...coloured].slice(0, 10).join(' '));
  const panelCss = readFileSync(resolve('assets/panel.css'), 'utf8');
  check('one duration and one curve are defined: 260 ms, cubic-bezier(.32,.72,0,1)', /--mv:\s*260ms/.test(panelCss) && /--ez:\s*cubic-bezier\(0?\.32,\s*0?\.72,\s*0,\s*1\)/.test(panelCss));
  const sources = ['assets/panel.css', ...readdirSync(resolve('assets/pages')).map((f) => `assets/pages/${f}`)];
  const strays: string[] = [];
  // Two parts with times of their own (CCB-S6-047, quicker since CCB-S6-059). Their exact values are read in
  // a browser by verify:motion-browser; here they may not leave their part of the file.
  const ownTimes = [/\/\* ── Page changes ─[\s\S]*?(?=\/\* ── Widths ─)/, /\/\* ── Asking before something is done [\s\S]*?(?=\/\* The save bar)/];
  const channelTimes = /\/\* ── The channels, with times of their own ─[\s\S]*$/;
  check('the parts with times of their own are there', ownTimes.every((p) => p.test(panelCss)) && channelTimes.test(readFileSync(resolve('assets/pages/bridge-knowledge.css'), 'utf8')));
  for (const file of sources) {
    let source = readFileSync(resolve(file), 'utf8');
    for (const part of [...ownTimes, channelTimes]) source = source.replace(part, '');
    source = source.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of source.matchAll(/(?:transition|animation)(?:-duration)?:\s*([^;}]+)/g)) {
      const value = m[1] as string;
      if (/^none\b/.test(value.trim())) continue;
      for (const t of value.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)) {
        const ms = Number(t[1]) * (t[2] === 's' ? 1000 : 1);
        if (ms !== 0 && ms !== 260) strays.push(`${file}: ${value.trim().slice(0, 50)}`);
      }
      if (/\b(ease|ease-in|ease-out|ease-in-out|linear)\b/.test(value) && !/var\(--ez\)/.test(value)) strays.push(`${file}: ${value.trim().slice(0, 50)}`);
    }
  }
  check('and nothing moves at another speed or along another curve', strays.length === 0, [...new Set(strays)].slice(0, 6).join(' | '));
  check('under reduced motion nothing moves', /@media \(prefers-reduced-motion:\s*reduce\)/.test(panelCss) && /prefers-reduced-motion/.test(readFileSync(resolve('assets/panel.js'), 'utf8')));
  const shell = dom.get('/home') as El;
  each('every script a page loads is one this origin serves, and the build publishes it', addresses, (a) => {
    const root = dom.get(a.href);
    if (!root) return a.href;
    const srcs = all(root, (e) => e.tag === 'script' && 'src' in e.attrs).map((e) => e.attrs['src'] ?? '');
    const lost = srcs.filter((s) => !s.startsWith('/assets/') || !existsPublic(s));
    return lost.length === 0 && srcs.some((s) => /\/panel\.js(\?|$)/.test(s)) ? null : `${a.href}: ${lost.join(', ') || `panel.js is not loaded (${srcs.join(' ')})`}`;
  });
  each('the browser tab names the page and the product', addresses, (a) => {
    const title = text(first(dom.get(a.href) ?? shell, (e) => e.tag === 'title') as El);
    return title.endsWith('| CIND3R3LLA') && title.length > 14 ? null : `${a.href}: "${title}"`;
  });
  check('the product name is spelled as the product spells it', text(first(shell, (e) => hasClass(e, 'wm')) as El).replace(/\s+/g, '') === 'CIND3R3LLA');
  each('and the plain spelling is nowhere in the frame', addresses.slice(0, 1), () => {
    const side = text(first(shell, (e) => e.attrs['id'] === 'menu') as El);
    return /Cinderella/.test(side) ? side.slice(0, 60) : null;
  });
  check('the bot being edited is named in the top bar', first(shell, (e) => e.tag === 'header' && first(e, (x) => 'data-bot-switcher' in x.attrs) !== null) !== null);
  check('  and it is one of the seeded bots', botIds.length === 2 && /CIND3R3LLA|SupportDesk/.test(text(first(shell, (e) => 'data-bot-switcher' in e.attrs) as El)));
  check('there is a way past the sidebar for a keyboard', first(shell, (e) => e.tag === 'a' && e.attrs['href'] === '#main') !== null && first(shell, (e) => e.tag === 'main' && e.attrs['id'] === 'main') !== null);
  check('and signing out is a form with the token', first(shell, (e) => e.tag === 'form' && e.attrs['action'] === '/logout' && first(e, (x) => x.attrs['name'] === '_csrf') !== null) !== null);

  await (app as FastifyInstance).close();
  console.log(failures === 0 ? '\nPanel: PASSED\n' : `\nPanel: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

function mainOf2(f: Fetched): El {
  return first(parse(f.body).root, (e) => e.tag === 'main') as El;
}

function existsPublic(src: string): boolean {
  try {
    readFileSync(resolve('public', src.replace(/^\//, '').split('?')[0] as string));
    return true;
  } catch {
    return false;
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
