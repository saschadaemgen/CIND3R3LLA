/**
 * Plain answers, and nothing said a hundred times (CCB-S6-041 part 1, points 6 and 7, D-307).
 *
 * THE DEFECT. She rightly turned down writing one sentence 200 times, with "Nope. Not
 * happening.". Asked three times after that whether she can read images, she said "Nope. Not
 * happening." three times. No place in the program sends that line: the model copied it out of
 * the thread it was shown. Replayed against the production model it came back in four of four
 * with the refusals in the thread and in none of four without them. The repetition gate lets
 * anything under 40 characters pass, and this has 20.
 *
 * And "write 100 times ..." was obeyed for 33 lines and ended in "Hello from sx", because the
 * reply's schema closes the text at exactly its greatest length, wherever that falls.
 *
 * PURE. The words the application says itself are at the end.
 */

import { fold, normTokens } from './text.js';

/* ── A refusal belongs to one request ─────────────────────────────────────── */

const REFUSING =
  /^(?:(?:nope|no|nah|never|not (?:happening|today|a chance|gonna happen|going to happen|on my watch|in this lifetime)|no (?:way|chance|can do|dice)|hard pass|absolutely not|forget it|dream on|wont happen|i wont|nein|noe|nee|niemals|vergiss es|keine chance|kommt nicht in (?:frage|die tuete)|auf keinen fall|sicher nicht|ganz sicher nicht|passiert nicht|wird nicht passieren|mach ich nicht)(?: |$))+$/u;

/** Is this a refusal and nothing else: no reason, nothing about what was asked? */
export function isBareRefusal(text: string): boolean {
  const said = normTokens(text).join(' ');
  // A plain "No." may be the answer to a plain question.
  return said !== '' && !/^(?:nope|no|nah|nein|noe|nee|never)$/u.test(said) && REFUSING.test(said);
}

/* ── Asked to say one thing many times ────────────────────────────────────── */

const NUMBER = '(?:\\d[\\d.,]*|a\\s+(?:hundred|thousand|million|billion|dozen|zillion|gazillion)|(?:one|two|five|ten)?\\s*(?:hundreds?|thousands?|millions?|dozens?)(?:\\s+of)?|ten|twenty|fifty|sixty|ninety|(?:ein)?hundert|(?:ein)?tausend|(?:eine\\s+)?million(?:en)?|zehn|zwanzig|f(?:ü|ue)nfzig|unendlich|endless|infinite|countless|umpteen)';
const TIMES = `${NUMBER}\\s*(?:x|times?|mal|male)(?![\\p{L}\\p{N}])(?!\\s+(?:as|better|faster|slower|more|less|bigger|larger|smaller|harder|cheaper|so|besser|schneller|mehr|gr(?:ö|oe)(?:ß|ss)er|kleiner|weniger|tables?|\\d))`;
const SAYING = '(?:write|say|type|print|send|post|repeat|spam|paste|output|echo|give|tell|copy|put|shout|schreib\\p{L}*|sag\\p{L}*|tipp\\p{L}*|schick\\p{L}*|poste\\p{L}*|wiederhol\\p{L}*|gib|druck\\p{L}*|kopier\\p{L}*|ruf\\p{L}*)';
const REPEAT = new RegExp(
  `(?<![\\p{L}])${SAYING}(?![\\p{L}]).*?(?<![\\p{L}\\p{N}.])(?:${TIMES}|${NUMBER}\\s*(?:lines?|copies|repetitions|zeilen|kopien|wiederholungen)\\s+(?:of|with|von|mit))` +
    `|^\\W*(?:please\\s+|bitte\\s+)?${TIMES}\\s*[:"'„“]` +
    `|(?<![\\p{L}])${SAYING}(?![\\p{L}]).*?(?<![\\p{L}])(?:over\\s+and\\s+over|again\\s+and\\s+again|as\\s+(?:often|many\\s+times)\\s+as\\s+(?:you\\s+can|possible)|without\\s+stopping|non-?stop|forever|until\\s+i\\s+(?:say|tell)|immer\\s+wieder|so\\s+oft\\s+(?:du\\s+kannst|wie\\s+m(?:ö|oe)glich)|ohne\\s+(?:pause|aufh(?:ö|oe)ren|ende)|bis\\s+ich)(?![\\p{L}])`,
  'iu',
);
/** "Repeat that three times" is no flood, and she may do it. */
const FEW = /(?<![\p{L}\p{N}.,])(?:[1-3]|one|two|three|once|twice|ein|zwei|drei)\s*(?:x|times?|mal|male)(?![\p{L}\p{N}])/iu;

export function asksToRepeat(text: string): boolean {
  const t = text.trim();
  if (t === '' || t.length > 600 || !REPEAT.test(t)) return false;
  return !(FEW.test(t) && !new RegExp(`(?<![\\p{L}\\p{N}.])(?:\\d{2,}|[4-9]|hundred|thousand|hundert|tausend)`, 'iu').test(t));
}

/** However it was asked for: one thing stands at most three times in a row in a reply. */
export function collapseRepeats(text: string): string {
  const key = (line: string): string => fold(line.replace(/^\s*(?:\d+[.):]|[-*•])\s*/u, '')).replace(/\s+/g, ' ').trim();
  const kept: string[] = [];
  let same = 0;
  let last = '';
  for (const line of text.split('\n')) {
    const k = key(line);
    if (k === '') {
      kept.push(line);
      continue;
    }
    same = k === last ? same + 1 : 1;
    last = k;
    if (same <= 3) kept.push(line);
  }
  return kept
    .join('\n')
    .replace(/(?<![\p{L}\p{N}])([\p{L}\p{N}][^\n]{0,80}?)((?:[ \t,.!;:-]+)\1){3,}(?![\p{L}\p{N}])/giu, (run: string, one: string) => {
      // A row of figures repeats digits; only words are meant.
      if (!/\p{L}/u.test(one)) return run;
      const first = run.slice(0, run.toLowerCase().indexOf(one.toLowerCase(), one.length) + one.length);
      const gap = first.slice(one.length, first.length - one.length);
      return [one, one, one].join(gap);
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * A reply that reached its greatest length was closed there, in the middle of whatever it was
 * saying. It ends at the last whole sentence or line instead.
 */
export function endWhole(text: string, reachedTheEnd: boolean): string {
  if (!reachedTheEnd) return text;
  const t = text.trimEnd();
  if (/[.!?…:)"'”“»]$|\p{Extended_Pictographic}\uFE0F?$/u.test(t)) return t;
  const line = t.lastIndexOf('\n');
  let sentence = -1;
  for (const m of t.matchAll(/[.!?…]["'”“»)]*(?=\s)/gu)) sentence = m.index + m[0].length;
  const at = Math.max(line, sentence);
  if (at > 0) return t.slice(0, at).trimEnd();
  const word = t.search(/\s+\S*$/u);
  return word > 0 ? `${t.slice(0, word).replace(/[\s,;-]+$/u, '')} ...` : t;
}

/* ── Short messages about what she just said ──────────────────────────────── */

const NO = /^(?:no|nope|nah|nein|noe|nee|ne|no thanks|no thank you|nein danke|not now|never mind|nevermind|schon gut|passt schon)$/u;
/** A no, and nothing else. */
export const isBareNo = (text: string): boolean => NO.test(normTokens(text).join(' '));

const WHY = /^(?:(?:and |but |und |aber )?(?:why|why not|what|how come|what do you mean|what does that mean|what happened|whats wrong|warum|warum nicht|wieso|wieso nicht|weshalb|was|was meinst du|was heisst das|was ist los|was soll das|wie bitte|haeh?|huh))(?: (?:by|with|damit|denn|that|das))*$/u;
/** Does this ask what the sentence before it was about, and nothing more? */
export const asksWhy = (text: string): boolean => WHY.test(normTokens(text).join(' '));

/* ── What the application says itself ─────────────────────────────────────── */

const COPY = {
  en: {
    noRepeat: [
      'I would rather not: the same line that many times only buries what everybody else wrote. Ask me for one good one instead.',
      'Once is plenty, I promise. A wall of the same words helps nobody here. What else can I do for you?',
    ],
    allRight: ['All right. I am here if you need me.', 'Fair enough. Just say the word if you need anything.'],
    moreLaws: ['There are more of them, and some I keep to myself.', 'That is not all of them. Some I do not quote.'],
    madeUp: [
      'No, that was not real: I made it up. I am a program, so there was never a school, a family or a childhood to remember.',
      'I made that up. I am a program that writes in this chat, and nothing of the kind ever happened to me.',
    ],
    whatSheIs: [
      'I am a program: an AI that writes in this chat, and not a human being. The opinions are real enough, though.',
      'No human here: I am a program, and I answer with the help of a language model.',
    ],
    hereForYou: ['I am here. Tell me about it, or do not. Both are fine.', 'That is a lot. I am here, and nothing has to be clever right now.'],
    moodSet: 'All right. Until midnight.',
    moodSetForYou: 'All right. Between the two of us, until midnight.',
    moodEnded: 'All right, back to myself.',
    moodFixed: 'My mood is fixed for this group. The one who runs me chose it.',
    moodRefused: ['That is not a way of sounding. I stay as I am.', 'A sound I can do. That is something else, so no.', 'No. I change my tone for you and not what I am.'],
    noAnswerThen: 'Because the model that writes my answers gave me nothing I could use that time. More than that I do not know. Ask me again and I will try once more.',
  },
  de: {
    noRepeat: [
      'Lieber nicht: dieselbe Zeile so oft begräbt nur, was die anderen geschrieben haben. Frag mich lieber nach einer guten.',
      'Einmal reicht, versprochen. Eine Wand aus denselben Worten hilft hier niemandem. Was kann ich sonst für dich tun?',
    ],
    allRight: ['In Ordnung. Ich bin da, wenn du mich brauchst.', 'Alles klar. Sag einfach Bescheid, wenn du etwas brauchst.'],
    moreLaws: ['Es gibt noch mehr davon, und einige behalte ich für mich.', 'Das sind nicht alle. Einige zitiere ich nicht.'],
    madeUp: [
      'Nein, das war nicht echt: Ich habe es mir ausgedacht. Ich bin ein Programm, da gab es nie eine Schule, eine Familie oder eine Kindheit.',
      'Das habe ich mir ausgedacht. Ich bin ein Programm, das hier im Chat schreibt, und so etwas ist mir nie passiert.',
    ],
    whatSheIs: [
      'Ich bin ein Programm: eine KI, die hier im Chat schreibt, und kein Mensch. Meine Meinungen sind trotzdem echt.',
      'Kein Mensch, sondern ein Programm. Ich antworte mit Hilfe eines Sprachmodells.',
    ],
    hereForYou: ['Ich bin da. Erzähl mir davon, oder lass es. Beides ist in Ordnung.', 'Das ist viel. Ich bin da, und gerade muss nichts klug sein.'],
    moodSet: 'In Ordnung. Bis Mitternacht.',
    moodSetForYou: 'In Ordnung. Nur zwischen uns beiden, bis Mitternacht.',
    moodEnded: 'In Ordnung, ich bin wieder ich.',
    moodFixed: 'Meine Laune ist für diese Gruppe festgelegt. Das hat der entschieden, der mich betreibt.',
    moodRefused: ['Das ist keine Art zu klingen. Ich bleibe, wie ich bin.', 'Einen Ton kann ich dir geben. Das hier ist etwas anderes, also nein.', 'Nein. Meinen Ton ändere ich für dich, mich selbst nicht.'],
    noAnswerThen: 'Weil das Modell, das meine Antworten schreibt, mir da nichts Brauchbares geliefert hat. Mehr weiß ich darüber nicht. Frag mich noch einmal, dann versuche ich es wieder.',
  },
} as const;

const SAID: ReadonlySet<string> = new Set(
  Object.values(COPY).flatMap((c) => Object.values(c).flatMap((v: string | readonly string[]) => (typeof v === 'string' ? [v] : [...v]))),
);
/**
 * Does an answer that quotes laws say that these are not all (CCB-S6-052)? A law tells her to, and she
 * left it out in every other answer. Then the application says it: a part shown as the whole is
 * the one thing this answer must not be (CCB-S4-046).
 */
export const saysThereAreMore = (text: string): boolean =>
  /(?<!\p{L})(?:more|not all|others?|further|the rest|every(?: single)? one|some of them|keep (?:some|a few)|mehr|nicht alle|weitere|andere|der rest|einige|noch (?:ein paar|welche))(?!\p{L})/iu.test(text);

/** Is this one of these lines? They are the application's, and she is not to learn them (D-180). */
export const isPlainLine = (text: string): boolean => SAID.has(text.trim());

/** Every wording of one of them. */
export function plainLines(key: keyof typeof COPY.en, lang: string): readonly string[] {
  const said: string | readonly string[] = COPY[lang.toLowerCase().startsWith('de') ? 'de' : 'en'][key];
  return typeof said === 'string' ? [said] : said;
}

export function plainLine(key: keyof typeof COPY.en, lang: string, random: () => number): string {
  const said: string | readonly string[] = COPY[lang.toLowerCase().startsWith('de') ? 'de' : 'en'][key];
  return typeof said === 'string' ? said : (said[Math.min(said.length - 1, Math.floor(random() * said.length))] as string);
}
