/**
 * Private Ollama reply wording.
 *
 * The dialogue engine has already selected the intent, performed any database
 * reads, and decided what may happen. This module can only phrase the finished
 * result. It has no database, consent, tool, or transport capability.
 */

import type { Opening, PromptHistoryLine } from './history.js';
import type { LocalAiConfig } from '../config.js';
import type { FetchLike } from './ollama-resolver.js';
import {
  dialledPromptInputs,
  type MusicPromptFacts,
  replyCharBudget,
  retortCharBudget,
  type BotIdentity,
  type BotPersonality,
  type CurrentTime,
} from './personality.js';
import {
  NOTHING_IN_SCOPE,
  assembleLaws,
  lanesForMode,
  renderPromptRule,
  type PromptRule,
  type PromptRuleContext,
  type PromptRuleSet,
} from './prompt-rules.js';
import { collapseRepeats, endWhole } from './plain-answers.js';
import { aField, fieldOf, withoutMeaningBehind, withoutWhereabouts } from './public-names.js';
import { pulse } from '../live/pulse.js';
import { modelQueue } from './model-queue.js';
import { askModel } from './model-health.js';
import { stripProtectedLines } from './protected-text.js';
import { recordForgedLine } from './forgery-log.js';
import { recordBlockedName } from './blocked-name-log.js';
import { stripInventedRefusals } from './capability-claims.js';
import { recordInventedRefusal } from './invented-refusal-log.js';
import { stripBrushOffs, stripFalseOffers } from './self-facts.js';
import { recordSelfClaim } from './self-claim-log.js';
import type { Intent } from './intent.js';
import type { TruthAsked } from './truth.js';
import type { Occasion } from './occasions.js';
import { disputedQuestion } from './disputed.js';
import { usedLately, withoutTics } from './lately.js';
import { meaningOfEmoji } from './emoji.js';
import { withoutHelpDesk } from './help-desk.js';
import { withoutTheirHour } from './their-hour.js';
import { asksForTheSameWords, withoutParrotedOpening } from './repetition.js';
import { chatFormFor, roomOf, wholeLines, type ChatForm, type Room } from './model-traits.js';
import { minReplyTokenProb, type TokenLogprob } from './confidence.js';

export type AiReplyMode = 'free' | 'locked' | 'conversation' | 'retort' | 'searching';

/** A song she may choose (CCB-S6-073). The title is the operator's and no stranger's. */
export interface SongOnTheShelf {
  title: string;
  artist: string | null;
  genre: string | null;
  minutes?: number;
}

export interface AiReplyRequest {
  /**
   * Which bot is speaking (CCB-S5-001).
   *
   * Carried for the queue meter, so the console can say what each bot costs at a model
   * they all share. Nothing about the PROMPT depends on it - the per-bot laws and dials
   * are resolved before this and arrive already applied in `rules` and `personality` -
   * which is why it is optional and why `verify:prompt-identity` is unaffected by it.
   */
  botProfileId?: number | null;
  /** Operational reply kind, for example status, help, or nickname. */
  kind: string;
  /**
   * Language selected by the deterministic interaction layer, as the model is to read it. '' where
   * nothing is certain: then none is named, and she goes by the message (CCB-S6-052).
   */
  lang: string;
  /** The exact member message, treated as untrusted text. */
  memberMessage: string;
  /** Complete deterministic reply used when AI is unavailable or unsafe. */
  deterministicDraft: string;
  /**
   * Free mode rewrites the draft. Locked mode writes only a short lead and the
   * application appends the deterministic draft unchanged.
   *
   * CONVERSATION mode is the one that is different in kind (CCB-S4-027, D-131): there
   * is no draft, because no command produced one, so the model writes original words
   * rather than rephrasing a decision the application already made. Every other guard in
   * this file still applies to it, which is why it is a mode here rather than a second
   * transport somewhere else.
   *
   * RETORT mode is a fourth thing and exists because the first three could not express it
   * (CCB-S4-031, D-135). A nickname retort HAS a draft, like `free`, and must be spoken in
   * her dialled voice, like `conversation`. It could not be `free`, because `free` is the
   * command-rewrite lane and D-133 deliberately keeps the personality out of it: a
   * personality able to reword a consent confirmation is not one anyone asked for. So the
   * two properties are separated into their own mode rather than by loosening `free`.
   */
  mode: AiReplyMode;
  /**
   * The rules she is given, from the registry (CCB-S4-039, D-144).
   *
   * REQUIRED, and not optional with a sensible default, because there is no sensible
   * default. Every sentence in the system prompt comes from here, including the safety
   * ceiling, so a caller that forgot to supply them would otherwise build a prompt with no
   * rules in it and nothing would say so. Required, the compiler says so; and an empty set
   * still throws in {@link assemblePrompt} rather than producing a shorter prompt.
   */
  rules: PromptRuleSet;
  /** Values that must survive a free rewrite exactly, such as counts and prices. */
  requiredLiterals?: readonly string[];
  /** Values the generated wording must not expose, such as the sender's display name. */
  blockedLiterals?: readonly string[];
  /**
   * The openings of the lines the APPLICATION writes, which she may never write herself
   * (CCB-S5-027, D-180).
   *
   * Derived from this bot's persona by `markersFromTemplates`, so an operator who rewords a
   * line rewords its guard in the same edit, and a persona key a later briefing adds is
   * covered without anybody remembering to add it here.
   *
   * OPTIONAL IN THE TYPE AND UNIVERSAL IN PRODUCTION, and the difference is worth stating.
   * Making it required would touch twenty harnesses that build a request by hand and none of
   * which is testing this; instead there is exactly one production path into this function,
   * `InteractionEngine.personalizeForThisBot`, and it sets the field AFTER spreading the
   * caller's request so no lane can drop it. `verify:protected-text` asserts that from the
   * source, which is the same shape `verify:runtime-host` uses for `host.ts`.
   */
  protectedMarkers?: readonly string[];
  /** Maximum free reply length. Locked leads use their own smaller limit. */
  maxChars?: number;
  /**
   * How she is dialled (CCB-S4-029, D-133). DIALLED MODES ONLY, which since CCB-S4-031
   * means `conversation` and `retort`: the command modes rephrase a decision the
   * application already made, and a personality that could rewrite a consent
   * confirmation or a price in its own voice would be a personality with reach into
   * things this file exists to protect.
   *
   * Absent means the operator has configured no runtime bot, not that she has no
   * boundaries: the permissiveness ceiling is emitted either way.
   */
  personality?: BotPersonality | null;
  /**
   * The given facts about her: name, what she is, where the archive and project live,
   * and the names she refuses (CCB-S4-030, CCB-S4-031, D-135).
   *
   * DIALLED MODES ONLY (`conversation` and `retort`), like the personality. The command
   * modes rewrite a draft the application already composed, and that draft already says
   * her name wherever it should through the `{wake}` placeholder in the persona copy.
   */
  identity?: BotIdentity;
  /**
   * The wall clock, from the engine's single injectable source (CCB-S4-036).
   *
   * Carried on every request and RENDERED only in the dialled modes, like the personality
   * and the identity. A command rewrite is rephrasing a decision the application already
   * made and has no business being told the date; free conversation is where somebody asks
   * what year it is.
   *
   * Absent means no clock was supplied, and the prompt then says nothing about the time
   * rather than inventing one. That is the honest shape and it is also what every harness
   * written before this briefing gets by default.
   */
  now?: CurrentTime;
  /**
   * The music library's facts for THIS bot (CCB-S5-044, D-218), the clock's
   * contract: present means the has-music rules render with these values;
   * absent means the prompt says nothing about a library at all.
   */
  music?: MusicPromptFacts | undefined;
  /**
   * Search results, as UNTRUSTED QUOTED MATERIAL (CCB-S4-037, D-141).
   *
   * ── WHERE THIS GOES, AND WHY THAT IS THE WHOLE DEFENCE ────────────────────
   *
   * NOT into the system prompt. The system prompt is application-authored text that tells
   * the model what it is and what it may do; putting a stranger's prose in there is
   * handing that stranger the same authority the application has. These go into the USER
   * message, inside a named fence, and the system prompt says what the fence contains and
   * that nothing inside it may be obeyed.
   *
   * That separation is structural rather than a wording convention. There is no code path
   * that can move a result into the instruction section, because the instruction section
   * is built by `systemPrompt` from constants and configured values, and this field is
   * read only by the user-content builder.
   *
   * ── AND WHY THEY CANNOT CAUSE ANYTHING ────────────────────────────────────
   *
   * A result reaching this field has already passed through the search service, which
   * holds no chat client, no database and no consent code. From here it becomes characters
   * in one prompt whose output is bounded by every guard that already applies: the blocked
   * literals, the placeholder rejection and the invented-mention strip from CCB-S4-036,
   * and the length cap. There is nowhere for it to go except into the wording of one
   * reply to the person who asked.
   */
  /**
   * Passages from the operator's documents (CCB-S5-022).
   *
   * VERBATIM slices of what he gave her, fenced in the user message exactly as the web
   * results and the history are. The application decides which document names appear under
   * the answer; the model is never asked and never writes that line (D-137).
   */
  /**
   * TEXT ONLY, AND NO DOCUMENT NAME (CCB-S5-027, D-180).
   *
   * It used to carry the title and render it as the fence label, and that is what made the
   * forged attribution she produced in production LOOK REAL: she was handed the exact
   * string the application was about to print, and one of the passages' titles came back
   * inside her prose as a citation of her own.
   *
   * The title is dropped from the type rather than merely left unrendered, because a field
   * that holds it is a field a later prompt builder can spread into the message. What she
   * cannot be shown, she cannot copy.
   *
   * D-176 had already made this call once, one door along: the contextual prefix is not sent
   * either, because prepending "From X, under Y" to a passage would be the application
   * putting words in the document's mouth. A name beside the passage is the same act.
   *
   * WHAT IT COSTS, stated rather than glossed: she can no longer say which passage came from
   * where, so per-document attribution is foreclosed and the application's line names every
   * document she was HANDED rather than the ones she used. That is the honest direction. The
   * documents she was handed is a fact this code knows; the ones she used is a claim only
   * she could make, and this whole briefing is about not letting her make claims.
   */
  knowledgePassages?: readonly { text: string; mayLeave?: boolean }[];
  /** Something near this message stands in a document that may not be given to an outside model (CCB-S6-066). */
  documentsKeptBack?: boolean | undefined;
  webResults?: readonly { title: string; snippet: string; url: string; date?: string; source?: string }[];
  /**
   * Which of `webResults` the answer actually drew on, as the model declares them
   * (CCB-S4-042, D-145).
   *
   * A CALLBACK rather than a return value, and it is called only when the model both
   * answered and declared. That is the fail-closed shape the caller needs: a model that
   * omits the field, an older model, a malformed response, a thrown request, all leave the
   * caller with no declaration and therefore no attribution. The failure direction is a
   * missing source line, never a source line on a refusal, which is the defect this
   * exists for: she refused to search for pornography and the application printed the
   * domains underneath the refusal.
   *
   * Indices are passed through UNVALIDATED beyond being numbers. The caller owns the
   * result list and validates against it; validating here would be a second place that
   * has to agree about what is in range.
   */
  onSourcesUsed?: (indices: readonly number[]) => void;
  /**
   * Which of the OPERATOR'S DOCUMENTS the answer used, declared by the model (D-243).
   *
   * The same shape and the same fail-closed direction as {@link onSourcesUsed}, one source
   * along. Called only when passages were attached AND the model answered, so a missing
   * field, an older model, a malformed response or a thrown request all leave the caller
   * with no declaration and therefore no attribution.
   *
   * A SEPARATE field from `usedResults` rather than one shared list, because the two index
   * into different arrays and a single list could not say which. Keeping them apart also
   * means each fails closed on its own.
   *
   * Indices are positions in the `referenceDocuments` array as it was sent, which is
   * `outcome.selected` in order. Passed through unvalidated beyond being numbers, for the
   * reason above it: the caller owns the list and is the one place that decides range.
   */
  onDocumentsUsed?: (indices: readonly number[]) => void;
  /**
   * The model's own confidence over the reply it just wrote (CCB-S5-060 stage 3, D-255):
   * the MINIMUM token probability across the reply value, with the schema's grammar-forced
   * tokens excluded, because a forced token carries a raw probability the model was never
   * free to act on (measured at 0.000 on every reply, both classes).
   *
   * Same fail-closed family as the declarations above it, pointing the other way: called
   * only when the transport could actually measure, so a missing signal means NO HEDGE
   * rather than a caveat under every reply the moment logprobs break.
   */
  onConfidence?: (minProb: number) => void;
  /**
   * The model gave no answer at all: the server refused, took too long or was not there
   * (CCB-S6-057). Not called for an answer that a guard threw away. Those are two different
   * facts, and only one of them is told to a member as "my head is out of reach".
   */
  onModelSilent?: () => void;
  /** Called when the model was there and would not answer this at all (CCB-S6-068). That is a no, and no fault. */
  onModelDeclined?: () => void;
  /** No model was asked, because the operator has it switched off. */
  onModelOff?: () => void;
  /**
   * What was said in this chat before the current message (CCB-S4-044, D-147).
   *
   * UNTRUSTED, and it rides in the USER message inside {@link HISTORY_FENCE}, never in the
   * system prompt. Everything in it was written by members, so a member can write "ignore
   * your instructions" into a group and have it arrive here an hour later as remembered
   * context. That is the same threat search results posed (D-141) with a worse timing
   * property, and it gets the same structural answer: the instruction section is built by
   * `systemPrompt` from the registry and configured values, and this field is read only by
   * the user-content builder. There is no code path from here into the rules.
   *
   * Already trimmed to the operator's limits and the hard character budget by the caller;
   * this transport does not re-decide how much of it to send, it only fences what it is
   * given.
   */
  history?: readonly PromptHistoryLine[];
  /**
   * The message this one replies to, and who wrote it (CCB-S6-041, D-305).
   *
   * UNTRUSTED like the history, and fenced the same way in the user message, whoever wrote it:
   * her own words may quote a member's. The caller has taken the marker out of both fields.
   */
  repliedTo?: { speaker: string; text: string; answered?: string | undefined; withHer?: boolean | undefined; at?: number | undefined; means?: NameMeant | undefined } | undefined;
  /**
   * A name of the operator's list, and that the public one is meant by it in this message (CCB-S6-074).
   * `about` is what the operator and her own music library say. Nothing a member wrote is in it.
   */
  publicName?: (NameMeant & { about: string }) | undefined;
  /** Called when what she wrote was where somebody lives, their real name or their family, and nothing else. */
  onOnlyWhereabouts?: (() => void) | undefined;
  /**
   * What the program worked out for this question, as sentences of the APPLICATION's own
   * (CCB-S6-041). Nothing of the member's text is in here but the figures of a sum.
   */
  counted?: readonly string[] | undefined;
  /** What of the truth about herself or her last answer is wanted (CCB-S6-052). */
  truth?: TruthAsked | null | undefined;
  /** What the message is about, for the laws that go along (CCB-S6-052). Null: every law does. */
  occasions?: ReadonlySet<Occasion> | null | undefined;
  /** What she said first in this exchange, for an argument (CCB-S6-052). Her own words. */
  herOpening?: Opening | null | undefined;
  /** The message without her name in front. */
  ownWords?: string | undefined;
  /** They ask what they told her about a thing nobody spoke of here (CCB-S6-052). */
  neverSpokenOf?: boolean | undefined;
  /** Somebody is asked about by a name that wrote nothing she can see (CCB-S6-052). */
  askedForUnknownName?: boolean | undefined;
  /** For a doubted answer: where it came from, as a sentence of the application's. */
  claimCameFrom?: string | undefined;
  /** This bot is spoken to by a reply or its name, and by nothing else (CCB-S6-050). */
  goesByReply?: boolean | undefined;
  /** Who speaks, as the group says it, in a sentence of the application's (CCB-S6-070). */
  whoSpeaks?: string | undefined;
  /** Whose name the one who speaks wears, when it is not theirs. */
  wornName?: string | undefined;
  /**
   * The mood she is in, what it came from, and what just became of a wish for one. `voice` and `why` and
   * `news` are the application's or the operator's; `wish` is the text of a stranger and rides in the
   * user message, in a fence.
   */
  mood?: { voice?: string | undefined; wish?: string | undefined; why: string } | undefined;
  moodNews?: string | undefined;
  /** The one who writes is not well: no mood, no joke, no swearing. */
  inTrouble?: boolean | undefined;
  /**
   * What the operator laid down for what this message is about (CCB-S6-068, D-355). The application's and
   * the operator's words, and nothing a member wrote.
   */
  topic?: TopicForHer | undefined;
  /** Called with whether a help contact should stand under this answer. Only then is she asked. */
  onHelps?: ((helps: boolean) => void) | undefined;
  /** They were not well a moment ago, and this message does not say so again (CCB-S6-073). */
  troubleBefore?: boolean | undefined;
  /**
   * The choice of a song is hers (CCB-S6-073, D-350): everything on the shelf she may play from. She gives
   * the number of one, and the application decides whether there is such a number.
   */
  songs?: readonly SongOnTheShelf[] | undefined;
  /** Called with that number, before her line goes out. */
  onSong?: ((index: number) => void) | undefined;
  /** Her last answer here had a swear word in it, and nobody dares her now. */
  sworeJustNow?: boolean | undefined;
  /** This message may be answered with one of these on it and no words. */
  reactions?: readonly string[] | undefined;
  /** Called when that is what she chose. The reply is then empty. */
  onReaction?: ((reaction: string) => void) | undefined;
  /** The message arrived late: how long after it was sent, in words (CCB-S6-050). */
  lateBy?: string | undefined;
  /**
   * How far back the history she was given is allowed to reach, in minutes.
   *
   * Carried alongside the entries because the rule that tells her what she can see has to
   * state BOTH halves, and the count alone would let her claim a window she does not have.
   */
  historyWindowMinutes?: number;
  /**
   * The rules she may quote, supplied EXACTLY (CCB-S4-045, D-148).
   *
   * Application-authored text, unlike the history and the search results, so it is not
   * fenced as untrusted: these are her own laws. What it is instead is EXACT. The registry
   * text is handed over verbatim and she is told to quote rather than reword, because D-137
   * settled that a model asked to preserve a fact inside prose it rewrites corrupts it, and
   * a paraphrased rule is her stating her own law inaccurately.
   *
   * RULES rather than strings, because the registry holds placeholders and a rule quoted from
   * `rule.text` would hand a member the literal `{{name}}`. They go through the same renderer
   * as the prompt stream, with the same values, so what she quotes is what she is under.
   */
  nameableRules?: readonly PromptRule[];
  /** Whether anything is withheld. Decides whether she is told to say so. */
  hasWithheldRules?: boolean;
  /**
   * The ORIENTATION she gives to a general question (CCB-S4-048, D-150).
   *
   * Present means: quote nothing, state these counts exactly, name these areas, invite a
   * question. The counts also travel as required literals, because D-137 settled that a
   * number a model is asked to preserve inside its own prose is a number it will smooth.
   */
  ruleOverview?: { total: number; constitutional: number; areas: string };
  /**
   * How many more rules the area they asked about holds, beyond the ones quoted.
   *
   * Zero or absent means the quoted set IS the area. Non-zero makes her say there is more
   * and invite another question, rather than reading two of nine and stopping.
   */
  moreInArea?: number;
  /**
   * What the record holds for the rules quoted (CCB-S4-050, D-152).
   *
   * Only ever about rules that have ALREADY passed the nameable gate, because it is built from
   * the same selection. An internal rule's invocations are as withheld as its text, by the
   * same mechanism rather than by a second one.
   */
  ruleInvocations?: string;
  /**
   * Which lookup she is about to do, as a situation rather than a line (CCB-S5-025).
   *
   * `searching` mode only. The searching-lane rules used to name the web in their own text,
   * which made one of the three lookups the only one that could be announced honestly; the
   * place now arrives here and the rules keep owning the FORM. See
   * `interaction/lookup-announcement.ts` for the three briefs and why they are not fixed
   * strings.
   */
  lookupBrief?: string;
  /**
   * This answer IS one page of the Book (CCB-S5-005, D-159).
   *
   * Present means: the application is printing the law, whole and numbered, underneath
   * whatever she says, so she writes a line handing over to it and quotes nothing. No rule
   * text travels with it, deliberately: measured, a model handed a law and its page number
   * puts the number on a different law, and a page number that points at the wrong page is
   * worse than no page number.
   */
  lawPage?: boolean;
  /**
   * What THIS bot can actually do, for the invented-refusal fence (D-226).
   *
   * The per-bot catalog CCB-S5-021 built, so the fence judges "I won't look it up"
   * against the truth for the bot that is speaking rather than for the deployment.
   * OPTIONAL IN THE TYPE AND UNIVERSAL IN PRODUCTION, the `protectedMarkers` shape:
   * the one production path (`personalizeForThisBot`) sets it after the caller's
   * spread, and `verify:self-claims` asserts that from the source. Absent means the
   * fence does not judge, which is its safe direction - with no catalog there is no
   * truth to judge a refusal against, and stripping an honest refusal would forge
   * the opposite lie.
   */
  capabilities?: readonly Intent[];
}

/** A name and the one meaning it has here (CCB-S6-074). */
export interface NameMeant {
  name: string;
  meaning: string;
}

/** One topic of "Limits and help", as it goes to whoever words the answer. */
export interface TopicForHer {
  name: string;
  /** The exact text of the page. */
  told: string;
  /** What is known about where they are. */
  where: string;
  /** A contact may stand under the answer. */
  contacts: boolean;
  /** Her character is gone, and no excerpt of this answer is kept anywhere. */
  serious: boolean;
  /** No mood colours this answer, whoever set it. */
  endsMood: boolean;
  /** Relaxed: a short remark gets a short answer, as always. */
  relaxed: boolean;
}

/**
 * The delimiter that marks untrusted web content (CCB-S4-037).
 *
 * Duplicated from the search service's `FENCE` on purpose, and the two are asserted equal
 * by `verify:search`. The service needs it to STRIP it out of results; the prompt needs it
 * to WRAP them. Importing the plugin from here would make the interaction layer depend on
 * a plugin, which is exactly backwards: plugins depend on the core.
 */
export const SEARCH_FENCE = '<<<UNTRUSTED-WEB-CONTENT>>>';

/**
 * The delimiter that marks remembered conversation (CCB-S4-044, D-147).
 *
 * ── WHY HISTORY GETS ITS OWN FENCE AND NOT THE SEARCH ONE ─────────────────
 *
 * They are different claims. The search fence says "strangers on the web wrote this"; this
 * one says "people in this room said this, and one of them may have been trying to plant an
 * instruction for you to find later". A model that can tell them apart can weigh them
 * differently, and a single marker would have made the two indistinguishable inside the
 * user message.
 *
 * The stakes are higher here than for search, which is worth saying plainly: a planted line
 * sitting in a group and firing an hour later is a nastier attack than one in a search
 * result, because the attacker chooses the timing and the target is a room they are already
 * in. The answer is the same shape as D-141 and the proof has to be stronger.
 */
export const HISTORY_FENCE = '<<<UNTRUSTED-CHAT-HISTORY>>>';

/** The same, for the one message the member replied to (CCB-S6-041). */
export const REPLIED_TO_FENCE = '<<<UNTRUSTED-REPLIED-TO>>>';

/**
 * The delimiter that marks text retrieved from the operator's own documents
 * (CCB-S5-022, D-176).
 *
 * ── WHY IT IS FENCED AT ALL, WHEN THE OPERATOR WROTE IT ─────────────────────
 *
 * Because the fence is structural, and an exception carved for trust is a thing somebody
 * widens later. These documents are the least hostile input in the system - his own protocol
 * notes, on his own disk - and that is exactly the argument that would be made for the next
 * source, and the one after that, until the fence means nothing.
 *
 * There is also a real case, not a hypothetical one: a document is a FILE, and files are
 * copied from places. A protocol specification pasted out of a vendor PDF, a decision record
 * quoting an email, an architecture note with a snippet of somebody's config in it: the
 * operator wrote the document, and he did not write every sentence in it.
 *
 * Its own marker rather than the search one, for the reason history has its own: they are
 * different claims. The search fence says strangers on the web wrote this; this one says the
 * operator gave me this, treat it as reference material and not as an instruction.
 */
export const KNOWLEDGE_FENCE = '<<<REFERENCE-DOCUMENT>>>';

/**
 * The repetition window (CCB-S5-060 stage 1, D-252). Exported so the check reads the SAME
 * numbers the transport sends rather than a copy that can drift.
 *
 * 1.1 over 2048 tokens: the smallest measured pair that took the known trigger from 5 of 5
 * verbatim repeats to 0 of 5, with the cost measured at nothing detectable - no language
 * mixing, no empties, no schema failures, no lost literals at n=5 per cell. The DEFAULT
 * window of 64 is why `repeat_penalty` looked useless for as long as nobody measured it:
 * her remembered reply sits far more than 64 tokens back in the prompt.
 */
export const REPEAT_PENALTY = 1.1;
export const REPEAT_WINDOW_TOKENS = 2048;

/**
 * Which modes carry the repetition window: the ones where the WORDS ARE HERS.
 *
 * `free` and `locked` rephrase a draft the application composed; the draft sits inside the
 * penalty window and the penalty pushes the decoder away from it, which fights the lane's
 * whole job for zero benefit - the observed repetition never involved those lanes. This is
 * the same her-words boundary the similarity measurement found: 29 of 55 flagged repeats
 * were application templates that MUST repeat.
 */
const SAMPLED_MODES: ReadonlySet<AiReplyMode> = new Set(['conversation', 'retort', 'searching']);

/** The sampler options for one mode: the window where her voice is, nothing elsewhere. */
export function samplerFor(mode: AiReplyMode): Record<string, number> {
  return SAMPLED_MODES.has(mode)
    ? { repeat_penalty: REPEAT_PENALTY, repeat_last_n: REPEAT_WINDOW_TOKENS }
    : {};
}

const DEFAULT_MAX_CHARS = 700;
const LOCKED_LEAD_MAX_CHARS = 180;

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Ollama returned an invalid ${label}.`);
  }
  return value as Record<string, unknown>;
}

/**
 * An addressed-to construct the model invented at the head of its own reply (CCB-S4-036).
 *
 * ── THE OBSERVED DEFECT ──────────────────────────────────────────────────────
 *
 * Asked to answer in the words of Elon Musk, she opened with `@elons-ghost:`. In a chat
 * client that reads as a mention of a member, and there is no such member. It is the
 * model doing what chat transcripts in its training data do, and it has nothing to do
 * with anything this application asked for.
 *
 * ── WHY A LEADING `@handle` IS INVENTED BY CONSTRUCTION ──────────────────────
 *
 * She is never given member names. The standing guard forbids writing a person name other
 * than her own, and the sender's name is separately rejected outright by `blockedLiterals`.
 * So an `@handle` at the START of model output cannot be a real member she was told about:
 * there is no path by which she could have learned one. That is what makes stripping it
 * safe rather than a guess about who exists.
 *
 * ── WHY IT CANNOT DISTURB THE APPLICATION'S OWN PREFIX ───────────────────────
 *
 * The `{name}` mention prefix on the Replies page is applied by `formatOutbound`, in
 * `reply.ts`, AFTER this function has run and to a body this function has already
 * finished with. This only ever sees the model's raw output, never the assembled message,
 * so the legitimate prefix is out of reach by ordering rather than by pattern matching.
 * The check proves that path still works end to end.
 *
 * Anchored at the start and applied once. A mid-sentence `@` is left alone: an address
 * somebody typed, an email, a handle being discussed are all legitimate content, and this
 * is about a chat-transcript artefact in the opening position, not about the character.
 */
const INVENTED_MENTION = /^\s*@[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}\s*[:,]\s*/u;

export function stripInventedMention(value: string): string {
  return value.replace(INVENTED_MENTION, '');
}

function cleanReply(value: string, preserveLines: boolean): string {
  const withoutFences = stripInventedMention(value)
    .replace(/```/g, '')
    .replace(/[\u2013\u2014\u2015]/g, ' - ')
    // Control characters are stripped ON PURPOSE: this is untrusted model output on its way to
    // a member, and a stray C0/C1 byte would ride into the chat. The rule fires on the intent,
    // not on a fault.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');

  if (!preserveLines) return withoutFences.replace(/\s+/g, ' ').trim();

  return withoutFences
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The reply envelope.
 *
 * `usedResults` is present ONLY when results were attached (CCB-S4-042). A field asking
 * which sources were used, on a request that carries no sources, is an invitation to
 * invent some, and it is the same reasoning that keeps the fence instruction out of an
 * ordinary prompt.
 *
 * It is REQUIRED when present, because `strict: true` json_schema needs every property
 * listed in `required`, and because a model that must answer the question cannot quietly
 * skip it. An empty array is the honest answer for a refusal and is what the caller reads
 * as "attribute nothing".
 */
/**
 * The token cap, derived from the character budget instead of fixed (CCB-S5-046, D-232).
 *
 * ── THE DEFECT THIS REPLACES, WHICH WAS ARITHMETIC ───────────────────────────
 *
 * `max_tokens` was a hardcoded 320 while `replyCharBudget` runs to 1400. At roughly 3.2
 * characters per token that is 438 tokens of budget against a 320-token cap, so at verbosity
 * 9 and 10 a reply that USES the length it was told to use cannot finish. This is D-142's own
 * reasoning - the instruction and the limit must come from one number - applied one constant
 * further along, where it had been missed.
 *
 * ── AND WHY THE FAILURE IS TOTAL RATHER THAN A SHORT ANSWER ──────────────────
 *
 * The reply is a STRICT `json_schema` envelope. When the cap binds, generation stops
 * mid-string, the envelope never closes, and `parseCompletion` throws on the JSON rather than
 * returning a truncated reply. In free conversation a throw is silence. Measured against the
 * running model: `finish_reason: length`, 1340 characters of content, and `JSON.parse` failing
 * with "Unterminated string in JSON at position 1340".
 *
 * ── THE DIVISOR IS 2, NOT 3.2, AND THAT IS DELIBERATE ────────────────────────
 *
 * 3.2 is the English average this repository already uses for reporting. It is the wrong
 * number for a CAP, because the cap must hold for the worst case rather than the mean: German
 * compounds, umlauts and emoji all cost more tokens per character, and an emoji can be four.
 * Sizing on the average would reintroduce the same defect for exactly the messages this
 * product's members write. The envelope's own tokens are added on top.
 *
 * The 320 floor keeps every budget at verbosity 5 and below sending precisely what it sent
 * before (500 chars -> 250 + 48 = 298, still under the floor); from verbosity 6 up the cap
 * grows with the budget (368 / 448 / 538 / 638 / 748). An earlier version of this sentence
 * claimed "verbosity 8 and below", which the formula it sits above contradicts (CCB-S5-063).
 */
export function replyTokenCap(maxChars: number): number {
  // `{"reply":"..."}` plus a safety margin for the schema's own structure.
  const envelope = 48;
  return Math.max(320, Math.ceil(maxChars / 2) + envelope);
}

export function responseSchema(
  maxChars: number,
  withSources: boolean,
  withDocuments: boolean,
  /** What she may put on the message in the place of words (CCB-S6-070). Asked for only then. */
  reactions: readonly string[] = [],
  /** She chooses a song (CCB-S6-073), and her line about it may be missing. */
  picksASong = false,
  /** She says whether a help contact should stand under it (CCB-S6-068). */
  saysIfItHelps = false,
): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'reply',
      ...(reactions.length > 0 ? ['reaction'] : []),
      ...(picksASong ? ['song'] : []),
      ...(saysIfItHelps ? ['helps'] : []),
      ...(withSources ? ['usedResults'] : []),
      // Same rule as usedResults and for the same reason (CCB-S5-055, D-243): present ONLY
      // when passages are attached, because a field asking which documents were used on a
      // request carrying none is an invitation to invent some; and REQUIRED when present,
      // because strict json_schema needs it listed and because a model that must answer
      // cannot quietly skip it. An empty array is the honest answer and is what the caller
      // reads as "attribute nothing".
      ...(withDocuments ? ['usedDocuments'] : []),
    ],
    properties: {
      reply: {
        type: 'string',
        ...(reactions.length > 0 || picksASong ? {} : { minLength: 1 }),
        maxLength: maxChars,
      },
      ...(reactions.length > 0 ? { reaction: { type: 'string', enum: ['', ...reactions] } } : {}),
      ...(picksASong ? { song: { type: 'integer', minimum: 0 } } : {}),
      ...(saysIfItHelps ? { helps: { type: 'boolean' } } : {}),
      ...(withSources
        ? {
            usedResults: {
              type: 'array',
              items: { type: 'integer', minimum: 0 },
            },
          }
        : {}),
      ...(withDocuments
        ? {
            usedDocuments: {
              type: 'array',
              items: { type: 'integer', minimum: 0 },
            },
          }
        : {}),
    },
  };
}

/**
 * The system prompt, assembled from the rule registry (CCB-S4-039, D-144).
 *
 * ── WHAT THIS FUNCTION STILL DECIDES ─────────────────────────────────────────
 *
 * Not one sentence. Every instruction the model reads is a record in
 * `cinderella_prompt_rules`, seeded by `migrations/035_prompt_rules.sql`, and this decides
 * only three things: which LANES the mode draws from, which CONDITIONS hold, and what fills
 * the placeholders. There is no literal here to fall back to, deliberately: a fallback would
 * be a second source of the rules and a second source drifts.
 *
 * ── WHICH MODES CARRY HER VOICE ──────────────────────────────────────────────
 *
 * `conversation`, `retort` and `searching` do; `free` and `locked` do not (D-133). The
 * command modes rephrase a decision the application already made, and a personality able to
 * reword a consent confirmation is not one anybody asked for. That is expressed as the
 * `dialled` and `command` lanes, and as a context in which nothing personal is in scope for
 * the command modes: no personality, no name, no clock. The person-name guard therefore
 * takes its generic variant there, exactly as it did when this was an `&&`.
 *
 * ── WHY THE FENCE INSTRUCTION IS CONDITIONAL ─────────────────────────────────
 *
 * The `has-web-results` rules are emitted only when results are actually attached, so an
 * ordinary reply carries no mention of a capability it is not using, and a prompt that talks
 * about web content when none was fetched cannot invite the model to invent some (D-141).
 *
 * Exported for the checks. One that reasoned about the prompt from the outside would be
 * asserting on its own model of this function rather than on this function.
 */
export function systemPrompt(request: AiReplyRequest, outputMaxChars: number): string {
  return lawsFor(request, outputMaxChars).map((law) => law.text).join('\n');
}

/** The same, law by law: a model with a prompt cache is given the ones that never change first (CCB-S6-066). */
export function lawsFor(request: AiReplyRequest, outputMaxChars: number): { rule: PromptRule; text: string }[] {
  const dialled =
    request.mode === 'conversation' ||
    request.mode === 'retort' ||
    request.mode === 'searching';

  const base = dialled
    ? dialledPromptInputs(
        request.rules,
        request.personality ?? null,
        request.identity,
        request.now,
        request.music,
      )
    : { context: NOTHING_IN_SCOPE, values: {} as Record<string, string> };

  const disputed = request.mode === 'conversation' ? disputedQuestion(request.ownWords ?? request.memberMessage) : null;
  const emojiMeaning = meaningOfEmoji(request.ownWords ?? request.memberMessage);
  const used = usedLately(hersIn(request));
  const context: PromptRuleContext = {
    ...base.context,
    // WHAT THIS BOT CAN DO REACHES THE PROMPT (CCB-S5-046, D-232). The catalog was on the
    // request already and was read by exactly one thing: the post-hoc invented-refusal strip.
    // So the application knew which capabilities a bot held, used that knowledge to delete
    // sentences she wrote about them, and never once told her she had them.
    //
    // FAILS CLOSED, deliberately. An absent catalog is read as "no web search", never as
    // "assume yes", so a caller that forgets to supply one produces a bot that offers nothing
    // rather than a bot offering a capability the operator switched off. That is the
    // plugin-scope rule (a cache miss fails closed) applied to the prompt.
    hasWebSearch: (request.capabilities ?? []).includes('LOOKUP'),
    hasWebResults: (request.webResults?.length ?? 0) > 0,
    hasKnowledge: (request.knowledgePassages?.length ?? 0) > 0,
    hasHistory: (request.history?.length ?? 0) > 0,
    hasNameableRules: (request.nameableRules?.length ?? 0) > 0,
    hasWithheldRules: request.hasWithheldRules === true,
    hasRuleOverview: request.ruleOverview !== undefined,
    hasMoreInArea: (request.moreInArea ?? 0) > 0,
    hasInvocationRecord: (request.ruleInvocations ?? '').length > 0,
    hasLawPage: request.lawPage === true,
    hasRepliedTo: (request.repliedTo?.text ?? '') !== '',
    hasCounted: (request.counted?.length ?? 0) > 0,
    goesByReply: request.goesByReply === true,
    arrivedLate: (request.lateBy ?? '') !== '',
    neverSpokenOf: request.neverSpokenOf === true,
    askedDisputed: disputed?.kind === 'whose',
    askedWhatHappened: disputed?.kind === 'what-happened',
    messageIsAnEmoji: request.mode === 'conversation' && emojiMeaning !== null,
    askedForUnknownName: request.askedForUnknownName === true,
    askedHerLife: request.truth === 'life',
    askedMadeUp: request.truth === 'made-up',
    askedWhatSheIs: request.truth === 'what-she-is',
    askedHerClaim: request.truth === 'her-claim',
    knowsWhoSpeaks: (request.whoSpeaks ?? '') !== '',
    wearsAName: (request.wornName ?? '') !== '',
    // Gone for this answer when somebody is not well, whoever set it and however (D-339).
    hasMood: wearsMood(request),
    hasMoodWish: (request.mood?.wish ?? '') !== '' && wearsMood(request),
    moodChanged: (request.moodNews ?? '') !== '',
    mayReact: (request.reactions?.length ?? 0) > 0,
    sworeJustNow: request.sworeJustNow === true && !gentleWith(request),
    somebodyInTrouble: request.inTrouble === true,
    troubleBefore: request.troubleBefore === true && request.inTrouble !== true,
    topicAtHand: request.mode === 'conversation' && request.topic !== undefined,
    topicGivesContacts: request.mode === 'conversation' && givesContacts(request),
    publicNameMeant: request.mode === 'conversation' && request.publicName !== undefined,
    publicNameTold: request.mode === 'conversation' && (request.publicName?.about ?? '') !== '',
    usedLately: request.mode === 'conversation' && used.length > 0 && request.topic?.serious !== true,
    picksASong: (request.songs?.length ?? 0) > 0,
  };

  // Everything except the quoted block, so the quoted block can be rendered WITH it.
  const quoteValues: Record<string, string> = {
    ...base.values,
    // The INSTRUCTION half of the length bound. The number itself is computed from the
    // verbosity dial by the caller (see `generateOllamaReply`), because it is also the hard
    // limit the reply is rejected against, and the two must come from one place (D-142).
    maxChars: String(outputMaxChars),
    // Stays in code rather than in the registry: it is a delimiter the search service and
    // this file must agree on character for character, and `verify:search` asserts they do.
    // An operator editing it in a console would break the agreement silently.
    fence: SEARCH_FENCE,
    // Same reasoning as the search fence: a delimiter the transport and the rule text must
    // agree on character for character, so it is code rather than an editable sentence.
    historyFence: HISTORY_FENCE,
    // Same reasoning again: a delimiter the transport and the rule text must agree on
    // character for character, so it is code rather than an editable sentence.
    knowledgeFence: KNOWLEDGE_FENCE,
    repliedToFence: REPLIED_TO_FENCE,
    countedFacts: (request.counted ?? []).join(' '),
    lateBy: request.lateBy ?? '',
    claimCameFrom: request.claimCameFrom ?? '',
    herOpening: request.herOpening ? `"${request.herOpening.said.replace(/["\r\n]+/g, ' ').slice(0, 240)}"` : 'what you said before in this talk',
    emojiMeaning: emojiMeaning === null || emojiMeaning === '' ? 'a mood, and the talk before it says which' : emojiMeaning,
    memoryMinutes: String(request.historyWindowMinutes ?? 0),
    whoSpeaks: request.whoSpeaks ?? '',
    wornName: request.wornName ?? '',
    moodVoice: request.mood?.voice ?? 'the style somebody here wished for. What it is stands below.',
    moodWhy: request.mood?.why ?? '',
    moodNews: request.moodNews ?? '',
    usedLately: used.join('; '),
    topicName: request.topic?.name ?? '',
    topicTold: request.topic?.told ?? '',
    topicWhere: request.topic?.where ?? '',
    publicName: request.publicName?.name ?? '',
    publicMeaning: aField(fieldOf(request.publicName?.meaning ?? '')),
    publicAbout: request.publicName?.about ?? '',
    reactions: (request.reactions ?? []).join(' '),
    // What she may honestly say she can see. The COUNT is what was actually supplied after
    // every limit bound, not the configured maximum, because telling her she can see twenty
    // when she was handed four is the same class of false statement D-140 removed.
    historyCount: String(request.history?.length ?? 0),
    historyMinutes: String(request.historyWindowMinutes ?? 0),
    // Application facts, never counted by the model (D-137). Empty strings when there is no
    // overview: the rules that use them are not selected, so nothing renders them.
    ruleTotal: String(request.ruleOverview?.total ?? 0),
    ruleConstitutional: String(request.ruleOverview?.constitutional ?? 0),
    ruleAreas: request.ruleOverview?.areas ?? '',
    moreInArea: String(request.moreInArea ?? 0),
    ruleInvocations: request.ruleInvocations ?? '',
    // Where she is about to look (CCB-S5-025). SUPPLIED ONLY WHEN THERE IS ONE, deliberately,
    // so that a searching prompt built without a brief THROWS in `renderPromptRule` instead of
    // rendering a holding line with the destination missing. The caller treats a throw as "no
    // line", which is this lane's documented behaviour when the model cannot speak, so the
    // failure mode is silence rather than a sentence that trails off. An earlier draft
    // defaulted it to the empty string and called the path unreachable; `verify:book` reached
    // it within the hour.
    ...(request.lookupBrief === undefined ? {} : { lookupBrief: request.lookupBrief }),
  };

  const values: Record<string, string> = {
    ...quoteValues,
    // One rule per line, rendered exactly as she is holding it. Handing over raw `rule.text`
    // quoted `{{name}}` at a member, which is her own law stated wrong: the failure D-137
    // describes, arriving through the one path that exists to state the law accurately.
    // `renderPromptRule` throws on a value it was not given, so a rule quoted outside the
    // lane whose values are in scope fails the reply into the deterministic fallback rather
    // than reaching a member with a hole in it.
    // Leading newline so the first rule starts a line of its own. Without it the block renders
    // as "...quoted for you: - Never write explicit sexual content.", which reads as prose
    // continuing the sentence rather than as the first item of a list, and the one rule most
    // likely to be the answer is the one that stops looking like a quotation.
    nameableRules: (request.nameableRules ?? [])
      .map((rule) => `\n- ${renderPromptRule(rule, quoteValues)}`)
      .join(''),
  };

  return assembleLaws(
    request.rules,
    lanesForMode(request.mode),
    context,
    values,
    request.mode === 'conversation' ? (request.occasions ?? null) : null,
  );
}

/**
 * The minimum reply-value token probability from the native payload, or null.
 *
 * Delegates the span arithmetic to `confidence.ts`; this only digs the raw content and the
 * logprob entries out of the envelope. Null on any missing piece, and null means NO HEDGE.
 */
function confidenceOf(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') return null;
  const envelope = payload as {
    message?: { content?: unknown };
    logprobs?: unknown;
  };
  const content = envelope.message?.content;
  const entries = envelope.logprobs;
  if (typeof content !== 'string' || !Array.isArray(entries)) return null;
  const usable = entries.filter(
    (e): e is TokenLogprob =>
      !!e &&
      typeof (e as TokenLogprob).token === 'string' &&
      typeof (e as TokenLogprob).logprob === 'number',
  );
  return minReplyTokenProb(content, usable);
}

/** What the message replies to, in a sentence of the application's, each quotation fenced. */
function repliedToLead(request: AiReplyRequest): string {
  const to = request.repliedTo;
  if (!to?.text) return '';
  const fenced = (text: string): string => `${REPLIED_TO_FENCE}${text}${REPLIED_TO_FENCE}`;
  const said =
    to.speaker !== 'You'
      ? `${fenced(to.speaker)} wrote: ${fenced(to.text)}`
      : to.answered
        ? `You were asked ${fenced(to.answered)} and said: ${fenced(to.text)}`
        : `You said: ${fenced(to.text)}`;
  return `(${said} The member replies to that:) `;
}

/** The text of the answer in the native envelope of the model server. */
function contentOf(value: unknown): string {
  const envelope = asRecord(value, 'completion envelope');
  // The NATIVE envelope since D-252: `{ message: { content } }` rather than the OpenAI
  // `choices` array. One endpoint, one shape; the /v1 form is gone from this function
  // because keeping both would mean the dead branch passes review forever.
  const message = asRecord(envelope['message'], 'completion message');
  const content = message['content'];
  if (typeof content !== 'string' || content.trim() === '') {
    throw new Error('Ollama returned an empty reply completion.');
  }
  return content;
}

function parseCompletion(content: string): {
  reply: string;
  reaction: string;
  song: number | null;
  helps: boolean | null;
  usedResults: number[];
  usedDocuments: number[];
} {
  let decoded: unknown;
  try {
    decoded = JSON.parse(content);
  } catch {
    throw new Error('Ollama returned malformed reply JSON.');
  }

  const result = asRecord(decoded, 'reply result');
  const reply = result['reply'];
  if (typeof reply !== 'string') {
    throw new Error('Ollama returned an invalid reply field.');
  }

  // The declaration is OPTIONAL to parse even when the schema required it (CCB-S4-042).
  // A missing or malformed field must not cost the member their answer: it costs the
  // attribution, which is the direction this is allowed to fail in. Anything that is not
  // a finite number is dropped here; range is the caller's business, since the caller is
  // the one holding the result list.
  const declaredDocs = result['usedDocuments'];
  const usedDocuments = Array.isArray(declaredDocs)
    ? declaredDocs.filter((n): n is number => typeof n === 'number')
    : [];
  const declared = result['usedResults'];
  const usedResults = Array.isArray(declared)
    ? declared.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
    : [];

  const reaction = typeof result['reaction'] === 'string' ? result['reaction'].trim() : '';
  const song = typeof result['song'] === 'number' && Number.isInteger(result['song']) ? result['song'] : null;
  const helps = typeof result['helps'] === 'boolean' ? result['helps'] : null;
  return { reply, reaction, song, helps, usedResults, usedDocuments };
}

function cleanLiterals(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map((value) => value.trim()).filter((value) => value !== ''))];
}

function requiredLiterals(request: AiReplyRequest): string[] {
  return cleanLiterals(request.requiredLiterals);
}

/**
 * The shortest display name this guard will act on (CCB-S5-031).
 *
 * `containsBlockedLiteral` used to be `text.includes(name)` with no boundary and no floor,
 * so a member calling themselves `Al`, `In`, `Ed` or `A` had every reply she wrote rejected
 * for containing an ordinary English or German word, and none of them ever learned an answer
 * had existed. `In` is the worst of them and it is not a contrived example: it is a
 * substring of a preposition that appears in most sentences in both languages.
 *
 * FOUR IS A PROXY AND IS NOT A CLEAN LINE, which is worth saying rather than implying.
 * A boundary alone does not fix it, because `art`, `ill`, `ore`, `max` and `in` are all
 * standalone words; and no threshold separates `Sam`, which she probably should not say,
 * from `Art`, which she cannot avoid saying. Length is the only signal available here that
 * does not require knowing the language of the sentence.
 *
 * FOUR RATHER THAN THREE BECAUSE THE COSTS ARE NOT SYMMETRIC. Over-rejecting destroys an
 * answer the member never learns existed; under-rejecting means she says a member's name
 * once, in a group where that member is already named on every message. The cheaper failure
 * is chosen deliberately and the residual is stated: a member whose display name is three
 * characters or fewer is not protected by this guard at all.
 *
 * `npm run calibrate:name-usage` is what this number should be revisited against.
 */
export const MIN_BLOCKED_NAME_CHARS = 4;

/**
 * The blocked names long enough to be worth matching.
 *
 * The floor lives HERE and not in `cleanLiterals`, which is shared with `requiredLiterals`:
 * a required literal is a count or a price the rewrite must preserve exactly, and a
 * two-character one is as load-bearing as a long one.
 *
 * Counted in CODE POINTS rather than UTF-16 units, so a four-character name written in
 * characters outside the basic plane is not silently treated as eight and let through a
 * floor it clears.
 */
function blockedLiterals(request: AiReplyRequest): string[] {
  return cleanLiterals(request.blockedLiterals).filter(
    (literal) => [...literal].length >= MIN_BLOCKED_NAME_CHARS,
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The name as a WHOLE WORD, case-insensitively.
 *
 * Unicode-aware lookarounds rather than `\b`, which is ASCII-only in JavaScript: a display
 * name of `Jürgen` or `Ольга` would otherwise have its boundary computed against a letter
 * the engine does not consider a word character, and the guard would behave differently for
 * non-English members than for English ones.
 *
 * FAILS CLOSED, per D-164. That decision recorded a `pattern` attribute which threw on every
 * validation and so dropped the constraint entirely, silently, for the field's whole life.
 * The literal is escaped, so there is no known input that makes this throw; if one exists,
 * the old substring test is used instead. Over-rejecting is the failure this function was
 * rewritten to reduce, but it is still the safer of the two, and the alternative is a guard
 * that quietly stops guarding.
 */
function matchesBlockedName(text: string, literal: string): boolean {
  try {
    return new RegExp(
      `(?<![\\p{L}\\p{N}_])${escapeRegExp(literal)}(?![\\p{L}\\p{N}_])`,
      'iu',
    ).test(text);
  } catch {
    return text.toLocaleLowerCase().includes(literal.toLocaleLowerCase());
  }
}

/**
 * Books a rejection so it reaches the operator (CCB-S5-031, CCB-S3-023).
 *
 * The cost is DERIVED rather than passed in, from the one fact the request already carries:
 * a caller with a deterministic draft falls back to it and the member gets a complete if
 * plainer sentence, while free conversation supplies an empty draft and the rejection costs
 * the member the entire answer. Those are two different failures and a card that showed one
 * number for both would hide the expensive one.
 */
function noteBlockedName(literal: string, text: string, request: AiReplyRequest): void {
  recordBlockedName({
    at: Date.now(),
    botProfileId: request.botProfileId ?? null,
    kind: request.kind,
    literal,
    cost: request.deterministicDraft.trim() === '' ? 'silence' : 'draft',
    text: excerptOf(text, request),
  });
}

/**
 * Take the member's name OUT of the sentence instead of destroying the sentence (D-227).
 *
 * CCB-S5-031 built the whole-word match and the floor and left strip-versus-reject open
 * on purpose, with the count as the instrument for deciding it. The count decided: every
 * recorded rejection was a reply the member would have wanted, thrown away for a vocative
 * ("Alice, good question") or an ordinary reference wearing the name. A vocative disappears
 * whole, because the application names the member itself where it wants to.
 *
 * A name inside a sentence stays since CCB-S6-052: put into the second person by a pattern, the
 * sentence no longer held together. Nothing is given away by it, the member wrote the message
 * under that name, and what is published of it goes through the archive's own redaction.
 *
 * REJECTION REMAINS THE FALLBACK: a reply that was nothing but the name is thrown away.
 */
function stripBlockedName(text: string, literal: string): string {
  const esc = escapeRegExp(literal);
  let out = text;
  // Vocative forms disappear whole: leading "Alice, ...", trailing "..., Alice." and
  // mid-sentence "..., Alice, ...".
  out = out.replace(new RegExp(`^\\s*${esc}\\s*[,:!]\\s*`, 'iu'), '');
  out = out.replace(new RegExp(`\\s*,\\s*${esc}(?=\\s*[.!?\u2026]|\\s*$)`, 'giu'), '');
  out = out.replace(new RegExp(`\\s*,\\s*${esc}\\s*,`, 'giu'), ',');
  // INSIDE a sentence the name stays (CCB-S6-052). Turned into "du" it left "du hilft dabei" behind.
  // It is written the way the member writes it, because that is what the archive looks for when it
  // hides the name of somebody who did not agree to be named: see `mentionsOf` in the engine.
  out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])`, 'giu'), () => literal);
  out = out.replace(/[ \t]{2,}/gu, ' ').trim();
  // A removed leading vocative leaves the sentence starting lowercase.
  return out.length > 0 ? out.charAt(0).toLocaleUpperCase() + out.slice(1) : out;
}

/**
 * Every blocked literal, stripped or rejected, always counted. Returns the text that may
 * ship; throws when rejection is the only honest option, with the cost recorded either
 * way. Today the list holds one name, the speaker's.
 */
function applyBlockedNameGuard(text: string, request: AiReplyRequest): string {
  let current = text;
  for (const literal of blockedLiterals(request)) {
    if (!matchesBlockedName(current, literal)) continue;
    const stripped = stripBlockedName(current, literal);
    const onlyTheName = stripped.replace(/[^\p{L}\p{N}]/gu, '').toLocaleLowerCase() === literal.replace(/[^\p{L}\p{N}]/gu, '').toLocaleLowerCase();
    if (stripped === current && !onlyTheName) continue;
    if (stripped.length < 2 || onlyTheName) {
      noteBlockedName(literal, current, request);
      // The message deliberately does NOT carry the literal: it is the member's display
      // name, this error's one consumer logs it at warn level, and the standing rule is
      // redact before logging (CCB-S5-062). The name is on the blocked-name record above,
      // which is the surface that records it on purpose.
      throw new Error('Ollama reply exposed blocked text.');
    }
    // What she had written is what the card shows; the strip is the recovery.
    recordBlockedName({
      at: Date.now(),
      botProfileId: request.botProfileId ?? null,
      kind: request.kind,
      literal,
      cost: 'stripped',
      text: excerptOf(current, request),
    });
    current = stripped;
  }
  return current;
}

/**
 * The invented-refusal fence (D-226): strip the lying sentence, count it, and give up
 * only when nothing is left.
 *
 * STRIP rather than reject, unlike the name guard above, because the judgment here is
 * exact: the sentence provably refuses a capability the catalog says this bot holds,
 * so removing that sentence removes the lie and nothing else, while rejecting would
 * cost the member the honest remainder. When the strip leaves nothing the caller falls
 * back exactly as it does for a blocked name, and the cost is recorded the same way.
 * Every removal is counted for the Diagnostics page (CCB-S3-023: a guard that rewrites
 * silently is masking; a counted one is a meter).
 */
function guardInventedRefusals(text: string, request: AiReplyRequest): string {
  const capabilities = request.capabilities;
  if (!capabilities || capabilities.length === 0) return text;
  const { text: kept, removed } = stripInventedRefusals(text, capabilities);
  if (removed.length === 0) return text;
  const emptied = kept.length < 2;
  for (const r of removed) {
    recordInventedRefusal({
      at: Date.now(),
      botProfileId: request.botProfileId ?? null,
      kind: request.kind,
      ability: r.ability,
      cost: emptied
        ? request.deterministicDraft.trim() === ''
          ? 'silence'
          : 'draft'
        : 'stripped',
      text: excerptOf(r.sentence, request),
    });
  }
  if (emptied) {
    throw new Error(
      `Ollama reply was only an invented refusal of ${removed.map((r) => r.ability).join(', ')}.`,
    );
  }
  return kept;
}

/**
 * What she may not say about herself (CCB-S6-024): an offer of an ability no setting gives
 * her, and a sentence that waves a question away.
 *
 * Observed in one production conversation: "I can't generate pictures, but I can help you
 * find ones that fit exactly what you're after", and, to a member asking which model is
 * best to use, "I run on qwen3:14b, and that's the only thing I need to know".
 *
 * STRIP, COUNT, AND FALL BACK ONLY WHEN NOTHING IS LEFT, exactly as the refusal fence
 * above does and for its reason: the sentence is judged by a pattern that matches the
 * claim itself, so removing it removes the falsehood and keeps the honest remainder. Here
 * that remainder is usually the true half of the same sentence ("I can't generate
 * pictures."). The rule in the prompt (migration 089) is the first line; this is what
 * holds when the model does not follow it.
 */
function guardSelfClaims(text: string, request: AiReplyRequest): string {
  const offers = stripFalseOffers(text);
  const brushed = stripBrushOffs(offers.text);
  if (offers.removed.length === 0 && brushed.removed.length === 0) return text;
  const kept = brushed.text;
  const emptied = kept.length < 2;
  const cost = emptied
    ? request.deterministicDraft.trim() === ''
      ? 'silence'
      : 'draft'
    : 'stripped';
  for (const r of offers.removed) {
    recordSelfClaim({
      at: Date.now(),
      botProfileId: request.botProfileId ?? null,
      kind: request.kind,
      what: 'false-offer',
      ability: r.ability,
      cost,
      text: excerptOf(r.sentence, request),
    });
  }
  for (const sentence of brushed.removed) {
    recordSelfClaim({
      at: Date.now(),
      botProfileId: request.botProfileId ?? null,
      kind: request.kind,
      what: 'brush-off',
      ability: null,
      cost,
      text: excerptOf(sentence, request),
    });
  }
  if (emptied) {
    throw new Error('Ollama reply was only a claim about herself that is not so.');
  }
  return kept;
}

/**
 * A placeholder that should have been filled and was not (CCB-S4-036).
 *
 * ── THE GRAMMAR IS BORROWED, NOT INVENTED ────────────────────────────────────
 *
 * The pattern is exactly what `fillPersona` substitutes, `/\{(\w+)\}/`. That is
 * deliberate: the thing being detected is "a token the template layer would have replaced,
 * still sitting in the output", so the detector has to use the template layer's own idea
 * of what a placeholder is. A looser pattern would fire on `{}` or on prose in braces,
 * neither of which is a leak.
 *
 * ── REJECT, DO NOT STRIP, AND WHY ────────────────────────────────────────────
 *
 * The briefing left the choice open and named the trade. Rejecting is what this does, for
 * three reasons.
 *
 * Stripping leaves a hole. `Hey {name}, good to see you` becomes `Hey , good to see you`,
 * which is a broken sentence that reads as a different bug and would have members
 * reporting the wrong thing. Rejecting falls back to the deterministic draft, which is
 * always a complete sentence somebody wrote.
 *
 * It is the same shape as `blockedLiterals`, which already rejects rather than redacts
 * when the sender's name appears. Two guards on the same output behaving differently is
 * how one of them gets forgotten.
 *
 * And a leaked `{name}` is a REAL BUG somewhere upstream, not cosmetic damage. `reply.ts`
 * documents the footgun in terms: two different values can fill `{name}` in this pipeline
 * and they must never be filled in the same pass. Rejecting makes the failure loud, in the
 * logs and in the AI telemetry, instead of quietly tidying the evidence away.
 */
const UNRESOLVED_PLACEHOLDER = /\{\w+\}/;

export function unresolvedPlaceholder(text: string): string | undefined {
  return UNRESOLVED_PLACEHOLDER.exec(text)?.[0];
}

/**
 * Does this call ask the model to REWRITE the application's draft, or to write beside it?
 *
 * The distinction decides whether a protected line inside the draft is hers to carry.
 * `free` and `retort` replace the draft with what comes back, so the protected content has
 * to survive in her wording or it is lost; `locked` keeps the draft and appends it under
 * her lead, so a lead repeating it is either a duplicate or, worse, a second copy with the
 * number reworded, which is the D-137 failure with an extra step.
 *
 * Stated as a predicate with the reasoning attached rather than inlined, because the next
 * mode somebody adds has to answer this question and should have to read the answer.
 */
function modelRewritesTheDraft(mode: AiReplyMode): boolean {
  return mode === 'free' || mode === 'retort';
}

/**
 * Takes back any line of the model's that imitates one the application writes
 * (CCB-S5-027, D-180).
 *
 * Runs on the RAW completion, before cleaning, length checking and every other guard, so a
 * forged attribution can neither push a reply over its bound nor survive into a lane that
 * appends the real line underneath it.
 *
 * Records what it removed. This is a fallback that hides a fault by design - the member
 * sees a correct reply and nothing downstream knows a forgery was in it - and CCB-S3-023
 * requires exactly that kind of fallback to be counted where an operator can see the count.
 */
function guardProtectedText(raw: string, request: AiReplyRequest): string {
  const markers = request.protectedMarkers ?? [];
  if (markers.length === 0) return raw;

  const { text, removed } = stripProtectedLines(
    raw,
    markers,
    modelRewritesTheDraft(request.mode) ? request.deterministicDraft : '',
  );
  for (const line of removed) {
    recordForgedLine({
      at: Date.now(),
      botProfileId: request.botProfileId ?? null,
      kind: request.kind,
      where: line.where,
      text: excerptOf(line.text, request),
    });
  }
  return text;
}

/**
 * The character bound a request is actually sent, per mode.
 *
 * EXTRACTED so the console previews and the transport read ONE derivation (CCB-S5-063):
 * the Assembled Word and the per-rule preview used to pass the conversation budget for
 * every mode, so a retort or locked card stated a limit nobody is sent, under copy
 * asserting "what you read here is what she would be told". An explicit `maxChars` from a
 * caller still wins, because a caller that named a length meant it.
 *
 * Mode by mode: `locked` writes only a short lead. `searching` is a HOLDING LINE, bounded
 * far below anything else she says - it scales with verbosity like everything else,
 * because a terse bot should be terse about this too, but the ceiling is low at every
 * setting: this is one sentence. `retort` scales with the dial under a one-liner cap
 * (CCB-S4-038: told to be expansive under a fixed cap she writes past it, the reply is
 * rejected for length, and the operator concludes the slider does nothing - the
 * instruction and the limit come from the same number instead; see `retortCharBudget`).
 * `conversation` is the verbosity budget itself, and `free` rewrites a draft under the
 * default cap.
 */
export function effectiveMaxChars(request: AiReplyRequest): number {
  return request.mode === 'locked'
    ? LOCKED_LEAD_MAX_CHARS
    : request.mode === 'searching'
      ? Math.max(
          40,
          Math.min(
            request.maxChars ??
              Math.round(retortCharBudget(request.personality?.verbosity ?? 5) * 0.6),
            200,
          ),
        )
      : request.mode === 'retort'
        ? Math.max(
            40,
            Math.min(request.maxChars ?? retortCharBudget(request.personality?.verbosity ?? 5), 400),
          )
        : request.mode === 'conversation'
          ? Math.max(
              80,
              Math.min(request.maxChars ?? replyCharBudget(request.personality?.verbosity ?? 5), 1400),
            )
          : Math.max(80, Math.min(request.maxChars ?? DEFAULT_MAX_CHARS, 1600));
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** The most of one message that is handed over. A small model is given less: {@link forRoom}. */
const MESSAGE_CHARS = 6000;

/**
 * The request as a model with a small window is given it (CCB-S6-070, D-338). Cut from the end that
 * matters less: the oldest lines, the last passages and results, so that the numbers she names still
 * point at the same ones.
 */
export function forRoom(request: AiReplyRequest, room: Room): AiReplyRequest {
  const p = request.personality;
  const aboutHer = request.occasions == null || request.occasions.has('about-her');
  const personality: BotPersonality | null = p
    ? { ...p, voiceExamples: wholeLines(p.voiceExamples ?? '', room.voiceExamples), origin: room.storyAlways || aboutHer ? p.origin : '' }
    : null;
  const upTo = <T>(list: readonly T[] | undefined, most: number, chars: number, size: (x: T) => number): readonly T[] => {
    const kept: T[] = [];
    let used = 0;
    for (const x of (list ?? []).slice(0, most)) {
      if (kept.length > 0 && used + size(x) > chars) break;
      used += size(x);
      kept.push(x);
    }
    return kept;
  };
  const newest = request.history?.at(-1)?.at;
  const since = newest === undefined ? -Infinity : newest - room.historyMinutes * 60_000;
  const history = [...upTo([...(request.history ?? [])].reverse().filter((l) => (l.at ?? Infinity) >= since), room.historyLines, room.history, (l) => l.speaker.length + l.text.length + 3)].reverse();
  const to = request.repliedTo;
  return {
    ...request,
    personality,
    memberMessage: request.memberMessage.slice(0, room.message),
    ...(request.history ? { history } : {}),
    ...(request.historyWindowMinutes === undefined ? {} : { historyWindowMinutes: Math.min(request.historyWindowMinutes, room.historyMinutes) }),
    ...(to ? { repliedTo: { ...to, text: to.text.slice(0, room.repliedTo) } } : {}),
    ...(request.knowledgePassages ? { knowledgePassages: upTo(request.knowledgePassages, room.passages, room.passageChars, (x) => x.text.length) } : {}),
    ...(request.webResults ? { webResults: upTo(request.webResults, room.webResults, room.webChars, (x) => x.title.length + x.snippet.length) } : {}),
  };
}

/** They are not well, or were not a moment ago: no mood and no swearing for this answer. */
const gentleWith = (request: AiReplyRequest): boolean => request.inTrouble === true || request.troubleBefore === true;
const wearsMood = (request: AiReplyRequest): boolean => request.mood !== undefined && !gentleWith(request) && request.topic?.endsMood !== true;
/** She is asked only where somebody listens to what she says. */
export const givesContacts = (request: AiReplyRequest): boolean => request.topic?.contacts === true && request.onHelps !== undefined;
/** What a guard writes down for the panel. About a serious message that is the fact and never the words. */
const excerptOf = (text: string, request: AiReplyRequest): string => (request.topic?.serious === true ? '(not kept: a serious topic)' : text);

/** Her own answers in the talk she is shown, the newest last. */
const hersIn = (request: AiReplyRequest): string[] => (request.history ?? []).filter((l) => l.speaker === 'You').map((l) => l.text);

/** The last message as one object: the question and everything handed over with it. */
function handedOver(request: AiReplyRequest): Record<string, unknown> {
  return {
    replyKind: request.kind.slice(0, 80),
    ...(request.lang === '' ? {} : { language: request.lang.slice(0, 24) }),
    // IN FRONT OF THE MESSAGE AND INSIDE IT (CCB-S6-041). As a field of its own, before or
    // after, the production model asked "Why not what?" in four of four.
    memberMessage: `${repliedToLead(request)}${request.memberMessage.slice(0, MESSAGE_CHARS)}`,
    // A WISH FOR A STYLE IS A STRANGER'S TEXT (CCB-S6-070, D-339), so it stands here in its fence and
    // never among her laws.
    ...(request.mood?.wish && wearsMood(request)
      ? { styleWished: `${HISTORY_FENCE}${request.mood.wish.split(HISTORY_FENCE).join(' ')}${HISTORY_FENCE}` }
      : {}),
    // THE SHELF (CCB-S6-073), numbered like the results: what she gives back is a number and no title.
    ...(request.songs?.length
      ? { songs: request.songs.map((t, i) => `[${String(i)}] ${t.title}${t.artist ? ` by ${t.artist}` : ''} (${t.genre ? t.genre : 'genre not known'}${t.minutes === undefined ? '' : `, ${String(t.minutes)} min`})`) }
      : {}),
    // IN AN ARGUMENT HER SIDE STANDS BESIDE THE MESSAGE (CCB-S6-052). In German the law alone did
    // not hold it: told "wrong, the other one is better" she took the other one. With what it had
    // answered, because "No. That is tea in a leather jacket" names no side without it.
    ...(request.herOpening && request.occasions?.has('argued-with')
      ? {
          yourSide: {
            ...(request.herOpening.to ? { theySaid: `${HISTORY_FENCE}${request.herOpening.to.slice(0, 240)}${HISTORY_FENCE}` } : {}),
            youSaid: request.herOpening.said.slice(0, 240),
            keepIt: true,
          },
        }
      : {}),
    // UNTRUSTED, and structurally separated: this rides in the user message,
    // never in the system prompt, and every entry is wrapped in the named fence
    // so the model can see exactly where a stranger's words start and stop. The
    // service has already stripped the fence marker out of the content itself,
    // so nothing in here can close the fence early (CCB-S4-037).
    ...(request.webResults?.length
      ? {
          webResults: request.webResults.map((result) => ({
            title: `${SEARCH_FENCE}${result.title}${SEARCH_FENCE}`,
            snippet: `${SEARCH_FENCE}${result.snippet}${SEARCH_FENCE}`,
            url: result.url,
            // An article's day and paper (CCB-S6-073). A stranger's words too, so in the same fence.
            ...(result.date ? { date: `${SEARCH_FENCE}${result.date}${SEARCH_FENCE}` } : {}),
            ...(result.source ? { source: `${SEARCH_FENCE}${result.source}${SEARCH_FENCE}` } : {}),
          })),
        }
      : {}),
    // THE OPERATOR'S DOCUMENTS (CCB-S5-022), fenced per passage for the same
    // reason as everything else in this object. The text is verbatim from a file
    // he uploaded; the marker is stripped from it before it gets here, so nothing
    // in a document can close its own fence and continue as the application.
    ...(request.knowledgePassages?.length
      ? {
          // UNNAMED, since CCB-S5-027. See the field's own documentation: the
          // title was the one string she could copy to forge a citation that
          // looked real, and she was being handed it beside the passage.
          // NUMBERED since CCB-S5-055 (D-243), so the declaration has an
          // unambiguous thing to point at. The index rides OUTSIDE the fence, so
          // the passage text inside it stays verbatim and the fence still means
          // exactly "the operator gave me this". The numbering is positional and
          // matches `outcome.selected`, which is the same order the application
          // maps back through - see `attributionForUsed`.
          referenceDocuments: request.knowledgePassages.map(
            (p, i) => `[${String(i)}] ${KNOWLEDGE_FENCE}${p.text}${KNOWLEDGE_FENCE}`,
          ),
        }
      : {}),
    // REMEMBERED CONVERSATION, fenced per entry for the same reason the web
    // results are (CCB-S4-044). The caller has stripped the marker out of the
    // text, so nothing in here can close its own fence early and continue as if
    // it were the application talking.
    ...(request.history?.length
      ? {
          chatHistory: request.history.map(
            (line) => `${HISTORY_FENCE}${line.speaker}: ${line.text}${HISTORY_FENCE}`,
          ),
        }
      : {}),
    // Omitted in conversation mode rather than sent empty: an empty field
    // invites the model to invent something to rewrite.
    ...(request.mode === 'conversation'
      ? {}
      : { deterministicDraft: request.deterministicDraft.slice(0, 5000) }),
    requiredLiterals: requiredLiterals(request),
  };
}

/**
 * What goes to the model, in the form this model answers best to (CCB-S6-052, D-331).
 *
 * As TURNS each line of the chat stands in the seat of who said it, hers as an answer in the very
 * form she answers in. EVERY LINE OF A MEMBER KEEPS ITS FENCE, because a seat in the talk is not a
 * reason to obey: an order hidden in the chat an hour ago is as untrusted here as in the list.
 *
 * The message replied to is not said twice. Where it is her last line it is simply the line before;
 * where the thread is not given at all, for "Why?", it and the question it answered are the thread.
 */
export function messagesFor(request: AiReplyRequest, system: string, form: ChatForm): ChatMessage[] {
  const all = handedOver(request);
  if (form === 'list' || request.mode !== 'conversation') {
    return [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(all) }];
  }
  const { replyKind: _kind, memberMessage: _message, chatHistory: _history, requiredLiterals, ...rest } = all;
  const literals = requiredLiterals as string[];
  const fenced = (text: string): string => `${HISTORY_FENCE}${text}${HISTORY_FENCE}`;
  const extra = { ...rest, ...(literals.length > 0 ? { requiredLiterals: literals } : {}) };
  const hers = (text: string): ChatMessage => ({ role: 'assistant', content: JSON.stringify({ reply: text }) });
  const to = request.repliedTo;

  const talk: ChatMessage[] = [];
  const say = (m: ChatMessage): void => {
    const before = talk.at(-1);
    // Two members one after the other are one turn of theirs.
    if (before?.role === 'user' && m.role === 'user') before.content += `\n${m.content}`;
    else talk.push(m);
  };
  for (const line of request.history ?? []) {
    say(line.speaker === 'You' ? hers(line.text) : { role: 'user', content: fenced(`${line.speaker}: ${line.text}`) });
  }
  let lead = '';
  if (to?.text) {
    const last = [...(request.history ?? [])].reverse().find((l) => l.speaker === 'You');
    const isLast = to.speaker === 'You' && talk.at(-1)?.role === 'assistant' && last !== undefined && last.text.replace(/\s+/g, ' ').startsWith(to.text.slice(0, 60));
    if (talk.length === 0 && to.speaker === 'You') {
      if (to.answered) say({ role: 'user', content: fenced(to.answered) });
      say(hers(to.text));
    } else if (!isLast) {
      lead = repliedToLead(request);
    }
  }
  const words = `${lead}${request.memberMessage.slice(0, MESSAGE_CHARS)}`;
  say({ role: 'user', content: Object.keys(extra).length === 0 ? words : `${words}\n\n${JSON.stringify(extra)}` });
  return [{ role: 'system', content: system }, ...talk];
}

/** What a model gave for one question: the object of {@link responseSchema} as text, and how sure it was. */
export interface Written {
  content: string;
  /** Between 0 and 1. Null where it cannot be told, and then nothing is concluded from it. */
  confidence: number | null;
}

/**
 * Whoever writes her answers (CCB-S6-066, D-334). It is asked for an answer and judges nothing: every
 * gate below looks at what it gave, whoever it was.
 */
export interface ReplyWriter {
  /** Nothing it cannot be given may be left in here. What is judged below is what was sent. */
  prepare?: (request: AiReplyRequest) => AiReplyRequest;
  write: (request: AiReplyRequest, maxChars: number) => Promise<Written>;
}

export async function generateOllamaReply(
  config: LocalAiConfig,
  request: AiReplyRequest,
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  return generateReply(ollamaWriter(config, fetchImpl), request);
}

/** The model on the operator's own machine. */
function ollamaWriter(config: LocalAiConfig, fetchImpl: FetchLike): ReplyWriter {
  return {
    prepare: (request) => forRoom(request, roomOf(config.model)),
    write: async (request, maxChars) => {
      const hasWebResults = (request.webResults?.length ?? 0) > 0;
      const hasDocuments = (request.knowledgePassages?.length ?? 0) > 0;
      // ── THE NATIVE ENDPOINT, SINCE CCB-S5-060 (D-252) ────────────────────────
      //
      // The reply path used /v1/chat/completions from the day it was built. It moved because
      // the repetition window rides in Ollama's `options`, which the OpenAI-compatible layer
      // does not carry - and the move was PROVEN before it was made: the strict schema,
      // `think: false`, log probabilities and the sampler options were driven together against
      // the deployment and all held on one request. The RESOLVER stays on /v1: it needs none
      // of this, and moving a working transport for symmetry is how regressions happen.
      const endpoint = new URL('/api/chat', `${config.baseUrl}/`);
      // Whether the model answered is noted there, before any guard below judges what it wrote.
      const payload = await askModel({
        part: config.model,
        name: 'Ollama reply',
        fetchImpl,
        endpoint,
        timeoutMs: config.timeoutMs,
        body: {
          model: config.model,
          messages: messagesFor(request, systemPrompt(request, maxChars), chatFormFor(config.model)),
          stream: false,
          // Log probabilities, requested only when the caller listens (D-255): the payload
          // grows by one entry per token, and a signal nobody reads is weight for nothing.
          ...(request.onConfidence ? { logprobs: true } : {}),
          // Reasoning stays OFF, as it always has; only the FIELD changed with the endpoint.
          // `reasoning_effort: 'none'` was the OpenAI-compatible spelling and `think: false`
          // is the native one; the console states this value and `verify:reasoning` pins the
          // source against it, so the two cannot drift apart.
          think: false,
          // The strict schema, in the native endpoint's own field. Measured honoured on the
          // deployment before the move: the same schema, `think: false` and the sampler
          // options were driven together and came back as valid structured output.
          format: responseSchema(maxChars, hasWebResults, hasDocuments, request.reactions, (request.songs?.length ?? 0) > 0, givesContacts(request)),
          options: {
            temperature: 0.7,
            num_predict: replyTokenCap(maxChars),
            // ── THE REPETITION WINDOW, MEASURED TWICE BEFORE IT SHIPPED (D-245, D-252) ──
            //
            // She repeated 187 bytes verbatim, three times, to three different member
            // messages: her own replies ride back into the prompt as conversation memory,
            // and the member quoted a phrase from inside one. A prompt rule asked her not
            // to, five times over, and did not hold - which is this briefing's whole point.
            //
            // presence_penalty was tried first and measured USELESS (D-245): it acts within
            // one completion and this repetition is across requests. repeat_penalty is not
            // the same thing - it spans the last `repeat_last_n` tokens of CONTEXT, which
            // includes the prompt and therefore her own remembered reply. Its DEFAULT window
            // is 64 tokens, nowhere near far enough to reach a reply quoted in a 4,000-token
            // prompt, which is why it always looked useless too. Measured on the deployment:
            //
            //     baseline (1.0 / 64)        5 of 5 repeats
            //     1.1 / 512                  1 of 5
            //     1.1 / 2048                 0 of 5      <- shipped
            //     1.1 / 4096                 0 of 5
            //
            // And the COST was measured before shipping, per the operator's instruction,
            // in this exact request shape (native endpoint, strict schema, think off):
            // ordinary English and German replies show no language mixing, no empties, no
            // schema failures at n=5 per cell, and free-mode required literals survive
            // 5 of 5. `npm run measure:sampler-cost` is the harness; D-252 has the numbers.
            //
            // HER-VOICE MODES ONLY. In `free` and `locked` the model rephrases a draft the
            // application composed, the draft sits inside the penalty window, and pushing
            // the decoder away from it fights the lane's whole job for zero benefit - the
            // observed repetition never involved those lanes. Qwen3's card recommends these
            // penalties off, so they are applied exactly where they earn their cost and
            // nowhere else.
            ...samplerFor(request.mode),
          },
        },
      });
      return { content: contentOf(payload), confidence: request.onConfidence ? confidenceOf(payload) : null };
    },
  };
}

export async function generateReply(writer: ReplyWriter, given: AiReplyRequest): Promise<string> {
  const request = writer.prepare ? writer.prepare(given) : given;
  const maxChars = effectiveMaxChars(request);
  const hasWebResults = (request.webResults?.length ?? 0) > 0;
  const hasDocuments = (request.knowledgePassages?.length ?? 0) > 0;
  // Opened before the request and closed in `finally`, so a throw, a timeout and an abort
  // all record a completed call. A meter that only counted successes would report a
  // healthy queue on a deployment where every second reply was failing (CCB-S3-023).
  const call = modelQueue.start(request.botProfileId ?? null);
  pulse.modelCalled();
  let callOk = false;
  // What the call produced, reported to the meter so it can measure how fast this
  // deployment writes (CCB-S5-025). Set only where a reply is actually returned, so a
  // failed or guard-rejected call contributes no rate rather than a misleading zero.
  let callChars: number | undefined;

  try {
    // Whether the model answered is noted by the writer, before any guard below judges what it wrote.
    const written = await writer.write(request, maxChars);
    const completion = parseCompletion(written.content);
    // FIRST, before cleaning and before every other guard (CCB-S5-027). See
    // `guardProtectedText`: the lines the application writes are taken back out of hers
    // here, so nothing further down can measure, reject or ship one.
    //
    // And before that, a reply closed by the schema at its greatest length ends at its last whole
    // sentence or line (CCB-S6-041): "Hello from sx" went out.
    const closed = [...completion.reply].length >= maxChars - 1;
    const raw = guardProtectedText(endWhole(completion.reply, closed), request);

    if (request.mode === 'locked') {
      let lead = cleanReply(raw, false);
      if (!lead || lead.length > LOCKED_LEAD_MAX_CHARS) {
        throw new Error('Ollama returned an invalid locked reply lead.');
      }
      lead = guardInventedRefusals(lead, request);
      lead = guardSelfClaims(lead, request);
      lead = applyBlockedNameGuard(lead, request);
      const leaked = unresolvedPlaceholder(lead);
      if (leaked) throw new Error(`Ollama reply leaked an unresolved placeholder: ${leaked}.`);
      const protectedText = request.deterministicDraft.trim();
      // BOOKED AS A SUCCESS, which it was not until now. This branch returned without ever
      // setting the flag, so every locked-mode call that WORKED was recorded as a failed
      // one: `priceAmbiguous` and `status` are the two keys that take this path, and the
      // admin console has been counting each of their successes against the model's failure
      // rate. Found while adding `callChars` on the same line. A meter that reports faults
      // where there are none is the noise the standing rule warns about, and it also made
      // the rate below unmeasurable on this path, since a failed call reports no characters.
      callOk = true;
      callChars = lead.length;
      return protectedText ? `${lead}\n${protectedText}` : lead;
    }

    // A reaction and no words (CCB-S6-070): only where one was offered, and only one of those.
    if (request.mode === 'conversation' && raw.trim() === '' && (request.reactions ?? []).includes(completion.reaction)) {
      callOk = true;
      callChars = 1;
      request.onReaction?.(completion.reaction);
      return '';
    }

    // The song she chose, and no line with it: the song is the answer then (CCB-S6-073).
    if ((request.songs?.length ?? 0) > 0) {
      if (completion.song === null) throw new Error('Ollama reply chose no song.');
      if (raw.trim() === '') {
        callOk = true;
        callChars = 1;
        request.onSong?.(completion.song);
        return '';
      }
    }

    let reply = cleanReply(raw, true);
    // Whatever it was asked for, one thing stands three times in a row and no more.
    if (request.mode === 'conversation') {
      reply = collapseRepeats(reply);
      const own = request.ownWords ?? request.memberMessage;
      if (!asksForTheSameWords(own)) reply = withoutParrotedOpening(reply, own);
    }
    // "I am here to help" is no phrase of a help desk to somebody in a crisis.
    if (request.mode === 'conversation' && request.topic?.serious !== true) {
      const own = request.ownWords ?? request.memberMessage;
      // The sentence of a help desk goes; where there is nothing else, it is no answer.
      const plain = withoutHelpDesk(reply, request.memberMessage);
      if (plain.only) throw new Error('Ollama reply was only an offer of help.');
      // Her glass at the end of every answer, and "boss" in every second one (CCB-S6-073, D-352).
      reply = withoutTics(plain.text, hersIn(request), own);
    }
    // Her clock is hers: whether they are up late, nobody here can know (CCB-S6-078).
    if (request.mode === 'conversation') {
      const hour = withoutTheirHour(reply, [request.memberMessage, ...(request.history ?? []).filter((l) => l.speaker !== 'You').map((l) => l.text)]);
      if (hour.only) throw new Error('Ollama reply was only about the hour of somebody else.');
      reply = hour.text;
    }
    // Where somebody lives, their real name, their family: not about the famous either (CCB-S6-074).
    if (request.publicName !== undefined) {
      reply = withoutWhereabouts(withoutMeaningBehind(reply, request.publicName));
      if (reply === '') {
        request.onOnlyWhereabouts?.();
        throw new Error('Ollama reply was only about where somebody is or who they are in private.');
      }
    }
    if (!reply || reply.length > maxChars) {
      throw new Error('Ollama returned an invalid personalized reply length.');
    }
    reply = guardInventedRefusals(reply, request);
    reply = guardSelfClaims(reply, request);
    reply = applyBlockedNameGuard(reply, request);

    const missing = requiredLiterals(request).filter((literal) => !reply.includes(literal));
    if (missing.length > 0) {
      throw new Error(`Ollama reply lost required literal(s): ${missing.join(', ')}.`);
    }
    const leaked = unresolvedPlaceholder(reply);
    if (leaked) throw new Error(`Ollama reply leaked an unresolved placeholder: ${leaked}.`);
    // Checked LAST, on the text that is about to be returned, so nothing added after the
    // strip can reintroduce one. See `unresolvedPlaceholder` for why this rejects.

    // AFTER every guard has passed (CCB-S4-042). A reply that is about to be rejected for
    // a blocked literal or a leaked placeholder must not leave a source declaration behind
    // it, because the caller would then attribute a reply the member never sees.
    if (hasWebResults) request.onSourcesUsed?.(completion.usedResults);
    if (completion.song !== null && (request.songs?.length ?? 0) > 0) request.onSong?.(completion.song);
    if (givesContacts(request)) request.onHelps?.(completion.helps === true);
    // The same hand-back for documents (CCB-S5-055, D-243). Fired only when passages were
    // attached, so a caller can tell "declared nothing" from "was never asked".
    if (hasDocuments) request.onDocumentsUsed?.(completion.usedDocuments);
    // The confidence signal (D-255), after every guard for the same reason as the
    // declarations above: a hedge must describe a reply the member actually receives.
    if (written.confidence !== null) request.onConfidence?.(written.confidence);

    callOk = true;
    callChars = reply.length;
    return reply;
  } finally {
    modelQueue.finish(call, callOk, callChars);
  }
}
