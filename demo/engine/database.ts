/**
 * The sample database of one tab. It lives in the tab's memory, is filled from the sample data that
 * was packed when the demo was built, and is gone with the tab. No database runs on a server for
 * the demo, and none is asked.
 */

import { PGlite, type PGliteOptions } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';

export interface Answered { rows: never[]; rowCount: number }
export interface Table { name: string; rows: Record<string, unknown>[]; moments: string[]; sequences: [name: string, last: string, called: boolean][] }
/** What the build packs: the shape of the database as statements, and its rows. */
export interface Snapshot { at: number; schema: string[]; tables: Table[] }

let pg: PGlite | null = null;
let held: Promise<void> = Promise.resolve();

async function ask(text: string, values?: readonly unknown[]): Promise<Answered> {
  if (!pg) throw new Error('The sample database is not open yet.');
  const r = await pg.query(text, values ? [...values] : undefined);
  return { rows: r.rows as never[], rowCount: r.affectedRows || r.rows.length };
}

/** There is one connection. Whoever has it for a transaction has it alone. */
export async function query(text: string, values?: readonly unknown[]): Promise<Answered> {
  await held;
  return ask(text, values);
}
export async function client(): Promise<{ query: typeof ask; release(): void }> {
  const before = held;
  let release = (): void => undefined;
  held = new Promise((done) => { release = done; });
  await before;
  return { query: ask, release: () => release() };
}
export const db = { query } as { query<R>(text: string, values?: readonly unknown[]): Promise<{ rows: R[]; rowCount: number | null }> };

export async function open(o: PGliteOptions, snapshot: Snapshot, now: number): Promise<void> {
  const extension = { ...vector, setup: async (p: unknown, e: unknown) => ({ ...(await (vector.setup as (...a: unknown[]) => Promise<object>)(p, e)), bundlePath: new URL('https://demo.invalid/vector') }) };
  pg = new PGlite({ ...o, extensions: { vector: extension as unknown as typeof vector } });
  await pg.waitReady;
  await pg.exec("SET session_replication_role = 'replica'; SET check_function_bodies = off;");
  for (const s of snapshot.schema) await pg.exec(s);
  const shift = now - snapshot.at;
  const day = (n: number): string => new Date(now - n * 86_400_000).toISOString().slice(0, 10);
  for (const t of snapshot.tables) {
    if (t.rows.length > 0) {
      // A day in a text is written as "@day-3@", three days before whoever looks opened the demo.
      const rows = JSON.stringify(t.rows).replace(/@day-(\d+)@/g, (_, n: string) => day(Number(n)));
      const columns = Object.keys(t.rows[0] as object).map((c) => `"${c}"`).join(', ');
      await pg.query(`INSERT INTO "${t.name}" (${columns}) OVERRIDING SYSTEM VALUE SELECT ${columns} FROM jsonb_populate_recordset(NULL::"${t.name}", $1::jsonb)`, [rows]);
      if (t.moments.length > 0 && Math.abs(shift) > 60_000) {
        await pg.query(`UPDATE "${t.name}" SET ${t.moments.map((c) => `"${c}" = "${c}" + $1::interval`).join(', ')}`, [`${String(Math.round(shift / 1000))} seconds`]);
      }
    }
    for (const [name, last, called] of t.sequences) await pg.query('SELECT setval($1::regclass, $2::bigint, $3)', [name, last, called]);
  }
  await pg.exec("SET session_replication_role = 'origin'; RESET check_function_bodies;");
}
export async function close(): Promise<void> {
  await pg?.close();
  pg = null;
}
