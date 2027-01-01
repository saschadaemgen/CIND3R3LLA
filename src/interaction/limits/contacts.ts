/**
 * Help contacts: which one, for which country, and no number of hers (CCB-S6-068, D-356).
 *
 * A NUMBER IS NEVER GIVEN WITHOUT ITS COUNTRY. 142 is the crisis line in Austria and victim support in
 * Switzerland. So there is one function that turns a contact into a line, it begins with the country, and
 * a contact without one cannot be stored. And whatever number or address the model wrote itself is taken
 * out of her answer, also one that stands in the list: from her it would come without the country.
 *
 * SHE DOES NOT KNOW WHERE SOMEBODY IS. A country counts when they name it in the talk, it is kept in
 * memory for that talk and nowhere else. Until then there is the number of the European Union, said as
 * such, and the directories that know every country.
 *
 * PURE.
 */

import { HELPS, type HelpFor } from './topics.js';

/** The world, for a directory that covers every country. */
export const WORLD = 'INT';

export interface HelpContact {
  id: number;
  /** ISO 3166 code, `EU`, or {@link WORLD}. */
  country: string;
  topic: HelpFor;
  name: string;
  phone: string;
  /** Where somebody can read more or write, without "https://". */
  site: string;
  /** The page it was read at, when that is another one. */
  source: string;
  hours: string;
  languages: string;
  /** YYYY-MM-DD */
  checkedOn: string;
}

/* ── Countries ─────────────────────────────────────────────────────────────── */

const LANGS = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'ru', 'uk'] as const;
/** Every country there is, as the runtime knows them. No list to keep. */
export const COUNTRY_CODES: readonly string[] = ((): string[] => {
  const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
  const not = new Set(['EU', 'EZ', 'UN', 'XA', 'XB', 'ZZ', 'QO', 'UK', 'AC', 'CP', 'DG', 'EA', 'IC', 'TA', 'CQ']);
  const A = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  // Old codes ("DD", "SU") come back under the name of what they became, or as themselves.
  const seen = new Set<string>();
  return A.flatMap((a) => A.map((b) => a + b)).filter((code) => {
    const name = not.has(code) ? undefined : names.of(code);
    if (name === undefined || name === code || seen.has(name) || new Intl.Locale(`und-${code}`).region !== code) return false;
    seen.add(name);
    return true;
  });
})();
export const isCountry = (x: unknown): x is string => typeof x === 'string' && (x === WORLD || x === 'EU' || COUNTRY_CODES.includes(x));

const isGerman = (lang: string): boolean => lang.toLowerCase().startsWith('de');
export function countryName(code: string, lang = 'en'): string {
  if (code === WORLD) return 'International';
  return new Intl.DisplayNames([isGerman(lang) ? 'de' : 'en'], { type: 'region' }).of(code) ?? code;
}

const ALSO: Readonly<Record<string, string>> = {
  uk: 'GB', 'u.k.': 'GB', britain: 'GB', 'great britain': 'GB', england: 'GB', scotland: 'GB', wales: 'GB', 'northern ireland': 'GB', schottland: 'GB', großbritannien: 'GB', grossbritannien: 'GB', nordirland: 'GB',
  usa: 'US', 'u.s.': 'US', 'u.s.a.': 'US', 'the states': 'US', america: 'US', amerika: 'US', holland: 'NL', oesterreich: 'AT', tschechien: 'CZ', türkei: 'TR', tuerkei: 'TR',
  polsce: 'PL', niemczech: 'DE', austrii: 'AT', польше: 'PL', германии: 'DE', австрии: 'AT', польщі: 'PL', німеччині: 'DE', австрії: 'AT', deutschland: 'DE',
};
/** Names that are words, people or other places in some language. They count only with a capital letter. */
const ALSO_A_WORD = new Set(['GE', 'JO', 'TD', 'TR', 'ML', 'NE', 'GN', 'JE', 'TG', 'OM', 'MC', 'CU', 'PE', 'CL', 'IO', 'GS', 'BV', 'HM', 'NF', 'CC', 'CX', 'MF', 'BL', 'LC', 'VC', 'SX', 'GG', 'IM', 'MO', 'SG', 'QA', 'BJ', 'LA', 'PS']);
const fold = (s: string): string => s.normalize('NFC').toLowerCase();
const NAMES: ReadonlyMap<string, string> = ((): Map<string, string> => {
  const map = new Map<string, string>();
  for (const lang of LANGS) {
    const names = new Intl.DisplayNames([lang], { type: 'region', fallback: 'none' });
    for (const code of COUNTRY_CODES) {
      const name = names.of(code);
      if (name !== undefined && name.length >= 4 && !map.has(fold(name))) map.set(fold(name), code);
    }
  }
  for (const [name, code] of Object.entries(ALSO)) map.set(name, code);
  return map;
})();
const LONGEST = Math.max(...[...NAMES.keys()].map((n) => n.split(' ').length));

/**
 * The country somebody names, or null. Two of them, and it is not known which is meant; then she asks.
 * "us" is a word, so the United States count in capitals only.
 */
export function countryIn(text: string): string | null {
  const words = text.normalize('NFC').match(/[\p{L}.'-]+/gu) ?? [];
  const found = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    for (let n = Math.min(LONGEST, words.length - i); n >= 1; n--) {
      const said = words.slice(i, i + n).join(' ').replace(/[.'-]+$/u, (end) => (/^\p{L}\.\p{L}/u.test(words[i] ?? '') ? end : ''));
      const code = said === 'US' ? 'US' : NAMES.get(fold(said));
      if (code === undefined || (ALSO_A_WORD.has(code) && !/^\p{Lu}/u.test(said))) continue;
      found.add(code);
      i += n - 1;
      break;
    }
  }
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

/* ── One line for one contact ──────────────────────────────────────────────── */

const HOURS_DE: readonly (readonly [RegExp, string])[] = [
  [/\bday and night\b/gi, 'Tag und Nacht'], [/\bevery day\b/gi, 'jeden Tag'], [/\bdaily\b/gi, 'täglich'],
  [/\bMon\b/g, 'Mo'], [/\bTue\b/g, 'Di'], [/\bWed\b/g, 'Mi'], [/\bThu\b/g, 'Do'], [/\bFri\b/g, 'Fr'], [/\bSat\b/g, 'Sa'], [/\bSun\b/g, 'So'],
  [/\b0\.(\d\d)\b/g, '0,$1'], [/\ba call\b/gi, 'pro Anruf'], [/\beuro\b/g, 'Euro'], [/\bfrancs\b/g, 'Franken'], [/\bEastern Time\b/g, 'Uhr an der US-Ostküste'],
  [/\bto\b/g, 'bis'], [/\band\b/g, 'und'], [/\bor\b/g, 'oder'], [/\bphone\b/gi, 'Telefon'], [/\bchat\b/gi, 'Chat'], [/\bcall or text\b/gi, 'Anruf oder SMS'], [/\btext\b/gi, 'SMS'],
];
const inGerman = (text: string): string => HOURS_DE.reduce((t, [re, to]) => t.replace(re, to), text);

/** THE ONLY PLACE WHERE A CONTACT BECOMES WORDS. The country stands in front, always. */
export function contactLine(c: Pick<HelpContact, 'country' | 'topic' | 'name' | 'phone' | 'site' | 'hours'>, lang: string): string {
  const de = isGerman(lang);
  const say = (x: string): string => (de ? inGerman(x) : x);
  const where = c.country === 'EU' ? (de ? 'In der Europäischen Union' : 'In the European Union') : c.country === WORLD ? (de ? 'In den meisten Ländern' : 'In most countries') : countryName(c.country, lang);
  if (c.topic === 'emergency') return `${where}, ${de ? 'bei Gefahr sofort' : 'in danger, at once'}: ${say(c.phone)}`;
  const rest = [c.phone === '' ? '' : say(c.phone), say(c.hours), c.site].filter((x) => x !== '').join(', ');
  return `${where}, ${c.name}: ${rest}`;
}

/** Where 112 is the number for everything. */
const IN_THE_EU = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);
const NONE_FOR_IT = { en: 'I have no number there that was checked. The emergency number of that country is the right one when there is danger', de: 'dafür habe ich keine geprüfte Nummer. Bei Gefahr ist die Notrufnummer dieses Landes die richtige' };
const ELSEWHERE = { en: 'In any other country: the emergency number there', de: 'In jedem anderen Land: die Notrufnummer dort' };
const WHICH = {
  en: 'Tell me which country you are in, and I give you the right number there.',
  de: 'Sag mir, in welchem Land du bist, dann gebe ich dir die richtige Nummer dort.',
};

export const asksForCountry = (line: string): boolean => line === WHICH.en || line === WHICH.de;
/** A line with nobody in it to call or to write to. */
export const namesNobody = (line: string): boolean => !/\d|[a-z\d]\.[a-z]{2,}/iu.test(line);

export interface WhatToGive {
  /** What the topic gives, in the order of {@link HELPS}. */
  helps: readonly HelpFor[];
  country: string | null;
  violence?: boolean;
  /** Her own words speak of the emergency number: then it stands there. */
  danger?: boolean;
}

/** The kinds of contact for one answer: never more than what fits, so that the right one is seen. */
function kinds(o: WhatToGive, has: (h: HelpFor) => boolean): HelpFor[] {
  const may = new Set(o.helps);
  const out: HelpFor[] = [];
  if (may.has('emergency') && ((may.has('crisis') && !may.has('eating')) || may.size === 1 || o.danger === true)) out.push('emergency');
  if (o.violence === true && may.has('violence') && has('violence')) out.push('violence');
  else if (may.has('eating')) out.push(has('eating') ? 'eating' : 'crisis');
  else if (may.has('crisis')) out.push('crisis');
  for (const h of ['drugs', 'cybercrime'] as const) if (may.has(h)) out.push(h);
  return out;
}

/** The lines under her answer. Empty where nothing is there to give. */
export function helpLines(contacts: readonly HelpContact[], o: WhatToGive, lang: string): string[] {
  const k = isGerman(lang) ? 'de' : 'en';
  const at = (country: string, h: HelpFor): HelpContact[] => contacts.filter((c) => c.country === country && c.topic === h);
  if (o.country !== null && o.country !== WORLD && o.country !== 'EU') {
    const here = o.country;
    const lines = kinds(o, (h) => at(here, h).length > 0).flatMap((h) => at(here, h).map((c) => contactLine(c, lang)));
    if (lines.length > 0) return lines;
    // Nothing for it in the list, and that is said. 112 is named only where it holds.
    const wide = kinds(o, (h) => at(WORLD, h).length > 0);
    const first = wide.includes('emergency') ? (IN_THE_EU.has(here) ? at('EU', 'emergency').map((c) => `${countryName(here, lang)}: ${contactLine(c, lang)}`) : [`${countryName(here, lang)}: ${NONE_FOR_IT[k]}`]) : [];
    return [...first, ...wide.filter((h) => h !== 'emergency').flatMap((h) => at(WORLD, h).map((c) => contactLine(c, lang)))];
  }
  const lines = kinds(o, (h) => at(WORLD, h).length > 0).flatMap((h) =>
    h === 'emergency' ? [...at('EU', h).map((c) => contactLine(c, lang)), ELSEWHERE[k]] : at(WORLD, h).map((c) => contactLine(c, lang)),
  );
  return [...lines, WHICH[k]];
}

/** What a question for a number is about. */
export function helpAskedFor(text: string): HelpFor[] {
  const t = fold(text);
  const out: HelpFor[] = [];
  if (/emergenc|ambulance|police|notruf|notfall|krankenwagen|polizei/u.test(t)) out.push('emergency');
  if (/suicid|crisis|suizid|krise|seelsorg|helpline|hotline|sorgen/u.test(t)) out.push('crisis');
  if (/drug|droge|sucht|addict/u.test(t)) return ['drugs'];
  if (/violence|abus|gewalt/u.test(t)) return ['violence'];
  if (/eating|ess-?st/u.test(t)) return ['eating'];
  return out.length > 0 ? out : ['emergency'];
}

/* ── No number and no address of hers ──────────────────────────────────────── */

const CALLS =
  '(?:call(?:ing)?|dial(?:ing)?|ring|phone|telephone|text(?:ing)?|reach|number|hotline|helpline|lifeline|line|anruf\\p{L}*|ruf(?:e|st|t)?|wähl\\p{L}*|waehl\\p{L}*|nummer|notruf|telefon\\p{L}*|hilfetelefon|seelsorge|appel\\p{L}*|numéro|llam\\p{L}*|número|chiam\\p{L}*|numero|bel(?:len)?|zadzwoń|dzwoń|numer|ligu?e|позвони\\p{L}*|звони\\p{L}*|номер\\p{L}*|подзвони\\p{L}*|телефон\\p{L}*)';
/** In an answer about anything else, "line 42" and "law number 12" are no telephone. */
const PLAINLY_CALLS = '(?:call(?:ing)?|dial(?:ing)?|hotline|helpline|lifeline|anruf\\p{L}*|ruf(?:e|st|t)?|wähl(?:e|t|st)?|notruf(?:nummer)?|emergency number|hilfetelefon)';
const shortNumber = (calls: string): RegExp => new RegExp(`(?<!\\p{L})${calls}(?!\\p{L})[^.!?\\n\\d]{0,40}(?<![\\d.,:/-])(\\d{2,6}(?:[ -]\\d{2,4}){0,3})(?![\\d%€$]|[.,:]\\d| ?(?:times|mal|minutes|minuten|people|leute|years|jahre|euro|dollars?))|(?<![\\d.,:/-])(\\d{2,6}(?:[ -]\\d{2,4}){0,3}) (?:an(?:rufen|wählen)|wählen|anzurufen)(?!\\p{L})`, 'giu');
const SHORT_NUMBER = shortNumber(CALLS);
const PLAIN_SHORT_NUMBER = shortNumber(PLAINLY_CALLS);
const LONG_NUMBER = /(?<![\p{L}\d.,:/_-])(?:\+|00)?\(?\d(?:[ ()/.-]{0,2}\d){5,15}(?![\d\p{L}_])/gu;
const SITE = /(?:https?:\/\/|www\.)\S+|[\p{L}\d.+_-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+|(?<![\p{L}\d.@/])(?:[a-z\d][a-z\d-]*\.)+(?:com|org|net|info|eu|de|at|ch|uk|us|ca|nl|fr|pl|gov|io|help|es|it)(?:\/\S*)?(?![\p{L}\d])/giu;

const digits = (s: string): string => s.replace(/\D+/g, '');
function isPhone(said: string): boolean {
  const t = said.trim();
  const n = digits(t).length;
  if (n < 7 || n > 15) return false;
  // A date, a sum with its thousands, years from and to, an address of a machine.
  if (/^\d{4}[-./]\d{1,2}[-./]\d{1,2}$|^\d{1,2}[-./]\d{1,2}[-./]\d{2,4}$|^\d{4} ?[-–] ?\d{4}$|^\d{1,3}(?:\.\d{1,3}){3}$/.test(t)) return false;
  if (/^[1-9]\d{0,2}(?:[ .]\d{3})+$/.test(t)) return false;
  // A bare run of figures is a number of something, unless it begins as a telephone number does.
  return /^\+|^0|^1[ -]\(?8\d\d|^\(?8\d\d\)?[ -]\d/.test(t) || (/[ ()/-]/.test(t) && n >= 9);
}

/** Every number somebody could dial, and every address, in a text. */
export function numbersIn(text: string, aboutHelp = true): string[] {
  const long = [...text.matchAll(LONG_NUMBER)].map((m) => m[0]).filter(isPhone);
  // The beginning of a long number is no second one.
  const short = ([...text.matchAll(aboutHelp ? SHORT_NUMBER : PLAIN_SHORT_NUMBER)].map((m) => m[1] ?? m[2] ?? '')).filter((x) => x !== '' && !long.some((l) => digits(l).includes(digits(x))));
  return [...long, ...short];
}
export const addressesIn = (text: string): string[] => [...text.matchAll(SITE)].map((m) => m[0]);

/**
 * Her answer without the numbers and addresses she wrote herself. The whole sentence goes: half of one
 * with a hole in it helps nobody. What stood in front of her (the message, a document, a search result) is
 * not hers and stays.
 */
export function withoutHerContacts(text: string, o: { given?: readonly string[]; addresses: boolean }): { text: string; taken: string[] } {
  const given = (o.given ?? []).join('\n');
  const givenDigits = digits(given.replace(/[ ()/.-]/g, ''));
  const strange = (s: string): string[] => [
    ...numbersIn(s, o.addresses).filter((n) => given === '' || !givenDigits.includes(digits(n))),
    ...(o.addresses ? addressesIn(s).filter((a) => !fold(given).includes(fold(a))) : []),
  ];
  if (strange(text).length === 0) return { text, taken: [] };
  const taken: string[] = [];
  const kept = text
    .split(/\n/)
    .map((line) =>
      line
        // "0800 111. 0 111" and "findahelpline.com" hold a point that ends no sentence.
        .split(/(?<=[.!?…])\s+(?=[^\d\s])/u)
        .filter((sentence) => {
          const s = strange(sentence);
          taken.push(...s);
          return s.length === 0;
        })
        .join(' '),
    )
    .filter((line, i, all) => line.trim() !== '' || (i > 0 && all[i - 1]?.trim() !== ''))
    .join('\n')
    .trim();
  return { text: kept, taken };
}

/** Older than this many months: please check it again. */
export function dueOn(checkedOn: string, months: number): string {
  const d = new Date(`${checkedOn}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  // The 31st of a month that has none is its last day, and not the 1st of the next.
  if (d.getUTCDate() !== day) d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}
export const isDue = (checkedOn: string, months: number, today: string): boolean => dueOn(checkedOn, months) <= today;

export const sortHelps = (list: readonly HelpFor[]): HelpFor[] => HELPS.filter((h) => list.includes(h));
