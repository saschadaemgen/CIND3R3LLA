/**
 * The operator's legal pages: legal notice, privacy and disclaimer (CCB-S6-056).
 *
 * Two readers. In the chat the privacy page stands under every question that asks for consent, so
 * that somebody can read the rules before they say yes. On the public pages of the website all
 * three are one click away (web/front/legal-links.ts).
 *
 * The addresses are sent and linked as they were entered. The sentences are the application's own
 * and are no persona text, so that no edited wording can lose them.
 *
 * PURE.
 */

/** Each address may be empty. The German one falls back to the first. */
export interface LegalPages {
  notice: string;
  noticeDe: string;
  privacy: string;
  privacyDe: string;
  disclaimer: string;
  disclaimerDe: string;
}

export const NO_LEGAL_PAGES: LegalPages = {
  notice: '',
  noticeDe: '',
  privacy: '',
  privacyDe: '',
  disclaimer: '',
  disclaimerDe: '',
};

export const LEGAL_ADDRESS_MAX = 200;

/** In the order they are shown, everywhere. */
export const LEGAL_KINDS = ['notice', 'privacy', 'disclaimer'] as const;
export type LegalKind = (typeof LEGAL_KINDS)[number];

export const LEGAL_NAMES: Record<LegalKind, { en: string; de: string }> = {
  notice: { en: 'Legal notice', de: 'Impressum' },
  privacy: { en: 'Privacy', de: 'Datenschutz' },
  disclaimer: { en: 'Disclaimer', de: 'Haftungsausschluss' },
};

const isGerman = (lang: string): boolean => lang.toLowerCase().startsWith('de');

/** The address for this language, or '' when none was entered. */
export function legalAddress(pages: LegalPages, kind: LegalKind, lang: string): string {
  return (isGerman(lang) && pages[`${kind}De`]) || pages[kind];
}

export function legalLinks(pages: LegalPages, lang: string): { name: string; href: string }[] {
  return LEGAL_KINDS.map((kind) => ({
    name: LEGAL_NAMES[kind][isGerman(lang) ? 'de' : 'en'],
    href: legalAddress(pages, kind, lang),
  })).filter((link) => link.href !== '');
}

/* ── In the chat ──────────────────────────────────────────────────────────── */

const LINE = { en: 'How this works in detail: ', de: 'Wie das genau geregelt ist: ' };

/** Where the privacy page speaks of public names, in each of its languages. */
const ABOUT_NAMES = { en: '#public-names', de: '#oeffentliche-namen' };

/**
 * The line with the privacy page, or '' when there is none. `aboutNames`: to what it says of public names
 * and not to what it says of publishing (CCB-S6-079).
 */
export function privacyLine(pages: LegalPages, lang: string, aboutNames = false): string {
  const entered = legalAddress(pages, 'privacy', lang);
  const inGerman = isGerman(lang) && pages.privacyDe !== '' && pages.privacyDe !== pages.privacy;
  const address = aboutNames && entered !== '' ? `${entered.replace(/#.*$/su, '')}${ABOUT_NAMES[inGerman ? 'de' : 'en']}` : entered;
  return address === '' ? '' : `${LINE[isGerman(lang) ? 'de' : 'en']}${address}`;
}

/** This text with the line under it, where there is one. */
export function withPrivacyLine(text: string, pages: LegalPages, lang: string): string {
  const line = privacyLine(pages, lang);
  return line === '' ? text : `${text}\n${line}`;
}

/** Is this line of a message hers no more than the application's? She is not to learn it (D-180). */
export const isPrivacyLine = (line: string): boolean =>
  Object.values(LINE).some((start) => line.trimStart().startsWith(start));

const DATA = '(?:data|information|infos?|messages?|posts?|words)';
const DATEN = '(?:daten|nachrichten|beitr(?:ä|ae)gen?|worten?|infos?|informationen)';
const PRIVACY = '(?:privacy|data\\s+protection|gdpr)';
const DATENSCHUTZ = '(?:datenschutz\\p{L}*|dsgvo)';
const PAGE = '(?:\\s+(?:policy|page|notice|statement|rules|info(?:rmation)?))';

const inOne = (shapes: string[]): RegExp => new RegExp(shapes.join('|'), 'iu');
const ABOUT_PRIVACY = {
  en: inOne([
    `\\bwhat\\s+(?:happens|will\\s+happen|do\\s+(?:you|u)\\s+do|are\\s+(?:you|u)\\s+doing|is\\s+(?:done|happening))\\s+(?:to|with)\\s+(?:my|our)\\s+(?:\\p{L}+\\s+)?${DATA}\\b`,
    `\\bhow\\s+(?:do|are)\\s+(?:you|u)\\s+(?:handle|handling|treat|use|using|store|storing|process|processing|protect|protecting)\\s+(?:my|our)\\s+(?:\\p{L}+\\s+)?data\\b`,
    `\\b(?:is|are)\\s+my\\s+(?:\\p{L}+\\s+)?data\\s+(?:safe|private|protected|secure)\\b`,
    `\\bwhere\\b.{0,30}\\b${PRIVACY}(?:${PAGE}|\\s*[?!.]*$)`,
    `\\b(?:do\\s+(?:you|u)\\s+have|have\\s+(?:you|u)\\s+got|is\\s+there|show\\s+me|send\\s+me|what\\s+is|what'?s)\\s+(?:a|an|any|the|your)?\\s*${PRIVACY}(?:${PAGE}|\\s*[?!.]*$)`,
    `^(?:(?:and|the|your)\\s+)*${PRIVACY}${PAGE}?\\s*[?!.]*$`,
  ]),
  de: inOne([
    `\\bwas\\s+(?:passiert|geschieht|machst\\s+du|macht\\s+ihr|wird)\\b.{0,20}\\bmit\\s+(?:meinen|unseren)\\s+(?:\\p{L}+\\s+)?${DATEN}\\b`,
    `\\bwie\\s+(?:gehst\\s+du|geht\\s+ihr)\\s+mit\\s+(?:meinen|unseren)\\s+(?:\\p{L}+\\s+)?daten\\s+um\\b`,
    `\\bwie\\s+(?:verarbeitest|speicherst|nutzt|verwendest|sch(?:ü|ue)tzt)\\s+du\\s+(?:meine|unsere)\\s+(?:\\p{L}+\\s+)?daten\\b`,
    `\\bsind\\s+meine\\s+(?:\\p{L}+\\s+)?daten\\s+(?:sicher|privat|gesch(?:ü|ue)tzt)\\b`,
    `\\bwo\\b.{0,30}\\b${DATENSCHUTZ}`,
    `\\b(?:hast\\s+du|habt\\s+ihr|gibt\\s+es|zeig\\s+mir|schick\\s+mir)\\b.{0,20}\\b${DATENSCHUTZ}`,
    `^(?:(?:und|der|die|den|deine?|eure)\\s+)*${DATENSCHUTZ}\\s*[?!.]*$`,
  ]),
};

/** "Where is Google's privacy policy?", "der Datenschutz bei WhatsApp" are about somebody else. */
const OF_ANOTHER = new RegExp(
  `\\p{L}['’]s\\s+${PRIVACY}|(?:${PRIVACY}${PAGE}?|${DATENSCHUTZ}|${DATA}|${DATEN})\\s+(?:of|at|by|on|in|from|for|von|bei|auf|f(?:ü|ue)r|im)\\s+(?!(?:you|u|yours?|this|here|the\\s+(?:group|archive|bot|website|stream)|dir|euch|hier|dieser?|der\\s+(?:gruppe|website|webseite)|the\\s+(?:stream|site))(?![\\p{L}]))`,
  'iu',
);

/**
 * Does this ask what becomes of a member's data here, or where that can be read? The language it was
 * asked in, which three words tell surely here and nowhere else, or null.
 */
export function asksAboutPrivacy(text: string): 'en' | 'de' | null {
  const t = text.trim();
  if (t === '' || t.length > 160 || /(?<!wha)(?<!who)(?<!it)['’]s\s+privacy/iu.test(t) || OF_ANOTHER.test(t)) return null;
  return ABOUT_PRIVACY.en.test(t) ? 'en' : ABOUT_PRIVACY.de.test(t) ? 'de' : null;
}

const ANSWER = {
  en: {
    start: 'Nothing you write is public unless you ask for it and say yes to my question.',
    more: '"{wake}, what do you keep of mine?" shows how much I hold and how much of it is public.',
    unset: 'My operator has not named a page that says how your data is handled, so I cannot tell you more than that.',
  },
  de: {
    start: 'Nichts von dir ist öffentlich, wenn du nicht darum bittest und auf meine Frage mit Ja antwortest.',
    more: '"{wake}, was bewahrst du von mir?" zeigt, wie viel ich habe und wie viel davon öffentlich ist.',
    unset: 'Mein Betreiber hat keine Seite genannt, auf der steht, wie mit deinen Daten umgegangen wird. Mehr kann ich dir deshalb nicht sagen.',
  },
};

/** What she says to that. Without a page she says that there is none, and makes nothing up. */
export function privacyAnswer(pages: LegalPages, lang: string, wake: string): string {
  const said = ANSWER[isGerman(lang) ? 'de' : 'en'];
  return [said.start, said.more.replace('{wake}', () => wake), privacyLine(pages, lang) || said.unset].join('\n');
}

export const isPrivacyAnswer = (text: string): boolean =>
  Object.values(ANSWER).some((said) => text.includes(said.start));
