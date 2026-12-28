/**
 * What a page says after a form, kept here instead of in its address (CCB-S6-040).
 *
 * A route answers a form with "go to this page, and say this". The words used to ride in the
 * address, so they stood in the log of the web server and in the browser's history, and an
 * address somebody else made up could put any sentence into the panel. The routes still say it
 * the same way; on its way out {@link keepSaid} takes the words out of the address and leaves a
 * mark, and {@link restoreSaid} puts them back for the page. A mark holds for the session it was
 * made for. Words that arrive in an address without a mark are not shown.
 */

import { randomBytes } from 'node:crypto';

/** Always words, whatever they look like. */
const WORDS = ['error', 'notice', 'problem', 'note', 'groupLink', 'totp'] as const;
/** A short code in most places and words in some: only the words are kept back. */
const CODE_OR_WORDS = ['ok', 'saved'] as const;
/** Read once: the picture a sign-in secret is scanned from. */
const ONCE = new Set<string>(['totp']);

const CODE = /^[\w.:-]{1,64}$/;
const MARK = /^~[0-9a-f]{16}$/;
const HOLD_MS = 15 * 60_000;
const MOST = 500;

interface Kept {
  session: string;
  name: string;
  text: string;
  until: number;
}

const kept = new Map<string, Kept>();

function keep(session: string, name: string, text: string): string {
  const now = Date.now();
  for (const [mark, k] of kept) if (k.until < now || kept.size >= MOST) kept.delete(mark);
  const mark = `~${randomBytes(8).toString('hex')}`;
  kept.set(mark, { session, name, text, until: now + HOLD_MS });
  return mark;
}

function take(session: string, name: string, mark: string): string | undefined {
  const k = kept.get(mark);
  if (!k || k.session !== session || k.name !== name || k.until < Date.now()) return undefined;
  if (ONCE.has(name)) kept.delete(mark);
  return k.text;
}

const isWord = (name: string): boolean => (WORDS as readonly string[]).includes(name);
const PARAMS = new RegExp(`([?&])(${[...WORDS, ...CODE_OR_WORDS].join('|')})=([^&#]*)`, 'g');

/** The address a form is answered with, its words replaced by marks. */
export function keepSaid(session: string, location: string): string {
  return location.replace(PARAMS, (whole, sep: string, name: string, coded: string) => {
    let text: string;
    try {
      text = decodeURIComponent(coded.replace(/\+/g, ' '));
    } catch {
      text = coded;
    }
    if (text === '' || MARK.test(text) || (!isWord(name) && CODE.test(text))) return whole;
    return `${sep}${name}=${keep(session, name, text)}`;
  });
}

/** The parameters of a page, its marks replaced by the words. Changes the object it is given. */
export function restoreSaid(session: string, query: Record<string, unknown>): void {
  for (const name of [...WORDS, ...CODE_OR_WORDS]) {
    if (!(name in query)) continue;
    const all = query[name];
    const value: unknown = Array.isArray(all) ? all[all.length - 1] : all;
    const text = typeof value !== 'string' ? undefined
      : MARK.test(value) ? take(session, name, value)
      : !isWord(name) && CODE.test(value) ? value
      : undefined;
    if (text === undefined) delete query[name];
    else query[name] = text;
  }
}
