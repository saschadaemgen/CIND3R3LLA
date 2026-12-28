/**
 * A message's text as the website draws it: her words, the foot under them, and links as
 * links (CCB-S6-029 part 2, D-292). Pure; the row and the full view both draw from it.
 *
 * WHICH LINES ARE THE FOOT IS NOT DECIDED HERE. It is on the row (`foot_lines`, migration
 * 093), written by the application that appended them. This file never looks at a sign or a
 * wording to find out.
 */

import { cut as cutText } from './cut.js';
import type { FormattedRun, PublicItem } from '../../db/public-archive.js';

/** A piece of a line: plain, formatted (`f` is SimpleX's own name for it), or a link. */
export interface Piece {
  t: string;
  f?: string;
  href?: string;
}

/** Consecutive lines that belong together: hers, or the foot. */
export interface Block {
  foot: boolean;
  lines: Piece[][];
}

/**
 * The foot in the row of either look: the size and the colour of the time stamp, in the body's
 * typeface. No box and no line, the stream is flat rows.
 */
export const FOOT_CSS = `.body .foot{display:block;margin-top:10px;font-size:13px;line-height:18px;color:var(--muted);white-space:normal;overflow-wrap:anywhere}
.body .foot>span{display:block}
.body .foot a{color:inherit;text-underline-offset:2px}
.body .foot a:hover{color:var(--fg)}`;

/** `[text](https://…)`. One pair of round brackets inside an address is part of it. */
const LINK = /\[([^[\]\n]{1,200})\]\((https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)/g;

/** A source as the application writes it, `site.com [1](https://site.com/page)`. */
const SOURCE = /([^\s,[\]()]+) \[\d{1,2}\]\((https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)/g;

/** The site's name in an address, as the source line prints it; '' when it is not an address. */
function siteName(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** The runs of each line. No run of SimpleX's has to end where a line does. */
function linesOf(runs: readonly FormattedRun[]): FormattedRun[][] {
  const lines: FormattedRun[][] = [[]];
  for (const run of runs) {
    run.t.split('\n').forEach((t, i) => {
      if (i > 0) lines.push([]);
      if (t !== '') lines[lines.length - 1]?.push({ f: run.f, t });
    });
  }
  return lines;
}

/** The part of a line between two characters, with the formatting it has there. */
function cut(line: readonly FormattedRun[], from: number, to: number): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const run of line) {
    const t = run.t.slice(Math.max(0, from - at), Math.max(0, to - at));
    if (t !== '') out.push(run.f === null ? { t } : { t, f: run.f });
    at += run.t.length;
  }
  return out;
}

/** A line with every match drawn as a link and the rest as it was. */
function withLinks(
  line: readonly FormattedRun[],
  pattern: RegExp,
  isLink: (label: string, url: string, at: number) => boolean,
): Piece[] {
  const text = line.map((r) => r.t).join('');
  const out: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(pattern)) {
    const label = m[1] ?? '';
    const href = m[2] ?? '';
    if (siteName(href) === '' || !isLink(label, href, m.index)) continue;
    out.push(...cut(line, at, m.index), { t: label, href });
    at = m.index + m[0].length;
  }
  out.push(...cut(line, at, text.length));
  return out;
}

/**
 * SimpleX itself refuses a link whose text has a dot in it, because `[bank.com](https://…)`
 * can lead anywhere. A text it did parse is taken at its word; for any other the same refusal
 * holds here, so nothing is a link on the website that is not one in the chat.
 */
function bodyLine(line: readonly FormattedRun[]): Piece[] {
  const formatAt = (at: number): string | null => {
    let end = 0;
    for (const run of line) {
      end += run.t.length;
      if (at < end) return run.f;
    }
    return null;
  };
  return withLinks(line, LINK, (label, _url, at) => {
    const f = formatAt(at);
    return f === 'hyperLink' || (f === null && !label.includes('.'));
  });
}

/** The same text for the full view's one short paragraph, and its foot line by line. */
export function shortText(
  blocks: readonly Block[],
  max: number,
): { say: { t: string; href?: string }[]; foot: { t: string; href?: string }[][] } {
  const plain = (p: Piece): { t: string; href?: string } => (p.href === undefined ? { t: p.t } : { t: p.t, href: p.href });
  const say: { t: string; href?: string }[] = [];
  let left = max;
  let gap = true; // nothing starts with a space, and no two follow each other
  const put = (p: { t: string; href?: string }): void => {
    if (left <= 0) return;
    let t = p.t.replace(/\s+/g, ' ');
    if (gap) t = t.trimStart();
    if (t === '') return;
    gap = t.endsWith(' ');
    if (t.length > left) t = `${cutText(t, left - 1)}…`;
    left -= t.length;
    const last = say[say.length - 1];
    if (p.href === undefined && last && last.href === undefined) last.t += t;
    else say.push(p.href === undefined ? { t } : { t, href: p.href });
  };
  for (const line of blocks.filter((b) => !b.foot).flatMap((b) => b.lines)) {
    for (const p of line) put(plain(p));
    put({ t: ' ' });
  }
  const last = say[say.length - 1];
  if (last && last.href === undefined) last.t = last.t.trimEnd();
  return {
    say: say.filter((p) => p.t !== ''),
    foot: blocks.filter((b) => b.foot).flatMap((b) => b.lines.map((l) => l.map(plain))),
  };
}

function footLine(line: readonly FormattedRun[]): Piece[] {
  // The number is there only because SimpleX makes no link out of a text with a dot in it. A
  // name that is not the address's own is left as it was written.
  const pieces = withLinks(line, SOURCE, (label, url) => label === siteName(url));
  return pieces.flatMap((p) => (p.href === undefined && p.f === undefined ? bodyLine([{ f: null, t: p.t }]) : [p]));
}

/** What stands beside the name of a channel, so that nobody takes it for a member (CCB-S6-038). */
export const CHANNEL_LABEL = { en: 'Channel', de: 'Kanal' } as const;
export const CHANNEL_CSS = `.chan{display:inline-flex;align-items:center;gap:5px;align-self:center;font-size:13px;font-weight:700;line-height:20px;color:var(--accent)}
.chan svg{flex:none}
.to-channel{color:inherit;text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent);text-underline-offset:3px}
.to-channel:hover,.to-channel:focus-visible{text-decoration-color:var(--accent)}
.from-group{font-size:13px;color:var(--muted)}`;

/** The text of a post, in the order it is read. Empty for a post without text. */
export function messageBlocks(it: Pick<PublicItem, 'textBody' | 'formatted' | 'footLines' | 'isBot'>): Block[] {
  if (!it.textBody) return [];
  const foot = new Set(it.isBot ? it.footLines : []);
  const blocks: Block[] = [];
  linesOf(it.formatted ?? [{ f: null, t: it.textBody }]).forEach((line, i) => {
    const isFoot = foot.has(i);
    let block = blocks[blocks.length - 1];
    if (!block || block.foot !== isFoot) blocks.push((block = { foot: isFoot, lines: [] }));
    block.lines.push(isFoot ? footLine(line) : bodyLine(line));
  });
  return blocks;
}
