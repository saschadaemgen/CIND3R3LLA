/**
 * PostgreSQL connection pool for Cinderella's archive DB.
 *
 * This is the *archive* database (messages, links, consent) — entirely separate
 * from the SimpleX core's own SQLite DB.
 */

import { Pool } from 'pg';
import { loadConfig } from '../config.js';
import { log } from '../log.js';

/**
 * The minimal query surface the DB layer depends on. Both `pg.Pool` and
 * `pg.PoolClient` satisfy it, which also lets tests inject an alternative
 * Postgres engine (e.g. an in-process one) without pulling in a live server.
 */
export interface Queryable {
  query<R = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

let pool: Pool | undefined;

/**
 * One question to the database may take this long, and waiting for a free connection this long
 * (CCB-S6-040). Far beyond anything asked here: it ends what would otherwise hang for ever and
 * take the ten connections everything shares with it. The migrations run without it, because a
 * new index over a grown table may rightly take its time.
 */
const STATEMENT_MS = 120_000;
const CONNECT_MS = 30_000;

/**
 * PostgreSQL translates a question it expects to be expensive into machine code first. It expects
 * that of everything that asks what is public, because it cannot see how rarely the inner parts of
 * those views run, and then translates for 70 to 90 ms what takes 28 (CCB-S6-059, measured on the
 * operator's server). Off for this program's own connections, and for nobody else on the machine.
 */
const OPTIONS = '-c jit=off';

export function getPool(o: { patient?: boolean } = {}): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: loadConfig().databaseUrl,
      connectionTimeoutMillis: CONNECT_MS,
      options: OPTIONS,
      ...(o.patient ? {} : { statement_timeout: STATEMENT_MS }),
    });
    // An idle connection that breaks says so here, and unheard it would end the process.
    pool.on('error', (err) => log.warn(`Database: an idle connection was lost: ${err.message}`));
  }
  return pool;
}

/** Verifies the DB is reachable; throws with a clear message otherwise. */
export async function assertDbReachable(db: Queryable = getPool()): Promise<void> {
  await db.query('SELECT 1');
}

/** Runs `fn` inside a transaction on a dedicated pooled client. */
export async function withTransaction<T>(fn: (db: Queryable) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}
