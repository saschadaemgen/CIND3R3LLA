/**
 * Her own files get names the core has never heard (CCB-S6-072, D-343).
 *
 * Until {@link Outbox} came, the core was given the paths of her own files: pictures and videos of
 * a channel, encoded songs, and the song itself where it has no cover. It still holds those paths
 * and would remove what lies there. Its database is not ours to edit, so the files move instead:
 * each gets a new name beside its old one, and the core's path points at nothing.
 *
 * Runs once, before the core starts, and is safe to run again after a crash: the new name exists
 * and is written down before the old one goes. Until it has been through without a fault, nothing
 * is deleted from the core (`originalsAreSafe`).
 */

import { copyFile, link, stat, unlink } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type { Queryable } from '../db/pool.js';
import { getSetting, setSetting } from '../db/settings.js';
import { log } from '../log.js';
import { freshName } from '../media/fresh-name.js';
import { status } from '../web/status.js';

export const ORIGINALS_KEY = 'originalsOutOfReach';

/** Every column that holds a path the core was once given. Names are written here, never read in. */
const HELD = [
  { table: 'cinderella_bridge_posts', column: 'media_path', root: 'bridge' },
  { table: 'cinderella_tracks', column: 'file_path', root: 'music' },
  { table: 'cinderella_tracks', column: 'encoded_path', root: 'music' },
] as const;

export interface MovedOriginals {
  moved: number;
  /** Rows whose file was gone already. */
  missing: number;
  failed: number;
}

export async function originalsAreSafe(db: Queryable): Promise<boolean> {
  return (await getSetting(db, ORIGINALS_KEY)) !== undefined;
}

export async function moveOriginals(
  db: Queryable,
  roots: { bridge: string; music: string },
): Promise<MovedOriginals | null> {
  if (await originalsAreSafe(db)) return null;
  const out: MovedOriginals = { moved: 0, missing: 0, failed: 0 };
  for (const { table, column, root } of HELD) {
    const base = resolve(roots[root]) + sep;
    const { rows } = await db.query<{ id: string | number; path: string }>(
      `SELECT id, ${column} AS path FROM ${table} WHERE ${column} IS NOT NULL ORDER BY id`,
    );
    for (const row of rows) {
      try {
        if (!resolve(row.path).startsWith(base)) throw new Error('its path lies outside the folder it belongs to');
        if ((await stat(row.path).catch(() => null)) === null) {
          out.missing += 1;
          continue;
        }
        const to = freshName(row.path);
        await link(row.path, to).catch(async () => copyFile(row.path, to));
        await db.query(`UPDATE ${table} SET ${column} = $2 WHERE id = $1`, [row.id, to]);
        await unlink(row.path);
        out.moved += 1;
      } catch (error) {
        out.failed += 1;
        log.error(`originals: ${table} ${String(row.id)} could not be moved (${error instanceof Error ? error.message : String(error)}).`);
      }
    }
  }
  if (out.failed > 0) {
    status.error(`${String(out.failed)} file(s) of hers could not be moved out of SimpleX's reach. Nothing is deleted in SimpleX until that has worked; it is tried again at the next start.`);
    return out;
  }
  await setSetting(db, ORIGINALS_KEY, { ...out, at: new Date().toISOString() });
  log.info(`originals: ${String(out.moved)} file(s) are out of the core's reach, ${String(out.missing)} were gone already.`);
  return out;
}
