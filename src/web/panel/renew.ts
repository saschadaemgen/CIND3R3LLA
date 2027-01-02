/**
 * A page that renews itself (CCB-S6-079, D-366). The rule is for every page of the panel, and no page does
 * anything for it: each carries a mark made from what it says, its script (`assets/panel-renew.js`) asks
 * for it again with that mark, and where nothing changed the answer is empty.
 *
 * Such a request is nobody being there. It does not lengthen a session, is not counted as a page somebody
 * looked at, and does not change which bot is being edited.
 */

import { createHash } from 'node:crypto';

export const RENEW_HEADER = 'x-panel-renew';
/** The bot the open page shows. Another tab may have gone on to another one. */
export const BOT_HEADER = 'x-panel-bot';
/** Stands in a page until its mark is known. */
export const RENEW_MARKER = 'data-renew=""';

type Asks = { method: string; headers: Record<string, unknown> };
export const isRenewal = (req: Asks): boolean => req.method === 'GET' && typeof req.headers[RENEW_HEADER] === 'string';
export function botShown(req: Asks): number | null {
  const given = Number(req.headers[BOT_HEADER]);
  return Number.isSafeInteger(given) && given > 0 ? given : null;
}

/** What the page says, in few letters: its own part, its title, and the dots in the menu. */
export function markOf(page: string): string {
  const from = page.indexOf('data-page-layer');
  const to = page.lastIndexOf('<span id="page-end"');
  const dots = page.match(/data-wd="[^"]*" data-on/gu)?.join('') ?? '';
  const title = /<title>([^<]*)/u.exec(page)?.[1] ?? '';
  return createHash('sha256').update(`${title}\n${dots}\n${page.slice(from, to)}`).digest('base64url').slice(0, 16);
}

/* ── For the check ─────────────────────────────────────────────────────────── */

/** Words of a state that changes by itself. Read from what stands on a page and not from its code. */
export const CHANGES_BY_ITSELF =
  /(?<![\p{L}-])(?:waiting|waits?|running|starting|checking|looking|connected|connecting|queued|sent|sending|last seen|pending|being read|in progress|arriving|telling|requested|not yet)(?![\p{L}-])/iu;
/** Why this page would stand still, or null where it renews itself. */
export function standsStill(page: string): string | null {
  const mark = /data-page-layer data-renew="([^"]*)"/u.exec(page)?.[1];
  if (mark === undefined) return 'it has no mark';
  if (mark === '') return 'its mark is empty';
  if (!page.includes('/assets/panel-renew.js')) return 'its script is missing';
  // On a screen of its own behind a button it is left alone. In the page itself it cannot be taken over.
  const setup = page.indexOf('data-setup-form');
  return setup >= 0 && !page.slice(0, setup).includes('data-add-screen') ? 'its steps are laid out by their own script, so it cannot be taken over' : null;
}
