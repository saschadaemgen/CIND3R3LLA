/**
 * Server-rendered HTML with automatic escaping, and the Admin Panel's frame.
 */

import { createRequire } from 'node:module';
import { ICON_LINKS } from './tab-icon.js';
import { ACCENT_MARKER } from './panel/accent.js';
import { GROUPS, HOME, HOME_ICON, groupOf, orderOf, pageForActive, type PanelPage } from './panel/structure.js';

/**
 * The version the footer wears, READ from package.json rather than typed twice
 * (CCB-S5-063): the two copies were unlinked and nothing tied them. Resolved relative to
 * this file, which sits at the same depth under src/ and under dist/, so `../../` reaches
 * the repository root from both.
 */
const PACKAGE_VERSION: string = (
  createRequire(import.meta.url)('../../package.json') as { version: string }
).version;

const ESCAPE_RE = /[&<>"']/g;
const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(ESCAPE_RE, (character) => ESCAPES[character] ?? character);
}

export class SafeHtml {
  constructor(readonly value: string) {}

  toString(): string {
    return this.value;
  }
}

export function raw(value: string): SafeHtml {
  return new SafeHtml(value);
}

type Interpolatable = string | number | boolean | SafeHtml | null | undefined | Interpolatable[];

function render(value: Interpolatable): string {
  if (value === null || value === undefined || value === false) return '';
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(render).join('');
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return escapeHtml(value);
}

export function html(strings: TemplateStringsArray, ...values: Interpolatable[]): SafeHtml {
  let output = '';

  for (let index = 0; index < strings.length; index++) {
    output += strings[index];
    if (index < values.length) output += render(values[index]);
  }

  return new SafeHtml(output);
}


/**
 * The Admin Panel's frame (CCB-S6-035, D-300): a sidebar of seven groups and Home, a top bar
 * with the search and the bot being edited, and the page.
 *
 * Flat and edgeless: ruled rows, bands with small headings, square fields and buttons, black,
 * greys and white, and one accent colour (panel/accent.ts); amber is for warnings alone.
 *
 * Everything that opens here is a `<details>`, so it opens without a script. The script only
 * adds the slide.
 */

export interface PageOptions {
  title: string;
  /** The page's id in `panel/structure.ts`, or the name it had before that structure. */
  active?: string;
  body: SafeHtml;
  head?: SafeHtml;
  chrome?: boolean;
  csrfToken?: string;
  stepUpRequired?: boolean;
  /**
   * The bot this page edits, when the view resolved one itself (a `?bot=` link, or a page
   * that offers the shared record). A view that passes none gets the session's selection,
   * filled in per request by the server.
   */
  botSwitcher?: BotSwitcher;
  /** Kept for callers from before the new frame; the sidebar no longer shows counts. */
  sidebarBadges?: Record<string, string>;
}

/** What the top bar needs to say which bot is being edited. */
export interface BotSwitcher {
  bots: { id: number; displayName: string }[];
  selectedId: number | null;
  selectedName: string | null;
  /** The URL named the bot, so this page is not showing the remembered selection. */
  fromUrl: boolean;
  /** Where to send the operator back to after switching. */
  returnTo: string;
  /**
   * What this page's settings hold for.
   *
   *   per-bot  the bots are selectable
   *   shared   the page holds for all bots; choosing one changes what other pages edit
   *   mixed    both are offered; each section says which it is
   *
   * Absent means `per-bot`.
   */
  scope?: 'per-bot' | 'shared' | 'mixed';
}

/** Replaced per request with what is waiting for the operator (see the server's onSend). */
export const REPORT_BAR_MARKER = '<!--cinderella-report-bar-->';
/** Replaced per request with the bot indicator, when the view passed none. */
export const BOT_MARKER = '<!--cinderella-bot-->';

/** Replaced per request with what she is doing right now (`panel/live.ts`). */
export const LIVE_STATE_MARKER = '<!--cinderella-live-state-->';
export const LIVE_LINES_MARKER = '<!--cinderella-live-lines-->';

/** The product's name. The two 3s are in the accent colour (panel.css). */
export function wordmark(): SafeHtml {
  return html`<span class="wm" aria-label="CIND3R3LLA"
    >CIND<span class="wm3">3</span>R<span class="wm3">3</span>LLA</span
  >`;
}

function svg(path: string, cls: string): SafeHtml {
  return html`<svg class="${cls}" aria-hidden="true" viewBox="0 0 24 24"><path d="${path}" /></svg>`;
}

const CHEVRON_RIGHT = 'M10 8l4 4-4 4';
const CHEVRON_DOWN = 'M8 10l4 4 4-4';

/** One waiting thing, above the page. */
function noticeLink(href: string, text: string): string {
  return html`<a href="${href}" class="nt" data-attention>
    <span class="dot" aria-hidden="true"></span><span>${text}</span>
  </a>`.value;
}

/** Members waiting for a decision, on every page (CCB-S6-023). */
export function approvalBarHtml(count: number): string {
  if (count <= 0) return '';
  return noticeLink(
    '/publishing/approvals',
    `${count} publication request${count === 1 ? '' : 's'} waiting for your approval`,
  );
}

export function reportBarHtml(count: number): string {
  if (count <= 0) return '';
  return noticeLink('/publishing/reports', `${count} report${count === 1 ? '' : 's'} awaiting review`);
}

/**
 * The bot indicator in the top bar.
 *
 * A `<details>` holding a form with ONE SUBMIT BUTTON PER BOT (CCB-S5-036, D-194): pressing a
 * bot's name is the submit, and nothing here needs a script. "Add a bot" is a link and not a
 * button, so it cannot be a mis-press of choosing a bot.
 */
export function renderBotSwitcher(sw: BotSwitcher | undefined, csrfToken: string): SafeHtml {
  if (!sw || sw.bots.length === 0) {
    return html`<div class="bs bs-none" data-bot-switcher="none">
      <span class="bsl"><span class="bsk">Editing bot</span><strong>none yet</strong></span>
      <a class="tb" href="/engine/bot-setup?new=1">Add a bot</a>
    </div>`;
  }

  const sharedCurrent = sw.scope === 'mixed' && sw.selectedId === null;
  const sharedHref = `${sw.returnTo}${sw.returnTo.includes('?') ? '&' : '?'}bot=shared`;
  const newBotHref = `/engine/bot-setup?new=1&returnTo=${encodeURIComponent(sw.returnTo)}`;
  const current = sharedCurrent ? 'All bots' : (sw.selectedName ?? 'none');

  return html`<details class="bs" data-dz data-bot-switcher data-bot="${sharedCurrent || sw.selectedId === null ? '' : String(sw.selectedId)}">
    <summary class="bss">
      <span class="bsl">
        <span class="bsk">${sharedCurrent ? 'Editing' : 'Editing bot'}</span>
        <strong class="bsn">${current}</strong>
      </span>
      ${svg(CHEVRON_DOWN, 'chd')}
    </summary>
    <div class="dzc bsp">
      <div>
        <form method="post" action="/console/select-bot" class="bsf">
          <input type="hidden" name="_csrf" value="${csrfToken}" />
          <input type="hidden" name="returnTo" value="${sw.returnTo}" />
          ${sw.scope === 'mixed'
            ? html`<a class="bso" href="${sharedHref}" ${sharedCurrent ? raw('aria-current="true"') : ''}>
                <span>All bots</span><span class="bsh">the shared settings</span>
              </a>`
            : ''}
          ${sw.bots.map(
            (b) =>
              html`<button
                type="submit"
                name="botProfileId"
                value="${String(b.id)}"
                class="bso"
                ${b.id === sw.selectedId && !sharedCurrent ? raw('aria-current="true"') : ''}
              >
                <span>${b.displayName}</span>
                ${b.id === sw.selectedId && !sharedCurrent ? html`<span class="bsh">editing now</span>` : ''}
              </button>`,
          )}
        </form>
        ${sw.scope === 'shared'
          ? html`<p class="bsx">This page holds for all bots. Choosing a bot changes what the other pages edit.</p>`
          : ''}
        ${sw.fromUrl
          ? html`<p class="bsx">From this link, not your usual selection.</p>`
          : ''}
        <div class="bsa">
          <a class="tb" href="/system/bots">All bots</a>
          <a class="tb" href="${newBotHref}">Add a bot</a>
        </div>
      </div>
    </div>
  </details>`;
}

function sidebar(current: PanelPage | undefined, csrfToken: string): SafeHtml {
  const currentGroup = current ? groupOf(current) : undefined;
  return html`<nav class="side" id="menu" aria-label="Sections" data-side data-side-scroll>
    <a class="brand" href="/home">
      ${wordmark()}
      <span class="brand-sub">Admin Panel</span>
    </a>
    <div class="pls" data-live>
      <canvas class="pl" data-pulse aria-hidden="true"></canvas>
      <p class="pls-t">${raw(LIVE_STATE_MARKER)}</p>
    </div>
    <div class="side-scroll">
      <a class="gh gh-home" href="${HOME.href}" ${current?.id === 'home' ? raw('aria-current="page"') : ''}>
        ${svg(HOME_ICON, 'gi')}
        <span class="gl"><span class="gn">Home</span></span>
      </a>
      ${GROUPS.map((group) => {
        const here = group.id === currentGroup?.id;
        const at = here ? group.pages.findIndex((page) => page.id === current?.id) : -1;
        return html`<details class="grp${here ? ' grp-here on' : ''}" data-dz data-g="${group.id}" ${here ? raw('open') : ''}>
          <summary class="gh">
            ${svg(group.icon, 'gi')}
            <span class="gl"><span class="gn">${group.label}</span><span class="gs">${group.sub}</span></span>
            <span class="wd" data-wd="${group.id}" role="img" aria-label="Needs attention"></span>
            ${svg(CHEVRON_RIGHT, 'chv')}
          </summary>
          ${at >= 0
            ? // The line from the group's icon to the page one is on. Its length is the number of rows.
              html`<span class="rail rail-${String(at)}" aria-hidden="true"><i class="arm"></i></span>`
            : ''}
          <div class="dzc">
            <div class="gp">
              ${group.pages.map(
                (page) =>
                  html`<a class="nv" href="${page.href}" ${page.id === current?.id ? raw('aria-current="page"') : ''}>
                    <span class="nl">${page.label}</span>
                    <span class="wd" data-wd="${page.id}" role="img" aria-label="Needs attention"></span>
                  </a>`,
              )}
            </div>
          </div>
        </details>`;
      })}
    </div>
    <div class="side-foot">
      <div data-player-mount></div>
      <div class="lvs" data-live-lines>${raw(LIVE_LINES_MARKER)}</div>
      <span class="side-links">
        <a href="/en">Website</a>
        <a href="/en/docs">Docs</a>
        <a href="https://github.com/saschadaemgen/CIND3R3LLA" target="_blank" rel="noreferrer">Source</a>
      </span>
      <form method="post" action="/logout">
        <input type="hidden" name="_csrf" value="${csrfToken}" />
        <button type="submit" class="bt b2 side-out">Sign out</button>
      </form>
      <span class="side-ver"
        >Version ${PACKAGE_VERSION} ·
        <a href="https://it-and-more.systems/" target="_blank" rel="noreferrer"
          >© 1995-2026 Sascha Dämgen IT & MORE Systems</a
        ></span
      >
    </div>
  </nav>`;
}

const FONT_PRELOAD = raw(
  '<link rel="preload" href="/assets/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin />',
);

export function page(options: PageOptions): string {
  const chrome = options.chrome !== false;
  const csrfToken = options.csrfToken ?? '';
  const current = pageForActive(options.active);

  const frame = chrome
    ? html`<div class="app" data-app data-page="${current?.id ?? ''}" data-order="${String(current ? orderOf(current.id) : -1)}">
        <a class="skip" href="#main">Skip to the page</a>
        ${sidebar(current, csrfToken)}
        <a class="scrim" href="#" aria-label="Close the menu" data-menu-close></a>
        <div class="col">
          <header class="top" data-top>
            <a class="mb" href="#menu" aria-label="Open the menu" data-menu-open>
              ${svg('M4 7h16M4 12h16M4 17h16', 'mbi')}
            </a>
            <span class="plh" role="img" aria-label="What she is doing" data-live-header><canvas class="pl" data-pulse></canvas></span>
            <form class="qf" method="get" action="/search" role="search" data-search>
              <label class="ql">
                ${svg('M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4', 'qg')}
                <input
                  class="qi"
                  type="search"
                  name="q"
                  placeholder="Search every setting and page"
                  aria-label="Search every setting and page"
                  autocomplete="off"
                  spellcheck="false"
                  aria-controls="search-results"
                />
              </label>
              <button type="submit" class="tb qb">Search</button>
            </form>
            ${options.botSwitcher ? renderBotSwitcher(options.botSwitcher, csrfToken) : raw(BOT_MARKER)}
            <div class="qs cl" data-search-sheet>
              <div><div id="search-results" role="listbox" aria-label="Search results" data-search-results></div></div>
            </div>
          </header>
          <button type="button" class="qx" aria-label="Close the search results" data-search-close tabindex="-1"></button>
          <main class="mn" id="main" tabindex="-1">
            <div class="sl" data-page-layer data-renew="">
              <div class="nts${options.active === 'home' ? ' nts-home' : ''}">${raw(REPORT_BAR_MARKER)}</div>
              ${options.body}
              <div class="sv cl" data-savebar role="status" aria-live="polite">
                <div>
                  <div>
                    <span class="svt" data-save-text></span>
                    <button type="button" class="bt b2" data-save-discard>Discard</button>
                    <button type="button" class="bt b1" data-save-go>Save changes</button>
                    <span class="sve" data-save-error hidden></span>
                  </div>
                </div>
              </div>
              <span id="page-end" hidden></span>
            </div>
          </main>
        </div>
      </div>`
    : html`<div class="app app-bare"><main class="mn" id="main">${options.body}</main></div>`;

  const document = html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <meta name="theme-color" content="#0A0A0B" />
        <title>${options.title} | CIND3R3LLA</title>
        ${raw(ICON_LINKS)}
        ${FONT_PRELOAD}
        <link rel="stylesheet" href="/assets/app.css" />
        <link rel="stylesheet" href="${ACCENT_MARKER}" data-accent />
        <script src="/assets/panel-early.js"></script>
        ${chrome ? html`<script src="/assets/panel-did.js"></script><script src="/assets/panel-take.js" defer></script>` : ''}
        ${chrome ? html`<link rel="expect" href="#page-end" blocking="render" />` : ''}
        <script src="/assets/htmx.min.js" defer></script>
        ${chrome
          ? html`<script src="/assets/webauthn-browser.js" defer></script>
              <script src="/assets/auth.js" defer></script>
              <script src="/assets/panel.js" defer></script>
              <script src="/assets/panel-live.js" defer></script>
              <script src="/assets/panel-renew.js" defer></script>
              <script src="/assets/admin-player.js" defer></script>`
          : html``}
        ${options.head ?? html``}
      </head>
      <body
        data-csrf="${csrfToken}"
        ${options.stepUpRequired ? raw('data-stepup-required="1"') : ''}
        ${csrfToken ? raw(`hx-headers='{"x-csrf-token":"${escapeHtml(csrfToken)}"}'`) : ''}
      >
        ${frame}
      </body>
    </html>`;

  return document.value;
}
