/**
 * What the program works out instead of the model (CCB-S6-041 part 1, D-305).
 *
 * THE DEFECT. "When will summer start? In how many days?" was answered "20 June 2027, 109 days
 * from now": both wrong, from a model that cannot count. And "2+2=" was answered "4." with the
 * line under it that says it is from memory and unchecked. A sum is not a memory.
 *
 * So sums, dates, the days, weeks and months between them, weekdays and the start of the seasons
 * are worked out here. She is given the result as a fact and words it; {@link holdsTheCount}
 * reads what she wrote, and where a figure is missing or one stands there that nobody worked
 * out, {@link Counted.plain} goes out instead.
 *
 * A PREDICATE OVER THE TEXT (D-183), and a narrow one: the whole question has to be of the kind.
 * "When does the summer school start?" is not a question about a season, and null is the answer
 * for everything this file does not know for certain.
 *
 * PURE. The clock and its zone arrive as arguments.
 */

import { numberWords } from './confidence.js';

export interface Counted {
  /** One sentence per thing worked out, in the language of the reply. */
  facts: string[];
  /** What a reply has to carry: for each entry, any one of the spellings. */
  mustCarry: string[][];
  /** The answer in the application's own words, for when hers does not hold. */
  plain: string;
  /** Other spellings of the same figures, which a wording may use ("6:05 PM"). */
  also?: string[];
  /** Goes out as it stands: a list is not for rewording. */
  verbatim?: true;
}

type Lang = 'en' | 'de';

/* ── The calendar ─────────────────────────────────────────────────────────── */

interface Day {
  y: number;
  /** 1 to 12. */
  m: number;
  d: number;
}

const DAY_MS = 86_400_000;
const serial = (day: Day): number => {
  const at = new Date(0);
  at.setUTCFullYear(day.y, day.m - 1, day.d);
  return Math.round(at.getTime() / DAY_MS);
};
const fromSerial = (n: number): Day => {
  const at = new Date(n * DAY_MS);
  return { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate() };
};
const exists = (day: Day): boolean => {
  const back = fromSerial(serial(day));
  return day.y >= 1583 && day.y <= 9999 && back.y === day.y && back.m === day.m && back.d === day.d;
};
/** 0 is Sunday. */
const weekdayOf = (day: Day): number => (((serial(day) + 4) % 7) + 7) % 7;
const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** The day it is, where the clock stands. */
function dayIn(at: Date, timeZone: string): Day {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(at);
  const of = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return { y: of('year'), m: of('month'), d: of('day') };
}

/** Whole months from one day to a later one, and the days that are left over. */
export function monthsAndDays(from: Day, to: Day): { months: number; days: number } {
  const plus = (n: number): Day => {
    const index = from.y * 12 + (from.m - 1) + n;
    const y = Math.floor(index / 12);
    const m = (index % 12) + 1;
    return { y, m, d: Math.min(from.d, daysInMonth(y, m)) };
  };
  let months = (to.y - from.y) * 12 + (to.m - from.m);
  if (serial(plus(months)) > serial(to)) months -= 1;
  return { months, days: serial(to) - serial(plus(months)) };
}

/**
 * The day an equinox or solstice falls on, in a zone. Meeus, Astronomical Algorithms, chapter
 * 27: right to about a minute for the years 1951 to 2050 and to a few for this millennium.
 */
export function seasonStart(year: number, season: 0 | 1 | 2 | 3, timeZone: string): Day {
  const t = (year - 2000) / 1000;
  const mean = [
    [2451623.80984, 365242.37404, 0.05169, -0.00411, -0.00057],
    [2451716.56767, 365241.62603, 0.00325, 0.00888, -0.0003],
    [2451810.21715, 365242.01767, -0.11575, 0.00337, 0.00078],
    [2451900.05952, 365242.74049, -0.06223, -0.00823, 0.00032],
  ][season] as number[];
  const jde0 = mean.reduce((sum, c, i) => sum + c * t ** i, 0);
  const c = (jde0 - 2451545) / 36525;
  const rad = Math.PI / 180;
  const w = (35999.373 * c - 2.47) * rad;
  const lambda = 1 + 0.0334 * Math.cos(w) + 0.0007 * Math.cos(2 * w);
  const terms: readonly [number, number, number][] = [
    [485, 324.96, 1934.136], [203, 337.23, 32964.467], [199, 342.08, 20.186], [182, 27.85, 445267.112],
    [156, 73.14, 45036.886], [136, 171.52, 22518.443], [77, 222.54, 65928.934], [74, 296.72, 3034.906],
    [70, 243.58, 9037.513], [58, 119.81, 33718.147], [52, 297.17, 150.678], [50, 21.02, 2281.226],
    [45, 247.54, 29929.562], [44, 325.15, 31555.956], [29, 60.93, 4443.417], [18, 155.12, 67555.328],
    [17, 288.79, 4562.452], [16, 198.04, 62894.029], [14, 199.76, 31436.921], [12, 95.39, 14577.848],
    [12, 287.11, 31931.756], [12, 320.81, 34777.259], [9, 227.73, 1222.114], [8, 15.45, 16859.074],
  ];
  const s = terms.reduce((sum, [a, b, k]) => sum + a * Math.cos((b + k * c) * rad), 0);
  const jde = jde0 + (0.00001 * s) / lambda;
  return dayIn(new Date((jde - 2440587.5) * DAY_MS), timeZone);
}

function easter(y: number): Day {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return { y, m: Math.floor(n / 31), d: (n % 31) + 1 };
}

const MONTHS: Record<Lang, string[]> = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
};
const WEEKDAYS: Record<Lang, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  de: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'],
};
const longDay = (day: Day, lang: Lang): string =>
  lang === 'de'
    ? `${String(day.d)}. ${MONTHS.de[day.m - 1] as string} ${String(day.y)}`
    : `${String(day.d)} ${MONTHS.en[day.m - 1] as string} ${String(day.y)}`;
const fullDay = (day: Day, lang: Lang): string => `${WEEKDAYS[lang][weekdayOf(day)] as string}, ${longDay(day, lang)}`;

/** Every way a reply may write this day. */
function daySpellings(day: Day): string[] {
  const out: string[] = [];
  for (const lang of ['en', 'de'] as const) {
    const month = MONTHS[lang][day.m - 1] as string;
    for (const d of [String(day.d), `${String(day.d)}st`, `${String(day.d)}nd`, `${String(day.d)}rd`, `${String(day.d)}th`]) {
      out.push(`${d} ${month}`, `${d} of ${month}`, `${month} ${d}`, `${month} the ${d}`);
    }
    out.push(`${String(day.d)}. ${month}`);
  }
  const two = (n: number): string => String(n).padStart(2, '0');
  out.push(`${two(day.d)}.${two(day.m)}.`, `${String(day.d)}.${String(day.m)}.`, `${String(day.y)}-${two(day.m)}-${two(day.d)}`);
  return out;
}
const numberSpellings = (n: number): string[] => [
  String(n), n.toLocaleString('en-US'), n.toLocaleString('de-DE'), ...numberWords(n),
];

/* ── Reading a date out of words ──────────────────────────────────────────── */

const MONTH_RE = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec|januar|februar|märz|maerz|mai|juni|juli|oktober|dezember|okt|dez';
const monthOf = (word: string): number => {
  const w = word.toLowerCase().replace('maerz', 'märz');
  for (const lang of ['en', 'de'] as const) {
    const i = MONTHS[lang].findIndex((m) => m.toLowerCase() === w);
    if (i !== -1) return i + 1;
  }
  return ({ jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, okt: 10, nov: 11, dec: 12, dez: 12 } as Record<string, number>)[w] ?? 0;
};

const SEASON_RE = 'spring|summer|autumn|fall|winter|frühling|fruehling|frühjahr|sommer|herbst';
const seasonOf = (w: string): 0 | 1 | 2 | 3 =>
  /^(?:spring|fr)/.test(w) ? 0 : /^(?:summer|sommer)$/.test(w) ? 1 : /^(?:autumn|fall|herbst)$/.test(w) ? 2 : 3;
const SEASON_NAME: Record<Lang, string[]> = {
  en: ['Spring', 'Summer', 'Autumn', 'Winter'],
  de: ['Der Frühling', 'Der Sommer', 'Der Herbst', 'Der Winter'],
};

interface Feast {
  re: string;
  name: Record<Lang, string>;
  on: (y: number) => Day;
}
const fixed = (m: number, d: number) => (y: number): Day => ({ y, m, d });
const fromEaster = (n: number) => (y: number): Day => fromSerial(serial(easter(y)) + n);
const FEASTS: readonly Feast[] = [
  { re: 'christmas eve|xmas eve|heiligabend|heiliger abend|heiligen abend', name: { en: 'Christmas Eve', de: 'Heiligabend' }, on: fixed(12, 24) },
  { re: 'christmas day|christmas|xmas|weihnachten|weihnachtstag|ersten weihnachtstag', name: { en: 'Christmas Day', de: 'Der erste Weihnachtstag' }, on: fixed(12, 25) },
  { re: "new year'?s eve|silvester|sylvester", name: { en: "New Year's Eve", de: 'Silvester' }, on: fixed(12, 31) },
  { re: "new year'?s day|new year'?s|new year|neujahr|neujahrstag|neue jahr|neuen jahr", name: { en: "New Year's Day", de: 'Neujahr' }, on: fixed(1, 1) },
  { re: "valentine'?s day|valentinstag", name: { en: "Valentine's Day", de: 'Valentinstag' }, on: fixed(2, 14) },
  { re: 'halloween', name: { en: 'Halloween', de: 'Halloween' }, on: fixed(10, 31) },
  { re: 'good friday|karfreitag', name: { en: 'Good Friday', de: 'Karfreitag' }, on: fromEaster(-2) },
  { re: 'easter monday|ostermontag', name: { en: 'Easter Monday', de: 'Ostermontag' }, on: fromEaster(1) },
  { re: 'easter sunday|easter|ostersonntag|ostern', name: { en: 'Easter Sunday', de: 'Ostersonntag' }, on: fromEaster(0) },
  { re: 'pentecost|whit sunday|pfingstsonntag|pfingsten', name: { en: 'Whit Sunday', de: 'Pfingstsonntag' }, on: fromEaster(49) },
];

interface Target {
  day: Day;
  /** What it is called, when it has a name of its own: "Summer", "Christmas Day". */
  name?: string;
  season?: true;
}

const ART = '(?:the |der |die |das |den |dem |dieser |diesen |this )?';
const NEXT = '(?:next |coming |upcoming |nächste[rnms]? |naechste[rnms]? |kommende[rnms]? )?';
const LAST = '(?:last |previous |letzte[rnms]? |vergangene[rnms]? )?';
const YEAR_TAIL = '(?: (?:of |in |im jahr )?(\\d{4})| (this year|dieses jahr)| (next year|nächstes jahr|naechstes jahr))?';

/** Reads one day out of a phrase that is nothing else. `past` looks back where no year stands. */
function readDay(phrase: string, today: Day, timeZone: string, lang: Lang, past = false): Target | null {
  const p = phrase.trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').replace(/[?!.,\s]+$/, (tail) => (/^\./.test(tail) && /\d\.\d{1,2}$/.test(phrase.trim().replace(/[?!.,\s]+$/, '')) ? '.' : ''));
  const t0 = serial(today);
  const relative: Record<string, number> = {
    today: 0, heute: 0, now: 0, jetzt: 0, tomorrow: 1, morgen: 1, yesterday: -1, gestern: -1,
    'the day after tomorrow': 2, 'day after tomorrow': 2, übermorgen: 2, uebermorgen: 2,
    'the day before yesterday': -2, 'day before yesterday': -2, vorgestern: -2,
  };
  const shift = relative[p];
  if (shift !== undefined) return { day: fromSerial(t0 + shift) };

  // The one of a yearly day that is meant.
  const ofYear = (on: (y: number) => Day, year: string | undefined, thisYear: string | undefined, nextYear: string | undefined, last: boolean): Day => {
    if (year !== undefined) return on(Number(year));
    if (thisYear !== undefined) return on(today.y);
    if (nextYear !== undefined) return on(today.y + 1);
    const here = on(today.y);
    if (past || last) return serial(here) <= t0 ? here : on(today.y - 1);
    return serial(here) >= t0 ? here : on(today.y + 1);
  };
  const sane = (day: Day): boolean => exists(day);

  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(p);
  if (m) {
    const day = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
    return sane(day) ? { day } : null;
  }
  m = /^(?:den |the )?(\d{1,2})\. ?(\d{1,2})\.(?: ?(\d{4}))?$/.exec(p);
  if (m) {
    const [d, mo] = [Number(m[1]), Number(m[2])];
    const day = m[3] === undefined ? ofYear((y) => ({ y, m: mo, d }), undefined, undefined, undefined, false) : { y: Number(m[3]), m: mo, d };
    return sane(day) ? { day } : null;
  }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(p);
  if (m) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    // 24/12 and 12/24 say which is which; 3/4 does not.
    const day = a > 12 ? { y, m: b, d: a } : b > 12 ? { y, m: a, d: b } : a === b ? { y, m: a, d: a } : null;
    return day !== null && sane(day) ? { day } : null;
  }
  const named =
    new RegExp(`^${ART}(\\d{1,2})(?:st|nd|rd|th|\\.)? (?:of )?(${MONTH_RE})\\.?,?(?: (\\d{4}))?$`).exec(p) ??
    ((): RegExpExecArray | null => {
      const e = new RegExp(`^(${MONTH_RE})\\.? (?:the )?(\\d{1,2})(?:st|nd|rd|th)?,?(?: (\\d{4}))?$`).exec(p);
      if (e) [e[1], e[2]] = [e[2] as string, e[1] as string];
      return e;
    })();
  if (named) {
    const [d, mo] = [Number(named[1]), monthOf(named[2] as string)];
    const on = (y: number): Day => ({ y, m: mo, d });
    let day = named[3] !== undefined ? on(Number(named[3])) : ofYear(on, undefined, undefined, undefined, false);
    if (named[3] === undefined && mo === 2 && d === 29) while (!isLeap(day.y)) day = on(day.y + (past ? -1 : 1));
    return sane(day) ? { day } : null;
  }

  const season = new RegExp(`^${ART}(${NEXT})(${LAST})${ART}(${SEASON_RE})${YEAR_TAIL}$`).exec(p);
  if (season) {
    const which = seasonOf(season[3] as string);
    const day = ofYear((y) => seasonStart(y, which, timeZone), season[4], season[5], season[6], season[2] !== '');
    return { day, name: SEASON_NAME[lang][which] as string, season: true };
  }
  for (const feast of FEASTS) {
    const hit = new RegExp(`^${ART}(${NEXT})(${LAST})${ART}(?:${feast.re})${YEAR_TAIL}$`).exec(p);
    if (hit) return { day: ofYear(feast.on, hit[3], hit[4], hit[5], hit[2] !== ''), name: feast.name[lang] };
  }

  const weekday = new RegExp(`^${ART}${NEXT}(${[...WEEKDAYS.en, ...WEEKDAYS.de, 'sonnabend'].join('|').toLowerCase()})$`).exec(p);
  if (weekday && !past) {
    const w = weekday[1] === 'sonnabend' ? 6 : Math.max(...(['en', 'de'] as const).map((l) => WEEKDAYS[l].findIndex((x) => x.toLowerCase() === weekday[1])));
    const ahead = (w - weekdayOf(today) + 7) % 7;
    return { day: fromSerial(t0 + (ahead === 0 ? 7 : ahead)) };
  }
  if (/^(?:the )?end of (?:the|this) year$|^(?:zum )?(?:ende des jahres|jahresende)$/.test(p)) return { day: { y: today.y, m: 12, d: 31 } };
  return null;
}

/* ── The questions about days ─────────────────────────────────────────────── */

interface Wants {
  days: boolean;
  weeks: boolean;
  months: boolean;
  weekday: boolean;
  date: boolean;
}

const HOW_MANY = /\b(?:how\s+(?:many|much|long)|wie\s*viele?n?|wie\s+lange?)\b/iu;
const LEAD = String.raw`^(?:(?:hey|hi|ok|okay|so|and|well|und|also|na|please|bitte|say|sag|sag mir|tell me|(?:can|could) you (?:please )?tell me|do you know|(?:kannst|könntest) du mir (?:bitte )?sagen,?|weißt du,?|weisst du,?)[\s,]+)*`;
/** What may stand after the day without making it another question. */
const TAIL = String.raw`(?:\s+(?:start|starts|begin|begins|come|comes|be|is|are|there|from now|from today|on|here|again|this year|exactly|then|left|ist|sind|es|beginnt|anfängt|anfaengt|startet|kommt|noch|ab heute|von heute an|genau|denn|eigentlich|vergangen|passed))*`;

/** Is the whole clause a question about a day, and about which? */
function readDuration(clause: string, read: (phrase: string, past?: boolean) => Target | null): { from?: Target; to: Target } | null {
  const between =
    /\b(?:between|zwischen)\s+(?:the\s+|dem\s+)?(.+?)\s+(?:and|und)\s+(?:the\s+|dem\s+)?(.+)$/iu.exec(clause) ??
    /\b(?:from|vom|von)\s+(.+?)\s+(?:to|until|till|bis)\s+(?:zum\s+|zu\s+)?(.+)$/iu.exec(clause);
  const trimTail = (s: string): string => s.replace(new RegExp(`${TAIL}$`, 'iu'), '').trim();
  if (between) {
    const a = read(trimTail(between[1] as string));
    const b = read(trimTail(between[2] as string));
    if (a && b) return { from: a, to: b };
  }
  const ahead = /\b(?:until|till|til|to|before|bis)\s+(?:zum\s+|zu\s+|zur\s+|dass\s+)?(?:(?:the\s+)?(?:start|beginning)\s+of\s+|(?:beginn|anfang)\s+(?:des|vom)\s+)?(.+)$/iu.exec(clause);
  if (ahead) {
    const to = read(trimTail(ahead[1] as string));
    if (to) return { to };
  }
  const back = /\b(?:since|seit)\s+(?:dem\s+|der\s+)?(?:(?:the\s+)?(?:start|beginning)\s+of\s+)?(.+)$/iu.exec(clause);
  if (back) {
    const to = read(trimTail(back[1] as string), true);
    if (to) return { to };
  }
  // "how many days ago was Christmas", "in how many days is Easter", "in wie vielen Tagen ist Ostern"
  const is = /\b(?:days?|weeks?|months?|long|tage?n?|wochen?|monate?n?)(?:\s+(ago|her))?\s+(?:is|was|does|will|are|ist|war|beginnt|startet|kommt|haben\s+wir)\s+(?:it\s+)?(.+)$/iu.exec(clause);
  if (is) {
    const to = read(trimTail(is[2] as string), is[1] !== undefined || /\b(?:was|war)\b/iu.test(is[0]));
    if (to) return { to };
  }
  return null;
}

function readWhen(clause: string, read: (phrase: string, past?: boolean) => Target | null): Target | null {
  const m =
    new RegExp(`${LEAD}(?:when|on what (?:day|date)|what (?:day|date)|which (?:day|date))\\s+(?:exactly\\s+)?(is|are|was|were|does|do|did|will|'s)\\s+(?:it\\s+)?(.+?)$`, 'iu').exec(clause) ??
    new RegExp(`${LEAD}(?:wann|an welchem (?:tag|datum))\\s+(?:genau\\s+)?(ist|war|beginnt|begann|startet|startete|fängt|faengt|fing|kommt|haben wir|wird es)\\s+(?:denn\\s+|eigentlich\\s+)?(.+?)$`, 'iu').exec(clause);
  if (!m) return null;
  const past = /^(?:was|were|did|war|begann|startete|fing)$/iu.test(m[1] as string);
  const phrase = (m[2] as string).replace(
    /\s+(?:officially\s+|astronomically\s+)?(?:start|starts|started|begin|begins|began|come|coming|starting|beginning|be|on|fall|here|an|offiziell|los)(?:\s+(?:on|again|this year))?$/iu,
    '',
  ).replace(/^(?:the\s+)?(?:start|beginning)\s+of\s+|^(?:sommer|winter|herbst|fr(?:ü|ue)hlings?)anfang$/iu, (hit) => (/anfang$/iu.test(hit) ? hit.replace(/s?anfang$/iu, '') : ''));
  return read(phrase, past);
}

const WHAT_WEEKDAY = new RegExp(
  `${LEAD}(?:on\\s+)?(?:what|which)\\s+(?:day of the week|weekday|day)\\s+(?:is|was|will be|does|did|falls?)\\s+(?:it\\s+)?(?:on\\s+)?(.*?)(?:\\s+(?:fall|falls|be|land)?(?:\\s*on)?)?$` +
    `|${LEAD}(?:auf\\s+)?(?:welche[rnm]?|was für ein|was fuer ein)\\s+(?:wochentag|tag)\\s+(?:ist|war|fällt|faellt|fiel|haben wir|wird)\\s+(?:der\\s+|den\\s+|dem\\s+|am\\s+)?(.*?)$`,
  'iu',
);
const WHAT_DATE = new RegExp(
  `${LEAD}(?:what(?:'s| is)|which date is|what date is)\\s+(?:it\\s+)?(?:the\\s+)?(?:(?:today'?s|current)\\s+)?(?:date|day)?(?:\\s*(?:is it|today|now|do we have))*$` +
    `|${LEAD}(?:welche[srn]?|was für ein|was fuer ein|was ist das)\\s+(?:heutige\\s+)?(?:datum|tag)\\s*(?:ist|haben wir|heute|es|denn|\\s)*$|${LEAD}(?:den )?(?:wievielten|wie vielten) (?:haben wir|ist)(?: heute)?$`,
  'iu',
);
const SHIFTED =
  /\b(?:date|day|datum|tag)\b.*?\b(?:in\s+(\d{1,5})\s+(days?|weeks?|tagen?|wochen?)|(\d{1,5})\s+(days?|weeks?)\s+(?:from\s+(?:now|today)|later)|(\d{1,5})\s+(days?|weeks?)\s+ago|vor\s+(\d{1,5})\s+(tagen?|wochen?))(?:\s+(?:be|sein|it be))?$/iu;

function questionsOf(text: string): string[] {
  return text
    .split(/(?<=[?!;])\s+|(?<=\p{L}\.)\s+|\s+(?:and|und),?\s+(?=(?:in\s+|on\s+|auf\s+|an\s+)?(?:how|when|what|which|wie|wann|was|welche)\b)/iu)
    .map((c) => c.replace(/[?!.;,\s]+$/u, (tail) => (/\d\.\d{1,2}$/u.test(text) ? tail : '')).trim())
    .filter((c) => c !== '');
}

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-US').replace(/,/g, '')} ${n === 1 ? one : many}`;

function countDays(text: string, today: Day, timeZone: string, lang: Lang): Counted | null {
  const read = (phrase: string, past = false): Target | null => readDay(phrase, today, timeZone, lang, past);
  const de = lang === 'de';
  const wants: Wants = { days: false, weeks: false, months: false, weekday: false, date: false };
  let from: Target | undefined;
  let to: Target | undefined;
  let asksToday = false;
  const clauses = questionsOf(text);
  if (clauses.length === 0 || clauses.length > 4) return null;

  for (const clause of clauses) {
    const many = HOW_MANY.test(clause);
    const units = {
      days: /\b(?:days?|tage?n?|long|lange?)\b/iu.test(clause),
      weeks: /\b(?:weeks?|wochen?)\b/iu.test(clause),
      months: /\b(?:months?|monate?n?)\b/iu.test(clause),
    };
    if (many && (units.days || units.weeks || units.months)) {
      wants.days ||= units.days;
      wants.weeks ||= units.weeks;
      wants.months ||= units.months;
      const span = readDuration(clause, read);
      if (span) {
        from = span.from;
        to = span.to;
        continue;
      }
      // "In how many days?" on its own asks about the day named beside it.
      if (/^(?:(?:please\s+|bitte\s+)?(?:tell me|sag mir|and|und|in)[\s,]+)*(?:how\s+(?:many|long)|wie\s*vielen?|wie\s+lange)\s*(?:(?:days?|weeks?|months?|tagen?|wochen?|monaten?|and|und|noch|is that|are that|ist das|sind das|from now|from today|left|until then|bis dahin)\s*)*$/iu.test(clause)) continue;
      return null;
    }
    const shifted = SHIFTED.exec(clause);
    if (shifted) {
      const n = Number(shifted[1] ?? shifted[3] ?? shifted[5] ?? shifted[7]);
      const unit = (shifted[2] ?? shifted[4] ?? shifted[6] ?? shifted[8]) as string;
      const days = n * (/^w/iu.test(unit) ? 7 : 1) * (shifted[5] ?? shifted[7] ? -1 : 1);
      to = { day: fromSerial(serial(today) + days) };
      wants.date = true;
      continue;
    }
    if (WHAT_DATE.test(clause) && /\b(?:date|day|datum|tag|wievielten|vielten)\b/iu.test(clause)) {
      asksToday = true;
      continue;
    }
    const weekday = WHAT_WEEKDAY.exec(clause);
    if (weekday) {
      const phrase = (weekday[1] ?? weekday[2] ?? '').trim();
      const target = phrase === '' ? { day: today } : read(phrase, /\b(?:was|did|war|fiel)\b/iu.test(clause));
      if (target) {
        to = target;
        wants.weekday = true;
        continue;
      }
    }
    const when = readWhen(clause, read);
    if (when) {
      to = when;
      wants.date = true;
      continue;
    }
    return null;
  }

  const facts = [de ? `Heute ist ${fullDay(today, lang)}.` : `Today is ${fullDay(today, lang)}.`];
  const mustCarry: string[][] = [];
  if (!to) {
    if (!asksToday) return null;
    mustCarry.push(daySpellings(today));
    return { facts, mustCarry, plain: facts[0] as string };
  }

  const said: string[] = [];
  const name = to.name;
  const start = from?.day ?? today;
  if (name !== undefined || wants.date || wants.weekday) {
    const where = to.season ? (de ? ' (auf der Nordhalbkugel)' : ' (in the northern hemisphere)') : '';
    const over = serial(to.day) < serial(today);
    const line = name === undefined
      ? `${de ? 'Der ' : ''}${longDay(to.day, lang)} ${de ? (over ? 'war ein' : 'ist ein') : over ? 'was a' : 'is a'} ${WEEKDAYS[lang][weekdayOf(to.day)] as string}.`
      : to.season
        ? de
          ? `${name} ${over ? 'begann' : 'beginnt'} am ${fullDay(to.day, lang)}${where}.`
          : `${name} ${over ? 'started' : 'starts'} on ${fullDay(to.day, lang)}${where}.`
        : de
          ? `${name} ${over ? 'war' : 'ist'} am ${fullDay(to.day, lang)}.`
          : `${name} ${over ? 'was' : 'is'} on ${fullDay(to.day, lang)}.`;
    facts.push(line);
    said.push(line);
  }
  if (wants.date) mustCarry.push(daySpellings(to.day));
  if (wants.weekday) mustCarry.push([WEEKDAYS.en[weekdayOf(to.day)] as string, WEEKDAYS.de[weekdayOf(to.day)] as string]);

  const span = serial(to.day) - serial(start);
  if (span !== 0 || wants.days || wants.weeks || wants.months) {
    const [a, b] = span >= 0 ? [start, to.day] : [to.day, start];
    const n = Math.abs(span);
    const parts = monthsAndDays(a, b);
    const inDays = de ? plural(n, 'Tag', 'Tage') : plural(n, 'day', 'days');
    const inMonths = [
      parts.months > 0 ? (de ? plural(parts.months, 'Monat', 'Monate') : plural(parts.months, 'month', 'months')) : '',
      parts.days > 0 || parts.months === 0 ? (de ? plural(parts.days, 'Tag', 'Tage') : plural(parts.days, 'day', 'days')) : '',
    ].filter((x) => x !== '').join(de ? ' und ' : ' and ');
    const weeks = Math.floor(n / 7);
    const rest = n % 7;
    const inWeeks = [
      de ? plural(weeks, 'Woche', 'Wochen') : plural(weeks, 'week', 'weeks'),
      rest > 0 ? (de ? plural(rest, 'Tag', 'Tage') : plural(rest, 'day', 'days')) : '',
    ].filter((x) => x !== '').join(de ? ' und ' : ' and ');
    const forms = [
      inDays,
      ...((wants.months || (wants.days && !wants.weeks)) && parts.months > 0 ? [inMonths] : []),
      ...(wants.weeks ? [inWeeks] : []),
    ];
    const joined = forms.join(de ? ', das sind ' : ', which is ');
    const line = from
      ? de
        ? `Vom ${longDay(a, lang)} bis zum ${longDay(b, lang)} sind es ${joined}.`
        : `From ${longDay(a, lang)} to ${longDay(b, lang)} it is ${joined}.`
      : n === 0
        ? de ? 'Das ist heute.' : 'That is today.'
        : span > 0
          ? de ? `Bis zum ${longDay(to.day, lang)} sind es von heute an ${joined}.` : `From today until ${longDay(to.day, lang)} it is ${joined}.`
          : de ? `Seit dem ${longDay(to.day, lang)} ${n === 1 ? 'ist' : 'sind'} ${joined} vergangen.` : `It has been ${joined} since ${longDay(to.day, lang)}.`;
    facts.push(line);
    if (from || wants.days || wants.weeks || wants.months || n === 0) said.push(line);
    if (n > 0) {
      if (wants.days || (from && !wants.weeks && !wants.months)) {
        // Asked for months AND days, the pair answers it as well as the bare count of days.
        mustCarry.push(wants.months ? [...numberSpellings(n), inMonths] : numberSpellings(n));
      }
      if (wants.months && parts.months > 0) mustCarry.push(numberSpellings(parts.months));
      if (wants.weeks && !wants.days) mustCarry.push(numberSpellings(weeks));
    }
  }
  return { facts, mustCarry, plain: said.join(' ') };
}

/* ── Sums ─────────────────────────────────────────────────────────────────── */

/** An exact fraction. No floating point: 0.1 + 0.2 is 0.3 here. */
interface Frac {
  n: bigint;
  d: bigint;
}
const gcd = (a: bigint, b: bigint): bigint => {
  let [x, y] = [a < 0n ? -a : a, b];
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
};
const frac = (n: bigint, d: bigint): Frac => {
  const g = gcd(n, d < 0n ? -d : d) || 1n;
  return d < 0n ? { n: -n / g, d: -d / g } : { n: n / g, d: d / g };
};

/** A sum that has no answer, as opposed to text that is no sum. */
class NoResult extends Error {}

const MAX_DIGITS = 60;

function parseNumber(raw: string, lang: Lang): Frac | null {
  let s = raw;
  const grouped = lang === 'de' ? /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/ : /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
  if (grouped.test(s)) s = s.replace(lang === 'de' ? /\./g : /,/g, '');
  s = s.replace(',', '.');
  if (!/^\d+(?:\.\d+)?$/.test(s) || s.length > 30) return null;
  const [whole, part = ''] = s.split('.') as [string, string?];
  return frac(BigInt(whole + part), 10n ** BigInt(part.length));
}

function evaluate(tokens: readonly string[], lang: Lang): Frac | null {
  let i = 0;
  let operators = 0;
  const peek = (): string | undefined => tokens[i];
  const bounded = (f: Frac): Frac => {
    if (f.n.toString().length > MAX_DIGITS || f.d.toString().length > MAX_DIGITS) throw new RangeError('too large');
    return f;
  };
  const primary = (): Frac | null => {
    const t = tokens[i++];
    if (t === undefined) return null;
    if (t === '(') {
      const inner = sum();
      return tokens[i++] === ')' ? inner : null;
    }
    if (t === '-') {
      const v = power();
      return v && { n: -v.n, d: v.d };
    }
    let v = parseNumber(t, lang);
    if (v && peek() === '%') {
      i += 1;
      operators += 1;
      v = frac(v.n, v.d * 100n);
      if (peek() === 'of') {
        i += 1;
        const whole = power();
        return whole && frac(v.n * whole.n, v.d * whole.d);
      }
    }
    return v;
  };
  const power = (): Frac | null => {
    const base = primary();
    if (!base || peek() !== '^') return base;
    i += 1;
    operators += 1;
    const e = power();
    if (!e || e.d !== 1n) return null;
    const by = e.n < 0n ? -e.n : e.n;
    if (by > 200n) throw new RangeError('too large');
    if (e.n < 0n && base.n === 0n) throw new NoResult();
    const up = bounded({ n: base.n ** by, d: base.d ** by });
    return e.n < 0n ? frac(up.d, up.n) : up;
  };
  const product = (): Frac | null => {
    let left = power();
    while (left && (peek() === '*' || peek() === '/')) {
      const op = tokens[i++];
      operators += 1;
      const right = power();
      if (!right) return null;
      if (op === '/' && right.n === 0n) throw new NoResult();
      left = bounded(op === '*' ? frac(left.n * right.n, left.d * right.d) : frac(left.n * right.d, left.d * right.n));
    }
    return left;
  };
  const sum = (): Frac | null => {
    let left = product();
    while (left && (peek() === '+' || peek() === '-')) {
      const op = tokens[i++];
      operators += 1;
      const right = product();
      if (!right) return null;
      const by = op === '+' ? right.n : -right.n;
      left = bounded(frac(left.n * right.d + by * left.d, left.d * right.d));
    }
    return left;
  };
  const out = sum();
  return out && i === tokens.length && operators > 0 ? out : null;
}

const group = (digits: string, lang: Lang): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'de' ? '.' : ',');

/** The result as it is written, and whether it had to be rounded. */
function writeFrac(f: Frac, lang: Lang): { text: string; bare: string; rounded: boolean } {
  const sign = f.n < 0n ? '-' : '';
  const n = f.n < 0n ? -f.n : f.n;
  let whole = n / f.d;
  let digits = '';
  let rounded = false;
  let places = 0;
  for (; places <= 8 && (n * 10n ** BigInt(places)) % f.d !== 0n; places++);
  if (places > 8) {
    places = 6;
    rounded = true;
  }
  if (places > 0) {
    const scale = 10n ** BigInt(places);
    const scaled = (n * scale * 2n + f.d) / (f.d * 2n);
    whole = scaled / scale;
    digits = (scaled % scale).toString().padStart(places, '0').replace(/0+$/, '');
  }
  const point = lang === 'de' ? ',' : '.';
  const tail = digits === '' ? '' : `${point}${digits}`;
  return { text: `${sign}${group(whole.toString(), lang)}${tail}`, bare: `${sign}${whole.toString()}${tail}`, rounded };
}

const SUM_LEAD =
  /^(?:(?:hey|hi|ok|okay|so|and|well|und|also|na|please|bitte)[\s,]+)*(?:(?:(?:can|could)\s+you|(?:kannst|könntest)\s+du)\s+(?:please\s+|bitte\s+)?(?:mir\s+)?)?(?:(?:what(?:'s|\s+is|\s+are)|how\s+much\s+(?:is|are)|calculate|compute|work\s+out|solve|tell\s+me|was\s+(?:ist|sind|ergibt|macht|gibt)|wie\s*viel\s+(?:ist|sind|ergibt|macht|gibt)|berechne|rechne|sag\s+mir)[\s:,]+(?:the\s+result\s+of\s+|mal\s+(?=[\d(]))?)?/iu;

function countSum(text: string, lang: Lang): Counted | null {
  let s = text.trim().replace(/’/g, "'");
  if (s.length > 160 || !/\d/.test(s)) return null;
  const asks = /[=?]\s*[?!.]*$/.test(s);
  s = s.replace(/\s*(?:for\s+me|für\s+mich|fuer\s+mich|please|bitte|aus|zusammen|altogether)?[\s=?!.]*$/iu, '');
  s = s.replace(/\s+(?:for\s+me|für\s+mich|please|bitte|aus|berechnen|ausrechnen|equals?|ergibt|gleich)$/iu, '');
  const lead = SUM_LEAD.exec(s)?.[0] ?? '';
  const asked = lead.trim() !== '' && /\p{L}/u.test(lead);
  s = s.slice(lead.length);
  // Before the signs are replaced: 24/7 and 7:30 are not sums on their own, and neither is a date.
  const bareSlash = /^\d+\s*[/:]\s*\d+$/.test(s) && !asks;
  if ((!asked && bareSlash) || /^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}$/.test(s) || /^\d{1,2}:\d{2}$/.test(s)) return null;
  s = s
    .replace(/\b(?:multiplied\s+by|times|mal)\b/giu, '*')
    .replace(/\b(?:divided\s+by|geteilt\s+durch|dividiert\s+durch|over|durch)\b/giu, '/')
    .replace(/\bplus\b/giu, '+')
    .replace(/\b(?:minus|weniger)\b/giu, '-')
    .replace(/\b(?:to\s+the\s+power\s+of|hoch)\b/giu, '^')
    .replace(/\bsquared\b/giu, '^2')
    .replace(/\s*\b(?:percent|per\s+cent|prozent)\b/giu, '%')
    .replace(/%\s*(?:of|von)\b/giu, '% of ')
    .replace(/\*\*/g, '^')
    .replace(/[×·✕✖∙⋅]/g, '*')
    .replace(/(?<=[\d)])\s*x\s*(?=[\d(])/giu, '*')
    .replace(/[÷:]/g, '/')
    .replace(/[−–]/g, '-');
  const tokens = s.match(/\d+(?:[.,]\d+)*|of|[()+\-*/^%]/giu) ?? [];
  if (tokens.join('').toLowerCase() !== s.replace(/\s+/g, '').toLowerCase()) return null;
  // "10 20" is two numbers beside each other, and "5-3" said to nobody in particular a score.
  if (/\d\s+\d/.test(s)) return null;
  if (!asked && !asks && !/[*+^(]/.test(s)) return null;
  const shown = tokens
    .map((t) => (t === '*' ? ' × ' : t === '/' ? ' ÷ ' : t === '+' || t === '-' ? ` ${t} ` : t === 'of' ? (lang === 'de' ? ' von ' : ' of ') : t))
    .join('').replace(/\s+/g, ' ').replace(/\( - |^ - /g, (h) => h.replace(/ - /, '-')).trim();
  try {
    const value = evaluate(tokens.map((t) => t.toLowerCase()), lang);
    if (value === null) return null;
    const out = writeFrac(value, lang);
    const line = out.rounded
      ? `${shown} ${lang === 'de' ? 'ist gerundet' : 'is, rounded,'} ${out.text}.`
      : `${shown} = ${out.text}.`;
    const other = writeFrac(value, lang === 'de' ? 'en' : 'de');
    return { facts: [line], mustCarry: [[...new Set([out.text, out.bare, other.text, other.bare, ...(value.d === 1n && value.n >= 0n && value.n < 100n ? numberWords(Number(value.n)) : [])])]], plain: line };
  } catch (error) {
    if (!(error instanceof NoResult)) return null;
    const line = lang === 'de' ? `${shown} hat kein Ergebnis: durch null kann man nicht teilen.` : `${shown} has no result: nothing can be divided by zero.`;
    return { facts: [line], mustCarry: [['zero', 'null', '0']], plain: line };
  }
}

/* ── What the engine asks ─────────────────────────────────────────────────── */

/** What the program can work out of this message, or null when it is no question of that kind. */
export function workOut(text: string, clock: { at: Date; timeZone: string }, language: string): Counted | null {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t === '' || t.length > 200) return null;
  const lang: Lang = language.toLowerCase().startsWith('de') ? 'de' : 'en';
  return countSum(t, lang) ?? countDays(t, dayIn(clock.at, clock.timeZone), clock.timeZone, lang);
}

const digitRuns = (text: string): string[] =>
  (text.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/[.,]/g, ''));

/**
 * Does her wording carry what was worked out, and no figure that was not?
 *
 * Both halves are needed: "Summer starts on 21 June, 109 days from now" carries the right day.
 */
export function holdsTheCount(reply: string, counted: Counted, question: string): boolean {
  const text = reply.normalize('NFC').replace(/[\u00a0\u202f]/g, ' ');
  const has = (spelling: string): boolean =>
    new RegExp(`(?<![\\p{L}\\p{N}])(?<!\\d[.,])${spelling.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])(?![.,]\\d)`, 'iu').test(text);
  if (!counted.mustCarry.every((any) => any.some((x) => has(x)))) return false;
  const known = new Set(digitRuns(`${counted.facts.join(' ')} ${(counted.also ?? []).join(' ')} ${question}`));
  return digitRuns(text).every((n) => known.has(n) || known.has(n.replace(/^0+/, '')));
}
