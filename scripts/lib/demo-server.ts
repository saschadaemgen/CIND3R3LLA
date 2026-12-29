/**
 * Hands out the built demo as the web server does, for the checks and for looking at it here. The
 * headers are read out of `deploy/nginx-demo.conf`, so what is tried here is what is deployed. It
 * writes down every request, which is how the check knows what a browser asked for.
 */

import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.wav': 'audio/wav',
};

export function headersOf(conf: string): [string, string][] {
  const out = [...conf.matchAll(/^\s*add_header\s+([\w-]+)\s+"([^"]*)"/gm)].map((m): [string, string] => [m[1] ?? '', m[2] ?? '']);
  if (!out.some(([k]) => k === 'Content-Security-Policy')) throw new Error('deploy/nginx-demo.conf names no policy.');
  return out;
}

export interface DemoServer { server: Server; asked: { method: string; url: string; body: string; status: number }[] }

export async function serveDemo(folder: string, port: number, host = '127.0.0.1'): Promise<DemoServer> {
  const headers = headersOf(readFileSync(new URL('../../deploy/nginx-demo.conf', import.meta.url), 'utf8'));
  const asked: DemoServer['asked'] = [];
  const server = createServer((req, res) => {
    const url = req.url ?? '/';
    const path = normalize(decodeURIComponent(url.split('?')[0] ?? '/')).replace(/\\/g, '/');
    let body = '';
    req.on('data', (d: Buffer) => (body += d.toString()));
    req.on('end', () => {
      const plain = /^\/(assets|files|demo|embed\/fonts)\//.test(path);
      const tries = path === '/' ? ['/index.html'] : plain ? [path] : [path, `${path}.html`, '/page.html'];
      const file = req.method === 'GET' ? tries.map((t) => join(folder, t)).find((f) => existsSync(f) && statSync(f).isFile()) : undefined;
      for (const [k, v] of headers) if (k !== 'Strict-Transport-Security') res.setHeader(k, v);
      if (path === '/favicon.ico') return void ((res.statusCode = 204), res.end());
      res.statusCode = req.method !== 'GET' ? 403 : file ? 200 : 404;
      asked.push({ method: req.method ?? '', url, body, status: res.statusCode });
      if (!file) return void res.end();
      const bytes = readFileSync(file);
      res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
      res.setHeader('accept-ranges', 'bytes');
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      if (range) {
        const from = Number(range[1]);
        const to = range[2] ? Number(range[2]) : bytes.length - 1;
        res.statusCode = 206;
        res.setHeader('content-range', `bytes ${String(from)}-${String(to)}/${String(bytes.length)}`);
        return void res.end(bytes.subarray(from, to + 1));
      }
      // `gzip_static on`: the zipped file beside it.
      if (existsSync(`${file}.gz`) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
        res.setHeader('content-encoding', 'gzip');
        return void res.end(readFileSync(`${file}.gz`));
      }
      res.end(bytes);
    });
  });
  await new Promise<void>((done) => server.listen(port, host, done));
  return { server, asked };
}
