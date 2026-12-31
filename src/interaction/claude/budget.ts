/**
 * A budget of our own, because the limit of a provider may act late (CCB-S6-066, D-336).
 *
 * The highest possible cost is written down BEFORE a call and corrected after it. The rows are in the
 * database, so a restart forgets nothing, and what a process that died had written down stays counted.
 * Looking and writing down happen one after the other for all calls together: twenty questions at once
 * cannot each see the same room.
 */

import type { Queryable } from '../../db/pool.js';
import type { ClaudeModel, Used } from './catalog.js';

export type Purpose = 'reply' | 'sort' | 'test';

export interface Spent {
  /** Millionths of a dollar. */
  today: number;
  month: number;
  answersToday: number;
  answersMonth: number;
}

export interface Limits {
  day: number;
  month: number;
}

export interface Held {
  day: string;
  model: ClaudeModel;
  purpose: Purpose;
  micro: number;
}

/** The day where she runs, as a date. */
export function dayIn(timeZone: string, at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export interface SpendingRow {
  model: string;
  purpose: Purpose;
  calls: number;
  today: number;
  month: number;
}

export class Budget {
  private line: Promise<unknown> = Promise.resolve();
  /** The last figures read, for a page that draws them without a question of its own. */
  private last: Spent = { today: 0, month: 0, answersToday: 0, answersMonth: 0 };
  private lastDay = '';

  constructor(
    private readonly db: Queryable,
    private readonly timeZone: string,
    private readonly now: () => Date,
  ) {}

  private today(): string {
    return dayIn(this.timeZone, this.now());
  }

  /** One after the other. A failure of one does not stop the next. */
  private inLine<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.line.then(work, work);
    this.line = mine.catch(() => undefined);
    return mine;
  }

  async read(): Promise<Spent> {
    const day = this.today();
    const { rows } = await this.db.query<{ today: string; month: string; answers_today: string; answers_month: string }>(
      `SELECT coalesce(sum(micro_usd) FILTER (WHERE day = $1::date), 0) AS today,
              coalesce(sum(micro_usd), 0) AS month,
              coalesce(sum(calls) FILTER (WHERE day = $1::date AND purpose = 'reply'), 0) AS answers_today,
              coalesce(sum(calls) FILTER (WHERE purpose = 'reply'), 0) AS answers_month
         FROM cinderella_outside_spending
        WHERE day >= date_trunc('month', $1::date)::date AND day <= $1::date`,
      [day],
    );
    const r = rows[0];
    this.last = { today: Number(r?.today ?? 0), month: Number(r?.month ?? 0), answersToday: Number(r?.answers_today ?? 0), answersMonth: Number(r?.answers_month ?? 0) };
    this.lastDay = day;
    return this.last;
  }

  /** What was last read. A new day begins at nothing, a new month as well. */
  known(): Spent {
    const day = this.today();
    if (day === this.lastDay || this.lastDay === '') return this.last;
    const sameMonth = day.slice(0, 7) === this.lastDay.slice(0, 7);
    return { today: 0, answersToday: 0, month: sameMonth ? this.last.month : 0, answersMonth: sameMonth ? this.last.answersMonth : 0 };
  }

  /** Writes the highest possible cost down, or says which of the two limits has no room for it. */
  hold(o: { model: ClaudeModel; purpose: Purpose; micro: number; limits: Limits | null }): Promise<Held | 'day' | 'month'> {
    return this.inLine(async () => {
      const spent = await this.read();
      if (o.limits) {
        if (spent.month + o.micro > o.limits.month) return 'month';
        if (spent.today + o.micro > o.limits.day) return 'day';
      }
      const held: Held = { day: this.today(), model: o.model, purpose: o.purpose, micro: o.micro };
      await this.db.query(
        `INSERT INTO cinderella_outside_spending (day, model, purpose, calls, micro_usd) VALUES ($1::date, $2, $3, 1, $4)
         ON CONFLICT (day, model, purpose) DO UPDATE SET calls = cinderella_outside_spending.calls + 1,
           micro_usd = cinderella_outside_spending.micro_usd + EXCLUDED.micro_usd`,
        [held.day, held.model, held.purpose, held.micro],
      );
      this.last = { ...spent, today: spent.today + o.micro, month: spent.month + o.micro };
      return held;
    });
  }

  /** What it really was. `null`: nobody can tell, so the highest possible stays. */
  settle(held: Held, real: { micro: number; used: Used } | null): Promise<void> {
    if (real === null) return Promise.resolve();
    return this.inLine(async () => {
      await this.db.query(
        `UPDATE cinderella_outside_spending
            SET micro_usd = greatest(0, micro_usd - $4::bigint + $5::bigint), input_tokens = input_tokens + $6,
                written_tokens = written_tokens + $7, read_tokens = read_tokens + $8, output_tokens = output_tokens + $9
          WHERE day = $1::date AND model = $2 AND purpose = $3`,
        [held.day, held.model, held.purpose, held.micro, real.micro, real.used.input, real.used.written, real.used.read, real.used.output],
      );
      await this.read();
    });
  }

  /** It never reached them: nothing is owed and nothing was asked. */
  release(held: Held): Promise<void> {
    return this.inLine(async () => {
      await this.db.query(
        `UPDATE cinderella_outside_spending SET micro_usd = greatest(0, micro_usd - $4::bigint), calls = greatest(0, calls - 1)
          WHERE day = $1::date AND model = $2 AND purpose = $3`,
        [held.day, held.model, held.purpose, held.micro],
      );
      await this.read();
    });
  }

  /** For the page: by model and kind, today and this month. */
  async rows(): Promise<SpendingRow[]> {
    const { rows } = await this.db.query<{ model: string; purpose: Purpose; calls: string; today: string; month: string }>(
      `SELECT model, purpose, sum(calls) AS calls, coalesce(sum(micro_usd) FILTER (WHERE day = $1::date), 0) AS today, sum(micro_usd) AS month
         FROM cinderella_outside_spending
        WHERE day >= date_trunc('month', $1::date)::date AND day <= $1::date
        GROUP BY model, purpose ORDER BY sum(micro_usd) DESC, model, purpose`,
      [this.today()],
    );
    return rows.map((r) => ({ model: r.model, purpose: r.purpose, calls: Number(r.calls), today: Number(r.today), month: Number(r.month) }));
  }
}
