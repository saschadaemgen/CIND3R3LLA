/**
 * The Admin Panel as an operator's browser uses it, for the checks (CCB-S6-027): sign in, read
 * a page, and send its form back with every field as the page holds it and only the named ones
 * changed. A hand-written payload proves the route; this also proves the markup.
 */

import type { FastifyInstance } from 'fastify';
import { restoreSaid } from '../../src/web/said.js';

const cookieOf = (raw: unknown, name: string): string => {
  const all = Array.isArray(raw) ? (raw as string[]) : [String(raw ?? '')];
  return all.find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';
};
const text = (s: string): string =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The fields of the form that posts to `action`, as a browser would send them. */
export function fieldsOf(page: string, action: string): [string, string][] {
  const at = page.indexOf(`action="${action}"`);
  if (at < 0) throw new Error(`no form posts to ${action}`);
  const form = page.slice(at, page.indexOf('</form>', at));
  const out: [string, string][] = [];
  const attr = (tag: string, name: string): string | null => {
    const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
    return m ? text(m[1] ?? '') : null;
  };
  for (const m of form.matchAll(/<input\b[^>]*>|<select\b[^>]*>[\s\S]*?<\/select>|<textarea\b[^>]*>[\s\S]*?<\/textarea\s*>/g)) {
    const tag = m[0];
    const name = attr(/^<[^>]*>/.exec(tag)?.[0] ?? '', 'name');
    if (!name) continue;
    if (tag.startsWith('<select')) {
      const options = [...tag.matchAll(/<option\b[^>]*>/g)].map((o) => o[0]);
      const chosen = options.find((o) => /\sselected\b/.test(o)) ?? options[0];
      out.push([name, chosen ? (attr(chosen, 'value') ?? '') : '']);
    } else if (tag.startsWith('<textarea')) {
      out.push([name, text(tag.replace(/^<[^>]*>\n?/, '').replace(/<\/textarea\s*>$/, ''))]);
    } else if (/\stype="(checkbox|radio)"/.test(tag)) {
      if (/\schecked\b/.test(tag)) out.push([name, attr(tag, 'value') ?? 'on']);
    } else out.push([name, attr(tag, 'value') ?? '']);
  }
  return out;
}

export interface AdminBrowser {
  get(url: string): Promise<string>;
  /** Sends the form back. A string sets a field, null leaves it out (an unticked box). */
  save(action: string, page: string, change: Record<string, string | null>): Promise<number>;
  /** Sends fields of its own, as a page's script does. */
  send(action: string, fields: Record<string, string>): Promise<number>;
  /** The same with the script's own header, which is answered with what became of it. */
  ask(action: string, fields: Record<string, string | string[]>): Promise<Record<string, unknown>>;
  /** Sends a form without a script and gives the page it ends on. */
  post(action: string, fields: Record<string, string>): Promise<string>;
  /** Where an address leads. */
  where(url: string): Promise<string>;
}

export async function signIn(app: FastifyInstance, username: string, password: string): Promise<AdminBrowser> {
  const first = await app.inject({ url: '/login' });
  const login = await app.inject({
    method: 'POST',
    url: '/login',
    payload: { username, password, _csrf: /name="_csrf" value="([^"]+)"/.exec(first.body)?.[1] ?? '' },
    headers: { cookie: cookieOf(first.headers['set-cookie'], '__Host-cinderella_login_csrf') },
  });
  const cookie = cookieOf(login.headers['set-cookie'], '__Host-cinderella_session');
  if (!cookie) throw new Error(`the sign-in was refused (${String(login.statusCode)})`);
  const post = async (url: string, payload: string): Promise<number> => {
    const r = await app.inject({
      method: 'POST',
      url,
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload,
    });
    if (r.statusCode >= 400) throw new Error(`${url} answered ${String(r.statusCode)}: ${r.body.slice(0, 200)}`);
    return r.statusCode;
  };
  return {
    async get(url) {
      const r = await app.inject({ url, headers: { cookie } });
      if (r.statusCode !== 200) throw new Error(`${url} answered ${String(r.statusCode)}`);
      return r.body;
    },
    async save(action, page, change) {
      const body = new URLSearchParams();
      for (const [k, v] of fieldsOf(page, action)) if (!(k in change)) body.append(k, v);
      for (const [k, v] of Object.entries(change)) if (v !== null) body.append(k, v);
      return post(action, body.toString());
    },
    send: (action, fields) => post(action, new URLSearchParams(fields).toString()),
    async ask(action, fields) {
      const body = new URLSearchParams();
      for (const [k, v] of Object.entries(fields)) for (const one of Array.isArray(v) ? v : [v]) body.append(k, one);
      const r = await app.inject({ method: 'POST', url: action, headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', 'x-panel-ask': '1' }, payload: body.toString() });
      if (r.statusCode >= 400) throw new Error(`${action} answered ${String(r.statusCode)}: ${r.body.slice(0, 200)}`);
      return r.json();
    },
    async post(action, fields) {
      const r = await app.inject({ method: 'POST', url: action, headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams(fields).toString() });
      const to = r.headers['location'];
      return typeof to === 'string' ? (await app.inject({ url: to.split('#')[0] ?? to, headers: { cookie } })).body : r.body;
    },
    async where(url) {
      return String((await app.inject({ url, headers: { cookie } })).headers['location'] ?? url);
    },
  };
}

/**
 * Where a form was answered to, with the words the page will show in place of their marks
 * (CCB-S6-040). The address itself holds none, so a check that reads what was said reads it here.
 */
export function answerOf(cookies: string, location: unknown): string {
  const where = typeof location === 'string' ? location : '';
  const signed = /__Host-cinderella_session=([^;]+)/.exec(cookies)?.[1] ?? '';
  const query: Record<string, unknown> = Object.fromEntries(new URL(where, 'http://panel').searchParams);
  restoreSaid(decodeURIComponent(signed).split('.')[0] ?? '', query);
  return `${where.split('?')[0] ?? ''}?${Object.entries(query).map(([k, v]) => `${k}=${String(v)}`).join('&')}`;
}
