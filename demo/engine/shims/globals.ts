/** What Node has as globals and a browser has not. esbuild puts these in wherever they are named. */
export { Buffer } from './buffer.js';

export const process = {
  env: {} as Record<string, string | undefined>,
  platform: 'linux',
  arch: 'x64',
  pid: 1,
  argv: [] as string[],
  versions: {},
  exitCode: 0,
  cwd: () => '/',
  exit: () => undefined,
  on: () => undefined,
  once: () => undefined,
  uptime: () => performance.now() / 1000,
  memoryUsage: () => ({ rss: 412e6, heapUsed: 180e6, heapTotal: 240e6, external: 0, arrayBuffers: 0 }),
  stdout: { write: () => true },
  stderr: { write: () => true },
};
export const setImmediate = (f: (...a: unknown[]) => void, ...a: unknown[]): unknown => setTimeout(f, 0, ...a);
