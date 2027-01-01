/**
 * Claude as the one who thinks for her: the key, the choice, the budget and the switch
 * (CCB-S6-066, D-334 to D-337).
 *
 *   - OFF without a key, and off with one until somebody switches it on. Impossible in a secure
 *     installation: then nothing is read from the settings, nothing can be saved, and no request is made.
 *   - Only for a message that was said to her (`said-to-her.ts`), only after the group was told, only
 *     within the budget, and for one member at most so many times in an hour.
 *   - It words and it sorts. What is done about a message is decided elsewhere, as before.
 */

import { writeAudit } from '../../db/audit.js';
import type { Queryable } from '../../db/pool.js';
import { getSetting, setSetting } from '../../db/settings.js';
import { log } from '../../log.js';
import { decryptSecret, encryptSecret } from '../../plugins/secrets.js';
import type { ModelHealth } from '../model-health.js';
import { forRoom, type AiReplyRequest, type ReplyWriter } from '../ollama-reply.js';
import { roomOf } from '../model-traits.js';
import { lengthFor } from './length.js';
import type { Sorter } from '../ollama-resolver.js';
import { Budget, type Held, type Purpose, type SpendingRow, type Spent } from './budget.js';
import { CLAUDE, claudeName, costOf, isClaudeModel, mostItCanCost, SORTS, TAKES_OVER, type ClaudeModel } from './catalog.js';
import { askClaude, NotAnsweredError, NoUsableAnswerError, type Answered, type FetchLike } from './connector.js';
import { effortFor } from './effort.js';
import { forOutside, replyRequest, sortRequest, testRequest, type Effort, type Outgoing } from './outgoing.js';
import { saidToHer, type SaidToHer } from './said-to-her.js';
import { namesIn, textsIn } from '../../members/name-marks.js';

const KEY = 'claude-thinker';
const REPLY_MS = 45_000;
const SORT_MS = 12_000;
const TEST_MS = 30_000;
/** At this part of the month's budget the cheaper model takes over, and the operator is told. */
export const MOST_OF_IT = 0.8;

export const DEFAULTS = {
  replyModel: 'claude-fable-5-2' as ClaudeModel,
  sortModel: SORTS,
  effort: 'medium' as Effort,
  perDay: 10,
  perMonth: 180,
  perHour: 30,
} as const;

export const BUDGET_MOST = 10_000;
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high'];

interface Stored {
  on: boolean;
  /** Encrypted. */
  key: string;
  lastFour: string;
  replyModel: ClaudeModel;
  sortModel: ClaudeModel;
  effort: Effort;
  /** US dollars. Null until the operator has saved one. */
  perDay: number | null;
  perMonth: number | null;
  perHour: number;
  /** When the test of this very key went well. */
  testedAt: string | null;
  privacyNamedAt: string | null;
}

export interface TestResult {
  at: string;
  ok: boolean;
  lines: { model: ClaudeModel; ok: boolean; ms: number; micro: number; said: string | null; reason: string | null }[];
}

export interface ClaudeSnapshot {
  /** The environment forbids it. Nothing below means anything then. */
  secure: boolean;
  on: boolean;
  hasKey: boolean;
  /** A key is stored and cannot be read any more. */
  keyLost: boolean;
  lastFour: string;
  replyModel: ClaudeModel;
  /** Who writes right now: another one when most of the budget is used. */
  writes: ClaudeModel;
  sortModel: ClaudeModel;
  effort: Effort;
  perDay: number | null;
  perMonth: number | null;
  perHour: number;
  testedAt: string | null;
  spent: Spent;
  /** Which limit has no room left, if one has not. */
  usedUp: 'day' | 'month' | null;
  /** Which limit is used to four fifths. */
  nearly: 'day' | 'month' | null;
  test: TestResult | null;
}

/** Claude was not asked, and why. */
export class NotAskedError extends Error {
  constructor(readonly why: 'off' | 'not-said-to-her' | 'group-not-told' | 'day' | 'month' | 'hour') {
    super(
      {
        off: 'Claude is not switched on.',
        'not-said-to-her': 'Claude is asked only about a message that was said to her.',
        'group-not-told': 'The group could not be told, so nothing was sent.',
        day: "Today's budget for Claude is used up.",
        month: "This month's budget for Claude is used up.",
        hour: 'This member has had the most answers for one hour.',
      }[why],
    );
    this.name = 'NotAskedError';
  }
  /** The member is told to try again later. */
  get later(): boolean {
    return this.why === 'day' || this.why === 'month' || this.why === 'hour';
  }
}

/** A refusal in words for the page. */
export class ClaudeSettingError extends Error {
  override name = 'ClaudeSettingError';
}

function read(value: unknown): Stored {
  const v = (value ?? {}) as Partial<Record<keyof Stored, unknown>>;
  const text = (x: unknown): string => (typeof x === 'string' ? x : '');
  const money = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x > 0 && x <= BUDGET_MOST ? x : null);
  const hour = v.perHour;
  return {
    on: v.on === true,
    key: text(v.key),
    lastFour: text(v.lastFour).slice(-4),
    replyModel: isClaudeModel(v.replyModel) ? v.replyModel : DEFAULTS.replyModel,
    sortModel: isClaudeModel(v.sortModel) ? v.sortModel : DEFAULTS.sortModel,
    effort: EFFORTS.includes(v.effort as Effort) ? (v.effort as Effort) : DEFAULTS.effort,
    perDay: money(v.perDay),
    perMonth: money(v.perMonth),
    perHour: typeof hour === 'number' && Number.isInteger(hour) && hour >= 1 && hour <= DEFAULTS.perHour ? hour : DEFAULTS.perHour,
    testedAt: text(v.testedAt) || null,
    privacyNamedAt: text(v.privacyNamedAt) || null,
  };
}

export interface ClaudeDeps {
  secure: boolean;
  fetchImpl?: FetchLike;
  now?: () => Date;
  timeZone?: string;
  health?: ModelHealth;
  wait?: (ms: number) => Promise<void>;
  /** For a comparison of the two forms of a talk. A running service never sets it. */
  form?: 'list' | 'turns' | undefined;
}

export class ClaudeThinker {
  private lastTest: TestResult | null = null;
  private readonly asked = new Map<string, number[]>();
  private readonly budget: Budget;
  private readonly now: () => Date;
  private readonly fetchImpl: FetchLike;

  private constructor(
    private readonly db: Queryable,
    private stored: Stored,
    private readonly deps: ClaudeDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.budget = new Budget(db, deps.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, this.now);
  }

  static async load(db: Queryable, deps: ClaudeDeps): Promise<ClaudeThinker> {
    // In a secure installation a key left in the database from before is not even read.
    const self = new ClaudeThinker(db, read(deps.secure ? null : await getSetting(db, KEY)), deps);
    if (!deps.secure) await self.budget.read();
    return self;
  }

  /* ── What is so ────────────────────────────────────────────────────────── */

  /** She thinks with Claude: switched on, with a key that can be read. */
  active(): boolean {
    return !this.deps.secure && this.stored.on && this.stored.key !== '' && decryptSecret(this.stored.key) !== '';
  }

  private limits(): { day: number; month: number } | null {
    const { perDay, perMonth } = this.stored;
    return perDay === null || perMonth === null ? null : { day: Math.round(perDay * 1_000_000), month: Math.round(perMonth * 1_000_000) };
  }

  /** Who writes: the chosen one, or the cheaper one when most of the month is used. */
  writes(): ClaudeModel {
    const chosen = this.stored.replyModel;
    const limits = this.limits();
    const most = limits !== null && this.budget.known().month >= limits.month * MOST_OF_IT;
    return most && CLAUDE[chosen].price.output > CLAUDE[TAKES_OVER].price.output ? TAKES_OVER : chosen;
  }

  snapshot(): ClaudeSnapshot {
    const s = this.stored;
    const spent = this.budget.known();
    const limits = this.limits();
    const at = (part: number): 'day' | 'month' | null =>
      limits === null ? null : spent.month >= limits.month * part ? 'month' : spent.today >= limits.day * part ? 'day' : null;
    // The last answer that found no room left the rest unused, so "used up" is what the next one would be told.
    const next = limits === null ? null : spent.month + this.ordinary() > limits.month ? 'month' : spent.today + this.ordinary() > limits.day ? 'day' : null;
    return {
      secure: this.deps.secure,
      on: this.active(),
      hasKey: s.key !== '',
      keyLost: s.key !== '' && decryptSecret(s.key) === '',
      lastFour: s.lastFour,
      replyModel: s.replyModel,
      writes: this.writes(),
      sortModel: s.sortModel,
      effort: s.effort,
      perDay: s.perDay,
      perMonth: s.perMonth,
      perHour: s.perHour,
      testedAt: s.testedAt,
      spent,
      usedUp: next,
      nearly: at(MOST_OF_IT),
      test: this.lastTest,
    };
  }

  /** What has to be free for one more answer: the room an ordinary one is given beforehand. */
  private ordinary(): number {
    return mostItCanCost(this.writes(), { ownBytes: 48_000, otherBytes: 6000, maxTokens: 4000 });
  }

  spending(): Promise<SpendingRow[]> {
    return this.budget.rows();
  }

  /** The choice of models as the watch and the pages need it. */
  chosen(): { intentModel: string; replyModel: string } {
    return { intentModel: this.stored.sortModel, replyModel: this.writes() };
  }

  /* ── Asking ────────────────────────────────────────────────────────────── */

  private key(): string {
    const key = this.deps.secure ? '' : decryptSecret(this.stored.key);
    if (key === '') throw new NotAskedError('off');
    return key;
  }

  /** One call, with its cost written down before and corrected after. */
  private async call(outgoing: Outgoing, purpose: Purpose, timeoutMs: number): Promise<Answered & { micro: number }> {
    const key = this.key();
    const micro = mostItCanCost(outgoing.model, outgoing);
    const held: Held | 'day' | 'month' = await this.budget.hold({ model: outgoing.model, purpose, micro, limits: purpose === 'test' ? null : (this.limits() ?? { day: 0, month: 0 }) });
    if (typeof held === 'string') throw new NotAskedError(held);
    try {
      const answered = await askClaude({
        key,
        outgoing,
        timeoutMs,
        fetchImpl: this.fetchImpl,
        ...(purpose === 'test' ? { how: 'asked' as const } : {}),
        ...(this.deps.health ? { health: this.deps.health } : {}),
        ...(this.deps.wait ? { wait: this.deps.wait } : {}),
      });
      const real = costOf(outgoing.model, answered.used);
      await this.budget.settle(held, { micro: real, used: answered.used });
      const who = saidToHer();
      if (who !== null) who.micro = (who.micro ?? 0) + real;
      return { ...answered, micro: real };
    } catch (error) {
      if (error instanceof NoUsableAnswerError) await this.budget.settle(held, { micro: costOf(outgoing.model, error.used), used: error.used });
      else if (error instanceof NotAnsweredError && !error.mayCost) await this.budget.release(held);
      else await this.budget.settle(held, null);
      throw error;
    }
  }

  /** Whose message this is, that the group was told, and that this member has answers left. */
  private async open(counts: boolean): Promise<{ who: SaidToHer; namesFor: (request: unknown) => string[]; toldAt: number }> {
    if (!this.active()) throw new NotAskedError('off');
    const who = saidToHer();
    if (who === null) throw new NotAskedError('not-said-to-her');
    const now = this.now().getTime();
    const hour = (this.asked.get(who.who) ?? []).filter((at) => at > now - 3_600_000);
    if (who.counted !== true && hour.length >= this.stored.perHour) throw new NotAskedError('hour');
    // Before the group hears of it: a group is not told by an answer that cannot come.
    const spent = this.snapshot().usedUp;
    if (spent !== null) throw new NotAskedError(spent);
    const toldAt = await who.told();
    if (toldAt === null) throw new NotAskedError('group-not-told');
    if (counts && who.counted !== true) {
      who.counted = true;
      hour.push(now);
      if (this.asked.size > 5000) this.asked.clear();
      this.asked.set(who.who, hour);
    }
    const names = await who.names();
    const marks = (await who.marks?.()) ?? new Set<string>();
    // A name that is only a fingerprint here is found in the very words that are about to leave.
    return { who, namesFor: (request) => [...names, ...namesIn(textsIn(request), marks)], toldAt };
  }

  /** Writes one answer. What it gives is judged by the same gates as every other answer. */
  async writer(request: AiReplyRequest): Promise<ReplyWriter> {
    const { who, namesFor, toldAt } = await this.open(true);
    const model = this.writes();
    const effort = effortFor(request, this.stored.effort);
    const maxChars = lengthFor(request);
    return {
      prepare: (r) => ({ ...forRoom(forOutside(r, toldAt), roomOf(model)), ...(maxChars === undefined ? {} : { maxChars }) }),
      write: async (r, maxChars) => {
        const { outgoing, hidden } = replyRequest(r, maxChars, { model, effort, names: namesFor(r), ids: who.ids, form: this.deps.form });
        const { text } = await this.call(outgoing, 'reply', REPLY_MS).catch((error: unknown) => {
          // It was asked and said no. Whoever waits is told that, and not to ask again in a moment.
          if (error instanceof NoUsableAnswerError && error.why === 'refused') r.onModelDeclined?.();
          throw error;
        });
        let given: Record<string, unknown>;
        try {
          given = JSON.parse(text) as Record<string, unknown>;
        } catch {
          throw new Error('Claude returned an answer in another form.');
        }
        if (typeof given['reply'] !== 'string') throw new Error('Claude returned an answer without a reply.');
        const reply = hidden.restore(given['reply']);
        if (reply === null) throw new Error('Claude named a member nobody spoke of.');
        // The API does not hold a length. What is over ends at the last whole sentence, further on.
        const whole = [...reply];
        return {
          content: JSON.stringify({ ...given, reply: whole.length > maxChars ? whole.slice(0, maxChars).join('') : reply }),
          confidence: given['sure'] === false ? 0 : 1,
        };
      },
    };
  }

  /** Names the kind of a message, where the fixed rules are not sure. */
  sorter(): Sorter {
    return {
      name: `claude:${this.stored.sortModel}`,
      rulesFirst: true,
      feels: true,
      sort: async (question) => {
        const { who, namesFor } = await this.open(false);
        const { outgoing, hidden } = sortRequest(question, { model: this.stored.sortModel, effort: 'low', names: namesFor(question), ids: who.ids });
        const { text } = await this.call(outgoing, 'sort', SORT_MS);
        // A slot can hold a piece of the message, and in it a name.
        const back = JSON.parse(text, (_key, value: unknown) => (typeof value === 'string' ? (hidden.restore(value) ?? value) : value)) as unknown;
        return JSON.stringify(back);
      },
    };
  }

  /** One word, after a failure and only then (`model-watch.ts`). It costs less than a hundredth of a cent. */
  async oneWord(model: string): Promise<void> {
    if (!isClaudeModel(model)) return;
    const key = this.key();
    const answered = await askClaude({
      key,
      outgoing: testRequest(model),
      timeoutMs: TEST_MS,
      fetchImpl: this.fetchImpl,
      how: 'own',
      ...(this.deps.health ? { health: this.deps.health } : {}),
    });
    const held = await this.budget.hold({ model, purpose: 'test', micro: costOf(model, answered.used), limits: null });
    if (typeof held !== 'string') await this.budget.settle(held, { micro: held.micro, used: answered.used });
  }

  /* ── The panel ─────────────────────────────────────────────────────────── */

  private async save(next: Partial<Stored>, actor: string, action: string, details: Record<string, unknown>): Promise<void> {
    if (this.deps.secure) throw new ClaudeSettingError('This is a secure installation. No model run by somebody else can be connected.');
    const before = this.stored;
    const after = { ...before, ...next };
    await setSetting(this.db, KEY, after);
    this.stored = after;
    // Never the key, not even its last characters.
    await writeAudit(this.db, actor, action, 'claude', details);
  }

  async setKey(raw: string, actor: string): Promise<void> {
    const key = raw.trim();
    if (key === '') throw new ClaudeSettingError('The field was empty, so nothing was changed.');
    if (/^sk-ant-admin/.test(key)) throw new ClaudeSettingError('That is a key for managing the account and not one for asking Claude. Make an ordinary key at the Claude Console.');
    if (!/^sk-ant-[A-Za-z0-9_-]{20,300}$/.test(key)) throw new ClaudeSettingError('That does not look like a key of the Claude Console. It begins with sk-ant- and has no spaces in it.');
    const had = this.stored.key !== '';
    this.lastTest = null;
    await this.save({ key: encryptSecret(key), lastFour: key.slice(-4), testedAt: null }, actor, 'claude.key', { change: had ? 'replaced' : 'entered' });
  }

  async removeKey(actor: string): Promise<void> {
    this.lastTest = null;
    await this.save({ key: '', lastFour: '', testedAt: null, on: false }, actor, 'claude.key', { change: 'removed' });
  }

  async setModels(o: { replyModel: string; sortModel: string; effort: string }, actor: string): Promise<void> {
    if (!isClaudeModel(o.replyModel) || !isClaudeModel(o.sortModel)) throw new ClaudeSettingError('That model is not on the list.');
    if (!EFFORTS.includes(o.effort as Effort)) throw new ClaudeSettingError('That is not one of the three choices for thinking.');
    await this.save({ replyModel: o.replyModel, sortModel: o.sortModel, effort: o.effort as Effort }, actor, 'claude.models', { replyModel: o.replyModel, sortModel: o.sortModel, effort: o.effort });
  }

  async setBudget(o: { perDay: number; perMonth: number; perHour: number }, actor: string): Promise<void> {
    const money = (x: number): boolean => Number.isFinite(x) && x >= 0.5 && x <= BUDGET_MOST;
    if (!money(o.perDay) || !money(o.perMonth)) throw new ClaudeSettingError(`A limit is an amount from 0.50 to ${String(BUDGET_MOST)} US dollars.`);
    if (o.perDay > o.perMonth) throw new ClaudeSettingError('The limit for a day is larger than the one for a month.');
    if (!Number.isInteger(o.perHour) || o.perHour < 1 || o.perHour > DEFAULTS.perHour) throw new ClaudeSettingError(`Answers for one member in an hour: 1 to ${String(DEFAULTS.perHour)}.`);
    await this.save(o, actor, 'claude.budget', o);
  }

  /** One harmless sentence to each of the two models. */
  async test(actor: string): Promise<TestResult> {
    if (this.deps.secure) throw new ClaudeSettingError('This is a secure installation. No model run by somebody else can be connected.');
    if (this.stored.key === '') throw new ClaudeSettingError('Enter a key first.');
    const lines: TestResult['lines'] = [];
    for (const model of new Set([this.stored.replyModel, this.stored.sortModel])) {
      const began = performance.now();
      const ms = (): number => Math.round(performance.now() - began);
      try {
        const a = await this.call(testRequest(model), 'test', TEST_MS);
        lines.push({ model, ok: true, ms: ms(), micro: a.micro, said: a.text.slice(0, 200), reason: null });
      } catch (error) {
        lines.push({ model, ok: false, ms: ms(), micro: 0, said: null, reason: error instanceof NotAnsweredError ? error.reason : error instanceof Error ? error.message : 'other' });
      }
    }
    const ok = lines.every((l) => l.ok);
    this.lastTest = { at: this.now().toISOString(), ok, lines };
    await this.save({ testedAt: ok ? this.lastTest.at : null }, actor, 'claude.test', { ok });
    return this.lastTest;
  }

  /** What is still missing before it can be switched on, in the order somebody does it. */
  missing(hasPrivacyPage: boolean): string[] {
    const s = this.stored;
    return [
      ...(s.key === '' ? ['a key'] : []),
      ...(s.key !== '' && s.testedAt === null ? ['a test of the connection that went well'] : []),
      ...(this.limits() === null ? ['a budget'] : []),
      ...(hasPrivacyPage ? [] : ['the address of your privacy page']),
    ];
  }

  async switchOn(o: { privacyNamed: boolean; hasPrivacyPage: boolean }, actor: string): Promise<void> {
    if (this.deps.secure) throw new ClaudeSettingError('This is a secure installation. No model run by somebody else can be connected.');
    const missing = this.missing(o.hasPrivacyPage);
    if (missing.length > 0) throw new ClaudeSettingError(`Still missing: ${missing.join(', ')}.`);
    if (!o.privacyNamed) throw new ClaudeSettingError('Claude stays off until your privacy page names Anthropic.');
    // Every group is told anew: from this moment on, and not from an earlier time it was on.
    await this.db.query("DELETE FROM cinderella_outside_notices WHERE provider = 'anthropic'");
    await this.save({ on: true, privacyNamedAt: this.now().toISOString() }, actor, 'claude.on', { replyModel: this.stored.replyModel, sortModel: this.stored.sortModel });
    log.info(`Claude answers for her now: ${claudeName(this.stored.replyModel)}.`);
  }

  async switchOff(actor: string): Promise<void> {
    if (!this.stored.on) return;
    await this.save({ on: false }, actor, 'claude.off', {});
    log.info('Claude no longer answers for her.');
  }
}

/** The one of this process. The panel is built before the bots start, and reads it from here. */
let current: ClaudeThinker | null = null;
export function setClaude(claude: ClaudeThinker | null): void {
  current = claude;
}
export const theClaude = (): ClaudeThinker | null => current;
