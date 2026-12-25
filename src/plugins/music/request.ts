/**
 * What song is meant (CCB-S6-017). Pure: a sentence and her library in, an answer out.
 *
 * A live model called "can y play Tor only 4 me ?" conversation, and the library searched for
 * "latest track from the SimpleGo OST 4 me" as one title. So the play request and the match
 * against what she holds are decided here, in code.
 */

export interface LibraryTrack {
  id: number;
  title: string;
  artist: string | null;
}

export interface Library {
  tracks: LibraryTrack[];
  /** In shown order; `addedAt` is when the track joined the playlist, in epoch ms. */
  playlists: { name: string; tracks: { id: number; addedAt: number }[] }[];
  genres: string[];
}

export type Resolved =
  /** One track is meant. */
  | { kind: 'track'; id: number }
  /** Several fit: she asks, with these. */
  | { kind: 'ask'; ids: number[] }
  /** A playlist was named: anything from it. */
  | { kind: 'playlist'; name: string }
  /** A playlist, genre or artist by its own name, which the older ladder serves. */
  | { kind: 'named' }
  /** A position in a playlist that is not there. */
  | { kind: 'no-position' }
  | { kind: 'none'; closest: number[] };

const LEAD =
  /^(?:(?:hey|hi|yo|ok|okay)\s+)?(?:(?:pls|plz|please|bitte)\s+)?(?:(?:can|could|would|will)\s+(?:you|u|y|ya)\s+)?(?:(?:pls|plz|please)\s+)?/;

const VERBS: readonly RegExp[] = [
  /^(?:play|put on)\s+(.+)$/,
  /^(?:let me hear|can i hear|could i hear|i want to hear|i wanna hear|i would like to hear|i'd like to hear)\s+(.+)$/,
  /^(?:spiele?)\s+(.+)$/,
  /^(?:kannst|könntest|koenntest|magst|willst)\s+du\s+(.+?)\s+(?:spielen|abspielen|auflegen|anmachen)$/,
  /^(?:leg|lege)\s+(.+?)\s+auf$/,
  /^(?:mach|mache)\s+(.+?)\s+an$/,
  /^(?:ich (?:will|möchte|moechte|würde gern|wuerde gern)|lass mich)\s+(.+?)\s+(?:hören|hoeren)$/,
];

const AFTER_VERB = /^(?:(?:me|us|mir|uns|mal|doch|bitte|please|pls|plz)\s+)+/;
const TRAILING =
  /\s+(?:pls|plz|please|bitte|4 (?:me|us)|for (?:me|us|the room)|for me please|f(?:ü|ue)r (?:mich|uns)|now|jetzt|mal)$/;

/** The thing asked to be played, without the asking around it; null when nothing is asked. */
export function parsePlayRequest(instruction: string): string | null {
  const text = instruction
    .toLowerCase()
    .trim()
    .replace(/[?!.,]+$/g, '')
    .trim()
    .replace(LEAD, '');
  for (const verb of VERBS) {
    let target = verb.exec(text)?.[1]?.trim();
    if (target === undefined) continue;
    target = target.replace(AFTER_VERB, '').replace(/["'“”„?!.]/g, '').trim();
    for (let i = 0; i < 4 && TRAILING.test(target); i++) target = target.replace(TRAILING, '').trim();
    return target === '' ? null : target;
  }
  return null;
}

function normal(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function words(text: string): string[] {
  const n = normal(text);
  return n === '' ? [] : n.split(' ');
}

/** Words that may be in a request without naming anything. */
const FILLER = new Set([
  'the', 'a', 'an', 'of', 'from', 'by', 'with', 'one', 'track', 'song', 'tune', 'title', 'version',
  'der', 'die', 'das', 'den', 'ein', 'eine', 'einen', 'von', 'vom', 'aus', 'titel', 'lied', 'mit',
]);

/** Edit distance with a swap counted once, up to `max`. */
function near(a: string, b: string, max: number): boolean {
  if (a === b) return true;
  if (max === 0 || Math.abs(a.length - b.length) > max) return false;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) (d[0] as number[])[j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, d[i - 2]![j - 2]! + 1);
      }
      d[i]![j] = best;
    }
  }
  return d[a.length]![b.length]! <= max;
}

/** One small slip in a word of four letters or more; numbers must be right. */
function same(asked: string, held: string): boolean {
  const slip = asked.length >= 9 ? 2 : asked.length >= 4 && !/^\d+$/.test(asked) ? 1 : 0;
  return near(asked, held, slip);
}

/** The playlist a phrase names: its name, without or with the part in brackets. */
export function findPlaylist(library: Library, phrase: string): Library['playlists'][number] | null {
  const asked = words(phrase.replace(/\bplaylist\b/g, ' ')).filter((w) => !['the', 'die', 'der', 'das'].includes(w));
  if (asked.length === 0) return null;
  const hits = library.playlists.filter((p) => {
    const full = words(p.name);
    const short = words(p.name.replace(/\([^)]*\)/g, ' '));
    return [full, short].some(
      (held) => held.length === asked.length && held.every((w, i) => same(asked[i] as string, w)),
    );
  });
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/** Words most titles carry name nothing: "SimpleGo OST" is in nearly every one. */
function commonWords(tracks: readonly LibraryTrack[]): Set<string> {
  const count = new Map<string, number>();
  for (const t of tracks) for (const w of new Set(words(t.title))) count.set(w, (count.get(w) ?? 0) + 1);
  return new Set([...count].filter(([, n]) => tracks.length >= 4 && n > tracks.length / 2).map(([w]) => w));
}

/** The tracks a phrase fits: every naming word is in the title or the artist. */
function matching(tracks: readonly LibraryTrack[], phrase: string): LibraryTrack[] {
  const asked = words(phrase);
  const needed = asked.filter((w) => !FILLER.has(w));
  if (needed.length === 0) return [];
  const squashed = asked.join('');
  const exact = tracks.filter((t) => {
    const whole = words(t.title).join('');
    const bare = words(t.title.replace(/\([^)]*\)/g, ' ').replace(/^.*? - /, '')).join('');
    return whole === squashed || bare === squashed;
  });
  if (exact.length > 0) return exact;
  const common = commonWords(tracks);
  const fits = tracks.filter((t) => {
    const title = words(t.title);
    const artist = words(t.artist ?? '');
    let named = false;
    for (const w of needed) {
      const inTitle = title.find((h) => same(w, h));
      if (inTitle !== undefined) {
        if (!common.has(inTitle)) named = true;
      } else if (!artist.some((h) => same(w, h))) {
        return false;
      }
    }
    // The artist alone, or "simplego ost" alone, names no particular track.
    return named;
  });
  // A phrase that stands in the title as said beats the same words scattered through it.
  const said = fits.filter((t) => normal(t.title).includes(asked.join(' ')));
  return said.length > 0 ? said : fits;
}

function grams(text: string): Set<string> {
  const s = normal(text).replace(/ /g, '');
  const out = new Set<string>();
  for (let i = 0; i + 3 <= s.length; i++) out.add(s.slice(i, i + 3));
  return out;
}

/** Up to three titles that come near, for "did you mean". */
function closest(tracks: readonly LibraryTrack[], phrase: string): number[] {
  const common = commonWords(tracks);
  const needed = words(phrase).filter((w) => !FILLER.has(w) && !common.has(w));
  const asked = grams(needed.join(' '));
  if (needed.length === 0) return [];
  return tracks
    .map((t) => {
      const title = words(t.title).filter((w) => !common.has(w));
      // "darkness" comes near "dark": one word growing out of the other counts.
      const grown = (a: string, b: string): boolean => Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a));
      const shared = needed.filter((w) => w.length >= 3 && title.some((h) => same(w, h) || grown(w, h))).length;
      const held = grams(title.join(' '));
      const overlap = [...asked].filter((g) => held.has(g)).length;
      const score = shared / needed.length + (asked.size > 0 ? overlap / asked.size : 0);
      return { id: t.id, score };
    })
    .filter((x) => x.score >= 0.45)
    .sort((a, b) => b.score - a.score || a.id - b.id)
    .slice(0, 3)
    .map((x) => x.id);
}

const POSITION =
  /^(?:(?:the|a|den|die|das|der)\s+)?(latest|newest|most recent|last|first|neuest\w*|letzt\w*|erst\w*)(?:\s+(?:track|song|one|titel|lied))?(?:\s+(?:from|of|on|in|aus|von|vom)\s+(.+?))?(?:\s+(?:you (?:got|have)|du hast))?$/;
const NUMBERED =
  /^(?:(?:the|den)\s+)?(?:track|song|number|titel|lied|nummer)\s+(\d{1,3})\s+(?:from|of|on|in|aus|von|vom)\s+(.+)$/;
const ANY_FROM =
  /^(?:something|anything|one|a (?:song|track)|etwas|irgendwas|irgendetwas|eins|was)\s+(?:from|of|on|aus|von|vom)\s+(.+)$/;

export function resolvePlay(library: Library, phrase: string): Resolved {
  const none: Resolved = { kind: 'none', closest: [] };
  const newest = (list: { id: number; addedAt: number }[]): Resolved => {
    const top = [...list].sort((a, b) => b.addedAt - a.addedAt || b.id - a.id)[0];
    return top ? { kind: 'track', id: top.id } : none;
  };

  const numbered = NUMBERED.exec(phrase);
  if (numbered) {
    const list = findPlaylist(library, numbered[2] as string);
    if (!list) return none;
    const at = list.tracks[Number(numbered[1]) - 1];
    return at ? { kind: 'track', id: at.id } : { kind: 'no-position' };
  }
  const position = POSITION.exec(phrase);
  // "the last one you got" has no playlist; "Last Christmas" is not a position at all.
  if (position && (position[2] !== undefined || /(?:one|track|song|titel|lied|got|have|hast)$/.test(phrase))) {
    const first = /^(?:first|erst)/.test(position[1] as string);
    const from = position[2];
    if (from === undefined) {
      return first ? none : newest(library.playlists.flatMap((p) => p.tracks));
    }
    const list = findPlaylist(library, from);
    if (!list) return none;
    if (!first) return newest(list.tracks);
    const head = list.tracks[0];
    return head ? { kind: 'track', id: head.id } : none;
  }
  const anyFrom = ANY_FROM.exec(phrase);
  if (anyFrom) {
    const list = findPlaylist(library, anyFrom[1] as string);
    if (list) return { kind: 'playlist', name: list.name };
  }

  const list = findPlaylist(library, phrase);
  if (list) return { kind: 'playlist', name: list.name };
  const plain = words(phrase).join('');
  const names = [...library.genres, ...library.tracks.map((t) => t.artist ?? '')];
  if (names.some((n) => n !== '' && words(n).join('') === plain)) return { kind: 'named' };

  const fits = matching(library.tracks, phrase);
  if (fits.length === 1) return { kind: 'track', id: (fits[0] as LibraryTrack).id };
  if (fits.length > 1) return { kind: 'ask', ids: fits.slice(0, 5).map((t) => t.id) };
  return { kind: 'none', closest: closest(library.tracks, phrase) };
}
