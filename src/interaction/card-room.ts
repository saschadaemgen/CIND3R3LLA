/**
 * Does her model fit on the graphics card (CCB-S6-052, D-333)?
 *
 * A model that finds no room there is not refused: the model server puts a part of it into the
 * ordinary memory and it answers, many times slower, while the whole computer stands still. The
 * server says so when it is asked what it has loaded, and nobody asked it.
 *
 * ASKED ONLY AFTER A CALL OF HERS, once in a minute at most, and it is a question about the server
 * and never one to a model: it loads nothing. What was seen last is kept here and nowhere else, so
 * after a start it is not known until she has answered somebody.
 */

export interface CardRoom {
  model: string;
  /** The whole model with its memory of the talk, and what of it lies on the card. In bytes. */
  size: number;
  onCard: number;
  at: number;
}

const LOOK_AGAIN_MS = 60_000;
/** Below this it is rounding and not a part of the model. */
const WORTH_SAYING = 0.02;

let seen: CardRoom[] = [];
let lookedAt = Number.NEGATIVE_INFINITY;

export const cardRoom = (): readonly CardRoom[] => seen;
export function resetCardRoom(): void {
  seen = [];
  lookedAt = Number.NEGATIVE_INFINITY;
}

/** The models of hers that do not lie on the card as a whole, the fullest first. */
export const outsideTheCard = (models: readonly string[]): CardRoom[] =>
  seen.filter((m) => models.includes(m.model) && m.size > 0 && (m.size - m.onCard) / m.size > WORTH_SAYING);

export function readLoaded(body: unknown, at: number): CardRoom[] {
  const list = (body as { models?: unknown } | null)?.models;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry: unknown) => {
    const m = entry as { name?: unknown; size?: unknown; size_vram?: unknown };
    return typeof m.name === 'string' && typeof m.size === 'number' && typeof m.size_vram === 'number'
      ? [{ model: m.name, size: m.size, onCard: m.size_vram, at }]
      : [];
  });
}

/**
 * One look, when one is due. `answeredAt` is when a model of hers last answered. A server that does
 * not answer this question says nothing about the card, so the last answer stands no longer.
 */
export async function lookAtTheCard(ask: {
  baseUrl: string;
  answeredAt: number | null;
  now: number;
  fetchImpl: (input: string | URL, init?: RequestInit) => Promise<Response>;
}): Promise<boolean> {
  if (ask.answeredAt === null || ask.answeredAt <= lookedAt || ask.now - lookedAt < LOOK_AGAIN_MS) return false;
  lookedAt = ask.now;
  try {
    const res = await ask.fetchImpl(new URL('/api/ps', `${ask.baseUrl}/`), { signal: AbortSignal.timeout(5_000) });
    seen = res.ok ? readLoaded(await res.json(), ask.now) : [];
  } catch {
    // Whether the server is there at all is told by her calls (D-324), and not by this one.
    seen = [];
  }
  return true;
}

const GB = 1024 ** 3;
const inGb = (bytes: number): string => (bytes / GB).toFixed(1);

/** What the operator reads, and what helps. */
export function cardWords(m: CardRoom): { title: string; text: string } {
  return {
    title: 'Her model does not fit on the graphics card',
    text:
      `${inGb(m.size - m.onCard)} GB of ${m.model} (${inGb(m.size)} GB) lie outside the card, so she answers much more slowly and the computer has more to do. ` +
      'It helps to close whatever else uses the card, such as a game or a 3D program, or to choose the smaller model. Nothing is changed by itself.',
  };
}
