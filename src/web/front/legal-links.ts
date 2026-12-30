/**
 * Legal notice, privacy and disclaimer on every page somebody can open without signing in
 * (CCB-S6-056).
 *
 * Put in where every answer passes and not in the pages, so that a page added later has them too.
 * One line above the page, in its own colours. Inside a frame it is left out, because the website
 * around it carries its own. Where the browser does not say whether it is framed, the line is
 * there, and a script of one line takes it away once the page knows better.
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { legalLinks, type LegalPages } from '../../interaction/legal-pages.js';
import { escapeHtml } from '../html.js';
import { ICON_LINKS } from '../tab-icon.js';

const FRAMES = new Set(['iframe', 'frame', 'embed', 'object', 'fencedframe']);

const CSS =
  '.legal-line{position:relative;z-index:9;display:flex;justify-content:flex-end;gap:16px;box-sizing:border-box;width:100%;margin:0;padding:7px 16px;' +
  'font:400 12px/18px system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:0;white-space:nowrap}' +
  '.legal-line[hidden]{display:none}' +
  '.legal-line a{color:inherit;opacity:.72;text-decoration:none}' +
  '.legal-line a:hover,.legal-line a:focus-visible{opacity:1;text-decoration:underline;text-underline-offset:3px}';

const nonceOf = (csp: string, directive: string): string | undefined =>
  new RegExp(`${directive}[^;]*'nonce-([^']+)'`).exec(csp)?.[1];
const attribute = (nonce: string | undefined): string => (nonce === undefined ? '' : ` nonce="${escapeHtml(nonce)}"`);

/** What a browser is shown instead of a bare word or a line of JSON. */
export function plainPage(line: string): string {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex"><title>Not available</title>' +
    ICON_LINKS +
    '<style>html{background:#0a0a0b;color:#f4f4f5}body{margin:0;font:400 17px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}p{max-width:36em;margin:22vh auto 0;padding:0 20px;text-align:center}</style></head>' +
    `<body><p>${escapeHtml(line)}</p></body></html>`
  );
}

const isType = (reply: FastifyReply, type: string): boolean => String(reply.getHeader('content-type') ?? '').startsWith(type);

function sentence(status: number): string {
  if (status === 404) return 'This page does not exist, or it is no longer public.';
  if (status === 429) return 'That came too often. Try again in a moment.';
  if (status === 403) return 'This page is not open to you.';
  return 'This page is not available.';
}

/** The page as it goes out: with the line, where it belongs. */
export function withLegalLinks(req: FastifyRequest, reply: FastifyReply, payload: string, pages: LegalPages): string {
  let body = payload;
  // Only somebody opening an address asks for a page; a script and a picture do not.
  if (
    reply.statusCode >= 400 && String(req.headers.accept ?? '').includes('text/html') &&
    (isType(reply, 'text/plain') || isType(reply, 'application/json'))
  ) {
    body = plainPage(sentence(reply.statusCode));
    reply.type('text/html; charset=utf-8');
  }
  if (!isType(reply, 'text/html')) return body;
  const dest = String(req.headers['sec-fetch-dest'] ?? '');
  const open = /<body\b[^>]*>/.exec(body);
  if (open === null) return body;
  const links = legalLinks(pages, /<html\b[^>]*\blang="([a-z-]+)"/i.exec(body)?.[1] ?? 'en');
  if (links.length === 0) return body;
  const vary = String(reply.getHeader('vary') ?? '');
  if (!/sec-fetch-dest/i.test(vary)) reply.header('vary', vary === '' ? 'sec-fetch-dest' : `${vary}, sec-fetch-dest`);
  if (FRAMES.has(dest)) return body;
  const csp = String(reply.getHeader('content-security-policy') ?? '');
  const script = nonceOf(csp, 'script-src');
  // The panel's own pages (signing in) cannot be framed at all, and their policy takes no script here.
  const certain = dest === 'document' || (csp !== '' && script === undefined);
  const line =
    `<style${attribute(nonceOf(csp, 'style-src'))}>${CSS}</style><nav class="legal-line" aria-label="Legal">` +
    links.map((l) => `<a href="${escapeHtml(l.href)}" target="_blank" rel="noopener">${escapeHtml(l.name)}</a>`).join('') +
    '</nav>' +
    (certain
      ? ''
      : `<script${attribute(script)}>if(self!==top)document.querySelector('.legal-line').hidden=true</script>`);
  const at = open.index + open[0].length;
  return body.slice(0, at) + line + body.slice(at);
}
