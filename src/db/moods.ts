/**
 * Moods, and the one that holds now (CCB-S6-070, D-339). What is decided about them is in
 * `interaction/mood.ts`; this only keeps the rows.
 *
 * A row about somebody holds their id in the group and nothing they said, and it is gone after the
 * midnight at which it ends.
 */

import {
  MOOD_EXAMPLE_MAX_CHARS,
  MOOD_NAME_MAX_CHARS,
  MOOD_VOICE_MAX_CHARS,
  MOOD_WORDS_MAX_CHARS,
  type Mood,
  type MoodKind,
  type MoodLayer,
  type MoodNow,
  type SetBy,
} from '../interaction/mood.js';
import { writeAudit } from './audit.js';
import { keepOldTexts } from './text-history.js';
import type { Queryable } from './pool.js';

interface MoodRow {
  id: string | number;
  slug: string;
  kind: MoodKind;
  name: string;
  words: string;
  voice: string;
  example: string;
  enabled: boolean;
}
const moodOf = (r: MoodRow): Mood => ({ ...r, id: Number(r.id) });

export async function listMoods(db: Queryable): Promise<Mood[]> {
  const { rows } = await db.query<MoodRow>('SELECT id, slug, kind, name, words, voice, example, enabled FROM cinderella_moods ORDER BY kind, id');
  return rows.map(moodOf);
}

/** Everything the engine weighs for one group of one bot. */
export interface MoodDesk {
  moods: Mood[];
  now: MoodNow[];
  /** Whether what happens here may put her in one. */
  ownMoods: boolean;
}

interface NowRow {
  id: string | number;
  group_id: string | number;
  member_id: string | null;
  layer: MoodLayer;
  mood_id: string | number | null;
  wish: string | null;
  set_by: SetBy;
  setter_member_id: string | null;
  set_at: string | Date;
  ends_at: string | Date | null;
}
const nowOf = (r: NowRow, moods: readonly Mood[]): MoodNow => ({
  id: Number(r.id),
  groupId: Number(r.group_id),
  memberId: r.member_id,
  layer: r.layer,
  mood: r.mood_id === null ? null : (moods.find((m) => m.id === Number(r.mood_id)) ?? null),
  wish: r.wish,
  setBy: r.set_by,
  setterMemberId: r.setter_member_id,
  setAt: new Date(r.set_at).toISOString(),
  endsAt: r.ends_at === null ? null : new Date(r.ends_at).toISOString(),
});
const NOW = 'id, group_id, member_id, layer, mood_id, wish, set_by, setter_member_id, set_at, ends_at';

/** What is over is deleted and not only passed by: a member's id has no business here a day later. */
export async function endMoodsThatAreOver(db: Queryable, now: Date): Promise<number> {
  const { rowCount } = await db.query('DELETE FROM cinderella_mood_now WHERE ends_at <= $1', [now.toISOString()]);
  return rowCount ?? 0;
}

export async function moodDesk(db: Queryable, botProfileId: number, groupId: number, now: Date): Promise<MoodDesk> {
  await endMoodsThatAreOver(db, now);
  const moods = await listMoods(db);
  const { rows } = await db.query<NowRow>(`SELECT ${NOW} FROM cinderella_mood_now WHERE bot_profile_id = $1 AND group_id = $2`, [botProfileId, groupId]);
  const { rows: bot } = await db.query<{ own_moods: boolean }>('SELECT own_moods FROM cinderella_bot_profiles WHERE id = $1', [botProfileId]);
  return { moods, now: rows.map((r) => nowOf(r, moods)), ownMoods: bot[0]?.own_moods !== false };
}

/** Her midnight moved, so every mood that ends at one ends at the new one. */
export async function moveMidnight(db: Queryable, midnight: Date): Promise<void> {
  await db.query('UPDATE cinderella_mood_now SET ends_at = $1 WHERE ends_at IS NOT NULL', [midnight.toISOString()]);
}

export interface SetMood {
  botProfileId: number;
  groupId: number;
  memberId: string | null;
  layer: MoodLayer;
  /** Neither of the two: as she always is, for this one member and against a mood of the group. */
  moodId: number | null;
  wish: string | null;
  setBy: SetBy;
  setterMemberId: string | null;
  at: Date;
  endsAt: Date | null;
}

export async function setMood(db: Queryable, m: SetMood): Promise<void> {
  await db.query(
    `INSERT INTO cinderella_mood_now (bot_profile_id, group_id, member_id, layer, mood_id, wish, set_by, setter_member_id, set_at, ends_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (bot_profile_id, group_id, layer, (coalesce(member_id, '')))
     DO UPDATE SET mood_id = EXCLUDED.mood_id, wish = EXCLUDED.wish, set_by = EXCLUDED.set_by,
                   setter_member_id = EXCLUDED.setter_member_id, set_at = EXCLUDED.set_at, ends_at = EXCLUDED.ends_at`,
    [m.botProfileId, m.groupId, m.memberId, m.layer, m.moodId, m.wish, m.setBy, m.setterMemberId, m.at.toISOString(), m.endsAt?.toISOString() ?? null],
  );
}

/** Ends one layer for a group, or what one member asked for. Says whether there was anything. */
export async function endMood(db: Queryable, o: { botProfileId: number; groupId: number; layer: MoodLayer; memberId: string | null }): Promise<boolean> {
  const { rowCount } = await db.query(
    "DELETE FROM cinderella_mood_now WHERE bot_profile_id = $1 AND group_id = $2 AND layer = $3 AND coalesce(member_id, '') = coalesce($4, '')",
    [o.botProfileId, o.groupId, o.layer, o.memberId],
  );
  return (rowCount ?? 0) > 0;
}

/* ── The panel ────────────────────────────────────────────────────────────── */

/** A refusal in words for the page. */
export class MoodError extends Error {
  override name = 'MoodError';
}

export interface MoodInput {
  name: string;
  words: string;
  voice: string;
  example: string;
  enabled: boolean;
}

function checked(o: MoodInput): MoodInput {
  const line = (x: string): string => x.replace(/\s+/g, ' ').trim();
  const m = { name: line(o.name), words: line(o.words), voice: line(o.voice), example: line(o.example), enabled: o.enabled };
  if (m.name === '') throw new MoodError('A mood needs a name.');
  if (m.voice === '') throw new MoodError('Say how she sounds in this mood.');
  for (const [what, text, most] of [['name', m.name, MOOD_NAME_MAX_CHARS], ['list of words', m.words, MOOD_WORDS_MAX_CHARS], ['description', m.voice, MOOD_VOICE_MAX_CHARS], ['example', m.example, MOOD_EXAMPLE_MAX_CHARS]] as const) {
    if ([...text].length > most) throw new MoodError(`The ${what} is longer than ${String(most)} characters.`);
  }
  return m;
}

const slugOf = (name: string): string =>
  name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'mood';

export async function addMood(db: Queryable, input: MoodInput, actor: string): Promise<number> {
  const m = checked(input);
  const slug = slugOf(m.name);
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO cinderella_moods (slug, kind, name, words, voice, example, enabled) VALUES ($1, 'asked', $2, $3, $4, $5, $6)
     ON CONFLICT (slug) DO NOTHING RETURNING id`,
    [slug, m.name, m.words, m.voice, m.example, m.enabled],
  );
  const id = Number(rows[0]?.id ?? 0);
  if (id === 0) throw new MoodError('There is a mood of that name already.');
  await writeAudit(db, actor, 'cinderella.mood.add', `mood:${slug}`, { name: m.name });
  return id;
}

export async function saveMood(db: Queryable, id: number, input: MoodInput, actor: string): Promise<void> {
  const m = checked(input);
  const before = (await listMoods(db)).find((x) => x.id === id);
  const whole = (x: MoodInput): string => [x.name, x.words, x.voice, x.example].join('\n');
  if (before !== undefined) await keepOldTexts(db, null, actor, [[`mood:${before.slug}`, whole(before), whole(m)]]);
  const { rows } = await db.query<{ slug: string }>(
    'UPDATE cinderella_moods SET name = $2, words = $3, voice = $4, example = $5, enabled = $6, updated_at = now() WHERE id = $1 RETURNING slug',
    [id, m.name, m.words, m.voice, m.example, m.enabled],
  );
  if (rows[0] === undefined) throw new MoodError('That mood is not there any more.');
  await writeAudit(db, actor, 'cinderella.mood.edit', `mood:${rows[0].slug}`, { name: m.name, enabled: m.enabled });
}

/** A mood she can be asked for. One of her own is switched off and not deleted: something brings it on. */
export async function deleteMood(db: Queryable, id: number, actor: string): Promise<void> {
  const { rows } = await db.query<{ slug: string }>("DELETE FROM cinderella_moods WHERE id = $1 AND kind = 'asked' RETURNING slug", [id]);
  if (rows[0] === undefined) throw new MoodError('That mood is not there any more, or it is one of her own.');
  await writeAudit(db, actor, 'cinderella.mood.delete', `mood:${rows[0].slug}`, {});
}

export async function setOwnMoods(db: Queryable, botProfileId: number, on: boolean, actor: string): Promise<void> {
  await db.query('UPDATE cinderella_bot_profiles SET own_moods = $2, updated_at = now() WHERE id = $1', [botProfileId, on]);
  // What she got into by herself ends with it.
  if (!on) await db.query("DELETE FROM cinderella_mood_now WHERE bot_profile_id = $1 AND layer = 'own'", [botProfileId]);
  await writeAudit(db, actor, 'cinderella.mood.own', `bot-profile:${String(botProfileId)}`, { on });
}

/** Every mood that holds for a bot, with the name the member last wrote under. For the panel only. */
export async function moodsThatHold(db: Queryable, botProfileId: number, now: Date): Promise<{ row: MoodNow; memberName: string | null; setterName: string | null }[]> {
  await endMoodsThatAreOver(db, now);
  const moods = await listMoods(db);
  const name = (column: string): string =>
    `(SELECT m.sender_display_name FROM messages m WHERE m.sender_member_id = n.${column} AND NOT m.is_bot AND m.sender_display_name <> '' ORDER BY m.id DESC LIMIT 1)`;
  const { rows } = await db.query<NowRow & { member_name: string | null; setter_name: string | null }>(
    `SELECT ${NOW.split(', ').map((c) => `n.${c}`).join(', ')}, ${name('member_id')} AS member_name, ${name('setter_member_id')} AS setter_name
       FROM cinderella_mood_now n WHERE n.bot_profile_id = $1 ORDER BY n.group_id, n.layer, n.id`,
    [botProfileId],
  );
  return rows.map((r) => ({ row: nowOf(r, moods), memberName: r.member_name, setterName: r.setter_name }));
}

export async function endMoodById(db: Queryable, botProfileId: number, id: number, actor: string): Promise<void> {
  const { rows } = await db.query<{ group_id: string; layer: string }>('DELETE FROM cinderella_mood_now WHERE id = $1 AND bot_profile_id = $2 RETURNING group_id, layer', [id, botProfileId]);
  if (rows[0] === undefined) throw new MoodError('That mood is over already.');
  await writeAudit(db, actor, 'cinderella.mood.end', `group:${rows[0].group_id}`, { layer: rows[0].layer });
}
