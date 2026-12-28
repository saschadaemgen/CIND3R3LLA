/**
 * Configurable browser-hardening headers (A4.5). Values come from the admin
 * security settings; the defaults are strict.
 */

import type { FastifyReply } from 'fastify';
import { log } from '../../log.js';
import { isHeaderText, type SecuritySettings } from '../../security/settings.js';
import { status } from '../status.js';

export function applySecurityHeaders(reply: FastifyReply, sec: SecuritySettings): void {
  const h = sec.headers;
  reply.header('content-security-policy', h.csp);
  reply.header('x-content-type-options', 'nosniff');
  reply.header('x-frame-options', 'DENY');
  // The admin console is never indexable — set it at the HTTP layer too (the shell
  // also carries a `<meta name="robots">`). CCB-S2-012 made the app authoritative for
  // robots policy so the public site (which skips these headers) can be indexable
  // without nginx blanket-noindexing the whole host.
  reply.header('x-robots-tag', 'noindex, nofollow');
  reply.header('referrer-policy', h.referrerPolicy);
  if (h.permissionsPolicy) reply.header('permissions-policy', h.permissionsPolicy);
  reply.header('cache-control', 'no-store');
  if (h.hstsMaxAge > 0) {
    let hsts = `max-age=${h.hstsMaxAge}`;
    if (h.hstsIncludeSubdomains) hsts += '; includeSubDomains';
    if (h.hstsPreload) hsts += '; preload';
    reply.header('strict-transport-security', hsts);
  }
}

/** An address as a header can carry it: what may not stand there is written as %XX. */
export function headerAddress(address: string): string {
  return address.toWellFormed().replace(/[^\x21-\x7e]+/g, (s) => encodeURIComponent(s));
}

const told = new Set<string>();

/**
 * The last look at every header before it is sent (CCB-S6-040).
 *
 * Node refuses a header with a line break or a sign outside its alphabet by THROWING, at a point
 * where no route can catch it any more, and one process is the panel, the streams and the bots.
 * So whatever wrote a header, here it is made sendable: an address is encoded, anything else is
 * left out and reported.
 */
export function guardHeaders(reply: FastifyReply): void {
  for (const [name, value] of Object.entries(reply.getHeaders())) {
    const values = Array.isArray(value) ? value : [value];
    if (values.every((v) => v === undefined || typeof v === 'number' || isHeaderText(String(v)))) continue;
    if (name === 'location') {
      reply.header('location', headerAddress(String(value)));
      continue;
    }
    reply.removeHeader(name);
    if (told.has(name)) continue;
    told.add(name);
    log.error(`Web: the header ${name} held a sign that cannot be sent and was left out.`);
    status.error(`A page was sent without its header "${name}", because the value cannot be sent.`);
  }
}
