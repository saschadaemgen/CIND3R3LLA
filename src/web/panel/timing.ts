/**
 * How long this server takes, for each page and each step (CCB-S6-059, D-323).
 *
 * Kept in memory for one day and gone with a restart. A line is the ROUTE as the code names it
 * (`/embed/:id`), never an address somebody asked for: an address holds what was searched for. So
 * there is nothing about a visitor in it, and nothing of what a page said.
 *
 * The questions to the database are counted beside the request (AsyncLocalStorage), like the time
 * zone in `clock.ts`: a new page is measured without doing anything for it.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { Queryable } from '../../db/pool.js';

interface Turn {
  from: number;
  questions: number;
  /** The time questions took, added up. Beside each other they add up to more than the page took. */
  asked: number;
}
interface Seen {
  route: string;
  at: number;
  ms: number;
  questions: number;
}

const DAY = 86_400_000;
/** Far more than a day of use brings, and a bound for a day on which a machine reads the streams. */
const MOST = 20_000;
const turns = new AsyncLocalStorage<Turn>();
let seen: Seen[] = [];

/** Runs what follows of a request with a clock of its own. */
export function timed<T>(run: () => T): T {
  return turns.run({ from: performance.now(), questions: 0, asked: 0 }, run);
}

/** The same database, counting what is asked of it for the request that asks. */
export function counting(db: Queryable): Queryable {
  return {
    async query<R>(text: string, values?: readonly unknown[]) {
      const turn = turns.getStore();
      if (!turn) return db.query<R>(text, values);
      turn.questions++;
      const from = performance.now();
      try {
        return await db.query<R>(text, values);
      } finally {
        turn.asked += performance.now() - from;
      }
    },
  };
}

/** Notes a request that is about to be answered. Gives the line for the `Server-Timing` header. */
export function noteTime(route: string, now = Date.now()): string | null {
  const turn = turns.getStore();
  if (!turn) return null;
  const ms = performance.now() - turn.from;
  keepTime(route, ms, turn.questions, now);
  return `total;dur=${ms.toFixed(1)}, db;dur=${turn.asked.toFixed(1)};desc="${String(turn.questions)} questions"`;
}

export function keepTime(route: string, ms: number, questions: number, at: number): void {
  if (seen.length >= MOST) seen = seen.slice(MOST / 10);
  seen.push({ route, at, ms, questions });
}

export interface RouteTime {
  route: string;
  count: number;
  /** Half of them were faster. */
  median: number;
  /** Nineteen of twenty were faster. */
  slow: number;
  questions: number;
}

/** The routes of the last day, the slowest first. */
export function timesOfTheDay(now = Date.now()): RouteTime[] {
  const by = new Map<string, Seen[]>();
  for (const s of seen) {
    if (now - s.at > DAY) continue;
    const had = by.get(s.route);
    if (had) had.push(s);
    else by.set(s.route, [s]);
  }
  const at = (sorted: readonly number[], share: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
  return [...by]
    .map(([route, all]) => {
      const ms = all.map((s) => s.ms).sort((a, b) => a - b);
      return { route, count: all.length, median: at(ms, 0.5), slow: at(ms, 0.95), questions: at(all.map((s) => s.questions).sort((a, b) => a - b), 0.5) };
    })
    .sort((a, b) => b.median - a.median);
}

/** For the checks. */
export function forgetTimes(): void {
  seen = [];
}
