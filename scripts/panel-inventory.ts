/**
 * Lists every page, form, field, switch and action of the Admin Panel (CCB-S6-035).
 *
 *   npx tsx scripts/panel-inventory.ts --out scripts/fixtures/panel-inventory-before.json
 *
 * It walks the seeded preview three times: with the first bot chosen, with the second, and
 * with "all bots" where a page offers it, because a field that only one of those shows is
 * still a field of the panel.
 */

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildPreviewApp } from './lib/preview-app.js';
import { crawl, listRoutes, previewCookie, scriptedRequests, type Inventory } from './lib/panel-crawl.js';

export async function takeInventory(start: string[]): Promise<Inventory> {
  const { app, botIds } = await buildPreviewApp(0, true);
  await app.ready();
  const cookie = await previewCookie(app);
  let inv: Inventory | undefined;
  for (const bot of botIds) {
    inv = await crawl({ app, cookie, start, selectBot: bot }, inv);
  }
  const out = inv as Inventory;
  out.scripted = scriptedRequests(resolve('.'));
  out.routes = listRoutes(app).filter((r) => !/^(HEAD|OPTIONS) /.test(r));
  out.pages.sort((a, b) => a.url.localeCompare(b.url));
  out.broken = [...new Set(out.broken)].sort();
  const forms: Inventory['forms'] = {};
  for (const key of Object.keys(out.forms).sort()) {
    const f = out.forms[key] as Inventory['forms'][string];
    f.pages.sort();
    f.buttons.sort();
    const fields: typeof f.fields = {};
    for (const n of Object.keys(f.fields).sort()) fields[n] = f.fields[n] as (typeof f.fields)[string];
    f.fields = fields;
    forms[key] = f;
  }
  out.forms = forms;
  await app.close();
  return out;
}

const isMain = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/panel-inventory.ts') ?? false;
if (isMain) {
  const outArg = process.argv.indexOf('--out');
  const startArg = process.argv.indexOf('--start');
  const start = startArg > 0 ? (process.argv[startArg + 1] ?? '/').split(',') : ['/'];
  takeInventory(start)
    .then((inv) => {
      const fieldCount = Object.values(inv.forms).reduce((n, f) => n + Object.keys(f.fields).length, 0);
      console.log(
        `${String(inv.pages.length)} pages, ${String(Object.keys(inv.forms).length)} forms, ${String(fieldCount)} fields, ` +
          `${String(inv.scripted.length)} scripted requests, ${String(inv.broken.length)} broken`,
      );
      for (const b of inv.broken) console.log(`  broken: ${b}`);
      if (outArg > 0) {
        const file = resolve(process.argv[outArg + 1] ?? 'panel-inventory.json');
        writeFileSync(file, JSON.stringify(inv, null, 1) + '\n');
        console.log(`written to ${file}`);
      }
      process.exit(0);
    })
    .catch((err: unknown) => {
      console.error(err);
      process.exit(1);
    });
}
