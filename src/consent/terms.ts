/**
 * What a member reads about the terms, and how their word is recognised (CCB-S6-071, D-347).
 *
 * The application's own sentences, like the ones about approval: no edited persona line can promise
 * something else. Whether somebody agreed is told by the fixed forms below and by nothing else. No
 * model is asked, here or outside.
 *
 * PURE.
 */

import { legalAddress, type LegalPages } from '../interaction/legal-pages.js';
import type { Terms } from '../db/terms.js';

const german = (lang: string): boolean => lang.toLowerCase().startsWith('de');
const pick = (lang: string): 'en' | 'de' => (german(lang) ? 'de' : 'en');

export const REPUBLISH = '/republish';

/* ── What is agreed to ────────────────────────────────────────────────────── */

/**
 * The sentences a publish confirmation must carry, whatever its own text says.
 *
 * THEY NAME WORDS, NAME, PROFILE PICTURE AND REACTIONS. If a task would make anything else
 * about a member public: do NOT build another round of confirming. Stop and ask the operator
 * how he wants it handled (CCB-S6-015).
 */
const COVERS = {
  en: 'Your name and your profile picture will appear next to your posts. Your reactions to public posts are counted there too, without your name.',
  de: 'Dein Name und dein Profilbild erscheinen neben deinen Beiträgen. Deine Reaktionen auf öffentliche Beiträge werden dort auch gezählt, ohne deinen Namen.',
};

/** True whether Claude is switched on at the moment or not. */
const CLAUDE = {
  en: 'While Claude, a model made by Anthropic, words my answers, what you say to me goes there, without your name.',
  de: 'Solange Claude, ein Modell der Firma Anthropic, meine Antworten formuliert, geht dorthin, was du zu mir sagst, ohne deinen Namen.',
};

/** The text new terms would have, as the question says it from then on. */
export const newTermsText = (lang: string, namesClaude: boolean): string =>
  namesClaude ? `${COVERS[pick(lang)]} ${CLAUDE[pick(lang)]}` : COVERS[pick(lang)];

/** The text of the terms in force. */
export const termsText = (t: Terms, lang: string): string => (german(lang) ? t.textDe : t.textEn) ?? COVERS[pick(lang)];

export function termsDate(iso: string, lang: string, timeZone: string): string {
  return new Intl.DateTimeFormat(german(lang) ? 'de-DE' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone }).format(new Date(iso));
}

/** Which version the question is about. Nothing while there is only one. */
export function versionLine(t: Terms, lang: string, timeZone: string): string {
  if (t.version === 1) return '';
  const date = termsDate(t.publishedAt, lang, timeZone);
  return german(lang)
    ? `Das sind die Bedingungen in Fassung ${String(t.version)} vom ${date}.`
    : `These are the terms in version ${String(t.version)}, of ${date}.`;
}

/** Under the question about one post, which has words of its own for name and picture. */
export function termsForOnePost(t: Terms, lang: string, timeZone: string): string {
  return [t.namesClaude ? CLAUDE[pick(lang)] : '', versionLine(t, lang, timeZone)].filter((x) => x !== '').join(' ');
}

/* ── What she says about it ───────────────────────────────────────────────── */

const SAYS = {
  back: {
    en: 'You are back in the stream, from your next message on. What you wrote in between stays private.',
    de: 'Du bist wieder im Stream, ab deiner nächsten Nachricht. Was du dazwischen geschrieben hast, bleibt privat.',
  },
  current: {
    en: 'You already agreed to the terms as they are now, so nothing changes.',
    de: 'Du hast den Bedingungen, wie sie jetzt sind, schon zugestimmt. Es ändert sich nichts.',
  },
  /**
   * Her question (CCB-S6-078), with the link to the terms under it. It names the shortcut at its end: the
   * privacy page says that plain words count as a reply to a message that names it.
   */
  word: {
    en: `The terms for being published have a new version, so nothing new of yours goes public right now. Do you agree to them, and shall I publish you again, from your next message on? (Shortcut: ${REPUBLISH})`,
    de: `Die Bedingungen fürs Veröffentlichen haben eine neue Fassung, deshalb wird gerade nichts Neues von dir öffentlich. Stimmst du ihnen zu, und soll ich dich ab deiner nächsten Nachricht wieder veröffentlichen? (Abkürzung: ${REPUBLISH})`,
  },
  /** Under an answer of hers, once. */
  hint: {
    en: `The terms have a new version, and nothing new of yours goes public until you agree to them. Just tell me when you do. (Shortcut: ${REPUBLISH})`,
    de: `Die Bedingungen haben eine neue Fassung, und nichts Neues von dir wird öffentlich, bis du ihnen zustimmst. Sag es mir einfach. (Abkürzung: ${REPUBLISH})`,
  },
  statusCurrent: {
    en: 'You are published under version {mine} of the terms, which is the current one.',
    de: 'Du wirst nach Fassung {mine} der Bedingungen veröffentlicht, das ist die aktuelle.',
  },
  statusPaused: {
    en: `You agreed to version {mine} of the terms. Version {now} holds since {date}, so nothing new of yours goes public until you agree to that one. Just tell me when you do. (Shortcut: ${REPUBLISH})`,
    de: `Du hast Fassung {mine} der Bedingungen zugestimmt. Seit dem {date} gilt Fassung {now}, deshalb wird nichts Neues von dir öffentlich, bis du ihr zustimmst. Sag es mir einfach. (Abkürzung: ${REPUBLISH})`,
  },
  /** Asked what the terms are or change (CCB-S6-078). */
  about: {
    en: 'This is what you agree to when you are published:',
    de: 'Dem stimmst du zu, wenn du veröffentlicht wirst:',
  },
  aboutPaused: {
    en: `You agreed to an older version, so nothing new of yours goes public until you agree to this one. What is public stays. Just tell me when you do. (Shortcut: ${REPUBLISH})`,
    de: `Du hast einer älteren Fassung zugestimmt, deshalb wird nichts Neues von dir öffentlich, bis du dieser zustimmst. Was öffentlich ist, bleibt. Sag es mir einfach. (Abkürzung: ${REPUBLISH})`,
  },
  /** In front of a question that is asked again, because its yes was for older terms. */
  askedAgain: {
    en: 'The terms have changed since I asked you, so your answer did nothing and I ask again.',
    de: 'Die Bedingungen haben sich geändert, seit ich dich gefragt habe. Deine Antwort hat deshalb nichts bewirkt, und ich frage noch einmal.',
  },
} as const;

export type TermsLine = keyof typeof SAYS;

export function termsLine(key: TermsLine, lang: string, vars: Record<string, string> = {}): string {
  return SAYS[key][pick(lang)].replace(/\{(\w+)\}/g, (whole, name: string) => vars[name] ?? whole);
}

/** Under "am I published?". `paused`: whether they are, for the version they agreed to. */
export function statusLine(mine: { version: number; pausedFrom: string | null }, now: Terms, lang: string, timeZone: string): string {
  return termsLine(mine.pausedFrom === null ? 'statusCurrent' : 'statusPaused', lang, {
    mine: String(mine.version),
    now: String(now.version),
    date: termsDate(now.publishedAt, lang, timeZone),
  });
}

const STARTS = [...Object.values(SAYS).flatMap((l) => [l.en, l.de]), 'These are the terms in version {', 'Das sind die Bedingungen in Fassung {']
 .map((l) => l.split('{')[0]!.slice(0, 40));

/** Is this line of a message hers one of the above? She reads her own messages and is not to learn them (D-180). */
export const isTermsLine = (line: string): boolean => STARTS.some((start) => line.trimStart().startsWith(start));

/* ── What the group is told ───────────────────────────────────────────────── */

const ANNOUNCES = {
  en: {
    claude: [
      'One thing from me, and it matters.',
      'From today my answers are worded by Claude, a model made by Anthropic. What you say to me goes there, without your name. Everything else in this group stays here. If you do not want that, simply do not talk to me.',
      'Because of that the terms for being published have a new version: {page}',
    ],
    plain: ['One thing from me, and it matters.', 'The terms for being published have a new version: {page}'],
    last: `You were published before? Reply to this message that you agree to the new terms, and you are live in the stream again, without a second question. (Shortcut: ${REPUBLISH}) Until then nothing new of yours goes public. What is already public stays, and you can take it back whenever you like, just tell me.`,
  },
  de: {
    claude: [
      'Eins von mir, und es ist wichtig.',
      'Ab heute formuliert Claude meine Antworten, ein Modell der Firma Anthropic. Was ihr zu mir sagt, geht dorthin, ohne euren Namen. Alles andere in dieser Gruppe bleibt hier. Wer das nicht möchte, spricht mich einfach nicht an.',
      'Deshalb haben die Bedingungen fürs Veröffentlichen eine neue Fassung: {page}',
    ],
    plain: ['Eins von mir, und es ist wichtig.', 'Die Bedingungen fürs Veröffentlichen haben eine neue Fassung: {page}'],
    last: `Du wurdest schon veröffentlicht? Antworte auf diese Nachricht, dass du den neuen Bedingungen zustimmst, und du bist ohne zweite Frage wieder live im Stream. (Abkürzung: ${REPUBLISH}) Bis dahin wird nichts Neues von dir öffentlich. Was schon öffentlich ist, bleibt, und zurücknehmen kannst du es jederzeit, sag es mir einfach.`,
  },
};

export const ANNOUNCEMENT_MAX = 4000;

/** The shipped announcement. The operator can change it before it goes out. */
export function announcementText(pages: LegalPages, lang: string, namesClaude: boolean): string {
  const a = ANNOUNCES[pick(lang)];
  return [...(namesClaude ? a.claude : a.plain), a.last].join('\n\n').replace('{page}', () => legalAddress(pages, 'privacy', lang));
}

/** Does this text tell a group about Claude the way the notice of D-337 does? Then it is that notice. */
export const tellsOfClaude = (text: string, pages: LegalPages, lang: string): boolean =>
  /\bclaude\b/iu.test(text) && /\banthropic\b/iu.test(text) && text.includes(legalAddress(pages, 'privacy', lang));

/** Why an announcement cannot go out like this, or null. */
export function announcementFault(text: string, pages: LegalPages, lang: string, claudeAnswers: boolean): string | null {
  const which = german(lang) ? 'The German announcement' : 'The English announcement';
  if (text.trim() === '') return `${which} is empty.`;
  if (text.length > ANNOUNCEMENT_MAX) return `${which} is longer than ${String(ANNOUNCEMENT_MAX)} characters.`;
  if (!text.includes(legalAddress(pages, 'privacy', lang))) return `${which} does not hold the address of your privacy page.`;
  if (!text.includes(REPUBLISH)) return `${which} does not name ${REPUBLISH}, so nobody would know the word.`;
  if (!claudeAnswers && /\bclaude\b/iu.test(text)) return `${which} speaks of Claude, and Claude does not word her answers. Switch it on first, or take that out.`;
  return null;
}

/* ── The word ─────────────────────────────────────────────────────────────── */

const words = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFC')
    .replace(/[’`´]/gu, "'")
    .replace(/[^\p{L}\p{N}']+/gu, ' ')
    .trim();

const POLITE_FIRST = /^(?:(?:ok|okay|yes|ja|hi|hey|hallo|hello|please|bitte|and|und|so|also|alright|well|gut) )+/u;
const POLITE_LAST = /(?: (?:please|bitte|thanks|thank you|danke|now|jetzt))+$/u;
const NEW = '(?:(?:the|your|these|those) )?(?:new |updated |current )?(?:publishing )?(?:terms(?: and conditions)?|conditions)';
const NEUEN = '(?:(?:den|deinen|euren|diesen) )?(?:neuen |aktuellen )?(?:bedingungen|nutzungsbedingungen)';
const NEUE = '(?:(?:die|deine|eure|diese) )?(?:neuen |aktuellen )?(?:bedingungen|nutzungsbedingungen)';

/**
 * Complete sentences and nothing around them. "I agree to the new terms" is one. "Do I agree to the
 * new terms?" and "Bob agrees to the new terms" are none, and neither is anything with a doubt in it.
 */
const CLEAR = new RegExp(
  `^(?:${[
    'republish(?: me)?',
    'publish me again',
    'i want to be published again',
    `i (?:do |hereby )?(?:agree|consent) (?:to|with) ${NEW}`,
    `i (?:do |hereby )?accept ${NEW}`,
    `agreed to ${NEW}`,
    'veröffentliche mich (?:wieder|erneut|noch ?mal|noch einmal)',
    'ich (?:möchte|will) wieder veröffentlicht werden',
    `ich stimme ${NEUEN} zu`,
    `${NEUEN} stimme ich zu`,
    `ich (?:akzeptiere|bestätige) ${NEUE}`,
    `ich nehme ${NEUE} an`,
    `(?:ich bin )?mit ${NEUEN} (?:bin ich )?einverstanden`,
  ].join('|')})$`,
  'u',
);

/** Agreement that does not say to what. It counts only as a reply to the message that asks for the word. */
const BARE =
  /^(?:i (?:do )?(?:agree|accept)|agreed|accepted|i agree to (?:it|that|this|them)|i accept (?:it|that|this|them)|ich stimme(?: dem| ihnen| dir)? zu|(?:ich bin )?(?:damit )?einverstanden|ich akzeptiere(?: es| das| sie)?)$/u;

const ABOUT_TERMS = /(?<!\p{L})(?:terms|conditions|bedingungen|nutzungsbedingungen)(?!\p{L})/u;
const AGREEING = /(?<!\p{L})(?:agree\p{L}*|accept\p{L}*|consent\p{L}*|stimm\p{L}*|zustimm\p{L}*|akzeptier\p{L}*|einverstanden)(?!\p{L})/u;
const AGAIN = /(?<!\p{L})(?:republish\p{L}*|publish\p{L}* me again|veröffentlich\p{L}* mich wieder|wieder veröffentlich\p{L}*)(?!\p{L})/u;

/**
 *   clear    the member says in so many words that they agree to the terms, or wants to be published again
 *   bare     "I agree", which needs a reply to say what to
 *   unclear  it is about that, and it is not certain what they want
 */
export type AboutTerms = 'clear' | 'bare' | 'unclear';

/** `text`: what stands after her name. Null when it has nothing to do with it. */
export function saysAboutTerms(text: string): AboutTerms | null {
  const all = words(text);
  if (all === '') return null;
  if (!text.includes('?')) {
    const said = all.replace(POLITE_FIRST, '').replace(POLITE_LAST, '');
    if (CLEAR.test(said)) return 'clear';
    if (BARE.test(said)) return 'bare';
  }
  return AGAIN.test(all) || (ABOUT_TERMS.test(all) && AGREEING.test(all)) ? 'unclear' : null;
}

/** Does this message of hers ask for the word? A bare "I agree" in reply to it is one. */
export const asksForTheWord = (hers: string): boolean => hers.includes(REPUBLISH);
