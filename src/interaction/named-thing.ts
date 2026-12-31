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
import { fold, levenshtein, normTokens } from './text.js';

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

const SMALL_WORDS = /^(?:of|the|a|an|and|in|on|at|for|to|is|was|der|die|das|und|von|ist|war|ein|eine)$/;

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

/**
 * Words that say what KIND of thing a name belongs to, and are no part of it (CCB-S6-041,
 * D-306): "ANOM messenger". A page about it may say "messaging app" or "encrypted phones", so
 * the kind is asked for as a family and not as the word.
 */
const MESSENGER_KIND = ['messenger', 'messengers', 'app', 'application', 'software', 'phone', 'phones', 'chat', 'network', 'platform', 'service', 'handy', 'handys', 'telefon', 'nachrichtendienst', 'anwendung'];
const MESSENGER_FAMILY = /\b(?:messeng\w*|messag\w*|chat\w*|apps?|application|software|phones?|smartphones?|devices?|encrypt\w*|communicat\w*|network|platform|nachricht\w*|verschluessel\w*|handys?|telefon\w*|geraete?|kommunikation\w*|netzwerk|dienst)\b/u;

/** The word of the list this one is, a slip of the finger included: "messanger". */
const kindOf = (word: string): string | null =>
  MESSENGER_KIND.find((k) => k === word || (word.length >= 6 && levenshtein(word, k, 2) <= (word.length >= 8 ? 2 : 1))) ?? null;

/** Written the way only a name is: ANOM, SimpleX, GPT-4, ANØM. */
const looksLikeAName = (w: string): boolean =>
  /^[\p{Lu}\d]{2,}$/u.test(w) && /\p{Lu}/u.test(w) ? true : /\p{Ll}\p{Lu}/u.test(w) || (/\d/.test(w) && /\p{L}/u.test(w)) || /[øłæœđðþ]/iu.test(w);

/** What a page has to carry to be about the thing that was asked for by name. */
export interface NameToFind {
  /** Every one of these, folded: the name, with a word like "operation" where one belongs to it. */
  all: string[];
  /** A kind was named ("messenger"): the page has to speak of something of that kind. */
  messenger: boolean;
  /** The question with the slip in the kind put right, for judging and for searching again. */
  corrected: string;
}

/**
 * The name in a question that is to be looked up, or null where there is none to hold a page
 * against. A bare word that is no name ("protocol") never counts: that is what the relevance bar
 * exists for (D-183).
 */
export function nameToFind(query: string): NameToFind | null {
  const named = namedThing(query);
  const from = words(named?.subject ?? query);
  let messenger = false;
  let corrected = query;
  const kept: string[] = [];
  for (const w of from) {
    const kind = looksLikeAName(w) && !/^\p{Lu}{2}\p{Ll}/u.test(w) ? null : kindOf(fold(w));
    if (kind === null) {
      kept.push(w);
      continue;
    }
    messenger = true;
    corrected = corrected.replace(w, kind);
  }
  const written = kept.filter((w) => looksLikeAName(w) && !NOT_A_NAME.has(w.toLowerCase()));
  const single = (list: readonly string[]): string[] => normTokens(list.join(' ')).filter((t) => t.length > 2 && !SMALL_WORDS.test(t));
  let all: string[];
  if (named !== null) {
    const own = single(kept).filter((t) => !CLASS_WORDS.has(t) && !SELF_SUBJECTS.has(t));
    if (own.length === 0) return null;
    // "Operation Rubicon" is not the Rubicon: the class word beside a name is part of it.
    all = single(kept).filter((t) => own.includes(t) || CLASS_WORDS.has(t));
    // A plain "what is a lighthouse" or "what is the session layer protocol" is in words of the
    // language, and the bar judges that alone. German gives every noun a capital.
    const german = /^(?:\P{L}*)(?:was|wer|wann|wo|wie|warum|erkl|erz)/iu.test(query);
    const capital = kept.some((w) => /^\p{Lu}/u.test(w));
    if (written.length === 0 && !messenger && !(capital && carriesAName(kept.join(' '), german ? 'de' : 'en', german))) return null;
  } else {
    all = single(written).filter((t) => t.length > 3);
  }
  return all.length === 0 || all.length > 5 ? null : { all: [...new Set(all)], messenger, corrected };
}

/** Does this page carry the name, and something of the kind where one was named? */
export function carriesTheName(page: string, name: NameToFind): boolean {
  const held = normTokens(page);
  const set = new Set(held);
  if (!name.all.every((t) => set.has(t) || set.has(`${t}s`))) return false;
  return !name.messenger || MESSENGER_FAMILY.test(held.join(' '));
}

const refersToHer = (s: string): boolean => normTokens(s).some((t) => SELF_REFERENCE.has(t));

/** The subject of a plain definition or factual question, for its terms. */
const PLAIN_SUBJECT = new RegExp(`${LEAD}(?:[\\p{L}']+\\s+){1,4}?(?:is|are|was|were|did|does|do|ist|sind|war|waren|wurde|wurden|hat)\\s+${ART}(.+?)\\??$`, 'iu');

/**
 * "And Hawking radiation?" after a question about a thing is the same question about another one
 * (CCB-S6-052). It was answered from memory while the first had been looked up. Returns the whole
 * question, or null: "and why?", "and you?" and "and then?" name nothing.
 */
const AND_ANOTHER = new RegExp(
  String.raw`^(?:(?:ok|okay|so|well|also|na)[\s,]+)?(?:(?:and|und|or|oder)\s+)?(?:(?:what|how)\s+about\s+|was\s+ist\s+(?:dann\s+)?mit\s+|wie\s+(?:ist|sieht)\s+es\s+(?:dann\s+)?mit\s+|(?<=(?:and|und|or|oder)\s))${ART}(.+?)(?:\s+then|\s+dann)?\s*[?!.]*$`,
  'iu',
);
export function sameQuestionAbout(before: string, text: string): string | null {
  const other = AND_ANOTHER.exec(text.trim().replace(/\s+/g, ' '))?.[1]?.trim() ?? '';
  const words = normTokens(other);
  if (words.length === 0 || words.length > 6) return null;
  if (words.some((w) => SELF_REFERENCE.has(w) || POSSESSIVE_SUBJECT.has(w))) return null;
  if (new RegExp(`^${QUESTION_WORD}$`, 'iu').test(words[0] ?? '') || /^(?:in|im|at|on|for|if|then|now|that|this|it|so|dann|wenn|das|dies|es|jetzt|nun|for|für|bei|you|me|i|ich|du|he|she|they|er|sie|wir|we|yes|no|ja|nein|not|nicht)$/iu.test(words[0] ?? '')) return null;
  const named = namedThing(before);
  if (named === null) return null;
  const at = named.query.toLowerCase().lastIndexOf(named.subject.toLowerCase());
  return at < 0 ? null : `${named.query.slice(0, at)}${other}${named.query.slice(at + named.subject.length)}`.trim();
}

/**
 * Is this about what was said or what goes on in this chat (CCB-S6-052)? "Who claimed here earlier that
 * the earth is flat?" has the shape of a question about the world and went to the web.
 */
const IN_THIS_CHAT =
  /(?<![\p{L}])(?:(?:here|hier)(?![\p{L}]).{0,40}(?:said|say|wrote|claimed|asked|posted|told|mentioned|going on|happening|gesagt|geschrieben|behauptet|gefragt|gepostet|erzählt|erzaehlt|erwähnt|erwaehnt|los|passiert)|(?:said|wrote|claimed|asked|posted|told|mentioned|going on|happening|gesagt|geschrieben|behauptet|gefragt|gepostet|erzählt|erzaehlt|erwähnt|erwaehnt).{0,40}(?:here|hier)|(?:earlier|just now|a moment ago|vorhin|gerade eben|soeben)(?![\p{L}]).{0,40}(?:said|say|wrote|claimed|asked|posted|gesagt|geschrieben|behauptet|gefragt|gepostet|erzählt)|(?:said|wrote|claimed|asked|posted|gesagt|geschrieben|behauptet|gefragt|gepostet).{0,40}(?:earlier|just now|a moment ago|vorhin|soeben))(?![\p{L}])/iu;
export const asksAboutThisChat = (text: string): boolean => IN_THIS_CHAT.test(text);

const ABOUT_SOMEBODY = new RegExp(
  String.raw`^(?:(?:hey|hi|ok|okay|so|and|well|und|also|na)[\s,]+)*(?:who(?:'s|\s+is)|what\s+do\s+you\s+(?:know|think)\s+(?:about|of)|what\s+can\s+you\s+tell\s+(?:me|us)\s+about|(?:do\s+you\s+)?(?:know|remember)|tell\s+(?:me|us)\s+(?:something\s+|more\s+)?about|have\s+you\s+heard\s+of|wer\s+ist|was\s+wei(?:ß|ss)t\s+du\s+(?:über|ueber|von)|kennst\s+du|erz(?:ä|ae)hl\p{L}*\s+(?:mir\s+|uns\s+)?(?:etwas\s+|was\s+|mehr\s+)?(?:über|ueber|von))\s+(?:eigentlich\s+|denn\s+|actually\s+)?(\p{Lu}[\p{L}'’-]{1,30})(?:\s+(\p{Lu}[\p{L}'’-]{1,30}))?(?=\s*(?:[?!.,;]|$|and\b|und\b|again\b|here\b|hier\b|eigentlich\b|nochmal\b))`,
  'u',
);
/** Talk of this room: then even a whole name is somebody here and not somebody in a book. */
const OF_THIS_ROOM = /\b(?:(?:two|both) of you|you two|did (?:he|she|they|you) (?:say|write|talk)|talk(?:ed)? about|said|wrote|last (?:week|time)|in (?:here|this (?:group|chat))|member|ihr (?:beide|zwei)|geredet|gesprochen|geschrieben|gesagt|letzte (?:woche|mal)|letztes mal|in (?:dieser|der) gruppe|hier|mitglied)\b/iu;

/**
 * Who is asked about by a name that may be a member's, or null (CCB-S6-052). Searched on the web,
 * a member's first name came back as a figure from a novel. One name alone says too little for a
 * search; "who WAS Einstein" is about somebody gone and stays a question about the world.
 */
export function somebodyAskedAbout(text: string): string | null {
  const t = text.trim().replace(/\s+/g, ' ');
  const m = ABOUT_SOMEBODY.exec(t.charAt(0).toLowerCase() + t.slice(1));
  if (m === null) return null;
  const [, first = '', last] = m;
  if (last !== undefined && !OF_THIS_ROOM.test(t)) return null;
  if (looksLikeAName(first) || NOT_A_NAME.has(first.toLowerCase()) || SELF_SUBJECTS.has(first.toLowerCase())) return null;
  // "What do you know about Tor" asks about a thing as well as about somebody; "who is" does not.
  if (!/^(?:\P{L}*(?:hey|hi|ok|okay|so|and|well|und|also|na)[\s,]+)*(?:who|wer)(?![\p{L}\p{N}])/iu.test(t) && !OF_THIS_ROOM.test(t)) return null;
  return last === undefined ? first : `${first} ${last}`;
}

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
