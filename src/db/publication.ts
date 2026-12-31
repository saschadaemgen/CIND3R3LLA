/**
 * Publication requests and the operator's decision (CCB-S6-023, D-284).
 *
 * The gate itself is in SQL (migration 088): a consent without `approved_at` publishes nothing,
 * and a single post publishes only while its request is approved. This module records what
 * members asked for and what the operator decided. NOTHING HERE IS CALLABLE ON A MEMBER'S
 * BEHALF BY THE CONSOLE: the console approves or refuses a row that a member's own message
 * created, and has no function that creates one.
 */

import type { Queryable } from './pool.js';

export type RequestKind = 'standing' | 'single';
export type RequestState = 'asking' | 'pending' | 'approved' | 'refused' | 'withdrawn';
export type RequestStep = 'which' | 'confirm' | 'agree';
export type RequestChannel = 'group' | 'direct';

export interface PublicationRequest {
  id: number;
  kind: RequestKind;
  state: RequestState;
  memberId: string;
  groupId: number;
  groupMemberId: number | null;
  contactId: number | null;
  botProfileId: number | null;
  displayName: string;
  messageId: number | null;
  step: RequestStep | null;
  channel: RequestChannel;
  withName: boolean;
  withPicture: boolean;
  withReactions: boolean;
  picture: string | null;
  source: 'slash' | 'natural';
  lang: string;
  requestedAt: string;
  updatedAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  reason: string | null;
  /** Her message with the question that is open now, and when she asked it (CCB-S6-050). */
  questionItemId: number | null;
  questionSharedId: string | null;
  questionAt: string | null;
  /** The version of the terms they agreed to, or are being asked about (CCB-S6-071). */
  termsVersion: number;
}

interface Row {
  id: string | number;
  kind: string;
  state: string;
  member_id: string;
  group_id: string | number;
  group_member_id: string | number | null;
  contact_id: string | number | null;
  bot_profile_id: string | number | null;
  display_name: string;
  message_id: string | number | null;
  step: string | null;
  channel: string;
  with_name: boolean;
  with_picture: boolean;
  with_reactions: boolean;
  picture: string | null;
  source: string;
  lang: string;
  requested_at: string | Date;
  updated_at: string | Date;
  decided_at: string | Date | null;
  decided_by: string | null;
  reason: string | null;
  question_item_id: string | number | null;
  question_shared_id: string | null;
  question_at: string | Date | null;
  terms_version: number;
}

const num = (v: string | number | null): number | null => (v === null ? null : Number(v));
const iso = (v: string | Date): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

function map(r: Row): PublicationRequest {
  return {
    id: Number(r.id),
    kind: r.kind as RequestKind,
    state: r.state as RequestState,
    memberId: r.member_id,
    groupId: Number(r.group_id),
    groupMemberId: num(r.group_member_id),
    contactId: num(r.contact_id),
    botProfileId: num(r.bot_profile_id),
    displayName: r.display_name,
    messageId: num(r.message_id),
    step: r.step as RequestStep | null,
    channel: r.channel as RequestChannel,
    withName: r.with_name,
    withPicture: r.with_picture,
    withReactions: r.with_reactions,
    picture: r.picture,
    source: r.source as 'slash' | 'natural',
    lang: r.lang,
    requestedAt: iso(r.requested_at),
    updatedAt: iso(r.updated_at),
    decidedAt: r.decided_at === null ? null : iso(r.decided_at),
    decidedBy: r.decided_by,
    reason: r.reason,
    questionItemId: num(r.question_item_id),
    questionSharedId: r.question_shared_id,
    questionAt: r.question_at === null ? null : iso(r.question_at),
    termsVersion: r.terms_version,
  };
}

/* ── The group switch ─────────────────────────────────────────────────────── */

/** On unless the operator turned it off for this group. */
export async function needsApproval(db: Queryable, groupId: number): Promise<boolean> {
  const { rows } = await db.query<{ needs_approval: boolean }>(
    'SELECT needs_approval FROM group_publication_settings WHERE group_id = $1',
    [groupId],
  );
  return rows[0]?.needs_approval ?? true;
}

export async function setNeedsApproval(db: Queryable, groupId: number, on: boolean): Promise<void> {
  await db.query(
    `INSERT INTO group_publication_settings (group_id, needs_approval) VALUES ($1, $2)
     ON CONFLICT (group_id) DO UPDATE SET needs_approval = EXCLUDED.needs_approval`,
    [groupId, on],
  );
}

/** Whether this member's standing consent is in force: given, not withdrawn, approved. */
export async function isPublishing(db: Queryable, memberId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM consent
      WHERE member_id = $1 AND revoked_at IS NULL AND approved_at IS NOT NULL`,
    [memberId],
  );
  return rows.length > 0;
}

/* ── Reading ──────────────────────────────────────────────────────────────── */

export async function getRequest(db: Queryable, id: number): Promise<PublicationRequest | null> {
  const { rows } = await db.query<Row>('SELECT * FROM publication_requests WHERE id = $1', [id]);
  return rows[0] ? map(rows[0]) : null;
}

export async function listRequests(
  db: Queryable,
  where: { state?: RequestState; memberId?: string; kind?: RequestKind; contactId?: number } = {},
): Promise<PublicationRequest[]> {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const add = (column: string, value: unknown): void => {
    params.push(value);
    clauses.push(`${column} = $${params.length}`);
  };
  if (where.state !== undefined) add('state', where.state);
  if (where.memberId !== undefined) add('member_id', where.memberId);
  if (where.kind !== undefined) add('kind', where.kind);
  if (where.contactId !== undefined) add('contact_id', where.contactId);
  const { rows } = await db.query<Row>(
    `SELECT * FROM publication_requests
      ${clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''}
      ORDER BY requested_at, id`,
    params,
  );
  return rows.map(map);
}

/** What the operator has to decide. A conversation still going on is not his yet. */
export async function countPendingRequests(db: Queryable): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    "SELECT count(*)::text AS n FROM publication_requests WHERE state = 'pending'",
  );
  return Number(rows[0]?.n ?? 0);
}

/* ── Writing: from a member's own message ─────────────────────────────────── */

export interface NewRequest {
  kind: RequestKind;
  state: 'asking' | 'pending';
  memberId: string;
  groupId: number;
  groupMemberId?: number | undefined;
  contactId?: number | undefined;
  botProfileId?: number | undefined;
  displayName: string;
  messageId?: number | undefined;
  step?: RequestStep | undefined;
  channel?: RequestChannel | undefined;
  withPicture?: boolean | undefined;
  withReactions?: boolean | undefined;
  picture?: string | undefined;
  source: 'slash' | 'natural';
  lang: string;
  requestedAt: string;
  termsVersion: number;
}

export async function createRequest(db: Queryable, r: NewRequest): Promise<PublicationRequest> {
  const { rows } = await db.query<Row>(
    `INSERT INTO publication_requests
       (kind, state, member_id, group_id, group_member_id, contact_id, bot_profile_id,
        display_name, message_id, step, channel, with_picture, with_reactions, picture,
        source, lang, requested_at, terms_version)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     RETURNING *`,
    [
      r.kind,
      r.state,
      r.memberId,
      r.groupId,
      r.groupMemberId ?? null,
      r.contactId ?? null,
      r.botProfileId ?? null,
      r.displayName,
      r.messageId ?? null,
      r.step ?? null,
      r.channel ?? 'group',
      r.withPicture ?? false,
      r.withReactions ?? false,
      r.picture ?? null,
      r.source,
      r.lang,
      r.requestedAt,
      r.termsVersion,
    ],
  );
  return map(rows[0]!);
}

export async function updateAsking(
  db: Queryable,
  id: number,
  set: {
    step?: RequestStep | null;
    messageId?: number | null;
    channel?: RequestChannel;
    contactId?: number | null;
    withName?: boolean;
    withPicture?: boolean;
    termsVersion?: number;
    /** Where the question now stands. Null: the last one does not count any more. */
    question?: { itemId: number | null; sharedId: string | null; at: Date } | null;
  },
): Promise<void> {
  const clauses = ['updated_at = now()'];
  const params: unknown[] = [id];
  const add = (column: string, value: unknown): void => {
    params.push(value);
    clauses.push(`${column} = $${params.length}`);
  };
  if (set.step !== undefined) add('step', set.step);
  if (set.messageId !== undefined) add('message_id', set.messageId);
  if (set.channel !== undefined) add('channel', set.channel);
  if (set.contactId !== undefined) add('contact_id', set.contactId);
  if (set.withName !== undefined) add('with_name', set.withName);
  if (set.withPicture !== undefined) add('with_picture', set.withPicture);
  if (set.termsVersion !== undefined) add('terms_version', set.termsVersion);
  if (set.question !== undefined) {
    add('question_item_id', set.question?.itemId ?? null);
    add('question_shared_id', set.question?.sharedId ?? null);
    add('question_at', set.question?.at ?? null);
  }
  await db.query(
    `UPDATE publication_requests SET ${clauses.join(', ')} WHERE id = $1 AND state = 'asking'`,
    params,
  );
}

/** The member said yes: the request now waits for the operator. */
export async function submitRequest(db: Queryable, id: number, at: string): Promise<boolean> {
  // One about the same post that was asked under older terms can never be approved. This one takes its place.
  await db.query(
    `UPDATE publication_requests o SET state = 'withdrawn', step = NULL, picture = NULL, updated_at = now()
       FROM publication_requests n
      WHERE n.id = $1 AND o.id <> n.id AND o.member_id = n.member_id AND o.message_id = n.message_id
        AND o.kind = 'single' AND o.state = 'pending' AND o.terms_version < n.terms_version`,
    [id],
  );
  const { rowCount } = await db.query(
    `UPDATE publication_requests
        SET state = 'pending', step = NULL, requested_at = $2, updated_at = now()
      WHERE id = $1 AND state = 'asking'`,
    [id, at],
  );
  return (rowCount ?? 0) > 0;
}

/** Ends a conversation the member declined or abandoned. Nothing of it is kept. */
export async function dropAsking(db: Queryable, memberId: string): Promise<void> {
  await db.query("DELETE FROM publication_requests WHERE member_id = $1 AND state = 'asking'", [
    memberId,
  ]);
}

/**
 * A waiting request that was made under older terms, asked for anew: it counts from this yes on, and
 * for the terms that yes was for (CCB-S6-071).
 */
export async function renewStanding(
  db: Queryable,
  r: Pick<NewRequest, 'memberId' | 'requestedAt' | 'termsVersion' | 'picture' | 'withPicture' | 'withReactions'>,
): Promise<void> {
  await db.query(
    `UPDATE publication_requests
        SET requested_at = $2, terms_version = $3, picture = $4, with_picture = $5, with_reactions = $6,
            operator_notified_at = NULL, updated_at = now()
      WHERE member_id = $1 AND kind = 'standing' AND state = 'pending'`,
    [r.memberId, r.requestedAt, r.termsVersion, r.picture ?? null, r.withPicture ?? false, r.withReactions ?? false],
  );
}

/** Adds picture and reactions to a standing request that is still waiting. */
export async function addExtrasToPending(
  db: Queryable,
  memberId: string,
  picture: string | undefined,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE publication_requests
        SET with_picture = TRUE, with_reactions = TRUE, picture = $2, updated_at = now()
      WHERE member_id = $1 AND kind = 'standing' AND state = 'pending'`,
    [memberId, picture ?? null],
  );
  return (rowCount ?? 0) > 0;
}

export interface Withdrawn {
  /** Requests that were still waiting or being talked through. */
  cancelled: number;
  /** Single posts that were public and are not any more. */
  releases: number;
}

/**
 * Everything of one member's that is open or released, taken back. Immediate and nobody's
 * approval, like every withdrawal.
 */
export async function withdrawRequests(db: Queryable, memberId: string): Promise<Withdrawn> {
  const released = await db.query(
    `UPDATE publication_requests
        SET state = 'withdrawn', step = NULL, picture = NULL, updated_at = now()
      WHERE member_id = $1 AND kind = 'single' AND state = 'approved'`,
    [memberId],
  );
  const open = await db.query(
    `UPDATE publication_requests
        SET state = 'withdrawn', step = NULL, picture = NULL, updated_at = now()
      WHERE member_id = $1
        AND (state IN ('asking','pending') OR (kind = 'standing' AND state = 'approved'))`,
    [memberId],
  );
  return { cancelled: open.rowCount ?? 0, releases: released.rowCount ?? 0 };
}

/** Takes back one released or waiting post, and nothing else. */
export async function withdrawSingle(
  db: Queryable,
  memberId: string,
  messageId: number,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE publication_requests
        SET state = 'withdrawn', step = NULL, picture = NULL, updated_at = now()
      WHERE member_id = $1 AND message_id = $2 AND kind = 'single'
        AND state IN ('asking','pending','approved')`,
    [memberId, messageId],
  );
  return (rowCount ?? 0) > 0;
}

/* ── Writing: the operator's decision ─────────────────────────────────────── */

/**
 * Records a decision on a WAITING request and on nothing else, so a withdrawal that arrived
 * first wins. Returns whether this call decided it.
 */
export async function markDecided(
  db: Queryable,
  id: number,
  state: 'approved' | 'refused',
  actor: string,
  reason: string | null,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE publication_requests
        SET state = $2, decided_at = now(), decided_by = $3, reason = $4, picture = NULL,
            updated_at = now()
      WHERE id = $1 AND state = 'pending'`,
    [id, state, actor, reason],
  );
  return (rowCount ?? 0) > 0;
}

/** The operator takes an approval back. Hidden, not destroyed; the consent itself stays. */
export async function withdrawApproval(db: Queryable, memberId: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE consent SET approved_at = NULL, approved_by = NULL
      WHERE member_id = $1 AND approved_at IS NOT NULL`,
    [memberId],
  );
  await db.query(
    `UPDATE publication_requests SET state = 'withdrawn', updated_at = now()
      WHERE member_id = $1 AND kind = 'standing' AND state = 'approved'`,
    [memberId],
  );
  return (rowCount ?? 0) > 0;
}

export async function withdrawReleaseById(db: Queryable, id: number): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE publication_requests SET state = 'withdrawn', updated_at = now()
      WHERE id = $1 AND kind = 'single' AND state = 'approved'`,
    [id],
  );
  return (rowCount ?? 0) > 0;
}

/* ── Notices ──────────────────────────────────────────────────────────────── */

export async function undeliveredDecisions(db: Queryable): Promise<PublicationRequest[]> {
  const { rows } = await db.query<Row>(
    `SELECT * FROM publication_requests
      WHERE state IN ('approved','refused') AND decided_at IS NOT NULL
        AND member_notified_at IS NULL
      ORDER BY decided_at`,
  );
  return rows.map(map);
}

export async function markMemberNotified(db: Queryable, id: number): Promise<void> {
  await db.query('UPDATE publication_requests SET member_notified_at = now() WHERE id = $1', [id]);
}

export async function unannouncedRequests(db: Queryable): Promise<PublicationRequest[]> {
  const { rows } = await db.query<Row>(
    `SELECT * FROM publication_requests
      WHERE state = 'pending' AND operator_notified_at IS NULL
      ORDER BY requested_at`,
  );
  return rows.map(map);
}

export async function markOperatorNotified(db: Queryable, ids: readonly number[]): Promise<void> {
  await db.query(
    'UPDATE publication_requests SET operator_notified_at = now() WHERE id = ANY($1::bigint[])',
    [[...ids]],
  );
}

/**
 * How long a request is kept: an unfinished conversation a day, a refused or withdrawn request
 * thirty days. A waiting or approved one is kept while it is in force.
 */
export async function sweepRequests(db: Queryable): Promise<void> {
  await db.query(
    `DELETE FROM publication_requests
      WHERE (state = 'asking' AND updated_at < now() - interval '1 day')
         OR (state IN ('refused','withdrawn') AND updated_at < now() - interval '30 days')`,
  );
}
