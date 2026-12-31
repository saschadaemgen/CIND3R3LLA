/**
 * `cinderella_prompt_rules` — the rule registry (CCB-S4-039, D-144).
 *
 * Read-only today, deliberately. The console that edits these is the next briefing, and the
 * move had to be proven inert before anything was allowed to change it.
 */

import { OCCASIONS, type Occasion } from '../interaction/occasions.js';
import type { Queryable } from './pool.js';
import { rollbackOverrideChange } from './prompt-rule-overrides.js';
import {
  PROMPT_RULE_CONDITIONS,
  PROMPT_RULE_LANES,
  PROMPT_RULE_TIERS,
  type PromptRule,
  type PromptRuleCondition,
  type PromptRuleLane,
  type PromptRuleTier,
} from '../interaction/prompt-rules.js';

interface Row {
  id: string;
  tier: string;
  lane: string;
  applies_when: string;
  goes_along: string;
  ord: number;
  rule_text: string;
  enabled: boolean;
  critical: boolean;
  nameable: boolean;
  scope: string | null;
  source: string;
}

/**
 * A column value the code does not understand is a fault, not a value to skip.
 *
 * The table has CHECK constraints on all three of these, so reaching this is either a
 * migration that added a value the code has not learned yet or a write that went round the
 * constraint. Both mean the assembled prompt would silently lose a rule, so it fails here
 * where the operation and the offending value can be named (CCB-S3-023).
 */
function oneOf<T extends string>(
  allowed: readonly T[],
  value: string,
  column: string,
  id: string,
): T {
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new Error(
    `Prompt rule ${id} has an unknown ${column} "${value}". Known values: ${allowed.join(', ')}.`,
  );
}

/**
 * Every rule, ordered.
 *
 * The whole table in one read. It is a few dozen rows that change when an operator edits
 * them, which is to say almost never, and the assembler needs all lanes anyway: a single
 * prompt draws from three of them plus the per-axis template.
 */
export async function listPromptRules(db: Queryable): Promise<PromptRule[]> {
  const { rows } = await db.query<Row>(
    `SELECT id, tier, lane, applies_when, goes_along, ord, rule_text, enabled, critical, nameable, scope, source
       FROM cinderella_prompt_rules
      ORDER BY ord, id`,
  );

  return rows.map((row) => ({
    id: row.id,
    tier: oneOf<PromptRuleTier>(PROMPT_RULE_TIERS, row.tier, 'tier', row.id),
    lane: oneOf<PromptRuleLane>(PROMPT_RULE_LANES, row.lane, 'lane', row.id),
    appliesWhen: oneOf<PromptRuleCondition>(
      PROMPT_RULE_CONDITIONS,
      row.applies_when,
      'condition',
      row.id,
    ),
    goesAlong: oneOf<Occasion>(OCCASIONS, row.goes_along, 'occasion', row.id),
    ord: Number(row.ord),
    text: row.rule_text,
    enabled: row.enabled,
    critical: row.critical,
    nameable: row.nameable,
    scope: row.scope,
    source: row.source,
  }));
}

/* ── The Book of Eli's write path (CCB-S4-043, D-146) ────────────────────── */

/** What an operator may change. Tier, lane and condition are deliberately absent. */
export interface PromptRuleEdit {
  text: string;
  enabled: boolean;
  ord: number;
  /** Whether she may quote it to a member (CCB-S4-045). */
  nameable: boolean;
}

export type PromptRuleAction =
  | 'create'
  | 'edit'
  | 'enable'
  | 'disable'
  | 'reorder'
  | 'visibility'
  | 'rollback';

interface RuleChangeFields {
  id: number;
  ruleId: string;
  changedAt: string;
  actor: string;
  action: PromptRuleAction;
  oldText: string;
  newText: string;
  oldEnabled: boolean;
  newEnabled: boolean;
  oldOrd: number;
  newOrd: number;
  oldNameable: boolean;
  newNameable: boolean;
}

/**
 * A change to the SHARED law, the one every bot inherits.
 */
export interface SharedRuleChange extends RuleChangeFields {
  scope: 'shared';
}

/**
 * A change to ONE bot's deviation from a law.
 *
 * A separate type rather than a nullable field, and that is the whole fix (CCB-S5-062,
 * D-260). The override store's comment had said the bot dimension "matters most at the
 * moment somebody rolls one back", and the rollback path was the one place that never
 * consulted it: it re-applied an override row's before-side to the shared law, so an act
 * on one bot silently rewrote every bot. Two things that look alike, one shared and one
 * per bot, is the same class D-258 met in the id spaces, and it gets the same treatment
 * one level up: a function that restores a shared law cannot be handed a per-bot change,
 * because the compiler refuses before any runtime ever could.
 */
export interface OverrideRuleChange extends RuleChangeFields {
  scope: 'override';
  botProfileId: number;
}

export type PromptRuleChange = SharedRuleChange | OverrideRuleChange;

interface ChangeRow {
  id: string | number;
  rule_id: string;
  bot_profile_id: string | number | null;
  changed_at: string;
  actor: string;
  action: string;
  old_text: string;
  new_text: string;
  old_enabled: boolean;
  new_enabled: boolean;
  old_ord: number;
  new_ord: number;
  old_nameable: boolean;
  new_nameable: boolean;
}

function toChange(row: ChangeRow): PromptRuleChange {
  const fields: RuleChangeFields = {
    id: Number(row.id),
    ruleId: row.rule_id,
    changedAt: new Date(row.changed_at).toISOString(),
    actor: row.actor,
    action: row.action as PromptRuleAction,
    oldText: row.old_text,
    newText: row.new_text,
    oldEnabled: row.old_enabled,
    newEnabled: row.new_enabled,
    oldOrd: Number(row.old_ord),
    newOrd: Number(row.new_ord),
    oldNameable: row.old_nameable,
    newNameable: row.new_nameable,
  };
  return row.bot_profile_id === null
    ? { ...fields, scope: 'shared' }
    : { ...fields, scope: 'override', botProfileId: Number(row.bot_profile_id) };
}

/**
 * Which kind of change this was, from what actually moved.
 *
 * Derived rather than passed in, so the history cannot disagree with the row it describes.
 * A save that changes text AND toggles enabled is an `edit`: the text is the consequential
 * half and labelling it by the checkbox would bury it.
 */
function classify(before: PromptRuleEdit, after: PromptRuleEdit): PromptRuleAction {
  if (before.text !== after.text) return 'edit';
  if (before.enabled !== after.enabled) return after.enabled ? 'enable' : 'disable';
  if (before.nameable !== after.nameable) return 'visibility';
  return 'reorder';
}

/**
 * Apply one edit and record it, or do nothing at all.
 *
 * ── WHY IT IS ONE TRANSACTION AND WHY THAT MATTERS ───────────────────────────
 *
 * The rule and its history row are written together or not at all. A rule that changed with
 * no history row is a change nobody can find later, which is the failure this whole table
 * exists to prevent; a history row for a change that did not happen is worse, because it
 * sends somebody looking for a regression that is not there.
 *
 * Returns null when nothing moved. A no-op save writes no row: the history is what an
 * operator reads to find which edit degraded her, and padding it with saves that changed
 * nothing is how it stops being readable.
 */
export async function updatePromptRule(
  db: Queryable,
  ruleId: string,
  next: PromptRuleEdit,
  actor: string,
  action?: PromptRuleAction,
): Promise<SharedRuleChange | null> {
  const { rows } = await db.query<{
    rule_text: string;
    enabled: boolean;
    ord: number;
    nameable: boolean;
  }>(
    'SELECT rule_text, enabled, ord, nameable FROM cinderella_prompt_rules WHERE id = $1',
    [ruleId],
  );
  const current = rows[0];
  if (!current) throw new Error(`No prompt rule with id "${ruleId}".`);

  const before: PromptRuleEdit = {
    text: current.rule_text,
    enabled: current.enabled,
    ord: Number(current.ord),
    nameable: current.nameable,
  };
  const after: PromptRuleEdit = {
    text: next.text,
    enabled: next.enabled,
    ord: Math.trunc(next.ord),
    nameable: next.nameable,
  };

  if (
    before.text === after.text &&
    before.enabled === after.enabled &&
    before.ord === after.ord &&
    before.nameable === after.nameable
  ) {
    return null;
  }

  // BEGIN/COMMIT on the handle we were given rather than `withTransaction`, which reaches
  // for the global pool: this function is driven by PGlite in the harness and by the real
  // pool in production, and both speak plain SQL. A rule that moved without its history row
  // is the failure this table exists to prevent, so the two writes are one unit.
  await db.query('BEGIN');
  try {
    await db.query(
      `UPDATE cinderella_prompt_rules
          SET rule_text = $2, enabled = $3, ord = $4, nameable = $5, updated_at = now()
        WHERE id = $1`,
      [ruleId, after.text, after.enabled, after.ord, after.nameable],
    );

    const { rows: written } = await db.query<ChangeRow>(
      `INSERT INTO cinderella_prompt_rule_history
         (rule_id, actor, action, old_text, new_text, old_enabled, new_enabled, old_ord, new_ord, old_nameable, new_nameable)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, rule_id, bot_profile_id, changed_at, actor, action,
                 old_text, new_text, old_enabled, new_enabled, old_ord, new_ord, old_nameable, new_nameable`,
      [
        ruleId,
        actor,
        action ?? classify(before, after),
        before.text,
        after.text,
        before.enabled,
        after.enabled,
        before.ord,
        after.ord,
        before.nameable,
        after.nameable,
      ],
    );

    const row = written[0];
    if (!row) {
      throw new Error(`Prompt rule ${ruleId} changed but its history row was not written.`);
    }
    await db.query('COMMIT');
    const change = toChange(row);
    if (change.scope !== 'shared') {
      // Unreachable: this INSERT names no bot. Stated rather than cast, so a schema change
      // that made it reachable would fail here instead of returning the wrong type.
      throw new Error(`Prompt rule ${ruleId}'s shared change was recorded as a per-bot one.`);
    }
    return change;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

/** One rule's changes, newest first. */
export async function listPromptRuleHistory(
  db: Queryable,
  ruleId: string,
  limit = 50,
): Promise<PromptRuleChange[]> {
  const { rows } = await db.query<ChangeRow>(
    `SELECT id, rule_id, bot_profile_id, changed_at, actor, action,
            old_text, new_text, old_enabled, new_enabled, old_ord, new_ord, old_nameable, new_nameable
       FROM cinderella_prompt_rule_history
      WHERE rule_id = $1
      ORDER BY changed_at DESC, id DESC
      LIMIT $2`,
    [ruleId, limit],
  );
  return rows.map(toChange);
}

/** The whole book's changes, newest first. */
export async function listRecentPromptRuleChanges(
  db: Queryable,
  limit = 100,
): Promise<PromptRuleChange[]> {
  const { rows } = await db.query<ChangeRow>(
    `SELECT id, rule_id, bot_profile_id, changed_at, actor, action,
            old_text, new_text, old_enabled, new_enabled, old_ord, new_ord, old_nameable, new_nameable
       FROM cinderella_prompt_rule_history
      ORDER BY changed_at DESC, id DESC
      LIMIT $1`,
    [limit],
  );
  return rows.map(toChange);
}

/**
 * What each edited rule looked like before anybody touched it.
 *
 * The OLDEST history row per rule carries it, which is why no `shipped_text` column exists:
 * D-144 settled that the migration is the only authored copy of a rule, and a second column
 * holding the same sentence would have made that quietly untrue.
 *
 * A rule absent from this map has never been edited. That is the whole drift check.
 *
 * SHARED rows only: a per-bot override records the effective text that bot was reading,
 * and a bot deviating from a law is not the law having been edited. Before the scope
 * filter this happened to coincide (an override row's old side is the shared text of its
 * day), but a coincidence a schema change could break is not what a drift badge should
 * stand on (CCB-S5-062).
 */
export async function shippedPromptRuleText(db: Queryable): Promise<Map<string, string>> {
  const { rows } = await db.query<{ rule_id: string; old_text: string }>(
    `SELECT DISTINCT ON (rule_id) rule_id, old_text
       FROM cinderella_prompt_rule_history
      WHERE bot_profile_id IS NULL
      ORDER BY rule_id, changed_at ASC, id ASC`,
  );
  return new Map(rows.map((row) => [row.rule_id, row.old_text]));
}

/**
 * Put a rule back to the state a history row recorded as its BEFORE.
 *
 * Recorded as a `rollback` rather than as an ordinary edit, so undoing something is exactly
 * as visible in the history as doing it was. It is not a delete: the change being undone
 * stays in the record, because a history an operator can prune is not an audit trail.
 *
 * ── THE DISPATCH IS THE FIX (CCB-S5-062, D-260) ──────────────────────────────
 *
 * A history row is in one of two spaces, and the row itself says which: `bot_profile_id`
 * NULL is a change to the shared law, a bot id is a change to that one bot's deviation.
 * This function used to re-apply EVERY row's before-side to the shared law, so rolling
 * back a per-bot change rewrote the sentence every bot reads. Now the row is read as the
 * union type and each branch takes a writer that only accepts its own kind; handing the
 * per-bot rollback a shared change, or the reverse, does not compile.
 */
export async function rollbackPromptRule(
  db: Queryable,
  changeId: number,
  actor: string,
): Promise<PromptRuleChange | null> {
  const { rows } = await db.query<ChangeRow>(
    `SELECT id, rule_id, bot_profile_id, changed_at, actor, action,
            old_text, new_text, old_enabled, new_enabled, old_ord, new_ord, old_nameable, new_nameable
       FROM cinderella_prompt_rule_history
      WHERE id = $1`,
    [changeId],
  );
  const row = rows[0];
  if (!row) throw new Error(`No prompt rule change with id ${String(changeId)}.`);

  const target = toChange(row);
  switch (target.scope) {
    case 'shared':
      return rollbackSharedChange(db, target, actor);
    case 'override':
      return rollbackOverrideChange(db, target, actor);
  }
}

/** Restore a SHARED change's before-side to the shared law every bot inherits. */
async function rollbackSharedChange(
  db: Queryable,
  target: SharedRuleChange,
  actor: string,
): Promise<SharedRuleChange | null> {
  return updatePromptRule(
    db,
    target.ruleId,
    {
      text: target.oldText,
      enabled: target.oldEnabled,
      ord: target.oldOrd,
      nameable: target.oldNameable,
    },
    actor,
    'rollback',
  );
}

/* ── Enacting a law (CCB-S4-051, D-153) ────────────────────────────────────── */

export interface NewPromptRule {
  id: string;
  tier: PromptRuleTier;
  lane: PromptRuleLane;
  appliesWhen: PromptRuleCondition;
  ord: number;
  text: string;
  enabled: boolean;
  critical: boolean;
  nameable: boolean;
}

export class DuplicateRuleIdError extends Error {}

/**
 * Writes a new law, and its first history row, as one unit.
 *
 * ── WHAT A CREATION ROW HOLDS, AND WHY ───────────────────────────────────────
 *
 * The history stores both sides of every editable field. For a law that did not exist, the old
 * side is empty text and the flags it is being created with.
 *
 * That choice keeps the invariant D-146 rests on: the OLDEST row per rule is what that rule
 * shipped as, which is how the console can mark a law as changed from its original without
 * storing a second copy anywhere. It also means a rollback cannot walk a law back to before it
 * existed, which is right: undoing a creation is disabling the law, and that is a different
 * act with its own record.
 *
 * The duplicate check is a SELECT inside the transaction rather than a caught unique
 * violation, because the operator needs to be told which id is taken, and an error message
 * from a constraint is not that.
 */
export async function createPromptRule(
  db: Queryable,
  rule: NewPromptRule,
  actor: string,
): Promise<PromptRuleChange> {
  await db.query('BEGIN');
  try {
    const { rows: existing } = await db.query<{ id: string }>(
      'SELECT id FROM cinderella_prompt_rules WHERE id = $1',
      [rule.id],
    );
    if (existing.length > 0) {
      throw new DuplicateRuleIdError(
        `A law with the id "${rule.id}" already exists. Ids are permanent, so pick another.`,
      );
    }

    await db.query(
      `INSERT INTO cinderella_prompt_rules
         (id, tier, lane, applies_when, ord, rule_text, enabled, critical, nameable, scope, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, $10)`,
      [
        rule.id,
        rule.tier,
        rule.lane,
        rule.appliesWhen,
        Math.trunc(rule.ord),
        rule.text,
        rule.enabled,
        rule.critical,
        rule.nameable,
        // Where it came from, in the same field every seeded law uses. "The console" is the
        // honest answer and it distinguishes an enacted law from one that shipped.
        `the console (${actor})`,
      ],
    );

    const { rows: written } = await db.query<ChangeRow>(
      `INSERT INTO cinderella_prompt_rule_history
         (rule_id, actor, action, old_text, new_text, old_enabled, new_enabled, old_ord, new_ord, old_nameable, new_nameable)
       VALUES ($1, $2, 'create', '', $3, $4, $4, $5, $5, $6, $6)
       RETURNING id, rule_id, bot_profile_id, changed_at, actor, action,
                 old_text, new_text, old_enabled, new_enabled, old_ord, new_ord, old_nameable, new_nameable`,
      [rule.id, actor, rule.text, rule.enabled, Math.trunc(rule.ord), rule.nameable],
    );

    const row = written[0];
    if (!row) {
      throw new Error(`Law ${rule.id} was written but its history row was not.`);
    }
    await db.query('COMMIT');
    return toChange(row);
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
