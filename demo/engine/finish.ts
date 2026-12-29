/**
 * The last hand on what the panel answered, before a browser gets it: a picture or a song is named
 * by the address of the plain file it lies in, a script that stood in the page by the address of the
 * same script as a file, and the demo's own script comes first.
 */

import { nameInMark } from './shims/files.js';
import { Buffer } from './shims/buffer.js';
import { createHash } from './shims/crypto.js';
import { sample } from './samples.js';
import { ORIGIN } from '../sample/world.js';

export interface Finisher {
  /** The scripts a public stream carries in its page: digest to address. */
  scripts: Record<string, string>;
  /** Files the panel made itself when the demo was built, such as a member's picture. */
  made: Record<string, string>;
  /** Set while the demo is built: what is met for the first time is written down. */
  collect?: { script(digest: string, code: string): string; file(digest: string, bytes: Uint8Array, mime: string): string };
  /** A picture that a page names and that is not there, or a script that was not packed. The build wants this empty. */
  missing: string[];
}
export interface Finished { status: number; headers: Record<string, string>; body: string; /** Bytes that are no text, for a file to be saved. */ bytes?: Uint8Array }
interface Raw { statusCode: number; headers: Record<string, string | string[] | undefined>; body: string; rawPayload: Buffer }

const digest = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex').slice(0, 16);
/** What is a plain file already, wherever it is named. */
const PLAIN = /^\/(?:assets|files|demo|embed\/fonts)\//;
const SOURCES = /\b(src|poster|data-src|data-poster|data-full|data-cover)="((?:https:\/\/archive\.example\.org)?\/[^"]*)"/g;

export async function finish(r: Raw, f: Finisher, ask: (url: string) => Promise<Raw>, blob: ((bytes: Uint8Array, mime: string) => string) | null): Promise<Finished> {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.headers)) if (typeof v === 'string') headers[k] = v;
  const type = headers['content-type'] ?? '';

  const address = async (path: string): Promise<string | null> => {
    const own = path.startsWith(ORIGIN) ? path.slice(ORIGIN.length) : path;
    if (PLAIN.test(own)) return own;
    const got = await ask(own.replace(/&amp;/g, '&').replace(/&#39;/g, "'").split('#')[0] as string);
    const mime = String(got.headers['content-type'] ?? '');
    if (got.statusCode !== 200 || !/^(?:image|audio|video|application\/(?:octet-stream|pdf))/.test(mime)) {
      // Numbers a script asks for are no file, and it asks for them itself.
      if (got.statusCode !== 200 || !mime.includes('json')) f.missing.push(`${own}: ${String(got.statusCode)} ${mime}`);
      return null;
    }
    return fileOf(got.rawPayload, mime, f, blob);
  };
  const files = async (text: string): Promise<string> => {
    const wanted = new Map<string, string>();
    for (const m of text.matchAll(SOURCES)) {
      const from = m[2] as string;
      if (wanted.has(from)) continue;
      const to = await address(from);
      if (to !== null) wanted.set(from, to);
    }
    return text.replace(SOURCES, (all, name: string, from: string) => (wanted.has(from) ? `${name}="${wanted.get(from) as string}"` : all));
  };

  if (type.includes('text/html')) {
    let page = await files(r.body);
    // The colour a visitor chose is theirs: it stands in the page and is not the name of a file.
    const accent = /<link rel="stylesheet" href="(\/assets\/accent-[0-9a-f]+\.css)" data-accent \/>/.exec(page);
    if (accent) page = page.replace(accent[0], `<style data-accent>${(await ask(accent[1] as string)).body}</style>`);
    page = page.replace(/<script nonce="[^"]*">([\s\S]*?)<\/script>/g, (_all, code: string) => {
      const d = digest(code);
      const at = f.scripts[d] ?? f.collect?.script(d, code);
      if (at === undefined) f.missing.push(`script ${d}: ${code.trim().slice(0, 80)}`);
      return at === undefined ? '' : `<script src="${at}"></script>`;
    });
    page = page
      .replace(/ nonce="[^"]*"/g, '')
      .replace(/<script type="application\/ld\+json"[\s\S]*?<\/script>/g, '')
      .replace(/<link rel="(?:canonical|alternate)"[^>]*>/g, '')
      .replace(/\/assets\/webauthn-browser\.js(?:\?v=\w+)?/g, '/demo/passkey.js')
      // Addresses of the sample site are addresses of the demo; as words they stay what they are.
      .replace(/\b(href|action)="https:\/\/archive\.example\.org\//g, '$1="/');
    if (/<head[^>]*>/.test(page)) page = page.replace(/<head[^>]*>/, (h) => `${h}<script src="/demo/boot.js"></script>`);
    return { status: r.statusCode, headers, body: page };
  }
  if (type.includes('json')) {
    const walk = async (v: unknown): Promise<unknown> => {
      if (typeof v === 'string') return v.includes('<') ? files(v) : v;
      if (Array.isArray(v)) return Promise.all(v.map(walk));
      if (v && typeof v === 'object') return Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await walk(x)] as const)));
      return v;
    };
    return { status: r.statusCode, headers, body: JSON.stringify(await walk(JSON.parse(r.body === '' ? 'null' : r.body))) };
  }
  if (/^text\/|xml/.test(type) || r.rawPayload.length === 0) return { status: r.statusCode, headers, body: r.body };
  headers['x-demo-file'] = fileOf(r.rawPayload, type, f, blob) ?? '';
  return { status: r.statusCode, headers, body: '' };
}

function fileOf(bytes: Buffer, mime: string, f: Finisher, blob: ((bytes: Uint8Array, mime: string) => string) | null): string | null {
  const name = nameInMark(bytes);
  if (name !== null) return sample(name)?.url ?? null;
  const d = digest(bytes);
  const made = f.made[d] ?? f.collect?.file(d, bytes, mime);
  if (made !== undefined) return made;
  return blob ? blob(bytes, mime) : null;
}
