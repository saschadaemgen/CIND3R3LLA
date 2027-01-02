/**
 * What a member wants, in their own words (CCB-S6-078, D-364).
 *
 * THE DEFECT. The model that sorts read "you may show my posts on your site" as the wish it is, and the
 * program threw that away, because one of its fixed sentences had not been said. For one's own name and for
 * the new terms the model was not even asked. So what was left was the command, and she told people to
 * write it.
 *
 * THE RULE. A wish is understood in plain words first. The shortcut comes after it, for somebody who knows it.
 *
 * WHO DECIDES WHAT:
 *   - The model only says what may be wanted. That leads to a QUESTION of hers, never to an act.
 *   - Whose posts and whose name it is about is read here and in `consent-target.ts`, from the words.
 *   - Taking something back is done at once where the words are plain ({@link plainlyTakesBack}), and only
 *     there. Otherwise she asks first.
 *   - Words in quotation marks and what somebody else said are no wish ({@link isSomebodysWords}).
 *
 * PURE.
 */

import { isOwnThing, whoseConsent, type ConsentTarget } from './consent-target.js';
import type { Intent, IntentSlots } from './intent.js';
import { FIRST_PERSON, isKnownWord } from './rules.js';
import { normTokens, quotedRanges } from './text.js';

/** The wishes that change what is public, or that take a step towards it. Nothing overrules one. */
export const WISH_INTENTS = ['PUBLISH', 'PUBLISH_ONE', 'UNPUBLISH', 'DELETE', 'RESTORE', 'TERMS', 'NAME', 'NAME_BACK'] as const satisfies readonly Intent[];
export type WishIntent = (typeof WISH_INTENTS)[number];
const WISHES: ReadonlySet<Intent> = new Set<Intent>(WISH_INTENTS);
export const isWish = (intent: Intent): intent is WishIntent => WISHES.has(intent);

/* ── The shortcuts ────────────────────────────────────────────────────────── */

/**
 * Every command there is, and the plain words for the same thing. A command that is added without them does
 * not compile, and `verify:wishes` says every one of these sentences to her and looks what comes of it.
 */
export const SHORTCUTS = {
  publish: { en: 'publish me', de: 'veröffentliche mich' },
  unpublish: { en: 'take it back', de: 'nimm es zurück' },
  republish: { en: 'I agree to the new terms', de: 'ich stimme den neuen Bedingungen zu' },
  status: { en: 'what do you keep of mine?', de: 'was bewahrst du von mir?' },
  undo: { en: 'undo that', de: 'mach das rückgängig' },
  restore: { en: 'bring my posts back', de: 'hol meine Beiträge zurück' },
  hide: { en: 'hide my posts', de: 'versteck meine Beiträge' },
  delete: { en: 'delete my posts', de: 'lösch meine Beiträge' },
  search: { en: 'search the archive for glass slipper', de: 'durchsuche das Archiv nach gläserner Schuh' },
  help: { en: 'help', de: 'Hilfe' },
  publicname: { en: 'release my name as the musician', de: 'gib meinen Namen frei als der Musiker' },
  privatename: { en: 'take my name back', de: 'nimm meinen Namen zurück' },
} as const satisfies Record<string, { en: string; de: string }>;
export type Command = keyof typeof SHORTCUTS;
export const COMMANDS = Object.keys(SHORTCUTS) as Command[];

const german = (lang: string): boolean => lang.toLowerCase().startsWith('de');
/** The plain words for it, as she would say them to somebody. */
export const plainWords = (command: Command, lang: string): string => SHORTCUTS[command][german(lang) ? 'de' : 'en'];
/** Behind a sentence of hers, in brackets, and nowhere else. */
export const shortcut = (command: Command, lang: string): string => `(${german(lang) ? 'Abkürzung' : 'Shortcut'}: /${command})`;

/* ── Words that are not the member's own ──────────────────────────────────── */

const REPORTS =
  /(?<!\p{L})(?:said|says|say|wrote|writes|write|told|tells|texted|asked|reads|called|means?|meant|translate\p{L}*|quote\p{L}*|sagte?|sagt|gesagt|sagen|schrieb|schreibt|geschrieben|steht|stand|heißt|heisst|hei(?:ß|ss)en|bedeutet|meinte|meint|übersetz\p{L}*|uebersetz\p{L}*|zitat|a (?:dit|écrit)|dijo|escribió|ha (?:detto|scritto))(?!\p{L})/iu;

/**
 * Is what sounds like a wish in here only quoted? Long words in quotation marks are somebody's, and short
 * ones beside "said" or in a question are spoken about. A name for what one is known for is neither.
 */
export function isSomebodysWords(text: string): boolean {
  const quoted = quotedRanges(text).map(([a, b]) => text.slice(a, b)).filter((q) => normTokens(q).length > 0);
  if (quoted.length === 0) return false;
  if (quoted.some((q) => normTokens(q).length >= 3)) return true;
  const outside = quotedRanges(text).reduceRight((t, [a, b]) => `${t.slice(0, a)} ${t.slice(b)}`, text);
  return /\?/u.test(text) || REPORTS.test(outside) || !normTokens(outside).some((w) => FIRST_PERSON.has(w));
}

/* ── Whose ────────────────────────────────────────────────────────────────── */

/** "Ma sœur", "mi amigo": somebody else in languages `consent-target.ts` has no words for. */
const SOMEBODY_ELSEWHERE =
  /(?<!\p{L})(?:ami|amie|amis|copain|copine|frère|sœur|soeur|femme|mari|mère|père|fils|fille|lui|elle|eux|leurs?|amig[oa]s?|herman[oa]s?|espos[oa]|madre|padre|hij[oa]s?|novi[oa]|ellos|ellas|amic[oa]|amici|fratello|sorella|moglie|marito|figli[oa]|loro|irmão|irmã|mãe|pai|filh[oa]|vriend|vriendin|broer|zus|moeder|vader|przyjaci\p{L}*|brat\p{L}*|siostr\p{L}*|żon\p{L}*|mąż|męża|друг\p{L}*|подруг\p{L}*|сестр\p{L}*|жен[аыу]|муж\p{L}*|его|її|його|їх|их)(?!\p{L})/iu;
/** "Alle hier", "jeder in der Gruppe". */
const EVERYBODY = /(?<!\p{L})(?:all(?:e|en)? (?:hier|anderen|leute|mitglieder|members|people|of (?:us|them)|others)|jede[nr]? (?:hier|in der gruppe|mitglied)|everyone|everybody|all the (?:others|members|people)|the (?:whole|entire) group|die (?:ganze )?gruppe)(?!\p{L})/iu;
/** "Fenwick wants to be published", "Fenwick ist einverstanden": the name stands first, where no other rule looks. */
const A_NAME_WANTS = /^\P{L}*@?(\p{Lu}[\p{L}\p{N}_.-]+)\s+(?:wants?|would|wishes|agrees?|agreed|accepts?|accepted|asks?|asked|is (?:fine|ok|okay|happy)|has (?:agreed|accepted)|says|will|m(?:ö|oe)chte|hat|ist|stimmt|darf|soll|bittet|akzeptiert|veut|quiere|vuole)(?!\p{L})/u;

/**
 * "Visible for everyone" names who may look and not whose it is, and "keep my posts but hide them" speaks of
 * the posts. Only these two, and only where the sentence speaks of the sender's own things.
 */
const WHO_MAY_LOOK = /(?<!\p{L})(visible|public|readable|open|accessible|show\p{L}*|see|sichtbar|(?:ö|oe)ffentlich|lesbar|zeig\p{L}*)((?:\s+\p{L}+){0,3})\s+(?:to|for|f(?:ü|ue)r)\s+(?:everyone|everybody|all|anyone|anybody|others|the world|people|alle|jeden|jedermann|andere)(?!\p{L})/giu;
const THE_THINGS_THEMSELVES = /(?<!(?:and|und|or|oder|plus|&)\s)(?<!\p{L})(?:them|they|they're|sie)(?!\p{L})/giu;
/** "I don't want somebody to look up my name": whoever it is, it is not theirs. */
const ANYBODY_WHO = /(?<!\p{L})((?:dass|that|if|ob|want|wenn|when)\s+)(?:jemand|somebody|someone)(?!\p{L})/giu;
/** "Meinen Namen ..., du darfst ihn nennen": the name. */
const THE_NAME_ITSELF = /(?<=(?<!\p{L})mein\p{L}* (?:\p{L}+ )?namen?(?!\p{L}).*)(?<!\p{L})ihn(?!\p{L})/iu;
function withoutWhatIsNobody(said: string): string {
  const text = said.replace(WHO_MAY_LOOK, '$1$2').replace(ANYBODY_WHO, '$1').replace(THE_NAME_ITSELF, ' ');
  const own = speaksOfOwnThings(text.slice(0, text.search(THE_THINGS_THEMSELVES)));
  const terms = /(?<!\p{L})(?:terms|conditions|rules|bedingungen|regeln)(?!\p{L}).*?(?<!\p{L})(?:them|sie|ihnen)(?!\p{L})/iu.test(text);
  return own || terms ? text.replace(THE_THINGS_THEMSELVES, ' ') : text;
}

const ELSEWHERE_FIRST = /(?<!\p{L})(?:je|j|moi|me|mon|ma|mes|yo|mi|mis|mí|io|mio|mia|miei|mie|eu|meu|minha|meus|minhas|ik|mij|mijn|ja|mnie|mój|moje|moje|я|мене|мої|мій|моє|меня|мои|мой|моё|мое)(?![\p{L}])/iu;

/**
 * Whose wish is it? `consent-target.ts` has the first word and the strictest: what it calls somebody else's
 * stays so. This only adds to it, and never takes anything away.
 */
export function whoseWish(said: string, slots: Pick<IntentSlots, 'targetName' | 'whose'>, sender: string): ConsentTarget {
  const text = withoutWhatIsNobody(said);
  const target = whoseConsent(text, slots.targetName, sender);
  if (target.whose === 'other') return target;
  const named = A_NAME_WANTS.exec(text)?.[1];
  if (named !== undefined && !isKnownWord(normTokens(named)[0] ?? '') && normTokens(named).join(' ') !== normTokens(sender).join(' ')) return { whose: 'other', name: named };
  if (EVERYBODY.test(text) && !/(?<!\p{L})(?:sehen|see|visible|sichtbar|lesen|read)(?!\p{L})/iu.test(text)) return { whose: 'other', name: null };
  if (SOMEBODY_ELSEWHERE.test(text)) return { whose: 'other', name: null };
  // The model saw somebody else in it. Where the member speaks of themselves as well, she asks.
  if (slots.whose === 'other') {
    const ofSelf = normTokens(text).some((w) => FIRST_PERSON.has(w)) || ELSEWHERE_FIRST.test(text);
    return ofSelf ? { whose: 'unclear' } : { whose: 'other', name: null };
  }
  return target;
}

/* ── One post, or everything ──────────────────────────────────────────────── */

const ONE_POST =
  /(?<!\p{L})(?:this|that|the last|my last|only this|just this|only that)\s+(?:one|post|message|photo|picture|image|video|voice|file|link)(?!\p{L})|(?<!\p{L})(?:dies(?:er|en|e|es)|den|der|das|mein(?:en)? letzte[rns]?)\s+(?:hier\s+)?(?:beitrag|post|nachricht|foto|bild|video|datei|link)(?!\p{L})|(?<!\p{L})(?:den|die|das|diesen|diese|dieses) hier(?!\p{L})/iu;
const JUST_THIS =
  /^\P{L}*(?:(?:please|pls|bitte|ok|hey|can you|could you|kannst du|könntest du)[\s,]+)*(?:(?:put|show|publish|release|make|share|stell\p{L}*|zeig\p{L}*|mach\p{L}*|gib|ver(?:ö|oe)ffentlich\p{L}*)\s+)?(?:this|that|das|den|dies|diesen)(?!\p{L})(?!,? (?:was|what|which|i |ich))/iu;
/** Everything of mine, and not one thing. */
const ALL_OF_IT = /(?<!\p{L})(?:everything|all my|from now on|always|alles|alle meine|ab jetzt|immer|(?:my|meine) (?:posts|messages|stuff|beiträge|nachrichten|sachen))(?!\p{L})/iu;
/** Does this point at one post? A wish to publish that does is never asked for as a wish to publish everything. */
export const pointsAtOnePost = (text: string): boolean => !ALL_OF_IT.test(text) && (ONE_POST.test(text) || JUST_THIS.test(text));
/** A wish about a name speaks of a name, or of speaking about somebody. */
export const speaksOfAName = (text: string): boolean =>
  /(?<!\p{L})\p{L}*(?:name|namen|namens|nom|nombre|nome|naam|imię|imienia|nazwisk\p{L}*|ім[’'ʼ]?я|имя|имени)(?!\p{L})|(?<!\p{L})(?:about me|look me up|talk about me|(?:ü|ue)ber mich|mich nachschlagen|sur moi|de mí|sobre m(?:í|im)|su di me|o mnie|про мене|обо мне)(?!\p{L})/iu.test(text);

/** What the model heard, put right by what the words point at. */
export function wishMeant(intent: Intent, text: string): Intent {
  if (MAKES_MORE_PUBLIC.has(intent) && saidAgainst(text)) return 'UNKNOWN';
  if ((intent === 'PUBLISH' || (intent === 'NAME' && !speaksOfAName(text))) && pointsAtOnePost(text)) return 'PUBLISH_ONE';
  return intent === 'NAME' && !speaksOfAName(text) ? 'UNKNOWN' : intent;
}

/**
 * "Don't publish me", "ich stimme den neuen Bedingungen nicht zu": said against it, in so many words. No
 * resolver makes a wish of that. "You don't have to hide my name" is none of these.
 */
const AGAINST: readonly RegExp[] = [
  /^\P{L}*(?:(?:please|pls|hey|no|ok|and|so)[\s,]+)*(?:do not|don'?t|never)\s+(?:ever\s+)?(?:publish|republish|show|release|put|use|make|share|post|unlock|add|restore)(?!\p{L})/iu,
  /(?<!\p{L})i\s+(?:do not|don'?t|never|will not|won'?t|cannot|can'?t)\s+(?:\p{L}+\s+)?(?:want to be|want my|want it|agree|accept|consent)(?!\p{L})/iu,
  /^\P{L}*(?:(?:bitte|hey|nein|ok|und|also)[\s,]+)*(?:ver(?:ö|oe)ffentlich\p{L}*|zeig\p{L}*|gib|stell\p{L}*|benutz\p{L}*|mach\p{L}*|nimm|setz\p{L}*)\s+(?:mich|mein\p{L}*|das|es|nichts)(?:\s+\p{L}+){0,4}\s+(?:nicht|nie|niemals|niemandem|keinem)(?!\p{L})/iu,
  /(?<!\p{L})ich\s+(?:will|m(?:ö|oe)chte|stimme|akzeptiere)(?:\s+\p{L}+){0,4}\s+nicht(?!\p{L})/iu,
];
const MAKES_MORE_PUBLIC: ReadonlySet<Intent> = new Set<Intent>(['PUBLISH', 'PUBLISH_ONE', 'RESTORE', 'TERMS', 'NAME']);
export const saidAgainst = (text: string): boolean => AGAINST.some((r) => r.test(text.replace(/[’`´]/gu, "'")));

/* ── Asked about it, and not for it ───────────────────────────────────────── */

const ASKS_ABOUT =
  /^\P{L}*(?:\p{L}+,\s*)?(?:(?:and|so|und|also|ok|hey|but|aber)[\s,]+)*(?:what|how|why|who|when|which|is|are|does|would|will|what's|was|wie|warum|wieso|wer|wann|welche\p{L}*|wozu|wof(?:ü|ue)r|ist|sind|w(?:ü|ue)rde|wird|ändert|aendert)(?!\p{L})/iu;
const THE_LIST = /(?<!\p{L})(?:(?:release|propose|unlock)\p{L}* (?:my|a|your|the|one's|ones) (?:own )?name|(?:list of )?public names?|names? (?:list|public)|(?:meinen|den|einen|deinen|seinen) namen (?:frei\p{L}*|vorschlag\p{L}*|(?:ö|oe)ffentlich)|(?:ö|oe)ffentliche[rn]? namen?|namensliste)(?!\p{L})/iu;
const THE_TERMS = /(?<!\p{L})(?:(?:new|changed|current|your) (?:terms|conditions)|(?:the )?terms (?:for|of) (?:being )?publish\p{L}*|(?:neuen?|ge(?:ä|ae)nderten|deine|aktuellen) bedingungen|bedingungen f(?:ü|ue)rs? ver(?:ö|oe)ffentlichen)(?!\p{L})/iu;
/** "Of my landlord", "von Spotify": somebody else's. */
const OF_SOMETHING_ELSE = /(?<!\p{L})(?:terms|conditions|bedingungen)\s+(?:of|at|by|from|von|bei|f(?:ü|ue)r|meine[sr]|des|der)\s+(?!(?:being |publish|ver(?:ö|oe)ffentlich|this|the (?:group|archive|stream)|dieser? |der (?:gruppe)))/iu;

/** A question about releasing a name or about the terms. She answers it, and can offer to do it. */
export function askedAbout(text: string): 'name' | 'terms' | null {
  if (!/\?/u.test(text) || !ASKS_ABOUT.test(text) || isSomebodysWords(text)) return null;
  if (THE_LIST.test(text)) return 'name';
  return THE_TERMS.test(text) && !OF_SOMETHING_ELSE.test(text) ? 'terms' : null;
}

/* ── Taking it back, said plainly ─────────────────────────────────────────── */

const tidy = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFC')
    .replace(/[’`´]/gu, "'")
    .replace(/[^\p{L}\p{N}'?]+/gu, ' ')
    .trim();
const POLITE_FIRST = /^(?:(?:please|pls|plz|bitte|ok|okay|hey|hi|so|now|jetzt|well|no|nein|sorry|i changed my mind|ich hab(?:e)? es mir anders überlegt|can you|could you|would you|will you|i want you to|kannst du|könntest du|würdest du|ich möchte dass du|ich will dass du|just|einfach) )+/u;
const POLITE_LAST = /(?: (?:please|pls|plz|bitte|thanks|thank you|danke|now|jetzt|again|wieder|for me|sofort|immediately|at once|right now|now please|today|heute))+$/u;

const MINE = "(?:me|everything(?: of mine| i (?:ever )?(?:wrote|said|posted))?|(?:all )?(?:of )?(?:my|mine)(?: (?:own|old|public|published))?(?: (?:posts?|messages?|stuff|things|words|content|texts?|pictures?|photos?))?|all i (?:ever )?wrote)";
const MEINS = '(?:mich|alles(?: von mir| was ich (?:je )?geschrieben hab(?:e)?)?|(?:alle )?mein(?:e|en|s)?(?: (?:alten|öffentlichen))?(?: (?:beiträge|nachrichten|sachen|worte|inhalte|texte|posts|zeug|bilder|fotos))?)';
const PLACE = '(?:(?:off|from|out of|down from|off of) (?:the|your|that|this) (?:public )?(?:site|website|web ?page|page|web|archive|stream|internet|net)|off|out|down)';
const ORT = '(?:(?:von|aus|runter von) (?:der|dem|deiner|deinem|diesem|dieser) (?:öffentlichen )?(?:website|webseite|seite|archiv|stream|netz|internet))';
const PLAIN = new RegExp(
  `^(?:${[
    'take (?:it|it all|everything|all of it|my words|my posts) back',
    'unpublish(?: me| everything| it all)?',
    `(?:take|remove|get|pull) ${MINE} ${PLACE}(?: again)?`,
    `(?:remove|hide|unpublish|stop publishing|stop showing) ${MINE}(?: ${PLACE})?`,
    'opt(?: me)? out',
    'make (?:me|my (?:posts|messages|stuff|words)|everything) private',
    "i (?:don't|do not|dont|no longer) want to be (?:public|published|on (?:the|your|that) (?:site|website|page|stream))(?: any ?more| any longer)?",
    "(?:don't|do not|dont) publish me any ?more",
    'withdraw(?: me| my consent)?',
    'i withdraw my consent',
    'nimm (?:es|alles|meine (?:worte|beiträge|nachrichten)) zurück',
    `nimm ${MEINS} (?:${ORT}|(?:wieder |da )?(?:raus|heraus|runter|aus dem stream|aus dem archiv))`,
    `(?:${MEINS} ${ORT} (?:nehmen|entfernen)|mich (?:da )?(?:wieder )?rausnehmen)`,
    `(?:versteck|verstecke|verbirg|verberge|entferne|entfern) ${MEINS}(?: ${ORT})?`,
    `${MEINS} (?:wieder )?(?:verstecken|verbergen)`,
    `mach ${MEINS} (?:wieder )?(?:privat|unsichtbar)`,
    'ich (?:will|möchte) (?:nicht mehr|nicht länger) (?:öffentlich sein|veröffentlicht werden|auf (?:der|deiner) (?:website|webseite|seite) (?:sein|stehen))',
    'veröffentliche mich nicht mehr',
    'hör auf mich zu veröffentlichen',
    '(?:ich )?widerrufe? meine zustimmung',
    'melde mich ab',
  ].join('|')})$`,
  'u',
);
const PLAIN_DELETE = new RegExp(
  `^(?:${[
    `(?:delete|erase|destroy|wipe) ${MINE}(?: you have(?: of me| on me)?)?(?: ${PLACE})?(?: for good| forever| completely)?`,
    'delete everything you (?:have|keep|hold) (?:of|on|about) me',
    `(?:lösch|lösche|vernichte) ${MEINS}(?: (?:endgültig|für immer|komplett))?(?: ${ORT})?`,
    '(?:lösch|lösche|vernichte) alles was du von mir hast',
    `${MEINS} (?:endgültig |für immer |komplett )?löschen`,
  ].join('|')})$`,
  'u',
);

const plainForm = (text: string, of: RegExp): boolean => {
  const all = tidy(text);
  // A question is a request here only with "can you" in front of it.
  const said = all.replace(/\s*\?+\s*/gu, ' ').trim();
  const bare = said.replace(POLITE_FIRST, '').replace(POLITE_LAST, '');
  if (all.includes('?') && !/^(?:(?:please|bitte|hey|ok|okay) )*(?:can|could|would|will|kannst|könntest|würdest) (?:you|du) /u.test(said)) return false;
  return of.test(bare) || of.test(said);
};

/** A whole sentence that says nothing but this. One word more and she asks first. */
export const plainlyTakesBack = (text: string): boolean => plainForm(text, PLAIN);
export const plainlyDeletes = (text: string): boolean => plainForm(text, PLAIN_DELETE);

/** Does the message speak of something the sender owns here: posts, a name, a picture? */
export function speaksOfOwnThings(text: string): boolean {
  const words = normTokens(text);
  return words.some((w, i) => MY.has(w) && words.slice(i + 1, i + 4).some(isOwnThing));
}
const MY: ReadonlySet<string> = new Set(normTokens('my mine mein meine meinen meinem meiner meins'));
