/**
 * The file system of the demo's engine: a map in memory. It stands in for `node:fs` and for
 * `node:fs/promises`.
 *
 * A sample song or picture is not in here with its bytes. It lies beside the pages as a plain file,
 * and what is in here is a short mark that names it (`beside`). The engine puts the address of that
 * file into the page wherever the panel would have served the bytes itself.
 */

import { Buffer } from './buffer.js';
import { basename, dirname, normalize } from './path.js';

interface Entry {
  bytes: Buffer;
  /** What the panel is told: the size of the file that lies beside the pages. */
  size: number;
  at: number;
}
const files = new Map<string, Entry>();
const folders = new Set<string>(['/', '/tmp']);
const clean = (p: unknown): string => normalize(String(p instanceof URL ? p.pathname : p).replace(/\\/g, '/'));

const MARK = 'cinderella-demo-file:';
/** The first bytes tell the panel what kind of file it is, so a mark begins as such a file does. */
const BEGINS: Record<string, string> = { jpg: '\xff\xd8\xff', png: '\x89PNG\r\n\x1a\n', webp: 'RIFF\0\0\0\0WEBP', gif: 'GIF89a', mp3: '\xff\xfb\x90\0', mp4: '\0\0\0\x20ftypisom', m4a: '\0\0\0\x20ftypM4A ', pdf: '%PDF-1.7\n' };
export const markOf = (name: string): Buffer => Buffer.from(`${BEGINS[name.split('.').at(-1) ?? ''] ?? ''}${MARK}${name}\n`, 'latin1');
export function nameInMark(b: Uint8Array): string | null {
  const head = Buffer.from(b.subarray(0, 240)).toString('latin1');
  const at = head.indexOf(MARK);
  return at >= 0 && at < 24 ? (head.slice(at + MARK.length).split('\n')[0] ?? null) : null;
}

function fail(code: string, what: string, path: string): never {
  throw Object.assign(new Error(`${code}: ${what}, '${path}'`), { code, path });
}
function put(path: string, bytes: Buffer, size = bytes.length): void {
  files.set(path, { bytes, size, at: Date.now() });
  for (let d = dirname(path); !folders.has(d); d = dirname(d)) folders.add(d);
}
/** A file that lies beside the pages, under this name. */
export function beside(path: string, name: string, size: number): void {
  put(clean(path), markOf(name), size);
}

const asBytes = (data: unknown): Buffer => (typeof data === 'string' ? Buffer.from(data) : Buffer.from(data as Uint8Array));
type Enc = string | { encoding?: string | null } | null | undefined;
const encodingOf = (e: Enc): string | null | undefined => (typeof e === 'string' ? e : e?.encoding);

export function readFileSync(path: unknown, e?: Enc): never {
  const p = clean(path);
  const f = files.get(p) ?? fail('ENOENT', 'no such file or directory, open', p);
  const encoding = encodingOf(e);
  return (encoding ? f.bytes.toString(encoding) : Buffer.from(f.bytes)) as never;
}
export function writeFileSync(path: unknown, data: unknown): void {
  put(clean(path), asBytes(data));
}
export const existsSync = (path: unknown): boolean => files.has(clean(path)) || folders.has(clean(path));
export function mkdirSync(path: unknown): void {
  for (let d = clean(path); !folders.has(d); d = dirname(d)) folders.add(d);
}
interface Dirent {
  name: string;
  parentPath: string;
  isFile(): boolean;
  isDirectory(): boolean;
}
export function readdirSync(path: unknown, o?: { withFileTypes?: boolean; recursive?: boolean }): never {
  const p = clean(path);
  if (!folders.has(p)) fail('ENOENT', 'no such file or directory, scandir', p);
  const inside = (x: string): boolean => x !== p && (o?.recursive ? x.startsWith(p === '/' ? '/' : `${p}/`) : dirname(x) === p);
  const list = [...[...files.keys()].filter(inside).map((x) => [x, true] as const), ...[...folders].filter(inside).map((x) => [x, false] as const)];
  if (!o?.withFileTypes) return list.map(([x]) => (o?.recursive ? x.slice(p.length + 1) : basename(x))) as never;
  return list.map(([x, file]): Dirent => ({ name: basename(x), parentPath: dirname(x), isFile: () => file, isDirectory: () => !file })) as never;
}
export function statSync(path: unknown): { size: number; mtimeMs: number; mtime: Date; isFile(): boolean; isDirectory(): boolean } {
  const p = clean(path);
  const f = files.get(p);
  if (!f && !folders.has(p)) fail('ENOENT', 'no such file or directory, stat', p);
  return { size: f?.size ?? 0, mtimeMs: f?.at ?? 0, mtime: new Date(f?.at ?? 0), isFile: () => f !== undefined, isDirectory: () => f === undefined };
}
export function unlinkSync(path: unknown): void {
  const p = clean(path);
  if (!files.delete(p)) fail('ENOENT', 'no such file or directory, unlink', p);
}
export function rmSync(path: unknown, o?: { recursive?: boolean; force?: boolean }): void {
  const p = clean(path);
  if (!files.delete(p) && !folders.has(p) && !o?.force) fail('ENOENT', 'no such file or directory, rm', p);
  if (o?.recursive) {
    for (const x of [...files.keys()]) if (x.startsWith(`${p}/`)) files.delete(x);
    for (const x of [...folders]) if (x === p || x.startsWith(`${p}/`)) folders.delete(x);
  }
}
export function renameSync(from: unknown, to: unknown): void {
  const a = clean(from);
  const f = files.get(a) ?? fail('ENOENT', 'no such file or directory, rename', a);
  files.delete(a);
  put(clean(to), f.bytes, f.size);
}
export function copyFileSync(from: unknown, to: unknown): void {
  const a = clean(from);
  const f = files.get(a) ?? fail('ENOENT', 'no such file or directory, copyfile', a);
  put(clean(to), f.bytes, f.size);
}

/** What a route hands to `reply.send` in place of bytes. */
export class FileStream {
  constructor(readonly bytes: Buffer) {}
  on(): this { return this; }
  once(): this { return this; }
  destroy(): void { /* nothing is open */ }
}
export function createReadStream(path: unknown, o?: { start?: number; end?: number }): FileStream {
  const b: Buffer = readFileSync(path);
  return new FileStream(nameInMark(b) !== null || o?.start === undefined ? b : b.subarray(o.start, o.end === undefined ? undefined : o.end + 1));
}

let temp = 0;
const soon = <A extends unknown[], R>(f: (...a: A) => R) => async (...a: A): Promise<R> => Promise.resolve().then(() => f(...a));
export const readFile = soon(readFileSync);
export const writeFile = soon(writeFileSync);
export const appendFile = soon((p: unknown, d: unknown) => writeFileSync(p, Buffer.concat([existsSync(p) ? readFileSync(p) : Buffer.alloc(0), asBytes(d)])));
export const mkdir = soon(mkdirSync);
export const readdir = soon(readdirSync);
export const stat = soon(statSync);
export const lstat = stat;
export const unlink = soon(unlinkSync);
export const rm = soon(rmSync);
export const rename = soon(renameSync);
export const copyFile = soon(copyFileSync);
export const link = copyFile;
export const access = soon((p: unknown) => void statSync(p));
export const chmod = async (): Promise<void> => undefined;
export const realpath = soon((p: unknown) => (statSync(p), clean(p)));
export const mkdtemp = soon((prefix: string) => {
  const p = clean(`${prefix}${String(++temp)}`);
  mkdirSync(p);
  return p;
});
export const statfs = async (): Promise<{ blocks: number; bavail: number; bfree: number; bsize: number }> => ({ blocks: 125e6, bavail: 78e6, bfree: 78e6, bsize: 4096 });
export async function open(path: unknown, flags = 'r'): Promise<unknown> {
  const p = clean(path);
  if (flags === 'r') statSync(p);
  else if (!files.has(p) || flags.startsWith('w')) put(p, Buffer.alloc(0));
  const now = (): Entry => files.get(p) as Entry;
  return {
    read: async (into: Uint8Array, at = 0, length = into.length, from = 0) => ({ bytesRead: now().bytes.copy(into.subarray(at, at + length), 0, from), buffer: into }),
    readFile: async (e?: Enc) => readFileSync(p, e),
    write: async (d: unknown) => put(p, Buffer.concat([now().bytes, asBytes(d)])),
    writeFile: async (d: unknown) => put(p, asBytes(d)),
    stat: async () => statSync(p),
    sync: async () => undefined,
    datasync: async () => undefined,
    close: async () => undefined,
  };
}
export const constants = { R_OK: 4, W_OK: 2, F_OK: 0 };
export default { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync, rmSync, createReadStream, constants };
