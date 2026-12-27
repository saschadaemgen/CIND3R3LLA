/**
 * The parts every page of the Admin Panel is built from (CCB-S6-035, D-300).
 *
 * A page is a HEAD, then SECTIONS. A section is a band with a small heading, one line that
 * says what it is for, whether it holds for this bot or for all bots, and ruled ROWS. A row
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
import { groupOf, pageById, type PanelPage } from '../panel/structure.js';

export function fmtDate(iso: string | null): string {
  if (!iso) return 'Not available';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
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
      ${purpose ? html`<p>${purpose}</p>` : ''}
    </div>
    ${tabs}`;
}

/** A head for a page outside the structure. Kept for views from before it. */
export function pageHeader(title: string, subtitle?: string): SafeHtml {
  return html`<div class="ph">
    <h1>${title}</h1>
    ${subtitle ? html`<p>${subtitle}</p>` : null}
  </div>`;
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
    options: readonly (readonly [value: string, label: string])[],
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
          ${options.map(
            ([v, label]) => html`<option value="${v}" ${v === value ? raw('selected') : ''}>${label}</option>`,
          )}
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
  hint?: string | SafeHtml;
  control?: Control | SafeHtml;
  /** The row's address within the page. Defaults to the control's name, then the label. */
  id?: string;
  /** Said in amber under the hint: something about this setting needs attention. */
  warn?: string | SafeHtml;
  /** Why the control cannot be used, and what has to be done first (point 8c). */
  blocked?: string | SafeHtml;
  /** Let the control take the room it needs instead of the control column's width. */
  free?: boolean;
  /** Let the text column run wider, for a row with no control. */
  wideText?: boolean;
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
  return html`<div class="rw" id="${id}" data-find="${o.label}" data-hint="${truncate(plain(o.hint), 200)}"${ctl?.changed ? raw(' data-changed') : ''}>
    <div class="rl${o.wideText || inner === undefined ? ' rl-wide' : ''}">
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
}

function present(list: (SafeHtml | null | false | '')[] | undefined): SafeHtml[] {
  return (list ?? []).filter((item): item is SafeHtml => typeof item === 'object' && item !== null);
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

  const band = html`<div class="bn">
    <h2 class="bh">${o.title}</h2>
    ${o.scope ? html`<span class="sc" data-scope="${o.scope === 'bot' || o.scope === 'all' ? o.scope : 'other'}">${scopeText(o.scope, o.botName)}</span>` : ''}
    ${o.aside ? html`<span class="bx">${o.aside}</span>` : ''}
  </div>`;
  const purpose = o.purpose ? html`<p class="sp">${o.purpose}</p>` : '';
  const inner = html`${band}${purpose}${rows}${advancedBlock}${o.body ?? ''}`;

  if (!o.form) {
    return html`<section class="sec" id="${id}" data-section="${o.title}">${inner}</section>`;
  }
  const f = o.form;
  const settings = !f.multipart && !f.action_only;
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
      <div class="sa${settings ? ' sa-nojs' : ''}">
        <button type="submit" class="bt b1">${f.save ?? 'Save'}</button>
      </div>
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
 * A small label. The panel has no colour but amber, so the tones are: on (white), warning
 * (amber), and plain.
 */
export function badge(text: string, tone: Tone = 'slate'): SafeHtml {
  const cls = tone === 'green' ? 'tag tag-on' : tone === 'red' || tone === 'amber' ? 'tag tag-warn' : 'tag';
  return html`<span class="${cls}">${text}</span>`;
}

export function tag(text: string, kind: 'on' | 'off' | 'warn' | 'plain' = 'plain'): SafeHtml {
  return html`<span class="tag${kind === 'plain' ? '' : ` tag-${kind}`}">${text}</span>`;
}

/** A band and what is under it, for content that is not rows. Views from before the rows. */
export function card(title: string, content: SafeHtml, extraCls = ''): SafeHtml {
  return html`<section class="admin-card sec ${extraCls}" id="${slug(title)}" data-section="${title}">
    <h2 class="admin-card-title">${title}</h2>
    ${content}
  </section>`;
}

export function stat(label: string, value: string | number, tone: Tone = 'slate'): SafeHtml {
  return html`<div class="tc">
    <span class="tcl">${label}</span>
    <span class="tcv"${tone === 'red' || tone === 'amber' ? raw(' style="color:#F2C88A"') : ''}>${value}</span>
  </div>`;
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
 * A heading inside a section, with an optional control on the right. Views from before the
 * rows.
 */
export function sectionHeader(opts: {
  title: string;
  eyebrow?: string;
  blurb?: string;
  action?: SafeHtml;
}): SafeHtml {
  return html`<header class="admin-section-header">
    <div>
      ${opts.eyebrow ? html`<span class="admin-section-eyebrow">${opts.eyebrow}</span>` : null}
      <h2 class="admin-section-title">${opts.title}</h2>
      ${opts.blurb ? html`<p class="admin-section-blurb">${opts.blurb}</p>` : null}
    </div>
    ${opts.action ?? null}
  </header>`;
}

/**
 * A POST that does one thing.
 *
 * The CSRF field is not optional and not the caller's to forget. `confirm` asks first, in the
 * browser's own dialog; without a script the step simply runs, as it always did.
 */
export function actionForm(opts: {
  action: string;
  csrf: string;
  label: string;
  fields?: Record<string, string | number>;
  tone?: 'primary' | 'quiet' | 'danger';
  confirm?: string;
  small?: boolean;
  disabled?: boolean;
}): SafeHtml {
  const tone = opts.tone ?? 'quiet';
  const cls = tone === 'primary' ? 'b1' : tone === 'danger' ? 'b3' : 'b2';
  return html`<form method="post" action="${opts.action}" class="admin-action-form">
    <input type="hidden" name="_csrf" value="${opts.csrf}" />
    ${Object.entries(opts.fields ?? {}).map(
      ([name, value]) => html`<input type="hidden" name="${name}" value="${String(value)}" />`,
    )}
    <button
      type="submit"
      class="bt ${cls}${opts.small ? ' bt-s' : ''}"
      ${opts.confirm ? raw(`data-confirm="${escapeHtml(opts.confirm)}"`) : ''}
      ${opts.disabled ? raw('disabled') : ''}
    >
      ${opts.label}
    </button>
  </form>`;
}

/** A link that looks like a button, for going somewhere to settle something. */
export function linkButton(href: string, label: string, tone: 'primary' | 'quiet' = 'quiet'): SafeHtml {
  return html`<a class="bt ${tone === 'primary' ? 'b1' : 'b2'}" href="${href}">${label}</a>`;
}

/** A quiet link at the end of a row or a band. */
export function textLink(href: string, label: string): SafeHtml {
  return html`<a class="tb" href="${href}">${label}</a>`;
}

/* ── The scope panel of pages not yet rewritten in sections ────────────── */

/**
 * One row of a scope panel: a control, where it lives, and who deviates.
 *
 * Deliberately structural rather than tied to either inventory. `SETTING_SCOPES` (interaction
 * settings) and `PLUGIN_SETTING_SCOPES` (capabilities and their bounds) are two tables with
 * two owners, and a third kind will arrive; what an operator needs to read off a page is the
 * same three facts every time, so the RENDERER is shared and the inventories stay separate.
 */
export interface ScopeLine {
  /** What the control is called. A dotted setting path, or a name an operator would use. */
  key: string;
  /**
   * Where the control lives.
   *
   * `other` exists because two of them are NEITHER (CCB-S5-043): a channel's publication
   * switch is per CHANNEL, and the first version of this panel badged it `shared: 2 bot(s)`
   * under the heading "Shared across every bot", above a footer promising that editing it
   * changes two bots. Every word of that was false, the control worked perfectly, and the
   * reason line right beside it said "per CHANNEL, not per bot". That is the D-212 failure
   * exactly, so the panel gained a third answer rather than the wrong one being tolerated.
   */
  scope: 'per-bot' | 'shared' | 'other';
  /** Bots that have been given their own value. Empty for a deployment-wide control. */
  deviatingBotIds: number[];
  /** How many bots read the shared value. Excludes the deviating ones. */
  sharedBotCount: number;
  /** One line: why it lives where it lives. */
  reason: string;
  /**
   * Replaces the derived badge.
   *
   * Required for `other`, which has nothing to derive from, and useful for a per-bot control
   * that is not a setting: "per bot: none set" is the right sentence about an unset override
   * and the wrong one about mappings, where none set means none exist.
   */
  badge?: string;
}

/**
 * WHAT THIS PAGE CHANGES (CCB-S5-041/043, D-213).
 *
 * Lifted out of the Interaction page under CCB-S5-043 so the Bridge page renders the SAME
 * surface rather than a second one beside it. The operator's standing requirement is that it
 * must always be visible which settings are one bot's and which are the deployment's, and he
 * has learned to read this shape: a badge per control, the deviating bots named, and a count
 * on the warning. A page that invented its own version would make him learn it twice, and
 * the two would drift.
 *
 * `switcherHref` builds the per-bot links. Null suppresses them, which is what a page whose
 * bot is chosen by the sidebar switcher wants: two switchers for one choice is the "which of
 * these am I editing" question the panel exists to answer.
 */
export function scopePanel(opts: {
  lines: readonly ScopeLine[];
  bots: readonly { id: number; displayName: string }[];
  selectedBotId: number | null;
  /** Builds the href for a bot's own view, or for the shared view when given null. */
  switcherHref: ((botId: number | null) => string) | null;
  /** Overrides the card title, for a page where "this page" is too broad. */
  title?: string;
}): SafeHtml | null {
  const { lines, bots, selectedBotId, switcherHref } = opts;
  if (lines.length === 0) return null;

  const names = new Map(bots.map((b) => [b.id, b.displayName]));
  const selected = selectedBotId === null ? null : (names.get(selectedBotId) ?? null);
  const perBot = lines.filter((p) => p.scope === 'per-bot');
  const shared = lines.filter((p) => p.scope === 'shared');
  const other = lines.filter((p) => p.scope === 'other');

  const line = (v: ScopeLine): SafeHtml => {
    const deviating = v.deviatingBotIds.map((id) => names.get(id) ?? `bot ${String(id)}`).join(', ');
    const derived =
      v.scope === 'per-bot'
        ? v.deviatingBotIds.length > 0
          ? badge(`per bot: ${String(v.deviatingBotIds.length)} differ`, 'amber')
          : badge('per bot: none set', 'slate')
        : badge(`shared: ${String(v.sharedBotCount)} bot(s)`, 'slate');
    return html`<li class="flex flex-wrap items-baseline gap-2 py-0.5">
      <code class="text-xs text-slate-800">${v.key}</code>
      ${v.badge === undefined ? derived : badge(v.badge, 'blue')}
      <span class="text-xs text-slate-500">${v.reason}</span>
      ${v.deviatingBotIds.length > 0
        ? html`<span class="text-xs text-amber-800">Set for ${deviating}.</span>`
        : null}
    </li>`;
  };

  return card(
    opts.title ?? 'What this page changes',
    html`
      ${bots.length > 1
        ? html`<div class="mb-3 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
            <p>
              Editing <strong>${selected ?? 'the shared settings'}</strong>.
              ${selected === null
                ? html`Saving here changes the shared value, which reaches every bot that has
                    not been given its own.`
                : html`Saving a per-bot setting here changes <strong>${selected}</strong> only;
                    the others keep what they have.`}
            </p>
            ${switcherHref === null
              ? null
              : html`<p class="mt-2 flex flex-wrap gap-2">
                  <a
                    class="rounded-lg px-2 py-1 text-xs ${selectedBotId === null
                      ? 'bg-slate-900 font-medium text-white'
                      : 'border border-slate-300 text-slate-700'}"
                    href="${switcherHref(null)}"
                    >Shared</a
                  >
                  ${bots.map(
                    (b) =>
                      html`<a
                        class="rounded-lg px-2 py-1 text-xs ${b.id === selectedBotId
                          ? 'bg-slate-900 font-medium text-white'
                          : 'border border-slate-300 text-slate-700'}"
                        href="${switcherHref(b.id)}"
                        >${b.displayName}</a
                      >`,
                  )}
                </p>`}
          </div>`
        : null}

      ${perBot.length > 0
        ? html`<div>
            <h4 class="text-xs font-bold uppercase tracking-wide text-slate-500">Set per bot</h4>
            <ul class="mt-1">${perBot.map((p) => line(p))}</ul>
          </div>`
        : null}

      ${shared.length > 0
        ? html`<div class="${perBot.length > 0 ? 'mt-3' : ''}">
            <h4 class="text-xs font-bold uppercase tracking-wide text-slate-500">
              Shared across every bot
            </h4>
            <ul class="mt-1">${shared.map((p) => line(p))}</ul>
            <p class="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              These cannot be set for one bot, and the reason is beside each one. Editing any of
              them changes <strong>${String(bots.length)}</strong> bot(s).
            </p>
          </div>`
        : null}

      ${other.length > 0
        ? html`<div class="${perBot.length > 0 || shared.length > 0 ? 'mt-3' : ''}">
            <h4 class="text-xs font-bold uppercase tracking-wide text-slate-500">
              Neither: not a per-bot setting and not a deployment one
            </h4>
            <ul class="mt-1">${other.map((p) => line(p))}</ul>
            <p class="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Switching the bot above changes nothing about these. What each one acts on is
              beside it.
            </p>
          </div>`
        : null}
    `,
  );
}

