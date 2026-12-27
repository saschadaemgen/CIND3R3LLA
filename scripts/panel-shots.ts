/**
 * Pictures of the Admin Panel, for looking at it (CCB-S6-035).
 *
 *   npx tsx scripts/panel-shots.ts --out <folder> [--width 1280] [--pages /home,/system/security]
 *                                   [--full] [--do "<javascript>"]
 *
 * Boots the seeded preview console in this process, signs in through `/preview-login`, opens
 * each page in a real headless Chrome and writes one PNG per page. `--full` makes the picture
 * as tall as the page. `--do` runs a line of script in the page before the picture is taken,
 * for a state that needs a press (an open "Advanced", a changed field).
 *
 * Not a check: it asserts nothing. It exists because a page is only known to be presentable
 * when somebody has looked at it.
 */

import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildPreviewApp } from './lib/preview-app.js';
import { launch, sleep } from './lib/chrome.js';
import { ALL_PAGES } from '../src/web/panel/structure.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main(): Promise<void> {
  const out = resolve(arg('out') ?? 'tmp/shots');
  const width = Number(arg('width') ?? '1280');
  const height = Number(arg('height') ?? '900');
  const full = process.argv.includes('--full');
  const script = arg('do');
  const port = Number(arg('port') ?? '8931');
  const pages =
    arg('pages')?.split(',') ??
    ALL_PAGES.flatMap((p) => (p.tabs ? p.tabs.map((t) => t.href) : [p.href]));
  mkdirSync(out, { recursive: true });

  const { app } = await buildPreviewApp(port, true);
  await app.listen({ host: '127.0.0.1', port });
  const base = `http://127.0.0.1:${String(port)}`;
  const browser = await launch({ width, height, port: port + 1000, mobile: width < 600 });
  try {
    const go = async (url: string): Promise<void> => {
      await browser.send('Page.navigate', { url }, browser.page);
      await sleep(900);
    };
    await go(`${base}/preview-login`);
    for (const path of pages) {
      await go(`${base}${path}`);
      if (script) {
        await browser.run(browser.page, script);
        await sleep(800);
      }
      const size = await browser.run<{ w: number; h: number; sw: number }>(
        browser.page,
        `({ w: document.documentElement.clientWidth, h: document.documentElement.scrollHeight, sw: document.documentElement.scrollWidth })`,
      );
      if (full) {
        await browser.send(
          'Emulation.setDeviceMetricsOverride',
          { width, height: Math.min(size.h, 12000), deviceScaleFactor: 1, mobile: width < 600 },
          browser.page,
        );
        await sleep(250);
      }
      const name = `${path.replace(/^\//, '').replace(/[/?#=&]+/g, '_') || 'root'}-${String(width)}.png`;
      await browser.shot(join(out, name));
      if (full) {
        await browser.send(
          'Emulation.setDeviceMetricsOverride',
          { width, height, deviceScaleFactor: 1, mobile: width < 600 },
          browser.page,
        );
      }
      console.log(`${name}  height ${String(size.h)}${size.sw > size.w ? `  SIDEWAYS SCROLL ${String(size.sw)} > ${String(size.w)}` : ''}`);
    }
    if (browser.errors.length > 0) {
      console.log('browser errors:');
      for (const e of browser.errors) console.log(`  ${e}`);
    }
  } finally {
    browser.close();
    await app.close();
  }
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
