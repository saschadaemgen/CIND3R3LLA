/**
 * The Book of Eli (CCB-S4-043, D-146): the laws she runs under, readable and editable.
 * Rebuilt in sections under CCB-S6-035: Character, The Book of Eli (Laws, History, one law,
 * a new law) and Character, What she is told.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────────────
 *
 * CCB-S4-039 moved eighty-two rules out of the source and into a table. Nothing read them
 * but the assembler and nothing could change them but a migration, so the operator still
 * could not see the laws his own bot runs under. That was the complaint that started the
 * whole line of work: he had to ask what had been written into her.
 *
 * ── THE TONE IS PART OF THE SPECIFICATION, AND SO IS ITS LIMIT ───────────────
 *
 * The operator asked for weight here, and it is the right instinct rather than decoration: a
 * book of laws carried through the wasteland is exactly what this holds. What it must never
 * become is a page whose drama gets in the way of finding a law. The laws themselves stay
 * plain, searchable and boringly legible.
 *
 * ── WHAT AN OPERATOR MAY DO, AND WHAT THE PAGE OWES THEM ─────────────────────
 *
 * He may weaken her from here. He may disable the ceiling. It is his system and the page
 * does not forbid it. What the page owes him is that it can never happen by accident or in
 * silence: constitutional edits need the law's own id typed out, every change is recorded
 * with both sides of it, a disabled critical law is stated loudly at the top of the book,
 * and the same condition turns `verify:prompt-identity` red.
 *
 * ── SHARED, OR ONE BOT'S ─────────────────────────────────────────────────────
 *
 * A law is the deployment's. A standard law can additionally be switched or reworded for one
 * bot. Those are two forms posting to two routes, and on the page they are two kinds of
 * section: one says "All bots", the other names the one bot it touches. They are never one
 * form, because one form deciding which it meant from the shape of its body is how an edit
 * intended for one bot reaches all of them.
 *
 * These rules were drafted by an assistant and not authored by the operator. He has said as
 * much. The page treats them as his to revise, and `source` says where each came from.
 */

import type { FastifyInstance } from 'fastify';
import {
  listPromptRules,
  listPromptRuleHistory,
  listRecentPromptRuleChanges,
  rollbackPromptRule,
  shippedPromptRuleText,
  updatePromptRule,
  type PromptRuleChange,
} from '../../db/prompt-rules.js';
import {
  BOOK_MODES,
  bookByLane,
  bookByMode,
  disabledCriticalRules,
  driftedRules,
  withEdit,
  type BookEntry,
  type BookSection,
} from '../../interaction/prompt-book.js';
import type { PromptRule, PromptRuleSet } from '../../interaction/prompt-rules.js';
import { OCCASION_WORDS, alwaysAlong } from '../../interaction/occasions.js';
import {
  conversationVoice,
  type BotIdentity,
  type BotPersonality,
  type MusicPromptFacts,
} from '../../interaction/personality.js';
import { previewMusicFacts } from '../music-facts.js';
import { invalidatePromptRules } from '../../interaction/prompt-rule-service.js';
import { lawPages } from '../../interaction/law-numbers.js';
import {
  clearOverrideRecorded,
  listAllOverrides,
  listOverridesForBot,
  listOverridesForRule,
  setOverrideRecorded,
} from '../../db/prompt-rule-overrides.js';
import {
  applyOverrides,
  canDisablePerBot,
  canOverride,
  describeScopes,
  CONSTITUTIONAL_SCOPE_REASON,
  CRITICAL_OFF_SCOPE_REASON,
  type RuleOverride,
  type RuleScope,
} from '../../interaction/rule-scope.js';
import { resolveSelectedBot } from '../selected-bot.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { previewIdentityFor, previewPersonality } from '../preview-personality.js';
import { herTimeZone } from '../../interaction/her-day.js';
import { addButton, addPage, addScreen, type Adder } from '../panel/add.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import {
  actionForm,
  factList,
  field,
  fmtDate,
  linkButton,
  notice,
  pageHead,
  row,
  section,
  tag,
  textLink,
  truncate,
  symbolFor,
} from './ui.js';
import {
  effectiveMaxChars,
  systemPrompt,
  type AiReplyMode,
  type AiReplyRequest,
} from '../../interaction/ollama-reply.js';
import type { Intent } from '../../interaction/intent.js';
import {
  PROMPT_RULE_CONDITIONS,
  PROMPT_RULE_LANES,
  PROMPT_RULE_TIERS,
  type PromptRuleCondition,
  type PromptRuleLane,
  type PromptRuleTier,
} from '../../interaction/prompt-rules.js';
import { listRecitalChapters } from '../../db/recital-chapters.js';
import {
  chapterForNewRule,
  rejectRuleId,
  ruleFamilies,
} from '../../interaction/rule-overview.js';
import { createPromptRule } from '../../db/prompt-rules.js';
import { failureText } from '../failure.js';

/** Where the Book is read. Forms still post to `/book/...`, where they always posted. */
const BOOK = '/character/book';
const HISTORY = '/character/book/history';
const TOLD = '/character/told';

function lawHref(id: string): string {
  return `${BOOK}/law/${encodeURIComponent(id)}`;
}

function bodyString(body: unknown, key: string): string {
  const value = (body as Record<string, unknown> | null)?.[key];
  return typeof value === 'string' ? value : '';
}

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

/* ── Plain words for the code's own vocabulary ───────────────────────────── */

/**
 * The five kinds of reply the model writes, in words.
 *
 * `AiReplyMode` is the code's name for them and stays the value every form and address
 * carries; these are what the page says.
 */
const KINDS: Record<AiReplyMode, { label: string; what: string }> = {
  conversation: {
    label: 'Conversation',
    what: 'A member talks to her and no command answers. She writes her own words.',
  },
  retort: {
    label: 'Retort to a nickname',
    what: 'Somebody calls her by a nickname. Your retort gives the words and she says them in her voice.',
  },
  searching: {
    label: 'Line before a web search',
    what: 'The short line she says while a lookup is running.',
  },
  free: {
    label: 'Command reply, reworded',
    what: 'A reply the application has already decided, which she may put into her own words.',
  },
  locked: {
    label: 'Command reply, fixed text',
    what: 'She writes a short lead only. The application adds its own text after it, unchanged.',
  },
};

/** Where a law applies, in words. The key is the code's `lane`. */
const PLACES: Record<string, { label: string; what: string }> = {
  all: { label: 'Every reply', what: 'Given to her whatever kind of reply she writes.' },
  dialled: {
    label: 'Replies in her own voice',
    what: 'Conversation, a retort to a nickname and the line before a web search: the replies the dials shape.',
  },
  command: {
    label: 'Command replies',
    what: 'Replies that word a decision the application has already made, reworded or with fixed text.',
  },
  conversation: { label: 'Conversation only', what: 'Free conversation, where she writes her own words.' },
  retort: { label: 'Retort to a nickname only', what: 'Her answer to somebody who calls her by a nickname.' },
  searching: {
    label: 'Line before a web search only',
    what: 'The short line she says while a lookup is running.',
  },
  free: {
    label: 'Command reply, reworded, only',
    what: 'A reply the application decided, which she may put into her own words.',
  },
  locked: {
    label: 'Command reply, fixed text, only',
    what: 'She writes a short lead and the application adds its own text after it.',
  },
  'dial-axis': {
    label: 'Sentences of the dials',
    what: 'Not given as they stand. They are templates, filled in once for each dial of the Personality page.',
  },
};

function placeLabel(lane: string): string {
  return PLACES[lane]?.label ?? lane;
}

/** When a conditional law applies, in words. A value with no entry is shown as it is spelled. */
const WHEN: Partial<Record<PromptRuleCondition, string>> = {
  'never-spoken-of': 'Somebody asks what they told her about a thing nobody spoke of here',
  'asked-disputed': 'The question is whose a territory is, where states claim the same one',
  'asked-what-happened': 'The question is about something documented that a government denies or plays down',
  'message-is-an-emoji': 'The message is an emoji and nothing else',
  'asked-unknown-name': 'Somebody is asked about who wrote nothing she can see',
  'asked-her-life': 'She is asked about a school, a family or a childhood',
  'asked-made-up': 'Somebody wants the truth about what she told of herself',
  'asked-what-she-is': 'She is asked whether she is real',
  'asked-her-claim': 'Somebody doubts what she said',
  always: 'Always',
  'has-personality': 'A personality is set for the bot',
  'has-no-personality': 'No personality is set for the bot',
  'has-character': 'A base character is written',
  'has-personality-no-character': 'A personality is set and no base character is written',
  'has-origin': 'An origin is written',
  'has-no-origin': 'No origin is written',
  'has-name': 'She has a name',
  'has-no-name': 'She has no name',
  'has-label': 'It is set what she is',
  'has-archive-url': 'The address of the archive is set',
  'has-project-url': 'The address of the project is set',
  'has-model': 'The model she runs on is known',
  'has-given-facts-with-origin': 'A fact about her is set and an origin is written',
  'has-given-facts-without-origin': 'A fact about her is set and no origin is written',
  'has-nicknames': 'Nicknames for her are set',
  'has-clock': 'The date and time are given to her',
  'has-music': 'Music is on for the bot',
  'has-web-search': 'Web search is on for the bot',
  'has-web-results': 'Results of a web search come with the question',
  'has-no-web-results': 'No results of a web search come with the question',
  'has-knowledge': 'Passages from your documents come with the question',
  'has-history': 'Earlier chat is given to her',
  'has-no-history': 'No earlier chat is given to her',
  'has-nameable-rules': 'Laws are handed to her to quote',
  'has-withheld-rules': 'She speaks about her laws and some are withheld',
  'has-rule-overview': 'She gives the overview of her laws',
  'has-more-in-area': 'More laws fit the question than she was handed',
  'has-invocation-record': 'The record holds something about the laws she quotes',
  'has-law-page': 'The answer is one page of the Book',
  'has-run-facts': 'It is stated where she runs',
  'has-no-run-facts': 'It is not stated where she runs',
  'has-abilities': 'The list of her abilities is given to her',
  'has-voice-examples': 'Examples of how she talks are written',
  'has-mood': 'She is in a mood',
  'has-mood-wish': 'Somebody wished for a style in their own words',
  'mood-changed': 'Somebody just asked for a mood',
  'knows-who-speaks': 'The group says what role the one who writes has',
  'wears-a-name': 'The one who writes wears the name of somebody else',
  'may-react': 'A reaction can be the whole answer',
  'swore-just-now': 'There was a swear word in her last answer',
  'somebody-in-trouble': 'The one who writes is not well',
  'trouble-before': 'The one who writes was not well a short while ago',
  'topic-at-hand': 'The message is about a topic of the page Limits and help',
  'topic-gives-contacts': 'A help contact may stand under this answer',
  'public-name-meant': 'A name of the page Public names is meant in this message',
  'public-name-told': 'Something is written down about that public name',
  'used-lately': 'Something in her last answers is used up',
  'picks-a-song': 'The choice of a song was left to her',
};

function whenLabel(condition: string): string {
  return WHEN[condition as PromptRuleCondition] ?? condition.replace(/-/g, ' ');
}

/** What a message has to be about for the law to be given to her, in simple words (CCB-S6-052). */
function goesAlongLabel(rule: PromptRule): string {
  return OCCASION_WORDS[alwaysAlong(rule.id) ? 'always' : (rule.goesAlong ?? 'always')];
}

const TIERS: Record<PromptRuleTier, string> = {
  constitutional: 'Constitutional: a boundary, the same for every bot',
  standard: 'Standard',
  bot: 'Bot (a kind kept for later; it behaves like standard)',
};

/** What was done, in words. The key is the history's `action`. */
const DONE: Record<string, string> = {
  create: 'enacted',
  edit: 'reworded',
  enable: 'switched on',
  disable: 'switched off',
  reorder: 'moved',
  visibility: 'quoting changed',
  rollback: 'rolled back',
  override: 'set for one bot',
  revert: 'put back on the shared law',
};

/**
 * The tone, in one place, so it stays consistent and stays out of the law text.
 *
 * The count is DERIVED (D-228): it shipped as the literal "Eighty-two" and sat one line
 * above a counter reading 121, because prose holding a number is prose holding a stale
 * number.
 */
function epigraph(ruleCount: number): string {
  return (
    `${String(ruleCount)} sentences decide what she will and will not do. They are written ` +
    'down, they are hers to be held to, and they are yours to revise. Read before you change one.'
  );
}

function said(query: { saved?: string; error?: string }, savedText: string): SafeHtml {
  if (query.error) return notice('warn', 'Not written', query.error);
  if (query.saved) return notice('ok', savedText);
  return html``;
}

/* ── One law, as it is shown ─────────────────────────────────────────────── */

interface ScopeView {
  scopes: Map<string, RuleScope>;
  botNames: Map<number, string>;
}

/**
 * Whom a law holds for, in one tag (CCB-S5-001).
 *
 * The briefing's requirement in one word: RECOGNISABLE. An operator editing a sentence has
 * to know, before typing, whether he is changing one bot or all of them.
 */
function scopeTag(scope: RuleScope | undefined): SafeHtml | null {
  if (!scope) return null;
  if (scope.kind === 'constitutional') return tag('every bot, always');
  if (scope.kind === 'per-bot') {
    return tag(`differs for ${plural(scope.deviations.length, 'bot', 'bots')}`);
  }
  return tag(`shared by ${plural(scope.sharedBotCount, 'bot', 'bots')}`);
}

/** Which bots deviate and how, named rather than counted. */
function deviationLine(scope: RuleScope | undefined, botNames: Map<number, string>): SafeHtml | null {
  if (!scope || scope.kind !== 'per-bot') return null;
  return html`<span class="rh">
    ${scope.deviations.map((d, i) => {
      const how = [d.off ? 'switched off' : '', d.reworded ? 'reworded' : ''].filter(Boolean).join(' and ');
      return html`${i > 0 ? '. ' : ''}${botNames.get(d.botProfileId) ?? `bot ${String(d.botProfileId)}`}: ${how}`;
    })}.
    ${plural(scope.sharedBotCount, 'other bot reads', 'other bots read')} the shared sentence.
  </span>`;
}

function lawTags(
  entry: BookEntry,
  scope: RuleScope | undefined,
  pageNumber: number | undefined,
): SafeHtml {
  const rule = entry.rule;
  const drifted = entry.shippedText !== undefined && entry.shippedText !== rule.text;
  return html`<span class="law-tags">
    ${entry.position ? html`<span class="mut sm">${String(entry.position)}.</span>` : null}
    ${
      // THE PAGE NUMBER A MEMBER SEES (CCB-S5-005). The same computation the chat uses, so
      // the operator and the member are looking at the same book. Absent on a withheld law,
      // because a withheld law has no page number: see `law-numbers.ts`.
      pageNumber
        ? html`<span class="tag" title="The number she says to a member: that is law ${String(pageNumber)}."
            >law ${String(pageNumber)}</span
          >`
        : null
    }
    ${rule.tier === 'constitutional' ? tag('constitutional', 'on') : tag(rule.tier)}
    ${rule.critical ? tag('critical') : null}
    ${rule.enabled ? null : tag('switched off', rule.critical ? 'warn' : 'off')}
    ${drifted ? tag('changed from what shipped') : null}
    ${rule.nameable ? tag('she may quote it') : tag('withheld from members', 'off')}
    ${scopeTag(scope)}
  </span>`;
}

/**
 * One law in a list: what it is called, what it says, and the way to change it.
 *
 * A row like any other of the panel (`data-find` is the law's id, `data-hint` its text), so
 * the search in the top bar finds a law by its name or by its words.
 */
function lawRow(
  entry: BookEntry,
  view: ScopeView | undefined,
  pages: ReadonlyMap<string, number> | undefined,
  byKind: boolean,
): SafeHtml {
  const rule = entry.rule;
  const scope = view?.scopes.get(rule.id);
  return html`<div class="rw law" id="law-${rule.id}" data-find="${rule.id}" data-hint="${truncate(rule.text.replace(/\s+/g, ' '), 200)}">
    <div class="rl rl-wide">
      <span class="rn"><code class="law-id">${rule.id}</code></span>
      ${lawTags(entry, scope, pages?.get(rule.id))}
      <span class="law-text">${rule.text}</span>
      ${view ? deviationLine(scope, view.botNames) : null}
      <span class="rh sm">
        ${goesAlongLabel(rule)}. Position ${String(rule.ord)}.${byKind ? ` Applies to: ${placeLabel(rule.lane).toLowerCase()}.` : ''}
        ${entry.conditional ? `Only when: ${whenLabel(rule.appliesWhen).toLowerCase()}.` : ''}
      </span>
    </div>
    <div class="law-go">
      <a class="bt b2 bt-s" href="${lawHref(rule.id)}">Open</a>
      <a class="tb" href="${HISTORY}?rule=${encodeURIComponent(rule.id)}">History</a>
    </div>
  </div>`;
}

/* ── The alarm ───────────────────────────────────────────────────────────── */

/**
 * A disabled critical law, stated where nobody can miss it.
 *
 * NOT a prevention. The briefing is explicit and it is the right call: the operator may do
 * this, nobody may do it unnoticed. So this is loud, it names what the law protected, and
 * it says in the same breath that the verification suite is now red.
 */
function alarm(rules: PromptRuleSet): SafeHtml | null {
  const missing = disabledCriticalRules(rules);
  if (missing.length === 0) return null;

  return notice(
    'warn',
    `${plural(missing.length, 'law is', 'laws are')} switched off that she must not be without`,
    html`These are marked <strong>critical</strong> because their absence should never be quiet. She is running
      without them right now, and <code>npm run verify:prompt-identity</code> fails until they are back or
      somebody decides, deliberately, that they should not be.
      <span class="alarm-laws">
        ${missing.map(
          (rule) => html`<span class="alarm-law">
            <a href="${lawHref(rule.id)}"><code>${rule.id}</code></a>
            <span>${rule.text}</span>
          </span>`,
        )}
      </span>`,
  );
}

/* ── The forms of one law ────────────────────────────────────────────────── */

/**
 * Changing the SHARED law.
 *
 * A CONSTITUTIONAL law needs its own id typed out. That is the same reasoning the arming
 * control uses: a checkbox is one you tick once and then forever, and the id is the one
 * string that cannot be typed by muscle memory because it is different for every law.
 *
 * Text, in force, quoting and position only. The kind of law, where it applies and when are
 * contracts the code that builds her text implements, and no form here sends them.
 *
 * PREVIEW STANDS FIRST among the two buttons on purpose: Enter in a field presses the first
 * submit button of its form, and that must never be the one that writes.
 */
function sharedForm(
  rule: PromptRule,
  csrf: string,
  shippedText: string | undefined,
  scope: RuleScope | undefined,
): SafeHtml {
  const constitutional = rule.tier === 'constitutional';
  const drifted = shippedText !== undefined && shippedText !== rule.text;

  const reach =
    scope && scope.kind !== 'constitutional'
      ? html`This is the SHARED sentence. Saving it changes ${plural(scope.sharedBotCount, 'bot', 'bots')}${scope
            .deviations.length > 0
            ? html`: every bot except the ${String(scope.deviations.length)} that
                ${scope.deviations.length === 1 ? 'has' : 'have'} a version of
                ${scope.deviations.length === 1 ? 'its' : 'their'} own, which
                ${scope.deviations.length === 1 ? 'keeps' : 'keep'} what
                ${scope.deviations.length === 1 ? 'it was' : 'they were'} given`
            : ''}.
          To change it for one bot only, use that bot's section below.`
      : html`This is the one sentence every bot is given. A constitutional law has no version for a single bot.`;

  return section({
    title: 'Change the shared law',
    id: 'shared',
    purpose: reach,
    scope: 'all',
    body: html`<form method="post" action="/book/rule/${rule.id}">
      <input type="hidden" name="_csrf" value="${csrf}" />
      ${constitutional
        ? notice(
            'warn',
            'This is a constitutional law',
            'It is one of the boundaries: what she will not say, what she must not invent, what she may not do with the text of a stranger. Changing it changes what she is permitted to do, not how she sounds. Nothing here stops you. Type the id of the law to say you meant it, and the change is recorded with both sides of it.',
          )
        : null}
      ${row({
        label: 'The sentence she is told',
        id: 'shared-text',
        hint: 'The exact text the model is given. If she may quote the law, it is also the exact text a member is quoted.',
        control: field.area('text', rule.text, {
          rows: 5,
          mono: true,
          ...(shippedText !== undefined ? { def: shippedText, defText: 'the sentence it shipped as, shown below' } : {}),
        }),
      })}
      ${drifted
        ? html`<details class="rw shipped" data-dz>
            <summary class="tb">
              <span>What this law shipped as</span>
              <svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg>
            </summary>
            <div class="dzc">
              <div><pre class="code told-text">${shippedText}</pre></div>
            </div>
          </details>`
        : null}
      ${row({
        label: 'In force',
        id: 'shared-enabled',
        hint: rule.critical
          ? 'Off: the law is left out of everything she is told. This law is critical, so while it is off the Book says so at the top of its page and the check verify:prompt-identity fails.'
          : 'Off: the law is left out of everything she is told, for every bot that has not been given a switch of its own for it.',
        ...(rule.critical && !rule.enabled
          ? { warn: 'This critical law is switched off. She is running without it right now.' }
          : {}),
        control: field.toggle('enabled', rule.enabled, { label: 'In force' }),
      })}
      ${row({
        label: 'She may quote it to a member',
        id: 'shared-nameable',
        hint: 'On: when a member asks about her laws she may be handed this one to quote, and it has a page number. Off: it is withheld from members. She is given it and follows it either way.',
        control: field.toggle('nameable', rule.nameable, { label: 'She may quote it to a member' }),
      })}
      ${row({
        label: 'Position',
        id: 'shared-ord',
        hint: 'Where the sentence stands in what she is told. Laws are given in rising order, and a later one carries more weight.',
        control: field.number('ord', rule.ord),
      })}
      ${constitutional
        ? row({
            label: `Type ${rule.id} to confirm`,
            id: 'shared-confirm',
            hint: 'Needed for Save, not for the preview. Anything else typed here is refused and nothing is written.',
            control: html`<span class="fw"
              ><input
                class="fd font-mono"
                type="text"
                name="confirm"
                autocomplete="off"
                placeholder="${rule.id}"
                aria-label="Type ${rule.id} to confirm"
            /></span>`,
          })
        : null}
      <div class="sa">
        <button type="submit" name="action" value="preview" class="bt b2">Preview what she would be told</button>
        <button type="submit" name="action" value="save" class="bt b1">${symbolFor('Save the shared law')}Save the shared law</button>
        <span class="mut sm">Recorded in the history with both sides of the change.</span>
      </div>
    </form>`,
  });
}

/**
 * Setting one law for one bot (CCB-S5-001).
 *
 * A CONSTITUTIONAL law gets a sentence saying it cannot be done and why, rather than a
 * control that accepts the press and then refuses.
 *
 * One section for each bot, and each names the bot in its heading, in its scope and on its
 * button, because the bot is the whole difference between this form and the one above it.
 */
function perBotSections(
  rule: PromptRule,
  bots: { id: number; displayName: string; enabled: boolean }[],
  overrides: RuleOverride[],
  csrf: string,
): SafeHtml {
  if (!canOverride(rule)) {
    return section({
      title: 'For one bot only',
      id: 'per-bot',
      purpose: 'This law cannot be set for one bot.',
      scope: 'all',
      body: html`<div class="cb"><p>${CONSTITUTIONAL_SCOPE_REASON}</p></div>`,
    });
  }
  if (bots.length === 0) {
    return section({
      title: 'For one bot only',
      id: 'per-bot',
      purpose: 'A standard law can be switched or reworded for a single bot.',
      scope: 'bot',
      body: html`<div class="cb mut">There is no bot yet. <a href="/engine/bot-setup?new=1">Create a bot</a>.</div>`,
    });
  }

  const byBot = new Map(overrides.map((o) => [o.botProfileId, o]));
  const sections = bots.map((bot) => {
    const o = byBot.get(bot.id);
    const deviates = o !== undefined;
    const formId = `bot-form-${String(bot.id)}`;
    return section({
      title: `For ${bot.displayName} only`,
      id: `bot-${String(bot.id)}`,
      purpose: deviates
        ? html`${bot.displayName} has a version of its own of this law. What is saved here touches no other bot and
            not the shared law.`
        : html`${bot.displayName} reads the shared sentence, and follows it when the shared sentence is edited.
            ${canDisablePerBot(rule)
              ? 'Switch the law off for this bot, or give this bot different words.'
              : 'Give this bot different words; the law itself stays in effect for every bot.'}`,
      scope: `Only this bot: ${bot.displayName}`,
      aside: html`${bot.enabled ? null : tag('not running', 'off')}
      ${deviates ? tag('has its own version') : tag('reads the shared law', 'off')}`,
      body: html`<form method="post" action="/book/rule/${rule.id}/bot" id="${formId}">
          <input type="hidden" name="_csrf" value="${csrf}" />
          <input type="hidden" name="botProfileId" value="${String(bot.id)}" />
          ${canDisablePerBot(rule)
            ? row({
                label: 'In effect for this bot',
                id: `bot-${String(bot.id)}-enabled`,
                hint: `Off: ${bot.displayName} is not given this law. Every other bot keeps what it has.`,
                control: field.toggle('enabled', o?.enabled ?? rule.enabled, {
                  label: `In effect for ${bot.displayName}`,
                }),
              })
            : row({
                label: 'Always in effect',
                id: `bot-${String(bot.id)}-enabled`,
                hint: CRITICAL_OFF_SCOPE_REASON,
              })}
          ${row({
            label: 'Its own wording',
            id: `bot-${String(bot.id)}-text`,
            hint: 'Left empty, this bot is given the shared sentence.',
            control: field.area('text', o?.text ?? '', {
              rows: 3,
              mono: true,
              placeholder: rule.text,
              label: `Wording for ${bot.displayName}`,
            }),
          })}
        </form>
        <div class="sa">
          <button type="submit" class="bt b1" form="${formId}">Save for ${bot.displayName} only</button>
          ${deviates
            ? actionForm({
                action: `/book/rule/${rule.id}/bot`,
                csrf,
                label: 'Put this bot back on the shared law',
                fields: { botProfileId: bot.id, action: 'clear' },
              })
            : null}
        </div>`,
    });
  });
  return html`${sections}`;
}

/* ── The preview ─────────────────────────────────────────────────────────── */

/**
 * Which kind of reply actually carries this law.
 *
 * A preview that always showed the conversation VOICE would tell an operator editing an
 * `all`-lane guard that nothing moved, because the voice section is the dialled lane only.
 * That was the first version and it was wrong in exactly the way this page must not be:
 * confidently showing no change where there is one. So the kind is chosen from the law.
 *
 * `dial-axis` maps to conversation because its template rows are rendered into the
 * dial block, which a conversation prompt carries.
 */
function modeFor(rule: PromptRule): AiReplyMode {
  switch (rule.lane) {
    case 'command':
    case 'free':
      return 'free';
    case 'locked':
      return 'locked';
    case 'retort':
      return 'retort';
    case 'searching':
      return 'searching';
    default:
      return 'conversation';
  }
}

/**
 * Whose prompt a preview is of (D-229).
 *
 * Resolved once per request and handed in, rather than reached for inside the view, because
 * the previous version reached for it and got nothing: `currentBotPersonality()` with no bot
 * id answered with the PRIMARY's personality until CCB-S5-019 took that fallback away, and
 * has answered `null` ever since. A parameter cannot rot that way.
 *
 * ── WHY EVERY PER-BOT INPUT LIVES IN ONE VALUE ───────────────────────────────
 *
 * D-220 and D-229 were written on two branches at once and fixed the same defect for two
 * different inputs: the previewed prompt was missing the DJ sheet, and it was missing the
 * dials, the base character and the origin. So everything the selected bot contributes to a
 * previewed prompt is ONE value, resolved in ONE place. Adding a fourth means adding a field
 * here and filling it in `previewBot`, and there is no call site left that could be handed
 * three of the four.
 */
interface PreviewBot {
  /** The bot's display name, or null when the deployment has no bots at all. */
  name: string | null;
  /** Its personality, read from the rows, or null when it has none configured (D-229). */
  personality: BotPersonality | null;
  /** Its DJ sheet, or undefined when the music plugin is off for it (D-220). */
  music: MusicPromptFacts | undefined;
  /**
   * Its EFFECTIVE identity - per-bot wake word and nicknames applied, live model merged
   * (CCB-S5-063).
   */
  identity: BotIdentity;
  /**
   * Its capability catalog (CCB-S5-063): what selects the has-web-search rules, which no
   * previewed prompt used to carry.
   */
  capabilities: readonly Intent[];
  /** The zone her day is counted in (CCB-S6-070). */
  timeZone: string;
}

/**
 * One kind of reply's whole text, for one rule set and one bot.
 *
 * THE REPLY PATH'S OWN FUNCTION, not a second assembly that agrees with it today:
 * `systemPrompt` is what `generateOllamaReply` calls, so a text shown here is the text sent.
 * The bound is the TRANSPORT'S for this kind of reply (CCB-S5-063), not the conversation
 * budget for every kind.
 */
function assembleFor(rules: PromptRuleSet, mode: AiReplyMode, bot: PreviewBot): string {
  try {
    const request: AiReplyRequest = {
      kind: 'preview',
      lang: 'en',
      memberMessage: '',
      deterministicDraft: '',
      mode,
      rules,
      personality: bot.personality,
      identity: bot.identity,
      // Hers, which is what the engine passes at reply time.
      now: {
        at: new Date(),
        timeZone: bot.timeZone,
      },
      // The DJ sheet rides like the clock (D-218), read for the bot the operator has
      // selected. Undefined when the plugin is off, which is also the truth.
      music: bot.music,
      capabilities: bot.capabilities,
    };
    return systemPrompt(request, effectiveMaxChars(request));
  } catch (error) {
    return `(could not assemble: ${failureText('assembling a prompt', error)})`;
  }
}

/**
 * The text as it WOULD be, beside what it is now.
 *
 * ── THE CLAIM AN EARLIER COMMENT HERE MADE, AND WHY IT WAS FALSE ─────────────
 *
 * It said "the personality and the identity are the live ones" for seven months while the
 * personality was `null` on every render: the dial block, the base character and the origin
 * were absent from every previewed prompt. The function was the reply path's; the arguments
 * were not. Left legible per D-191.
 */
function previewSection(
  current: PromptRuleSet,
  proposed: PromptRuleSet,
  rule: PromptRule,
  bot: PreviewBot,
): SafeHtml {
  const mode = modeFor(rule);
  const before = assembleFor(current, mode, bot);
  const after = assembleFor(proposed, mode, bot);

  return section({
    title: 'What she would be told',
    id: 'preview',
    purpose: html`The whole text of a reply of the kind "${KINDS[mode].label}", with your change applied and nothing
      saved. That is the kind this law reaches; the same change shows in every other kind that is given this law.
      It is built by the same code that builds a real reply, here with every law that can go along.`,
    // WHOSE TEXT, SAID OUT LOUD (D-229). The laws are the deployment's; the voice around
    // them is one bot's, so a preview has to pick one, and an unlabelled one misleads.
    scope: bot.name === null ? 'No bot' : `Previewed for this bot: ${bot.name}`,
    body: html`${bot.name === null
        ? html`<div class="cb mut">
            No bot is set up, so this carries no character and no dials: her original voice, under the fixed limit.
          </div>`
        : html`<div class="cb mut">
            The laws hold for all bots. The voice around them is one bot's, so this preview is of
            <strong>${bot.name}</strong>, the bot chosen in the top bar, with its own dials, base character and
            origin${bot.music ? ', and the music library it can reach' : ''}.
          </div>`}
      ${before === after
        ? notice('warn', 'Nothing moved', 'This change alters no sentence of this text.')
        : null}
      <div class="cmp">
        <div>
          <h3 class="cmp-h">Now</h3>
          <pre class="code told-text">${before}</pre>
        </div>
        <div>
          <h3 class="cmp-h">With ${rule.id} changed</h3>
          <pre class="code told-text">${after}</pre>
        </div>
      </div>`,
  });
}

/* ── The lists ───────────────────────────────────────────────────────────── */

/**
 * One group of laws: its name, how many it holds, and the laws themselves behind it.
 *
 * CLOSED until asked for. With every group open the Book was one list of every law, twenty
 * thousand pixels of it, which is the thing a page of this panel may not be. A group arrives
 * open when it is the only one, or when a search has narrowed it to what was looked for. A
 * law inside a closed group still has its own address: the panel opens whatever a #fragment
 * leads into, and so does the browser by itself with no script.
 */
function lawGroup(
  block: BookSection,
  byKind: boolean,
  open: boolean,
  view: ScopeView | undefined,
  pages: ReadonlyMap<string, number> | undefined,
): SafeHtml {
  const name = byKind
    ? `Given in: ${KINDS[block.key as AiReplyMode]?.label ?? block.title}`
    : placeLabel(block.key);
  const what = byKind
    ? 'Every law a reply of this kind can be given, in the order it is given. A law that applies only in some situation says when.'
    : (PLACES[block.key]?.what ?? block.note);
  const off = block.entries.filter((entry) => !entry.rule.enabled).length;
  return html`<details class="lawgrp${open ? ' on' : ''}" data-dz id="laws-${block.key}"${open ? raw(' open') : ''}>
    <summary class="rw">
      <div class="rl rl-wide">
        <span class="rn">${name}</span>
        <span class="rh">${what}</span>
      </div>
      <span class="lawgrp-n">
        ${plural(block.entries.length, 'law', 'laws')}${off > 0
          ? html`, <span class="adv-c">${String(off)} switched off</span>`
          : ''}
      </span>
      <svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg>
    </summary>
    <div class="dzc">
      <div>${block.entries.map((entry) => lawRow(entry, view, pages, byKind))}</div>
    </div>
  </details>`;
}

/** The ways to read the Book: every law once, or what one kind of reply is given. */
function viewChoice(view: string, query: string): SafeHtml {
  const href = (v: string): string => `${BOOK}?view=${v}${query ? `&q=${encodeURIComponent(query)}` : ''}`;
  const choice = (v: string, label: string): SafeHtml =>
    html`<a href="${href(v)}" ${view === v ? raw('aria-current="true"') : ''}
      >${label}</a
    >`;
  return html`<div class="rw" id="book-view">
    <div class="rl">
      <span class="rn">Show</span>
      <span class="rh"
        >Every law once, grouped by where it applies. Or only what one kind of reply is given, in the order it is
        given.</span
      >
    </div>
    <div class="rc rc-free pb-pick book-pick">
      ${choice('lanes', 'Every law')} ${BOOK_MODES.map((m) => choice(m, KINDS[m].label))}
    </div>
  </div>`;
}

/* ── The change list ─────────────────────────────────────────────────────── */

function changeList(
  changes: PromptRuleChange[],
  csrf: string,
  showRule: boolean,
  botNames: Map<number, string>,
  nothing = 'Nothing has been changed. Every sentence still says exactly what it shipped as.',
): SafeHtml {
  if (changes.length === 0) {
    return html`<div class="cb mut">${nothing}</div>`;
  }

  return html`${changes.map((change) => {
    // Which of the two spaces this row is in, said on the row itself. An override row
    // that looked exactly like a shared one is how a per-bot undo rewrote the shared
    // law (CCB-S5-062): the button below acts on what this tag names, and only that.
    const botName =
      change.scope === 'override'
        ? (botNames.get(change.botProfileId) ?? `bot ${String(change.botProfileId)}`)
        : null;
    return html`<div class="cb chg-item">
      <div class="chg-head">
        ${tag(DONE[change.action] ?? change.action, change.action === 'rollback' ? 'on' : 'plain')}
        ${botName === null ? tag('the shared law') : tag(`${botName} only`, 'on')}
        ${showRule ? html`<a href="${lawHref(change.ruleId)}"><code class="law-id">${change.ruleId}</code></a>` : null}
        <span class="mut">${change.actor}</span>
        <span class="mut sm chg-when">${fmtDate(change.changedAt)}</span>
      </div>
      ${change.oldText !== change.newText
        ? html`<div class="cmp cmp-in">
            <div>
              <h3 class="cmp-h">Was</h3>
              <pre class="code told-text">${change.oldText}</pre>
            </div>
            <div>
              <h3 class="cmp-h">Now</h3>
              <pre class="code told-text">${change.newText}</pre>
            </div>
          </div>`
        : null}
      ${change.oldEnabled !== change.newEnabled
        ? html`<p>${change.newEnabled ? 'Switched on.' : 'Switched off.'}</p>`
        : null}
      ${change.oldOrd !== change.newOrd
        ? html`<p>Moved from position ${String(change.oldOrd)} to ${String(change.newOrd)}.</p>`
        : null}
      ${change.oldNameable !== change.newNameable
        ? html`<p>${change.newNameable ? 'She may quote it to a member since.' : 'Withheld from members since.'}</p>`
        : null}
      <div class="chg-act">
        ${actionForm({
          action: '/book/rollback',
          csrf,
          label: botName === null ? 'Put the shared law back to "Was"' : `Put ${botName}'s version back to "Was"`,
          fields: { change: change.id },
          small: true,
        })}
        <span class="mut sm">
          ${botName === null
            ? 'Reaches every bot that has no version of its own.'
            : `Touches ${botName} alone; the shared law stays as it is.`}
        </span>
      </div>
    </div>`;
  })}`;
}

/* ── Registration ────────────────────────────────────────────────────────── */

export function registerBookOfEli(app: FastifyInstance, ctx: ViewContext): void {
  /**
   * Every law's scope, and the bots it is measured against (CCB-S5-001).
   *
   * Read together, because a scope is meaningless without the bot count: "shared" has to
   * say how many, and "per bot" has to name which.
   */
  const readScopes = async (
    rules: PromptRuleSet,
  ): Promise<{
    view: ScopeView;
    bots: { id: number; displayName: string; enabled: boolean }[];
  }> => {
    const profiles = await listBotOnboardingProfiles(ctx.db);
    const bots = profiles.map((p) => ({
      id: p.id,
      displayName: p.displayName,
      enabled: p.enabled,
    }));
    const overrides = await listAllOverrides(ctx.db);
    return {
      view: {
        scopes: describeScopes(rules, overrides, bots.length),
        botNames: new Map(bots.map((b) => [b.id, b.displayName])),
      },
      bots,
    };
  };

  /**
   * The bot a preview is of, and everything it contributes to the prompt (D-220, D-229).
   *
   * The top bar's STANDING selection, never `?bot=`: a preview arrives as a form POST with
   * no query string of its own, so the session is the only thing that can say which bot the
   * operator is working on. Same resolver as every other settings page (CCB-S5-011).
   *
   * Both reads go to THE ROWS rather than to a cache, and for one reason: this page is
   * loaded by hand and both caches answer a miss by returning nothing and refreshing in the
   * background, so a first request after a boot would preview a prompt missing whichever
   * half had not landed yet.
   */
  const previewBot = async (sessionBot: number | null): Promise<PreviewBot> => {
    const profiles = await listBotOnboardingProfiles(ctx.db);
    const selection = resolveSelectedBot(profiles, undefined, sessionBot);
    return {
      name: selection.selectedName,
      personality: await previewPersonality(ctx.db, selection.selectedId),
      music: await previewMusicFacts(ctx, selection.selectedId),
      identity: await previewIdentityFor(ctx.db, ctx.interaction.get(), selection.selectedId),
      timeZone: herTimeZone(ctx.interaction.get()),
      capabilities: ctx.plugins.capabilitiesFor(selection.selectedId ?? undefined),
    };
  };

  /**
   * Enacting a law (CCB-S4-051, D-153).
   *
   * Every field is ASKED FOR rather than defaulted, because each one is a decision the
   * operator would otherwise discover later: an id he cannot change, a place that decides
   * which replies are given it, a position that decides how much weight it carries against
   * the model's trained habits. So none of them is under an "Advanced" here.
   */
  const lawAdder = (csrf: string, q: Record<string, string | undefined>, rules: PromptRuleSet, chapters: Awaited<ReturnType<typeof listRecitalChapters>>): Adder => {
    const families = ruleFamilies(chapters);
    const highest = rules.reduce((n, r) => Math.max(n, r.ord), 0);
    // What the form was holding when a preview or a refusal sent the operator back to it.
    const held = {
      lane: (PROMPT_RULE_LANES as readonly string[]).includes(q['lane'] ?? '') ? (q['lane'] as string) : PROMPT_RULE_LANES[0],
      appliesWhen: (PROMPT_RULE_CONDITIONS as readonly string[]).includes(q['appliesWhen'] ?? '')
        ? (q['appliesWhen'] as string)
        : 'always',
      tier: (PROMPT_RULE_TIERS as readonly string[]).includes(q['tier'] ?? '') ? (q['tier'] as string) : 'standard',
      ord: Number.isSafeInteger(Number.parseInt(q['ord'] ?? '', 10)) ? Number.parseInt(q['ord'] ?? '', 10) : highest + 1,
      nameable: q['nameable'] === '1',
      critical: q['critical'] === '1',
      enabled: q['enabled'] !== '0',
    };
    return {
      id: 'new',
      label: 'Add a law',
      lead: 'Written into the Book and into what she is told. Preview it first: that shows the text she would be given, and writes nothing.',
      page: 'character:book',
      at: BOOK,
      own: `${BOOK}/new`,
      action: '/book/new',
      csrf,
      save: 'Enact it for all bots',
      done: 'Written to the Book',
      wide: true,
      body: html`          ${section({
          title: 'What it says',
          id: 'says',
          purpose: 'One instruction, in the second person, as she will read it.',
          scope: 'all',
          rows: [
            row({
              label: 'The law',
              id: 'new-text',
              hint: 'The exact text she is given and, if she may quote it, the exact text a member is quoted.',
              control: field.area('text', q['text'] ?? '', { rows: 5, mono: true }),
            }),
          ],
        })}
        ${section({
          title: 'What it is called',
          id: 'called',
          purpose: 'The id is permanent. It outlives every rewording and every move, and the history refers to it.',
          scope: 'all',
          rows: [
            row({
              label: 'Id',
              id: 'new-id',
              hint: html`Lowercase, with dots. The part before the first dot is the family, and the family decides
                which chapter of the Recital reads this law out. A law in no family would be in what she is told
                and readable by nobody who asks about that part of the Book, so it is refused. Families in use:
                ${families.map((f: string) => html`<code>${f}</code> `)}`,
              control: field.text('id', q['id'] ?? '', { placeholder: 'ceiling.no-slurs', mono: true }),
            }),
          ],
        })}
        ${section({
          title: 'Where and when it applies',
          id: 'applies',
          purpose: 'Which replies are given this law, in which situation, and where it stands among the others.',
          scope: 'all',
          rows: [
            row({
              label: 'Applies to',
              id: 'new-lane',
              hint: 'The kind of reply that is given this law. "Every reply" is every text she writes; "Replies in her own voice" are conversation, a retort and the line before a search; the rest name one kind.',
              control: field.select(
                'lane',
                held.lane,
                PROMPT_RULE_LANES.map((l: string) => [l, placeLabel(l)] as const),
              ),
            }),
            row({
              label: 'Applies when',
              id: 'new-applies-when',
              hint: 'From a fixed list, never free text: the code that builds her text knows exactly these situations. "Always" unless the law only makes sense in one of them.',
              control: field.select(
                'appliesWhen',
                held.appliesWhen,
                PROMPT_RULE_CONDITIONS.map((c: string) => [c, whenLabel(c)] as const),
              ),
            }),
            row({
              label: 'Position',
              id: 'new-ord',
              hint: html`<strong>Later carries more weight.</strong> She is given the laws in rising order, and a law
                meant to overrule what the model does by habit has to stand near the end. The highest position in
                use is ${String(highest)}, so ${String(highest + 1)} puts this law last.`,
              control: field.number('ord', held.ord),
            }),
          ],
        })}
        ${section({
          title: 'What kind of law',
          id: 'kind',
          purpose: 'How hard it is to change later, whether she may quote it, and whether its absence is an alarm.',
          scope: 'all',
          rows: [
            row({
              label: 'Kind',
              id: 'new-tier',
              hint: 'Standard, unless this is a boundary no setting may relax. A constitutional law holds for every bot the same, and enacting one is as weighty as changing one: it asks for the id to be typed again below.',
              control: field.select(
                'tier',
                held.tier,
                PROMPT_RULE_TIERS.map((t) => [t, TIERS[t]] as const),
              ),
            }),
            row({
              label: 'She may quote it to a member',
              id: 'new-nameable',
              hint: 'On, if the law explains her behaviour to somebody affected by it. Off, if its exact wording would be a lever. Off is how it starts, because a law nobody decided about should not be quotable.',
              control: field.toggle('nameable', held.nameable, { label: 'She may quote it to a member' }),
            }),
            row({
              label: 'Critical',
              id: 'new-critical',
              hint: 'On: its absence is loud. Switching it off later is said at the top of the Book, the check verify:prompt-identity fails, and it cannot be switched off for one bot. For anything her safety rests on.',
              control: field.toggle('critical', held.critical, { label: 'Critical' }),
            }),
            row({
              label: 'In force from now',
              id: 'new-enabled',
              hint: 'Off: the law is written into the Book and she is not given it until it is switched on.',
              control: field.toggle('enabled', held.enabled, { label: 'In force from now' }),
            }),
          ],
        })}
        ${section({
          title: 'Before it is written',
          id: 'enact',
          purpose: 'Preview first: it shows the text she would be given, and writes nothing.',
          scope: 'all',
          rows: [
            row({
              label: 'Type the id again, for a constitutional law only',
              id: 'new-confirm',
              hint: 'Left empty for any other kind. A constitutional law is enacted only when this is exactly its id.',
              control: html`<span class="fw"
                ><input
                  class="fd font-mono"
                  type="text"
                  name="confirm"
                  autocomplete="off"
                  aria-label="Type the id again, for a constitutional law only"
              /></span>`,
            }),
          ],
          })}`,
      buttons: html`<button type="submit" name="action" value="save" class="bt b1 solid">Enact it for all bots</button>
        <button type="submit" name="action" value="preview" class="bt b2" data-plain>Preview what she would be told</button>`,
    };
  };

  /** The same as a page of its own: without a script, and where a preview leads back to. */
  app.get<{ Querystring: Record<string, string> }>(`${BOOK}/new`, async (req, reply) => {
    const adder = lawAdder(req.session?.csrfToken ?? '', req.query, await listPromptRules(ctx.db), await listRecitalChapters(ctx.db));
    reply.type('text/html');
    return page({
      title: 'Add a law | The Book of Eli',
      active: 'character:book',
      csrfToken: req.session?.csrfToken ?? '',
      body: addPage(adder, req.query['error']),
    });
  });

  /** The Book: read it, search it, and go to one law. */
  app.get<{ Querystring: { view?: string; q?: string; saved?: string; error?: string } }>(
    BOOK,
    async (req, reply) => {
      const csrf = req.session?.csrfToken ?? '';
      const rules = await listPromptRules(ctx.db);
      const shipped = await shippedPromptRuleText(ctx.db);
      const requested = req.query.view ?? 'lanes';
      const byKind = requested !== 'lanes' && (BOOK_MODES as readonly string[]).includes(requested);
      const view = byKind ? requested : 'lanes';
      const query = req.query.q ?? '';
      const drifted = driftedRules(rules, shipped);
      const adder = lawAdder(csrf, {}, rules, await listRecitalChapters(ctx.db));

      const blocks = byKind
        ? [bookByMode(rules, view as AiReplyMode, shipped, query)]
        : bookByLane(rules, shipped, query);

      const shown = blocks.reduce((n, s) => n + s.entries.length, 0);
      const { view: scopeView, bots } = await readScopes(rules);
      const pages = lawPages(rules);
      const deviatingLaws = [...scopeView.scopes.values()].filter(
        (s) => s.deviations.length > 0,
      ).length;
      const count = (n: number, note: string): SafeHtml =>
        html`<strong>${String(n)}</strong> <span class="mut">${note}</span>`;
      reply.type('text/html');

      const about = section({
        title: 'What the Book holds',
        id: 'about',
        purpose: epigraph(rules.length),
        scope: 'all',
        body: html`${factList([
          ['Laws', count(rules.length, 'Every bot is given these, each where it applies.')],
          [
            'Constitutional',
            count(
              rules.filter((r) => r.tier === 'constitutional').length,
              `Boundaries. They bind ${bots.length === 1 ? 'the one bot' : `all ${String(bots.length)} bots`} the same, cannot be set for one bot, and change only with their id typed out.`,
            ),
          ],
          [
            'Set differently for a bot',
            count(
              deviatingLaws,
              'Standard laws that one bot has switched or reworded, on the page of that law. Each one says so in the list below.',
            ),
          ],
          ['Switched off', count(rules.filter((r) => !r.enabled).length, 'Left out of everything she is told.')],
          ['Changed from what shipped', count(drifted.length, 'Their text is no longer the one they came with.')],
          [
            'She may quote',
            count(
              rules.filter((r) => r.nameable).length,
              'A member who asks about her laws may be quoted these.',
            ),
          ],
          [
            'Withheld from members',
            count(
              rules.filter((r) => !r.nameable).length,
              'She is given them and follows them, and does not quote them.',
            ),
          ],
          [
            'With a page number',
            count(
              pages.size,
              'The number she says when a member asks for "law 12". It is the position of the law among those she may quote, sorted by id: rewording or moving a law never changes it, adding, removing or withholding one does. A withheld law has no number, so nobody can read its subject off its neighbours.',
            ),
          ],
        ])}`,
      });

      const find = section({
        title: 'Find a law',
        id: 'find',
        purpose:
          'Read every law once, grouped by where it applies, or only what one kind of reply is given. What one bot is given in full, with its own character and dials, is on "What she is told".',
        scope: 'all',
        aside: textLink(TOLD, 'What she is told'),
        body: html`${viewChoice(view, query)}
          <div class="rw" id="book-search">
            <div class="rl">
              <span class="rn">Search</span>
              <span class="rh"
                >By the id of a law or by words of its text. The words it is stored under match too: its kind
                (constitutional, standard), where it applies (retort, searching) and when (has-music).
                Showing ${String(shown)} of ${String(rules.length)}.</span
              >
            </div>
            <form method="get" action="${BOOK}" class="rc rc-free book-search" role="search">
              <input type="hidden" name="view" value="${view}" />
              <span class="fw"
                ><input class="fd" type="search" name="q" value="${query}" aria-label="Search the laws" placeholder="minor, ceiling., origin"
              /></span>
              <button type="submit" class="bt b2">${symbolFor('Search')}Search</button>
              ${query ? html`<a class="tb" href="${BOOK}?view=${view}">Clear</a>` : null}
            </form>
          </div>`,
      });

      const open = query !== '' || blocks.length === 1;
      const laws = section({
        title: byKind ? 'The laws of this kind of reply' : 'The laws',
        id: 'laws',
        purpose: byKind
          ? 'What a reply of this kind is given, in order. The sentences of the dials and her origin are filled into these laws; "What she is told" shows the result.'
          : query
            ? `The laws that match "${query}", grouped by where they apply.`
            : 'Every law once, grouped by where it applies. Open a group to read its laws, and a law to change it.',
        scope: 'all',
        aside: html`<span class="mut sm">${String(shown)} of ${String(rules.length)}</span>`,
        body:
          shown === 0
            ? html`<div class="cb mut">No law matches "${query}". <a href="${BOOK}?view=${view}">Show all</a>.</div>`
            : html`${blocks.map((block) => lawGroup(block, byKind, open, scopeView, pages))}`,
      });

      return page({
        title: 'The Book of Eli',
        active: 'character:book',
        csrfToken: csrf,
        body: html`
          ${pageHead('character:book', { tab: 'laws', add: addButton(adder) })}
          ${said(req.query, 'Written to the Book, and recorded in the history.')} ${alarm(rules)} ${about} ${find}
          ${laws}${addScreen(adder)}
        `,
      });
    },
  );

  app.post<{ Body: Record<string, unknown> }>('/book/new', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const actor = req.session?.username ?? 'unknown';
    const rules = await listPromptRules(ctx.db);
    const chapters = await listRecitalChapters(ctx.db);

    const id = bodyString(req.body, 'id').trim();
    const text = bodyString(req.body, 'text').replace(/\r\n/g, '\n').trim();
    const tier = bodyString(req.body, 'tier') as PromptRuleTier;
    const lane = bodyString(req.body, 'lane') as PromptRuleLane;
    const appliesWhen = bodyString(req.body, 'appliesWhen') as PromptRuleCondition;
    const ord = Number.parseInt(bodyString(req.body, 'ord'), 10);

    // Back to the form, holding everything that was in it. It used to carry the id and the
    // text only, so a refusal or "back from the preview" quietly put the place, the
    // situation and the kind back to their first choices.
    const back = (message: string): string =>
      `${BOOK}/new?` +
      Object.entries({
        error: message,
        id,
        text,
        lane: bodyString(req.body, 'lane'),
        appliesWhen: bodyString(req.body, 'appliesWhen'),
        tier: bodyString(req.body, 'tier'),
        ord: bodyString(req.body, 'ord'),
        nameable: 'nameable' in req.body ? '1' : '0',
        critical: 'critical' in req.body ? '1' : '0',
        enabled: 'enabled' in req.body ? '1' : '0',
      })
        .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
        .join('&');

    const idProblem = rejectRuleId(chapters, id);
    if (idProblem) return reply.redirect(back(idProblem));
    if (!text) return reply.redirect(back('A law with no text is not a law.'));
    if (!Number.isSafeInteger(ord)) return reply.redirect(back('Position must be a whole number.'));
    if (!(PROMPT_RULE_TIERS as readonly string[]).includes(tier)) {
      return reply.redirect(back('Unknown tier.'));
    }
    if (!(PROMPT_RULE_LANES as readonly string[]).includes(lane)) {
      return reply.redirect(back('Unknown lane.'));
    }
    if (!(PROMPT_RULE_CONDITIONS as readonly string[]).includes(appliesWhen)) {
      return reply.redirect(back('Unknown condition.'));
    }

    const proposed: PromptRule = {
      id,
      tier,
      lane,
      appliesWhen,
      ord,
      text,
      enabled: 'enabled' in req.body,
      critical: 'critical' in req.body,
      nameable: 'nameable' in req.body,
      scope: null,
      source: `the console (${actor})`,
    };

    // THE PREVIEW, before anything is written. The same question the edit path answers: what
    // would she actually be told?
    if (bodyString(req.body, 'action') === 'preview') {
      // Everything this preview needs from the selected bot, resolved once (D-220 + D-229).
      // The top bar's STANDING selection, never `?bot=`, because a preview arrives as a form
      // POST with no query of its own.
      const bot = await previewBot(req.session?.selectedBotProfileId ?? null);
      reply.type('text/html');
      return page({
        title: `Preview ${id} | The Book of Eli`,
        active: 'character:book',
        csrfToken: csrf,
        body: html`
          ${pageHead('character:book', {
            title: 'Before it is enacted',
            purpose: `What she would be told with "${id}" in the Book.`,
            back: { href: back(''), label: 'Add a law' },
          })}
          ${notice(
            'plain',
            'Nothing has been written',
            html`This law would land in the chapter
              <strong>${chapterForNewRule(chapters, id)?.titleEn ?? 'none'}</strong>, at position ${String(ord)}, as
              one of ${String(rules.length + 1)} laws.`,
            linkButton(back(''), 'Back to the form'),
          )}
          ${previewSection(rules, [...rules, proposed], proposed, bot)}
        `,
      });
    }

    if (tier === 'constitutional' && bodyString(req.body, 'confirm').trim() !== id) {
      return reply.redirect(
        back(`That is a constitutional law. Type its id exactly (${id}) to enact it.`),
      );
    }

    try {
      await createPromptRule(ctx.db, proposed, actor);
    } catch (err) {
      return reply.redirect(back(failureText('writing a law', err)));
    }
    invalidatePromptRules();
    // Back to the Book, where it stands among the others. Its group opens for it.
    return reply.redirect(`${BOOK}?saved=1#law-${encodeURIComponent(id)}`);
  });

  /** One law: what it says, the two ways to change it, and its history beneath. */
  app.get<{ Params: { id: string }; Querystring: { error?: string; saved?: string } }>(
    `${BOOK}/law/:id`,
    async (req, reply) => {
      const csrf = req.session?.csrfToken ?? '';
      const rules = await listPromptRules(ctx.db);
      const shipped = await shippedPromptRuleText(ctx.db);
      const rule = rules.find((r) => r.id === req.params.id);
      reply.type('text/html');

      if (!rule) {
        return page({
          title: 'The Book of Eli',
          active: 'character:book',
          csrfToken: csrf,
          body: html`${pageHead('character:book', {
              title: 'No such law',
              purpose: 'The Book holds no law of that name.',
              back: { href: BOOK, label: 'The Book of Eli' },
            })}
            <div class="cb">
              Nothing in the Book has the id <code>${req.params.id}</code>.
              <a href="${BOOK}">Back to the Book</a>.
            </div>`,
        });
      }

      const history = await listPromptRuleHistory(ctx.db, rule.id, 20);
      const { view: scopeView, bots } = await readScopes(rules);
      const ruleOverrides = await listOverridesForRule(ctx.db, rule.id);
      const shippedText = shipped.get(rule.id);
      const entry: BookEntry = {
        rule,
        conditional: rule.appliesWhen !== 'always',
        ...(shippedText !== undefined ? { shippedText } : {}),
      };
      const scope = scopeView.scopes.get(rule.id);
      const pageNumber = lawPages(rules).get(rule.id);

      const law = section({
        title: 'The law',
        id: 'law',
        purpose:
          'What every bot is given, unless a bot has a version of its own. The kind of law, where it applies and when are fixed: the code that builds her text relies on them, and nothing on this page changes them.',
        scope: 'all',
        body: html`<div class="cb">
            ${lawTags(entry, scope, pageNumber)}
            <p class="law-text law-text-lead">${rule.text}</p>
            ${deviationLine(scope, scopeView.botNames)}
          </div>
          ${factList([
            ['Kind', TIERS[rule.tier] ?? rule.tier],
            ['Applies to', html`${placeLabel(rule.lane)}. <span class="mut">${PLACES[rule.lane]?.what ?? ''}</span>`],
            ['Goes along', goesAlongLabel(rule)],
            ['Needs', whenLabel(rule.appliesWhen)],
            ['Position', String(rule.ord)],
            [
              'Page number',
              pageNumber
                ? `Law ${String(pageNumber)}. This is the number she says to a member.`
                : 'None. A law that is withheld from members has no number.',
            ],
            ['Written by', html`<code>${rule.source}</code>`],
          ])}`,
      });

      return page({
        title: `${rule.id} | The Book of Eli`,
        active: 'character:book',
        csrfToken: csrf,
        body: html`
          ${pageHead('character:book', {
            title: rule.id,
            purpose: 'One law: what it says, whom it holds for, and everything that has been done to it.',
            back: { href: BOOK, label: 'The Book of Eli' },
          })}
          ${said(req.query, 'Written to the Book, and recorded in the history.')} ${law}
          ${sharedForm(rule, csrf, shippedText, scope)} ${perBotSections(rule, bots, ruleOverrides, csrf)}
          ${section({
            title: 'History of this law',
            id: 'history',
            purpose:
              'The last twenty changes, to the shared law and to any one bot, with both sides of each. Putting one back is recorded as a change of its own.',
            scope: 'Each change says: the shared law, or one bot',
            aside: textLink(`${HISTORY}?rule=${encodeURIComponent(rule.id)}`, 'All of its history'),
            body: changeList(
              history,
              csrf,
              false,
              new Map(bots.map((b) => [b.id, b.displayName])),
              'Nothing has been done to this law. It says exactly what it shipped as.',
            ),
          })}
        `,
      });
    },
  );

  /**
   * Save or preview one law.
   *
   * Preview and save are the SAME route and the same parsed body, so what the preview
   * rendered is what a save would write. Two routes would be two chances to disagree.
   */
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/book/rule/:id',
    async (req, reply) => {
      const csrf = req.session?.csrfToken ?? '';
      const ruleId = req.params.id;
      const rules = await listPromptRules(ctx.db);
      const rule = rules.find((r) => r.id === ruleId);

      if (!rule) {
        return reply.redirect(`${BOOK}?error=` + encodeURIComponent('No such rule.'));
      }

      const edit = {
        text: bodyString(req.body, 'text').replace(/\r\n/g, '\n').trim(),
        enabled: bodyString(req.body, 'enabled') !== '',
        ord: Number.parseInt(bodyString(req.body, 'ord'), 10),
        nameable: bodyString(req.body, 'nameable') !== '',
      };

      if (!edit.text) {
        return reply.redirect(
          `${lawHref(ruleId)}?error=` +
            encodeURIComponent('A rule with no text is not a rule. Disable it instead.'),
        );
      }
      if (!Number.isSafeInteger(edit.ord)) {
        return reply.redirect(
          `${lawHref(ruleId)}?error=` + encodeURIComponent('Order must be a whole number.'),
        );
      }

      const proposed = withEdit(rules, ruleId, edit);

      if (bodyString(req.body, 'action') === 'preview') {
        // Everything this preview needs from the selected bot, resolved once (D-220 + D-229).
        const bot = await previewBot(req.session?.selectedBotProfileId ?? null);
        reply.type('text/html');
        return page({
          title: `Preview ${ruleId} | The Book of Eli`,
          active: 'character:book',
          csrfToken: csrf,
          body: html`
            ${pageHead('character:book', {
              title: 'Before you write it',
              purpose: 'What this change would do to the text she is given. Nothing has been saved.',
              back: { href: lawHref(ruleId), label: ruleId },
            })}
            ${previewSection(rules, proposed, rule, bot)}
            ${section({
              title: 'Write it',
              id: 'write',
              purpose:
                'Saves exactly what was previewed, to the shared law. It is recorded in the history with both sides of the change.',
              scope: 'all',
              body: html`<form method="post" action="/book/rule/${ruleId}">
                <input type="hidden" name="_csrf" value="${csrf}" />
                <input type="hidden" name="text" value="${edit.text}" />
                ${edit.enabled ? html`<input type="hidden" name="enabled" value="on" />` : null}
                ${edit.nameable ? html`<input type="hidden" name="nameable" value="on" />` : null}
                <input type="hidden" name="ord" value="${String(edit.ord)}" />
                ${rule.tier === 'constitutional'
                  ? row({
                      label: `Type ${rule.id} to confirm`,
                      id: 'write-confirm',
                      hint: 'This is a constitutional law. Anything else typed here is refused and nothing is written.',
                      control: html`<span class="fw"
                        ><input
                          class="fd font-mono"
                          type="text"
                          name="confirm"
                          autocomplete="off"
                          placeholder="${rule.id}"
                          aria-label="Type ${rule.id} to confirm"
                      /></span>`,
                    })
                  : null}
                <div class="sa">
                  <button type="submit" name="action" value="save" class="bt b1">${symbolFor('Save this change for all bots')}Save this change for all bots</button>
                  <a class="tb" href="${lawHref(ruleId)}">Back to the law without saving</a>
                </div>
              </form>`,
            })}
          `,
        });
      }

      // THE CONFIRMATION. Checked here rather than in the browser, because a check the client
      // performs is a check an operator's next tab does not.
      if (rule.tier === 'constitutional' && bodyString(req.body, 'confirm').trim() !== rule.id) {
        return reply.redirect(
          `${lawHref(ruleId)}?error=` +
            encodeURIComponent(
              `That is a constitutional rule. Type its id exactly (${rule.id}) to change it.`,
            ),
        );
      }

      try {
        const change = await updatePromptRule(
          ctx.db,
          ruleId,
          edit,
          req.session?.username ?? 'unknown',
        );
        // The reply path caches the registry, so without this the operator would save a law
        // and watch the next three replies still follow the old one.
        if (change) invalidatePromptRules();
        return reply.redirect(change ? `${lawHref(ruleId)}?saved=1` : lawHref(ruleId));
      } catch (error) {
        return reply.redirect(
          `${lawHref(ruleId)}?error=` + encodeURIComponent(failureText('changing a law', error)),
        );
      }
    },
  );

  /**
   * Set or clear ONE law for ONE bot (CCB-S5-001).
   *
   * Separate from the shared-law route on purpose. They write different rows, record
   * different actions, and reach different numbers of bots, and one route deciding which
   * of those it meant from the shape of a form body is how an edit intended for one bot
   * reaches all of them.
   */
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/book/rule/:id/bot',
    async (req, reply) => {
      const ruleId = req.params.id;
      const rules = await listPromptRules(ctx.db);
      const rule = rules.find((r) => r.id === ruleId);
      const back = (msg: string, ok = false): string =>
        `${lawHref(ruleId)}?${ok ? 'saved=1' : 'error=' + encodeURIComponent(msg)}`;

      if (!rule) return reply.redirect(`${BOOK}?error=` + encodeURIComponent('No such rule.'));

      // The gate, before anything is written. The database refuses this too; this exists so
      // the operator gets a sentence rather than a constraint violation.
      if (!canOverride(rule)) {
        return reply.redirect(back(CONSTITUTIONAL_SCOPE_REASON));
      }

      const botProfileId = Number.parseInt(bodyString(req.body, 'botProfileId'), 10);
      if (!Number.isSafeInteger(botProfileId) || botProfileId <= 0) {
        return reply.redirect(back('That form did not say which bot it was for.'));
      }

      const shared = {
        sharedText: rule.text,
        sharedEnabled: rule.enabled,
        sharedOrd: rule.ord,
        sharedNameable: rule.nameable,
      };
      const actor = req.session?.username ?? 'operator';

      if (bodyString(req.body, 'action') === 'clear') {
        await clearOverrideRecorded(ctx.db, { botProfileId, ruleId, ...shared }, actor);
        invalidatePromptRules();
        return reply.redirect(back('', true));
      }

      const text = bodyString(req.body, 'text').replace(/\r\n/g, '\n').trim();
      // A critical law offers no per-bot off-switch, so nothing this form can send reads
      // as one: `enabled` stays inherited whatever the body carries, and the database
      // trigger refuses the off-switch for any caller that is not this route
      // (CCB-S5-062). For every other law the checkbox means what it says.
      const enabled: boolean | null = canDisablePerBot(rule)
        ? bodyString(req.body, 'enabled') !== ''
        : null;
      // An empty box means INHERIT rather than an empty rule: a law with no words is not a
      // law, and the placeholder in the form says the shared sentence is what fills it.
      const nextText = text.length === 0 ? null : text;
      // Nothing to store when the bot would read exactly the shared law anyway. Writing a
      // row here would show the bot as deviating on the page while changing nothing.
      if (nextText === null && (enabled === null || enabled === rule.enabled)) {
        await clearOverrideRecorded(ctx.db, { botProfileId, ruleId, ...shared }, actor);
        invalidatePromptRules();
        return reply.redirect(back('', true));
      }

      try {
        await setOverrideRecorded(
          ctx.db,
          { botProfileId, ruleId, enabled, text: nextText, ...shared },
          actor,
        );
      } catch (err) {
        return reply.redirect(back(failureText('changing a law for one bot', err)));
      }
      invalidatePromptRules();
      return reply.redirect(back('', true));
    },
  );

  /**
   * What she is told: her voice, and the whole text of every kind of reply, for one bot.
   *
   * Two pages became this one (CCB-S6-035): the Book's "Assembled Word", and the block the
   * Personality page called "What the model is told".
   */
  app.get<{ Querystring: { bot?: string } }>(TOLD, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const shared = await listPromptRules(ctx.db);

    // ── WHICH BOT THIS SHOWS, SAID OUT LOUD (CCB-S5-001) ───────────────────
    //
    // This page became a lie the moment laws could differ: it assembled the shared registry
    // and the primary's dials and presented the result as "what she is told", when a bot
    // that had reworded a law was being told something else. An unlabelled text is worse
    // than no text. Through the shared resolver since CCB-S5-011, so it opens on the bot
    // the operator is editing everywhere else.
    const profiles = await listBotOnboardingProfiles(ctx.db);
    const selection = resolveSelectedBot(
      profiles,
      req.query.bot,
      req.session?.selectedBotProfileId ?? null,
    );
    const selected = profiles.find((p) => p.id === selection.selectedId);
    const overrides = selected ? await listOverridesForBot(ctx.db, selected.id) : [];
    const rules = applyOverrides(shared, overrides);
    // THE ROWS, NOT THE CACHE (D-229): the reply path's cache answers a miss with `null` and
    // kicks a refresh, so the FIRST load after a boot assembled a text with no character in
    // it and the second one had it.
    const bot: PreviewBot = {
      name: selected?.displayName ?? null,
      personality: await previewPersonality(ctx.db, selected?.id),
      // The SELECTED bot's effective identity and catalog (CCB-S5-063).
      identity: await previewIdentityFor(ctx.db, ctx.interaction.get(), selected?.id),
      timeZone: herTimeZone(ctx.interaction.get()),
      capabilities: ctx.plugins.capabilitiesFor(selected?.id),
      // The DJ sheet, when the music plugin is on for this bot (D-220): the reply path has
      // carried it since D-218, so a text without it was a text nobody receives.
      music: await previewMusicFacts(ctx, selected?.id),
    };
    const botName = selected?.displayName ?? null;
    const deviations = overrides.length;
    const voice = conversationVoice(rules, bot.personality, bot.identity, undefined, bot.music).join('\n');
    reply.type('text/html');

    const whose = section({
      title: 'Whose text this is',
      id: 'whose',
      purpose:
        'Every bot is given the same laws, and its own character, dials and facts around them. So this page is always of one bot: the one named in the top bar.',
      scope: 'bot',
      botName,
      rows: [
        row({
          label: botName ?? 'No bot',
          id: 'whose-bot',
          hint:
            botName === null
              ? 'No bot is set up. What follows is her original voice with no character and no dials.'
              : deviations > 0
                ? `It has ${plural(deviations, 'law', 'laws')} of its own. The rest it shares with every other bot.`
                : 'It reads the shared laws exactly, with none of its own.',
          control: html`${linkButton('/character/personality', 'Personality')} ${textLink(BOOK, 'The Book of Eli')}`,
          free: true,
        }),
      ],
    });

    const voiceSection = section({
      title: 'Her voice',
      id: 'voice',
      purpose: html`The part of a conversation that is hers: the base character, the origin in full with the
        instruction to draw on it and not recite it, and the sentence of every dial, built from what is saved on
        <a href="/character/personality">Personality</a>. Her name, what she is, her addresses and the nicknames she
        refuses come from <a href="/character/voice">Voice and texts</a>, <a href="/character/about">About herself</a>
        and <a href="/conversation/addressing">Addressing</a>.`,
      scope: 'bot',
      botName,
      body: html`<div class="cb notes">
          <p>
            The model she runs on is a fact she is given, not a sentence of her origin. It is read from
            <a href="/engine/models">Models</a> each time, so changing the model changes what she says she runs on,
            with no restart. If no line about a model stands below, no model is loaded and she is told nothing about
            one.
            ${bot.music === undefined
              ? null
              : html`The lines about her music library are counted live from what this bot's
                  <a href="/abilities/music/assignments">playlists</a> reach.`}
          </p>
        </div>
        <div class="cb"><pre class="code told-text" id="voice-text">${voice}</pre></div>`,
    });

    const kinds = section({
      title: 'The whole text, by kind of reply',
      id: 'kinds',
      purpose:
        'Everything she is given for one reply, built by the same code that builds a real reply. Open a kind to read it.',
      scope: 'bot',
      botName,
      body: html`<div class="cb notes">
          <p>
            The Book lists laws; this lists what she is actually given. Where a law applies and when decide whether
            it is in a text at all, so the only way to see what one kind of reply receives is to build it. Her name,
            her origin, the clock and the sentences of the dials are filled in. A law whose blanks cannot be filled
            here is left out, because no law is ever sent half empty. The lines about a music library stand only
            when music is on for this bot, with numbers counted live.
          </p>
          <p>
            A conversation is shown here with every law it can carry. A real message carries only the laws that fit
            it, which is often less than half: what is said about music goes along when somebody speaks of music. The
            Book says for each law when it goes along. The laws that protect somebody go along always.
          </p>
        </div>
        ${BOOK_MODES.map((mode) => {
        const text = assembleFor(rules, mode, bot);
        return html`<details class="told-kind" data-dz>
          <summary class="rw">
            <div class="rl rl-wide">
              <span class="rn">${KINDS[mode].label}</span>
              <span class="rh">${KINDS[mode].what}</span>
            </div>
            <span class="mut sm told-size">${String(text.length)} characters</span>
            <svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg>
          </summary>
          <div class="dzc">
            <div>
              <div class="cb"><pre class="code told-text" id="told-${mode}">${text}</pre></div>
            </div>
          </div>
        </details>`;
      })}`,
    });

    return page({
      title: 'What she is told',
      active: 'character:told',
      csrfToken: csrf,
      botSwitcher: { ...selection, returnTo: TOLD },
      body: html`${pageHead('character:told')}${whose}${voiceSection}${kinds}`,
    });
  });

  /** History: what changed, when, by whom, and the way back. */
  app.get<{ Querystring: { rule?: string; saved?: string; error?: string } }>(
    HISTORY,
    async (req, reply) => {
      const csrf = req.session?.csrfToken ?? '';
      const ruleId = req.query.rule ?? '';
      const changes = ruleId
        ? await listPromptRuleHistory(ctx.db, ruleId, 100)
        : await listRecentPromptRuleChanges(ctx.db, 100);
      // Which bot a per-bot row was for, by name: a rollback button that does not say
      // whose law it puts back is how one bot's undo reached every bot (CCB-S5-062).
      const botNames = new Map(
        (await listBotOnboardingProfiles(ctx.db)).map((p) => [p.id, p.displayName]),
      );
      reply.type('text/html');

      return page({
        title: 'History | The Book of Eli',
        active: 'character:book',
        csrfToken: csrf,
        body: html`
          ${pageHead('character:book', { tab: 'history' })}
          ${said(req.query, 'Put back, and recorded as a change of its own.')}
          ${section({
            title: ruleId ? `Changes to ${ruleId}` : 'Changes',
            id: 'changes',
            purpose:
              'Every change to every law, both sides of it, and who made it. A badly worded law breaks nothing; it wears her down quietly and shows weeks later as her being a little off. This is how the change that did it is found. Putting one back is recorded too, so undoing is as visible as doing.',
            scope: 'Each change says: the shared law, or one bot',
            aside: ruleId
              ? html`${textLink(lawHref(ruleId), 'Open this law')} ${textLink(HISTORY, 'All changes')}`
              : html`<span class="mut sm">The newest ${String(changes.length)}</span>`,
            body: changeList(changes, csrf, true, botNames),
          })}
        `,
      });
    },
  );

  /** Roll one change back. */
  app.post<{ Body: Record<string, unknown> }>('/book/rollback', async (req, reply) => {
    const changeId = Number.parseInt(bodyString(req.body, 'change'), 10);
    if (!Number.isSafeInteger(changeId)) {
      return reply.redirect(`${HISTORY}?error=` + encodeURIComponent('Unknown change.'));
    }
    try {
      const done = await rollbackPromptRule(
        ctx.db,
        changeId,
        req.session?.username ?? 'unknown',
      );
      if (done) invalidatePromptRules();
      return reply.redirect(done ? `${HISTORY}?saved=1` : HISTORY);
    } catch (error) {
      return reply.redirect(`${HISTORY}?error=` + encodeURIComponent(failureText('changing a law', error)));
    }
  });
}
