/**
 * For whom a model is asked (CCB-S6-066, D-335).
 *
 * Only a message that was said to her may leave this machine. So the engine opens this around the
 * handling of such a message, and the one place that sends asks for it. NOTHING OPEN MEANS NOTHING
 * SENT: a call from a job, a page or a part written later that does not say whose message it answers
 * is refused, and not forgotten.
 *
 * It is carried beside the calls and not through them, because sorting and answering are asked for in
 * a dozen places and one that forgot to pass it on would send a name.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export interface SaidToHer {
  /** One member in one group, for the limit in an hour. Never sent. */
  who: string;
  /** Every name of a member that is known here. They are taken out of whatever is sent. */
  names: () => Promise<readonly string[]>;
  /** Fingerprints of names that are not readable here any more. What fits one is taken out as well. */
  marks?: () => Promise<ReadonlySet<string>>;
  /** Ids that may stand in a text by accident. Taken out as well. */
  ids: readonly string[];
  /**
   * Tells the group once that her answers are worded elsewhere from now on, and says since when.
   * What was said before that moment is not sent. Null: it could not be said, so nothing is sent.
   */
  told: () => Promise<number | null>;
  /** Set once this message has been counted for the hour. */
  counted?: boolean;
  /** What its calls cost so far, in millionths of a US dollar. For whoever asks from the panel. */
  micro?: number;
}

/** What the engine asks for while a model of somebody else words her answers. For one bot. */
export interface OutsideModel {
  /** Names of members that are known here, apart from the one who wrote. */
  names: (groupId: number) => Promise<readonly string[]>;
  /** Fingerprints of the names of members whose messages were emptied. */
  marks?: () => Promise<ReadonlySet<string>>;
  /** Since when this group knows of it. `say` sends the notice where it does not yet. */
  told: (groupId: number, say: () => Promise<boolean>) => Promise<number | null>;
}

const open = new AsyncLocalStorage<SaidToHer | null>();

export const saidToHer = (): SaidToHer | null => open.getStore() ?? null;

export function whileAnswering<T>(message: SaidToHer | null, work: () => Promise<T>): Promise<T> {
  return open.run(message, work);
}
