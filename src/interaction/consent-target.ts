/**
 * Whose consent is this message about (CCB-S6-033, D-295)? Pure.
 *
 * She acts for the one who is asking and for nobody else, and both halves of that can go wrong.
 * On 2026-12-26 a member wrote "please publish me too" and was refused, because the model had
 * put "me" into the slot for somebody else's name and nothing looked at what stood in it.
 *
 * THE LAST WORD IS HERE and not with a resolver: whichever of them answered, and whatever it
 * wrote into the slot, the member's own words are read again.
 *
 * THE LISTS ARE ALLOW-LISTS (D-201). A name counts as the asker's own only when EVERY word of it
 * is a word for oneself or for one's own things, or when it is the asker's own display name.
 * "me" is, "my friend" is not, and neither is any word nobody thought of: that is refused, or
 * asked about. Nothing in this file can publish anybody: a request it calls the asker's own
 * still only leads to the question they have to say yes to, about their own messages.
 */

import { CONSENT_PHRASES, findTargetName, FIRST_PERSON, THIRD_PARTY_PRONOUNS } from './rules.js';
import { levenshtein, normTokens, tokenize } from './text.js';

export type ConsentTarget =
  /** The asker, or nobody named: their own consent, asked for as always. */
  | { whose: 'own' }
  /** Somebody else. `name` is null when it is no name ("him", "my friend"). */
  | { whose: 'other'; name: string | null }
  /** It cannot be told. She asks and does nothing. */
  | { whose: 'unclear' };

const words = (list: string): ReadonlySet<string> => new Set(normTokens(list));

/**
 * What a member can own here: the words of her own consent vocabulary, whatever is added to it,
 * and the ordinary names of what one posts. Everything else after "my" is not taken for theirs.
 */
const OWN_THINGS = words(
  `${CONSENT_PHRASES.join(' ')}
   post posts posting postings message messages msg msgs text texts word words writing writings
   content contents stuff thing things everything all picture pictures pic pics photo photos image
   images video videos clip clips gif gifs voice audio song songs music link links file files
   document documents comment comments reply replies answer answers reaction reactions profile
   avatar name account archive history consent share shares contribution contributions
   beitrag beiträge beiträgen nachricht nachrichten text texte texten wort worte wörter inhalt
   inhalte inhalten zeug sache sachen ding dinge alles bild bilder bildern foto fotos video videos
   sprachnachricht sprachnachrichten lied lieder musik link links datei dateien kommentar kommentare
   antwort antworten reaktion reaktionen profil profilbild name namen konto archiv einwilligung
   data daten information informationen info infos nickname artist stage künstlername künstlernamen`,
);

/** Words that may stand around a word for oneself without making it somebody else. */
const AROUND = words(
  `self too also as well please just only again now of the and or here all every whole entire old new
   last recent own
   selbst selber auch bitte nur wieder jetzt von und oder hier alle ganze ganzen alten neuen letzten
   eigenen eigene doch mal`,
);

/** Words for a person one is not. "My friend" is somebody else, whoever says it. */
const RELATIONS = words(
  `friend friends buddy buddies pal mate mates brother brothers sister sisters wife husband partner
   girlfriend boyfriend son sons daughter daughters kid kids child children mother father mom mum dad
   parents colleague colleagues coworker boss neighbour neighbor cousin uncle aunt family team
   freund freunde freunden freundin freundinnen kumpel bruder brüder schwester schwestern frau mann
   partnerin sohn söhne tochter töchter kind kinder mutter vater mama papa eltern kollege kollegen
   kollegin chef chefin nachbar nachbarin cousine onkel tante familie`,
);

const POSSESSIVE = words('my mein meine meinen meinem meiner');

/** A word for what one posts or has here: posts, a name, a picture. */
export const isOwnThing = (w: string): boolean => OWN_THINGS.has(w) || isASlipOfOwn(w);

const isOwnWord = (w: string): boolean => FIRST_PERSON.has(w) || OWN_THINGS.has(w);

/** Is this whole phrase a way of saying "me"? At least one word has to say so. */
export function meansOneself(phrase: string): boolean {
  const w = normTokens(phrase);
  return w.some((x) => FIRST_PERSON.has(x)) && w.every((x) => isOwnWord(x) || AROUND.has(x));
}

/** Is this phrase nothing but things, "Beiträge" for one? Then it names nobody. */
function onlyThings(phrase: string): boolean {
  return normTokens(phrase).every((x) => OWN_THINGS.has(x) || AROUND.has(x));
}

/** Are these words nothing but the member's own things and the words around them? */
export function onlyOwnThings(words: readonly string[]): boolean {
  return words.every((x) => isOwnWord(x) || AROUND.has(x) || OF_THINGS.has(x));
}
/** Words for things as much as for people. Only beside a choice that is about one's own things. */
const OF_THINGS = words('it them they this that sie es das diese');

function sameName(a: string, b: string): boolean {
  const x = normTokens(a).join(' ');
  return x !== '' && x === normTokens(b).join(' ');
}

/** The name as she may say it: null for a pronoun, or for a phrase that begins with "my". */
function speakable(phrase: string): string | null {
  const w = normTokens(phrase);
  return w.length === 0 || w.some((x) => THIRD_PARTY_PRONOUNS.has(x) || FIRST_PERSON.has(x))
    ? null
    : phrase.trim().replace(/^@/, '').replace(/['’ʼ]s$/, '');
}

/** May this stand where the refusal says a name? */
export function isSomebodysName(phrase: string): boolean {
  return speakable(phrase) !== null;
}

/** "Mesages": one letter off a word for what one posts, and no word for a person. */
function isASlipOfOwn(x: string): boolean {
  return x.length >= 6 && !RELATIONS.has(x) && [...OWN_THINGS].some((own) => own.length >= 6 && levenshtein(x, own, 1) <= 1);
}

/** What follows a "my": one's own things, a person, or a word that says neither. */
function afterPossessive(w: readonly string[]): { what: 'own' | 'person' | 'unknown'; word: string } {
  let unknown = '';
  for (let i = 0; i < w.length; i++) {
    if (!POSSESSIVE.has(w[i] ?? '')) continue;
    let found: 'own' | 'person' | null = null;
    let any = '';
    for (const x of w.slice(i + 1, i + 5)) {
      if (RELATIONS.has(x)) found = 'person';
      else if (OWN_THINGS.has(x) || isASlipOfOwn(x)) found = 'own';
      if (found !== null) break;
      if (!AROUND.has(x) && any === '') any = x;
    }
    if (found === 'person') return { what: 'person', word: '' };
    if (found === null && any !== '') unknown = any;
  }
  return { what: unknown === '' ? 'own' : 'unknown', word: unknown };
}

/** "Bring them back" speaks of the asker's words and of no person. Such a phrase is taken out
 * whole before anything is read as somebody else; what stands beside it is still read. */
const THEIR_WORDS = CONSENT_PHRASES.map((p) => normTokens(p)).filter((p) => p.some((x) => THIRD_PARTY_PRONOUNS.has(x)));

function withoutOwnPhrases(text: string): string {
  const t = tokenize(text);
  for (const phrase of THEIR_WORDS) {
    const at = t.findIndex((_, i) => phrase.every((x, k) => t[i + k]?.norm === x));
    const last = t[at + phrase.length - 1];
    if (at >= 0 && last) return `${text.slice(0, t[at]?.start)} ${text.slice(last.end)}`;
  }
  return text;
}

/**
 * @param text   What the member wrote, without the bot's name in front.
 * @param slot   What a resolver put into the slot for somebody else, if anything.
 * @param sender The member's own display name.
 */
export function whoseConsent(text: string, slot: string | undefined, sender: string): ConsentTarget {
  // German's "wieder her" is half of a verb and no "her": "stelle meine Worte wieder her".
  const own = withoutOwnPhrases(text).replace(/(wieder)\s+her(?![\p{L}\p{N}])/giu, '$1');
  const w = normTokens(own);

  // 1. Somebody else in the member's own words. This comes first, so no word for oneself beside
  //    it opens the door: "publish me and him" names him.
  const pronoun = w.find((x) => THIRD_PARTY_PRONOUNS.has(x));
  if (pronoun !== undefined) return { whose: 'other', name: null };
  const possessive = afterPossessive(w);
  if (possessive.what === 'person') return { whose: 'other', name: null };
  // "Me and Bob": what stands beside a person is a person.
  const beside = /(?:^|[^\p{L}])(?:me|myself|mich|ich|mir)\s+(?:and|und|&|plus)\s+@?([\p{L}\p{N}_-]+)/iu.exec(own)?.[1];

  // 2. Every name there is: the one read from the text, and the one a resolver gave.
  const speaksOfSelf = w.some((x) => FIRST_PERSON.has(x));
  let unsure = false;
  for (const phrase of [findTargetName(own, tokenize(own)), slot, beside]) {
    if (phrase === undefined || phrase.trim() === '') continue;
    if (meansOneself(phrase) || onlyThings(phrase) || sameName(phrase, sender)) continue;
    // A name that does not stand in the message was made up by whoever filled the slot. It is
    // no reason to refuse, and no reason to go on either unless the member spoke of themselves.
    const said = normTokens(phrase);
    if (!said.every((x) => w.includes(x))) {
      if (!speaksOfSelf) unsure = true;
      continue;
    }
    // The something of "my something", which nobody would call a name.
    if (possessive.what === 'unknown' && said.includes(possessive.word)) {
      unsure = true;
      continue;
    }
    // Part of their own name: they may mean themselves, or somebody who is called that.
    const theirs = normTokens(sender);
    if (said.every((x) => theirs.includes(x))) {
      unsure = true;
      continue;
    }
    return { whose: 'other', name: speakable(phrase) };
  }
  // 3. "Publish my something", and the something is neither theirs nor a person we know of.
  if (possessive.what === 'unknown') unsure = true;
  return unsure ? { whose: 'unclear' } : { whose: 'own' };
}
