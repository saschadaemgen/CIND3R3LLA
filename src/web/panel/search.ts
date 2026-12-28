/**
 * The search in the top bar (CCB-S6-035): finds a page or a single setting by its name and
 * its description, and opens it there.
 *
 * ── THE INDEX IS READ OFF THE PAGES, NOT WRITTEN BESIDE THEM ─────────────────
 *
 * A list of settings kept in a file of its own would be a second copy of every page, and it
 * would be wrong the first time a row is added. So the index is built by rendering every page
 * of the structure and reading the rows out of the markup: each row carries its name and its
 * one line (`data-find`, `data-hint`) and its address (`id`), each section its title. A
 * setting is findable because it is on a page, and for no other reason.
 *
 * The pages are rendered through the server itself, as the person who is searching: with
 * their session, from their address. So the index can hold nothing they could not open, and
 * no rule that guards a page is stepped around to build it.
 *
 * It is thrown away whenever anything is changed (the server calls `forgetSearchIndex` on
 * every request that is not a read), and rebuilt on the next search.
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { html, page as shell } from '../html.js';
import { log } from '../../log.js';
import { ALL_PAGES, groupOf, type PanelPage } from './structure.js';

export interface SearchEntry {
  /** `Page`, `Section` or `Setting`. Shown beside the hit. */
  kind: 'Page' | 'Section' | 'Setting';
  label: string;
  hint: string;
  /** Where it is: group, page, section. */
  path: string;
  href: string;
}

interface SearchIndex {
  entries: SearchEntry[];
  /** Pages that could not be read, so a thin index says why it is thin. */
  unread: string[];
  builtAt: number;
}

let cached: SearchIndex | null = null;
let building: Promise<SearchIndex> | null = null;

export function forgetSearchIndex(): void {
  cached = null;
}

function unescape(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return m ? unescape(m[1] ?? '') : null;
}

/**
 * The rows and sections of one rendered page.
 *
 * Read in document order, so a row belongs to the section whose opening tag came last
 * before it. Exported for the check that drives it against real pages.
 */
export function entriesOf(markup: string, where: string, href: string): SearchEntry[] {
  const out: SearchEntry[] = [];
  const main = markup.slice(Math.max(0, markup.indexOf('data-page-layer')));
  const re = /<(section|div|details|form|article)\b[^>]*\bdata-(?:section|find)="[^"]*"[^>]*>/g;
  let section = '';
  let m: RegExpExecArray | null;
  while ((m = re.exec(main)) !== null) {
    const tag = m[0];
    const sectionTitle = attr(tag, 'data-section');
    const id = attr(tag, 'id');
    if (sectionTitle !== null) {
      section = sectionTitle;
      out.push({
        kind: 'Section',
        label: sectionTitle,
        hint: '',
        path: where,
        href: id ? `${href}#${id}` : href,
      });
      continue;
    }
    const label = attr(tag, 'data-find');
    if (label === null || label === '') continue;
    out.push({
      kind: 'Setting',
      label,
      hint: attr(tag, 'data-hint') ?? '',
      path: section ? `${where}, ${section}` : where,
      href: id ? `${href}#${id}` : href,
    });
  }
  return out;
}

/** Further pages a page asks to be read with it: one stream, one law. */
function linkedPages(markup: string): { href: string; label: string }[] {
  const out: { href: string; label: string }[] = [];
  const re = /<a\b[^>]*\bdata-index="([^"]*)"[^>]*>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markup)) !== null && out.length < 40) {
    const href = attr(m[0], 'href');
    if (href && href.startsWith('/') && !href.startsWith('//')) {
      out.push({ href, label: unescape(m[1] ?? '') });
    }
  }
  return out;
}

function whereOf(page: PanelPage, tabLabel?: string): string {
  const group = groupOf(page);
  const base = group ? `${group.label}, ${page.label}` : page.label;
  return tabLabel ? `${base}, ${tabLabel}` : base;
}

async function build(app: FastifyInstance, req: FastifyRequest): Promise<SearchIndex> {
  const entries: SearchEntry[] = [];
  const unread: string[] = [];
  const cookie = req.headers.cookie ?? '';

  const read = async (href: string): Promise<string | null> => {
    try {
      const res = await app.inject({
        method: 'GET',
        url: href,
        headers: { cookie },
        remoteAddress: req.ip,
      });
      if (res.statusCode !== 200) {
        unread.push(`${href} (${String(res.statusCode)})`);
        return null;
      }
      return res.body;
    } catch (err) {
      unread.push(`${href} (${err instanceof Error ? err.message : String(err)})`);
      return null;
    }
  };

  for (const page of ALL_PAGES) {
    const group = groupOf(page);
    entries.push({
      kind: 'Page',
      label: page.label,
      hint: page.purpose,
      path: group ? group.label : 'Home',
      href: page.href,
    });
    const views = page.tabs ?? [{ id: '', label: '', href: page.href }];
    for (const view of views) {
      const first = view.href === page.href;
      const where = whereOf(page, first ? undefined : view.label);
      if (!first) {
        entries.push({ kind: 'Page', label: view.label, hint: page.purpose, path: whereOf(page), href: view.href });
      }
      const markup = await read(view.href);
      if (markup === null) continue;
      entries.push(...entriesOf(markup, where, view.href));
      for (const linked of linkedPages(markup)) {
        const inner = await read(linked.href);
        if (inner === null) continue;
        entries.push({
          kind: 'Page',
          label: linked.label,
          hint: '',
          path: where,
          href: linked.href,
        });
        entries.push(...entriesOf(inner, `${where}, ${linked.label}`, linked.href));
      }
    }
  }

  if (unread.length > 0) {
    log.warn(`Console search: ${String(unread.length)} page(s) could not be read for the index: ${unread.join(', ')}`);
  }
  return { entries, unread, builtAt: Date.now() };
}

async function indexFor(app: FastifyInstance, req: FastifyRequest): Promise<SearchIndex> {
  if (cached) return cached;
  building ??= build(app, req).then(
    (index) => {
      // A build that could read nothing is not kept: the next search tries again.
      if (index.entries.some((e) => e.kind === 'Setting')) cached = index;
      building = null;
      return index;
    },
    (err: unknown) => {
      building = null;
      throw err;
    },
  );
  return building;
}

/** The same ranking the top bar's sheet uses, for the results page that needs no script. */
export function searchEntries(entries: readonly SearchEntry[], query: string, limit = 60): SearchEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) return [];
  const scored: { entry: SearchEntry; score: number }[] = [];
  for (const entry of entries) {
    const label = entry.label.toLowerCase();
    const hint = entry.hint.toLowerCase();
    const path = entry.path.toLowerCase();
    let total = 0;
    let all = true;
    for (const w of words) {
      if (label.startsWith(w)) total += 12;
      else if (label.includes(` ${w}`)) total += 9;
      else if (label.includes(w)) total += 7;
      else if (hint.includes(w)) total += 3;
      else if (path.includes(w)) total += 2;
      else {
        all = false;
        break;
      }
    }
    if (!all) continue;
    if (entry.kind === 'Page') total += 2;
    scored.push({ entry, score: total });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.entry);
}

export function registerPanelSearch(app: FastifyInstance): void {
  app.get('/search/index.json', async (req, reply) => {
    const index = await indexFor(app, req);
    reply.type('application/json');
    return { entries: index.entries, unread: index.unread.length };
  });

  app.get<{ Querystring: { q?: string } }>('/search', async (req, reply) => {
    const q = (req.query.q ?? '').trim().slice(0, 120);
    const index = q === '' ? null : await indexFor(app, req);
    const hits = index ? searchEntries(index.entries, q) : [];
    const body = html`<div class="ph">
        <h1>Search</h1>
        <p>
          ${q === ''
            ? 'Type the name of a page or a setting, or a word from its description.'
            : `${String(hits.length)} result${hits.length === 1 ? '' : 's'} for "${q}".`}
        </p>
      </div>
      <form method="get" action="/search" class="sa" role="search">
        <span class="fw" style="flex:1 1 280px;max-width:560px"
          ><input class="fd" type="search" name="q" value="${q}" aria-label="Search every setting and page"
        /></span>
        <button type="submit" class="bt b1">Search</button>
      </form>
      ${index && index.unread.length > 0
        ? html`<div class="nb nb-warn" role="alert">
            <div class="nbm">
              <span class="nbt"><span class="dot" aria-hidden="true"></span><span>${String(index.unread.length)} page(s) could not be read for the search</span></span>
              <span class="nbd">What is on them is missing from these results.</span>
            </div>
          </div>`
        : ''}
      ${q !== '' && hits.length === 0
        ? html`<div class="rw"><div class="rl rl-wide"><span class="rn">Nothing is called that</span><span class="rh">Try another word.</span></div></div>`
        : ''}
      ${hits.map(
        (hit) => html`<a class="rw" href="${hit.href}" data-search-hit>
          <span class="rl rl-wide">
            <span class="rn"><span>${hit.label}</span><span class="srk">${hit.kind}</span></span>
            <span class="rh">${hit.path}${hit.hint ? `. ${hit.hint}` : ''}</span>
          </span>
        </a>`,
      )}`;
    reply.type('text/html');
    return shell({ title: 'Search', csrfToken: req.session?.csrfToken ?? '', body });
  });
}

