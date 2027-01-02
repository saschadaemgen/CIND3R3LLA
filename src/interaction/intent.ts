/**
 * The intent contract (CCB-S3-002 §3, §8).
 *
 * This file defines WHAT a resolver may say, not HOW it decides. The rule engine
 * in `rules.ts` is one implementation; a later briefing swaps in a local AI brain
 * behind the same signature with the rules as the automatic fallback. Callers
 * import `resolver.ts` and never the engine directly, so that swap touches no
 * caller.
 *
 * The catalog is CLOSED: nothing outside {@link INTENTS} may ever be produced.
 * `resolver.ts` re-validates every result against it, which matters most for the
 * AI implementation — a model that invents an intent must be treated as having
 * said UNKNOWN, not as having authorised something.
 *
 * A resolver NEVER executes anything. It reports what it believes was meant;
 * the engine performs the action and the existing consent code enforces the
 * rules. That separation is mandatory and must survive the AI swap.
 */

export const INTENTS = [
  'PUBLISH', // opt in
  'PUBLISH_ONE', // one post and no other (CCB-S6-078)
  'UNPUBLISH', // opt out / withdraw
  'DELETE', // erase what is held of me (CCB-S6-078)
  'TERMS', // I agree to the new terms, I want to be live again (CCB-S6-078)
  'NAME', // you may use my own name in public (CCB-S6-078)
  'NAME_BACK', // and no longer (CCB-S6-078)
  'STATUS', // what do you have on me
  'SEARCH', // find something in the archive
  'HELP', // what can you do
  'UNDO', // revert the last action
  'PRICE', // what is an asset worth (CCB-S3-004)
  'RESTORE', // bring hidden content back (CCB-S3-013)
  'LOOKUP', // look something up on the web (CCB-S4-037)
  'MUSIC', // the library: which playlists, what's on one, play something (CCB-S5-044)
  'MOOD', // be a diva, talk like a pirate, be yourself again (CCB-S6-070)
  'UNKNOWN', // not understood
] as const;

export type Intent = (typeof INTENTS)[number];

/**
 * Intents that are always available, whatever plugins are installed. The consent
 * intents live here because they are the product, not a capability bolted onto it.
 */
export const CORE_INTENTS: readonly Intent[] = [
  'PUBLISH',
  'PUBLISH_ONE',
  'UNPUBLISH',
  'DELETE',
  'TERMS',
  'NAME',
  'NAME_BACK',
  'STATUS',
  'SEARCH',
  'HELP',
  'UNDO',
  'RESTORE',
  'MOOD',
  'UNKNOWN',
];

/**
 * The catalog as it stands for ONE BOT: the core intents plus whatever plugins are
 * enabled for that bot (CCB-S3-004 §0, per bot since CCB-S5-021).
 *
 * `INTENTS` above is the compile-time closed set — it is what makes an invented
 * intent a type error. This is the runtime subset, and it is what the resolver
 * seam validates against, so a disabled plugin's intent is not merely unhandled
 * but absent: nothing can resolve to it.
 *
 * ── IT WAS MODULE STATE, AND THAT IS THE DEFECT CCB-S5-021 FIXES ─────────────
 *
 * This used to be a `let activeIntents` set with a `setActiveIntents` writer, which was
 * correct while a process hosted one bot and silently stopped being correct when it hosted
 * several: one catalog for the whole process means a plugin switched off for one bot is
 * still in every bot's vocabulary. A per-bot catalog cannot live in module state, so it
 * does not: it is built here and carried in {@link IntentContext}, which every resolver
 * already receives.
 *
 * The catalog is therefore a PARAMETER rather than an ambient fact, and `IntentContext`
 * requires it. That is deliberate and it is the D-164 lesson in another shape: an optional
 * field defaulting to a process-wide set would fail OPEN, handing a bot the deployment's
 * capabilities on any call site that forgot it, and nothing would say so.
 */
export function capabilityCatalog(extra: readonly Intent[]): Intent[] {
  return [...new Set<Intent>([...CORE_INTENTS, ...extra])];
}

/** True when `v` is an intent this catalog actually carries. */
export function inCatalog(catalog: readonly Intent[], v: unknown): v is Intent {
  return isIntent(v) && catalog.includes(v);
}

/** Intents that change consent, and therefore always require confirmation (§4.1). */
export const CONSENT_INTENTS: readonly Intent[] = ['PUBLISH', 'UNPUBLISH'];

export interface IntentSlots {
  /** SEARCH: what the member is looking for. */
  query?: string;
  /** PRICE: the asset being asked about, as the member wrote it. */
  base?: string;
  /**
   * PRICE: other words in the message that could be the asset, best first
   * (CCB-S3-006 §3). The resolver cannot know which symbols exist — that is the
   * registry's business — so it offers candidates and the price service prefers
   * whichever is already pinned. "one real bitcoin" therefore resolves to
   * Bitcoin rather than to an unknown token called "real".
   */
  baseAlternates?: string[];
  /** PRICE: the currency or asset to express it in. Defaults to the configured one. */
  quote?: string;
  /** PRICE: how much of the base asset. Defaults to 1. */
  amount?: number;
  /**
   * PUBLISH/UNPUBLISH: another member the instruction appears to target. Its
   * presence means REFUSE (§4.2) — consent is first-person only, even for admins.
   */
  targetName?: string;
  /** MOOD: the mood or the style in the words of the message, or "normal". */
  mood?: string;
  /** A wish: whose posts or whose name it is about, as the model that sorts reads it. */
  whose?: 'self' | 'other';
  /** NAME: what the sender says they are known for. */
  meaning?: string;
  /** MOOD: only for the one who asks, and not for the group. */
  onlyMe?: boolean;
}

export interface IntentResult {
  intent: Intent;
  /** 0..1. Below the context threshold the engine must treat this as UNKNOWN. */
  confidence: number;
  slots: IntentSlots;
  /** Language the instruction appeared to be in — persona replies follow it. */
  lang: string;
  /**
   * True when `lang` came from an UNAMBIGUOUS keyword-set match (CCB-S3-005
   * Addendum A): the winning language's best score strictly beat every other
   * language's. That is authoritative evidence of the member's language — stronger
   * than statistical detection, and independent of message length — so the engine
   * answers in `lang` rather than re-detecting. False (or absent) for UNKNOWN, for
   * a language-ambiguous match (a keyword identical in both, e.g. `status`/`undo`),
   * and for the conversion / carry-over paths, where the weighted contest and the
   * default stand as before.
   */
  langMatched?: boolean;
  /** The language as the sorting model heard it, any language and not only a shipped one (CCB-S6-052). */
  heard?: string;
  /** The sorting model heard somebody who is not well (CCB-S6-070). Never "no": only what it said. */
  trouble?: boolean;
  /** The topic of "Limits and help" the sorting model took it for (CCB-S6-068). Only one it was offered; 'none' where it looked and found none. */
  topic?: string;
  /**
   * What sorts the messages failed and the rules that stood in found nothing (CCB-S6-057): nobody
   * sorted this one, and no page may say that it was taken for something.
   */
  unsorted?: boolean;
}

export interface IntentContext {
  /** Confidence below which a result must be reported as UNKNOWN. */
  threshold: number;
  /** Language to assume when the instruction gives no clue. */
  defaultLanguage: string;
  /**
   * THE CATALOG THIS RESOLUTION MAY PRODUCE (CCB-S5-021).
   *
   * One bot's capabilities: the core intents plus the intents of the plugins enabled for
   * THAT bot. Required, not optional, so a call site cannot silently inherit a
   * deployment-wide set; see {@link capabilityCatalog}.
   */
  intents: readonly Intent[];
  /** The topics that are on, for a model that can name one beside the kind (CCB-S6-068). */
  topics?: readonly { id: string; belongs: string }[];
}

export interface IntentResolver {
  /** Identifies the implementation in logs (`rules`, later `ai`). */
  readonly name: string;
  resolve(text: string, ctx: IntentContext): Promise<IntentResult>;
  /**
   * What an answer to "what are you known for?" says, where the fixed rules cannot tell (CCB-S6-078). It is
   * shown to the member in a question before anything is done with it. Without a model there is none.
   */
  meaning?(text: string, lang: string): Promise<MeaningRead>;
}

/** An answer about what somebody is known for. `other`: it is about something else. */
export type MeaningRead = { kind: 'meaning'; meaning: string } | { kind: 'no' } | { kind: 'other' };

export function unknownResult(lang: string): IntentResult {
  return { intent: 'UNKNOWN', confidence: 0, slots: {}, lang };
}

/** True when `v` is a member of the closed catalog. */
export function isIntent(v: unknown): v is Intent {
  return typeof v === 'string' && (INTENTS as readonly string[]).includes(v);
}
