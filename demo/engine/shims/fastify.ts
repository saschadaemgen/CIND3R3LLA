/**
 * In the place of Fastify: takes the panel's own routes and hooks as they are registered and answers
 * a request with them, in the same order and with the same rules, without a server. There is one
 * door, `inject`, which is Fastify's own name for it.
 */

import { Buffer } from './buffer.js';
import { FileStream } from './files.js';

type Fn = (...a: unknown[]) => unknown;
interface Route { method: string; path: string; re: RegExp; names: string[]; weight: number; run: Fn }
type Headers = Record<string, string | string[] | undefined>;

export interface Call { method?: string; url: string; headers?: Headers; payload?: string; remoteAddress?: string }
export interface Answer { statusCode: number; headers: Headers; body: string; rawPayload: Buffer; json(): unknown }

const HOOKS = ['onRequest', 'preHandler', 'onSend', 'onError'] as const;
const SIGNED = '.demo';

/** Repeated names become a list, as the two parsers the panel uses do it. */
function pairs(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of new URLSearchParams(text)) {
    const had = out[k];
    out[k] = had === undefined ? v : Array.isArray(had) ? [...(had as string[]), v] : [had, v];
  }
  return out;
}
function cookies(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at > 0) out[part.slice(0, at).trim()] ??= decodeURIComponent(part.slice(at + 1).trim());
  }
  return out;
}

class Reply {
  statusCode = 200;
  sent = false;
  payload: unknown;
  private readonly held: Headers = {};
  code(n: number): this { this.statusCode = n; return this; }
  status(n: number): this { return this.code(n); }
  header(name: string, value: unknown): this { this.held[name.toLowerCase()] = Array.isArray(value) ? value.map(String) : String(value); return this; }
  headers(all: Record<string, unknown>): this { for (const [k, v] of Object.entries(all)) this.header(k, v); return this; }
  getHeader(name: string): string | string[] | undefined { return this.held[name.toLowerCase()]; }
  getHeaders(): Headers { return { ...this.held }; }
  hasHeader(name: string): boolean { return name.toLowerCase() in this.held; }
  removeHeader(name: string): this { delete this.held[name.toLowerCase()]; return this; }
  type(t: string): this { return this.header('content-type', /^text\/[a-z]+$/.test(t) ? `${t}; charset=utf-8` : t); }
  redirect(url: string, code?: number): this { return this.code(code ?? 302).header('location', url).send(); }
  send(payload?: unknown): this { this.sent = true; this.payload = payload; return this; }
  setCookie(name: string, value: string, o: { signed?: boolean; maxAge?: number; path?: string } = {}): this {
    const line = `${name}=${encodeURIComponent(o.signed ? value + SIGNED : value)}; Path=${o.path ?? '/'}${o.maxAge === undefined ? '' : `; Max-Age=${String(o.maxAge)}`}`;
    const had = this.held['set-cookie'];
    this.held['set-cookie'] = [...(Array.isArray(had) ? had : []), line];
    return this;
  }
  clearCookie(name: string): this { return this.setCookie(name, '', { maxAge: 0 }); }
}

class App {
  readonly routes: Route[] = [];
  private readonly hooks: Record<string, Fn[]> = Object.fromEntries(HOOKS.map((h) => [h, []]));
  private onFailure: Fn | null = null;

  register(): this { return this; }
  decorateRequest(): this { return this; }
  setErrorHandler(f: Fn): this { this.onFailure = f; return this; }
  addHook(name: string, f: Fn): this {
    if (!this.hooks[name]) throw new Error(`The demo's engine has no hook "${name}".`);
    this.hooks[name].push(f);
    return this;
  }
  private add(method: string, path: string, a: unknown, b?: unknown): this {
    const names: string[] = [];
    const re = path
      .split(/(:[A-Za-z0-9_]+|\*)/)
      .map((part) => (part === '*' ? (names.push('*'), '(.*)') : /^:/.test(part) ? (names.push(part.slice(1)), '([^/]+?)') : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      .join('');
    this.routes.push({ method, path, re: new RegExp(`^${re}$`), names, weight: names.length + (path.includes('*') ? 100 : 0), run: (b ?? a) as Fn });
    this.routes.sort((x, y) => x.weight - y.weight);
    return this;
  }
  get(p: string, a: unknown, b?: unknown): this { return this.add('GET', p, a, b); }
  post(p: string, a: unknown, b?: unknown): this { return this.add('POST', p, a, b); }
  put(p: string, a: unknown, b?: unknown): this { return this.add('PUT', p, a, b); }
  delete(p: string, a: unknown, b?: unknown): this { return this.add('DELETE', p, a, b); }
  findRoute(o: { method: string; url: string }): Route | null { return this.match(o.method, o.url); }
  match(method: string, path: string): Route | null { return this.routes.find((r) => r.method === method && r.re.test(path)) ?? null; }
  printRoutes(): string { return this.routes.map((r) => `├── ${r.path} (${r.method})`).join('\n'); }
  ready(): Promise<void> { return Promise.resolve(); }
  close(): Promise<void> { return Promise.resolve(); }
  listen(): Promise<never> { return Promise.reject(new Error('The demo has no server.')); }

  /** A hook that waits for something, or one that calls on. */
  private async hook(name: string, ...a: unknown[]): Promise<unknown> {
    let last = a[2];
    for (const f of this.hooks[name] as Fn[]) {
      if (name === 'onSend') {
        const out = await f(a[0], a[1], last);
        if (out !== undefined) last = out;
        continue;
      }
      if (f.length === 3 && name === 'onRequest') await new Promise<void>((done) => void f(a[0], a[1], () => done()));
      else {
        const out = await f(...a);
        const reply = a[1] as Reply;
        if (out !== undefined && out !== reply && !reply.sent && name !== 'onError') reply.send(out);
      }
      if ((a[1] as Reply).sent && name !== 'onError') return last;
    }
    return last;
  }

  async inject(call: Call | string): Promise<Answer> {
    const o = typeof call === 'string' ? { url: call } : call;
    const method = (o.method ?? 'GET').toUpperCase();
    const url = o.url;
    const path = url.split('?')[0] as string;
    const given: Headers = Object.fromEntries(Object.entries(o.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const reply = new Reply();
    const route = this.match(method, path);
    const params: Record<string, string> = {};
    const found = route?.re.exec(path);
    route?.names.forEach((n, i) => { params[n] = decodeURIComponent(found?.[i + 1] ?? ''); });
    const type = String(given['content-type'] ?? '');
    const req = {
      method, url, headers: given, params, ip: o.remoteAddress ?? '192.0.2.10', session: null, id: 'demo',
      query: pairs(url.includes('?') ? url.slice(url.indexOf('?') + 1) : ''),
      cookies: cookies(String(given['cookie'] ?? '')),
      routeOptions: { url: route?.path },
      body: undefined as unknown,
      unsignCookie: (v: string) => (v.endsWith(SIGNED) ? { valid: true, renew: false, value: v.slice(0, -SIGNED.length) } : { valid: false, renew: false, value: null }),
    };
    try {
      await this.hook('onRequest', req, reply);
      if (!reply.sent) {
        if (o.payload !== undefined && method !== 'GET') req.body = type.includes('json') ? JSON.parse(o.payload === '' ? '{}' : o.payload) : type.includes('urlencoded') ? pairs(o.payload) : o.payload;
        await this.hook('preHandler', req, reply);
      }
      if (!reply.sent) {
        if (!route) reply.code(404).send({ message: `Route ${method}:${path} not found`, error: 'Not Found', statusCode: 404 });
        else {
          const out = await route.run(req, reply);
          if (!reply.sent) reply.send(out);
          else if (out !== undefined && out !== reply && reply.payload === undefined) reply.payload = out;
        }
      }
    } catch (error) {
      await this.hook('onError', req, reply, error);
      reply.sent = false;
      if (!this.onFailure) throw error;
      const out = await this.onFailure(error, req, reply);
      if (!reply.sent) reply.send(out);
    }
    let payload = reply.payload;
    if (payload instanceof FileStream) payload = payload.bytes;
    if (payload !== undefined && payload !== null && typeof payload !== 'string' && !(payload instanceof Uint8Array)) {
      payload = JSON.stringify(payload);
      if (!reply.hasHeader('content-type')) reply.type('application/json; charset=utf-8');
    }
    if (typeof payload === 'string' && !reply.hasHeader('content-type')) reply.type('text/plain');
    payload = await this.hook('onSend', req, reply, payload);
    const raw = payload === undefined || payload === null ? Buffer.alloc(0) : Buffer.from(payload as string);
    return { statusCode: reply.statusCode, headers: reply.getHeaders(), body: raw.toString(), rawPayload: raw, json: () => JSON.parse(raw.toString()) as unknown };
  }
}

export type FastifyInstance = App;
export default function Fastify(): App { return new App(); }
/** `@fastify/cookie`, `@fastify/formbody` and `@fastify/static` are named and not needed. */
export const plugin = null;
