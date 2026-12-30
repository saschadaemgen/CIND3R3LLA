/**
 * Asking before something is done (CCB-S6-047, D-312).
 *
 * The browser's own window is used nowhere in the panel. A button that needs a question carries it:
 * with a script the button turns into the answer in its place (`assets/panel.js`), without one the
 * question comes as a page of its own, made here. Both send `confirmed=yes`, and nothing else does,
 * so a route whose step must not run unasked looks for that.
 */

import { escapeHtml, html, page, raw, type SafeHtml } from '../html.js';

export interface Question {
  /** What happens, as a question, with what is gone for good and what stays. */
  ask: string;
  /** The answer, which names what happens: "Yes, remove it". Never only "OK". */
  yes: string;
  /** What the button says afterwards, in a word or two: "Removed". */
  done: string;
  /** What is no longer there afterwards and closes: a selector, looked for outwards from the button. */
  gone?: string;
  /** No question while this field holds this value: choosing what is chosen already changes nothing. */
  unless?: { field: string; value: string };
}

export const KEEP = 'Keep it';
/** The button's own field. A script takes it out, so where it arrives nobody has been asked yet. */
export const ASK_FIELD = '_ask';
export const CONFIRMED = 'confirmed';

/** What a button carries that asks first. `{field}` in the question stands for what is chosen there. */
export function asks(q: Question | undefined): SafeHtml | '' {
  if (q === undefined) return '';
  const a = (name: string, value: string): string => ` ${name}="${escapeHtml(value)}"`;
  return raw(
    `name="${ASK_FIELD}" value="${escapeHtml(`${q.ask}\n${q.yes}`)}"` +
      a('data-ask', q.ask) +
      a('data-yes', q.yes) +
      a('data-done', q.done) +
      (q.gone === undefined ? '' : a('data-gone', q.gone)) +
      (q.unless === undefined ? '' : a('data-ask-unless', `${q.unless.field}=${q.unless.value}`)),
  );
}

/** Whether the question before a step was answered. `confirm=on` is what a ticked box used to send. */
export const wasAsked = (body: unknown): boolean => {
  const b = (body ?? {}) as Record<string, unknown>;
  return b[CONFIRMED] === 'yes' || b['confirm'] === 'on';
};

/** The question a form without a script brings along, or null. */
export function questionIn(body: unknown): { ask: string; yes: string } | null {
  const said = ((body ?? {}) as Record<string, unknown>)[ASK_FIELD];
  if (typeof said !== 'string') return null;
  const cut = said.lastIndexOf('\n');
  // One that depends on what was chosen is asked by the route itself, with the names in it.
  return cut > 0 && !/\{\w+\}/.test(said) ? { ask: said.slice(0, cut).trim(), yes: said.slice(cut + 1).trim() } : null;
}

/* ── the page of its own ──────────────────────────────────────────────────── */

const LAST = new Map<string, string>();
const MOST = 200;

/** The page a session looked at last, so that "Keep it" leads back to it. No address is sent along. */
export function lookedAt(session: string, url: string): void {
  LAST.delete(session);
  if (LAST.size >= MOST) LAST.delete(LAST.keys().next().value as string);
  const u = new URL(url, 'http://panel');
  for (const name of ['saved', 'error', 'ok', 'notice', 'note', 'problem', 'totp', 'groupLink', 'done']) u.searchParams.delete(name);
  LAST.set(session, u.pathname + u.search);
}

export function askPage(
  session: { sessionId: string; csrfToken: string },
  action: string,
  body: unknown,
  q: { ask: string; yes: string },
  stepUpRequired = false,
): string {
  const fields = Object.entries((body ?? {}) as Record<string, unknown>).filter(
    ([name]) => name !== ASK_FIELD && name !== CONFIRMED && name !== '_csrf',
  );
  const hidden = fields.flatMap(([name, value]) =>
    (Array.isArray(value) ? value : [value])
      .filter((v): v is string => typeof v === 'string')
      .map((v) => html`<input type="hidden" name="${name}" value="${v}" />`),
  );
  const cut = q.ask.indexOf('?') + 1;
  return page({
    title: 'Before this is done',
    csrfToken: session.csrfToken,
    stepUpRequired,
    body: html`<div class="ph">
        <span class="pk">Before this is done</span>
        <h1>${cut > 0 ? q.ask.slice(0, cut) : q.ask}</h1>
        ${cut > 0 && q.ask.length > cut ? html`<p>${q.ask.slice(cut).trim()}</p>` : ''}
      </div>
      <form method="post" action="${action}" class="sa" data-asked>
        <input type="hidden" name="_csrf" value="${session.csrfToken}" />
        ${hidden}
        <input type="hidden" name="${CONFIRMED}" value="yes" />
        <button type="submit" class="bt b3">${q.yes}</button>
        <a class="bt b2" href="${LAST.get(session.sessionId) ?? '/home'}">${KEEP}</a>
      </form>`,
  });
}

/* ── the answer to the script ─────────────────────────────────────────────── */

/**
 * The header the panel's script sends with a step, to be told instead of led somewhere. It holds the
 * path of the page the step was pressed on, or `1` where only the outcome is wanted.
 */
export const ASK_HEADER = 'x-panel-ask';
/** Whether the panel's script sent this, and wants to be told. The only place that asks. */
export const byScript = (req: { headers: Record<string, unknown> }): boolean => typeof req.headers[ASK_HEADER] === 'string';
/** The outcome, where the answer itself is the page as it is now (CCB-S6-059). */
export const ANSWER_HEADER = 'x-panel-answer';
/** A web server in front holds the head of an answer in a few kilobytes. More words than this go into the body. */
const MOST_IN_HEAD = 2000;

export interface Outcome {
  to: string;
  refused: string | null;
  said: string | null;
}

/** The outcome for the head of an answer, or null where it is too long for one. */
export function inHead(o: Outcome): string | null {
  const text = encodeURIComponent(JSON.stringify(o));
  return text.length <= MOST_IN_HEAD ? text : null;
}

/** What a page says about the step that led to it. The script says it beside the step instead. */
const SAID = ['saved', 'ok', 'notice', 'note', 'error', 'problem'];

/** The page a step leads to, without what it would say about the step. Null when it is another page than `path`. */
export function samePage(to: string, path: unknown): string | null {
  const u = new URL(to, 'http://panel');
  if (typeof path !== 'string' || !path.startsWith('/') || u.pathname !== path) return null;
  for (const name of SAID) u.searchParams.delete(name);
  return u.pathname + u.search;
}
const CODE = /^[\w.:-]{1,64}$/;

/**
 * What a route's "go there and say this" means for the row it was asked in: refused and why, or
 * done and what was said about it. `location` still holds the words (see `said.ts`).
 */
export function outcomeOf(location: string): { refused: string | null; said: string | null } {
  const q = new URL(location, 'http://panel').searchParams;
  const words = (names: readonly string[], codes: boolean): string | null => {
    for (const name of names) {
      const v = q.get(name);
      if (v !== null && v !== '' && (codes || !CODE.test(v))) return v;
    }
    return null;
  };
  return { refused: words(['error', 'problem'], true), said: words(['notice', 'note', 'ok', 'saved'], false) };
}
