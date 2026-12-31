/**
 * The consent action journal (CCB-S3-002) and the undo it exists to support.
 *
 * `consent` says what a member's decision IS. This module records how each
 * decision was reached and what it replaced, which is the only way to put a
 * decision back the way it was: an opt-in that created the first consent row and
 * an opt-in that replaced a revoked one leave identical current state, but
 * undoing them must do different things.
 *
 * Publication is still derived from `consent` alone — nothing here is consulted
 * by `message_publish_state`. This is provenance, not a second source of truth.
 */

import type { RevocationMode } from './consent.js';
import type { Queryable } from './pool.js';
import { withdrawPictureConsent } from './member-pictures.js';
import { withdrawReactionConsent } from './reactions.js';

/**
 * A decision recorded in the journal.
 *
 * `hide` / `delete` are the member's answer to the revocation choice, and
 * `restore` brings hidden content back (CCB-S3-013). Each is its own append-only
 * entry rather than a mutation of the `opt_out` that preceded it, so the journal
 * still reads as a list of decisions with their own timestamps.
 *
 * `republish` is the member's word for a newer version of the terms (CCB-S6-071). Undoing it puts
 * the older version back and with it the pause, which only takes content out of view.
 *
 * Adding values here is safe by construction: `undoReducesExposure` returns true
 * only for `opt_in` and `republish`, so every new action is non-undoable unless someone
 * deliberately says otherwise.
 */
export type ConsentAction = 'opt_in' | 'opt_out' | 'hide' | 'delete' | 'restore' | 'republish';
/** How the decision reached us. `natural` is the wake-word path (CCB-S3-002). */
export type ConsentSource = 'slash' | 'natural' | 'admin';

export interface ConsentActionRow {
  id: number;
  memberId: string;
  action: ConsentAction;
  source: ConsentSource;
  at: string;
  prevExisted: boolean;
  prevOptedInAt: string | null;
  prevRevokedAt: string | null;
  prevRevocationMode: RevocationMode | null;
  prevTermsVersion: number | null;
  undoneAt: string | null;
}

interface RawRow {
  id: string;
  member_id: string;
  action: string;
  source: string;
  at: string;
  prev_existed: boolean;
  prev_opted_in_at: string | null;
  prev_revoked_at: string | null;
  prev_revocation_mode: string | null;
  prev_terms_version: number | null;
  undone_at: string | null;
}

function mapRow(r: RawRow): ConsentActionRow {
  return {
    id: Number(r.id),
    memberId: r.member_id,
    action: r.action as ConsentAction,
    source: r.source as ConsentSource,
    at: r.at,
    prevExisted: r.prev_existed,
    prevOptedInAt: r.prev_opted_in_at,
    prevRevokedAt: r.prev_revoked_at,
    prevRevocationMode: (r.prev_revocation_mode as RevocationMode | null) ?? null,
    prevTermsVersion: r.prev_terms_version,
    undoneAt: r.undone_at,
  };
}

export interface PriorConsentState {
  existed: boolean;
  optedInAt: string | null;
  revokedAt: string | null;
  /** The revocation choice as it stood, so an undo can put that back too. */
  revocationMode: RevocationMode | null;
  /** The version of the terms it was given for, so an undo puts that back too. */
  termsVersion: number | null;
}

/** Reads the consent row as it stands right now, for journalling as "previous". */
export async function readConsentState(
  db: Queryable,
  memberId: string,
): Promise<PriorConsentState> {
  const { rows } = await db.query<{
    opted_in_at: string;
    revoked_at: string | null;
    revocation_mode: string | null;
    terms_version: number;
  }>('SELECT opted_in_at, revoked_at, revocation_mode, terms_version FROM consent WHERE member_id = $1', [
    memberId,
  ]);
  const r = rows[0];
  if (!r) return { existed: false, optedInAt: null, revokedAt: null, revocationMode: null, termsVersion: null };
  return {
    existed: true,
    optedInAt: r.opted_in_at,
    revokedAt: r.revoked_at,
    revocationMode: (r.revocation_mode as RevocationMode | null) ?? null,
    termsVersion: r.terms_version,
  };
}

/** Appends one decision to the journal. */
export async function journalConsentAction(
  db: Queryable,
  entry: {
    memberId: string;
    action: ConsentAction;
    source: ConsentSource;
    at: string;
    prior: PriorConsentState;
    /** For an opt-in: the version of the terms it was given for. */
    termsVersion?: number | null;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO consent_actions
       (member_id, action, source, at, prev_existed, prev_opted_in_at, prev_revoked_at,
        prev_revocation_mode, terms_version, prev_terms_version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      entry.memberId,
      entry.action,
      entry.source,
      entry.at,
      entry.prior.existed,
      entry.prior.optedInAt,
      entry.prior.revokedAt,
      entry.prior.revocationMode,
      entry.termsVersion ?? null,
      entry.prior.termsVersion,
    ],
  );
}

/**
 * THE UNDO PRINCIPLE (CCB-S3-010 Addendum A).
 *
 * **Undo may only ever REDUCE exposure, never increase it.**
 *
 * Stated as a rule rather than as a special case for one action, so that any
 * consent operation added later inherits it instead of being reasoned about
 * again. Everything below asks this function; nothing decides for itself.
 *
 *   opt_in  → undoing it takes content OUT of public view. Safe. Allowed.
 *   republish → undoing it pauses the member again. Safe. Allowed.
 *   opt_out → undoing it puts content BACK into public view. Not allowed.
 *
 * The second case is why this exists. `undoLastConsentAction` restored the prior
 * `revoked_at`, so undoing a revocation cleared it and republished everything a
 * member had just taken back — for the length of the undo window. It made
 * "revocation is final" false, and it is exactly the sentence a member needs to
 * be able to rely on.
 *
 * Nothing is lost by removing it. The protection an undo window offered on a
 * revocation is a five-minute hidden timer; CCB-S3-011 Part 2 replaces it with
 * HIDE — a deliberate choice, reversible for as long as the member likes, and
 * visible to them.
 */
export function undoReducesExposure(action: ConsentAction): boolean {
  return action === 'opt_in' || action === 'republish';
}

/**
 * The member's most recent decision that has not already been reverted, or null.
 * `notBefore` bounds it to the undo window; pass null for no bound.
 *
 * Actions whose undo would INCREASE exposure are not returned at all — they are
 * not "nothing to undo", they are not undoable, and the caller says so in her
 * own words rather than silently doing nothing.
 */
export async function lastUndoableAction(
  db: Queryable,
  memberId: string,
  notBefore: string | null,
): Promise<ConsentActionRow | null> {
  const { rows } = await db.query<RawRow>(
    `SELECT id, member_id, action, source, at, prev_existed, prev_opted_in_at,
            prev_revoked_at, prev_revocation_mode, prev_terms_version, undone_at
     FROM consent_actions
     WHERE member_id = $1
       AND undone_at IS NULL
       AND ($2::timestamptz IS NULL OR at >= $2::timestamptz)
     ORDER BY at DESC, id DESC
     LIMIT 1`,
    [memberId, notBefore],
  );
  const r = rows[0];
  return r ? mapRow(r) : null;
}

/**
 * Reverts a member's own last consent decision, restoring the exact prior state,
 * and marks the journal row as undone so it cannot be reverted twice.
 *
 * Scoped to ONE member on purpose (§4.4): the caller passes the requester's own
 * member id, so there is no shape of this call that can undo somebody else's
 * decision. Returns the action that was reverted, or null when there was nothing
 * to revert inside the window.
 */
export async function undoLastConsentAction(
  db: Queryable,
  memberId: string,
  at: string,
  notBefore: string | null,
): Promise<ConsentActionRow | null> {
  const action = await lastUndoableAction(db, memberId, notBefore);
  if (!action) return null;
  // The principle, enforced at the one place that writes. A caller that wants to
  // know WHY nothing happened asks `lastUndoableAction` and tests the action
  // itself — see `undoReducesExposure`.
  if (!undoReducesExposure(action.action)) return null;

  if (action.action === 'republish') {
    // The older version again, and nothing else: what the consent covers did not change with the word.
    await db.query('UPDATE consent SET terms_version = $2, terms_agreed_at = NULL WHERE member_id = $1', [memberId, action.prevTermsVersion ?? 1]);
    await db.query('UPDATE consent_actions SET undone_at = $2 WHERE id = $1', [action.id, at]);
    return action;
  }

  if (action.prevExisted) {
    // `revocation_mode` is restored alongside `revoked_at` because the two are one
    // state: putting back a revocation without its mode would leave a revoked row
    // the rest of the system has no name for (CCB-S3-013).
    await db.query(
      `UPDATE consent SET opted_in_at = $2, revoked_at = $3, revocation_mode = $4,
              terms_version = coalesce($5, 1)
       WHERE member_id = $1`,
      [memberId, action.prevOptedInAt, action.prevRevokedAt, action.prevRevocationMode, action.prevTermsVersion],
    );
  } else {
    // There was no consent row before this action, so putting things back means
    // there is no consent row now either.
    await db.query('DELETE FROM consent WHERE member_id = $1', [memberId]);
  }

  // An undo never brings the picture or reaction permission with it (CCB-S6-008, CCB-S6-013).
  await withdrawPictureConsent(db, memberId);
  await withdrawReactionConsent(db, memberId);
  await db.query('UPDATE consent_actions SET undone_at = $2 WHERE id = $1', [action.id, at]);
  return action;
}

/** Recent journal entries for a member (admin/debug reads). */
export async function memberConsentHistory(
  db: Queryable,
  memberId: string,
  limit = 20,
): Promise<ConsentActionRow[]> {
  const { rows } = await db.query<RawRow>(
    `SELECT id, member_id, action, source, at, prev_existed, prev_opted_in_at,
            prev_revoked_at, prev_revocation_mode, prev_terms_version, undone_at
     FROM consent_actions
     WHERE member_id = $1
     ORDER BY at DESC, id DESC
     LIMIT $2`,
    [memberId, limit],
  );
  return rows.map(mapRow);
}
