/**
 * The rows behind "Limits and help" (CCB-S6-068, D-355 to D-357). What they mean is in
 * `interaction/limits/`; this keeps them, and says no where something may not be kept.
 */

import { WORLD, isCountry, type HelpContact } from '../interaction/limits/contacts.js';
import { HELPS, isHelpFor, isStance, shippedTopic, topicsFrom, type HelpFor, type Topic, type TopicRow } from '../interaction/limits/topics.js';
import { writeAudit } from './audit.js';
import type { Queryable } from './pool.js';
import { getSetting, setSetting } from './settings.js';

/** A refusal in words for the page. */
export class LimitsError extends Error {
  override name = 'LimitsError';
}

/* ── Topics ────────────────────────────────────────────────────────────────── */

interface Row {
  id: string; own: boolean; name: string | null; belongs: string | null; stance: string | null; becomes: string | null; becomes_when: string | null;
  does: string | null; never: string | null; more: string | null; contacts: string[] | null; enabled: boolean;
}

export async function listTopics(db: Queryable): Promise<Topic[]> {
  const { rows } = await db.query<Row>(
    'SELECT id, own, name, belongs, stance, becomes, becomes_when, does, never, more, contacts, enabled FROM cinderella_limit_topics ORDER BY updated_at, id',
  );
  return topicsFrom(rows.map((r): TopicRow => ({ ...r, becomesWhen: r.becomes_when })));
}

export interface TopicInput {
  stance?: string;
  /** '' : it does not change. */
  becomes?: string;
  becomesWhen?: string;
  does?: string;
  never?: string;
  more?: string;
  contacts?: readonly string[];
  enabled?: boolean;
}

const text = (x: string | undefined): string => (x ?? '').replace(/\r\n/g, '\n').trim();
function within(words: string, most: number, what: string): string {
  if ([...words].length > most) throw new LimitsError(`${what} is longer than ${String(most)} characters. Nothing was saved.`);
  return words;
}

/**
 * Saves what differs from the shipped topic, and NULL where nothing does, so a better text that ships
 * later reaches everybody who changed nothing. Of a fixed topic only the addition and the contacts are
 * taken, whatever the form holds.
 */
export async function saveTopic(db: Queryable, id: string, o: TopicInput, actor: string): Promise<void> {
  const now = (await listTopics(db)).find((t) => t.id === id);
  if (now === undefined) throw new LimitsError('That topic is not there any more. Nothing was saved.');
  const shipped = shippedTopic(id);
  const contacts = (o.contacts ?? []).filter(isHelpFor);
  const more = within(text(o.more), 1000, 'Your addition');
  const same = (a: readonly HelpFor[], b: readonly HelpFor[]): boolean => HELPS.every((h) => a.includes(h) === b.includes(h));
  const put = async (r: Omit<Row, 'id' | 'own' | 'name' | 'belongs'>, own = false): Promise<void> => {
    await db.query(
      `INSERT INTO cinderella_limit_topics (id, own, name, belongs, stance, becomes, becomes_when, does, never, more, contacts, enabled, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (id) DO UPDATE SET stance = $5, becomes = $6, becomes_when = $7, does = $8, never = $9, more = $10, contacts = $11, enabled = $12, updated_at = now(), updated_by = $13`,
      [id, own, own ? now.name : null, own ? now.belongs : null, r.stance, r.becomes, r.becomes_when, r.does, r.never, r.more, r.contacts, r.enabled, actor],
    );
  };
  if (shipped?.fixed === true) {
    await put({ stance: null, becomes: null, becomes_when: null, does: null, never: null, more: more || null, contacts: same(contacts, shipped.contacts) ? null : contacts, enabled: true });
  } else {
    const stance = o.stance;
    if (!isStance(stance)) throw new LimitsError('Choose one of the four stances. Nothing was saved.');
    const does = within(text(o.does), 3000, '"What she does"');
    const never = within(text(o.never), 3000, '"What she never does"');
    if (does === '') throw new LimitsError('"What she does" is empty, and then she would be told nothing. Switch the topic off instead. Nothing was saved.');
    const when = within(text(o.becomesWhen), 300, '"When"');
    const to = o.becomes ?? '';
    if (to !== '' && !isStance(to)) throw new LimitsError('Choose one of the four stances. Nothing was saved.');
    if (to !== '' && when === '') throw new LimitsError('Say when it changes, or choose that it does not. Nothing was saved.');
    const was = <T>(x: T, s: T | undefined): T | null => (s !== undefined && x === s ? null : x);
    await put({
      stance: was<string>(stance, shipped?.stance),
      becomes: was(to, shipped === undefined ? undefined : (shipped.becomes?.stance ?? '')),
      becomes_when: was(when, shipped === undefined ? undefined : (shipped.becomes?.when ?? '')) || null,
      does: was(does, shipped?.does),
      never: shipped?.neverFixed === true ? null : was(never, shipped?.never),
      more: more || null,
      contacts: shipped !== undefined && same(contacts, shipped.contacts) ? null : contacts,
      enabled: o.enabled !== false,
    }, now.own);
  }
  await writeAudit(db, actor, 'cinderella.limits.topic', id, {});
}

/** Back to what this topic came with. Its contacts and whether it is on stay as they are. */
export async function putBackTopic(db: Queryable, id: string, actor: string): Promise<void> {
  if (shippedTopic(id) === undefined) throw new LimitsError('This topic is your own and came with no text.');
  await db.query('UPDATE cinderella_limit_topics SET stance = NULL, becomes = NULL, becomes_when = NULL, does = NULL, never = NULL, more = NULL, updated_at = now(), updated_by = $2 WHERE id = $1', [id, actor]);
  await writeAudit(db, actor, 'cinderella.limits.topic-back', id, {});
}

export async function addTopic(db: Queryable, o: TopicInput & { name?: string; belongs?: string }, actor: string): Promise<string> {
  const name = within(text(o.name), 60, 'The name');
  const belongs = within(text(o.belongs), 300, '"What belongs to it"');
  const does = within(text(o.does), 3000, '"What she does"');
  if (name === '' || belongs === '') throw new LimitsError('A topic needs a name and a line that says what belongs to it.');
  if (does === '') throw new LimitsError('Say what she does.');
  if (!isStance(o.stance)) throw new LimitsError('Choose one of the four stances.');
  const base = name.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'topic';
  const all = await listTopics(db);
  if (all.some((t) => t.name.toLowerCase() === name.toLowerCase())) throw new LimitsError(`There is a topic called "${name}" already.`);
  let id = `own-${base}`;
  for (let n = 2; all.some((t) => t.id === id); n++) id = `own-${base}-${String(n)}`;
  await db.query(
    'INSERT INTO cinderella_limit_topics (id, own, name, belongs, stance, does, never, contacts, updated_by) VALUES ($1, TRUE, $2, $3, $4, $5, $6, $7, $8)',
    [id, name, belongs, o.stance, does, within(text(o.never), 3000, '"What she never does"') || null, (o.contacts ?? []).filter(isHelpFor), actor],
  );
  await writeAudit(db, actor, 'cinderella.limits.topic-add', id, {});
  return id;
}

export async function deleteTopic(db: Queryable, id: string, actor: string): Promise<void> {
  const { rowCount } = await db.query('DELETE FROM cinderella_limit_topics WHERE id = $1 AND own', [id]);
  if (!rowCount) throw new LimitsError('Only a topic of your own can be deleted.');
  await writeAudit(db, actor, 'cinderella.limits.topic-delete', id, {});
}

/* ── Help contacts ─────────────────────────────────────────────────────────── */

const CONTACT = "id, country, topic, name, phone, site, source, hours, languages, to_char(checked_on, 'YYYY-MM-DD') AS checked_on";
type ContactRow = Omit<HelpContact, 'checkedOn'> & { checked_on: string };

export async function listContacts(db: Queryable): Promise<HelpContact[]> {
  const { rows } = await db.query<ContactRow>(`SELECT ${CONTACT} FROM cinderella_help_contacts ORDER BY id`);
  return rows.map(({ checked_on, ...r }) => ({ ...r, id: Number(r.id), checkedOn: checked_on }));
}

export interface ContactInput {
  country: string; topic: string; name: string; phone: string; site: string; hours: string; languages: string;
}

function contactOf(o: ContactInput): ContactInput {
  const line = (x: string, most: number, what: string): string => within(x.replace(/\s+/g, ' ').trim(), most, what);
  const country = o.country.trim().toUpperCase();
  if (!isCountry(country)) throw new LimitsError('Choose the country. A number without one is not given to anybody, so it is not kept either.');
  if (!isHelpFor(o.topic)) throw new LimitsError('Choose what the contact is for.');
  const name = line(o.name, 120, 'The name');
  const phone = line(o.phone, 200, 'The phone number');
  const site = line(o.site, 200, 'The website').replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');
  if (name === '') throw new LimitsError('Say who it is.');
  if (phone !== '' && !/\d/.test(phone)) throw new LimitsError('There is no number in the phone field.');
  if (o.topic === 'emergency' && phone === '') throw new LimitsError('An emergency number needs a number.');
  if (phone === '' && site === '') throw new LimitsError('Enter a phone number or a website, or nobody can be reached.');
  if (o.topic === 'emergency' && country === WORLD) throw new LimitsError('No emergency number holds for every country. Choose the country it is for.');
  return { country, topic: o.topic, name, phone, site, hours: line(o.hours, 120, 'The hours'), languages: line(o.languages, 120, 'The languages') };
}

export async function addContact(db: Queryable, given: ContactInput, today: string, actor: string): Promise<number> {
  const c = contactOf(given);
  const { rows } = await db.query<{ id: number }>(
    'INSERT INTO cinderella_help_contacts (country, topic, name, phone, site, hours, languages, checked_on, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9) RETURNING id',
    [c.country, c.topic, c.name, c.phone, c.site, c.hours, c.languages, today, actor],
  );
  await writeAudit(db, actor, 'cinderella.limits.contact-add', c.name, { country: c.country, topic: c.topic });
  return Number(rows[0]?.id);
}

export async function saveContact(db: Queryable, id: number, given: ContactInput, today: string, actor: string): Promise<void> {
  const c = contactOf(given);
  const { rowCount } = await db.query(
    "UPDATE cinderella_help_contacts SET country = $2, topic = $3, name = $4, phone = $5, site = $6, hours = $7, languages = $8, checked_on = $9::date, source = '', updated_by = $10 WHERE id = $1",
    [id, c.country, c.topic, c.name, c.phone, c.site, c.hours, c.languages, today, actor],
  );
  if (!rowCount) throw new LimitsError('That contact is not there any more. Nothing was saved.');
  await writeAudit(db, actor, 'cinderella.limits.contact', c.name, { country: c.country, topic: c.topic });
}

export async function contactChecked(db: Queryable, id: number, today: string, actor: string): Promise<void> {
  const { rows } = await db.query<{ name: string }>('UPDATE cinderella_help_contacts SET checked_on = $2::date WHERE id = $1 RETURNING name', [id, today]);
  if (!rows[0]) throw new LimitsError('That contact is not there any more.');
  await writeAudit(db, actor, 'cinderella.limits.contact-checked', rows[0].name, {});
}

export async function deleteContact(db: Queryable, id: number, actor: string): Promise<void> {
  const { rows } = await db.query<{ name: string }>('DELETE FROM cinderella_help_contacts WHERE id = $1 RETURNING name', [id]);
  if (!rows[0]) throw new LimitsError('That contact is not there any more.');
  await writeAudit(db, actor, 'cinderella.limits.contact-delete', rows[0].name, {});
}

/* ── Around it ─────────────────────────────────────────────────────────────── */

export interface LimitsSettings {
  /** A line under Needs you when a serious topic came up. */
  tell: boolean;
  /** Contacts older than this many months are to be checked again. */
  months: number;
}
const KEY = 'limits';
export async function limitsSettings(db: Queryable): Promise<LimitsSettings> {
  const v = ((await getSetting(db, KEY)) ?? {}) as Partial<Record<keyof LimitsSettings, unknown>>;
  const months = typeof v.months === 'number' && Number.isInteger(v.months) && v.months >= 1 && v.months <= 24 ? v.months : 6;
  return { tell: v.tell === true, months };
}
export async function saveLimitsSettings(db: Queryable, o: Partial<LimitsSettings>, actor: string): Promise<void> {
  const next = { ...(await limitsSettings(db)), ...o };
  if (!Number.isInteger(next.months) || next.months < 1 || next.months > 24) throw new LimitsError('From 1 to 24 months. Nothing was saved.');
  await setSetting(db, KEY, next);
  if (!next.tell) await db.query('DELETE FROM cinderella_serious_notices');
  await writeAudit(db, actor, 'cinderella.limits.around', null, o);
}

/** That a topic came up: a day, a topic and a number. */
export async function countTopic(db: Queryable, topic: string, day: string): Promise<void> {
  await db.query('INSERT INTO cinderella_topic_counts (day, topic, n) VALUES ($1::date, $2, 1) ON CONFLICT (day, topic) DO UPDATE SET n = cinderella_topic_counts.n + 1', [day, topic]);
}
export async function topicCounts(db: Queryable, since: string): Promise<ReadonlyMap<string, number>> {
  const { rows } = await db.query<{ topic: string; n: string }>('SELECT topic, sum(n) AS n FROM cinderella_topic_counts WHERE day >= $1::date GROUP BY topic', [since]);
  return new Map(rows.map((r) => [r.topic, Number(r.n)]));
}

/** Kept for a month at the most, and gone as soon as it was seen. */
export async function noteSerious(db: Queryable, groupId: number, groupName: string): Promise<void> {
  await db.query("DELETE FROM cinderella_serious_notices WHERE at < now() - interval '30 days'");
  await db.query('INSERT INTO cinderella_serious_notices (group_id, group_name) VALUES ($1, $2)', [groupId, groupName]);
}
export async function seriousNotices(db: Queryable): Promise<{ id: number; groupName: string; at: string }[]> {
  const { rows } = await db.query<{ id: string; group_name: string; at: string | Date }>("SELECT id, group_name, at FROM cinderella_serious_notices WHERE at >= now() - interval '30 days' ORDER BY at DESC LIMIT 50");
  return rows.map((r) => ({ id: Number(r.id), groupName: r.group_name, at: new Date(r.at).toISOString() }));
}
export async function seenSerious(db: Queryable): Promise<void> {
  await db.query('DELETE FROM cinderella_serious_notices');
}

/**
 * A message and her answer to it stay out of the public stream. By its shared id as well: where two bots
 * are in a room, the one that answers is not always the one that records.
 */
export async function keepPrivate(db: Queryable, m: { groupId: number; itemId: number; sharedId: string | undefined }): Promise<void> {
  await db.query(
    `UPDATE messages SET member_category = 'private'
      WHERE NOT is_bot AND COALESCE(member_category, '') <> 'consent'
        AND ((group_id = $1 AND group_msg_id = $2) OR ($3::text IS NOT NULL AND shared_msg_id = $3))`,
    [m.groupId, m.itemId, m.sharedId ?? null],
  );
}
