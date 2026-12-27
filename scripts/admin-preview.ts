/**
 * Local admin-console preview: boots the REAL server with the REAL views on
 * 127.0.0.1:8788 against an in-process PGlite database seeded with placeholder
 * data. No live PostgreSQL, no SimpleX core, no secrets.
 *
 *   npx tsx scripts/admin-preview.ts
 *   -> http://127.0.0.1:8788/preview-login
 *
 * DEV ONLY. Uses fixed placeholder credentials and seeded fake data; never run
 * on a public host. The seeding lives in `scripts/lib/preview-app.ts`.
 */

import { buildPreviewApp } from './lib/preview-app.js';

// `PORT` as well as `PREVIEW_PORT`, so a launcher that assigns a free port can hand one
// over when 8788 is already taken by an older preview.
const PORT = Number(process.env['PREVIEW_PORT'] ?? process.env['PORT']) || 8788;

async function main(): Promise<void> {
  const { app, password } = await buildPreviewApp(PORT);
  await app.listen({ host: '127.0.0.1', port: PORT });
  console.log(`Admin preview: http://127.0.0.1:${String(PORT)}  (operator / ${password})`);
}

main().catch((err: unknown) => {
  console.error('admin-preview crashed:', err);
  process.exit(1);
});
