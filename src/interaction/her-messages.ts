/**
 * What she said, and what stands open in it (CCB-S6-050, D-315).
 *
 * THE DEFECT. After each answer everything a member wrote for sixty seconds counted as meant for
 * her, and an open question, an offer and a list of songs each kept a clock of their own. SimpleX
 * messages arrive late and out of order, so a clock gives an answer to the wrong question, and
 * with two bots in a room it lets them talk to each other without end.
 *
 * So a question belongs to the MESSAGE it stands in. An answer is a reply to that message, and
 * the core says which one it is. This file remembers her messages and what each one asked.
 *
 * In memory, like the rest of the conversation. After a restart no question is open, and a reply
 * to one is told so: every question carries a line of the application's that says how to answer
 * it ({@link howLine}), so one can be known by its own words. Nothing is ever done on a question
 * nobody remembers.
 *
 * PURE: no database, no clock of its own, no SDK.
 */

import type { Intent } from './intent.js';
import { isPrivacyLine } from './legal-pages.js';
import { isTermsLine } from '../consent/terms.js';
import { normTokens } from './text.js';

/** Where a message of hers can be found again. */
export interface SentRef {
  itemId: number | null;
  sharedId: string | null;
}

/** One asset of a list, or the one coin of a question. */
export interface AssetOption {
  id: string;
  symbol: string;
  name: string;
  chain?: string;
  contract?: string;
  provider: string;
}

/** What a price question was understood as, so that a yes answers all of it. */
export interface PriceSlots {
  base?: string;
  quote?: string;
  amount?: number;
  baseAlternates?: string[];
}

/** The last numbered list or card of the music lane. */
export interface MusicList {
  kind: 'playlists' | 'tracks' | 'genre' | 'titleSong';
  playlists?: string[];
  tracks?: { id: number; title: string }[];
  genre?: string;
  /** She asked which of these was meant, so a title answers as well as a number. */
  asking?: boolean;
  /** The places somebody has taken from this list, for "and the other one?". */
  taken?: number[];
}

/** The questions about a member's own words. Only that member can answer them. */
export type ConsentKind = 'consent' | 'revokeChoice' | 'deleteConfirm' | 'restoreConfirm' | 'terms';

export type Asked =
  | {
      /**
       *   `consent`        yes or no to publish or unpublish
       *   `revokeChoice`   hide or delete; there is NO default, a yes names neither
       *   `deleteConfirm`  accepts ONLY the word itself, never a yes
       *   `restoreConfirm` yes or no
       *   `terms`          yes or no to the terms in force, and to being published again (CCB-S6-078)
       */
      kind: ConsentKind;
      intent: Extract<Intent, 'PUBLISH' | 'UNPUBLISH'>;
      /** The member already publishes; the yes adds picture and reactions and nothing else. */
      extrasOnly?: boolean;
      /** Asked after `/publish` and not after words: the record says which. */
      bySlash?: boolean;
      /** The version of the terms this question was about. A yes counts for that one only. */
      terms?: number;
    }
  | { kind: 'asset'; symbol: string; options: AssetOption[] }
  | { kind: 'coin'; symbol: string; option: AssetOption; slots: PriceSlots; asked: string }
  | { kind: 'music'; list: MusicList }
  | {
      kind: 'offer';
      /** What goes to the search, and what the answer is worded to. */
      query: string;
      asked: string;
      /** The message the question stood in. If that is deleted, the offer is gone with it. */
      askedItemId: number;
      /** What the question itself replied to, so the answer still knows. */
      context: {
        quoted?: { itemId?: number; sharedId?: string; memberId?: string } | undefined;
        quotedText?: string | undefined;
        quotedFromBot: boolean;
      };
    }
  /** Which one is meant by a name: the public one? A yes opens that one and nothing else (CCB-S6-074). */
  | {
      kind: 'meaning';
      entry: { id: number; name: string; meaning: string; about: string };
      asked: string;
      askedItemId: number;
    }
  /** Shall she propose the sender's own name as a public one (CCB-S6-074, D-362)? */
  | { kind: 'ownName'; meaning: string; lang: string }
  /** What are they known for (CCB-S6-078)? Answered in any words. */
  | { kind: 'ownNameMeaning'; lang: string }
  /** Shall she take their name back? Asked where the words for it were not plain. */
  | { kind: 'ownNameBack' }
  /** A question about one post, which the approval conversation keeps itself. */
  | { kind: 'approval' }
  /** Her hint to reply. What it was about, so that a reply to the hint is understood too. */
  | { kind: 'hint'; about: HerMessage | null };

export type AskedKind = Asked['kind'];

export interface Question {
  asked: Asked;
  lang: string;
  expiresAt: number;
  /** Why it takes no answer any more, before its time was up. */
  ended: 'answered' | 'replaced' | null;
  /** Somebody answered it without replying and was told how. Once for each question. */
  hinted?: boolean;
  /** They went on to something else. It is not asked again, and only a reply to it still answers it. */
  letGo?: boolean;
}

/** What a later "and Tokyo?" or "tell me another" can be about. */
export type Topic = 'price' | 'overview' | 'scene' | 'time' | 'self';

export interface HerMessage extends SentRef {
  groupId: number;
  /** Whom she was speaking to. */
  memberId: string;
  text: string;
  lang: string;
  at: number;
  /** When the message it answers had reached her. Whoever wrote after that is in the talk too. */
  askedAt: number;
  topic: Topic | null;
  question: Question | null;
}

const MINUTE = 60_000;

/**
 * How long each question stands open, counted to when the answer was SENT.
 *
 * Long enough for somebody who was on the train, short enough that a yes still means what they
 * read. The last word before a deletion is the shortest: nothing brings that back.
 */
const OPEN_FOR: Record<AskedKind, number> = {
  consent: 60 * MINUTE,
  restoreConfirm: 60 * MINUTE,
  terms: 60 * MINUTE,
  revokeChoice: 60 * MINUTE,
  deleteConfirm: 15 * MINUTE,
  approval: 24 * 60 * MINUTE,
  asset: 60 * MINUTE,
  coin: 60 * MINUTE,
  music: 60 * MINUTE,
  offer: 60 * MINUTE,
  meaning: 15 * MINUTE,
  ownName: 60 * MINUTE,
  ownNameMeaning: 60 * MINUTE,
  ownNameBack: 60 * MINUTE,
  hint: 60 * MINUTE,
};

export function openFor(kind: AskedKind): number {
  return OPEN_FOR[kind];
}

const CONSENT_KINDS: ReadonlySet<AskedKind> = new Set(['consent', 'revokeChoice', 'deleteConfirm', 'restoreConfirm', 'terms']);
const NAME_KINDS: ReadonlySet<AskedKind> = new Set(['ownName', 'ownNameMeaning', 'ownNameBack']);
export const isNameKind = (kind: AskedKind): boolean => NAME_KINDS.has(kind);
export const isConsentKind = (kind: AskedKind): kind is ConsentKind => CONSENT_KINDS.has(kind);

/** Kinds only the asked member may answer. A list of songs or an offer to search is anybody's. */
export const isPersonal = (kind: AskedKind): boolean =>
  isConsentKind(kind) || kind === 'approval' || kind === 'asset' || kind === 'coin' || isNameKind(kind);

/** Messages kept for each room, and for how long. An ended question is told so as long. */
const KEPT = 300;
const KEPT_MS = 24 * 60 * MINUTE;

/** What a reply points at, as far as this file reads it. */
export interface Pointing {
  groupId: number;
  quoted?: { itemId?: number; sharedId?: string } | undefined;
  quotedText?: string | undefined;
}

export class HerMessages {
  private readonly rooms = new Map<number, HerMessage[]>();

  note(message: HerMessage): HerMessage {
    const kept = (this.rooms.get(message.groupId) ?? []).filter((m) => message.at - m.at < KEPT_MS);
    // A new question about a member's words is the one that counts. The one before it is over,
    // so a yes to it that is still on its way can do nothing.
    // Asked once more in other words, it is still the same question, in either message.
    const asked = message.question;
    if (asked && isConsentKind(asked.asked.kind) && !kept.some((m) => m.question === asked)) {
      this.endConsent(message.groupId, message.memberId);
    }
    kept.push(message);
    this.rooms.set(message.groupId, kept.slice(-KEPT));
    return message;
  }

  /** The message of hers that this one replies to, or null when she does not remember it. */
  repliedTo(msg: Pointing): HerMessage | null {
    const kept = this.rooms.get(msg.groupId) ?? [];
    const { itemId, sharedId } = msg.quoted ?? {};
    const byId = kept.findLast(
      (m) =>
        (itemId !== undefined && m.itemId === itemId) || (sharedId !== undefined && m.sharedId === sharedId),
    );
    if (byId) return byId;
    // Only where one of the two sides has no id. Two messages can say the same words.
    const quote = msg.quotedText?.trim() ?? '';
    if (quote === '') return null;
    const pointed = itemId !== undefined || sharedId !== undefined;
    return (
      kept.findLast(
        (m) =>
          (!pointed || (m.itemId === null && m.sharedId === null)) &&
          (m.text === quote || (quote.length >= 20 && m.text.startsWith(quote))),
      ) ?? null
    );
  }

  /** Questions of these kinds that still take an answer, newest last. */
  open(groupId: number, at: number, which: (q: Question, m: HerMessage) => boolean): HerMessage[] {
    return (this.rooms.get(groupId) ?? []).filter(
      (m) => m.question !== null && isOpen(m.question, at) && which(m.question, m),
    );
  }

  /** The member's own open question about their words, or undefined. There is never more than one. */
  openConsent(groupId: number, memberId: string, at: number): HerMessage | undefined {
    return this.open(groupId, at, (q, m) => m.memberId === memberId && isConsentKind(q.asked.kind)).at(-1);
  }

  /** Whatever was asked of this member about their words is over. */
  endConsent(groupId: number, memberId: string): void {
    for (const m of this.rooms.get(groupId) ?? []) {
      if (m.memberId === memberId && m.question?.ended === null && isConsentKind(m.question.asked.kind)) {
        m.question.ended = 'replaced';
      }
    }
  }

  /** Her newest message to this member since then. */
  lastTo(groupId: number, memberId: string, since: number): HerMessage | null {
    return (this.rooms.get(groupId) ?? []).findLast((m) => m.memberId === memberId && m.at >= since) ?? null;
  }

  /** Her newest message to anybody in this room. */
  last(groupId: number): HerMessage | null {
    return this.rooms.get(groupId)?.at(-1) ?? null;
  }
}

export function isOpen(question: Question, at: number): boolean {
  return question.ended === null && at <= question.expiresAt;
}

/* ── How to answer, said once in the question itself ──────────────────────── */

/** The ways a question can be answered. */
export type How = 'yes-no' | 'hide-delete' | 'delete-no' | 'number' | 'number-title' | 'look' | 'play' | 'search' | 'put-on' | 'own-words';

const HOW: Record<'en' | 'de', Record<How, string>> = {
  en: {
    'yes-no': 'Reply to this message with *yes* or *no*.',
    'hide-delete': 'Reply to this message with *hide* or *delete*.',
    'delete-no': 'Reply to this message with *delete* or *no*.',
    number: 'Reply to this message with the number.',
    'number-title': 'Reply to this message with the number or the title.',
    look: 'Reply to this message with a number to see what is on it.',
    play: 'Reply to this message with a number and I play it.',
    search: 'Reply to this message with *yes* and I look it up.',
    'put-on': 'Reply to this message with *yes* and I put one on.',
    'own-words': 'Reply to this message with your own words.',
  },
  de: {
    'yes-no': 'Antworte auf diese Nachricht mit *ja* oder *nein*.',
    'hide-delete': 'Antworte auf diese Nachricht mit *verbergen* oder *löschen*.',
    'delete-no': 'Antworte auf diese Nachricht mit *löschen* oder *nein*.',
    number: 'Antworte auf diese Nachricht mit der Nummer.',
    'number-title': 'Antworte auf diese Nachricht mit der Nummer oder dem Titel.',
    look: 'Antworte auf diese Nachricht mit einer Nummer, dann zeige ich dir, was darauf ist.',
    play: 'Antworte auf diese Nachricht mit einer Nummer, dann spiele ich es.',
    search: 'Antworte auf diese Nachricht mit *ja*, dann sehe ich nach.',
    'put-on': 'Antworte auf diese Nachricht mit *ja*, dann lege ich etwas auf.',
    'own-words': 'Antworte auf diese Nachricht mit deinen eigenen Worten.',
  },
};

/**
 * The line under a question that says how to answer it. The application's own, so that no edited
 * text can ask for a yes without saying where it has to go.
 */
export function howLine(how: How, lang: string): string {
  return HOW[lang.toLowerCase().startsWith('de') ? 'de' : 'en'][how];
}

const PLAIN: Record<'en' | 'de', Record<'yes-no' | 'hide-delete' | 'delete-no', string>> = {
  en: {
    'yes-no': 'For this I need a plain *yes* or *no* as a reply to my question.',
    'hide-delete': 'For this I need a plain *hide* or *delete* as a reply to my question.',
    'delete-no': 'For this I need a plain *delete* or *no* as a reply to my question.',
  },
  de: {
    'yes-no': 'Dafür brauche ich ein einfaches *ja* oder *nein* als Antwort auf meine Frage.',
    'hide-delete': 'Dafür brauche ich ein einfaches *verbergen* oder *löschen* als Antwort auf meine Frage.',
    'delete-no': 'Dafür brauche ich ein einfaches *löschen* oder *nein* als Antwort auf meine Frage.',
  },
};

/** What she says to an answer about somebody's own words that says more than the answer. */
export function plainAnswerLine(how: keyof (typeof PLAIN)['en'], lang: string): string {
  return PLAIN[lang.toLowerCase().startsWith('de') ? 'de' : 'en'][how];
}

/** The words that are a yes or a no and nothing else. "Sure" and "ok" stand in too many sentences. */
const CLEAR = /^(?:y+e+s+|yeah|yep|yup|ja+|jo|jup|jep|jawohl|no+|nope|nah|nei+n|nee|noe)$/u;

/**
 * Is there a clear yes or no among other words (CCB-S6-060)? Never an answer by itself: it only
 * says that this was meant as one. A question is none, unless it begins with the yes or no.
 */
export function holdsYesOrNo(text: string): boolean {
  const words = normTokens(text);
  if (/\?\s*$/u.test(text)) return CLEAR.test(words[0] ?? '');
  return words.some((w) => CLEAR.test(w));
}

/** Every such line ends or starts a line of hers with these words, the approval's own included. */
const HOW_START = ['Reply to this message with', 'Antworte auf diese Nachricht mit'];

/** Do these words of hers hold a question that wanted an answer? */
export function asksForAReply(text: string): boolean {
  return HOW_START.some((start) => text.includes(start));
}

/** Without those lines. She reads her own messages again, and is not to learn them (D-180). */
export function withoutHowLines(text: string): string {
  return text
    .split('\n')
    .filter((line) => !HOW_START.some((start) => line.trimStart().startsWith(start)) && !isPrivacyLine(line) && !isTermsLine(line))
    .join('\n')
    .trim();
}

/* ── Which one of a list ──────────────────────────────────────────────────── */

const ORDINALS: readonly (readonly string[])[] = [
  ['1', 'one', '1st', 'first', 'eins', 'erste', 'ersten', 'erster', 'erstes'],
  ['2', 'two', '2nd', 'second', 'zwei', 'zweite', 'zweiten', 'zweiter', 'zweites'],
  ['3', 'three', '3rd', 'third', 'drei', 'dritte', 'dritten', 'dritter', 'drittes'],
  ['4', 'four', '4th', 'fourth', 'vier', 'vierte', 'vierten', 'vierter', 'viertes'],
  ['5', 'five', '5th', 'fifth', 'fuenf', 'fuenfte', 'fuenften', 'fuenfter', 'fuenftes'],
  ['6', 'six', '6th', 'sixth', 'sechs', 'sechste', 'sechsten', 'sechster', 'sechstes'],
  ['7', 'seven', '7th', 'seventh', 'sieben', 'siebte', 'siebten', 'siebter', 'siebtes'],
  ['8', 'eight', '8th', 'eighth', 'acht', 'achte', 'achten', 'achter', 'achtes'],
  ['9', 'nine', '9th', 'ninth', 'neun', 'neunte', 'neunten', 'neunter', 'neuntes'],
  ['10', 'ten', '10th', 'tenth', 'zehn', 'zehnte', 'zehnten', 'zehnter', 'zehntes'],
];
const LAST = new Set(['last', 'letzte', 'letzten', 'letzter', 'letztes']);
const OTHER = new Set(['other', 'andere', 'anderen', 'anderer', 'anderes']);

/** Words that may stand around the place and change nothing about it. An allow-list (D-201). */
const AROUND_A_PLACE = new Set(
  normTokens(
    `the a and what about how with number no nr then take i mean please thanks play put on show me us
     that this it is one song track title playlist list entry
     die der das den dem und was ist mit wie nummer dann nimm nehme ich meine bitte danke spiel spiele
     zeig zeige mir uns leg auf es lied titel liste eintrag doch mal`,
  ),
);

/**
 * The place in a numbered list this message names, counted from 1, or null.
 *
 * Every word has to be the place itself or a word that may stand around it. "2 min" is no place,
 * and neither is "the second time I asked".
 */
export function placeNamed(text: string, length: number, taken: readonly number[] = []): number | null {
  const words = normTokens(text.replace(/#\s*(?=\d)/gu, ''));
  if (words.length === 0 || words.length > 8) return null;
  let place: number | null = null;
  for (const [i, word] of words.entries()) {
    // "the second one": the "one" is no number behind another place, and "no one" is nobody.
    if (word === 'one' && (place !== null || i < words.length - 1 || words.length > 1)) continue;
    let named: number | null = null;
    const at = ORDINALS.findIndex((o) => o.includes(word));
    if (at >= 0) named = at + 1;
    else if (/^\d{1,3}$/.test(word)) named = Number(word);
    else if (LAST.has(word)) named = length;
    else if (OTHER.has(word)) {
      // Two of them, and one was taken: then it is plain which one the other is.
      const left = length === 2 ? [1, 2].filter((n) => !taken.includes(n)) : [];
      if (left.length !== 1) return null;
      named = left[0] ?? null;
    } else if (!AROUND_A_PLACE.has(word)) return null;
    if (named === null) continue;
    if (place !== null && place !== named) return null;
    place = named;
  }
  return place;
}

/* ── Yes and no that say what about ───────────────────────────────────────── */

/**
 * "Yes, publish me": the yes or no at the start, and what is left. Null without one.
 *
 * Only for a message that says her name and replies to nothing. There the matter has to stand in
 * the same sentence, because a bare yes could be to anything.
 *
 * "Please" is no yes here. In reply to a question it is one, and in front of a matter it is how
 * people ask: "please publish me" said twice is a second request and not an answer.
 */
const COURTESY = new Set(['please', 'bitte']);

export function yesAndRest(
  text: string,
  says: { yes: (word: string) => boolean; no: (word: string) => boolean },
): { yes: boolean; rest: string } | null {
  const m = /^\s*([\p{L}\p{N}'’]+(?:\s+(?:please|bitte))?)\s*[,;:.!-]*\s+(\S[\s\S]*)$/u.exec(text);
  if (!m) return null;
  const word = m[1] ?? '';
  const rest = (m[2] ?? '').trim();
  if (COURTESY.has(word.toLowerCase())) return null;
  if (says.no(word)) return { yes: false, rest };
  return says.yes(word) ? { yes: true, rest } : null;
}

/** Words that turn a matter round or make a question of it. Then it is no yes to anything. */
const DOUBT = new Set(
  normTokens(
    `not dont don never no nobody maybe perhaps later wait if when unless but what why who how
     nicht nie niemals kein keine keinen nein vielleicht spaeter warte wenn falls aber was warum wer wie`,
  ),
);

export function isPlainMatter(rest: string): boolean {
  return !/\?\s*$/u.test(rest) && !normTokens(rest).some((w) => DOUBT.has(w));
}
