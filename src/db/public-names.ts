/**
 * The list of public names, and who of the members carries one of them (CCB-S6-074, D-360).
 *
 * ONLY THE PANEL WRITES THE LIST. Nothing that handles a message imports the functions that change it.
 */

import { writeAudit } from './audit.js';
import type { Queryable } from './pool.js';
import { NO_NAME } from '../interaction/claude/names.js';
import type { PublicName } from '../interaction/public-names.js';
import { fold } from '../interaction/text.js';

/** A refusal in words for the page. */
export class PublicNameError extends Error {
  override name = 'PublicNameError';
}

/** From the private message to the moment the entry holds: time to read it and to object. */
export const TIME_TO_OBJECT_MS = 24 * 60 * 60_000;

export interface Carrier {
  entryId: number;
  botProfileId: number;
  groupId: number;
  groupName: string;
  memberId: string;
  toldAt: string | null;
  /** 'member': they proposed the name themselves. */
  toldHow: 'her' | 'operator' | 'member' | null;
  failedAt: string | null;
}

export interface ListedName extends PublicName {
  createdAt: string;
  createdBy: string;
  checkedAt: string | null;
  /** The member who released it took it back. Then it does not hold, whatever else is true. */
  takenBackAt: string | null;
  carriers: Carrier[];
}

/** One form of a name for the question "is it on the list already?". */
export const nameKey = (name: string): string => fold(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** When this entry holds, in milliseconds, or null while that cannot be said. */
export function holdsFrom(entry: Pick<ListedName, 'checkedAt' | 'createdAt' | 'carriers' | 'takenBackAt'>): number | null {
  if (entry.takenBackAt !== null || entry.checkedAt === null) return null;
  let from = Date.parse(entry.createdAt);
  for (const c of entry.carriers) {
    if (c.toldAt === null) return null;
    from = Math.max(from, Date.parse(c.toldAt) + (c.toldHow === 'her' ? TIME_TO_OBJECT_MS : 0));
  }
  return from;
}
export const holds = (entry: Pick<ListedName, 'checkedAt' | 'createdAt' | 'carriers' | 'takenBackAt'>, now: number): boolean => {
  const from = holdsFrom(entry);
  return from !== null && from <= now;
};

const iso = (v: string | Date | null): string | null => (v === null ? null : new Date(v).toISOString());

export async function listPublicNames(db: Queryable): Promise<ListedName[]> {
  const { rows } = await db.query<{ id: number; name: string; meaning: string; about: string; created_at: string | Date; created_by: string; checked_at: string | Date | null; taken_back_at: string | Date | null }>(
    'SELECT id, name, meaning, about, created_at, created_by, checked_at, taken_back_at FROM cinderella_public_names ORDER BY lower(name), id',
  );
  const { rows: who } = await db.query<{ entry_id: number; bot_profile_id: string; group_id: string; group_name: string; member_id: string; told_at: string | Date | null; told_how: 'her' | 'operator' | 'member' | null; failed_at: string | Date | null }>(
    'SELECT entry_id, bot_profile_id, group_id, group_name, member_id, told_at, told_how, failed_at FROM cinderella_public_name_carriers ORDER BY found_at, member_id',
  );
  return rows.map((r) => ({
    id: Number(r.id), name: r.name, meaning: r.meaning, about: r.about, createdAt: iso(r.created_at) ?? '', createdBy: r.created_by, checkedAt: iso(r.checked_at), takenBackAt: iso(r.taken_back_at),
    carriers: who.filter((c) => Number(c.entry_id) === Number(r.id)).map((c) => ({
      entryId: Number(c.entry_id), botProfileId: Number(c.bot_profile_id), groupId: Number(c.group_id), groupName: c.group_name, memberId: c.member_id,
      toldAt: iso(c.told_at), toldHow: c.told_how, failedAt: iso(c.failed_at),
    })),
  }));
}

export interface PublicNameInput {
  name: string;
  meaning: string;
  about: string;
}

/** Signs that would let a name or a meaning read as something else where it is put into a text. */
const SIGNS = /["“”„\\<>{}[\]()\p{Cc}\p{Co}]/u;

/** The three lines of an entry, or a refusal in words. */
export function readPublicName(o: PublicNameInput): PublicNameInput {
  const line = (x: string): string => x.replace(/\s+/gu, ' ').trim();
  const [name, meaning, about] = [line(o.name), line(o.meaning), line(o.about)];
  if (name === '') throw new PublicNameError('Enter the name.');
  if (meaning === '') throw new PublicNameError('Say who or what that is, like "the musician". A name without a meaning is not put on the list: the sentence around it could be about a member.');
  if (SIGNS.test(name) || SIGNS.test(meaning)) throw new PublicNameError('Leave out quotation marks and brackets in the name and in what it means.');
  if (/[\p{Cc}\p{Co}]/u.test(about)) throw new PublicNameError('There is a sign in the line that cannot be used.');
  const key = nameKey(name);
  if ([...key].length < 2) throw new PublicNameError('That is too short for a name.');
  if (name.length > 60 || meaning.length > 60) throw new PublicNameError('The name and what it means have at most 60 letters each.');
  if (!/\p{L}{3}/u.test(meaning)) throw new PublicNameError('Say who or what that is in a word or two, like "the author" or "the company".');
  if (nameKey(meaning) === key) throw new PublicNameError('What it means cannot be the name itself. Say what kind of public figure it is, like "the musician".');
  if (/^(?:(?:the|a|an|der|die|das|ein|eine) )?(?:member|guest|person|human|somebody|someone|man|woman|guy|user|friend|mitglied|gast|mensch|jemand|mann|frau|typ|freund\p{L}*)$/iu.test(meaning)) {
    throw new PublicNameError(`"${meaning}" can be anybody. Say what they are known for, like "the musician". This list is not for private people.`);
  }
  if (NO_NAME.has(key)) throw new PublicNameError(`"${name}" is an ordinary word. She can say it without this list.`);
  if (about.length > 300) throw new PublicNameError('The line about it has at most 300 letters.');
  return { name, meaning, about };
}

export async function addPublicName(db: Queryable, given: PublicNameInput, actor: string): Promise<number> {
  const o = readPublicName(given);
  const { rows } = await db.query<{ id: number }>(
    'INSERT INTO cinderella_public_names (name, name_key, meaning, about, created_by) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (name_key) DO NOTHING RETURNING id',
    [o.name, nameKey(o.name), o.meaning, o.about, actor],
  );
  if (!rows[0]) throw new PublicNameError(`"${o.name}" is on the list already. One name has one meaning there.`);
  await writeAudit(db, actor, 'cinderella.public-name.add', o.name, { meaning: o.meaning });
  return Number(rows[0].id);
}

/** What it means and the line about it. Another name is another entry. */
export async function savePublicName(db: Queryable, id: number, given: Omit<PublicNameInput, 'name'>, actor: string): Promise<void> {
  const { rows } = await db.query<{ name: string; meaning: string; taken_back_at: unknown }>('SELECT name, meaning, taken_back_at FROM cinderella_public_names WHERE id = $1', [id]);
  const had = rows[0];
  if (!had) throw new PublicNameError('That name is not on the list any more. Nothing was saved.');
  if (had.taken_back_at !== null) throw new PublicNameError('The member took this name back. It can only be taken off the list, or proposed by them again.');
  const o = readPublicName({ ...given, name: had.name });
  await db.query('UPDATE cinderella_public_names SET meaning = $2, about = $3 WHERE id = $1', [id, o.meaning, o.about]);
  // They were told of another meaning. They are told again, and it waits again.
  if (o.meaning !== had.meaning) await db.query('UPDATE cinderella_public_name_carriers SET told_at = NULL, told_how = NULL, failed_at = NULL WHERE entry_id = $1', [id]);
  await writeAudit(db, actor, 'cinderella.public-name.change', had.name, { meaning: o.meaning, before: had.meaning });
}

export async function removePublicName(db: Queryable, id: number, actor: string): Promise<void> {
  const { rows } = await db.query<{ name: string }>('DELETE FROM cinderella_public_names WHERE id = $1 RETURNING name', [id]);
  if (!rows[0]) throw new PublicNameError('That name is not on the list any more.');
  await writeAudit(db, actor, 'cinderella.public-name.remove', rows[0].name, {});
}

/** The operator told everybody here who carries it. Nothing waits for an answer then. */
export async function operatorTold(db: Queryable, id: number, actor: string): Promise<void> {
  const { rows } = await db.query<{ name: string; taken_back_at: unknown }>('SELECT name, taken_back_at FROM cinderella_public_names WHERE id = $1', [id]);
  if (!rows[0]) throw new PublicNameError('That name is not on the list any more.');
  if (rows[0].taken_back_at !== null) throw new PublicNameError('The member took this name back. Nobody can say for them that it holds.');
  const { rowCount } = await db.query("UPDATE cinderella_public_name_carriers SET told_at = now(), told_how = 'operator' WHERE entry_id = $1 AND told_how IS DISTINCT FROM 'operator' AND told_how IS DISTINCT FROM 'member'", [id]);
  await writeAudit(db, actor, 'cinderella.public-name.told', rows[0].name, { members: rowCount ?? 0 });
}

/** Who carries an entry now. Whoever is new has not been told; whoever is gone is forgotten. */
export async function setCarriers(
  db: Queryable,
  entryId: number,
  now: readonly { botProfileId: number; groupId: number; groupName: string; memberId: string }[],
  /** The groups that were read. What is known of any other stays as it is. */
  read: readonly { botProfileId: number; groupId: number }[],
): Promise<void> {
  for (const c of now) {
    await db.query(
      `INSERT INTO cinderella_public_name_carriers (entry_id, bot_profile_id, group_id, member_id, group_name) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (entry_id, bot_profile_id, group_id, member_id) DO UPDATE SET group_name = EXCLUDED.group_name`,
      [entryId, c.botProfileId, c.groupId, c.memberId, c.groupName],
    );
  }
  for (const g of read) {
    const here = now.filter((c) => c.botProfileId === g.botProfileId && c.groupId === g.groupId).map((c) => c.memberId);
    await db.query('DELETE FROM cinderella_public_name_carriers WHERE entry_id = $1 AND bot_profile_id = $2 AND group_id = $3 AND NOT (member_id = ANY($4::text[]))', [entryId, g.botProfileId, g.groupId, here]);
  }
}
/** Groups none of her bots is in any more hold nobody who would have to be told. */
export async function forgetOtherGroups(db: Queryable, entryId: number, groups: readonly { botProfileId: number; groupId: number }[]): Promise<void> {
  await db.query(
    "DELETE FROM cinderella_public_name_carriers WHERE entry_id = $1 AND NOT ((bot_profile_id::text || ':' || group_id::text) = ANY($2::text[]))",
    [entryId, groups.map((g) => `${String(g.botProfileId)}:${String(g.groupId)}`)],
  );
}
export async function noteChecked(db: Queryable, entryId: number, at: Date): Promise<void> {
  await db.query('UPDATE cinderella_public_names SET checked_at = $2 WHERE id = $1', [entryId, at.toISOString()]);
}
export async function noteTold(db: Queryable, c: Carrier, at: Date, delivered: boolean): Promise<void> {
  await db.query(
    delivered
      ? "UPDATE cinderella_public_name_carriers SET told_at = $5, told_how = 'her', failed_at = NULL WHERE entry_id = $1 AND bot_profile_id = $2 AND group_id = $3 AND member_id = $4 AND told_at IS NULL"
      : 'UPDATE cinderella_public_name_carriers SET failed_at = $5 WHERE entry_id = $1 AND bot_profile_id = $2 AND group_id = $3 AND member_id = $4',
    [c.entryId, c.botProfileId, c.groupId, c.memberId, at.toISOString()],
  );
}
