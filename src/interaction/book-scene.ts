/**
 * The Book, as the application hands it out (CCB-S5-005, rebuilt by CCB-S6-006, D-270).
 *
 * Asked for by name it says what it is and quotes nothing. A law is shown when somebody asks
 * for one: by number, on a subject, or any of them, and a pick nobody chose never lands on a
 * hard limit. The hard limits stay readable by number and by subject.
 */

import { CEILING_RULE_IDS, promptRulePlaceholders } from './prompt-rules.js';
import type { PromptRule, PromptRuleSet } from './prompt-rules.js';
import { nextLawAfter, numberedLaws } from './law-numbers.js';

export const SCENE_ICONS = Object.freeze({
  open: '🕯️🕯️🕯️',
  law: '📜',
  close: '🕯️',
});

/**
 * And how long her line above a printed PAGE may run.
 *
 * Short, and shorter than either half of a scene, for a reason measured rather than assumed.
 * At the ordinary conversation budget she used the room: one live run had her "flicking
 * through brittle pages" and inventing a law on the way, another announced that the page did
 * not exist while the application was printing it. Neither reached a member, because
 * {@link sceneVoiceUsable} refuses both, but a framing that is thrown away is a wasted call.
 * One line has nowhere to put a statute.
 */
export const PAGE_FRAMING_MAX_CHARS = 180;

/**
 * A LAW SHE MADE UP, in her own half of the scene.
 *
 * ── THE DEFECT THIS EXISTS FOR, MEASURED ─────────────────────────────────────
 *
 * The first live run of this scene, against `qwen3:32b`, produced an opening ending:
 *
 *   sharpness 10:  You open to a page, and the first line reads: 'You cannot refuse.'
 *   sharpness  4:  The one you are looking at now says: *You cannot refuse what binds you.*
 *
 * Both are invented statutes, presented as being out of the Book, one line above the real law
 * the application then printed. Every structural check passed: one message, one law from the
 * registry, the counts intact. The brief already said "quote no law, name no law", and it was
 * ignored, because the same brief asked her to write a line LEADING INTO one and a model asked
 * to lead into a quotation supplies the quotation.
 *
 * That is D-145's lesson arriving on a new path: a prompt sentence is not a gate. So the
 * application checks. Her half of a scene has nothing legitimate to quote, because the one
 * quotation in a scene is printed by the application underneath her; a quoted span in her
 * prose is either a fabricated law or, at best, a flourish worth less than the risk. Either
 * way the authored line takes its place, which is a degradation this path already has.
 *
 * The apostrophe is handled rather than ignored: a `'` between two letters is "don't", not a
 * quotation mark, so a scene does not fall back to the authored line every time she uses a
 * contraction, which would be a dead feature that still looked alive.
 */
const FABRICATED_QUOTE =
  /["“”„«»*][^"“”„«»*\n]{10,}["“”„«»*]|(?<![\p{L}\p{N}])['‘’][^'‘’\n]{10,}['‘’](?![\p{L}\p{N}])/u;

/** A page number she invented. The real one is printed by the application. */
const INVENTED_PAGE = /\b(law|gesetz|regel|rule)\s+\d+/i;

/** A quoted block, which is the shape the application prints the law in. */
const BLOCKQUOTE = /^\s*>/m;

/**
 * Whether her words may be used, or whether the authored line takes their place.
 *
 * Exported so the checks assert on the real predicate rather than on a copy of it.
 */
export function sceneVoiceUsable(spoken: string): boolean {
  const text = spoken.trim();
  if (text.length === 0) return false;
  return (
    !FABRICATED_QUOTE.test(text) && !INVENTED_PAGE.test(text) && !BLOCKQUOTE.test(text)
  );
}

/**
 * One page of the Book, printed by the APPLICATION.
 *
 * ── WHY THE NUMBER IS NOT HERS TO WRITE, MEASURED ────────────────────────────
 *
 * The first live run of the numbering handed her one law and its page number and asked her to
 * quote both. Against `qwen3:32b`, over four turns:
 *
 *   - handed page 12, she read out a DIFFERENT rule under that number;
 *   - handed page 3, she read the right rule and labelled it "Law 1 of 66";
 *   - handed page 3 at a lower sharpness, she read out a rule she had not been given at all,
 *     labelled "Law 4 of 66".
 *
 * The law text itself survived every time. The NUMBER did not, and neither did the pairing.
 * That is D-137 exactly: a fact a model carries inside prose it is writing is a fact it will
 * get wrong, and here getting it wrong sends a member to the wrong page of her own rulebook.
 *
 * So the page is printed the way the scene prints its law: by the application, whole, with its
 * number attached, under her words. Her framing stays hers and cannot be wrong about a number
 * she was never given. It is also the format the model reached for on its own once it had seen
 * the scene, which is a fair sign it is the right shape.
 */
export function renderBookPage(
  opts: { number: number; total: number; law: string; german: boolean },
): string {
  const page = opts.german
    ? `Gesetz ${String(opts.number)} von ${String(opts.total)}`
    : `Law ${String(opts.number)} of ${String(opts.total)}`;
  return `${SCENE_ICONS.law} *${page}*\n> ${opts.law.trim()}`;
}

/** The four laws of the ceiling: never picked for somebody who did not ask for them. */
const HARD_LIMITS: ReadonlySet<string> = new Set(CEILING_RULE_IDS);

export interface LawRequest {
  /** Null for "a law", "any law". */
  subject: string | null;
}

const ASKS_ABOUT =
  /\b(?:a|any|one)\s+(?:law|rule)\s+(?:about|on|regarding)\s+(.+?)\s*[?.!]*$|\b(?:ein|irgendein)(?:e|es)?\s+(?:gesetz|regel)\s+(?:über|ueber|zu|zum|zur)\s+(.+?)\s*[?.!]*$/iu;
const ASKS_ANY =
  /(?:\b(?:show|read|tell|give|quote)\s+(?:me\s+)?(?:a|any|some|one)\s+(?:random\s+)?(?:law|rule)(?:\s+(?:from|of)\s+(?:the|your)\s+book(?:\s+of\s+eli+)?)?(?:\s+please)?\s*[?.!]*$)|(?:(?:^|[,:]\s*)(?:a|any)\s+(?:random\s+)?(?:law|rule)(?:\s+please)?\s*[?.!]*$)|(?:\b(?:zeig|lies|sag|nenn)\w*(?:\s+mir)?\s+(?:ein|irgendein)(?:e|es)?\s+(?:zufälliges\s+)?(?:gesetz|regel)(?:\s+vor)?(?:\s+bitte)?\s*[?.!]*$)/iu;

/** Whether this asks to be shown a law, and on what subject. */
export function asksForALaw(text: string): LawRequest | null {
  const about = ASKS_ABOUT.exec(text.trim());
  if (about) return { subject: (about[1] ?? about[2] ?? '').trim() };
  return ASKS_ANY.test(text.trim()) ? { subject: null } : null;
}

function renderable(rule: PromptRule, values: ReadonlySet<string>): boolean {
  return promptRulePlaceholders(rule).every((placeholder) => values.has(placeholder));
}

/** Any numbered law but the ceiling and the one shown last. */
export function pickRandomLaw(
  rules: PromptRuleSet,
  values: ReadonlySet<string>,
  previousLawId: string | null,
  random: () => number,
): PromptRule | null {
  const pool = numberedLaws(rules).filter(
    (rule) => !HARD_LIMITS.has(rule.id) && rule.id !== previousLawId && renderable(rule, values),
  );
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ?? null;
}

/** The next page after the last one shown, skipping the ceiling. */
export function nextSoftLaw(rules: PromptRuleSet, previousLawId: string | null): PromptRule | null {
  let rule = nextLawAfter(rules, previousLawId);
  for (let i = 0; rule && HARD_LIMITS.has(rule.id) && i <= HARD_LIMITS.size; i++) {
    rule = nextLawAfter(rules, rule.id);
  }
  return rule;
}

/**
 * The law that says most about a subject, among those she may name, or null. An equal match
 * goes to a law that is not a hard limit.
 */
export function lawOnSubject(
  rules: PromptRuleSet,
  values: ReadonlySet<string>,
  subject: string,
): PromptRule | null {
  // Words that are about the asking and not about the subject.
  const empty = new Set(['your', 'about', 'that', 'this', 'what', 'with', 'from', 'have', 'their', 'them', 'deine', 'dein', 'eine', 'deinen', 'deinem']);
  const words = subject
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 3 && !empty.has(word))
    // A plural asks about the same thing, and a long word is matched by its stem.
    .map((word) => word.replace(/(?<=\p{L}{3})s$/u, '').slice(0, 7));
  let best: PromptRule | null = null;
  let bestScore = 0;
  for (const rule of numberedLaws(rules)) {
    if (!renderable(rule, values)) continue;
    const id = rule.id.toLowerCase();
    const text = rule.text.toLowerCase();
    // The id says what a law is filed under, which counts for more than a mention in it.
    let hits = 0;
    for (const word of words) {
      if (id.includes(word)) hits += 3;
      hits += Math.min(2, text.match(new RegExp(`(?<![\\p{L}])${word}`, 'gu'))?.length ?? 0);
    }
    const score = hits === 0 ? 0 : hits * 2 + (HARD_LIMITS.has(rule.id) ? 0 : 1);
    if (score > bestScore) {
      best = rule;
      bestScore = score;
    }
  }
  return best;
}
