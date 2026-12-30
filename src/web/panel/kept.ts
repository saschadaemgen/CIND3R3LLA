/**
 * What the frame of every page asks and what rarely changes, kept for a few seconds (CCB-S6-059).
 *
 * One of these belongs to one server. Every request that changes something throws all of it away,
 * when it comes in and when it is answered, so nobody sees the state from before their own press.
 * What waits for the operator (requests, reports) is not in here: that comes from members.
 */

const HOLD_MS = 5_000;

export class Kept {
  private readonly held = new Map<string, { until: number; value: Promise<unknown> }>();

  get<T>(name: string, read: () => Promise<T>): Promise<T> {
    const had = this.held.get(name);
    if (had && had.until > Date.now()) return had.value as Promise<T>;
    const value = read();
    const entry = { until: Date.now() + HOLD_MS, value };
    this.held.set(name, entry);
    // A question that failed is asked again and not remembered as an answer.
    value.catch(() => {
      if (this.held.get(name) === entry) this.held.delete(name);
    });
    return value;
  }

  forget(): void {
    this.held.clear();
  }
}
