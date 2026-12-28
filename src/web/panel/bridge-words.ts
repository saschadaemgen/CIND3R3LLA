/**
 * How a channel's posts go into a group, and when a waiting one comes, in words (CCB-S6-042).
 * One place, because the Channel Bridge and a stream's page say it about the same channel and group.
 */

import { AT_ONCE, repeatsOf, type BridgeCadence, type NextTurn } from '../../plugins/channel-bridge/cadence.js';
import { fmtTime } from './clock.js';

const count = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** "at once, within about a minute, and each post once" */
export function rhythmWords(m: BridgeCadence): string {
  const n = repeatsOf(m);
  const times = n === 1 ? 'each post once' : `each post up to ${String(n)} times`;
  if (m.intervalMinutes === AT_ONCE) return `at once, within about a minute, and ${times}`;
  const clock = m.intervalMinutes === null ? null : `every ${count(m.intervalMinutes, 'minute', 'minutes')}`;
  const busy = m.messageCount === null ? null : `after ${count(m.messageCount, 'message', 'messages')} from members`;
  return `${[clock, busy].filter((x) => x !== null).join(' or ')}${clock && busy ? ', whichever comes first' : ''}, and ${times}`;
}

/** What the row of a group says while its switch is on and nothing is in the way. */
export function arrivesWords(m: BridgeCadence): string {
  if (m.intervalMinutes === AT_ONCE) return 'New posts arrive here within about a minute.';
  return `New posts arrive here ${rhythmWords(m).replace(/, and each post once$/, '')}.`;
}

/** "in about 20 minutes, at 22:30 CET, or after 12 more messages from members" */
export function turnWords(turn: NextTurn, now = new Date()): string {
  if (turn.due) return 'at the next look, within about a minute';
  const after = turn.messagesLeft === null ? null : `after ${count(turn.messagesLeft, 'more message', 'more messages')} from members`;
  if (turn.at === null) return after ?? 'no rhythm is set';
  const minutes = Math.max(1, Math.round((turn.at.getTime() - now.getTime()) / 60_000));
  const length = minutes < 90 ? count(minutes, 'minute', 'minutes') : count(Math.round(minutes / 60), 'hour', 'hours');
  return `in about ${length}, at ${minutes < 20 * 60 ? fmtTime(turn.at).slice(11) : fmtTime(turn.at)}${after ? `, or ${after}` : ''}`;
}
