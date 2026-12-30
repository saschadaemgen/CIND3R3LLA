/**
 * What time it is somewhere (CCB-S6-041 part 1, point 8, D-307).
 *
 * THE DEFECT. "What is time in every country, give me the list" was answered with "I don't have
 * access to current time zones". The runtime carries every zone there is, and which country
 * lies in which; nobody had asked it.
 *
 * The same shape as `counting.ts`: a predicate over the text, a fact worked out here, and null
 * for everything that is not plainly a question about the time. PURE but for the zone tables.
 */

import { numberWords } from './confidence.js';
import type { Counted } from './counting.js';
import { fold } from './text.js';

type Lang = 'en' | 'de';
interface Place {
  label: string;
  zone: string;
}

/** Countries that lie in several zones, by the cities people mean. */
const BIG: Record<string, [string, string][]> = {
  US: [['New York', 'America/New_York'], ['Chicago', 'America/Chicago'], ['Denver', 'America/Denver'], ['Los Angeles', 'America/Los_Angeles']],
  CA: [['Toronto', 'America/Toronto'], ['Winnipeg', 'America/Winnipeg'], ['Vancouver', 'America/Vancouver']],
  AU: [['Sydney', 'Australia/Sydney'], ['Adelaide', 'Australia/Adelaide'], ['Perth', 'Australia/Perth']],
  BR: [['São Paulo', 'America/Sao_Paulo'], ['Manaus', 'America/Manaus']],
  RU: [['Moscow', 'Europe/Moscow'], ['Yekaterinburg', 'Asia/Yekaterinburg'], ['Vladivostok', 'Asia/Vladivostok']],
  MX: [['Mexico City', 'America/Mexico_City'], ['Tijuana', 'America/Tijuana']],
  ID: [['Jakarta', 'Asia/Jakarta'], ['Makassar', 'Asia/Makassar']],
};
/** Countries with far-off islands, by the zone nearly everybody there lives in. */
const MAIN: Record<string, string> = {
  ES: 'Europe/Madrid', PT: 'Europe/Lisbon', FR: 'Europe/Paris', CN: 'Asia/Shanghai', NZ: 'Pacific/Auckland', CL: 'America/Santiago',
  EC: 'America/Guayaquil', DK: 'Europe/Copenhagen', NO: 'Europe/Oslo', NL: 'Europe/Amsterdam', GB: 'Europe/London', KZ: 'Asia/Almaty', UA: 'Europe/Kiev', AR: 'America/Argentina/Buenos_Aires',
};
const COUNTRY_ALIAS: Record<string, string> = {
  usa: 'US', us: 'US', america: 'US', amerika: 'US', 'the states': 'US', states: 'US', 'united states of america': 'US', uk: 'GB', england: 'GB', britain: 'GB', 'great britain': 'GB', grossbritannien: 'GB',
  scotland: 'GB', schottland: 'GB', wales: 'GB', uae: 'AE', emirates: 'AE', emirate: 'AE', holland: 'NL', korea: 'KR', 'south korea': 'KR', 'north korea': 'KP', turkey: 'TR', tuerkei: 'TR', 'czech republic': 'CZ', tschechien: 'CZ',
};
const CITY_ZONE: Record<string, string> = {
  'Asia/Shanghai': 'beijing|peking|shenzhen|guangzhou', 'Asia/Kolkata': 'mumbai|delhi|new delhi|neu delhi|bangalore|bengaluru|chennai|kolkata|calcutta|kalkutta|hyderabad',
  'America/Los_Angeles': 'los angeles|la|san francisco|seattle|las vegas|san diego|california|kalifornien|silicon valley|portland|pst|pacific time', 'America/New_York': 'new york|new york city|nyc|boston|miami|washington|washington dc|philadelphia|atlanta|florida|est|eastern time',
  'America/Chicago': 'houston|dallas|austin|texas|new orleans', 'Europe/Berlin': 'munich|muenchen|hamburg|cologne|koeln|frankfurt|stuttgart|duesseldorf|leipzig|dresden|hannover|bremen|cet|mez',
  'Europe/Madrid': 'barcelona|valencia|seville|sevilla', 'Europe/Rome': 'rom|milan|mailand|naples|neapel|venice|venedig|florence|florenz|turin', 'Europe/Zurich': 'zuerich|geneva|genf|basel|bern', 'Europe/Vienna': 'wien|salzburg|graz',
  'Europe/Kiev': 'kyiv|kiew|kiev|lviv|odessa|odesa', 'Europe/Moscow': 'moskau|saint petersburg|st petersburg|sankt petersburg', 'Europe/Lisbon': 'lissabon|porto', 'Europe/Athens': 'athen', 'Europe/Warsaw': 'warschau|krakow|krakau|danzig|gdansk|lodz',
  'Europe/Prague': 'prag', 'Europe/Brussels': 'bruessel', 'Europe/Copenhagen': 'kopenhagen', 'Europe/London': 'manchester|liverpool|birmingham|edinburgh|glasgow', 'Europe/Paris': 'lyon|marseille|nice|nizza', 'Asia/Tokyo': 'tokio|osaka|kyoto',
  'Africa/Cairo': 'kairo', 'Asia/Singapore': 'singapur', 'Asia/Seoul': 'busan', 'America/Sao_Paulo': 'rio|rio de janeiro|brasilia', 'Pacific/Honolulu': 'hawaii', 'Asia/Makassar': 'bali', 'Africa/Johannesburg': 'cape town|kapstadt|durban|pretoria',
  'Asia/Dubai': 'abu dhabi', 'Asia/Jerusalem': 'tel aviv', 'Asia/Ho_Chi_Minh': 'hanoi|saigon', 'Australia/Sydney': 'canberra', 'America/Toronto': 'montreal|ottawa', UTC: 'utc|gmt|zulu',
};
const WORLD: Record<Lang, [string, string][]> = {
  en: [['Los Angeles', 'America/Los_Angeles'], ['New York', 'America/New_York'], ['São Paulo', 'America/Sao_Paulo'], ['London', 'Europe/London'], ['Berlin', 'Europe/Berlin'], ['Cairo', 'Africa/Cairo'], ['Dubai', 'Asia/Dubai'], ['New Delhi', 'Asia/Kolkata'], ['Tokyo', 'Asia/Tokyo'], ['Sydney', 'Australia/Sydney']],
  de: [['Los Angeles', 'America/Los_Angeles'], ['New York', 'America/New_York'], ['São Paulo', 'America/Sao_Paulo'], ['London', 'Europe/London'], ['Berlin', 'Europe/Berlin'], ['Kairo', 'Africa/Cairo'], ['Dubai', 'Asia/Dubai'], ['Neu-Delhi', 'Asia/Kolkata'], ['Tokio', 'Asia/Tokyo'], ['Sydney', 'Australia/Sydney']],
};

const key = (s: string): string => fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const titled = (s: string): string => s.replace(/(?<![\p{L}])\p{L}/gu, (c) => c.toUpperCase());

let cities: Map<string, Place> | null = null;
let countries: Map<string, string> | null = null;
function tables(): { cities: Map<string, Place>; countries: Map<string, string> } {
  if (cities === null || countries === null) {
    cities = new Map();
    countries = new Map();
    for (const zone of Intl.supportedValuesOf('timeZone')) {
      const parts = zone.split('/');
      if (parts.length < 2 || parts[0] === 'Etc') continue;
      const label = (parts[parts.length - 1] as string).replace(/_/g, ' ');
      cities.set(key(label), { label, zone });
    }
    for (const [zone, names] of Object.entries(CITY_ZONE)) {
      for (const name of names.split('|')) cities.set(name, { label: name.length <= 3 ? name.toUpperCase() : titled(name), zone });
    }
    for (const lang of ['en', 'de']) {
      const names = new Intl.DisplayNames([lang], { type: 'region', fallback: 'none' });
      for (let a = 65; a <= 90; a++) {
        for (let b = 65; b <= 90; b++) {
          const code = String.fromCharCode(a, b);
          const name = names.of(code);
          if (name !== undefined && zonesOf(code).length > 0) countries.set(key(name), code);
        }
      }
    }
    for (const [name, code] of Object.entries(COUNTRY_ALIAS)) countries.set(name, code);
  }
  return { cities, countries };
}

function zonesOf(code: string): string[] {
  try {
    const locale = new Intl.Locale(`und-${code}`) as Intl.Locale & { getTimeZones?: () => string[] | undefined; timeZones?: string[] };
    return locale.getTimeZones?.() ?? locale.timeZones ?? [];
  } catch {
    return [];
  }
}

const offsetAt = (at: Date, zone: string): string =>
  new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? '';

function placesOf(phrase: string, at: Date, lang: Lang): Place[] | null {
  const k = key(phrase).replace(/^(?:the|der|die|das|den|dem|city of|stadt) /u, '');
  if (k === '') return null;
  const t = tables();
  const code = t.countries.get(k) ?? t.countries.get(`the ${k}`);
  if (code !== undefined) {
    const label = new Intl.DisplayNames([lang], { type: 'region' }).of(code) ?? titled(k);
    if (BIG[code]) return BIG[code].map(([city, zone]) => ({ label: city, zone }));
    if (MAIN[code]) return [{ label, zone: MAIN[code] }];
    const byOffset = new Map<string, string>();
    for (const zone of zonesOf(code)) if (!byOffset.has(offsetAt(at, zone))) byOffset.set(offsetAt(at, zone), zone);
    const zones = [...byOffset.values()];
    if (zones.length === 1) return [{ label, zone: zones[0] as string }];
    return zones.slice(0, 4).map((zone) => ({ label: (zone.split('/').pop() as string).replace(/_/g, ' '), zone }));
  }
  const city = t.cities.get(k);
  return city ? [city] : null;
}

/* ── The question ─────────────────────────────────────────────────────────── */

const LEAD = String.raw`^(?:(?:hey|hi|ok|okay|so|and|well|und|also|na|please|bitte|tell me|give me|show me|sag mir|gib mir|(?:can|could) you (?:please )?tell me|do you know|(?:kannst|könntest) du mir (?:bitte )?sagen,?|weißt du,?)[\s,]+)*`;
const NOW = String.raw`(?:\s+(?:right now|now|currently|at the moment|today|please|jetzt|gerade|im moment|aktuell|bitte|there|dort))*`;
const ASKS = new RegExp(
  `${LEAD}(?:what(?:'s|\\s+is)?\\s+(?:the\\s+)?(?:current\\s+|local\\s+|exact\\s+)?time(?:\\s+is\\s+it|\\s+do\\s+we\\s+have)?|what\\s+hour\\s+is\\s+it|(?:the\\s+)?(?:current\\s+|local\\s+)?time|wie\\s+sp(?:ä|ae)t\\s+(?:ist|haben)\\s+(?:es|wir)|wie\\s*viel\\s+uhr\\s+(?:ist|haben)\\s+(?:es|wir)|(?:was|wie)\\s+ist\\s+die\\s+(?:aktuelle\\s+)?(?:uhrzeit|zeit)|welche\\s+uhrzeit\\s+(?:ist|haben)\\s+(?:es|wir)|(?:die\\s+)?(?:aktuelle\\s+)?uhrzeit)` +
    `${NOW}(?:\\s+(?:in|at|for|of|im|auf|von|f(?:ü|ue)r)\\s+(.+?))?${NOW}\\s*[?!.]*$`,
  'iu',
);
const EVERYWHERE =
  /\b(?:every|all|each|any|different|various|most)\s+(?:the\s+)?(?:countr(?:y|ies)|nations?|cit(?:y|ies)|time\s*zones?)|\b(?:around|across|all\s+over)\s+the\s+(?:world|globe)|\bworld\s*(?:wide|clock|time)|\b(?:jede[mnrs]?|alle[nr]?|verschiedene[nr]?)\s+(?:l(?:ä|ae)nder\p{L}*|land|st(?:ä|ae)dte\p{L}*|stadt|zeitzonen?)|\bweltweit|\bweltuhr|\bauf\s+der\s+(?:ganzen\s+)?welt/iu;
const ABOUT_TIME = /\b(?:time|times|hour|clock|uhrzeit(?:en)?|uhr|sp(?:ä|ae)t|zeit(?:en)?)\b/iu;
const NOT_THE_CLOCK = /\b(?:best|worst|right|wrong|perfect|beste[nrs]?|richtige[nrs]?)\s+(?:times?|zeit)\b|\b(?:first|last|every|each|any|long|same|free|some|this|of\s+all|one|good|bad)\s+times?\b|\bzum\s+ersten\s+mal|\btimes?\s+(?:to|for|i|you|we|when|as|more|faster|better)\b|\bhow\s+(?:do|does|many|often)\b|\bwhy\b|\bwarum\b/iu;

const clockIn = (at: Date, zone: string, lang: Lang): { h24: string; h12: string; day: string } => ({
  h24: new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at),
  h12: new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true }).format(at).replace(/\u202f/g, ' '),
  day: new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-GB', { timeZone: zone, weekday: 'long' }).format(at),
});

/* ── Between two places (CCB-S6-052) ──────────────────────────────────────── */

export type { Place as TimePlace };

/**
 * THE DEFECT. "How many hours ahead of Berlin is that?" was answered with 7 for Tokyo in winter,
 * which is the summer value: it came from the model and not from the clock. So a difference and
 * "what time is it there when it is nine here" are worked out like the time itself, for the day
 * it is asked on or the season that is named.
 */
const minutesAhead = (at: Date, zone: string): number => {
  const m = /GMT(?:([+-])(\d{2}):(\d{2}))?/u.exec(offsetAt(at, zone));
  return m?.[1] === undefined ? 0 : (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
};

const BEFORE_A_PLACE = String.raw`(?:in|at|between|and|or|of|than|from|to|is|are|vs|versus|behind|im|zwischen|und|oder|als|von|nach|zu|vor|hinter|ist|liegt|gegen(?:ü|ue)ber|f(?:ü|ue)r|for)`;
/** Every place named in a text, in the order they stand there. */
export function placesIn(text: string, at: Date, language: string): Place[] {
  const lang: Lang = language.toLowerCase().startsWith('de') ? 'de' : 'en';
  const words = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}.'’-]*/gu)].map((m) => m[0].replace(/[.'’-]+$/u, ''));
  const found: Place[] = [];
  for (let i = 0; i < words.length; i++) {
    if (i > 0 && !new RegExp(`^${BEFORE_A_PLACE}$`, 'iu').test(words[i - 1] ?? '') && !/^\p{Lu}/u.test(words[i] ?? '')) continue;
    for (let n = 3; n >= 1; n--) {
      const phrase = words.slice(i, i + n).join(' ');
      if (words.length < i + n) continue;
      // "is", "us" and "la" are words as well.
      if (phrase.length <= 3 && !/^\p{Lu}{2,3}$/u.test(phrase)) continue;
      const here = placesOf(phrase, at, lang);
      if (here === null) continue;
      if (!found.some((p) => p.zone === here[0]?.zone && p.label === here[0].label)) found.push(here[0] as Place);
      i += n - 1;
      break;
    }
  }
  return found;
}

const DIFFERENCE = new RegExp(
  [
    String.raw`\b(?:how\s+(?:many\s+hours|much|far)|what)\b.{0,60}\b(?:ahead|behind|apart|difference|in\s+front|later|earlier)\b`,
    String.raw`\btime\s+(?:zone\s+)?difference\b|\bhours?\s+(?:ahead|behind|apart)\b`,
    String.raw`\bwie\s*viele?\s+stunden\b.{0,60}\b(?:vor|hinter|voraus|zur(?:ü|ue)ck|unterschied|auseinander|weiter|sp(?:ä|ae)ter|fr(?:ü|ue)her)\b`,
    String.raw`\bzeit(?:unterschied|verschiebung|differenz)\b|\bstunden\s+(?:unterschied|voraus)\b`,
  ].join('|'),
  'iu',
);
const NOT_BETWEEN_PLACES = /\b(?:until|till|ago|since|sleep|last|take|takes|need|bis|her|seit|dauert|brauch\p{L}*|schlaf\p{L}*|train|flight|zug|flug)\b/iu;

const HOUR_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, noon: 12, midday: 12, midnight: 0,
  ein: 1, eins: 1, zwei: 2, drei: 3, vier: 4, 'fünf': 5, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, 'zwölf': 12, zwoelf: 12, mittag: 12, mitternacht: 0,
};
const HOUR = `(?:\\d{1,2}(?:[:.]\\d{2})?|${Object.keys(HOUR_WORDS).join('|')})`;
const AT_WHAT_TIME = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(half\s+past\s+|halb\s+|quarter\s+past\s+|viertel\s+nach\s+|quarter\s+to\s+|viertel\s+vor\s+)?(${HOUR})(?![\p{L}\p{N}])(?:\s*(?:o'?clock|uhr)(?:\s+(\d{2}))?)?\s*(a\.?m\.?|p\.?m\.?|in\s+the\s+(?:early\s+)?(?:morning|afternoon|evening)|at\s+night|morgens|vormittags|fr(?:ü|ue)h|mittags|nachmittags|abends|nachts|am\s+(?:morgen|vormittag|nachmittag|abend)|in\s+der\s+(?:nacht|fr(?:ü|ue)h))?`,
  'iu',
);

/** Hours and minutes as they were said, or null. `open` says that it may as well be the evening. */
function timeSaid(text: string): { h: number; m: number; open: boolean } | null {
  const t = AT_WHAT_TIME.exec(text);
  if (t === null) return null;
  const [, part = '', hour = '', late, when = ''] = t;
  const [hh = '', mm] = hour.toLowerCase().split(/[:.]/);
  let h = HOUR_WORDS[hh] ?? Number(hh);
  let m = Number(mm ?? late ?? '0');
  if (!Number.isFinite(h) || h > 24 || m > 59) return null;
  const named = /^(?:noon|midday|midnight|mittag|mitternacht)$/iu.test(hh);
  const evening = /p\.?m|afternoon|evening|night|nachmittag|abend|nacht/iu.test(when);
  const morning = /a\.?m|morning|morgen|vormittag|fr(?:ü|ue)h/iu.test(when);
  const atNight = /night|nacht/iu.test(when);
  if (evening && h < 12 && !(atNight && h < 5)) h += 12;
  if (morning && h === 12) h = 0;
  if (/half\s+past/iu.test(part)) m = 30;
  if (/quarter\s+past|viertel\s+nach/iu.test(part)) m = 15;
  if (/halb/iu.test(part)) { h -= 1; m = 30; }
  if (/quarter\s+to|viertel\s+vor/iu.test(part)) { h -= 1; m = 45; }
  return { h: ((h % 24) + 24) % 24, m, open: !named && when === '' && !evening && !morning && mm === undefined && h >= 1 && h <= 11 };
}

const WHAT_TIME = /\b(?:what\s+(?:is\s+the\s+)?time|what's\s+the\s+time|what\s+hour|how\s+late|wie\s+sp(?:ä|ae)t|wie\s*viel\s+uhr|welche\s+(?:uhr)?zeit|was\s+ist\s+(?:die|dann)\s+(?:uhr)?zeit)\b/iu;
const WHEN_IT_IS = /\b(?:when|if|wenn|falls)\s+(?:it(?:'s|’s|\s+is)|es)\s+(.+)$/iu;
const WHICH_DAY = /\b(?:is\s+(?:it|that)|it(?:'s|’s)|ist\s+(?:es|das)(?:\s+dort|\s+da)?|ist\s+(?:dort|da))\s+(?:\p{L}+\s+){0,2}?(?:already\s+|still\s+|schon\s+|noch\s+)?(?:tomorrow|yesterday|the\s+next\s+day|morgen|gestern|heute)\b(?=\s*(?:there|here|already|dort|da|in\b|[?!.,]|$))|\b(?:what|which)\s+day\s+is\s+it\s+(?:there|in)\b|\bwelcher\s+(?:wochen)?tag\s+ist\s+(?:es\s+)?(?:dort|da|in)\b/iu;

/** Might this be a question for {@link betweenPlaces}? Asked before the place spoken of is looked for. */
export const mayBeBetweenPlaces = (text: string): boolean =>
  DIFFERENCE.test(text) || WHICH_DAY.test(text) || (WHEN_IT_IS.test(text) && WHAT_TIME.test(text));

/** The moment at which the clock of a zone shows this, on the day it is there now. */
function momentAt(at: Date, zone: string, h: number, m: number): Date {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  const asUtc = Date.parse(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
  const once = new Date(asUtc - minutesAhead(new Date(asUtc), zone) * 60_000);
  return new Date(asUtc - minutesAhead(once, zone) * 60_000);
}
const dayNumber = (at: Date, zone: string): number =>
  Math.round(Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)}T00:00:00Z`) / 86_400_000);

/**
 * How far two places are apart, or what the clock shows in one when it shows something in the
 * other; null for everything else. `there` is the place just spoken of.
 */
export function betweenPlaces(
  text: string,
  clock: { at: Date; timeZone: string },
  language: string,
  there: readonly Place[] = [],
): (Counted & { place?: Place }) | null {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t === '' || t.length > 200) return null;
  const lang: Lang = language.toLowerCase().startsWith('de') ? 'de' : 'en';
  const de = lang === 'de';
  const home: Place = { label: clock.timeZone.split('/').pop()?.replace(/_/g, ' ') ?? clock.timeZone, zone: clock.timeZone };
  const year = new Intl.DateTimeFormat('en-CA', { timeZone: clock.timeZone, year: 'numeric' }).format(clock.at);
  const season = /\b(?:in|im)\s+(?:the\s+)?(summer|sommer|winter)\b/iu.exec(t)?.[1]?.toLowerCase();
  const at = season === undefined ? clock.at : new Date(`${year}-${season === 'winter' ? '01' : '07'}-15T12:00:00Z`);

  // "What time is it in Tokyo when it is nine in the evening here?"
  const cond = WHEN_IT_IS.exec(t);
  if (cond !== null && WHAT_TIME.test(t)) {
    const said = timeSaid(cond[1] ?? '');
    if (said === null) return null;
    const asked = placesIn(t.slice(0, cond.index), at, lang)[0] ?? placesIn(t.slice(cond.index + cond[0].length), at, lang)[0];
    const inCond = placesIn(cond[1] ?? '', at, lang)[0];
    const dort = /\b(?:there|dort|da)\b/iu;
    const from = inCond ?? (dort.test(cond[1] ?? '') ? there[0] : undefined) ?? home;
    const here = /\b(?:here|hier|(?:bei|for|at)\s+(?:mir|uns|me|us|my\s+place))\b/iu.test(t.slice(0, cond.index)) || /\b(?:hier|bei\s+(?:mir|uns))\b\s*\?*$/iu.test(t);
    const to = asked ?? (here || (from.zone === there[0]?.zone && from !== home) ? home : there[0]);
    if (to === undefined || to.zone === from.zone) return null;
    const one = (h: number): { fact: string; h24: string; h12: string; from24: string; from12: string } => {
      const moment = momentAt(at, from.zone, h, said.m);
      const a = clockIn(moment, from.zone, lang);
      const b = clockIn(moment, to.zone, lang);
      const days = dayNumber(moment, to.zone) - dayNumber(moment, from.zone);
      const day = days === 0 ? '' : days > 0 ? (de ? ' am nächsten Tag' : ' on the next day') : de ? ' am Tag davor' : ' on the day before';
      return {
        fact: de ? `Wenn es in ${from.label} ${a.h24} Uhr ist, ist es in ${to.label} ${b.h24} Uhr${day}.` : `When it is ${a.h24} (${a.h12}) in ${from.label}, it is ${b.h24} (${b.h12}) in ${to.label}${day}.`,
        h24: b.h24, h12: b.h12, from24: a.h24, from12: a.h12,
      };
    };
    const first = one(said.h);
    // English says "nine" for both; German goes on to 24.
    const second = said.open && !de ? one(said.h + 12) : null;
    const spell = (x: { h24: string; h12: string }): string[] => [
      x.h24, x.h24.replace(/^0/, ''), x.h12, x.h12.replace(' ', ''), x.h12.toLowerCase(), x.h12.toLowerCase().replace(' ', ''), x.h12.replace(' AM', ' a.m.').replace(' PM', ' p.m.'),
      ...(x.h24.endsWith(':00') ? [`${String(Number(x.h24.slice(0, 2)))} Uhr`, x.h12.replace(':00', ''), x.h12.replace(':00', '').toLowerCase(), x.h12.replace(':00 ', '').toLowerCase(), ...numberWords(Number(x.h12.split(':')[0]))] : []),
    ];
    const both = second === null ? [first] : [first, second];
    return {
      facts: both.map((x) => x.fact), mustCarry: both.map(spell), plain: both.map((x) => x.fact).join(' '), place: to,
      also: both.flatMap((x) => [x.h24, x.h12, x.from24, x.from12]),
    };
  }

  // "How many hours ahead of Berlin is that?"
  if (DIFFERENCE.test(t) && !NOT_BETWEEN_PLACES.test(t)) {
    const named = placesIn(t, at, lang);
    const [a, b] = named;
    const from = b !== undefined ? a : there[0] !== undefined && there[0].zone !== a?.zone ? there[0] : a;
    const to = b ?? (from === a ? home : a) ?? home;
    if (from === undefined || from.zone === to.zone) return null;
    const minutes = minutesAhead(at, from.zone) - minutesAhead(at, to.zone);
    const hours = Math.floor(Math.abs(minutes) / 60);
    const rest = Math.abs(minutes) % 60;
    const n = `${String(hours)}${rest === 0 ? '' : `:${String(rest).padStart(2, '0')}`}`;
    const when = season === undefined ? '' : de ? ` Das gilt im ${season === 'winter' ? 'Winter' : 'Sommer'}.` : ` That holds in ${season === 'winter' ? 'winter' : 'summer'}.`;
    const fact = minutes === 0
      ? de ? `${from.label} und ${to.label} haben dieselbe Uhrzeit.` : `${from.label} and ${to.label} have the same time.`
      : de
        ? `${from.label} ist ${to.label} ${n} ${n === '1' ? 'Stunde' : 'Stunden'} ${minutes > 0 ? 'voraus' : 'hinterher'}.`
        : `${from.label} is ${n} ${n === '1' ? 'hour' : 'hours'} ${minutes > 0 ? 'ahead of' : 'behind'} ${to.label}.`;
    const half = rest === 30 ? [`${String(hours)}.5`, `${String(hours)},5`, `${String(hours)} and a half`, `${String(hours)}½`, 'halb', 'half'] : [];
    return {
      facts: [`${fact}${when}`], plain: `${fact}${when}`, place: from,
      mustCarry: minutes === 0 ? [['same', 'dieselbe', 'gleiche', 'gleich', 'no difference', 'keinen', 'kein']] : [[n, ...(rest === 0 ? numberWords(hours) : []), ...half]],
      also: half,
    };
  }

  // "Is it already tomorrow there?"
  if (WHICH_DAY.test(t)) {
    const to = placesIn(t, at, lang)[0] ?? (/\b(?:there|dort|da|that|das)\b/iu.test(t) ? there[0] : undefined);
    if (to === undefined || to.zone === home.zone) return null;
    const a = clockIn(clock.at, to.zone, lang);
    const b = clockIn(clock.at, home.zone, lang);
    const fact = de ? `In ${to.label} ist es ${a.day}, ${a.h24} Uhr, und in ${home.label} ${b.day}.` : `In ${to.label} it is ${a.day}, ${a.h24} (${a.h12}), and in ${home.label} it is ${b.day}.`;
    return { facts: [fact], mustCarry: [[a.day]], plain: fact, also: [a.h12, a.h24], place: to };
  }
  return null;
}

/** Did she just tell somebody the time? Then "and Tokyo?" is about that. */
export const saidTheTime = (text: string): boolean => /(?<!\d)(?:[01]?\d|2[0-3]):[0-5]\d(?!\d)/u.test(text);

/**
 * The time that was asked for, or null when this is no question about it.
 *
 * `follows` says she has just told this member a time, so a bare place is a question about one.
 */
export function tellTheTime(
  text: string,
  clock: { at: Date; timeZone: string },
  language: string,
  follows = false,
): Counted | null {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t === '' || t.length > 200) return null;
  const lang: Lang = language.toLowerCase().startsWith('de') ? 'de' : 'en';
  const de = lang === 'de';
  const said = (places: readonly Place[]): Counted => {
    const times = places.map((p) => ({ ...p, ...clockIn(clock.at, p.zone, lang) }));
    const facts = times.map((p) => (de ? `${p.label}: Dort ist es ${p.h24} Uhr, ${p.day}.` : `${p.label}: it is ${p.h24} there (${p.h12}), ${p.day}.`));
    return {
      facts,
      mustCarry: times.map((p) => [p.h24, p.h24.replace(/^0/, ''), p.h12, p.h12.replace(' ', ''), p.h12.toLowerCase(), p.h12.replace(' AM', ' a.m.').replace(' PM', ' p.m.')]),
      plain: times.length === 1
        ? de ? `${times[0]?.label ?? ''}: ${times[0]?.h24 ?? ''} Uhr, ${times[0]?.day ?? ''}.` : `${times[0]?.label ?? ''}: ${times[0]?.h24 ?? ''}, ${times[0]?.day ?? ''}.`
        : times.map((p) => `${p.label}: ${p.h24}, ${p.day}`).join('\n'),
      also: times.flatMap((p) => [p.h12, p.h24]),
    };
  };

  if (EVERYWHERE.test(t) && ABOUT_TIME.test(t.replace(/\btime\s*zones?\b/giu, 'time')) && !NOT_THE_CLOCK.test(t)) {
    const list = said(WORLD[lang].map(([label, zone]) => ({ label, zone }))).plain;
    return {
      facts: [], mustCarry: [], verbatim: true,
      plain: de
        ? `Alle Länder wären eine lange Liste. Hier sind zehn große Städte:\n${list}\nNenn mir jeden anderen Ort, und ich sage dir die Uhrzeit dort.`
        : `Every country would be a long list, so here are ten big cities:\n${list}\nName any other place and I will tell you the time there.`,
    };
  }

  const m = ASKS.exec(t);
  let phrase = m?.[1];
  if (m && phrase === undefined) {
    // "time" on its own is a word; the question has to be one.
    if (!/what|wie|welche|was/iu.test(m[0]) || /^\W*what(?:'s|\s+is)\s+time\W*$/iu.test(t)) return null;
    const own = clock.timeZone.split('/').pop()?.replace(/_/g, ' ') ?? clock.timeZone;
    return said([{ label: own, zone: clock.timeZone }]);
  }
  if (!m) {
    if (!follows) return null;
    phrase = /^(?:(?:and|or|und|oder|ok|okay)\s+)?(?:(?:what|how)\s+about\s+|was\s+ist\s+mit\s+|wie\s+ist\s+es\s+)?(?:in\s+|im\s+)?(?:der\s+|the\s+)?(.+?)\s*[?!.]*$/iu.exec(t)?.[1];
    if (phrase === undefined) return null;
  }
  const places: Place[] = [];
  for (const part of (phrase as string).split(/\s*(?:,|&|\/|\band\b|\bund\b|\bor\b|\boder\b)\s*/iu).filter((p) => p !== '')) {
    const found = placesOf(part.replace(new RegExp(`${NOW}$`, 'iu'), ''), clock.at, lang);
    if (found === null) {
      // Only where nothing else can be meant: "what is the time in my life" is no place.
      if (!m || !/time\s+is\s+it|current|local|sp(?:ä|ae)t|uhr/iu.test(m[0]) || /\b(?:my|your|the\s+(?:movie|book|story|game|song)|mein|dein)/iu.test(part)) return null;
      return {
        facts: [], mustCarry: [], verbatim: true,
        plain: de ? 'Diesen Ort finde ich in meinen Zeitzonen nicht. Nenn mir das Land oder eine größere Stadt in der Nähe, dann sage ich dir die Uhrzeit.' : 'I do not find that place in my time zones. Name me the country or a larger city near it, and I will tell you the time.',
      };
    }
    places.push(...found);
  }
  return places.length === 0 || places.length > 12 ? null : said(places);
}
