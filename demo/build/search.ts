/**
 * Searches the finished files for what must not be in them: real names, addresses and keys, and any
 * text the panel marks as withheld. What is packed is unpacked for it.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import type { Pack } from '../engine/main.js';

const ROOT = resolve(import.meta.dirname, '..', '..');

/**
 * What the panel itself prints on every page of its own: who made it and where its source is. It is
 * the program's notice, which belongs there, and the only place a real name may stand.
 */
const NOTICE = [
  /https:\/\/github\.com\/saschadaemgen\/CIND3R3LLA/gi, /https:\/\/github\.com\/saschadaemgen\/cinderella/gi, /<a href="https:\/\/it-and-more\.systems\/"[^>]*>\s*(?:>\s*)?© 1995-2026 Sascha Dämgen IT (?:&amp;|&) MORE Systems/g,
];

const NEVER: [string, RegExp][] = [
  ['the operator', /sascha|d(?:ä|ae)mgen/gi],
  ['a mail address', /\b[\w.+-]+@(?!example\.)(?:[\w-]+\.)+(?:com|de|net|org|dev|systems)\b/gi],
  // Not the name of a whole network, which ends in .0, and not a number out of a drawing.
  ['a public address', /(?<![\d.-])(?!(?:127|10|0|255|192\.0\.2|198\.51\.100|203\.0\.113|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.)(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){2}\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|[1-9])(?!\.?\d)/g],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY/g],
  ['a real invitation', /simplex\.chat\/(?:contact|invitation|[acg])#(?!sample|\/?\?|["'`<\s)]|$)[\w%/?=&.+-]{12,}/g],
  ['a server of SimpleX', /smp:\/\/[\w=-]{20,}/g],
];

/**
 * The hosts a finished file may name, and why. Any other stops the build: a list of what must not be
 * there would have to know every real name, and would be one itself.
 */
const HOSTS = new Set([
  // Belongs to nobody, or to this machine, or is no address at all.
  'example.org', 'archive.example.org', '127.0.0.1', 'demo.invalid', 'panel',
  // The program's own site and source, and its maker's, which the panel prints on every page.
  'cind3r3lla.com', 'github.com', 'it-and-more.systems',
  // Services the panel can be set to ask or to link to. The names are in its code.
  'simplex.chat', 'smp.simplex.im', 'brave.com', 'api.search.brave.com', 'serper.dev', 'google.serper.dev', 'www.youtube.com', 'www.youtube-nocookie.com', 'i.ytimg.com', 'twitter.com',
  // Claude: the one address in the code, which nothing in the demo can reach, and the pages the panel's card links to.
  'api.anthropic.com', 'www.anthropic.com', 'platform.claude.com', 'privacy.claude.com',
  'www.facebook.com', 'www.reddit.com', 'api.whatsapp.com', 't.me', 'www.linkedin.com', 'pro-api.coinmarketcap.com', 'api.coingecko.com', 'api.dexscreener.com',
  // Names of formats, and of who wrote a part.
  'www.w3.org', 'schema.org', 'www.sitemaps.org', 'purl.org', 'ns.adobe.com', 'musicbrainz.org', 'tailwindcss.com',
]);

/** Texts the panel withholds, as the migrations ship them, in pieces long enough to be recognised. */
export function withheldTexts(pack: Pack): string[] {
  const rules = pack.snapshot.tables.find((t) => t.name === 'cinderella_prompt_rules')?.rows ?? [];
  const ids = rules.filter((r) => r['nameable'] === false).map((r) => String(r['id']));
  const sql = readdirSync(join(ROOT, 'migrations')).filter((f) => f.endsWith('.sql')).map((f) => readFileSync(join(ROOT, 'migrations', f), 'utf8')).join('\n');
  const texts: string[] = [];
  for (const id of ids) {
    const at = sql.indexOf(`'${id}'`);
    const words = at < 0 ? undefined : [...sql.slice(at, at + 4000).matchAll(/'((?:[^']|''){70,})'/g)].map((m) => m[1] ?? '').find((t) => !t.startsWith('src/'));
    if (words) texts.push(words.replace(/''/g, "'").slice(0, 60));
  }
  return texts;
}

export function searchFor(folder: string, o: { pack: Pack; engine: string }): string[] {
  const found: string[] = [];
  const withheld = withheldTexts(o.pack);
  if (withheld.length < 20) found.push(`the search itself: only ${String(withheld.length)} withheld texts were found in the migrations to look for`);
  const look = (name: string, text: string): void => {
    let rest = text.replace(/\bd=(\\?["'])[-MmLlHhVvCcSsQqTtAaZz\d\s.,]+\1/g, '');
    for (const n of NOTICE) rest = rest.replace(n, '');
    for (const [what, re] of NEVER) for (const m of rest.matchAll(re)) found.push(`${name}: ${what}, "${rest.slice(Math.max(0, m.index - 40), m.index + 60).replace(/\s+/g, ' ')}"`);
    for (const m of rest.matchAll(/(?:https?|wss?|smp):\/\/([\w-][\w.-]*[\w-])/g)) if (!HOSTS.has(m[1] ?? '')) found.push(`${name}: a host that is not on the list, "${m[1] ?? ''}"`);
    for (const w of withheld) if (rest.includes(w)) found.push(`${name}: a text the panel withholds, "${w}"`);
  };
  look('the packed sample data', JSON.stringify(o.pack));
  for (const f of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || !['.html', '.js', '.css', '.txt'].includes(extname(f.name)) || f.name === 'licenses.txt') continue;
    if (/^(?:database|sample)-/.test(f.name)) continue;
    look(f.name, readFileSync(join(f.parentPath, f.name), 'utf8'));
  }
  return [...new Set(found)].slice(0, 60);
}
