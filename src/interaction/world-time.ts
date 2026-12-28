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
