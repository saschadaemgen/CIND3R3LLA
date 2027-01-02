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
  /** As the file's tag says it, and how long it is. What a choice can go by (CCB-S6-073). */
  genre?: string | null;
  minutes?: number;
  /** Absent is a song. An audiobook or a spot is played when it is named and never chosen. */
  kind?: string;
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

/* ── The choice is left to her (CCB-S6-073, D-350) ─────────────────────────── */

const w = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu');

/** What is asked for instead of a title: "something with bass", "a calm song", "was Ruhiges". */
const OPEN =
  /^(?:something|anything|whatever|sth|etwas|was|irgend\s?(?:et)?was|irgend\s?ein\p{L}*|music|musik|some (?:\p{L}+ ){0,2}(?:music|songs?|tracks?|tunes?)|(?:a|an|one|another|your|any) (?:[\p{L}-]+ ){0,4}(?:song|track|tune|one)|(?:one|any) of your (?:\p{L}+ )?(?:songs|tracks|tunes)|ein(?:en|e|s)? (?:[\p{L}-]+ ){0,4}(?:lied|song|st(?:ü|ue)ck|titel|track|nummer)|dein\p{L}* (?:\p{L}+ )?(?:lied|song|st(?:ü|ue)ck)|(?:\p{L}+ )?(?:music|musik))(?![\p{L}\p{N}])/iu;
/** A source or a name follows, and the ladder below knows both. */
const NAMED_AFTER = /(?<!\p{L})(?:from|off|on|aus|von|vom|called|named|namens|genannt)(?!\p{L})/iu;
const LEAVES_IT = w(
  "(?:you|u) (?:can )?(?:pick|choose|decide)(?: (?:one|something|a (?:song|track)|for (?:me|us)))?|your (?:pick|choice|call|turn)|pick (?:one|something|a (?:song|track)|for (?:me|us))|surprise (?:me|us)|dealer'?s choice|" +
    "(?:such|such[e]?st) (?:du |dir |mir |uns )*(?:mal |doch |einfach |bitte )*(?:was|etwas|eins|einen|ein (?:lied|song))(?: \\p{L}+){0,2} aus|du (?:entscheidest|suchst aus|darfst (?:aussuchen|entscheiden|w(?:ä|ae)hlen)|w(?:ä|ae)hlst)|entscheide du|w(?:ä|ae)hl du|deine (?:wahl|entscheidung)|(?:ü|ue)berrasch\\p{L}* (?:mich|uns)",
);
const WISHES = /^(?:(?:please|bitte|ok|okay|then|dann|and|und|hey|so|now|jetzt)[\s,]+)*(?:(?:i|we)(?:'d| would)? (?:want|need|like|love|feel like)|(?:ich|wir) (?:will|wollen|brauche\p{L}*|m(?:ö|oe)chte\p{L}*|h(?:ä|ae)tte\p{L}* (?:gern\p{L}* |lieber )?)|give (?:me|us)|gib (?:mir|uns)|something|etwas|was|a bit of|mehr|more|lieber)(?!\p{L})/iu;
const MUSIC_WORD = w('music|songs?|tracks?|tunes?|playlists?|musik|lied(?:er)?|musikst(?:ü|ue)ck|dj|play|put on|spiel\\p{L}*|auflegen|leg auf');
/** How music can be. By itself it may be about anything, so it counts beside another sign only. */
const SOUND = w(
  'bass|basses|beats?|calm\\p{L}*|quiet\\p{L}*|chill\\p{L}*|relax\\p{L}*|slow\\p{L}*|loud\\p{L}*|heavy|heavier|upbeat|energetic|dance\\p{L}*|danceable|groov\\p{L}*|melanchol\\p{L}*|dreamy|ruhig\\p{L}*|leise\\p{L}*|laut\\p{L}*|wumms|wums|bumms|tanz\\p{L}*|melancholisch\\p{L}*|entspann\\p{L}*|einschlafen|sad|sadder|happy|dark\\p{L}*|traurig\\p{L}*|fröhlich\\p{L}*|düster\\p{L}*|party',
);

/** "Put some music on", "drop a track", "mach mal Musik an", "mets de la musique": any of it will do (CCB-S6-078). */
const PUTS_ON =
  /(?<!\p{L})(?:(?:put|start|drop|throw|turn|stick)\s+(?:(?:on|us|me|some|a|another|any|in|the)\s+){0,3}(?:music|musik|songs?|tracks?|tunes?)|(?:mach|leg|schmei(?:ß|ss)|spiel|spil|dreh)e?\s+(?:(?:mal|bitte|uns|mir|doch|etwas|ein|einen|eine|die)\s+){0,4}(?:musik|song|lied|track|platte)|(?:mets|lance|joue|passe|pon|ponme|ponnos|toca|metti|suona|zet|speel|pu(?:ś|s)(?:ć|c)|w(?:ł|l)(?:ą|a)cz|увімкни|постав|включи|поставь)\s+(?:(?:de la|une|nous|un po' di|una|un|algo de|algune?|wat|jak(?:ą|a)(?:ś|s)|якусь|какую-нибудь)\s+){0,2}(?:musique|chanson|m(?:ú|u)sica|canci(?:ó|o)n|canzone|muziek|muzyk\p{L}*|piosenk\p{L}*|музик\p{L}*|пісн\p{L}*|музык\p{L}*|песн\p{L}*))(?!\p{L})/iu;

/** Was there talk of music in this text? */
export const speaksOfMusic = (text: string): boolean => MUSIC_WORD.test(text) || w('bass|genres?').test(text);

/**
 * Is the choice of a song left to her? `onMusic`: the talk was about music a moment ago. A title, a
 * playlist or an artist is no such wish, and neither is a question what she has.
 */
export function leavesTheChoice(instruction: string, onMusic: boolean): boolean {
  if (PUTS_ON.test(instruction) && !NAMED_AFTER.test(instruction.replace(/\s+on(?![\p{L}]).*$/iu, ''))) return true;
  const parts = instruction.split(/(?<=[.!?;])\s+/u).map((p) => p.trim()).filter((p) => p !== '');
  for (const part of parts) {
    const asked = parsePlayRequest(part);
    if (asked !== null && OPEN.test(asked) && !NAMED_AFTER.test(asked)) return true;
  }
  const ofMusic = onMusic || MUSIC_WORD.test(instruction) || SOUND.test(instruction);
  if (LEAVES_IT.test(instruction) && ofMusic) return true;
  // "Something calm, please", said while they talk about music.
  return parts.some((p) => WISHES.test(p) && !p.endsWith('?') && ((MUSIC_WORD.test(p) && SOUND.test(p)) || (onMusic && SOUND.test(p))));
}

/** Does this ask what she has, or what can be played? */
const HOLDS =
  /(?<!\p{L})(?:(?:do|did) you (?:have|hold|keep|own)|have you got|you got|what(?: \p{L}+){0,4} (?:do|can) you (?:\p{L}+ )?(?:have|play|hold|got|offer)|what(?:'?s| is) (?:in|on) your|library|collection|repertoire|(?:hast|kennst|spielst) du|gibt(?:'?s| es)|kannst du (?:\p{L}+ ){0,3}spielen|bibliothek|sammlung|auswahl|which (?:songs?|tracks?|genres?|music|playlists?)|how many|welche\p{L}* (?:songs?|lieder|musik|genres?|titel|playlists?)|wie ?viele?)(?!\p{L})/iu;
export const asksWhatSheHolds = (text: string): boolean => HOLDS.test(text);

/** A title in quotation marks that is on no shelf of hers, or null. What she says of a song is read with it. */
export function titleNotHeld(line: string, tracks: readonly LibraryTrack[]): string | null {
  for (const m of line.matchAll(/["“”„«»]([^"“”„«»]{2,80})["“”„«»]/gu)) {
    const said = normal(m[1] ?? '');
    if (said !== '' && !tracks.some((t) => normal(t.title).includes(said) || said.includes(normal(t.title)))) return m[1] ?? '';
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
