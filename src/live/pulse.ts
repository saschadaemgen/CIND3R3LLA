/**
 * That something happened, and in which group (CCB-S6-042, D-304). For the line under the name in
 * the Admin Panel's menu, and for nothing else.
 *
 * What is kept is a moment, a kind and a group's number. No text, no member and no message: there is
 * no parameter that could take one. It lives in memory, holds the last minute and is gone with the
 * process.
 *
 *   arrived    a message of a member came into one of her groups
 *   working    from the first call to the model for a message until she is done with it
 *   sent       an answer of hers left
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export interface Beat {
  at: number;
  kind: 'in' | 'out';
  groupId: number;
}

export interface Span {
  from: number;
  /** Null while she is still at it. */
  to: number | null;
  groupId: number;
}

const KEEP_MS = 60_000;
/** A busy group must not make the list grow without bound within the minute. */
const KEEP_MOST = 400;

export class Pulse {
  private beats: Beat[] = [];
  private spans: Span[] = [];
  /** Messages seen lately: two of her bots in one room hear the same message. */
  private seen = new Map<string, number>();
  private readonly message = new AsyncLocalStorage<{ groupId: number; span: Span | null }>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** `key` tells one message from another where the wire gave it one; it is not handed on. */
  arrived(groupId: number, key: string | null): void {
    const at = this.now();
    if (key !== null) {
      if (this.seen.has(key)) return;
      this.seen.set(key, at);
    }
    this.push({ at, kind: 'in', groupId });
  }

  sent(groupId: number): void {
    this.push({ at: this.now(), kind: 'out', groupId });
  }

  /** Runs the handling of one message, so that a call to the model inside it knows its group. */
  async handling<T>(groupId: number, run: () => Promise<T>): Promise<T> {
    const about: { groupId: number; span: Span | null } = { groupId, span: null };
    try {
      return await this.message.run(about, run);
    } finally {
      if (about.span) about.span.to = this.now();
    }
  }

  /** The model is asked. Outside the handling of a message (a check, a preview) it says nothing. */
  modelCalled(): void {
    const about = this.message.getStore();
    if (!about || about.span) return;
    about.span = { from: this.now(), to: null, groupId: about.groupId };
    this.spans.push(about.span);
  }

  /** What happened since, and what she is at now, oldest first. */
  since(from: number): { beats: Beat[]; spans: Span[] } {
    this.prune();
    return {
      beats: this.beats.filter((b) => b.at >= from),
      spans: this.spans.filter((s) => s.to === null || s.to >= from),
    };
  }

  private push(beat: Beat): void {
    this.beats.push(beat);
    this.prune();
  }

  private prune(): void {
    const old = this.now() - KEEP_MS;
    this.beats = this.beats.filter((b) => b.at >= old).slice(-KEEP_MOST);
    this.spans = this.spans.filter((s) => s.to === null || s.to >= old).slice(-KEEP_MOST);
    for (const [key, at] of this.seen) if (at < old) this.seen.delete(key);
  }
}

export const pulse = new Pulse();
