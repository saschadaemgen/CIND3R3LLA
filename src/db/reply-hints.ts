/**
 * Who was told today that she hears a reply or her name (CCB-S6-050).
 *
 * In the database, because "once a day" has to hold across a restart. One row per member, holding
 * whom and when and nothing else; it is deleted once it is a day old.
 */

import type { Queryable } from './pool.js';

/** Takes the one hint of the day for this member. True for the first who asks. */
export async function claimReplyHint(db: Queryable, memberId: string, now: Date): Promise<boolean> {
  await db.query(`DELETE FROM reply_hints WHERE hinted_at <= $1::timestamptz - INTERVAL '1 day'`, [now]);
  const { rowCount, rows } = await db.query(
    `INSERT INTO reply_hints (member_id, hinted_at) VALUES ($1, $2)
     ON CONFLICT (member_id) DO NOTHING RETURNING member_id`,
    [memberId, now],
  );
  return (rowCount ?? rows.length) > 0;
}

/** The hint did not go out, so it was none. */
export async function releaseReplyHint(db: Queryable, memberId: string): Promise<void> {
  await db.query('DELETE FROM reply_hints WHERE member_id = $1', [memberId]);
}
