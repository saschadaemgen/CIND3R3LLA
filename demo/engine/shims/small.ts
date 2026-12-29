/**
 * The rest of Node and of the packages the panel's code names, as small as it can be. Each does
 * what the demo needs and nothing more; a part that would need a server, a program or a device
 * answers with a sample.
 */

import { Buffer } from './buffer.js';
import { randomBytes } from './crypto.js';
import { beside, nameInMark, readFileSync } from './files.js';
import { sample } from '../samples.js';

/* node:async_hooks. One request is worked on at a time, so what was set last is what holds. */
export class AsyncLocalStorage<T> {
  private store: T | undefined;
  getStore(): T | undefined { return this.store; }
  enterWith(s: T): void { this.store = s; }
  run<R>(s: T, f: (...a: unknown[]) => R, ...a: unknown[]): R {
    const before = this.store;
    this.store = s;
    const r = f(...a);
    if (r instanceof Promise) return r.finally(() => { this.store = before; }) as R;
    return r;
  }
  exit<R>(f: () => R): R { return f(); }
}

/* node:os, node:url, node:util, node:module, node:net */
export const tmpdir = (): string => '/tmp';
export const fileURLToPath = (u: string | URL): string => new URL(u).pathname;
export const pathToFileURL = (p: string): URL => new URL(`file://${p}`);
export const promisify =
  (f: (...a: unknown[]) => unknown) =>
  (...a: unknown[]): Promise<unknown> =>
    new Promise((done, fail) => f(...a, (err: unknown, stdout: unknown, stderr: unknown) => (err ? fail(err as Error) : done({ stdout, stderr }))));
export const inspect = (v: unknown): string => JSON.stringify(v);
declare const DEMO_VERSION: string;
export const createRequire = () => (): unknown => ({ version: DEMO_VERSION });
export const isIP = (s: string): number => (/^\d+\.\d+\.\d+\.\d+$/.test(s) ? 4 : s.includes(':') ? 6 : 0);
export class BlockList {
  addSubnet(): void { /* nothing is ever called */ }
  addAddress(): void { /* the same */ }
  check(): boolean { return false; }
}

/* node:dns, node:https: nothing leaves the browser, so what asks for it is told so. */
export const lookup = (_h: string, _o: unknown, done: (e: Error) => void): void => done(new Error('no network in the demo'));
export const request = (_u: unknown, _o: unknown, done?: (r: unknown) => void) => {
  const r = { on: (_e: string, _f: unknown) => r, setTimeout: () => r, write: () => true, destroy: () => undefined, end: () => {
    done?.({ statusCode: 200, headers: {}, on(e: string, f: () => void) { if (e === 'end') setTimeout(f, 0); return this; }, resume() { return this; }, destroy() { /* done */ } });
  } };
  return r;
};

/* node:zlib */
export const constants = { BROTLI_PARAM_QUALITY: 1 };
export const brotliCompressSync = (b: Buffer): Buffer => b;
export const deflateSync = brotliCompressSync;
export const inflateSync = brotliCompressSync;

/* node:worker_threads: only for cleaning a PDF before it is published, which no sample is. */
export class Worker {
  on(e: string, f: (x: unknown) => void): this {
    if (e === 'error') setTimeout(() => f(new Error('a PDF is not cleaned in the demo')), 0);
    return this;
  }
  once(e: string, f: (x: unknown) => void): this { return this.on(e, f); }
  postMessage(): void { /* no other end */ }
  terminate(): Promise<number> { return Promise.resolve(0); }
}
export const parentPort = null;
export const workerData = null;

/* node:child_process and ffmpeg-static: a video or a cleaned sound that is made is a sample. */
type Done = (e: unknown, out: string, err: string) => void;
export function execFile(_program: string, args: string[], _o: unknown, done: Done): void {
  const out = args.at(-1) ?? '';
  const input = args[args.indexOf('-i') + 1] ?? '';
  const writes = args.includes('-y');
  setTimeout(() => {
    if (!writes) {
      const seconds = sample(nameInMark(readFileSync(input)) ?? '')?.seconds ?? 30;
      const at = new Date(seconds * 1000).toISOString().slice(11, 22);
      done(Object.assign(new Error('no output'), { code: 1, stderr: `  Duration: ${at}, start: 0.000000, bitrate: 128 kb/s\n  Stream #0:0: Audio: mp3, 44100 Hz, stereo, fltp, 128 kb/s\n` }), '', '');
      return;
    }
    const film = sample('sample-film.mp4');
    beside(out, 'sample-film.mp4', film?.size ?? 1);
    done(null, '', '');
  }, 900);
}
export function spawn(): unknown {
  const p = { stdout: { on: () => p }, stderr: { on: () => p }, on(e: string, f: (code: number) => void) { if (e === 'close') setTimeout(() => f(1), 0); return p; } };
  return p;
}
export const ffmpegPath = '/usr/bin/ffmpeg';

/* argon2, otplib: the sign-in of the demo lets everybody in. */
export const argon2 = { verify: () => Promise.resolve(true), hash: () => Promise.resolve('sample'), argon2id: 2 };
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const authenticator = {
  options: {},
  generateSecret: (): string => Array.from(randomBytes(16), (x) => B32[x & 31]).join(''),
  verify: (o: { token: string }): boolean => /^\d{6}$/.test(o.token),
  keyuri: (who: string, issuer: string, secret: string): string => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(who)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`,
};

/* @simplewebauthn/server: the ceremony is played by the page (demo/shell/passkey.js). */
const challenge = (): string => randomBytes(24).toString('base64url');
export const generateRegistrationOptions = (o: { rpName: string; rpID: string; userName: string }): Promise<unknown> =>
  Promise.resolve({ challenge: challenge(), rp: { name: o.rpName, id: o.rpID }, user: { id: 'c2FtcGxl', name: o.userName, displayName: o.userName }, pubKeyCredParams: [{ alg: -7, type: 'public-key' }], timeout: 60000 });
export const generateAuthenticationOptions = (o: { rpID: string }): Promise<unknown> => Promise.resolve({ challenge: challenge(), rpId: o.rpID, timeout: 60000, allowCredentials: [] });
export const verifyRegistrationResponse = (o: { response: { id: string } }): Promise<unknown> =>
  Promise.resolve({
    verified: true,
    registrationInfo: {
      fmt: 'none', aaguid: '00000000-0000-0000-0000-000000000000', credentialDeviceType: 'multiDevice', credentialBackedUp: true,
      credential: { id: o.response.id, publicKey: new Uint8Array(32), counter: 0, transports: ['internal'] },
    },
  });
export const verifyAuthenticationResponse = (o: { credential: { counter: number } }): Promise<unknown> =>
  Promise.resolve({ verified: true, authenticationInfo: { newCounter: o.credential.counter + 1, credentialBackedUp: true, credentialDeviceType: 'multiDevice' } });

/* dotenv */
export const config = (): void => undefined;

/* simplex-chat: the core itself is played by demo/engine/core.ts. */
interface Link { connFullLink?: string; connShortLink?: string }
export const util = { contactAddressStr: (l: Link): string => l.connShortLink ?? l.connFullLink ?? '', botAddressSettings: () => ({}), fromLocalProfile: (p: Record<string, unknown>) => ({ ...p }) };
export const bot = {};
export const api = {};
export const ADDON_RELEASE = '';
export const LIBS_RELEASE = '';
