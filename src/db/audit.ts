/**
 * `audit_log` — every state-changing admin action is recorded (who/what/when),
 * per A3 §5.
 */

import type { Queryable } from './pool.js';

export interface AuditEntry {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string | null;
  details: unknown;
}

export async function writeAudit(
  db: Queryable,
  actor: string,
  action: string,
  target: string | null,
  details: unknown = null,
): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (actor, action, target, details)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [actor, action, target, details === null ? null : JSON.stringify(details)],
  );
}

/** How long, and how many, failed sign-ins are kept. Anybody can cause one, so they are bounded. */
const FAILED_FOR_DAYS = 90;
const FAILED_AT_MOST = 5000;

/** Removes old failed sign-ins and nothing else: what the operator did stays on record. */
export async function pruneFailedSignIns(db: Queryable): Promise<number> {
  const { rowCount } = await db.query(
    `DELETE FROM audit_log WHERE action = 'auth.login_failed' AND (
       at < now() - make_interval(days => $1)
       OR id <= (SELECT id FROM audit_log WHERE action = 'auth.login_failed' ORDER BY id DESC OFFSET $2 LIMIT 1))`,
    [FAILED_FOR_DAYS, FAILED_AT_MOST],
  );
  return rowCount ?? 0;
}

export async function recentAudit(db: Queryable, limit = 50): Promise<AuditEntry[]> {
  const { rows } = await db.query<{
    id: string;
    at: string;
    actor: string;
    action: string;
    target: string | null;
    details: unknown;
  }>(
    `SELECT id, at, actor, action, target, details
     FROM audit_log ORDER BY at DESC, id DESC LIMIT $1`,
    [limit],
  );
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}
