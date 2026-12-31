/**
 * What is done about a model that does not answer (CCB-S6-057, D-324). `model-health.ts` knows;
 * this asks again, and tells the operator.
 *
 *   - AFTER A FAILURE, AND ONLY THEN, the model itself is asked for one word: after half a minute,
 *     then less and less often, at most every five minutes. While everything works not one call
 *     goes out.
 *   - ONE CHECK OF THE SMALL MODEL in the background, after her own start and after the model
 *     server came back, with texts as long as real search results. The first longer text after a
 *     start of the model server hung once until the time limit, and a member waited for it.
 *   - Never beside a member's call: it waits for a quiet moment, and gives way when one begins.
 *   - THE OPERATOR is written to once when it has been away for ten minutes and once when it is
 *     back, by the way they chose for approvals. What was said is kept over a restart.
 *
 *   - AFTER A CALL OF HERS the server is asked what it has loaded, once in a minute at most: a model
 *     that does not fit on the card as a whole is shown under Needs you (`card-room.ts`).
 *
 * One look is `tick()`. The clock is given, so a check runs an hour in a moment.
 */

import { log } from '../log.js';
import { status } from '../web/status.js';
import { lookAtTheCard } from './card-room.js';
import {
  askForOneWord,
  GaveWayError,
  failureWords,
  MODEL_FAILURE_WORDS,
  modelHealth,
  SMALL_MODEL,
  type ChosenModels,
  type ModelCall,
  type ModelFailure,
  type ModelHealth,
} from './model-health.js';

const FIRST_AFTER_MS = 30_000;
const AT_MOST_EVERY_MS = 5 * 60_000;
/** Loading a large model takes a while, and a question that gives way hurts nobody. */
const ONE_WORD_MS = 90_000;
const SMALL_CHECK_MS = 30_000;
export const TELL_AFTER_MS = 10 * 60_000;
const TELL_AGAIN_MS = 5 * 60_000;
const LOOK_EVERY_MS = 5_000;

export const OUTAGE_SETTING = 'model_outage';

/** What the operator was told, so that the second message comes also after a restart. */
export interface ToldOutage {
  model: string;
  since: number;
  reason: ModelFailure;
}

export interface ModelWatchDeps {
  chosen: () => ChosenModels & { baseUrl: string };
  /** Asks a model run by somebody else for one word. Null for one of our own server. */
  outside?: (model: string) => (() => Promise<void>) | null;
  small: {
    /** Does anything she does need it? Otherwise it may not even be installed. */
    used: () => boolean;
    /** The texts below, to the small model, as a question of the program's own. */
    ask: (texts: readonly string[], timeoutMs: number) => Promise<unknown>;
  };
  /** Writes to the operator. False when nobody is chosen. Throws when it did not go out. */
  tell: (text: string) => Promise<boolean>;
  stored: { read: () => Promise<ToldOutage | null>; write: (told: ToldOutage | null) => Promise<void> };
  health?: ModelHealth;
  fetchImpl?: ModelCall['fetchImpl'];
}

/** As long as a title and a snippet of a real result, about nothing in particular. */
const CHECK_TEXTS: readonly string[] = [
  'How tides work',
  'The history of the paper boat',
  'Why bridges sing in the wind',
  'A short guide to old tram lines',
  'What a lighthouse keeper did all day',
].map(
  (title) =>
    `${title}. ${'This page explains the subject from the beginning, names the people who worked on it, and lists the places where it can still be seen today. '.repeat(3)}`,
);

/** "10 minutes", "2 hours 5 minutes". */
export function lasted(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const say = (n: number, one: string): string => `${String(n)} ${one}${n === 1 ? '' : 's'}`;
  return [hours > 0 ? say(hours, 'hour') : '', rest > 0 || hours === 0 ? say(rest, 'minute') : ''].filter(Boolean).join(' ');
}

export function awayWords(ms: number, reason: ModelFailure, part = ''): string {
  return (
    `Her language model has not answered for ${lasted(ms)}. ${failureWords(part, reason)} ` +
    'Whoever asks her something is told to try again later. The panel says more under Engine, Telemetry.'
  );
}

export function backWords(ms: number): string {
  return `Her language model answers again. It was away for ${lasted(ms)}.`;
}

interface Turn {
  since: number;
  tries: number;
  nextAt: number;
}

export class ModelWatch {
  private readonly health: ModelHealth;
  private readonly turns = new Map<string, Turn>();
  private smallDue = true;
  private wasAway = false;
  private told: ToldOutage | null = null;
  private tellAt = 0;
  private running = false;

  constructor(private readonly deps: ModelWatchDeps) {
    this.health = deps.health ?? modelHealth;
  }

  /** An outage the operator was told of before a restart is still one until a call says otherwise. */
  async load(): Promise<void> {
    this.told = await this.deps.stored.read();
    if (this.told) this.health.restore(this.told.model, this.told.since, this.told.reason);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const chosen = this.deps.chosen();
      const outage = this.health.away(chosen);
      if (this.wasAway && !outage) this.smallDue = true;
      this.wasAway = outage !== null;
      await this.write(chosen);
      if (chosen.enabled && this.health.quiet()) await this.ask(chosen);
      // No question to a model: what the server has loaded, after a call of hers (CCB-S6-052).
      if (chosen.enabled && !this.deps.outside?.(chosen.routing.replyModel)) {
        const last = [chosen.routing.replyModel, chosen.routing.intentModel].map((m) => this.health.answeredAt(m) ?? 0);
        await lookAtTheCard({ baseUrl: chosen.baseUrl, answeredAt: Math.max(...last) || null, now: this.health.now(), fetchImpl: this.deps.fetchImpl ?? fetch });
      }
    } catch (error) {
      log.warn(`Model watch: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.running = false;
    }
  }

  /** At most one question of our own in one look. */
  private async ask(chosen: ChosenModels & { baseUrl: string }): Promise<void> {
    for (const model of new Set([chosen.routing.replyModel, chosen.routing.intentModel])) {
      if (!this.due(model)) continue;
      const elsewhere = this.deps.outside?.(model) ?? null;
      await this.once(model, elsewhere ?? (() =>
        askForOneWord({
          baseUrl: chosen.baseUrl,
          model,
          timeoutMs: ONE_WORD_MS,
          fetchImpl: this.deps.fetchImpl ?? fetch,
          how: 'own',
          health: this.health,
        })),
      );
      return;
    }
    if (this.health.away(chosen) || !this.deps.small.used()) return;
    if (this.due(SMALL_MODEL)) {
      await this.once(SMALL_MODEL, () => this.deps.small.ask(CHECK_TEXTS, SMALL_CHECK_MS));
      return;
    }
    if (!this.smallDue || this.health.outage(SMALL_MODEL)) return;
    this.smallDue = false;
    try {
      await this.deps.small.ask(CHECK_TEXTS, SMALL_CHECK_MS);
    } catch (error) {
      if (error instanceof GaveWayError) this.smallDue = true;
    }
  }

  private due(part: string): boolean {
    const outage = this.health.outage(part);
    if (!outage) {
      this.turns.delete(part);
      return false;
    }
    let turn = this.turns.get(part);
    if (!turn || turn.since !== outage.since) {
      turn = { since: outage.since, tries: 0, nextAt: outage.since + FIRST_AFTER_MS };
      this.turns.set(part, turn);
    }
    return this.health.now() >= turn.nextAt;
  }

  private async once(part: string, ask: () => Promise<unknown>): Promise<void> {
    try {
      await ask();
    } catch (error) {
      if (error instanceof GaveWayError) return; // Asked again at the next quiet moment.
      const turn = this.turns.get(part);
      if (turn) {
        turn.tries++;
        turn.nextAt = this.health.now() + Math.min(AT_MOST_EVERY_MS, FIRST_AFTER_MS * 2 ** turn.tries);
      }
    }
  }

  /* ── The operator ──────────────────────────────────────────────────────── */

  private async write(chosen: ChosenModels): Promise<void> {
    const now = this.health.now();
    const outage = this.health.away(chosen);
    if (!this.told) {
      if (!outage || now - outage.since < TELL_AFTER_MS || now < this.tellAt) return;
      if (!(await this.tell(awayWords(now - outage.since, outage.reason, outage.part), now))) return;
      await this.keep({ model: outage.part, since: outage.since, reason: outage.reason });
      return;
    }
    if (!chosen.enabled) return this.keep(null); // Switched off by the operator, who knows it.
    if (outage || now < this.tellAt) return;
    // Another model may have been chosen meanwhile. Only an answer says that she has one again.
    const { intentModel, replyModel } = chosen.routing;
    const back = this.health.answeredAt([intentModel, replyModel].includes(this.told.model) ? this.told.model : replyModel);
    if (back === null || back < this.told.since) return;
    if (await this.tell(backWords(back - this.told.since), now)) await this.keep(null);
  }

  private async tell(text: string, now: number): Promise<boolean> {
    try {
      const sent = await this.deps.tell(text);
      this.tellAt = sent ? 0 : now + 60_000;
      return sent;
    } catch (error) {
      this.tellAt = now + TELL_AGAIN_MS;
      status.error(`You could not be told about her language model by message: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  private async keep(told: ToldOutage | null): Promise<void> {
    this.told = told;
    await this.deps.stored.write(told);
  }
}

/** What was stored, or null for anything that is not one. */
export function readTold(value: unknown): ToldOutage | null {
  const v = value as Partial<ToldOutage> | null | undefined;
  return v && typeof v.model === 'string' && typeof v.since === 'number' && Number.isFinite(v.since) && Object.hasOwn(MODEL_FAILURE_WORDS, String(v.reason))
    ? { model: v.model, since: v.since, reason: v.reason as ModelFailure }
    : null;
}

export async function startModelWatch(deps: ModelWatchDeps): Promise<ModelWatch> {
  const watch = new ModelWatch(deps);
  await watch.load();
  setInterval(() => void watch.tick(), LOOK_EVERY_MS).unref();
  return watch;
}
