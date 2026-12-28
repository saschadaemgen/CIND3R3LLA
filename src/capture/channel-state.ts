/**
 * Whether a bot is in a channel, for every page that says so (CCB-S6-046, D-311).
 *
 * One function and one set of words, so two pages cannot say different things about one channel. It
 * reads the core's records and, while a join is on its way, what is known here about that attempt:
 * the core itself has no word for "started a moment ago" as against "never got through".
 */

import type { GroupRecord } from './rooms.js';

/**
 * 'in': subscribed. 'connecting': a join is on its way. 'unfinished': one was started and never got
 * through. 'gone': not in it any more. 'unknown': the bots' groups have not been read.
 */
export type ChannelState = 'in' | 'connecting' | 'unfinished' | 'gone' | 'unknown';

export const STATE_WORDS: Record<ChannelState, string> = {
  in: 'Connected',
  connecting: 'Connecting',
  unfinished: 'Not connected: joining never finished',
  gone: 'No longer in it',
  unknown: 'Not known, because she is not running',
};

/** A state somebody has to do something about. */
export const needsOperator = (s: ChannelState): boolean => s === 'unfinished' || s === 'gone';

interface Attempt {
  startedAt: number;
  running: boolean;
  /** Why it did not get through, in a sentence for a page. */
  failed: string | null;
}

/** Of this process only. After a restart an attempt that had not got through reads 'unfinished'. */
const attempts = new Map<string, Attempt>();
const keyOf = (r: { botProfileId: number; groupId: number }): string => `${String(r.botProfileId)}:${String(r.groupId)}`;

export function attemptStarted(r: { botProfileId: number; groupId: number }, now = Date.now()): void {
  attempts.set(keyOf(r), { startedAt: now, running: true, failed: null });
}

/** Ends an attempt that is still running. `why` null: it got through, and there is nothing to keep. */
export function attemptEnded(r: { botProfileId: number; groupId: number }, why: string | null): void {
  const a = attempts.get(keyOf(r));
  if (a?.running !== true) return;
  if (why === null) attempts.delete(keyOf(r));
  else attempts.set(keyOf(r), { ...a, running: false, failed: why });
}

export function forgetAttempt(r: { botProfileId: number; groupId: number }): void {
  attempts.delete(keyOf(r));
}

export function attemptRunning(r: { botProfileId: number; groupId: number }): boolean {
  return attempts.get(keyOf(r))?.running === true;
}

/** Why the last attempt on one of these did not get through, if it is known. */
export function lastFailure(records: readonly { botProfileId: number; groupId: number }[]): string | null {
  return records.map((r) => attempts.get(keyOf(r))?.failed ?? null).find((f) => f !== null) ?? null;
}

export function channelState(records: readonly GroupRecord[], known: boolean): ChannelState {
  if (!known) return 'unknown';
  if (records.some((r) => r.current)) return 'in';
  if (records.some(attemptRunning)) return 'connecting';
  return records.some((r) => r.active) ? 'unfinished' : 'gone';
}
