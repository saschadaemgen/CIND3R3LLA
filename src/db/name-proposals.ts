/**
 * A member's own name, proposed by them for the list of public names (CCB-S6-074 point 4, D-362).
 *
 * WHAT A MESSAGE CAN DO is here and is three things: propose the sender's own name, take it back, and ask
 * whether there is anything to take back. None of them puts a name on the list. What the operator does
 * (`confirmProposal`, `declineProposal`) is called by the panel and by nothing that handles a message.
 */

import { writeAudit } from './audit.js';
import type { Queryable } from './pool.js';
import { nameKey, PublicNameError, readPublicName, type ListedName } from './public-names.js';

export interface Proposal {
  id: number;
  botProfileId: number;
  groupId: number;
  groupName: string;
  memberId: string;
  name: string;
  meaning: string;
  state: 'waiting' | 'confirmed' | 'declined' | 'withdrawn';
  proposedAt: string;
  entryId: number | null;
  /** The language they spoke with her, where it is known. */
  lang: string | null;
}

interface Row {
  id: number; bot_profile_id: string; group_id: string; group_name: string; member_id: string; name: string; meaning: string; state: Proposal['state']; proposed_at: string | Date; entry_id: number | null; lang: string | null;
}
const COLUMNS = 'id, bot_profile_id, group_id, group_name, member_id, name, meaning, state, proposed_at, entry_id, lang';
const of = (r: Row): Proposal => ({
  id: Number(r.id), botProfileId: Number(r.bot_profile_id), groupId: Number(r.group_id), groupName: r.group_name, memberId: r.member_id, name: r.name, meaning: r.meaning,
  state: r.state, proposedAt: new Date(r.proposed_at).toISOString(), entryId: r.entry_id === null ? null : Number(r.entry_id), lang: r.lang,
});

export async function waitingProposals(db: Queryable): Promise<Proposal[]> {
  return (await db.query<Row>(`SELECT ${COLUMNS} FROM cinderella_public_name_proposals WHERE state = 'waiting' ORDER BY proposed_at, id`)).rows.map(of);
}
export async function proposalById(db: Queryable, id: number): Promise<Proposal | null> {
  const row = (await db.query<Row>(`SELECT ${COLUMNS} FROM cinderella_public_name_proposals WHERE id = $1`, [id])).rows[0];
  return row ? of(row) : null;
}

/* ── What a message can do ─────────────────────────────────────────────────── */

/** The sender proposes the name they carry. Throws in words where it can be no entry. */
export async function proposeOwnName(
  db: Queryable,
  who: { botProfileId: number; groupId: number; groupName: string; memberId: string; displayName: string; lang?: string },
  meaning: string,
): Promise<void> {
  const o = readPublicName({ name: who.displayName, meaning, about: '' });
  // A new one takes the place of the one before it.
  await db.query("DELETE FROM cinderella_public_name_proposals WHERE group_id = $1 AND member_id = $2 AND state = 'waiting'", [who.groupId, who.memberId]);
  const { rows } = await db.query<{ id: number }>(
    'INSERT INTO cinderella_public_name_proposals (bot_profile_id, group_id, group_name, member_id, name, meaning, lang) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
    [who.botProfileId, who.groupId, who.groupName, who.memberId, o.name, o.meaning, who.lang ?? null],
  );
  await writeAudit(db, 'member', 'cinderella.public-name.proposed', `proposal:${String(rows[0]?.id)}`, { member: who.memberId, group: who.groupId, meaning: o.meaning });
}

/** Is there anything this member could take back? */
export async function hasReleased(db: Queryable, memberId: string): Promise<boolean> {
  return (await db.query("SELECT 1 FROM cinderella_public_name_proposals WHERE member_id = $1 AND state IN ('waiting', 'confirmed') LIMIT 1", [memberId])).rows.length > 0;
}

/**
 * One word takes it back: the proposal that waits, and what came of an earlier one. In one statement, so
 * that an entry never goes on holding beside a proposal that was taken back.
 */
export async function takeBackOwnName(db: Queryable, memberId: string): Promise<'stopped' | 'cancelled' | 'nothing'> {
  const { rows } = await db.query<{ id: number; was_entry: number | null; stopped: boolean }>(
    `WITH mine AS (
       SELECT id, entry_id, state FROM cinderella_public_name_proposals WHERE member_id = $1 AND state IN ('waiting', 'confirmed') FOR UPDATE
     ), stopped AS (
       UPDATE cinderella_public_names SET taken_back_at = now() WHERE id IN (SELECT entry_id FROM mine WHERE state = 'confirmed') AND taken_back_at IS NULL RETURNING id
     ), done AS (
       UPDATE cinderella_public_name_proposals SET state = 'withdrawn', name = '', decided_at = now() WHERE id IN (SELECT id FROM mine) RETURNING id
     )
     SELECT mine.id, mine.entry_id AS was_entry, EXISTS (SELECT 1 FROM stopped WHERE stopped.id = mine.entry_id) AS stopped FROM mine`,
    [memberId],
  );
  for (const r of rows) await writeAudit(db, 'member', 'cinderella.public-name.taken-back', `proposal:${String(r.id)}`, { member: memberId, entry: r.was_entry === null ? null : Number(r.was_entry), stopped: r.stopped });
  return rows.some((r) => r.was_entry !== null) ? 'stopped' : rows.length > 0 ? 'cancelled' : 'nothing';
}

/* ── What the operator does ────────────────────────────────────────────────── */

/**
 * Onto the list, with the meaning the operator gives it. Whoever proposed it knows, everybody else of that
 * name is told as always. `current` is what the member is called now.
 */
export async function confirmProposal(db: Queryable, id: number, given: { meaning: string; about: string }, current: string | null, actor: string): Promise<number> {
  const p = await proposalById(db, id);
  if (p === null || p.state !== 'waiting') throw new PublicNameError('That proposal is not open any more. The member may have taken it back.');
  const o = readPublicName({ name: p.name, ...given });
  if (current === null) throw new PublicNameError('That member is not in the group any more. Nothing was put on the list.');
  if (nameKey(current) !== nameKey(p.name)) throw new PublicNameError('That member goes by another name now. They would have to propose that one.');
  const before = (await db.query<{ meaning: string; taken_back_at: unknown }>('SELECT meaning, taken_back_at FROM cinderella_public_names WHERE name_key = $1', [nameKey(o.name)])).rows[0];
  // One statement: the proposal is taken and the entry stands, or neither. A word of the member that
  // arrives in the same moment finds the one or the other.
  const { rows } = await db.query<{ id: number }>(
    `WITH open AS (
       SELECT id FROM cinderella_public_name_proposals WHERE id = $1 AND state = 'waiting' FOR UPDATE
     ), entry AS (
       INSERT INTO cinderella_public_names (name, name_key, meaning, about, created_by)
       SELECT $2, $3, $4, $5, $6 FROM open
       ON CONFLICT (name_key) DO UPDATE SET meaning = EXCLUDED.meaning, about = EXCLUDED.about, taken_back_at = NULL, checked_at = NULL
       RETURNING id
     ), done AS (
       UPDATE cinderella_public_name_proposals SET state = 'confirmed', decided_at = now(), entry_id = (SELECT id FROM entry), entry_meaning = $4 WHERE id IN (SELECT id FROM open) RETURNING id
     )
     SELECT entry.id FROM entry, done`,
    [id, o.name, nameKey(o.name), o.meaning, o.about, actor],
  );
  const entry = rows[0];
  if (!entry) throw new PublicNameError('That proposal is not open any more. The member may have taken it back.');
  // Everybody else was told of another meaning, or of an entry that had ended since.
  if (before === undefined || before.meaning !== o.meaning || before.taken_back_at !== null) await db.query('UPDATE cinderella_public_name_carriers SET told_at = NULL, told_how = NULL, failed_at = NULL WHERE entry_id = $1', [entry.id]);
  await writeAudit(db, actor, 'cinderella.public-name.confirmed', o.name, { proposal: id, meaning: o.meaning, proposed: p.meaning });
  return Number(entry.id);
}

export async function declineProposal(db: Queryable, id: number, actor: string): Promise<Proposal> {
  const p = await proposalById(db, id);
  const { rows } = await db.query("UPDATE cinderella_public_name_proposals SET state = 'declined', name = '', decided_at = now() WHERE id = $1 AND state = 'waiting' RETURNING id", [id]);
  if (p === null || rows.length === 0) throw new PublicNameError('That proposal is not open any more.');
  await writeAudit(db, actor, 'cinderella.public-name.declined', `proposal:${String(id)}`, { member: p.memberId });
  return p;
}

/** Whoever proposed this entry with this very meaning knows of it, in the eyes of every bot in the room. */
export async function memberKnows(db: Queryable, entry: Pick<ListedName, 'id' | 'meaning'>, at: Date): Promise<void> {
  await db.query(
    `UPDATE cinderella_public_name_carriers c SET told_at = $3, told_how = 'member', failed_at = NULL
      WHERE c.entry_id = $1 AND c.told_at IS NULL AND EXISTS (
        SELECT 1 FROM cinderella_public_name_proposals p WHERE p.entry_id = c.entry_id AND p.member_id = c.member_id AND p.state = 'confirmed' AND p.entry_meaning = $2)`,
    [entry.id, entry.meaning, at.toISOString()],
  );
}

/* ── The decision is told (CCB-S6-079) ─────────────────────────────────────── */

const TRY_AGAIN = "interval '6 hours'";
/** After this long it is no news any more, and whoever could not be reached has seen it otherwise. */
const NO_NEWS = "interval '7 days'";
/** Decided, and whoever proposed it has not been told. */
export async function untoldDecisions(db: Queryable, at: Date): Promise<(Proposal & { entryMeaning: string | null })[]> {
  const { rows } = await db.query<Row & { entry_meaning: string | null }>(
    `SELECT ${COLUMNS}, entry_meaning FROM cinderella_public_name_proposals
      WHERE state IN ('confirmed', 'declined') AND told_at IS NULL AND decided_at > $1::timestamptz - ${NO_NEWS} AND (tell_tried IS NULL OR tell_tried < $1::timestamptz - ${TRY_AGAIN})
      ORDER BY id`,
    [at.toISOString()],
  );
  return rows.map((r) => ({ ...of(r), entryMeaning: r.entry_meaning }));
}
export async function noteDecisionTold(db: Queryable, id: number, at: Date, arrived: boolean): Promise<void> {
  await db.query(`UPDATE cinderella_public_name_proposals SET tell_tried = $2${arrived ? ', told_at = $2' : ''} WHERE id = $1`, [id, at.toISOString()]);
}

/** Members who took their own name back. It is not put on the list again over their heads. */
export async function tookItBack(db: Queryable, memberIds: readonly string[]): Promise<number> {
  if (memberIds.length === 0) return 0;
  const { rows } = await db.query<{ n: string }>(
    `SELECT count(DISTINCT member_id) AS n FROM cinderella_public_name_proposals p
      WHERE member_id = ANY($1::text[]) AND state = 'withdrawn'
        AND NOT EXISTS (SELECT 1 FROM cinderella_public_name_proposals q WHERE q.member_id = p.member_id AND q.id > p.id AND q.state = 'confirmed')`,
    [[...memberIds]],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Somebody who left is asked about nothing any more. What they released stays until it is taken off. */
export async function forgetWhoLeft(db: Queryable, group: { botProfileId: number; groupId: number; members: readonly string[] }): Promise<void> {
  await db.query(
    "DELETE FROM cinderella_public_name_proposals WHERE bot_profile_id = $1 AND group_id = $2 AND state <> 'confirmed' AND NOT (member_id = ANY($3::text[]))",
    [group.botProfileId, group.groupId, [...group.members]],
  );
}
