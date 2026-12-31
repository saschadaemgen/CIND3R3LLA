/**
 * The terms a member is published under, and who agreed to which (CCB-S6-071, D-347).
 *
 * A pause is worked out from two facts, the version a consent was given for and the versions there
 * are. It is stored nowhere and nobody can set it.
 *
 * {@link agreeToTerms} IS THE ONLY WAY FROM AN OLD VERSION TO A NEW ONE, and it takes the member's
 * own message: their id as the sender, and the time of that message. The panel must never call it,
 * and there is nothing in here that moves more than one member.
 */

import type { ConsentSource } from './consent-actions.js';
import type { Queryable } from './pool.js';

export interface Terms {
  version: number;
  publishedAt: string;
  publishedBy: string;
  /** What the question says. Null for version 1, whose wording is in the program. */
  textEn: string | null;
  textDe: string | null;
  namesClaude: boolean;
  privacyPage: string | null;
}

interface TermsRow {
  version: number;
  published_at: string | Date;
  published_by: string;
  text_en: string | null;
  text_de: string | null;
  names_claude: boolean;
  privacy_page: string | null;
}

const mapTerms = (r: TermsRow): Terms => ({
  version: r.version,
  publishedAt: new Date(r.published_at).toISOString(),
  publishedBy: r.published_by,
  textEn: r.text_en,
  textDe: r.text_de,
  namesClaude: r.names_claude,
  privacyPage: r.privacy_page,
});

/** Every version there is, the one in force first. */
export async function listTerms(db: Queryable): Promise<Terms[]> {
  const { rows } = await db.query<TermsRow>(
    `SELECT version, published_at, published_by, text_en, text_de, names_claude, privacy_page
       FROM consent_terms ORDER BY version DESC`,
  );
  return rows.map(mapTerms);
}

export async function currentTerms(db: Queryable): Promise<Terms> {
  const now = (await listTerms(db))[0];
  if (!now) throw new Error('There is no version of the terms in the database.');
  return now;
}

/* ── One member ───────────────────────────────────────────────────────────── */

export interface MemberTerms {
  /** The version their consent was given for. */
  version: number;
  /** Since when nothing new of theirs goes public, or null while they are on the current terms. */
  pausedFrom: string | null;
}

/** Null for somebody who is not published: never agreed, withdrew, or is not approved. */
export async function memberTerms(db: Queryable, memberId: string): Promise<MemberTerms | null> {
  const { rows } = await db.query<{ terms_version: number; paused_from: string | Date | null }>(
    `SELECT terms_version, paused_from FROM consent_now
      WHERE member_id = $1 AND revoked_at IS NULL AND approved_at IS NOT NULL`,
    [memberId],
  );
  const r = rows[0];
  return r ? { version: r.terms_version, pausedFrom: r.paused_from === null ? null : new Date(r.paused_from).toISOString() } : null;
}

/**
 *   agreed          they are on the current terms from this message on
 *   current         they already were
 *   too-early       the word was sent before the new terms were there, so it cannot mean them
 *   not-publishing  there is no consent that could go on: the ordinary question is theirs
 */
export type AgreeOutcome = 'agreed' | 'current' | 'too-early' | 'not-publishing';

/**
 * The member's word, recorded with the version it was said for. One statement, so that the end of
 * the pause, the journal and the consent are written together or not at all.
 *
 * What the consent covers besides stays as it is: the start, the approval, picture and reactions.
 */
export async function agreeToTerms(
  db: Queryable,
  word: { memberId: string; at: string; source: Extract<ConsentSource, 'slash' | 'natural'> },
): Promise<AgreeOutcome> {
  const { rows } = await db.query<{ agreed: boolean }>(
    `WITH was AS MATERIALIZED (
       SELECT c.* , (SELECT min(t.published_at) FROM consent_terms t WHERE t.version > c.terms_version) AS paused_from,
              (SELECT max(t.version) FROM consent_terms t WHERE t.published_at <= $2::timestamptz) AS said_for
         FROM consent c
        WHERE c.member_id = $1 AND c.revoked_at IS NULL AND c.approved_at IS NOT NULL
        FOR UPDATE OF c
     ), ended AS (
       INSERT INTO consent_pauses (member_id, from_version, to_version, paused_from, word_at)
       SELECT member_id, terms_version, said_for, paused_from, $2::timestamptz FROM was WHERE said_for > terms_version
     ), noted AS (
       INSERT INTO consent_actions
         (member_id, action, source, at, prev_existed, prev_opted_in_at, prev_revoked_at, terms_version, prev_terms_version)
       SELECT member_id, 'republish', $3, $2::timestamptz, TRUE, opted_in_at, NULL, said_for, terms_version
         FROM was WHERE said_for > terms_version
     )
     UPDATE consent c SET terms_version = was.said_for, terms_agreed_at = $2::timestamptz
       FROM was WHERE c.member_id = was.member_id AND was.said_for > was.terms_version
     RETURNING TRUE AS agreed`,
    [word.memberId, word.at, word.source],
  );
  if (rows.length > 0) return 'agreed';
  const now = await memberTerms(db, word.memberId);
  if (now === null) return 'not-publishing';
  return now.pausedFrom === null ? 'current' : 'too-early';
}

/**
 * Takes the one line that tells a paused member how to go on. True once for each version, and
 * before it is said, so that two messages at the same moment do not both carry it.
 */
export async function claimTermsHint(db: Queryable, memberId: string): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE consent c SET terms_hinted = (SELECT max(version) FROM consent_terms)
       FROM consent_now n
      WHERE c.member_id = $1 AND n.member_id = c.member_id
        AND c.revoked_at IS NULL AND c.approved_at IS NOT NULL AND n.paused_from IS NOT NULL
        AND coalesce(c.terms_hinted, 0) < (SELECT max(version) FROM consent_terms)
      RETURNING c.member_id`,
    [memberId],
  );
  return rows.length > 0;
}

/** Her answer never left: the next one carries the line. */
export async function releaseTermsHint(db: Queryable, memberId: string): Promise<void> {
  await db.query('UPDATE consent SET terms_hinted = NULL WHERE member_id = $1', [memberId]);
}

/* ── All of them, as numbers ──────────────────────────────────────────────── */

export async function termsCounts(db: Queryable): Promise<{ current: number; paused: number }> {
  const { rows } = await db.query<{ current: string; paused: string }>(
    `SELECT count(*) FILTER (WHERE paused_from IS NULL) AS current,
            count(*) FILTER (WHERE paused_from IS NOT NULL) AS paused
       FROM consent_now WHERE revoked_at IS NULL AND approved_at IS NOT NULL`,
  );
  return { current: Number(rows[0]?.current ?? 0), paused: Number(rows[0]?.paused ?? 0) };
}

/** Each group in which somebody who is published has written, with how many of them. */
export async function groupsOfPublished(db: Queryable): Promise<{ groupId: number; members: number }[]> {
  const { rows } = await db.query<{ group_id: string | number; n: string }>(
    `SELECT m.group_id, count(DISTINCT m.sender_member_id) AS n
       FROM messages m JOIN consent c ON c.member_id = m.sender_member_id
      WHERE NOT m.is_bot AND c.revoked_at IS NULL AND c.approved_at IS NOT NULL
      GROUP BY m.group_id ORDER BY m.group_id`,
  );
  return rows.map((r) => ({ groupId: Number(r.group_id), members: Number(r.n) }));
}

/* ── The operator publishes new terms ─────────────────────────────────────── */

export interface NewTerms {
  /** The version he was looking at. Another one since then, and nothing is published. */
  after: number;
  by: string;
  textEn: string;
  textDe: string;
  namesClaude: boolean;
  privacyPage: string;
  privacyPageDe: string;
  announcements: readonly { botProfileId: number; groupId: number; groupName: string; lang: string; text: string }[];
}

/**
 * The new version, and what each group is told, in ONE transaction of the caller's. Null when there
 * is a newer version than he saw, which is what a second press comes to.
 */
export async function publishTerms(tx: Queryable, t: NewTerms): Promise<number | null> {
  await tx.query('LOCK TABLE consent_terms IN EXCLUSIVE MODE');
  if ((await currentTerms(tx)).version !== t.after) return null;
  const version = t.after + 1;
  await tx.query(
    `INSERT INTO consent_terms (version, published_at, published_by, text_en, text_de, names_claude, privacy_page, privacy_page_de)
     VALUES ($1, clock_timestamp(), $2, $3, $4, $5, $6, $7)`,
    [version, t.by, t.textEn, t.textDe, t.namesClaude, t.privacyPage, t.privacyPageDe],
  );
  // What was never said about older terms is not said any more.
  await tx.query("UPDATE consent_terms_announcements SET state = 'dropped' WHERE state IN ('waiting','sending')");
  for (const a of t.announcements) {
    await tx.query(
      `INSERT INTO consent_terms_announcements (version, bot_profile_id, group_id, group_name, lang, text)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [version, a.botProfileId, a.groupId, a.groupName, a.lang, a.text],
    );
  }
  return version;
}

/* ── What each group is told ──────────────────────────────────────────────── */

export type AnnouncementState = 'waiting' | 'sending' | 'sent' | 'unclear' | 'dropped';

export interface Announcement {
  version: number;
  botProfileId: number;
  groupId: number;
  groupName: string;
  lang: string;
  text: string;
  state: AnnouncementState;
  beganAt: string | null;
  sentAt: string | null;
}

export async function listAnnouncements(db: Queryable, where: { open?: boolean; version?: number } = {}): Promise<Announcement[]> {
  const { rows } = await db.query<{
    version: number;
    bot_profile_id: string | number;
    group_id: string | number;
    group_name: string;
    lang: string;
    text: string;
    state: AnnouncementState;
    began_at: string | Date | null;
    sent_at: string | Date | null;
  }>(
    `SELECT * FROM consent_terms_announcements
      WHERE ($1::boolean IS NULL OR (state IN ('waiting','sending')) = $1)
        AND ($2::integer IS NULL OR version = $2)
      ORDER BY version DESC, group_name, group_id`,
    [where.open ?? null, where.version ?? null],
  );
  const iso = (v: string | Date | null): string | null => (v === null ? null : new Date(v).toISOString());
  return rows.map((r) => ({
    version: r.version,
    botProfileId: Number(r.bot_profile_id),
    groupId: Number(r.group_id),
    groupName: r.group_name,
    lang: r.lang,
    text: r.text,
    state: r.state,
    beganAt: iso(r.began_at),
    sentAt: iso(r.sent_at),
  }));
}

type Which = Pick<Announcement, 'version' | 'botProfileId' | 'groupId'>;

/** Moves one from a state it is in. False when something else was quicker. */
export async function markAnnouncement(db: Queryable, a: Which, from: readonly AnnouncementState[], to: AnnouncementState): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE consent_terms_announcements
        SET state = $5,
            began_at = CASE WHEN $5 = 'sending' THEN clock_timestamp() ELSE began_at END,
            sent_at  = CASE WHEN $5 = 'sent' THEN clock_timestamp() ELSE sent_at END
      WHERE version = $1 AND bot_profile_id = $2 AND group_id = $3 AND state = ANY($4::text[])`,
    [a.version, a.botProfileId, a.groupId, [...from], to],
  );
  return (rowCount ?? 0) > 0;
}
