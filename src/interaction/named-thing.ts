/**
 * Does this ask about a NAMED THING: an operation, a programme, a product, a person, an event
 * (CCB-S6-021, D-290)?
 *
 * THE DEFECT. "What is TLS?" was looked up and "what was Operation Rubicon and why should
 * anyone who trusts encryption care?" was answered from memory, with another story under that
 * name. `asksWhatSomethingIs` knew the present tense only, and it counted the second half of
 * the sentence into the subject, which was then too long to be one. This file reads the same
 * question in the shapes people ask it in and hands back the part that names the thing.
 *
 * A PREDICATE OVER THE TEXT, like every other bar of a lane (D-183). It spends the operator's
 * searches, so a new shape here has to SHOW a name: a capital inside the sentence, an acronym,
 * a number in a name, or a word like "operation" or "treaty" beside another one. "Tell me about
 * your day", "what was that" and "explain it" name nothing.
 *
 * Not in here: whether it may be searched, and whether the operator's documents hold it. The
 * engine asks both.
 */
import {
  asksWhatSomethingIs,
  POSSESSIVE_SUBJECT,
  SELF_REFERENCE,
  SELF_SUBJECTS,
} from './rules.js';
import { normTokens } from './text.js';

export interface NamedThing {
  /** What to look up: the question that names it, without what was hung on to it. */
  query: string;
  /** The thing as it was written. */
  subject: string;
  /** The words of the subject that single it out, folded. "rubicon", not "operation". */
  terms: string[];
  /** The bare "what is X" that has gone straight to the web since D-234. */
  plain: boolean;
}

const LEAD = String.raw`^(?:(?:hey|hi|ok|okay|so|and|well|und|also|na)[\s,]+)*`;
const ART = String.raw`(?:(?:a|an|the|der|die|das|den|dem|des|ein|eine|einen|einem|einer)\s+)?`;

/** The shapes beyond "what is X" and "when was X made", each with its language. */
const SHAPES: readonly { lang: 'en' | 'de'; re: RegExp; person?: true }[] = [
  { lang: 'en', re: new RegExp(`${LEAD}(?:do you know\\s+)?(?:what|who)\\s+(?:was|were)\\s+${ART}(.+)$`, 'iu') },
  { lang: 'en', re: new RegExp(`${LEAD}what\\s+(?:exactly\\s+)?happened\\s+(?:to|at|in|during|with|on)\\s+${ART}(.+)$`, 'iu') },
  { lang: 'en', re: new RegExp(`${LEAD}(?:please\\s+)?(?:(?:can|could|would)\\s+you\\s+)?(?:please\\s+)?(?:tell\\s+(?:me|us)|explain)(?:\\s+(?:to\\s+)?(?:me|us))?(?:\\s+(?:more|something|everything))?(?:\\s+about)?\\s+${ART}(.+)$`, 'iu') },
  { lang: 'en', re: new RegExp(`${LEAD}(?:what\\s+do\\s+you\\s+know|what\\s+can\\s+you\\s+tell\\s+(?:me|us)|have\\s+you\\s+heard)\\s+(?:about|of)\\s+${ART}(.+)$`, 'iu') },
  { lang: 'en', re: new RegExp(`${LEAD}(?:how|why)\\s+(?:does|do|did)\\s+${ART}(.+?)\\s+(?:work|happen|start|begin|end|fail|collapse|die)\\b.*$`, 'iu') },
  { lang: 'de', person: true, re: new RegExp(`${LEAD}wer\\s+(?:war|waren)\\s+${ART}(.+)$`, 'iu') },
  { lang: 'de', re: new RegExp(`${LEAD}was\\s+(?:war|waren)\\s+${ART}(.+)$`, 'iu') },
  { lang: 'de', re: new RegExp(`${LEAD}was\\s+(?:ist|war|geschah|passierte)\\s+(?:bei|beim|mit|in|im|an|am|auf)\\s+${ART}(.+?)(?:\\s+(?:passiert|geschehen|los))?$`, 'iu') },
  { lang: 'de', re: new RegExp(`${LEAD}(?:bitte\\s+)?(?:kannst\\s+du\\s+)?(?:mir\\s+)?(?:bitte\\s+)?(?:erz(?:ä|ae)hle?|erkl(?:ä|ae)re?)(?:\\s+(?:mir|uns))?(?:\\s+(?:etwas|was|mehr|alles))?(?:\\s+(?:über|ueber|von|vom))?\\s+${ART}(.+)$`, 'iu') },
  { lang: 'de', re: new RegExp(`${LEAD}was\\s+wei(?:ß|ss)t\\s+du\\s+(?:über|ueber|von)\\s+${ART}(.+)$`, 'iu') },
  { lang: 'de', re: new RegExp(`${LEAD}(?:wie|warum)\\s+(?:funktioniert|entstand|begann|endete|scheiterte)\\s+${ART}(.+)$`, 'iu') },
];

/** Words that make a name of the word beside them, whether or not anybody typed a capital. */
const CLASS_WORDS = new Set([
  'operation', 'project', 'programme', 'program', 'battle', 'war', 'treaty', 'act', 'scandal',
  'affair', 'incident', 'attack', 'breach', 'hack', 'virus', 'worm', 'conspiracy', 'protocol',
  'projekt', 'programm', 'schlacht', 'krieg', 'vertrag', 'skandal', 'affäre', 'affaere',
  'vorfall', 'anschlag', 'angriff', 'protokoll',
]);

/** Capitals that name nothing to look up. */
const NOT_A_NAME = new Set([
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'january',
  'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december', 'christmas', 'easter', 'english', 'german', 'internet', 'ok', 'lol',
  'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag', 'sonntag', 'januar',
  'februar', 'märz', 'mai', 'juni', 'juli', 'oktober', 'dezember', 'weihnachten', 'ostern',
  'schuld', 'sieger', 'gewinner',
]);

const QUESTION_WORD = String.raw`(?:why|how|what|who|when|where|which|should|is|are|was|were|does|do|did|can|could|would|will|warum|wieso|weshalb|wie|wer|wann|wo|welche[rsn]?|sollte[nst]*|ist|sind|war|waren|hat|haben|kann|muss|müssen)`;
const HUNG_ON = new RegExp(String.raw`(?:\s*,)?\s+(?:and|or|but|und|oder|aber)\s+(?:so\s+|then\s+|dann\s+)?${QUESTION_WORD}\b|,\s+${QUESTION_WORD}\b`, 'iu');

/** The first question of a sentence that asks two. */
function firstQuestion(sentence: string): string {
  const at = HUNG_ON.exec(sentence);
  return at && at.index > 0 ? sentence.slice(0, at.index).trim() : sentence;
}

const words = (s: string): string[] => s.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter((w) => w !== '');

/** Does the subject carry a name? German writes every noun with a capital, so one is no sign. */
function carriesAName(subject: string, lang: 'en' | 'de', person = false): boolean {
  const all = words(subject);
  const names = all.filter((w) => {
    const low = w.toLowerCase();
    return !NOT_A_NAME.has(low) && !SELF_SUBJECTS.has(low);
  });
  if (names.some((w) => /^[\p{Lu}\d][\p{Lu}\d.-]*[\p{Lu}][\p{Lu}\d.-]*$/u.test(w) && w.length > 1)) return true;
  if (names.some((w) => /\p{Ll}\p{Lu}/u.test(w) || (/\d/.test(w) && /\p{L}/u.test(w)))) return true;
  if (names.length > 1 && names.some((w) => CLASS_WORDS.has(w.toLowerCase()))) return true;
  const capital = (w: string | undefined): boolean =>
    w !== undefined && /^\p{Lu}\p{Ll}/u.test(w) && names.includes(w) && w.length > 2;
  if (lang === 'en') return names.some(capital);
  // "Edward Snowden", "Crypto AG" were caught above or stand as two capitals in a row; a lone
  // capital counts only where nothing but the name was asked: "wer war Einstein".
  return all.some((w, i) => capital(w) && capital(all[i + 1])) || (person && all.length === 1 && capital(all[0]));
}

function termsOf(subject: string): string[] {
  const all = normTokens(subject).filter((t) => t.length > 1 && !SELF_SUBJECTS.has(t));
  const own = all.filter((t) => !CLASS_WORDS.has(t) && !/^(?:of|the|a|an|and|in|on|at|for|der|die|das|und|von)$/.test(t));
  return own.length > 0 ? own : all;
}

const refersToHer = (s: string): boolean => normTokens(s).some((t) => SELF_REFERENCE.has(t));

/** The subject of a plain definition or factual question, for its terms. */
const PLAIN_SUBJECT = new RegExp(`${LEAD}(?:[\\p{L}']+\\s+){1,4}?(?:is|are|was|were|did|does|do|ist|sind|war|waren|wurde|wurden|hat)\\s+${ART}(.+?)\\??$`, 'iu');

export function namedThing(text: string): NamedThing | null {
  const whole = text.trim().replace(/\s+/g, ' ');
  if (whole === '') return null;
  const plainSubject = (q: string): string => (PLAIN_SUBJECT.exec(q)?.[1] ?? q).replace(/[?!.\s]+$/, '');
  // Read without what was hung on to it: "what is the archive and how do I publish" was a
  // search because "how" and "do" are no words about her.
  const first = firstQuestion(whole);
  if (asksWhatSomethingIs(whole) && asksWhatSomethingIs(first)) {
    const subject = plainSubject(first);
    return { query: first, subject, terms: termsOf(subject), plain: true };
  }

  // The question may stand behind a sentence or two, and may have another hung on to it.
  for (const sentence of whole.split(/(?<=[.!?;])\s+/).slice(0, 4)) {
    const bare = sentence.replace(/[?!.;\s]+$/, '');
    const head = firstQuestion(bare);
    if (head === '') continue;
    if (asksWhatSomethingIs(head)) {
      const subject = plainSubject(head);
      // "what is up and how are you" is not a question about "up"; what she is asked about
      // herself in the second half says how the first was meant, unless it names something.
      const rest = whole.replace(head, '');
      if (carriesAName(subject, 'en') || (sentence === whole && !refersToHer(rest))) {
        return { query: head, subject, terms: termsOf(subject), plain: false };
      }
      continue;
    }
    for (const { lang, re, person } of SHAPES) {
      const subject = (re.exec(head)?.[1] ?? '').replace(/\s+(?:(?:to|for)\s+(?:me|us)|please|bitte)$/iu, '').trim();
      if (subject === '') continue;
      const tokens = normTokens(subject);
      if (tokens.length === 0 || tokens.length > 8) continue;
      if (tokens.some((t) => SELF_REFERENCE.has(t) || POSSESSIVE_SUBJECT.has(t))) continue;
      if (!carriesAName(subject, lang, person)) continue;
      return { query: head, subject, terms: termsOf(subject), plain: false };
    }
  }
  return null;
}
