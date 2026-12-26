/**
 * Sentences removed because they claimed something about herself that is not so
 * (CCB-S6-024): an offer of an ability she does not have, or a question waved away.
 *
 * The fourth log of this shape, beside `forgery-log.ts`, `blocked-name-log.ts` and
 * `invented-refusal-log.ts`, and for the reason stated once in the first of them: a guard
 * that quietly rewrites her words hides a fault by design, so every removal is counted
 * where the operator can see it, with the sentence, because a bare number cannot be
 * judged. What is kept is HER OUTPUT only, never the member's message.
 *
 * IN MEMORY ONLY, capped, gone on restart. Diagnostics, not a record.
 */

export interface SelfClaimEvent {
  /** Epoch ms. */
  at: number;
  botProfileId: number | null;
  /** Which lane she was speaking in. */
  kind: string;
  /** What was wrong with the sentence. */
  what: 'false-offer' | 'brush-off';
  /** For a false offer: the ability she offered and does not have. */
  ability: string | null;
  /**
   * What it cost the member. `stripped` means the rest of the reply shipped; `draft` and
   * `silence` mean nothing was left and the caller fell back, as the name guard records.
   */
  cost: 'stripped' | 'draft' | 'silence';
  /** The sentence that was removed. Bounded. */
  text: string;
}

const LIMIT = 50;
const MAX_EXCERPT = 240;

const buffer: SelfClaimEvent[] = [];
let total = 0;

export function recordSelfClaim(entry: SelfClaimEvent): void {
  total += 1;
  buffer.unshift({ ...entry, text: entry.text.slice(0, MAX_EXCERPT) });
  if (buffer.length > LIMIT) buffer.length = LIMIT;
}

/** Most recent first. */
export function recentSelfClaims(limit = LIMIT): SelfClaimEvent[] {
  return buffer.slice(0, limit);
}

/** Since boot; the buffer is capped and this is not. */
export function selfClaimCount(): number {
  return total;
}

/** Test hook - the harness asserts on a clean buffer. */
export function clearSelfClaims(): void {
  buffer.length = 0;
  total = 0;
}
