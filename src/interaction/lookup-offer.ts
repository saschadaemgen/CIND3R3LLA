/**
 * Her offer to look something up, and the yes to it (CCB-S6-041 part 1, D-305).
 *
 * THE DEFECT. "I don't know, but I can look it up for you!" was answered "Ok", and she said
 * "Hello! How can I assist you today?". The offer is a sentence a rule asks the model for (067),
 * and nothing in the program knew that one had been made. So the reply she really sends is read
 * for an offer, the question it was made for is kept, and a yes looks up that question.
 *
 * And where she cannot search, a sentence that offers it is taken out again: the rule is not in
 * that prompt, and a model offers all the same.
 *
 * PURE. What is kept, and how long, is the engine's.
 */

import { normTokens } from './text.js';

const LOOK =
  '(?:look(?:ing)?\\s+(?:(?:it|this|that|them|those|things?|something|for\\s+it|online|into\\s+(?:it|that|this))\\b|up\\b|(?:[\\p{L}\\p{N}\'-]+\\s+){1,5}up\\b)' +
  '|google\\b|search\\s+(?:(?:it|this|that|for|online|up)\\b|(?:the\\s+)?(?:web|internet|net)\\b)|do\\s+(?:a|some)\\s+(?:quick\\s+)?(?:web\\s+)?(?:search|research|digging)\\b' +
  '|check\\s+(?:(?:it|this|that|online|for\\s+you)\\b|(?:the\\s+)?(?:web|internet|net)\\b)|find\\s+(?:it\\s+|that\\s+)?out(?=\\s+for\\s+you|\\s*[.!?,]|\\s*$)|dig\\s+(?:it\\s+)?up\\b)';
const MAY = "(?:i\\s+(?:can|could|will|would|might)|i(?:'|\\u2019)(?:ll|d)|let\\s+me|shall\\s+i|should\\s+i|can\\s+i|want\\s+me\\s+to|(?:would|do)\\s+you\\s+(?:like|want)\\s+me\\s+to|(?:like|want)\\s+me\\s+to|happy\\s+to|i\\s+am\\s+able\\s+to)";
const LOOK_DE =
  '(?:nach(?:zu)?(?:schau|seh|schlag|guck|forsch)\\p{L}*|(?:raus|heraus)(?:zu)?(?:such|find)\\p{L}*|googeln?|recherchier\\p{L}*|(?:im|das)\\s+(?:netz|internet|web)\\b|online\\s+(?:such|schau|nach)\\p{L}*|danach\\s+suchen)';
const MAY_DE = '(?:ich\\s+(?:kann|k(?:ö|oe)nnte|werde|w(?:ü|ue)rde)|kann\\s+ich|k(?:ö|oe)nnte\\s+ich|soll\\s+ich|dass\\s+ich|lass\\s+mich|gerne?)';
const GAP = "(?:(?!\\b(?:but|aber|not|never|nicht|nie|kein\\p{L}*)\\b)[^.!?;]){0,60}?";

const OFFER = new RegExp(
  `(?<![\\p{L}\\p{N}])${MAY}(?![\\p{L}\\p{N}'\\u2019])${GAP}(?<![\\p{L}\\p{N}])${LOOK}` +
    `|(?<![\\p{L}\\p{N}])${MAY_DE}(?![\\p{L}\\p{N}])${GAP}(?<![\\p{L}\\p{N}])${LOOK_DE}` +
    // "ich schau gern nach", "dann suche ich es raus"
    `|(?<![\\p{L}\\p{N}])(?:ich\\s+(?:schaue?|sehe?|schlage?|gucke?|suche?|google)|(?:schaue?|sehe?|schlage?|gucke?|suche?)\\s+ich)(?![\\p{L}\\p{N}])${GAP}(?<![\\p{L}\\p{N}])(?:nach|raus|heraus|im\\s+(?:netz|internet|web))(?![\\p{L}\\p{N}])`,
  'iu',
);
/** This group's own archive is another search, and one she has whether or not the web is on. */
const NOT_THE_WEB = /\b(?:archives?|archiv|playlists?|library|sammlung)\b/iu;

const isOffer = (clause: string): boolean => OFFER.test(clause) && !NOT_THE_WEB.test(clause);

/** Does she offer here to look something up on the web? */
export function offersLookup(reply: string): boolean {
  return reply.split(/(?<=[.!?\n])/u).some(isOffer);
}

/**
 * Takes the offer out of a reply, and leaves what stands beside it: "I don't know, but I can look
 * it up for you!" is a true sentence with a promise hung on to it.
 */
export function withoutLookupOffer(reply: string): string {
  const kept: string[] = [];
  for (const sentence of reply.match(/[^.!?\n]+(?:[.!?]+|\n+|$)\s*/gu) ?? [reply]) {
    if (!isOffer(sentence)) {
      kept.push(sentence);
      continue;
    }
    const clauses = sentence.split(/\s*[,;]?\s+(?=(?:but|though|however|and|so|aber|doch|und)\b)|\s+-\s+|;\s+/iu);
    const rest: string[] = [];
    for (const clause of clauses) {
      if (isOffer(clause)) break;
      rest.push(clause);
    }
    const honest = rest.join(' ').replace(/[\s,;-]+$/u, '').trim();
    if (honest !== '') kept.push(`${honest}. `);
  }
  return kept.join('').replace(/[ \t]{2,}/gu, ' ').trim();
}

const YES = new Set([
  'yes', 'yeah', 'yep', 'yup', 'y', 'sure', 'ok', 'okay', 'okey', 'k', 'please', 'do', 'go', 'absolutely', 'definitely', 'pls', 'plz',
  'ja', 'jo', 'jup', 'jep', 'klar', 'gerne', 'gern', 'bitte', 'mach', 'los', 'sicher', 'unbedingt', 'natuerlich',
]);
/** What may stand beside a yes without changing it. None of these is one alone. */
const BESIDE = new Set([
  'it', 'that', 'this', 'so', 'ahead', 'look', 'up', 'check', 'search', 'google', 'find', 'out', 'for', 'me', 'us', 'then', 'thanks', 'thank', 'you',
  'the', 'web', 'internet', 'online', 'on', 'can', 'would', 'be', 'great', 'nice', 'good', 'cool', 'now', 'cinderella', 'cind3r3lla', 'of', 'course', 'i', 'want',
  'das', 'es', 'mal', 'schau', 'schaue', 'sieh', 'such', 'suche', 'nach', 'im', 'netz', 'fuer', 'mich', 'uns', 'doch', 'danke', 'dann', 'tu', 'raus', 'du', 'darfst', 'kannst', 'googel', 'google', 'super', 'gut',
]);
/** Said to an offer, these are a yes without the word. */
const ASKS_FOR_IT = /^(?:(?:please|bitte)\s+)?(?:look\s+(?:it|that|this)\s+up|look\s+up|check\s+(?:it|that)|google\s+(?:it|that)|search\s+(?:it|for\s+it|that)|find\s+out|go\s+(?:for\s+it|ahead)|schau\s+(?:es\s+|das\s+|mal\s+)*nach|such\s+(?:es|das|danach)(?:\s+raus)?|sieh\s+(?:es\s+|das\s+|mal\s+)*nach|google\s+(?:es|das))[.!\s]*$/iu;

/**
 * Is this a yes to her offer, and nothing else? A message that goes on to say something of its
 * own is answered for what it says.
 *
 * `affirmed` is the operator's own list of yes-words.
 */
export function takesTheOffer(text: string, affirmed: (text: string) => boolean): boolean {
  if (ASKS_FOR_IT.test(text.trim())) return true;
  const tokens = normTokens(text);
  if (tokens.length === 0 || tokens.length > 8 || /\?\s*$/u.test(text.trim())) return false;
  if (tokens.every((t) => YES.has(t) || BESIDE.has(t)) && tokens.some((t) => YES.has(t))) return true;
  return affirmed(text);
}
