/**
 * Walks the whole Admin Panel and lists what it holds (CCB-S6-035): every page, every form,
 * every field, switch and action. One list is taken of the panel before the new structure and
 * one of the panel after it, and `verify:panel-inventory` holds them against each other, so
 * "no setting was lost" is something a script says and not something anybody remembers.
 *
 * A form is known by where it posts and, where one address serves several forms, by its
 * `section` or `action` field. A field is known by its form and its name. Neither depends on
 * which page it stands on, which is the point: pages move, forms and names do not.
 */

import type { FastifyInstance } from 'fastify';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface FieldEntry {
  name: string;
  /** text, number, checkbox, radio, select, textarea, hidden, file, submit ... */
  type: string;
  /** What the page showed: the value, `on`/`off` for a box, the chosen option. */
  values: string[];
  /** The choices of a select or a radio group. */
  options?: string[];
}

export interface FormEntry {
  /** `POST /interaction [section=guards]` */
  key: string;
  method: string;
  /** The route pattern the address resolves to. */
  route: string;
  fields: Record<string, FieldEntry>;
  /** The submit buttons, by what they say. */
  buttons: string[];
  /** Every page the form stands on. */
  pages: string[];
}

export interface Inventory {
  pages: { url: string; title: string; heading: string }[];
  forms: Record<string, FormEntry>;
  /** Requests a page's script sends by itself: `POST /music/assign {botProfileId,playlistId}`. */
  scripted: string[];
  /** Addresses that answered with an error, with the status. */
  broken: string[];
  /** Every route the server answers, as `POST /embeds/:id`. A form may be unseen; a route is not. */
  routes?: string[];
}

const unescape = (s: string): string =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unescape(m[1] ?? '') : null;
};
const has = (tag: string, name: string): boolean => new RegExp(`\\s${name}(\\s|=|>|/)`).test(tag);
const textOf = (fragment: string): string =>
  unescape(fragment.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Never followed: they end the session, leave the panel, or are files. */
const SKIP = [/^\/logout/, /^\/embed\//, /^\/assets\//, /^\/media\//, /^\/demo/, /\/audio$/, /\.jpg$/, /\/image$/, /\/avatar$/, /^\/preview-login/, /^\/login/];

/** Query parameters that only report the last action. */
const NOISE = new Set(['saved', 'error', 'tested', 'notice', 'ok', 'msg', 'done', 'created', 'updated', 'deleted', 'returnTo']);

function normaliseUrl(href: string): string | null {
  if (!href.startsWith('/') || href.startsWith('//')) return null;
  const [pathAndQuery] = href.split('#');
  const [path, query] = (pathAndQuery ?? '').split('?');
  if (!path || SKIP.some((re) => re.test(path))) return null;
  const params = new URLSearchParams(query ?? '');
  for (const k of [...params.keys()]) if (NOISE.has(k)) params.delete(k);
  params.sort();
  const q = params.toString();
  return q ? `${path}?${q}` : path;
}

/** The forms of one page, with the controls that belong to each, wherever they stand. */
function formsOf(page: string): { open: string; controls: string[] }[] {
  const forms: { open: string; start: number; end: number; id: string | null; controls: string[] }[] = [];
  for (const m of page.matchAll(/<form\b[^>]*>/g)) {
    const start = m.index;
    const close = /<\/form\s*>/g;
    close.lastIndex = start;
    const end = close.exec(page)?.index ?? page.length;
    forms.push({ open: m[0], start, end, id: attr(m[0], 'id'), controls: [] });
  }
  const controlRe = /<input\b[^>]*>|<select\b[^>]*>[\s\S]*?<\/select\s*>|<textarea\b[^>]*>[\s\S]*?<\/textarea\s*>|<button\b[^>]*>[\s\S]*?<\/button\s*>/g;
  for (const m of page.matchAll(controlRe)) {
    const open = /^<[^>]*>/.exec(m[0])?.[0] ?? '';
    const byId = attr(open, 'form');
    const owner = byId !== null ? forms.find((f) => f.id === byId) : forms.find((f) => m.index > f.start && m.index < f.end);
    if (owner) owner.controls.push(m[0]);
  }
  return forms.map((f) => ({ open: f.open, controls: f.controls }));
}

export interface CrawlOptions {
  app: FastifyInstance;
  cookie: string;
  /** Where the walk starts. */
  start: string[];
  /** Posted before the walk begins, to choose the bot being edited. */
  selectBot?: number;
  /** Upper bound on pages, so a link that grows for ever cannot hang the check. */
  limit?: number;
}

/** Resolves an address to its route pattern, so `/embeds/a1B2` and `/embeds/Zz9` are one form. */
function routeOf(app: FastifyInstance, method: string, path: string): string {
  return patternFor(app, method, path) ?? path;
}

let patternCache: { method: string; re: RegExp; path: string; score: number }[] | null = null;
function patternFor(app: FastifyInstance, method: string, path: string): string | null {
  if (patternCache === null) {
    patternCache = [];
    // `printRoutes` with `commonPrefix: false` prints one line per route with its methods.
    const printed = app.printRoutes({ commonPrefix: false, includeHooks: false });
    const stack: string[] = [];
    for (const line of printed.split('\n')) {
      const m = /^([│ ]*)(?:├── |└── )(\S+)(?: \(([A-Z, ]+)\))?/.exec(line);
      if (!m) continue;
      const depth = (m[1] ?? '').length / 4;
      stack.length = depth;
      stack[depth] = m[2] ?? '';
      if (!m[3]) continue;
      const full = stack.join('').replace(/\/+/g, '/');
      for (const method of m[3].split(',').map((x) => x.trim())) {
        const re = new RegExp(
          '^' +
            full
              .replace(/[.*+?^${}()|[\]\\]/g, (c) => (c === '*' ? '.*' : `\\${c}`))
              .replace(/:[A-Za-z0-9_]+/g, '[^/]+') +
            '/?$',
        );
        patternCache.push({ method, re, path: full, score: (full.match(/:/g) ?? []).length + (full.includes('*') ? 100 : 0) });
      }
    }
    patternCache.sort((a, b) => a.score - b.score);
  }
  return patternCache.find((p) => p.method === method && p.re.test(path))?.path ?? null;
}

/** Every route of the server, by method and pattern. */
export function listRoutes(app: FastifyInstance): string[] {
  patternFor(app, 'GET', '/');
  return [...new Set((patternCache ?? []).map((p) => `${p.method} ${p.path}`))].sort();
}

export async function crawl(o: CrawlOptions, into?: Inventory): Promise<Inventory> {
  const inv: Inventory = into ?? { pages: [], forms: {}, scripted: [], broken: [] };
  const { app, cookie } = o;
  const seen = new Set<string>(inv.pages.map((p) => p.url));
  const queue: string[] = [];
  const add = (href: string): void => {
    const u = normaliseUrl(href);
    if (u !== null && !seen.has(u) && !queue.includes(u)) queue.push(u);
  };

  if (o.selectBot !== undefined) {
    const first = await app.inject({ url: o.start[0] ?? '/', headers: { cookie } });
    const follow = first.statusCode >= 300 && first.statusCode < 400 ? await app.inject({ url: String(first.headers.location), headers: { cookie } }) : first;
    const csrf = /data-csrf="([^"]+)"/.exec(follow.body)?.[1] ?? '';
    await app.inject({
      method: 'POST',
      url: '/console/select-bot',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ _csrf: csrf, botProfileId: String(o.selectBot), returnTo: '/' }).toString(),
    });
    seen.clear();
  }

  for (const s of o.start) add(s);
  const limit = o.limit ?? 900;
  let visited = 0;

  while (queue.length > 0 && visited < limit) {
    const url = queue.shift() as string;
    seen.add(url);
    visited++;
    const res = await app.inject({ url, headers: { cookie } });
    if (res.statusCode >= 300 && res.statusCode < 400) {
      const to = String(res.headers.location ?? '');
      add(to);
      continue;
    }
    if (res.statusCode !== 200) {
      inv.broken.push(`${String(res.statusCode)} ${url}`);
      continue;
    }
    if (!String(res.headers['content-type'] ?? '').includes('text/html')) continue;
    const page = res.body;
    const title = textOf(/<title>([\s\S]*?)<\/title>/.exec(page)?.[1] ?? '');
    const heading = textOf(/<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(page)?.[1] ?? '');
    if (!inv.pages.some((p) => p.url === url)) inv.pages.push({ url, title, heading });

    for (const m of page.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)) add(unescape(m[1] ?? ''));

    for (const f of formsOf(page)) {
      const method = (attr(f.open, 'method') ?? 'get').toUpperCase();
      const rawAction = attr(f.open, 'action') ?? url;
      const actionPath = (rawAction.split('?')[0] ?? rawAction) || '/';
      if (method === 'GET') {
        // A filter form leads to more pages; its fields are followed, not listed twice.
        add(rawAction);
      }
      if (SKIP.some((re) => re.test(actionPath)) && actionPath !== '/logout') continue;
      const route = routeOf(app, method, actionPath);
      const fields: Record<string, FieldEntry> = {};
      const buttons: string[] = [];
      let discriminator = '';
      for (const tag of f.controls) {
        const open = /^<[^>]*>/.exec(tag)?.[0] ?? '';
        const name = attr(open, 'name');
        if (tag.startsWith('<button')) {
          const type = attr(open, 'type') ?? 'submit';
          if (type !== 'submit') continue;
          const label = textOf(tag) || attr(open, 'aria-label') || '(unnamed)';
          buttons.push(name ? `${label} [${name}=${attr(open, 'value') ?? ''}]` : label);
          continue;
        }
        if (!name || name === '_csrf') continue;
        let type = 'text';
        let value = '';
        let options: string[] | undefined;
        if (tag.startsWith('<select')) {
          type = 'select';
          const opts = [...tag.matchAll(/<option\b[^>]*>/g)].map((x) => x[0]);
          options = opts.map((x) => attr(x, 'value') ?? '');
          const chosen = opts.find((x) => has(x, 'selected')) ?? opts[0];
          value = chosen ? (attr(chosen, 'value') ?? '') : '';
        } else if (tag.startsWith('<textarea')) {
          type = 'textarea';
          value = unescape(tag.replace(/^<[^>]*>\n?/, '').replace(/<\/textarea\s*>$/, ''));
        } else {
          type = attr(open, 'type') ?? 'text';
          if (type === 'submit') {
            buttons.push(`${attr(open, 'value') ?? '(unnamed)'} [input]`);
            continue;
          }
          if (type === 'checkbox') value = has(open, 'checked') ? 'on' : 'off';
          else if (type === 'radio') {
            const v = attr(open, 'value') ?? '';
            const prev = fields[name];
            const opts = [...(prev?.options ?? []), v];
            fields[name] = {
              name,
              type,
              values: has(open, 'checked') ? [v] : (prev?.values ?? []),
              options: opts,
            };
            continue;
          } else value = attr(open, 'value') ?? '';
        }
        if (type === 'hidden' && (name === 'section' || name === 'action' || name === 'op' || name === 'mode' || name === 'intent')) {
          discriminator += ` [${name}=${value}]`;
        }
        // One name can stand on a page twice: what a person presses counts, not the hidden value beside it.
        if (type === 'hidden' && fields[name]) continue;
        fields[name] = { name, type, values: [value], ...(options ? { options } : {}) };
      }
      const key = `${method} ${route}${discriminator}`;
      const held = inv.forms[key];
      if (!held) {
        inv.forms[key] = { key, method, route, fields, buttons: [...new Set(buttons)], pages: [url] };
      } else {
        if (!held.pages.includes(url)) held.pages.push(url);
        for (const b of buttons) if (!held.buttons.includes(b)) held.buttons.push(b);
        for (const [n, fe] of Object.entries(fields)) {
          const h = held.fields[n];
          // Nor may it depend on which page is walked first.
          if (!h || (h.type === 'hidden' && fe.type !== 'hidden')) held.fields[n] = fe;
          else for (const v of fe.values) if (!h.values.includes(v)) h.values.push(v);
        }
      }
    }
  }
  if (queue.length > 0) inv.broken.push(`walk stopped at ${String(limit)} pages with ${String(queue.length)} left`);
  return inv;
}

/** What the panel's own scripts send without a form: read from the scripts themselves. */
export function scriptedRequests(root: string): string[] {
  const out = new Set<string>();
  const dir = join(root, 'assets');
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const src = readFileSync(join(dir, name), 'utf8');
    for (const m of src.matchAll(/post\(\s*((?:'[^']*'|\s*\+\s*|[A-Za-z_.]+)+)\s*,\s*\{([^}]*)\}/g)) {
      const url = (m[1] ?? '')
        .replace(/'\s*\+\s*[A-Za-z_.]+\s*\+\s*'/g, ':id')
        .replace(/'\s*\+\s*[A-Za-z_.]+\s*$/g, ':id')
        .replace(/'/g, '')
        .trim();
      const keys = [...(m[2] ?? '').matchAll(/([A-Za-z_]+)\s*:/g)].map((k) => k[1]).sort();
      out.add(`POST ${url} {${keys.join(',')}} (${name})`);
    }
  }
  return [...out].sort();
}

/** Signs in through the preview's own door and returns the session cookie. */
export async function previewCookie(app: FastifyInstance): Promise<string> {
  const res = await app.inject({ url: '/preview-login' });
  const raw = res.headers['set-cookie'];
  const all = Array.isArray(raw) ? raw : [String(raw ?? '')];
  const cookie = all.find((c) => c.startsWith('__Host-cinderella_session='))?.split(';')[0] ?? '';
  if (!cookie) throw new Error('the preview did not hand out a session');
  return cookie;
}
