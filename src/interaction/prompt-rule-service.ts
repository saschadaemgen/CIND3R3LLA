/**
 * The live rule registry the prompt is assembled from (CCB-S4-039, D-144).
 *
 * Shaped exactly like {@link BotPersonalityService} in `src/profiles/bot-personality.ts`,
 * and for the same three reasons, which are worth restating because they are the reasons
 * this is a cache and not a query.
 *
 * ── WHY IT IS CACHED ─────────────────────────────────────────────────────────
 *
 * The prompt builder is synchronous and sits inside the reply path. Reaching the database
 * from there would put a query between a member's message and her answer, for a set of rows
 * that changes when an operator edits a rule, which is to say almost never.
 *
 * ── WHY IT IS INVALIDATED AND NOT EXPIRED ────────────────────────────────────
 *
 * A TTL would mean an operator changes a rule, talks to her, hears the old one, and cannot
 * tell whether the edit is broken or merely slow. The console that edits rules is the next
 * briefing, and {@link invalidatePromptRules} is the hook it will call. Safe because
 * Cinderella is ONE PROCESS: the console that writes the row and the engine that reads it
 * are the same program.
 *
 * ── WHY A FAILED READ DOES NOT SUBSTITUTE ANYTHING ───────────────────────────
 *
 * It keeps the last known good set, logs, and pushes the fault to the admin dashboard. What
 * it does NOT do is fall back to a built-in copy of the rules, because there isn't one and
 * there must not be one (see `prompt-rules.ts`). With nothing ever loaded, {@link current}
 * returns an empty set, the assembler throws, and every AI-worded reply degrades to the
 * deterministic draft somebody wrote. That is a loud, visible, safe failure: she stops
 * wording replies rather than wording them with no rules.
 */

import type { Queryable } from '../db/pool.js';
import { listPromptRules } from '../db/prompt-rules.js';
import { listOverridesForBot } from '../db/prompt-rule-overrides.js';
import { log } from '../log.js';
import { status } from '../web/status.js';
import type { PromptRule, PromptRuleSet } from './prompt-rules.js';
import { applyOverrides, type RuleOverride } from './rule-scope.js';

export class PromptRuleService {
  private value: PromptRule[] = [];
  /**
   * Each bot's rulebook: the shared laws with that bot's deviations applied
   * (CCB-S5-001).
   *
   * Cached beside the shared set rather than composed per reply, for the reason the whole
   * class exists: the prompt builder is synchronous and sits inside the reply path. The
   * merge itself is cheap; the READ of the deviations is not, and it is the read this
   * avoids repeating.
   */
  private readonly perBot = new Map<number, PromptRule[]>();
  private readonly inFlight = new Map<number, Promise<void>>();
  private loaded = false;
  private refreshing: Promise<void> | null = null;
  /** So a persistent fault reports once per transition rather than once per reply. */
  private reportedFailure = false;

  constructor(private readonly db: Queryable) {}

  /** Read the registry once, at boot. */
  static async load(db: Queryable): Promise<PromptRuleService> {
    const service = new PromptRuleService(db);
    await service.refresh();
    return service;
  }

  /**
   * The current rules, or an empty set before the first load completes.
   *
   * Synchronous by design: this is called from the reply path. An empty set is not treated
   * as "no rules apply" anywhere; the assembler refuses it.
   */
  get(botProfileId?: number): PromptRuleSet {
    if (!this.loaded) void this.kickRefresh();
    if (botProfileId === undefined) return this.value;
    const cached = this.perBot.get(botProfileId);
    if (cached !== undefined) return cached;
    void this.kickRefreshFor(botProfileId);
    // The SHARED laws, not an empty set, while the deviations are still loading. This is
    // the one place where falling back to the shared value is right rather than a
    // masking: the shared set IS the law, a deviation is a departure from it, and a bot
    // briefly reading the law it inherits is a smaller wrong than a bot reading no rules
    // at all - which the assembler would refuse, dropping her to the deterministic reply.
    return this.value;
  }

  /**
   * Read the rules again, shared first and then each bot's. The old rulebooks stay until the
   * new ones arrive (D-266): emptied, a bot's first reply after an edit ran without its own.
   */
  invalidate(): void {
    const ids = [...this.perBot.keys()];
    void this.refresh().then(() => Promise.all(ids.map((id) => this.refreshFor(id))));
  }

  async refresh(): Promise<void> {
    try {
      this.value = await listPromptRules(this.db);
      this.loaded = true;
      this.reportedFailure = false;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.warn(
        `Prompt rules: reading the rule registry failed, keeping the last known set of ` +
          `${this.value.length} rule(s) (${message}).`,
      );
      if (!this.reportedFailure) {
        this.reportedFailure = true;
        status.error(
          this.value.length === 0
            ? `The prompt rule registry could not be read (${message}). Until it can, every ` +
                `AI-worded reply falls back to its deterministic text.`
            : `The prompt rule registry could not be re-read (${message}). She is still ` +
                `answering from the ${this.value.length} rule(s) loaded before the fault.`,
        );
      }
    }
  }

  /**
   * Load one bot's rulebook.
   *
   * A failed read leaves the bot on the SHARED laws and says so. It does NOT invent a
   * deviation and does not silently drop the bot to no rules: the first is a rule nobody
   * wrote, the second stops her wording replies at all.
   */
  async refreshFor(botProfileId: number): Promise<void> {
    try {
      const overrides: RuleOverride[] = await listOverridesForBot(this.db, botProfileId);
      this.perBot.set(botProfileId, applyOverrides(this.value, overrides));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.warn(
        `Prompt rules: reading bot ${botProfileId}'s per-bot laws failed; it is answering ` +
          `from the shared laws (${message}).`,
      );
      status.error(
        `The per-bot laws of bot ${botProfileId} could not be read (${message}). It is ` +
          `answering from the shared laws, so any law set for it alone is not in effect.`,
      );
    }
  }

  private kickRefreshFor(botProfileId: number): Promise<void> {
    let p = this.inFlight.get(botProfileId);
    if (p === undefined) {
      p = this.refreshFor(botProfileId).finally(() => this.inFlight.delete(botProfileId));
      this.inFlight.set(botProfileId, p);
    }
    return p;
  }

  /** One refresh in flight at a time, so a burst of replies cannot stack reads. */
  private kickRefresh(): Promise<void> {
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }
}

/**
 * The process-wide instance, registered by the boot path.
 *
 * Registered rather than passed, for the same reason the personality service is: the admin
 * console is started BEFORE the bot so it can report a bot that failed to start, so its
 * views are built at a moment when there is nothing to hand them.
 */
let active: PromptRuleService | null = null;

export function setPromptRuleService(service: PromptRuleService | null): void {
  active = service;
}

/** Tell the reply path that a rule changed. A no-op with no service registered. */
export function invalidatePromptRules(): void {
  active?.invalidate();
}

/**
 * The getter the interaction engine and the console preview are wired with.
 *
 * Each engine belongs to one bot and passes its own id (CCB-S5-001), so it reads the
 * shared laws with that bot's deviations applied. The no-argument form is the SHARED
 * registry and is what the Book's list page and `verify:prompt-identity` read.
 */
export function currentPromptRules(botProfileId?: number): PromptRuleSet {
  return active?.get(botProfileId) ?? [];
}

/** Warm one bot's rulebook, so its first reply does not race the read. */
export async function warmPromptRules(botProfileId: number): Promise<void> {
  await active?.refreshFor(botProfileId);
}
