/**
 * What a bot's groups have to do with it: who was told, and whose names are known (CCB-S6-066, D-335).
 */

import type { Queryable } from '../../db/pool.js';
import { log } from '../../log.js';
import { allNameMarks } from '../../members/name-marks.js';
import type { OutsideModel } from './said-to-her.js';

const NAMES_FOR_MS = 60_000;

/**
 * For one bot. The names are those of everybody who ever wrote or was named, and of everybody who is in
 * the group and never wrote: `members` asks the core for those. Where that cannot be read, nothing is
 * sent, because a name nobody could look for would go out with it.
 */
export function outsideModelFor(
  db: Queryable,
  botProfileId: number,
  o: {
    members?: (groupId: number) => Promise<readonly string[]>;
    now?: () => number;
    /**
     * Says what waits to be said about new terms, where that tells of Claude too (CCB-S6-071): one
     * message and not two. 'waits': it could not be said yet, so nothing is sent.
     */
    announce?: (groupId: number) => Promise<'nothing' | 'said' | 'waits'>;
  } = {},
): OutsideModel {
  const now = o.now ?? ((): number => Date.now());
  const telling = new Map<number, Promise<number | null>>();
  const known = new Map<number, { at: number; names: string[] }>();
  let marked: { at: number; marks: ReadonlySet<string> } | null = null;

  const toldAt = async (groupId: number): Promise<number | null> => {
    const { rows } = await db.query<{ told_at: string | Date }>(
      "SELECT told_at FROM cinderella_outside_notices WHERE bot_profile_id = $1 AND group_id = $2 AND provider = 'anthropic'",
      [botProfileId, groupId],
    );
    return rows[0] ? new Date(rows[0].told_at).getTime() : null;
  };

  const tell = async (groupId: number, say: () => Promise<boolean>): Promise<number | null> => {
    const already = await toldAt(groupId);
    if (already !== null) return already;
    const terms = (await o.announce?.(groupId)) ?? 'nothing';
    if (terms === 'waits') return null;
    if (terms === 'said') return toldAt(groupId);
    if (!(await say())) {
      log.warn(`Claude: group ${String(groupId)} could not be told, so nothing of it is sent.`);
      return null;
    }
    const at = new Date(now());
    await db.query(
      `INSERT INTO cinderella_outside_notices (bot_profile_id, group_id, provider, told_at) VALUES ($1, $2, 'anthropic', $3)
       ON CONFLICT (bot_profile_id, group_id, provider) DO UPDATE SET told_at = EXCLUDED.told_at`,
      [botProfileId, groupId, at.toISOString()],
    );
    return at.getTime();
  };

  return {
    // Two messages at the same moment are told of once, and both wait for it.
    told: (groupId, say) => {
      const running = telling.get(groupId);
      if (running) return running;
      const mine = tell(groupId, say).finally(() => telling.delete(groupId));
      telling.set(groupId, mine);
      return mine;
    },
    marks: async () => {
      if (marked !== null && now() - marked.at < NAMES_FOR_MS) return marked.marks;
      marked = { at: now(), marks: await allNameMarks(db) };
      return marked.marks;
    },
    names: async (groupId) => {
      const had = known.get(groupId);
      if (had && now() - had.at < NAMES_FOR_MS) return had.names;
      const { rows } = await db.query<{ name: string }>(
        `SELECT DISTINCT sender_display_name AS name FROM messages WHERE NOT is_bot AND sender_display_name <> ''
         UNION SELECT DISTINCT display_name FROM message_mentions WHERE display_name <> ''`,
      );
      const names = [...rows.map((r) => r.name), ...((await o.members?.(groupId)) ?? [])];
      known.set(groupId, { at: now(), names });
      return names;
    },
  };
}
