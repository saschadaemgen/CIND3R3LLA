/**
 * Text primitives for the interaction layer (CCB-S3-002): normalisation,
 * tokenisation with source offsets, and the fuzzy matcher shared by the
 * addressing model (§1) and the intent resolver (§3).
 *
 * Normalisation is deliberately aggressive so that a member's typing habits do
 * not decide whether Cinderella hears them: case is folded, German umlauts are
 * expanded the way people actually type them without a German keyboard
 * (ä→ae, ö→oe, ü→ue, ß→ss), remaining diacritics are stripped, and punctuation
 * is not part of a token. `veröffentliche` and `veroeffentliche` therefore
 * become the same string, which is what makes one keyword list cover both.
 *
 * Fuzziness is length-tiered: short words must match exactly (a one-character
 * slip in a three-letter word is a different word), longer ones tolerate more.
 */

import { tongueOfScript, tongueOfWords } from './tongues.js';

export interface Token {
  /** The token exactly as the member typed it (casing preserved). */
  raw: string;
  /** Normalised form — lowercase, umlaut-folded, diacritic-free, no apostrophes. */
  norm: string;
  /** Offset of the token's first character in the source text. */
  start: number;
  /** Offset one past the token's last character in the source text. */
  end: number;
}

const GERMAN_FOLD: [RegExp, string][] = [
  [/ä/g, 'ae'],
  [/ö/g, 'oe'],
  [/ü/g, 'ue'],
  [/ß/g, 'ss'],
];

/** Letters that have no combining mark to strip, as they are typed without them (CCB-S6-041). */
const PLAIN_FOLD: [RegExp, string][] = [
  [/ø/g, 'o'],
  [/ł/g, 'l'],
  [/æ/g, 'ae'],
  [/œ/g, 'oe'],
  [/[đð]/g, 'd'],
  [/þ/g, 'th'],
  [/ı/g, 'i'],
];

const APOSTROPHES = /['’ʼ]/g;

/**
 * Lowercases, expands German umlauts, then strips any remaining combining marks
 * (é→e). The umlaut expansion runs first on purpose: stripping marks first would
 * turn `ö` into `o`, so `veröffentliche` would no longer meet the way the same
 * word is typed on a non-German keyboard.
 */
export function fold(s: string): string {
  let out = s.toLowerCase();
  for (const [re, rep] of GERMAN_FOLD) out = out.replace(re, rep);
  for (const [re, rep] of PLAIN_FOLD) out = out.replace(re, rep);
  return out.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Normalises a whole phrase to a single space-separated string of tokens. */
export function normalize(s: string): string {
  return tokenize(s)
    .map((t) => t.norm)
    .join(' ');
}

// A token is a run of letters/digits, optionally carrying internal apostrophes
// so `what's` and `Cinderella's` stay ONE token. Keeping the possessive attached
// is what lets the addressing model reject `Cinderella's archive` (§1).
const TOKEN_RE = /[\p{L}\p{N}]+(?:['’ʼ][\p{L}\p{N}]+)*/gu;

/** Splits text into tokens, preserving each token's raw form and source offsets. */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    const raw = m[0];
    const start = m.index;
    out.push({
      raw,
      norm: fold(raw).replace(APOSTROPHES, ''),
      start,
      end: start + raw.length,
    });
  }
  return out;
}

/** Normalised token strings only — the form the keyword/phrase sets are built in. */
export function normTokens(text: string): string[] {
  return tokenize(text).map((t) => t.norm);
}

/**
 * Levenshtein distance with an early exit: once every cell in a row exceeds
 * `max` the true distance can only grow, so we stop and return `max + 1`.
 */
export function levenshtein(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (a === b) return 0;
  const al = a.length;
  const bl = b.length;
  if (Math.abs(al - bl) > max) return max + 1;
  if (al === 0) return bl;
  if (bl === 0) return al;

  let prev = new Array<number>(bl + 1);
  let cur = new Array<number>(bl + 1);
  for (let j = 0; j <= bl; j++) prev[j] = j;

  for (let i = 1; i <= al; i++) {
    cur[0] = i;
    let rowMin = i;
    const ac = a.charCodeAt(i - 1);
    for (let j = 1; j <= bl; j++) {
      const cost = ac === b.charCodeAt(j - 1) ? 0 : 1;
      const v = Math.min(
        (cur[j - 1] as number) + 1,
        (prev[j] as number) + 1,
        (prev[j - 1] as number) + cost,
      );
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return prev[bl] as number;
}

/**
 * How many character slips a word of this length may absorb. Short words get no
 * slack at all — `cin` and `bin` are different words, not a typo of each other.
 */
export function maxDistanceFor(len: number): number {
  if (len <= 3) return 0;
  if (len <= 6) return 1;
  return 2;
}

/** Length-tiered fuzzy equality between two already-normalised tokens. */
export function fuzzyEquals(a: string, b: string): boolean {
  if (a === b) return true;
  const max = maxDistanceFor(Math.max(a.length, b.length));
  if (max === 0) return false;
  if (Math.abs(a.length - b.length) > max) return false;
  return levenshtein(a, b, max) <= max;
}

/**
 * Character ranges of the source text that sit inside quotation marks. Used by
 * the resolver's quotation guard (§3): a keyword someone is *quoting* is not an
 * instruction. Single quotes are deliberately not treated as quotation marks,
 * because they are far more often apostrophes.
 */
const QUOTE_CHARS = new Set(['"', '“', '”', '„', '«', '»']);

export function quotedRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  let open = -1;
  for (let i = 0; i < text.length; i++) {
    if (!QUOTE_CHARS.has(text[i] as string)) continue;
    if (open < 0) {
      open = i;
    } else {
      ranges.push([open + 1, i]);
      open = -1;
    }
  }
  return ranges;
}

/** True when [start,end) overlaps any quoted range. */
export function isQuoted(ranges: [number, number][], start: number, end: number): boolean {
  return ranges.some(([qs, qe]) => start < qe && end > qs);
}

/**
 * Reply-language detection (CCB-S3-005).
 *
 * THE BUG THIS REPLACES. The first version asked `tokens.some(t => GERMAN_HINTS.has(t))`
 * — a single German-looking word anywhere flipped the whole message to German. It
 * fired live on a 357-word ENGLISH announcement that happened to contain the word
 * `hallo` once, in its own example of `Hallo Cinderella` working in any language.
 * One token in 357 decided the reply language, and she answered in German.
 *
 * The replacement is a scored contest between two hint sets with a margin
 * requirement, so a lone false friend cannot win. `was` (English past tense /
 * German "what"), `hallo`, `man`, `die`, `war`, `also` and `in` are exactly the
 * words that made the old check wrong, so the German set keeps them only where
 * they carry real signal and the English set is stocked with the words that
 * dominate ordinary English prose.
 *
 * This is a REPLY-LANGUAGE hint, not language identification. Getting it wrong
 * costs a message in the wrong language; it never affects consent.
 */
const GERMAN_HINTS = new Set(
  [
    'ich',
    'mich',
    'mir',
    'mein',
    'meine',
    'meinen',
    'meinem',
    'du',
    'dich',
    'dir',
    'dein',
    'deine',
    'nicht',
    'bitte',
    'hast',
    'kannst',
    'ist',
    'sind',
    'bin',
    'und',
    'oder',
    'aber',
    'das',
    'die',
    'der',
    'den',
    'dem',
    'ein',
    'eine',
    'einen',
    'von',
    'für',
    'über',
    'nach',
    'aus',
    'mit',
    'ja',
    'nein',
    'kann',
    'wer',
    'wann',
    'warum',
    'danke',
    'jetzt',
    'noch',
    'schon',
    'auch',
    'wie',
    'was',
    'wird',
    'werden',
    'haben',
    'sich',
    'nur',
    'sehr',
    'mehr',
    'zurück',
    'veröffentliche',
    'veröffentlichen',
    'widerrufen',
    'nachricht',
    'nachrichten',
    'archiv',
    // CCB-S6-052: words with no English reading. "im" is what is left of "I'm" and stays out.
    ...'er es habe wo bist zur muss zu auf weil wenn dann kein keine keinen heute morgen gestern beim vom zum uns wir hier wieder immer nie als jemand etwas nichts deinen deinem meiner deiner'.split(' '),
  ].map((w) => fold(w)),
);

/**
 * English function words. Present so detection is a CONTEST rather than a hunt for
 * German: ordinary English prose scores heavily here, which is what stops one
 * stray `hallo` from carrying a whole announcement.
 */
const ENGLISH_HINTS = new Set(
  [
    'the',
    'and',
    'you',
    'your',
    'yours',
    'i',
    'me',
    'my',
    'is',
    'are',
    'was',
    'were',
    'be',
    'been',
    'have',
    'has',
    'had',
    'do',
    'does',
    'did',
    'not',
    'what',
    'when',
    'where',
    'who',
    'why',
    'how',
    'this',
    'that',
    'these',
    'those',
    'with',
    'from',
    'for',
    'of',
    'to',
    'in',
    'on',
    'at',
    'it',
    'its',
    'can',
    'will',
    'would',
    'please',
    'thanks',
    'thank',
    'yes',
    'no',
    'now',
    'again',
    'more',
    'about',
    'publish',
    'unpublish',
    'message',
    'messages',
    'archive',
    'want',
    'like',
    'know',
    // CCB-S6-052: words with no German reading.
    ...'a he she they we then than just nobody somebody cannot or but if any there his her their our some every'.split(' '),
  ].map((w) => fold(w)),
);

export interface LanguageGuess {
  /** The detected language code. */
  lang: string;
  /**
   * Whether the evidence was strong enough to act on. When false the caller
   * should fall back to the member's remembered language or the configured
   * default rather than using `lang`.
   */
  confident: boolean;
}

/** Minimum winning hits to call a detection confident. */
const MIN_HITS = 2;

/**
 * How far ahead the winner must be. Short sentences carry few function words, so
 * demanding a large lead there rejects perfectly clear questions; long texts get
 * the stricter margin, which is where a single false friend could otherwise
 * decide the outcome.
 */
function requiredLead(tokenCount: number): number {
  return tokenCount <= 12 ? 1 : 2;
}

/**
 * Scores a message's tokens against both hint sets. Returns the winner only when
 * it clears both thresholds — otherwise `confident` is false and the caller
 * decides.
 */
export function detectLanguageFromTokens(tokens: string[], fallback: string): LanguageGuess {
  let de = 0;
  let en = 0;
  for (const t of tokens) {
    if (GERMAN_HINTS.has(t)) de++;
    if (ENGLISH_HINTS.has(t)) en++;
  }
  const lead = requiredLead(tokens.length);
  if (de >= MIN_HITS && de - en >= lead) return { lang: 'de', confident: true };
  if (en >= MIN_HITS && en - de >= lead) return { lang: 'en', confident: true };
  return { lang: fallback, confident: false };
}

/**
 * German orthography, as a TIEBREAK when the function-word contest found nothing.
 *
 * ── THE DEFECT (CCB-S4-042, D-145) ───────────────────────────────────────────
 *
 * "Cinderella erkläre Geheimdienstselektoren." was answered in English, and a member said
 * so: *"Wrong language, based on the question."* Other German questions were answered in
 * German, which made it look intermittent. It is not: the contest above needs
 * {@link MIN_HITS} function words, and a short imperative with a technical compound noun
 * has none at all. `erkläre` is not in the hint set, `Geheimdienstselektoren` is in nobody's
 * hint set, so the score was 0 to 0, the guess was not confident, and the fallback is the
 * configured default, which is English. Reproduced exactly before this was written.
 *
 * The instruction half was never at fault. The prompt says "Use the requested language" and
 * the request carries whatever this function returned, so the model was faithfully answering
 * in the language it was told. This is a DETECTION fix.
 *
 * ── WHY ORTHOGRAPHY, AND WHY ONLY AS A TIEBREAK ──────────────────────────────
 *
 * `ä ö ü ß` are German by construction, and they survive nothing else here: {@link fold}
 * strips them to build the tokens the contest runs on, so by the time the hint sets are
 * consulted the evidence is already gone. This reads the RAW string instead.
 *
 * It runs only when the contest was inconclusive, so it can never overturn a decision the
 * function words already made. An English sentence quoting a German word therefore still
 * scores as English on its own function words; the tiebreak only speaks when nothing else
 * has anything to say. The cost of being wrong is one reply in the wrong language, and it
 * never touches consent.
 */
const GERMAN_ORTHOGRAPHY = /[äöüÄÖÜß]/;

/**
 * German imperatives and question openers a command-shaped message starts with.
 *
 * The failing cases were all IMPERATIVE: "erkläre …", "gebe mir …", "zeige mir …". The
 * existing set is function words, which is what ordinary prose is full of and what a
 * two-word instruction has none of. These are verbs, they carry no English reading, and
 * they are exactly the shape of a message somebody sends a bot.
 */
const GERMAN_IMPERATIVES = new Set(
  [
    'erklaere',
    'erklaer',
    'zeige',
    'zeig',
    'sage',
    'sag',
    'gebe',
    'gib',
    'nenne',
    'nenn',
    'schreibe',
    'schreib',
    'beschreibe',
    'suche',
    'such',
    'finde',
    'mache',
    'mach',
    'uebersetze',
    'korrigiere',
    'fasse',
    'pruefe',
    'rechne',
    'liste',
    'antworte',
    'hilf',
    'brauche',
    'moechte',
    'wuerde',
    'koennte',
    'sollte',
    'weisst',
    'kennst',
    'denkst',
    'meinst',
    'machst',
    'gibt',
    'heisst',
    'warum',
    'weshalb',
    'wieso',
    'wohin',
    'woher',
    'welche',
    'welcher',
    'welches',
  ].map((w) => fold(w)),
);

/** Greetings of the two shipped languages: one word, and nothing else to go by. */
const GREETING_IN: Readonly<Record<string, string>> = {
  hallo: 'de', moin: 'de', servus: 'de', 'guten morgen': 'de', 'guten tag': 'de', 'guten abend': 'de', 'gute nacht': 'de', 'gruess dich': 'de', 'na du': 'de',
  hello: 'en', hi: 'en', hey: 'en', 'good morning': 'en', 'good afternoon': 'en', 'good evening': 'en', 'good night': 'en', howdy: 'en',
};
/** Question words and answers of one language only, for a message of a word or three. */
const ONE_WORD_EN = new Set('what why how when where who which really seriously thanks sure exactly school please honestly true anything something nothing'.split(' '));
const ONE_WORD_DE = new Set('warum wieso weshalb wann woher wohin welche welcher welches echt wirklich danke bitte genau nochmal ehrlich stimmt nichts etwas keine kein mal gut'.split(' '));

/**
 * Reply-language hint for a raw string. The code may be one no text is shipped in (CCB-S6-052):
 * then fixed lines go out in the default language, and only what she words herself follows it.
 */
export function detectLanguage(text: string, fallback: string): LanguageGuess {
  // Another script is certain in one word.
  const script = tongueOfScript(text);
  if (script !== null) return { lang: script, confident: true };
  const tokens = normTokens(text);
  const contest = detectLanguageFromTokens(tokens, fallback);
  const known = tokens.filter((t) => GERMAN_HINTS.has(t) || ENGLISH_HINTS.has(t) || GERMAN_IMPERATIVES.has(t)).length;
  const ownWords = Math.max(
    tokens.filter((t) => GERMAN_HINTS.has(t)).length,
    tokens.filter((t) => ENGLISH_HINTS.has(t)).length,
  );
  const other = tongueOfWords(text, contest.confident ? Math.max(ownWords, 2) : ownWords);
  if (other !== null) return { lang: other, confident: true };
  if (contest.confident) return contest;
  const greeting = GREETING_IN[tokens.join(' ')];
  if (greeting !== undefined) return { lang: greeting, confident: true };
  // "School? You? Which one, exactly?" has no two words the contest knows.
  if (tokens.length <= 6) {
    const en = tokens.filter((t) => ENGLISH_HINTS.has(t) || ONE_WORD_EN.has(t)).length;
    const de = tokens.filter((t) => GERMAN_HINTS.has(t) || ONE_WORD_DE.has(t) || GERMAN_IMPERATIVES.has(t)).length;
    if (en > de && (en >= 2 || known === 0 || tokens.length <= 3)) return { lang: 'en', confident: true };
    if (de > en && (de >= 2 || known === 0 || tokens.length <= 3)) return { lang: 'de', confident: true };
  }

  // Only reached when the function words said nothing either way. One German imperative or
  // one German-only character is then the best evidence available, and it beats falling
  // back to a default that has nothing to do with the message.
  if (tokens.some((t) => GERMAN_IMPERATIVES.has(t)) || GERMAN_ORTHOGRAPHY.test(text)) {
    return { lang: 'de', confident: true };
  }

  return contest;
}

/**
 * Back-compatible convenience used where only a code is needed. Prefer
 * {@link detectLanguage} so the caller can see whether the guess was confident.
 */
export function guessLanguage(text: string, fallback: string): string {
  return detectLanguage(text, fallback).lang;
}
