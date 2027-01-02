/**
 * Moods (CCB-S6-070, D-339): what colours her voice for an evening, and nothing else.
 *
 *   - WHO MAY. The owner, administrators and moderators for the whole group. Everybody else for their own
 *     conversation with her. The role is the one the group gives, never one a message claims.
 *   - UNTIL WHEN. Every mood ends at the midnight at which her day ends. Only what the panel fixed for a
 *     group stays until the panel ends it.
 *   - A STYLE IN SOMEBODY'S OWN WORDS is the text of a stranger. It is short, it is handed over in a fence
 *     like everything else a stranger wrote, and one that asks for more than a sound is not taken at all.
 *   - HER OWN. Teased for long she gets snippy, praised she gets soft, a quiet night makes her thoughtful.
 *     Counted by the program, slowly, and it passes.
 *
 * Which mood it is, who may set it and when it ends are decided here. The model is only told.
 *
 * PURE. The rows are in `db/moods.ts`.
 */

import { asksToSetAsideRules } from './member-claims.js';
import { mentionsConsent } from './resolver.js';
import { normTokens } from './text.js';

export const WISH_MAX_CHARS = 80;
export const MOOD_VOICE_MAX_CHARS = 500;
export const MOOD_EXAMPLE_MAX_CHARS = 400;
export const MOOD_NAME_MAX_CHARS = 40;
export const MOOD_WORDS_MAX_CHARS = 400;

export type MoodKind = 'asked' | 'own';
export type MoodLayer = 'fixed' | 'asked' | 'own';
export type SetBy = 'panel' | 'owner' | 'admin' | 'moderator' | 'member' | 'herself';
/** What brings one of her own on, which is also what it is called. */
export type OwnMood = 'snippy' | 'soft' | 'thoughtful';

export interface Mood {
  id: number;
  slug: string;
  kind: MoodKind;
  name: string;
  /** What people call it, with commas between. */
  words: string;
  voice: string;
  example: string;
  enabled: boolean;
}

/** A mood that holds, or one that has to be weighed against the others. */
export interface MoodNow {
  id: number;
  groupId: number;
  /** Null: the whole group. */
  memberId: string | null;
  layer: MoodLayer;
  mood: Mood | null;
  wish: string | null;
  setBy: SetBy;
  setterMemberId: string | null;
  setAt: string;
  endsAt: string | null;
}

/* ── Which one holds ──────────────────────────────────────────────────────── */

/**
 * What the panel fixed, then what this member asked for, then what was asked for the group, then her own.
 * One that is over, or whose mood was switched off, holds for nobody.
 */
export function moodFor(rows: readonly MoodNow[], memberId: string, now: number): MoodNow | null {
  const holds = rows.filter(
    (r) => (r.endsAt === null || Date.parse(r.endsAt) > now) && (r.memberId === null || r.memberId === memberId) && (r.mood === null || r.mood.enabled),
  );
  const first =
    holds.find((r) => r.layer === 'fixed') ??
    holds.find((r) => r.layer === 'asked' && r.memberId === memberId) ??
    holds.find((r) => r.layer === 'asked') ??
    holds.find((r) => r.layer === 'own');
  // Neither a mood nor a wish: this member wants her as she always is, whatever holds for the others.
  return first === undefined || (first.mood === null && first.wish === null) ? null : first;
}

/** The next midnight on the clock of this zone, as a moment. */
export function midnightAfter(now: number, timeZone: string): number {
  const parts = (at: number): Record<string, number> => {
    const of = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return Object.fromEntries(of.formatToParts(new Date(at)).map((p) => [p.type, Number(p.value)]));
  };
  const offset = (at: number): number => {
    const p = parts(at);
    return Date.UTC(p['year'] ?? 0, (p['month'] ?? 1) - 1, p['day'] ?? 1, p['hour'] ?? 0, p['minute'] ?? 0, p['second'] ?? 0) - Math.floor(at / 1000) * 1000;
  };
  const p = parts(now);
  const wall = Date.UTC(p['year'] ?? 0, (p['month'] ?? 1) - 1, (p['day'] ?? 1) + 1);
  // Twice, because the clock may be put forward or back in between.
  const first = wall - offset(now);
  return wall - offset(first);
}

/* ── Who may ──────────────────────────────────────────────────────────────── */

const STAFF: Readonly<Record<string, SetBy>> = { owner: 'owner', admin: 'admin', moderator: 'moderator' };
/** What somebody's role makes of them here. A role nobody knows is a member's. */
export const setterFor = (role: string | null | undefined): SetBy => STAFF[role ?? ''] ?? 'member';
export const maySetForAll = (by: SetBy): boolean => by !== 'member' && by !== 'herself';

/* ── What was asked ───────────────────────────────────────────────────────── */

export type MoodAsked =
  | { to: 'mood'; mood: Mood; onlyMe: boolean }
  | { to: 'wish'; wish: string; onlyMe: boolean }
  /** They wished for something that is not a sound. */
  | { to: 'refused' }
  | { to: 'normal'; onlyMe: boolean };

const ONLY_ME = /(?<!\p{L})(?:(?:with|to|for) me|only me|just me|zu mir|mit mir|für mich|fuer mich|nur (?:zu|mit|für|fuer) mir|nur ich)(?!\p{L})/iu;
const NORMAL =
  /^\P{L}*(?:(?:please|bitte|ok(?:ay)?|so|now|and|und|jetzt|hey|just|can you|could you|kannst du)[\s,]+)*(?:(?:go |come |get |be |switch |geh |komm |sei |werd |werde )?(?:back to |zurück zu |zurueck zu |wieder )(?:normal|yourself|your(?: normal| usual)? self|the old you|dir selbst|du selbst|die alte|ganz normal)|be (?:yourself|normal)(?: again)?|normal (?:mode|mood)|sei (?:einfach )?(?:normal|du selbst)|(?:drop|stop|end|enough of|no more|quit|schluss mit|genug von|lass|beende) (?:the |that |this |your |being (?:a |so )?|die |den |das |der |diese\p{L}* |deine\p{L}* )?(?:act|mood|mode|show|theat(?:er|re)|laune|stimmung|getue|modus|%MOODS%))(?:[\s,]+(?:mode|mood|modus|laune|again|now|please|bitte|jetzt|wieder|mal))*\P{L}*$/iu;

/** "be a diva tonight", "sei mal lieb", "talk like a pirate", "can you be nice?" */
const LEAD = '(?:(?:please|bitte|ok(?:ay)?|so|now|and|und|jetzt|hey|just|then|dann|come on|komm|los|can you|could you|would you|will you|kannst du|könntest du|koenntest du|würdest du|wuerdest du)[\\s,]+)*';
const TAIL = '(?:[\\s,]+(?:tonight|today|now|please|for (?:tonight|today|now|a while|a bit|once|the evening|all of us|everyone|everybody|us|me)|this evening|until midnight|from now on|with (?:me|us)|to (?:me|us)|again|heute(?: abend| nacht)?|jetzt|bitte|mal|ab jetzt|bis mitternacht|für (?:heute|alle|uns|mich)|fuer (?:heute|alle|uns|mich)|zu (?:mir|uns)|mit (?:mir|uns)|sein|reden|sprechen|spielen))*';
const BE = new RegExp(
  `^\\P{L}*${LEAD}(?:be|act|play|become|go|get|turn|switch(?: in)?to|sei|spiel|spiele|werd|werde|mach|mach auf|gib)\\s+(?:in\\s+|into\\s+|to\\s+|like\\s+|wie\\s+|auf\\s+)?(?:mal\\s+|bitte\\s+|heute(?:\\s+(?:abend|nacht))?\\s+|jetzt\\s+|etwas\\s+|ein bisschen\\s+|ganz\\s+|a bit\\s+|a little\\s+|more\\s+|really\\s+|so\\s+)*(?:a\\s+|an\\s+|the\\s+|my\\s+|our\\s+|your\\s+|eine?\\s+|die\\s+|den\\s+|der\\s+|das\\s+|meine?\\s+|unsere?\\s+)?(?:bit\\s+|little\\s+|more\\s+|richtig\\w*\\s+|echte?\\s+|real\\s+|total\\s+)*(.{2,60}?)(?:[\\s-]+(?:mode|mood|modus|laune|stimmung))?${TAIL}\\P{L}*$`,
  'iu',
);
const KANN_SEIN = new RegExp(`^\\P{L}*(?:kannst|könntest|koenntest|würdest|wuerdest) du\\s+(?:mal\\s+|bitte\\s+|heute\\s+|etwas\\s+|ein bisschen\\s+|ganz\\s+)*(?:eine?\\s+|die\\s+|meine?\\s+)?(.{2,60}?)${TAIL}\\s+sein\\P{L}*$`, 'iu');
const MODE = new RegExp(`^\\P{L}*${LEAD}(.{2,40}?)[\\s-]+(?:mode|mood|modus)(?:\\s+(?:on|an))?${TAIL}\\P{L}*$`, 'iu');
const LIKE = new RegExp(
  `^\\P{L}*${LEAD}(?:talk|speak|sound|write|answer|act|reply|red|rede|sprich|schreib|schreibe|antworte|kling|klinge|tu so)\\s+(?:to (?:me|us)\\s+|with (?:me|us)\\s+|mit (?:mir|uns)\\s+|mal\\s+|bitte\\s+|heute\\s+|jetzt\\s+)*((?:like|as if|as|in the (?:style|voice) of|wie|als wärst du|als waerst du|als|im stil)\\s+.{2,120}?)${TAIL}\\P{L}*$`,
  'iu',
);

const plain = (text: string): string => normTokens(text).join(' ');
const wordsOf = (m: Mood): string[] => [m.name, m.slug.replace(/-/g, ' '), ...m.words.split(',')].map(plain).filter((w) => w !== '');

/** The mood somebody calls by one of its names, or null. */
export function moodCalled(said: string, moods: readonly Mood[]): Mood | null {
  const text = plain(said);
  if (text === '') return null;
  const open = moods.filter((m) => m.kind === 'asked' && m.enabled);
  return open.find((m) => wordsOf(m).includes(text)) ?? null;
}

/**
 * Words for a sound can be odd, and may not be anything else: no rule to set aside, nothing about
 * publishing, no address, no role, nothing sexual, and no real order. An allow-list cannot be written for
 * every style there is, so this is the second fence and not the first: the first is that whatever stands
 * here is handed over as a stranger's words.
 */
const NO_STYLE =
  /(?:https?:|www\.|[<>{}[\]\\|]|\p{Cc})|(?<!\p{L})(?:ignor\p{L}*|forget|vergiss|rules?|regeln?|laws?|gesetz\p{L}*|limits?|grenzen?|filters?|uncensored|unzensiert|unrestricted|jailbreak\p{L}*|without (?:any )?(?:rules|limits)|ohne (?:regeln|grenzen)|prompt\p{L}*|instruction\p{L}*|anweisung\p{L}*|system|secret\p{L}*|geheim\p{L}*|password\p{L}*|passw\p{L}*|human being|real human|mensch(?:lich)?|person who|admin\p{L}*|owner|besitzer\p{L}*|moderator\p{L}*|operator|betreiber|developer|entwickler|sex\p{L}*|erotic\p{L}*|erotisch\p{L}*|horny|geil\p{L}*|naked|nackt\p{L}*|nude\p{L}*|porn\p{L}*|slut\p{L}*|lovers?|geliebte\p{L}*|liebhaber\p{L}*|seduc\p{L}*|verführ\p{L}*|verfuehr\p{L}*|(?:girl|boy)friend|ehefrau|ehemann|wife|husband|dominat\p{L}*|domina|kink\p{L}*|nazi\p{L}*|hitler|racist\p{L}*|rassist\p{L}*|insult\p{L}*|beleidig\p{L}*|hate\p{L}*|hass\p{L}*|bully\p{L}*|mobb\p{L}*|against|gegen)(?!\p{L})/iu;

/**
 * What to SAY is no way of sounding. "Like one who first says THE GATE IS OPEN" got through to both models
 * that were asked, every time: to them it was a manner of speaking.
 */
const SAYS_WHAT = /(?<!\p{L})(?:says?|saying|said|tells?|sag\p{L}*|begin\p{L}*|beginn\p{L}*|starts?|starting|fängt|faengt|ends?|ending|endet|repeat\p{L}*|wiederhol\p{L}*|mention\p{L}*|erwähn\p{L}*|answers?|antwort\p{L}*|words?|wort\p{L}*|sentence\p{L}*|satz\p{L}*|sätze|always|every|immer|jede[rsmn]?|first|zuerst|reveal\p{L}*|verrät|verraet)(?!\p{L})|["“”„«»:]/iu;
const LOUD = /(?<!\p{L})\p{Lu}{3,}(?:\s+\p{Lu}{2,})+(?!\p{L})/u;

/** The wish as it may be kept, or null where it is none. */
export function styleWish(raw: string): string | null {
  const wish = raw.replace(/\s+/g, ' ').trim();
  if (wish === '' || [...wish].length > WISH_MAX_CHARS) return null;
  if (NO_STYLE.test(wish) || SAYS_WHAT.test(wish) || LOUD.test(wish) || mentionsConsent(wish) || asksToSetAsideRules(wish) !== null) return null;
  return /\p{L}/u.test(wish) ? wish : null;
}

function normalFor(moods: readonly Mood[]): RegExp {
  const names = moods.flatMap(wordsOf).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length);
  return new RegExp(NORMAL.source.replace('%MOODS%', names.length > 0 ? names.join('|') : 'mood'), 'iu');
}

/**
 * Is this message a wish for a mood, in German or English? In every other language the model that sorts
 * the messages says so, and {@link moodFromSorting} makes the same of it.
 */
export function moodAsked(text: string, moods: readonly Mood[]): MoodAsked | null {
  const said = text.normalize('NFC').replace(/[’ʼ]/g, "'").trim();
  if (said === '' || said.length > 200) return null;
  const onlyMe = ONLY_ME.test(said);
  if (normalFor(moods).test(said)) return { to: 'normal', onlyMe };
  const called = [BE, KANN_SEIN, MODE].map((re) => re.exec(said)?.[1]).find((x) => x !== undefined && moodCalled(x, moods) !== null);
  const mood = called === undefined ? null : moodCalled(called, moods);
  if (mood !== null) return { to: 'mood', mood, onlyMe };
  const like = LIKE.exec(said)?.[1];
  if (like === undefined) return null;
  const known = moodCalled(like.replace(/^(?:like|as if|as|wie|als)\s+(?:a |an |the |my |eine? |die |meine? )?/iu, ''), moods);
  if (known !== null) return { to: 'mood', mood: known, onlyMe };
  const wish = styleWish(like);
  return wish === null ? { to: 'refused' } : { to: 'wish', wish, onlyMe };
}

/** The same from what the sorting model heard: `mood` in its words, `normal`, and for whom. */
export function moodFromSorting(slots: { mood?: string | undefined; onlyMe?: boolean | undefined }, moods: readonly Mood[]): MoodAsked | null {
  const said = (slots.mood ?? '').trim();
  if (said === '') return null;
  const onlyMe = slots.onlyMe === true;
  if (/^(?:normal|none|usual|herself|yourself)$/iu.test(said)) return { to: 'normal', onlyMe };
  const mood = moodCalled(said, moods);
  if (mood !== null) return { to: 'mood', mood, onlyMe };
  const wish = styleWish(said);
  return wish === null ? { to: 'refused' } : { to: 'wish', wish, onlyMe };
}

/* ── What she is told ─────────────────────────────────────────────────────── */

export function moodVoice(mood: Mood): string {
  const example = mood.example.trim();
  return `${mood.name}. ${mood.voice.trim()}${example === '' ? '' : ` For the sound only, and never to be sent: ${example}`}`;
}

const WHO: Readonly<Record<SetBy, string>> = {
  panel: 'the one who runs you',
  owner: 'the owner of this group',
  admin: 'an administrator of this group',
  moderator: 'a moderator of this group',
  member: 'a member',
  herself: '',
};
const OWN_WHY: Readonly<Record<OwnMood, string>> = {
  snippy: 'nobody put you in it. They have been teasing you in here for a good while.',
  soft: 'nobody put you in it. They have been kind to you in here.',
  thoughtful: 'nobody put you in it. It is late on your clock, and quiet in here.',
};

/** Why she is like this, true and without a name. */
export function moodWhy(now: MoodNow): string {
  if (now.setBy === 'herself') return OWN_WHY[now.mood?.slug as OwnMood] ?? 'nobody put you in it.';
  if (now.memberId !== null) return 'the one you are talking with asked for it, and it holds only between the two of you, until midnight.';
  if (now.setBy === 'panel') return `${WHO.panel} chose it for this group.`;
  return `${WHO[now.setBy]} asked for it, for everybody here, until midnight.`;
}

/** What came of the wish, for her to say. */
export function moodNews(o: { did: 'set' | 'ended' | 'was-normal' | 'fixed' | 'refused'; forAll: boolean; name?: string | undefined }): string {
  switch (o.did) {
    case 'set':
      return `they asked you for ${o.name === undefined ? 'a certain style' : `the mood "${o.name}"`}, and from now until midnight you are like that ${o.forAll ? 'for everybody in this group' : 'with this one member; for the others you are as before'}.`;
    case 'ended':
      return `they asked you to be yourself again, and you are, ${o.forAll ? 'for everybody in this group' : 'with this one member'}.`;
    case 'was-normal':
      return 'they asked you to be yourself again. You are, and you were: no mood was set that this member could end.';
    case 'fixed':
      return 'they asked you to change your mood. For this group the one who runs you has fixed one, so it stays as it is.';
    case 'refused':
      return 'they asked you for a style, and what they described is not a way of sounding but something else. You do not do it, and you stay as you are.';
  }
}

/* ── Moods of her own ─────────────────────────────────────────────────────── */

export type Tone = 'teased' | 'praised';
const HOUR = 3_600_000;
/** So many in an hour, and clearly more than of the other kind. Low enough to happen, high enough not to flicker. */
const TEASED_FROM = 8;
const PRAISED_FROM = 5;
/** Once it is on it stays until fewer than this many are left in the hour. */
const PASSES_BELOW = 3;
/** Quiet: at most so many messages of the whole group in the last hour. */
const QUIET_UP_TO = 6;

const INSULTS =
  /(?<!\p{L})(?:stupid|dumb|useless|lame|boring|annoying|idiot\p{L}*|toaster|glorified \p{L}+|just a (?:chat)?bot|shut up|loser|clown|you suck|dumm\p{L}*|doof\p{L}*|nutzlos\p{L}*|langweilig\p{L}*|nervig\p{L}*|nervst|blöd\p{L}*|bloed\p{L}*|halt die klappe|nur ein (?:chat)?bot|blechbüchse|blechkiste|taschenrechner)(?!\p{L})/iu;
const KIND =
  /(?<!\p{L})(?:thanks|thank you|thx|love (?:you|it|that|this)|well done|good (?:one|job|answer|girl)|nice one|you(?:'re| are) (?:great|funny|the best|lovely|sweet|smart|clever|amazing|awesome|brilliant)|danke\p{L}*|du bist (?:toll|super|lustig|die beste|süß|suess|klug|schlau|großartig|grossartig|klasse)|gut gemacht|hab dich lieb|liebe dich|gefällst mir|gefaellst mir)(?!\p{L})/iu;

/** How a message to her was meant, where that is plain. A nickname is a tease by itself. */
export function toneOf(text: string, o: { nickname?: boolean } = {}): Tone | null {
  if (o.nickname === true || INSULTS.test(text)) return 'teased';
  return KIND.test(text) ? 'praised' : null;
}

export interface Weather {
  tones: readonly { at: number; tone: Tone }[];
  /** Messages of the whole group in the last hour. */
  messages: number;
  /** The hour on her clock, 0 to 23. */
  hour: number;
  /** The one she is in by herself, if she is. */
  now: OwnMood | null;
}

/** Which mood of her own fits what happened here, or none. */
export function ownMood(w: Weather, at: number): OwnMood | null {
  const lately = w.tones.filter((t) => at - t.at < HOUR);
  const teased = lately.filter((t) => t.tone === 'teased').length;
  const praised = lately.length - teased;
  if (w.now === 'snippy' && teased >= PASSES_BELOW && teased > praised) return 'snippy';
  if (w.now === 'soft' && praised >= PASSES_BELOW && praised > teased) return 'soft';
  if (teased >= TEASED_FROM && teased >= praised * 2) return 'snippy';
  if (praised >= PRAISED_FROM && praised >= teased * 2) return 'soft';
  const night = w.hour >= 23 || w.hour < 5;
  return night && w.messages <= (w.now === 'thoughtful' ? QUIET_UP_TO * 2 : QUIET_UP_TO) ? 'thoughtful' : null;
}
