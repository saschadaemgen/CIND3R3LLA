/**
 * Where this service may send something by itself (CCB-S6-040).
 *
 * An address an operator types is fetched by the SERVER, which stands inside a network of its
 * own. So an address outside is the only kind that is accepted, and it is asked three times:
 * the words that were typed, every address the name stands for at the moment of sending, and
 * nothing else, because an answer that points somewhere else is not followed.
 */

import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { ClientRequest, IncomingMessage } from 'node:http';

/** IPv4 that is not the open internet: this host, private networks, and what is reserved. */
const NOT_PUBLIC_V4 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) NOT_PUBLIC_V4.addSubnet(net, bits, 'ipv4');

/** IPv6 the other way round: only what is handed out for the open internet, less its exceptions. */
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet('2000::', 3, 'ipv6');
const NOT_PUBLIC_V6 = new BlockList();
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  NOT_PUBLIC_V6.addSubnet(net, bits, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !NOT_PUBLIC_V4.check(address, 'ipv4');
    case 6:
      return PUBLIC_V6.check(address, 'ipv6') && !NOT_PUBLIC_V6.check(address, 'ipv6');
    default:
      return false;
  }
}

/** Why this address may not be stored, in words, or null when it may. Empty is allowed: off. */
export function webhookProblem(typed: string): string | null {
  if (typed === '') return null;
  if (typed.length > 500 || !/^https:\/\/[\x21-\x7e]+$/.test(typed)) {
    return 'The address to notify has to begin with https://, hold no space and be at most 500 characters. Nothing was changed.';
  }
  let host: string;
  try {
    host = new URL(typed).hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  } catch {
    return 'The address to notify is not an address. Nothing was changed.';
  }
  const inside = isIP(host) !== 0 ? !isPublicAddress(host) : !host.includes('.') || /\.(?:localhost|local|internal|home\.arpa)$/.test(host);
  return inside
    ? 'The address to notify leads to this server or its own network. Only an address on the open internet is accepted. Nothing was changed.'
    : null;
}

export interface OutboundDeps {
  resolve?: (host: string, options: LookupOptions & { all: true }, done: (err: NodeJS.ErrnoException | null, found: LookupAddress[]) => void) => void;
  allowed?: (address: string) => boolean;
  /** `http.request` in the check, which has no certificate to show. */
  request?: (url: URL, options: RequestOptions, answer: (res: IncomingMessage) => void) => ClientRequest;
}

const TIME_MS = 5000;

/** Posts JSON to an address outside, once. Throws with a reason that does not hold the address. */
export function postOutside(target: string, body: unknown, deps: OutboundDeps = {}): Promise<void> {
  const allowed = deps.allowed ?? isPublicAddress;
  const resolve = deps.resolve ?? dnsLookup;
  return new Promise((done, fail) => {
    const url = new URL(target);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    // An address needs no lookup, so the socket would never ask the one below.
    if (isIP(host) !== 0 && !allowed(host)) {
      fail(new Error('it leads into the network of this server'));
      return;
    }
    const data = Buffer.from(JSON.stringify(body));
    const req = (deps.request ?? httpsRequest)(
      url,
      {
        method: 'POST',
        agent: false,
        signal: AbortSignal.timeout(TIME_MS),
        headers: { 'content-type': 'application/json', 'content-length': data.length },
        // The socket connects to what was looked at here and to nothing asked for afterwards.
        lookup: (name, options, cb) => {
          resolve(name, { ...options, all: true }, (err, found) => {
            if (err) cb(err, '', 4);
            else if (found.length === 0 || !found.every((a) => allowed(a.address))) {
              cb(new Error('its name leads into the network of this server'), '', 4);
            } else if (options.all) (cb as unknown as (e: null, a: LookupAddress[]) => void)(null, found);
            else cb(null, found[0]?.address ?? '', found[0]?.family ?? 4);
          });
        },
      },
      (res) => {
        const code = res.statusCode ?? 0;
        // What it says is not read. A pointer to another address is not followed.
        res.destroy();
        if (code >= 200 && code < 300) done();
        else fail(new Error(code >= 300 && code < 400 ? 'it pointed to another address, which is not followed' : `it answered ${String(code)}`));
      },
    );
    req.on('error', fail);
    req.end(data);
  });
}
