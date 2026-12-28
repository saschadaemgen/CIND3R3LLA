/**
 * The pictures and links of the places posts come from: channels and groups (CCB-S6-043, D-309).
 *
 * Read off the core whenever it is asked for its groups, when a group's profile changes, and with
 * every post of a channel. Kept as members' pictures are, small and without metadata. Whether one
 * may be shown is decided where it is served, never by its being here.
 */

import type { Queryable } from './pool.js';
import { cleanPicture, readPicture } from './member-pictures.js';
import { log } from '../log.js';

/** What the core says about one group or channel, in the words this file needs. */
export interface SourceProfile {
  /** A channel's key, or null for a group people talk in. */
  channelKey: string | null;
  groupId: number;
  image: string | undefined;
  /** The channel's own public link. */
  link?: string | undefined;
}

export const groupSource = (groupId: number): string => `group:${String(groupId)}`;

/** A channel's link as a website can open it, or null for anything else. */
export function webLink(link: string | null | undefined): string | null {
  const web = (link ?? '').trim().replace(/^simplex:\//, 'https://simplex.chat/');
  try {
    return web.length <= 2000 && new URL(web).protocol === 'https:' ? web : null;
  } catch {
    return null;
  }
}

/** Keeps a source's picture as it is NOW. One that has none any more loses the copy. */
export async function noteSource(db: Queryable, p: SourceProfile): Promise<void> {
  const source = p.channelKey ?? groupSource(p.groupId);
  const link = p.channelKey === null ? null : webLink(p.link);
  if (link !== null) {
    await db.query(
      `UPDATE cinderella_bridge_channel_publication SET channel_link = $2
        WHERE channel_key = $1 AND channel_link IS DISTINCT FROM $2`,
      [source, link],
    );
  }
  const read = readPicture(p.image);
  if (read === null) {
    await db.query('DELETE FROM cinderella_source_pictures WHERE source = $1', [source]);
    return;
  }
  const same = await db.query('SELECT 1 FROM cinderella_source_pictures WHERE source = $1 AND source_sha = $2', [source, read.sha]);
  if (same.rows.length > 0) return;
  let picture: Buffer;
  try {
    picture = await cleanPicture(read.bytes);
  } catch (err) {
    // The name of the source is not logged, only which record it is.
    log.warn(`Pictures: the one of ${source} cannot be read, the last one stays (${err instanceof Error ? err.message : String(err)}).`);
    return;
  }
  await db.query(
    `INSERT INTO cinderella_source_pictures (source, picture, source_sha) VALUES ($1, $2, $3)
     ON CONFLICT (source) DO UPDATE SET
       picture = EXCLUDED.picture, source_sha = EXCLUDED.source_sha, updated_at = now()`,
    [source, picture, read.sha],
  );
}

export async function sourcePicture(db: Queryable, sources: readonly string[]): Promise<Buffer | null> {
  const { rows } = await db.query<{ picture: Uint8Array }>(
    'SELECT picture FROM cinderella_source_pictures WHERE source = ANY($1::text[]) ORDER BY updated_at DESC LIMIT 1',
    [[...sources]],
  );
  return rows[0] ? Buffer.from(rows[0].picture) : null;
}

/** Which of these have one. */
export async function withPicture(db: Queryable, sources: readonly string[]): Promise<Set<string>> {
  if (sources.length === 0) return new Set();
  const { rows } = await db.query<{ source: string }>(
    'SELECT source FROM cinderella_source_pictures WHERE source = ANY($1::text[])',
    [[...sources]],
  );
  return new Set(rows.map((r) => r.source));
}

/** What a public page may say about a channel that is public WITH its name. Any other is not in here. */
export interface ChannelLook {
  key: string;
  hasPicture: boolean;
  /** Set only while "Visitors may open this channel" is on. */
  link: string | null;
}

/** By public id. The one place that decides whether a channel's picture and link may be shown. */
export async function channelLooks(db: Queryable, publicIds: readonly string[]): Promise<Map<string, ChannelLook>> {
  const ids = [...new Set(publicIds)];
  if (ids.length === 0) return new Map();
  const { rows } = await db.query<{ public_id: string; channel_key: string; has: boolean; link: string | null }>(
    `SELECT p.public_id, p.channel_key,
            EXISTS (SELECT 1 FROM cinderella_source_pictures s WHERE s.source = p.channel_key) AS has,
            CASE WHEN p.open_link THEN p.channel_link END AS link
       FROM cinderella_bridge_channel_publication p
      WHERE p.public_id = ANY($1::text[]) AND p.publish AND NOT p.anonymise`,
    [ids],
  );
  return new Map(rows.map((r) => [r.public_id, { key: r.channel_key, hasPicture: r.has, link: r.link }]));
}
