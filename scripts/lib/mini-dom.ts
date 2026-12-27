/**
 * A small tree of a server-rendered page, for the checks that ask a structural question
 * ("is this control inside a row", "does this section state its scope") and cannot answer it
 * honestly with a pattern over text (CCB-S6-035). No dependency.
 *
 * It reads what this console writes: well-formed tags, attributes in double quotes. It is
 * not a browser and does not repair markup; a tag that closes something it did not open is
 * reported, because for a check that is a finding and not something to paper over.
 */

export interface El {
  tag: string;
  attrs: Record<string, string>;
  children: (El | string)[];
  parent: El | null;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);

const unescape = (s: string): string =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

export interface Parsed {
  root: El;
  /** Closing tags that closed nothing, and elements left open at the end. */
  problems: string[];
}

export function parse(markup: string): Parsed {
  const root: El = { tag: '#root', attrs: {}, children: [], parent: null };
  const problems: string[] = [];
  let cur = root;
  let i = 0;
  const n = markup.length;
  while (i < n) {
    const lt = markup.indexOf('<', i);
    if (lt === -1) {
      cur.children.push(markup.slice(i));
      break;
    }
    if (lt > i) cur.children.push(markup.slice(i, lt));
    if (markup.startsWith('<!--', lt)) {
      const end = markup.indexOf('-->', lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (markup.startsWith('<!', lt)) {
      const end = markup.indexOf('>', lt);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (markup[lt + 1] === '/') {
      const end = markup.indexOf('>', lt);
      const name = markup.slice(lt + 2, end === -1 ? n : end).trim().toLowerCase();
      let at: El | null = cur;
      while (at && at.tag !== name) at = at.parent;
      if (at && at.parent) cur = at.parent;
      else problems.push(`</${name}> closes nothing`);
      i = end === -1 ? n : end + 1;
      continue;
    }
    // An opening tag. Attributes may hold ">" inside quotes, so the end is found by scanning.
    let j = lt + 1;
    let quote = '';
    while (j < n) {
      const c = markup[j] as string;
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
      j++;
    }
    const inner = markup.slice(lt + 1, j);
    const nameMatch = /^([a-zA-Z][a-zA-Z0-9-]*)/.exec(inner);
    if (!nameMatch) {
      cur.children.push('<');
      i = lt + 1;
      continue;
    }
    const tag = (nameMatch[1] as string).toLowerCase();
    const attrs: Record<string, string> = {};
    for (const m of inner.slice(tag.length).matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      attrs[(m[1] as string).toLowerCase()] = unescape(m[2] ?? m[3] ?? m[4] ?? '');
    }
    const el: El = { tag, attrs, children: [], parent: cur };
    cur.children.push(el);
    i = j + 1;
    if (VOID.has(tag) || inner.endsWith('/')) continue;
    if (RAW.has(tag)) {
      const close = markup.toLowerCase().indexOf(`</${tag}`, i);
      const end = close === -1 ? n : close;
      el.children.push(markup.slice(i, end));
      const gt = markup.indexOf('>', end);
      i = gt === -1 ? n : gt + 1;
      continue;
    }
    cur = el;
  }
  for (let at: El | null = cur; at && at !== root; at = at.parent) problems.push(`<${at.tag}> is never closed`);
  return { root, problems };
}

export function walk(el: El, visit: (el: El) => void): void {
  for (const child of el.children) {
    if (typeof child === 'string') continue;
    visit(child);
    walk(child, visit);
  }
}

export function all(el: El, test: (el: El) => boolean): El[] {
  const out: El[] = [];
  walk(el, (e) => {
    if (test(e)) out.push(e);
  });
  return out;
}

export const hasClass = (el: El, cls: string): boolean => (el.attrs['class'] ?? '').split(/\s+/).includes(cls);

export function closest(el: El, test: (el: El) => boolean): El | null {
  for (let at: El | null = el; at; at = at.parent) if (test(at)) return at;
  return null;
}

export function text(el: El): string {
  let out = '';
  for (const child of el.children) out += typeof child === 'string' ? child : ` ${text(child)} `;
  return unescape(out).replace(/\s+/g, ' ').trim();
}

/** The first element that matches, or null. */
export function first(el: El, test: (el: El) => boolean): El | null {
  return all(el, test)[0] ?? null;
}
