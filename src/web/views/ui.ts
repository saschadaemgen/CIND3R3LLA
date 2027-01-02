/**
 * The parts every page of the Admin Panel is built from (CCB-S6-035, D-300).
 *
 * A page is a HEAD, then SECTIONS. A section is a tinted band that holds its heading, one line
 * that says what it is for and whether it holds for this bot or for all bots; then ruled ROWS. A row
 * is a setting: its name in plain words, one line saying what it does, and its control with
 * its unit. The special settings of a section sit in its own closed "Advanced", right below
 * its ordinary ones.
 *
 * A section whose rows are settings is ONE form. Without a script it has its own Save
 * button; with it, the changed settings of the whole page gather in one bar.
 *
 * Every row carries `data-find` and `data-hint`. The search reads its index from them, so a
 * setting is findable because it is on a page and for no other reason.
 */

import { escapeHtml, html, raw, SafeHtml } from '../html.js';
import { fmtTime } from '../panel/clock.js';
import { groupOf, pageById, type PanelPage } from '../panel/structure.js';
import { asks, type Question } from '../panel/ask.js';
import type { FaceMark } from '../panel/faces.js';

/** A moment, in the time zone of the browser that asks, and saying which. */
export function fmtDate(iso: string | null): string {
  if (!iso) return 'Not available';
  return fmtTime(iso);
}

export function truncate(value: string, length: number): string {
  return value.length > length ? `${value.slice(0, length)}...` : value;
}

/** A name turned into something an address can carry: `Wake word` becomes `wake-word`. */
export function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function plain(value: string | SafeHtml | undefined): string {
  if (value === undefined) return '';
  const text = value instanceof SafeHtml ? value.value.replace(/<[^>]*>/g, ' ') : value;
  return text.replace(/\s+/g, ' ').trim();
}

/* ── Buttons ───────────────────────────────────────────────────────────── */

const SYMBOLS = {
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5l5 5L19 7',
  cross: 'M6 6l12 12M18 6L6 18',
  reload: 'M19 12a7 7 0 1 1-2.2-5.1M17 3v4.5h-4.5',
  trash: 'M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13',
  leave: 'M10 4H5v16h5M10 12h10M16 8l4 4-4 4',
  search: 'M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.5-4.5',
  power: 'M12 4v8M7.5 7a7 7 0 1 0 9 0',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
} as const;
export type SymbolName = keyof typeof SYMBOLS;

/** The first word decides, so the same step carries the same symbol on every page. */
const SYMBOL_OF: readonly (readonly [RegExp, SymbolName])[] = [
  [/^(delete|destroy|remove|clear|sweep)\b/i, 'trash'],
  [/^leave\b/i, 'leave'],
  [/^(add|create|join|give|enact|make the|write down|new)\b/i, 'plus'],
  [/^(save|approve|accept|set(?! up)|release|resolve)\b/i, 'check'],
  [/^(refuse|reject|dismiss)\b/i, 'cross'],
  [/^(read|build|check|connect|restore|start over|request)\b/i, 'reload'],
  [/^(search|filter|show what)\b/i, 'search'],
  [/^(switch|stop)\b/i, 'power'],
  [/^(up|upload)\b/i, 'up'],
  [/^down$/i, 'down'],
];

/** The symbol in front of a button's words, or nothing where none helps. */
export function symbolFor(label: string): SafeHtml | '' {
  const name = SYMBOL_OF.find(([word]) => word.test(label.trim()))?.[1];
  return name === undefined
    ? ''
    : html`<svg class="bi" aria-hidden="true" viewBox="0 0 24 24"><path d="${SYMBOLS[name]}" /></svg>`;
}

/* ── The page head ─────────────────────────────────────────────────────── */

export interface PageHeadOptions {
  /** Replaces the page's own name: a single law, a single stream. */
  title?: string;
  /** Replaces the page's one line. */
  purpose?: string | SafeHtml;
  /** The current tab's id, when the page has tabs. */
  tab?: string;
  /** Carried on every tab link, so the tabs stay on the same bot or filter. */
  tabQuery?: string;
  /** A way back, shown above the title, for a page reached from a list. */
  back?: { href: string; label: string };
  /** The one button that adds something, at the right of the head (`panel/add.ts`). */
  add?: SafeHtml | null;
}

/** The head of a page of the structure: its group, its name, what it is for, its tabs. */
export function pageHead(pageId: string, opts: PageHeadOptions = {}): SafeHtml {
  const page: PanelPage | undefined = pageById(pageId);
  const group = page ? groupOf(page) : undefined;
  const title = opts.title ?? page?.label ?? pageId;
  const purpose = opts.purpose ?? page?.purpose ?? '';
  const kicker = opts.back
    ? html`<span class="pk"><a href="${opts.back.href}">${group ? `${group.label}, ` : ''}${opts.back.label}</a></span>`
    : group
      ? html`<span class="pk">${group.label}</span>`
      : '';
  const query = opts.tabQuery ? `?${opts.tabQuery}` : '';
  const tabs =
    page?.tabs && opts.tab !== undefined && !opts.back
      ? html`<nav class="tabs" aria-label="${page.label}">
          ${page.tabs.map(
            (tab) =>
              html`<a class="tab" href="${tab.href}${query}" ${tab.id === opts.tab ? raw('aria-current="page"') : ''}
                >${tab.label}${tab.id === opts.tab ? html`<span class="tul" aria-hidden="true"></span>` : ''}</a
              >`,
          )}
        </nav>`
      : '';
  return html`<div class="ph">
      ${kicker}
      <h1>${title}</h1>
      ${purpose ? html`<p>${purpose}</p>` : ''}${opts.add ?? ''}
    </div>
    ${tabs}`;
}

/* ── Controls ──────────────────────────────────────────────────────────── */

/**
 * A control, and what a row needs to know about it: whether its value is the one the panel
 * ships with, and how to say that value.
 */
export interface Control {
  html: SafeHtml;
  /** The value is not the shipped one. */
  changed: boolean;
  /** The shipped value, in words, for "Default: ...". Undefined when the row states none. */
  defaultText?: string;
  /** Lay the control out under the label, the full width of the text column. */
  wide?: boolean;
  /** The control's `name`, for the row's address. */
  name?: string;
}

interface Common {
  /** The shipped value. Given, the row says when the value differs and what it was. */
  def?: string | number | boolean;
  /** How to say the shipped value, when the raw one would not read well. */
  defText?: string;
  /** The form this control belongs to, when it does not sit inside it. */
  form?: string;
  disabled?: boolean;
  id?: string;
  /** What a screen reader calls it. The row sets this from its label. */
  label?: string;
  required?: boolean;
}

function common(name: string, o: Common): SafeHtml {
  return html`${o.form ? raw(`form="${escapeHtml(o.form)}"`) : ''} ${o.id ? raw(`id="${escapeHtml(o.id)}"`) : ''}
  ${o.disabled ? raw('disabled') : ''} ${o.required ? raw('required') : ''} data-ctl="${name}"`;
}

function withUnit(inner: SafeHtml, unit: string | undefined): SafeHtml {
  return unit ? html`${inner}<span class="un">${unit}</span>` : inner;
}

/**
 * One choice of a select. `group` puts it under a heading of its own, together with its
 * neighbours of the same heading; `disabled` shows it and lets nobody choose it; `face` is the
 * picture that stands beside it while it is chosen.
 */
export type SelectOption = readonly [value: string, label: string, more?: { group?: string; disabled?: boolean; face?: FaceMark }];

export function optionList(options: readonly SelectOption[], value: string): SafeHtml {
  const one = ([v, label, more]: SelectOption): SafeHtml =>
    html`<option value="${v}"${v === value ? raw(' selected') : ''}${more?.disabled ? raw(' disabled') : ''}${more?.face ? raw(` data-face="${escapeHtml(more.face.src ?? '')}" data-letter="${escapeHtml(more.face.letter)}"`) : ''}>${label}</option>`;
  const out: SafeHtml[] = [];
  for (let i = 0; i < options.length; ) {
    const group = options[i]?.[2]?.group;
    let end = i + 1;
    while (end < options.length && options[end]?.[2]?.group === group) end++;
    const run = options.slice(i, end).map(one);
    out.push(group === undefined ? html`${run}` : html`<optgroup label="${group}">${run}</optgroup>`);
    i = end;
  }
  return html`${out}`;
}

export const field = {
  text(
    name: string,
    value: string,
    o: Common & { placeholder?: string; maxlength?: number; unit?: string; type?: string; pattern?: string; mono?: boolean } = {},
  ): Control {
    const def = o.def === undefined ? undefined : String(o.def);
    return {
      name,
      changed: def !== undefined && value !== def,
      ...(def !== undefined ? { defaultText: o.defText ?? (def === '' ? 'empty' : def) } : {}),
      html: withUnit(
        html`<span class="fw"
          ><input
            class="fd"
            type="${o.type ?? 'text'}"
            name="${name}"
            value="${value}"
            ${o.placeholder ? raw(`placeholder="${escapeHtml(o.placeholder)}"`) : ''}
            ${o.maxlength ? raw(`maxlength="${String(o.maxlength)}"`) : ''}
            ${o.pattern ? raw(`pattern="${escapeHtml(o.pattern)}"`) : ''}
            ${def !== undefined ? raw(`data-default="${escapeHtml(def)}"`) : ''}
            ${common(name, o)}
        /></span>`,
        o.unit,
      ),
    };
  },

  number(
    name: string,
    value: number,
    o: Common & { min?: number; max?: number; step?: number | string; unit?: string } = {},
  ): Control {
    const def = o.def === undefined ? undefined : String(o.def);
    return {
      name,
      changed: def !== undefined && String(value) !== def,
      ...(def !== undefined ? { defaultText: o.defText ?? `${def}${o.unit ? ` ${o.unit}` : ''}` } : {}),
      html: withUnit(
        html`<span class="fw fw-num"
          ><input
            class="fd"
            type="number"
            name="${name}"
            value="${String(value)}"
            ${o.min !== undefined ? raw(`min="${String(o.min)}"`) : ''}
            ${o.max !== undefined ? raw(`max="${String(o.max)}"`) : ''}
            ${o.step !== undefined ? raw(`step="${String(o.step)}"`) : ''}
            ${def !== undefined ? raw(`data-default="${escapeHtml(def)}"`) : ''}
            ${common(name, o)}
        /></span>`,
        o.unit,
      ),
    };
  },

  select(
    name: string,
    value: string,
    options: readonly SelectOption[],
    o: Common = {},
  ): Control {
    const def = o.def === undefined ? undefined : String(o.def);
    const defLabel = options.find(([v]) => v === def)?.[1];
    return {
      name,
      changed: def !== undefined && value !== def,
      ...(def !== undefined ? { defaultText: o.defText ?? defLabel ?? def } : {}),
      html: html`<span class="fw"
        ><select class="fd" name="${name}" ${def !== undefined ? raw(`data-default="${escapeHtml(def)}"`) : ''} ${common(name, o)}>
          ${optionList(options, value)}
        </select></span
      >`,
    };
  },

  /**
   * A switch. A real checkbox, so it submits with the form and works with no script; `value`
   * is what the handler reads when it is on.
   */
  toggle(
    name: string,
    checked: boolean,
    o: Common & { value?: string; on?: string; off?: string; needs?: { name: string; met: boolean } } = {},
  ): Control {
    const def = o.def === undefined ? undefined : Boolean(o.def);
    const on = o.on ?? 'On';
    const off = o.off ?? 'Off';
    return {
      name,
      changed: def !== undefined && checked !== def,
      ...(def !== undefined ? { defaultText: o.defText ?? (def ? on : off) } : {}),
      html: html`<label class="sw"
          ><input
            type="checkbox"
            role="switch"
            name="${name}"
            value="${o.value ?? 'on'}"
            ${checked ? raw('checked') : ''}
            ${def !== undefined ? raw(`data-default="${def ? '1' : '0'}"`) : ''}
            ${o.needs ? raw(`data-needs="${escapeHtml(o.needs.name)}"${o.needs.met ? '' : ' disabled'}`) : ''}
            ${o.label ? raw(`aria-label="${escapeHtml(o.label)}"`) : ''}
            ${common(name, o)} /><span class="trk"></span><span class="knb"></span></label
        ><span class="sww" data-on="${on}" data-off="${off}" aria-hidden="true"></span>`,
    };
  },

  area(
    name: string,
    value: string,
    o: Common & { rows?: number; maxlength?: number; placeholder?: string; mono?: boolean } = {},
  ): Control {
    const def = o.def === undefined ? undefined : String(o.def);
    return {
      name,
      wide: true,
      changed: def !== undefined && value !== def,
      ...(def !== undefined ? { defaultText: o.defText ?? (def === '' ? 'empty' : truncate(def, 160)) } : {}),
      html: html`<span class="fw"
        ><textarea
          class="fd${o.mono ? ' font-mono' : ''}"
          name="${name}"
          rows="${String(o.rows ?? 4)}"
          ${o.maxlength ? raw(`maxlength="${String(o.maxlength)}"`) : ''}
          ${o.placeholder ? raw(`placeholder="${escapeHtml(o.placeholder)}"`) : ''}
          ${def !== undefined ? raw(`data-default="${escapeHtml(def)}"`) : ''}
          ${common(name, o)}
        >
${value}</textarea
        ></span
      >`,
    };
  },
};

/* ── Rows ──────────────────────────────────────────────────────────────── */

export interface RowOptions {
  /** The setting's name, in plain words. */
  label: string;
  /** One line: what it does. */
  hint?: string | SafeHtml | undefined;
  control?: Control | SafeHtml;
  /** The row's address within the page. Defaults to the control's name, then the label. */
  id?: string;
  /** Said in amber under the hint: something about this setting needs attention. */
  warn?: string | SafeHtml | undefined;
  /** Why the control cannot be used, and what has to be done first (point 8c). */
  blocked?: string | SafeHtml | undefined;
  /** Let the control take the room it needs instead of the control column's width. */
  free?: boolean;
  /** Let the text column run wider, for a row with no control. */
  wideText?: boolean;
  /** The picture of the channel or group the row is about. */
  face?: SafeHtml | undefined;
}

function isControl(value: Control | SafeHtml | undefined): value is Control {
  return value !== undefined && !(value instanceof SafeHtml);
}

/** One ruled row: a setting, or one fact, or one thing with its action. */
export function row(o: RowOptions): SafeHtml {
  const control = o.control;
  const ctl = isControl(control) ? control : undefined;
  const id = o.id ?? (ctl?.name ? `s-${slug(ctl.name)}` : `s-${slug(o.label)}`);
  const inner = ctl ? ctl.html : (control as SafeHtml | undefined);
  const defaultNote =
    ctl?.defaultText !== undefined
      ? html`<span class="df${ctl.changed ? ' on' : ''}" data-default-note>Changed. Default: ${ctl.defaultText}</span>`
      : '';
  return html`<div class="rw${o.face ? ' pic' : ''}" id="${id}" data-find="${o.label}" data-hint="${truncate(plain(o.hint), 200)}"${ctl?.changed ? raw(' data-changed') : ''}>
    <div class="rl${o.wideText || inner === undefined ? ' rl-wide' : ''}">
      ${o.face ?? ''}
      <span class="rn"><span>${o.label}</span><span class="chg">unsaved</span></span>
      ${o.hint ? html`<span class="rh">${o.hint}</span>` : ''}
      ${o.warn ? html`<span class="rwn">${o.warn}</span>` : ''}
      ${o.blocked ? html`<span class="rwn" data-blocked>${o.blocked}</span>` : ''}
      ${defaultNote ? html`<span class="dfw">${defaultNote}</span>` : ''}
    </div>
    ${inner === undefined ? '' : html`<div class="rc${ctl?.wide ? ' rc-wide' : ''}${o.free ? ' rc-free' : ''}">${inner}</div>`}
  </div>`;
}

/* ── Sections ──────────────────────────────────────────────────────────── */

/** Who a section's settings hold for: `'bot'`, `'all'`, or words for anything else (a channel, a stream). */
export type Scope = string;

export function scopeText(scope: Scope, botName?: string | null): string {
  if (scope === 'bot') return botName ? `This bot: ${botName}` : 'This bot';
  if (scope === 'all') return 'All bots';
  return scope;
}

export interface FormSpec {
  action: string;
  csrf: string;
  /** Hidden fields the handler reads: which section, which bot. */
  hidden?: Record<string, string | number | null | undefined>;
  /** The no-script button's words. */
  save?: string;
  /** An id, so a control elsewhere on the page can belong to this form. */
  id?: string;
  /** The form sends a file. It keeps its own button and stays out of the save bar. */
  multipart?: boolean;
  /** The form is an action and not a set of settings: it keeps its own button. */
  action_only?: boolean;
  /** One of the rows holds the button, because it asks first or says why it cannot be used. */
  own_button?: boolean;
}

export interface SectionOptions {
  title: string;
  /** One line: what the section is for. */
  purpose?: string | SafeHtml;
  scope?: Scope;
  /** The selected bot's name, said beside "This bot". */
  botName?: string | null;
  /** The section's address within the page. Defaults to its title. */
  id?: string;
  /** Given, the rows are settings saved together. */
  form?: FormSpec;
  /** The ordinary rows. */
  rows?: (SafeHtml | null | false | '')[];
  /** The special ones, in the section's own closed "Advanced". */
  advanced?: (SafeHtml | null | false | '')[];
  /** Anything that is not a row, below the rows: a table, a note. */
  body?: SafeHtml;
  /** At the right end of the band: a link or a small action. */
  aside?: SafeHtml;
  /** The picture of the channel or group the section is about. */
  face?: SafeHtml | undefined;
}

function present(list: (SafeHtml | null | false | '')[] | undefined): SafeHtml[] {
  return (list ?? []).filter((item): item is SafeHtml => typeof item === 'object' && item !== null);
}

/** The head of a section: its name and its one line, and quietly at the right whom it holds for. */
export function band(o: Pick<SectionOptions, 'title' | 'purpose' | 'scope' | 'botName' | 'aside' | 'face'>): SafeHtml {
  return html`<div class="bn">
    ${o.face ?? ''}
    <div class="bnm">
      <h2 class="bh">${o.title}</h2>
      ${o.purpose ? html`<p class="sp">${o.purpose}</p>` : ''}
    </div>
    ${o.scope || o.aside
      ? html`<div class="bx">
          ${o.aside ?? ''}
          ${o.scope ? html`<span class="sc" data-scope="${o.scope === 'bot' || o.scope === 'all' ? o.scope : 'other'}">${scopeText(o.scope, o.botName)}</span>` : ''}
        </div>`
      : ''}
  </div>`;
}

/** One section of a page. */
export function section(o: SectionOptions): SafeHtml {
  const rows = present(o.rows);
  const advanced = present(o.advanced);
  const id = o.id ?? slug(o.title);
  const changedInAdvanced = advanced.filter((r) => r.value.includes(' data-changed')).length;
  const advancedBlock =
    advanced.length > 0
      ? html`<details class="adv" data-dz id="${id}-advanced">
          <summary class="rw">
            <span>Advanced</span>
            <span class="adv-n"
              >${String(advanced.length)} setting${advanced.length === 1 ? '' : 's'}${changedInAdvanced > 0
                ? html`, <span class="adv-c">${String(changedInAdvanced)} changed from the default</span>`
                : ', all at their defaults'}</span
            >
            <svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg>
          </summary>
          <div class="dzc"><div>${advanced}</div></div>
        </details>`
      : '';

  const inner = html`${band(o)}${rows}${advancedBlock}${o.body ?? ''}`;

  if (!o.form) {
    return html`<section class="sec" id="${id}" data-section="${o.title}">${inner}</section>`;
  }
  const f = o.form;
  const settings = !f.multipart && !f.action_only && !f.own_button;
  return html`<section class="sec" id="${id}" data-section="${o.title}">
    <form
      method="post"
      action="${f.action}"
      ${f.id ? raw(`id="${escapeHtml(f.id)}"`) : ''}
      ${f.multipart ? raw('enctype="multipart/form-data"') : ''}
      ${settings ? raw('data-save') : ''}
    >
      <input type="hidden" name="_csrf" value="${f.csrf}" />
      ${Object.entries(f.hidden ?? {}).map(([name, value]) =>
        value === null || value === undefined
          ? ''
          : html`<input type="hidden" name="${name}" value="${String(value)}" />`,
      )}
      ${inner}
      ${f.own_button
        ? ''
        : html`<div class="sa${settings ? ' sa-nojs' : ''}">
        <button type="submit" class="bt b1">${symbolFor(f.save ?? 'Save')}${f.save ?? 'Save'}</button>
      </div>`}
    </form>
  </section>`;
}

/* ── Notices, tags, tiles, tables ──────────────────────────────────────── */

/** A line across the page. `warn` is amber: something needs the operator. */
export function notice(
  tone: 'warn' | 'ok' | 'plain',
  title: string | SafeHtml,
  detail?: string | SafeHtml,
  action?: SafeHtml,
): SafeHtml {
  return html`<div class="nb nb-${tone}" role="${tone === 'warn' ? 'alert' : 'status'}"${tone === 'warn' ? raw(' data-error') : ''}>
    <div class="nbm">
      <span class="nbt">${tone === 'warn' ? html`<span class="dot" aria-hidden="true"></span>` : ''}<span>${title}</span></span>
      ${detail ? html`<span class="nbd">${detail}</span>` : ''}
    </div>
    ${action ?? ''}
  </div>`;
}

/** The line a page shows after a form was saved the plain way, or refused. */
export function flash(query: { saved?: string; error?: string; ok?: string } | undefined): SafeHtml {
  if (!query) return html``;
  if (query.error) return notice('warn', 'Not saved', query.error);
  if (query.saved !== undefined || query.ok !== undefined) {
    return notice('ok', query.ok && query.ok !== '1' ? query.ok : 'Saved');
  }
  return html``;
}

export type Tone = 'green' | 'red' | 'amber' | 'slate' | 'blue';

/**
 * A small label, never framed: a frame is a button. The tones are: on (the accent), warning
 * (amber), and plain.
 */
export function badge(text: string, tone: Tone = 'slate'): SafeHtml {
  const cls = tone === 'green' ? 'tag tag-on' : tone === 'red' || tone === 'amber' ? 'tag tag-warn' : 'tag';
  return html`<span class="${cls}">${text}</span>`;
}

export function tag(text: string, kind: 'on' | 'off' | 'warn' | 'plain' = 'plain'): SafeHtml {
  return html`<span class="tag${kind === 'plain' ? '' : ` tag-${kind}`}">${text}</span>`;
}

/**
 * Something is at work at this moment and will be done by itself. The page looks more often while one of
 * these stands on it (`assets/panel-renew.js`).
 */
export function atWork(text: string): SafeHtml {
  return html`<span class="tag tag-work" data-soon>${text}</span>`;
}

/** A status tile: label, value, and the one line that says what it means. */
export function statusTile(label: string, value: string, note?: string): SafeHtml {
  return html`<div class="tc">
    <span class="tcl">${label}</span>
    <span class="tcv">${value}</span>
    ${note ? html`<span class="tcn">${note}</span>` : null}
  </div>`;
}

export function statusTiles(tiles: readonly SafeHtml[]): SafeHtml {
  return html`<div class="tl">${[...tiles]}</div>`;
}

/** Label and value, ruled. */
export function factList(
  rows: readonly (readonly [string, string | SafeHtml])[],
  _columns: 1 | 2 = 2,
): SafeHtml {
  return html`<dl class="kv">
    ${rows.map(
      ([label, value]) => html`<div>
        <dt>${label}</dt>
        <dd>${value}</dd>
      </div>`,
    )}
  </dl>`;
}

/** A table that scrolls sideways by itself on a narrow screen instead of the page. */
export function table(head: readonly (string | SafeHtml)[], body: readonly SafeHtml[], minWidth = 620): SafeHtml {
  return html`<div class="tw">
    <table class="t" style="min-width:${String(minWidth)}px">
      <thead>
        <tr>
          ${head.map((h) => html`<th scope="col">${h}</th>`)}
        </tr>
      </thead>
      <tbody>
        ${[...body]}
      </tbody>
    </table>
  </div>`;
}

/**
 * A POST that does one thing.
 *
 * The CSRF field is not optional and not the caller's to forget. `confirm` asks first, in the
 * button's own place, and without a script on a page of its own (see `panel/ask.ts`).
 */
export function actionForm(opts: {
  action: string;
  csrf: string;
  label: string;
  fields?: Record<string, string | number>;
  tone?: 'primary' | 'quiet' | 'danger';
  confirm?: Question;
  small?: boolean;
  disabled?: boolean;
  /** Said beside the button for as long as the answer takes, for a step that may take long. */
  waits?: string;
}): SafeHtml {
  const tone = opts.tone ?? 'quiet';
  const cls = tone === 'primary' ? 'b1' : tone === 'danger' ? 'b3' : 'b2';
  return html`<form method="post" action="${opts.action}" class="admin-action-form" ${opts.waits === undefined ? '' : html`data-waits="${opts.waits}"`}>
    <input type="hidden" name="_csrf" value="${opts.csrf}" />
    ${Object.entries(opts.fields ?? {}).map(
      ([name, value]) => html`<input type="hidden" name="${name}" value="${String(value)}" />`,
    )}
    <button
      type="submit"
      class="bt ${cls}${opts.small ? ' bt-s' : ''}"
      ${asks(opts.confirm)}
      ${opts.disabled ? raw('disabled') : ''}
    >
      ${symbolFor(opts.label)}${opts.label}
    </button>
  </form>`;
}

/**
 * What leads to another page and stands where a control stands. It does nothing by itself, so it
 * is never in the accent colour: a light grey button, and the stylesheet gives it its arrow.
 */
export function linkButton(href: string, label: string): SafeHtml {
  return html`<a class="bt b2" href="${href}">${label}</a>`;
}

/** The same, where a row or a band ends in it. */
export function textLink(href: string, label: string): SafeHtml {
  return linkButton(href, label);
}

