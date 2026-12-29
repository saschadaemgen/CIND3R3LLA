/**
 * Puts the panel's own source and the stand-ins for Node together into one script. Nothing of the
 * panel is copied or rewritten by hand: what the panel imports is what goes in. The few places that
 * name a real person or hold a text of the operator's own are replaced here, and a place that is not
 * found any more stops the build.
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { build, type Plugin } from 'esbuild';
import { ORIGIN_TEXT } from '../sample/world.js';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SHIMS = join(ROOT, 'demo', 'engine', 'shims');

/** A package's name, the stand-in, and how its names are called there. */
const INSTEAD: Record<string, string> = {
  'node:fs': 'files', 'node:fs/promises': 'files', 'node:path': 'path', 'node:crypto': 'crypto', 'node:async_hooks': 'small', 'node:os': 'small', 'node:url': 'small',
  'node:util': 'small', 'node:module': 'small', 'node:net': 'small', 'node:dns': 'small', 'node:https': 'small', 'node:zlib': 'small', 'node:worker_threads': 'small',
  'node:child_process': 'small', '@simplewebauthn/server': 'small', otplib: 'small', dotenv: 'small', 'simplex-chat': 'small', 'simplex-chat/dist/libs.js': 'small',
  'simplex-chat/dist/release.js': 'small', fastify: 'fastify', pg: 'pg', sharp: 'sharp', 'music-metadata': 'music-metadata', qrcode: 'qrcode',
};
/** Packages whose default export is one name of the stand-in. */
const DEFAULTS: Record<string, [file: string, name: string]> = {
  argon2: ['small', 'argon2'], 'ffmpeg-static': ['small', 'ffmpegPath'], '@fastify/cookie': ['fastify', 'plugin'], '@fastify/formbody': ['fastify', 'plugin'], '@fastify/static': ['fastify', 'plugin'],
};

const SWAPS: { file: string; from: RegExp; to: string }[] = [
  { file: 'src/interaction/personality.ts', from: /export const DEFAULT_ORIGIN = `[\s\S]*?`;/, to: `export const DEFAULT_ORIGIN = ${JSON.stringify(ORIGIN_TEXT)};` },
];

export function panelPlugin(used: Set<string> = new Set()): Plugin {
  return {
    name: 'panel-in-a-browser',
    setup(b) {
      b.onResolve({ filter: /^(?:node:|[@a-z])/ }, (a) => {
        if (a.path in DEFAULTS) return { path: a.path, namespace: 'default-of' };
        const name = INSTEAD[a.path];
        if (name !== undefined) return { path: join(SHIMS, `${name}.ts`) };
        // A part of Node that the panel did not need before: say so instead of shipping a hole.
        if (a.path.startsWith('node:') && !a.importer.includes('node_modules')) return { errors: [{ text: `The demo has no stand-in for "${a.path}" (demo/engine/shims).` }] };
        return undefined;
      });
      b.onLoad({ filter: /.*/, namespace: 'default-of' }, (a) => {
        const [file, name] = DEFAULTS[a.path] as [string, string];
        return { contents: `export { ${name} as default } from ${JSON.stringify(join(SHIMS, `${file}.ts`))};`, resolveDir: ROOT, loader: 'ts' };
      });
      // Reading a PDF needs a program of its own; it is only done before a file is published.
      b.onResolve({ filter: /^mupdf$/ }, () => ({ path: 'mupdf', namespace: 'nothing' }));
      b.onLoad({ filter: /.*/, namespace: 'nothing' }, () => ({ contents: 'module.exports = {}', loader: 'js' }));
      for (const [i, s] of SWAPS.entries()) {
        b.onLoad({ filter: new RegExp(`${s.file.replace(/[/.]/g, (c) => (c === '/' ? '[\\\\/]' : '\\.'))}$`) }, (a) => {
          const text = readFileSync(a.path, 'utf8');
          if (!s.from.test(text)) return { errors: [{ text: `${s.file}: the place that the demo replaces is not there any more (demo/build/bundle.ts, SWAPS[${String(i)}]).` }] };
          used.add(s.file);
          return { contents: text.replace(s.from, () => s.to), loader: 'ts', resolveDir: dirname(a.path) };
        });
      }
    },
  };
}

export async function bundle(entry: string, format: 'iife' | 'esm'): Promise<{ code: string; inputs: string[] }> {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
  const used = new Set<string>();
  const r = await build({
    entryPoints: [join(ROOT, entry)], bundle: true, write: false, format, platform: 'browser', target: 'es2022', minify: true, legalComments: 'none', charset: 'utf8', metafile: true, logLevel: 'silent',
    absWorkingDir: ROOT, plugins: [panelPlugin(used)], inject: [join(SHIMS, 'globals.ts'), join(ROOT, 'demo', 'engine', 'fetch.ts')],
    define: { 'import.meta.url': '"file:///srv/app/dist/web/server.js"', DEMO_VERSION: JSON.stringify(version), fetch: 'demoFetch' },
    // Only asked for where Node runs, which is nowhere in the demo.
    external: ['module', 'fs', 'fs/promises', 'util', 'zlib', 'stream', 'stream/promises', 'path', 'crypto', './fs/nodefs.js', './fs/opfs-ahp.js'],
  }).catch((err: { errors?: { text: string; location?: { file: string; line: number } | null }[] }) => {
    throw new Error(`The demo's script could not be made:\n${(err.errors ?? []).map((e) => `  ${e.location ? `${e.location.file}:${String(e.location.line)}: ` : ''}${e.text}`).join('\n') || String(err)}`);
  });
  for (const s of SWAPS) if (!used.has(s.file)) throw new Error(`${s.file} is no longer part of the panel, but the demo replaces something in it (demo/build/bundle.ts).`);
  return { code: (r.outputFiles[0] as { text: string }).text, inputs: Object.keys(r.metafile.inputs) };
}
