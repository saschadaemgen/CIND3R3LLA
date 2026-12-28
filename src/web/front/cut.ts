/**
 * The first `max` characters of a text, never half of one (CCB-S6-043).
 *
 * An emoji is two of what `slice` counts. Cut between them, `encodeURIComponent` throws, and one
 * such post took down every page that listed it.
 */
export function cut(text: string, max: number): string {
  const head = text.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head;
}
