/**
 * What her texts said before they were changed (CCB-S6-070). The operator writes her character, her story
 * and her moods by hand; a new one must not cost him the old one.
 */

import type { Queryable } from './pool.js';

export interface OldText {
  id: number;
  subject: string;
  text: string;
  actor: string;
  changedAt: string;
}

/** Keeps each text that is about to change. One that was empty is nothing to keep. */
export async function keepOldTexts(db: Queryable, botProfileId: number | null, actor: string, changes: readonly (readonly [subject: string, before: string, after: string])[]): Promise<void> {
  for (const [subject, before, after] of changes) {
    if (before === after || before.trim() === '') continue;
    await db.query('INSERT INTO cinderella_text_history (bot_profile_id, subject, old_text, actor) VALUES ($1, $2, $3, $4)', [botProfileId, subject, before, actor]);
  }
}

/** Those of one bot, and those that are the same for all: the moods, and what is said about where she runs. */
export async function oldTexts(db: Queryable, botProfileId: number, most = 20): Promise<OldText[]> {
  const { rows } = await db.query<{ id: string; subject: string; old_text: string; actor: string; changed_at: string | Date }>(
    'SELECT id, subject, old_text, actor, changed_at FROM cinderella_text_history WHERE bot_profile_id = $1 OR bot_profile_id IS NULL ORDER BY changed_at DESC, id DESC LIMIT $2',
    [botProfileId, most],
  );
  return rows.map((r) => ({ id: Number(r.id), subject: r.subject, text: r.old_text, actor: r.actor, changedAt: new Date(r.changed_at).toISOString() }));
}
