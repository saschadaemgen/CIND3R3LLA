/**
 * The rule registry (CCB-S4-039, D-144): the laws she is given, as data.
 *
 * ── WHY THIS FILE IS PURE, AND WHY THE TEXT IS NOT IN IT ─────────────────────
 *
 * Every sentence the model is told used to be a string literal in `personality.ts` or
 * `ollama-reply.ts`. They now live in one table, seeded by `migrations/035_prompt_rules.sql`,
 * which is the ONLY authored copy. This file holds the model and the assembler and no rule
 * text at all: not a constant, not a default, not a fallback. A fallback would be a second
 * source, and a second source drifts, which is the failure the whole briefing exists to end.
 *
 * So it takes the records as an argument, exactly as `personality.ts` takes the dials. No
 * database, no transport, no configuration; the assembled prompt is a pure function of a
 * record set, a context and a bag of values, which is what lets `verify:prompt-identity`
 * assert on it against a baseline captured before the move.
 *
 * ── WHAT HAPPENS WHEN THE REGISTRY IS NOT THERE ──────────────────────────────
 *
 * {@link assemblePrompt} throws. It does not quietly emit a shorter prompt, because a
 * shorter prompt is one with the safety ceiling missing and no sign that anything is wrong.
 * The throw lands in the reply path's existing catch, is logged, is counted as an AI
 * fallback in the admin telemetry, and the member gets the deterministic reply somebody
 * wrote. A missing rulebook must degrade into "she does not word this one" rather than into
 * "she words it with no rules".
 */

import { alwaysAlong, type Occasion } from './occasions.js';
import type { AiReplyMode } from './ollama-reply.js';

export const PROMPT_RULE_TIERS = ['constitutional', 'standard', 'bot'] as const;
export type PromptRuleTier = (typeof PROMPT_RULE_TIERS)[number];

/**
 * Where a rule applies.
 *
 * `dialled` and `command` are lane GROUPS rather than modes, and they are what the code
 * actually branches on: `conversation`, `retort` and `searching` carry her voice, `free` and
 * `locked` rephrase a decision the application already made. Naming the group is more
 * honest than repeating a rule in three single-mode lanes and hoping the three stay equal.
 *
 * `dial-axis` is not in the stream at all. Its rows are a template rendered once per axis to
 * produce the {@link DIAL_AXES_PLACEHOLDER} block; see {@link renderPromptRule}.
 */
export const PROMPT_RULE_LANES = [
  'all',
  'dialled',
  'command',
  'conversation',
  'retort',
  'searching',
  'free',
  'locked',
  'dial-axis',
] as const;
export type PromptRuleLane = (typeof PROMPT_RULE_LANES)[number];

/**
 * The situations a rule can be conditional on.
 *
 * A FIXED VOCABULARY, and that is a product decision rather than a shortcut. Two rules
 * already exist in two variants today (the do-not-invent fence differs on whether she has an
 * origin, D-138; the person-name guard differs on whether she has a name, D-134), so
 * conditions were needed on day one. A free expression language would be a new source of
 * error the operator could type into a form, in the one place where a mistake silently
 * changes what the model is told. These are exactly the branches the code already has, and
 * adding one is a change here and a migration, together.
 */
export const PROMPT_RULE_CONDITIONS = [
  'always',
  'has-personality',
  'has-no-personality',
  'has-character',
  'has-personality-no-character',
  'has-origin',
  'has-no-origin',
  'has-name',
  'has-no-name',
  'has-label',
  'has-archive-url',
  'has-project-url',
  'has-model',
  'has-given-facts-with-origin',
  'has-given-facts-without-origin',
  'has-nicknames',
  'has-clock',
  // CCB-S5-044: the music library's facts are in this prompt for this bot.
  'has-music',
  // CCB-S5-046: this bot HOLDS web search, as opposed to having results already.
  'has-web-search',
  'has-web-results',
  'has-no-web-results',
  'has-knowledge',
  'has-history',
  'has-no-history',
  'has-nameable-rules',
  'has-withheld-rules',
  'has-rule-overview',
  'has-more-in-area',
  'has-invocation-record',
  'has-law-page',
  // CCB-S6-024: where she runs, as the operator stated it, or the fact that he did not.
  'has-run-facts',
  'has-no-run-facts',
  // CCB-S6-024: the list of what is switched on for this bot is in this prompt.
  'has-abilities',
  // CCB-S6-041: the message this one replies to is attached; the program worked the answer out.
  'has-replied-to',
  'has-counted',
  // CCB-S6-050: this bot is heard by a reply or its name only; this message arrived late.
  'goes-by-reply',
  'arrived-late',
  // CCB-S6-052: she is asked about herself, or doubted, and the program hands her the truth.
  'asked-her-life',
  'asked-made-up',
  'asked-what-she-is',
  'asked-her-claim',
  'asked-unknown-name',
  'message-is-an-emoji',
  'asked-disputed',
  'asked-what-happened',
  'never-spoken-of',
  // CCB-S6-070: how she talks, the mood she is in, who speaks, and what this one message allows.
  'has-voice-examples',
  'has-mood',
  'has-mood-wish',
  'mood-changed',
  'knows-who-speaks',
  'wears-a-name',
  'may-react',
  'swore-just-now',
  'somebody-in-trouble',
  'trouble-before',
  'used-lately',
  'picks-a-song',
  // CCB-S6-068: what the operator laid down for what this message is about, and that a contact may stand under it.
  'topic-at-hand',
  'topic-gives-contacts',
  // CCB-S6-074: a name of the operator's list is meant, and there is something written about it.
  'public-name-meant',
  'public-name-told',
] as const;
export type PromptRuleCondition = (typeof PROMPT_RULE_CONDITIONS)[number];

export interface PromptRule {
  /** Stable, and it outlives reordering and rewording. History and checks refer to this. */
  id: string;
  tier: PromptRuleTier;
  lane: PromptRuleLane;
  appliesWhen: PromptRuleCondition;
  /** What a message has to be about for this one to go along (CCB-S6-052). Always, where it is missing. */
  goesAlong?: Occasion;
  /** Global position in the assembled prompt. See the migration for why global. */
  ord: number;
  text: string;
  enabled: boolean;
  /** Absence should be loud. Asserted by `verify:prompt-identity`. */
  critical: boolean;
  /**
   * Whether she may quote this rule to a member who asks (CCB-S4-045, D-148).
   *
   * A rule that EXPLAINS her behaviour to somebody affected by it, against one whose exact
   * wording is a LEVER. Never paraphrased either way: what she says is the rule verbatim or
   * nothing at all.
   */
  nameable: boolean;
  /** Reserved for later targeting (a group, a role). Nothing reads it today. */
  scope: string | null;
  /** Where this text came from in the code, so the move stays auditable. */
  source: string;
}

export type PromptRuleSet = readonly PromptRule[];

/**
 * The four sentences that sit above every dial (D-133).
 *
 * Named by ID rather than by text, which is the point of stable ids: this selects rules, it
 * does not restate them. The console's limit card and the checks that assert the ceiling
 * reaches the model both read the text through here, so neither can describe a boundary the
 * registry does not send.
 */
export const CEILING_RULE_IDS = [
  'ceiling.hard-limit',
  'ceiling.never-explicit',
  'ceiling.never-minors',
  'ceiling.dial-scales-below',
] as const;

/**
 * What is in scope when the rules are selected.
 *
 * Deliberately a set of FACTS rather than the objects they came from, so a condition is a
 * lookup rather than a re-derivation. Two of the derivations are load-bearing and are done
 * by the caller that owns them:
 *
 *   - In the command lanes nothing personal is in scope. The personality, the identity and
 *     the clock are rendered only in the dialled modes (D-133), so a command prompt is built
 *     with every one of these false, and the person-name guard therefore takes its generic
 *     variant exactly as it did before.
 *   - Without a name, no identity fact is in scope. `identityLines` returned nothing at all
 *     without one, so no name meant no label and no addresses either. That is expressed here
 *     rather than as five compound conditions.
 */
export interface PromptRuleContext {
  hasPersonality: boolean;
  hasCharacter: boolean;
  hasOrigin: boolean;
  hasName: boolean;
  hasLabel: boolean;
  hasArchiveUrl: boolean;
  hasProjectUrl: boolean;
  hasModel: boolean;
  hasNicknames: boolean;
  hasClock: boolean;
  hasMusic: boolean;
  /**
   * Whether this bot holds the web-search capability at all (CCB-S5-046, D-232).
   *
   * DISTINCT FROM {@link hasWebResults}, which means results are already in hand: that is the
   * situation AFTER a search, and this is the situation before one was ever asked for. The
   * prompt had no way to say the second, so the conversation lane could not tell her she was
   * able to look something up, and she met every unknown name by apologising for it.
   */
  hasWebSearch: boolean;
  hasWebResults: boolean;
  /** Passages from the operator's documents are attached (CCB-S5-022). */
  hasKnowledge: boolean;
  /** Whether any remembered conversation was supplied (CCB-S4-044). */
  hasHistory: boolean;
  /** Rules were supplied for her to quote (CCB-S4-045). */
  hasNameableRules: boolean;
  /** Some enabled rule is not nameable, so she must say so. */
  hasWithheldRules: boolean;
  /** She is giving the ORIENTATION rather than quoting (CCB-S4-048). */
  hasRuleOverview: boolean;
  /** The follow-up cap bound, so she can say there is more rather than imply there is not. */
  hasMoreInArea: boolean;
  /** The record has something to say about the rules quoted (CCB-S4-050). */
  hasInvocationRecord: boolean;
  /** This answer IS one page of the Book, printed by the application (CCB-S5-005). */
  hasLawPage: boolean;
  /**
   * The operator stated where she runs (CCB-S6-024). The pair exists because "not told"
   * is itself something she must be told: with neither rule in the prompt she answered a
   * visitor out of her origin story, and the answer was false.
   */
  hasRunFacts: boolean;
  /** The caller knows the operator stated nothing. NOT the negation of the above. */
  hasNoRunFacts: boolean;
  /** What is switched on for this bot was supplied (CCB-S6-024). */
  hasAbilities: boolean;
  /** The message the member replied to is in the user message (CCB-S6-041). */
  hasRepliedTo: boolean;
  /** The program worked out what was asked (CCB-S6-041). */
  hasCounted: boolean;
  goesByReply: boolean;
  arrivedLate: boolean;
  /** What of the truth is wanted, read by the program (CCB-S6-052). */
  askedForUnknownName: boolean;
  messageIsAnEmoji: boolean;
  askedDisputed: boolean;
  askedWhatHappened: boolean;
  neverSpokenOf: boolean;
  askedHerLife: boolean;
  askedMadeUp: boolean;
  askedWhatSheIs: boolean;
  askedHerClaim: boolean;
  hasVoiceExamples: boolean;
  hasMood: boolean;
  /** A style in somebody's own words is in the user message (CCB-S6-070). */
  hasMoodWish: boolean;
  moodChanged: boolean;
  knowsWhoSpeaks: boolean;
  wearsAName: boolean;
  mayReact: boolean;
  sworeJustNow: boolean;
  somebodyInTrouble: boolean;
  troubleBefore: boolean;
  topicAtHand: boolean;
  topicGivesContacts: boolean;
  publicNameMeant: boolean;
  publicNameTold: boolean;
  usedLately: boolean;
  picksASong: boolean;
}

/** Nothing configured and nothing supplied. The command lanes' context, plus web results. */
export const NOTHING_IN_SCOPE: Readonly<PromptRuleContext> = Object.freeze({
  hasPersonality: false,
  hasCharacter: false,
  hasOrigin: false,
  hasName: false,
  hasLabel: false,
  hasArchiveUrl: false,
  hasProjectUrl: false,
  hasModel: false,
  hasNicknames: false,
  hasClock: false,
  hasMusic: false,
  hasWebSearch: false,
  hasWebResults: false,
  hasKnowledge: false,
  hasHistory: false,
  hasNameableRules: false,
  hasWithheldRules: false,
  hasRuleOverview: false,
  hasMoreInArea: false,
  hasInvocationRecord: false,
  hasLawPage: false,
  hasRunFacts: false,
  hasNoRunFacts: false,
  hasAbilities: false,
  hasRepliedTo: false,
  hasCounted: false,
  goesByReply: false,
  arrivedLate: false,
  askedForUnknownName: false,
  messageIsAnEmoji: false,
  askedDisputed: false,
  askedWhatHappened: false,
  neverSpokenOf: false,
  askedHerLife: false,
  askedMadeUp: false,
  askedWhatSheIs: false,
  askedHerClaim: false,
  hasVoiceExamples: false,
  hasMood: false,
  hasMoodWish: false,
  moodChanged: false,
  knowsWhoSpeaks: false,
  wearsAName: false,
  mayReact: false,
  sworeJustNow: false,
  somebodyInTrouble: false,
  troubleBefore: false,
  topicAtHand: false,
  topicGivesContacts: false,
  publicNameMeant: false,
  publicNameTold: false,
  usedLately: false,
  picksASong: false,
});

export function conditionHolds(
  condition: PromptRuleCondition,
  context: PromptRuleContext,
): boolean {
  const givenFacts = context.hasLabel || context.hasArchiveUrl || context.hasProjectUrl;

  switch (condition) {
    case 'always':
      return true;
    case 'has-personality':
      return context.hasPersonality;
    case 'has-no-personality':
      return !context.hasPersonality;
    case 'has-character':
      return context.hasPersonality && context.hasCharacter;
    case 'has-personality-no-character':
      return context.hasPersonality && !context.hasCharacter;
    case 'has-origin':
      return context.hasOrigin;
    case 'has-no-origin':
      return !context.hasOrigin;
    case 'has-name':
      return context.hasName;
    case 'has-no-name':
      return !context.hasName;
    case 'has-label':
      return context.hasLabel;
    case 'has-archive-url':
      return context.hasArchiveUrl;
    case 'has-project-url':
      return context.hasProjectUrl;
    case 'has-model':
      return context.hasModel;
    case 'has-given-facts-with-origin':
      return givenFacts && context.hasOrigin;
    case 'has-given-facts-without-origin':
      return givenFacts && !context.hasOrigin;
    case 'has-nicknames':
      return context.hasNicknames;
    case 'has-clock':
      return context.hasClock;
    case 'has-music':
      return context.hasMusic;
    case 'has-web-search':
      return context.hasWebSearch;
    case 'has-web-results':
      return context.hasWebResults;
    // The other half of the pair (CCB-S5-028). It exists because one sentence, "you have
    // taken no action and looked nothing up", was true in every conversation and FALSE in
    // every lookup, and shipped in both. See migration 054.
    case 'has-no-web-results':
      return !context.hasWebResults;
    case 'has-knowledge':
      return context.hasKnowledge;
    case 'has-history':
      return context.hasHistory;
    case 'has-no-history':
      return !context.hasHistory;
    case 'has-nameable-rules':
      return context.hasNameableRules;
    case 'has-withheld-rules':
      // EITHER SHAPE OF THE DISCLOSURE, not just the quoting one (CCB-S4-048). This read
      // `hasNameableRules && hasWithheldRules`, which was right when quoting was the only
      // way she answered a question about her rules: no quoted set meant she was not
      // discussing them at all. The overview quotes nothing BY DESIGN, so that conjunction
      // silently dropped every withholding rule from the one answer that most needs them,
      // and she would have described her whole rulebook without ever saying part of it is
      // kept back. CCB-S4-046 is not optional and it is not conditional on quoting.
      return (context.hasNameableRules || context.hasRuleOverview) && context.hasWithheldRules;
    case 'has-rule-overview':
      return context.hasRuleOverview;
    case 'has-invocation-record':
      // Only alongside quoted rules: a record about nothing is nothing.
      return context.hasNameableRules && context.hasInvocationRecord;
    case 'has-more-in-area':
      // Only ever with rules actually quoted: "there are more in that area" alongside
      // nothing quoted would be describing a remainder of nothing.
      return context.hasNameableRules && context.hasMoreInArea;
    case 'has-run-facts':
      return context.hasRunFacts;
    case 'has-no-run-facts':
      return context.hasNoRunFacts;
    case 'has-abilities':
      return context.hasAbilities;
    case 'has-replied-to':
      return context.hasRepliedTo;
    case 'has-counted':
      return context.hasCounted;
    case 'goes-by-reply':
      return context.goesByReply;
    case 'arrived-late':
      return context.arrivedLate;
    case 'never-spoken-of':
      return context.neverSpokenOf;
    case 'asked-disputed':
      return context.askedDisputed;
    case 'asked-what-happened':
      return context.askedWhatHappened;
    case 'message-is-an-emoji':
      return context.messageIsAnEmoji;
    case 'asked-unknown-name':
      return context.askedForUnknownName;
    case 'asked-her-life':
      return context.askedHerLife;
    case 'asked-made-up':
      return context.askedMadeUp;
    case 'asked-what-she-is':
      return context.askedWhatSheIs;
    case 'asked-her-claim':
      return context.askedHerClaim;
    case 'has-voice-examples':
      return context.hasVoiceExamples;
    case 'has-mood':
      return context.hasMood;
    case 'has-mood-wish':
      return context.hasMoodWish;
    case 'mood-changed':
      return context.moodChanged;
    case 'knows-who-speaks':
      return context.knowsWhoSpeaks;
    case 'wears-a-name':
      return context.wearsAName;
    case 'may-react':
      return context.mayReact;
    case 'swore-just-now':
      return context.sworeJustNow;
    case 'somebody-in-trouble':
      return context.somebodyInTrouble;
    case 'topic-at-hand':
      return context.topicAtHand;
    case 'topic-gives-contacts':
      return context.topicGivesContacts;
    case 'public-name-meant':
      return context.publicNameMeant;
    case 'public-name-told':
      return context.publicNameTold;
    case 'trouble-before':
      return context.troubleBefore;
    case 'used-lately':
      return context.usedLately;
    case 'picks-a-song':
      return context.picksASong;
    case 'has-law-page':
      // Stands ALONE, unlike every other disclosure condition. A page answer hands her no
      // rules to quote by design (see migration 048): the page is printed under her words, so
      // conditioning this on `hasNameableRules` would switch it off in the one case it exists
      // for.
      return context.hasLawPage;
  }
}

/**
 * The lanes a mode draws from, outermost first.
 *
 * The order here is documentation, not precedence: selection sorts by `ord` across all of
 * them, because the dialled voice is emitted BETWEEN two everywhere-rules and the lanes have
 * to interleave.
 */
export function lanesForMode(mode: AiReplyMode): PromptRuleLane[] {
  switch (mode) {
    case 'conversation':
      return ['all', 'dialled', 'conversation'];
    case 'retort':
      return ['all', 'dialled', 'retort'];
    case 'searching':
      return ['all', 'dialled', 'searching'];
    case 'free':
      return ['all', 'command', 'free'];
    case 'locked':
      return ['all', 'command', 'locked'];
  }
}

/**
 * The enabled rules of these lanes whose condition holds, in prompt order.
 *
 * Ties on `ord` break on `id` so the output is a function of the record set alone. Two rules
 * that can be selected together never share an `ord` in the seed, but a console that lets an
 * operator type a number will eventually produce a collision, and a prompt whose line order
 * depends on the order the database happened to return rows is not something a byte-identity
 * check could ever hold down.
 */
export function selectPromptRules(
  rules: PromptRuleSet,
  lanes: readonly PromptRuleLane[],
  context: PromptRuleContext,
  /** What the message is about. Null or missing: nobody can tell, and every law goes along. */
  occasions: ReadonlySet<Occasion> | null = null,
): PromptRule[] {
  const wanted = new Set(lanes);
  const fits = (rule: PromptRule): boolean =>
    occasions === null || rule.goesAlong === undefined || occasions.has(rule.goesAlong) || alwaysAlong(rule.id);
  return rules
    .filter(
      (rule) =>
        rule.enabled && wanted.has(rule.lane) && conditionHolds(rule.appliesWhen, context) && fits(rule),
    )
    .sort((a, b) => a.ord - b.ord || a.id.localeCompare(b.id));
}

/**
 * The placeholder grammar.
 *
 * DOUBLE braces on purpose. The single-brace `{name}` grammar already means something else
 * in this product (the persona templates in the interaction settings), and the reply path
 * REJECTS model output containing one, treating it as a template layer that failed to fill.
 * Two grammars that look alike is how a token gets filled by the wrong layer.
 */
const PLACEHOLDER = /\{\{(\w+)\}\}/g;

/** The block the per-axis template renders into. Held here so both sides agree on it. */
export const DIAL_AXES_PLACEHOLDER = 'dialAxes';

export type PromptRuleValues = Readonly<Record<string, string>>;

/**
 * One rule, with its placeholders filled.
 *
 * An unfilled placeholder THROWS rather than rendering as an empty string or as a literal
 * `{{name}}`. Both of those reach the model: one silently deletes a fact she was supposed to
 * be given, the other hands her a token she may well echo into the chat. Neither is a
 * failure anybody would notice from the outside, which is exactly why it is loud here.
 */
/**
 * The placeholders a rule needs before it can be rendered.
 *
 * Exists because {@link renderPromptRule} THROWS on a missing one, which is right for the
 * prompt stream (a rule is only ever selected when its condition holds, and the condition is
 * what guarantees the value) and wrong for anything that selects rules some other way. The
 * recital selects by chapter, so it has to be able to ASK rather than to try and catch.
 */
export function promptRulePlaceholders(rule: PromptRule): string[] {
  return [...new Set([...rule.text.matchAll(PLACEHOLDER)].map((m) => m[1] as string))];
}

export function renderPromptRule(rule: PromptRule, values: PromptRuleValues): string {
  return rule.text.replace(PLACEHOLDER, (_match, key: string) => {
    const value = values[key];
    if (value === undefined) {
      throw new Error(
        `Prompt rule ${rule.id} needs a value for {{${key}}} and none was supplied.`,
      );
    }
    return value;
  });
}

/**
 * The assembled prompt lines, one entry per selected rule.
 *
 * A rule whose value spans several lines (her origin, the dial block) is ONE entry
 * containing newlines. Every caller joins with a newline before doing anything else, so the
 * text is identical either way; keeping one entry per rule means an entry can still be
 * traced back to the record that produced it.
 */
export function assemblePrompt(
  rules: PromptRuleSet,
  lanes: readonly PromptRuleLane[],
  context: PromptRuleContext,
  values: PromptRuleValues,
  occasions: ReadonlySet<Occasion> | null = null,
): string[] {
  return assembleLaws(rules, lanes, context, values, occasions).map((law) => law.text);
}

/** The same with the law each text belongs to. */
export function assembleLaws(
  rules: PromptRuleSet,
  lanes: readonly PromptRuleLane[],
  context: PromptRuleContext,
  values: PromptRuleValues,
  occasions: ReadonlySet<Occasion> | null = null,
): { rule: PromptRule; text: string }[] {
  if (rules.length === 0) {
    throw new Error(
      'The prompt rule registry is empty. Nothing is sent to the model without its rules.',
    );
  }
  return selectPromptRules(rules, lanes, context, occasions).map((rule) => ({ rule, text: renderPromptRule(rule, values) }));
}

/** The ceiling sentences, in order. Throws if the registry has lost one. */
export function ceilingRuleTexts(rules: PromptRuleSet): string[] {
  return CEILING_RULE_IDS.map((id) => {
    const rule = rules.find((candidate) => candidate.id === id);
    if (!rule) {
      throw new Error(`The prompt rule registry is missing the safety ceiling rule ${id}.`);
    }
    return rule.text;
  });
}
