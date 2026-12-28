/**
 * Session + CSRF handling for the admin console (A3 §2/§4, A4.5).
 *
 * Sessions are persisted in PostgreSQL (the `admin_sessions` table) so they
 * SURVIVE service restarts and deploys — previously an in-memory store logged the
 * operator out on every `systemctl restart`. The session id lives in a SIGNED
 * cookie (HMAC with the fixed SESSION_SECRET); cookie flags HttpOnly, Secure,
 * SameSite=Strict, Path=/. Idle timeout is sliding (refreshed each request);
 * there is also an absolute max age. Both are admin-configurable.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Queryable } from '../db/pool.js';

/**
 * The `__Host-` prefix is a rule the browser enforces (CCB-S6-040): only this very host can have
 * set such a cookie, over TLS and for every path. No other site under the same domain can plant
 * one in front of it.
 */
export const SESSION_COOKIE = '__Host-cinderella_session';
/** A browser somebody has signed in with before. It opens nothing, see `auth.ts`. */
const KNOWN_COOKIE = '__Host-cinderella_known';
const KNOWN_FOR_DAYS = 365;

export type AuthMethod = 'passkey' | 'password';

export interface SessionLifetimes {
  idleMs: number;
  absoluteMs: number;
}

interface SessionRow {
  id: string;
  username: string;
  csrf_token: string;
  auth_method: string;
  created_at: string;
  last_seen_at: string;
  last_step_up_at: string | null;
  selected_bot_profile_id: string | null;
}

export interface SessionData {
  username: string;
  csrfToken: string;
  authMethod: AuthMethod;
  createdAt: number;
  lastSeenAt: number;
  lastStepUpAt: number;
  /** The bot this operator is editing, or null when they have not chosen (CCB-S5-011). */
  selectedBotProfileId: number | null;
}

function toData(r: SessionRow): SessionData {
  return {
    username: r.username,
    csrfToken: r.csrf_token,
    authMethod: r.auth_method === 'passkey' ? 'passkey' : 'password',
    createdAt: new Date(r.created_at).getTime(),
    lastSeenAt: new Date(r.last_seen_at).getTime(),
    lastStepUpAt: r.last_step_up_at ? new Date(r.last_step_up_at).getTime() : 0,
    selectedBotProfileId:
      r.selected_bot_profile_id === null ? null : Number(r.selected_bot_profile_id),
  };
}

export class SessionStore {
  constructor(
    private readonly db: Queryable,
    private readonly lifetimes: () => SessionLifetimes,
  ) {}

  async create(
    username: string,
    authMethod: AuthMethod,
  ): Promise<{ id: string; csrfToken: string }> {
    const id = randomBytes(32).toString('hex');
    const csrfToken = randomBytes(32).toString('hex');
    // A passkey login is itself a fresh step-up; a password login is not.
    const stepUp = authMethod === 'passkey' ? 'now()' : 'NULL';
    await this.db.query(
      `INSERT INTO admin_sessions (id, username, csrf_token, auth_method, last_step_up_at)
       VALUES ($1, $2, $3, $4, ${stepUp})`,
      [id, username, csrfToken, authMethod],
    );
    return { id, csrfToken };
  }

  /**
   * Returns the session if valid, else null. It refreshes the idle timer, unless `touch` is false: a
   * request a page makes by itself is nobody being there (CCB-S6-042).
   */
  async get(id: string, touch = true): Promise<SessionData | null> {
    const { rows } = await this.db.query<SessionRow>(`SELECT * FROM admin_sessions WHERE id = $1`, [
      id,
    ]);
    const row = rows[0];
    if (!row) return null;
    const data = toData(row);
    const now = Date.now();
    const { idleMs, absoluteMs } = this.lifetimes();
    if (now - data.lastSeenAt > idleMs || now - data.createdAt > absoluteMs) {
      await this.db.query(`DELETE FROM admin_sessions WHERE id = $1`, [id]);
      return null;
    }
    if (!touch) return data;
    // Sliding idle expiry.
    await this.db.query(`UPDATE admin_sessions SET last_seen_at = now() WHERE id = $1`, [id]);
    data.lastSeenAt = now;
    return data;
  }

  async markStepUp(id: string): Promise<void> {
    await this.db.query(`UPDATE admin_sessions SET last_step_up_at = now() WHERE id = $1`, [id]);
  }

  /**
   * Remember which bot this operator is editing (CCB-S5-011).
   *
   * Null clears it, which every reader treats as "the first bot". No validation that the id
   * exists: the foreign key refuses an unknown one and sets it to null if that bot is later
   * deleted, so the two states this can be in are both meaningful and neither is stale.
   */
  async selectBot(id: string, botProfileId: number | null): Promise<void> {
    await this.db.query(`UPDATE admin_sessions SET selected_bot_profile_id = $2 WHERE id = $1`, [
      id,
      botProfileId,
    ]);
  }

  async destroy(id: string): Promise<void> {
    await this.db.query(`DELETE FROM admin_sessions WHERE id = $1`, [id]);
  }

  /** Single-session policy: drop every session except the given one. */
  async destroyOthers(exceptId: string): Promise<number> {
    const { rowCount } = await this.db.query(`DELETE FROM admin_sessions WHERE id <> $1`, [
      exceptId,
    ]);
    return rowCount ?? 0;
  }

  async count(): Promise<number> {
    const { rows } = await this.db.query<{ n: string }>(`SELECT count(*) AS n FROM admin_sessions`);
    return Number(rows[0]?.n ?? 0);
  }

  /** Removes expired sessions (called opportunistically). */
  async prune(): Promise<void> {
    const { idleMs, absoluteMs } = this.lifetimes();
    await this.db.query(
      `DELETE FROM admin_sessions
       WHERE now() - last_seen_at > ($1 || ' milliseconds')::interval
          OR now() - created_at   > ($2 || ' milliseconds')::interval`,
      [String(idleMs), String(absoluteMs)],
    );
  }
}

export interface AuthedSession {
  sessionId: string;
  username: string;
  csrfToken: string;
  authMethod: AuthMethod;
  lastStepUpAt: number;
  /** The bot this operator is editing, or null when they have not chosen (CCB-S5-011). */
  selectedBotProfileId: number | null;
}

export async function readSession(
  req: FastifyRequest,
  store: SessionStore,
  touch = true,
): Promise<AuthedSession | null> {
  const rawCookie = req.cookies[SESSION_COOKIE];
  if (!rawCookie) return null;
  const unsigned = req.unsignCookie(rawCookie);
  if (!unsigned.valid || !unsigned.value) return null;
  const session = await store.get(unsigned.value, touch);
  if (!session) return null;
  return {
    sessionId: unsigned.value,
    username: session.username,
    csrfToken: session.csrfToken,
    authMethod: session.authMethod,
    lastStepUpAt: session.lastStepUpAt,
    selectedBotProfileId: session.selectedBotProfileId,
  };
}

export function setSessionCookie(reply: FastifyReply, sessionId: string, maxAgeMs: number): void {
  reply.setCookie(SESSION_COOKIE, sessionId, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    signed: true,
    maxAge: Math.floor(maxAgeMs / 1000),
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/', secure: true });
}

/** Marks this browser as one that has signed in, under a number of its own. */
export function setKnownBrowser(req: FastifyRequest, reply: FastifyReply): void {
  reply.setCookie(KNOWN_COOKIE, knownBrowser(req) ?? randomBytes(16).toString('hex'), {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    signed: true,
    maxAge: KNOWN_FOR_DAYS * 86400,
  });
}

/** The number of a browser that has signed in before, or null. */
export function knownBrowser(req: FastifyRequest): string | null {
  const raw = req.cookies[KNOWN_COOKIE];
  if (!raw) return null;
  const read = req.unsignCookie(raw);
  return read.valid && /^[0-9a-f]{32}$/.test(read.value) ? read.value : null;
}

function requestCsrfToken(req: FastifyRequest): string | null {
  const header = req.headers['x-csrf-token'];
  if (typeof header === 'string' && header.length > 0) return header;
  const body: unknown = req.body;
  if (body && typeof body === 'object' && '_csrf' in body) {
    const field = (body as Record<string, unknown>)['_csrf'];
    if (typeof field === 'string' && field.length > 0) return field;
  }
  return null;
}

export function csrfOk(req: FastifyRequest, session: AuthedSession): boolean {
  const token = requestCsrfToken(req);
  if (!token) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(session.csrfToken);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
