/**
 * Adding one more of something, the same way everywhere (CCB-S6-049, D-313).
 *
 * A page shows what is there. What sets up something new is no part of it: one button at the right of
 * the page's head opens a full screen that unfolds from it, and folds back into it afterwards. The
 * screen is in the page from the start, unseen, so its fields are found by the search and the page's
 * own scripts reach them. Without a script the button leads to `?add=1`, where the same form is a page
 * of its own.
 *
 * `assets/panel.js` opens, closes and sends it. A refusal is said in the screen, with everything that
 * was typed still there; what was added slides into the list and lights up.
 */

import { escapeHtml, html, raw, type SafeHtml } from '../html.js';
import { notice, pageHead, symbolFor } from '../views/ui.js';

export interface Adder {
  /** The screen's id, which is also what a `#fragment` to it is called. */
  id: string;
  /** What the button says, and the head of the screen: "Add a channel". */
  label: string;
  /** One or two sentences under the head: what it is, and what happens then. */
  lead: string | SafeHtml;
  /** The page it belongs to, in the panel's structure. */
  page: string;
  /** The page's address, without a query. */
  at: string;
  /** Where the form is a page of its own, when that is not `?add=1`. */
  own?: string;
  /** Kept on the way, `bot=3`. */
  query?: string | undefined;
  action: string;
  csrf: string;
  hidden?: Record<string, string | number>;
  /** The main button: "Add this channel". */
  save: string;
  /** What is said beside the new thing: "Added". */
  done?: string;
  /** The form's id, for a script that looks for it. */
  formId?: string;
  /** The fields. */
  rows?: readonly SafeHtml[];
  /** The special ones, closed. */
  more?: readonly SafeHtml[];
  /** A form that brings everything itself, buttons included, in the place of the one made here. */
  form?: SafeHtml;
  /** Anything that is not a field. */
  body?: SafeHtml;
  /** The buttons, where one is not enough. "Cancel" is always there. */
  buttons?: SafeHtml;
  /** Nothing can be added now: why, and what to do first. It stands in the place of the form. */
  blocked?: string | SafeHtml | null;
  /** The buttons come together with the parts marked `data-found`, and not before. */
  later?: boolean;
  /** Room for something wide. */
  wide?: boolean;
  /** Further steps of the screen, which a script shows. */
  steps?: SafeHtml;
}

const CROSS = raw('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>');

const address = (a: Pick<Adder, 'at' | 'query' | 'own'>, add: boolean): string => {
  if (add && a.own !== undefined) return a.own;
  const q = [a.query, add ? 'add=1' : undefined].filter(Boolean).join('&');
  return q === '' ? a.at : `${a.at}?${q}`;
};

/** The one button of a page's head. */
export function addButton(a: Pick<Adder, 'id' | 'label' | 'at' | 'query' | 'own'>): SafeHtml {
  return html`<a class="bt b1 solid add" href="${address(a, true)}" data-add="${a.id}">${symbolFor('Add')}${a.label}</a>`;
}

function fields(a: Adder, own: boolean): SafeHtml {
  if (a.blocked) {
    return html`<p class="lead" data-blocked>${a.blocked}</p>
      ${own ? '' : html`<div class="do"><button type="button" class="bt b2" data-add-close>Close</button></div>`}`;
  }
  if (a.form) return a.form;
  const buttons = html`<div class="do">
    ${a.buttons ?? html`<button type="submit" class="bt b1 solid">${a.save}</button>`}
    ${own
      ? html`<a class="bt b2" href="${address(a, false)}">Cancel</a>`
      : html`<button type="button" class="bt b2" data-add-close>Cancel</button>`}
  </div>`;
  return html`<form
    method="post"
    action="${a.action}"
    ${a.formId ? raw(`id="${escapeHtml(a.formId)}"`) : ''}
    data-add-form
    data-done="${a.done ?? 'Added'}"
  >
    <input type="hidden" name="_csrf" value="${a.csrf}" />
    ${Object.entries(a.hidden ?? {}).map(([name, value]) => html`<input type="hidden" name="${name}" value="${String(value)}" />`)}
    ${[...(a.rows ?? [])]}
    ${a.body ?? ''}
    ${a.more && a.more.length > 0
      ? html`<details class="adv" data-dz id="${a.id}-more">
          <summary class="rw">
            <span>Advanced</span>
            <svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg>
          </summary>
          <div class="dzc"><div>${[...a.more]}</div></div>
        </details>`
      : ''}
    <div class="errw"><p class="err" role="alert" data-add-error></p></div>
    ${a.later ? html`<div class="unf" data-found><div>${buttons}</div></div>` : buttons}
  </form>`;
}

/** The full screen, unseen until its button is pressed. */
export function addScreen(a: Adder): SafeHtml {
  return html`<div class="fs${a.wide ? ' fs-wide' : ''}" id="${a.id}" role="dialog" aria-modal="true" aria-labelledby="${a.id}-head" data-section="${a.label}" data-add-screen hidden>
    <button type="button" class="fs-x" data-add-close aria-label="Close">${CROSS}</button>
    <div class="fs-in">
      <div class="pg on" data-add-step="form">
        <h2 id="${a.id}-head">${a.label}</h2>
        <p class="lead">${a.lead}</p>
        ${fields(a, false)}
      </div>
      ${a.steps ?? ''}
    </div>
  </div>`;
}

/** The same form as a page of its own: `?add=1`, for whoever has no script. */
export function addPage(a: Adder, refused?: string): SafeHtml {
  return html`${pageHead(a.page, { title: a.label, purpose: a.lead, back: { href: address(a, false), label: 'back to the list' } })}
    ${refused ? notice('warn', 'Nothing was added', refused) : ''}
    <div class="fs-own${a.wide ? ' fs-wide' : ''}">${fields(a, true)}</div>`;
}
