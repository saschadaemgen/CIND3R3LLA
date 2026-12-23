/**
 * One Book of Eli, one "i" (CCB-S6-008). Fails when the two-i spelling comes back in any reply,
 * console string or prompt text. A member may type it; she never writes it.
 *
 *   npx tsx scripts/verify-one-book.ts
 */

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { DEFAULT_INTERACTION } from '../src/interaction/settings.js';

const WRONG = /el{1,2}ii|Elii/i;
let failures = 0;
function check(label: string, found: string[]): void {
  if (found.length > 0) failures++;
  console.log(`  [${found.length === 0 ? 'PASS' : 'FAIL'}] ${label}${found.length ? `: ${found.slice(0, 5).join(' | ')}` : ''}`);
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'data' ? [] : sources(path);
    return /\.(ts|json|css)$/.test(name) ? [path] : [];
  });
}

async function main(): Promise<void> {
  check('the source: replies, console strings, prompt assembly', sources('src').filter((f) => WRONG.test(readFileSync(f, 'utf8'))));
  check(
    'every shipped reply line, both languages',
    Object.entries(DEFAULT_INTERACTION.persona).flatMap(([lang, lines]) =>
      Object.entries(lines).filter(([, v]) => WRONG.test(v)).map(([k]) => `${lang}.${k}`),
    ),
  );
  const pg = new PGlite({ extensions: { vector } });
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  for (const table of ['cinderella_prompt_rules', 'cinderella_recital_chapters']) {
    const { rows } = await pg.query<{ row: string }>(`SELECT t::text AS row FROM ${table} t`);
    check(`${table} after the migrations (${String(rows.length)} rows)`, rows.filter((r) => WRONG.test(r.row)).map((r) => r.row.slice(0, 60)));
  }
  check('control: the pattern does catch it', WRONG.test('the Book of Elii') ? [] : ['missed']);
  await pg.close();
  console.log(failures === 0 ? '\nPASS' : `\n${String(failures)} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
