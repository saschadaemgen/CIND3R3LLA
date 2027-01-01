/**
 * What she may say about herself: where she runs and what she can do (CCB-S6-024).
 *
 * ── WHAT HAPPENED ───────────────────────────────────────────────────────────
 *
 * A visitor asked her directly whether she runs on a VPS. She answered "Nope. Not a VPS.
 * Just a single machine, all to myself." In that installation the bot's process and its
 * database run on a rented server. A stranger asked where his words are handled and was
 * told something false, with complete confidence, in her own voice.
 *
 * Nothing had told her. No field anywhere held where the bot runs; the question went to
 * free conversation, and the model answered it out of her origin story, which speaks of
 * "silicon I can put my hand on". A history is not a specification, and a character text
 * is not a fact sheet.
 *
 * The same ten minutes: asked whether she can generate pictures, she said no and offered
 * to find some, which she cannot do either; asked what she can do, she said "pretty much
 * anything you throw my way".
 *
 * ── THE RULE THIS FILE IMPLEMENTS ───────────────────────────────────────────
 *
 * A bar that lives only in a prompt is not a bar (D-183). So the three questions are
 * PREDICATES OVER THE TEXT, and the answers are composed by the application from values
 * the operator set and from what is switched on for this bot. The model is not asked.
 * What the predicates miss still reaches free conversation, where the same facts are in
 * the prompt (migration 089) and the output guards below catch the two shapes observed.
 *
 * PURE. No settings service, no database, no clock: everything arrives as an argument, so
 * the whole of it runs in a harness with nothing else.
 */

import { declaredCoins } from '../plugins/crypto-prices/meaning.js';

/** The three things the operator may state about where she runs. Each may be empty. */
export interface RunFacts {
  /** Where the bot's own process and database run. */
  bot: string;
  /** Where the language model runs. */
  model: string;
  /** Whatever the operator wants said about the hardware. */
  hardware: string;
}

export const NO_RUN_FACTS: RunFacts = { bot: '', model: '', hardware: '' };

/**
 * The same facts while a model of somebody else words her answers (CCB-S6-066). What the operator
 * wrote about the model and the hardware is about his own, and would be untrue now.
 *
 * NOT "ON COMPUTERS IN THE UNITED STATES" (CCB-S6-073). Anthropic states less than that, and the card in the
 * panel says what (`claude/catalog.ts`): the company is there, the text is stored there, and it is processed
 * wherever Anthropic has computers. She made the short form of it, so the whole of it stands here.
 */
export function withOutsideModel(facts: RunFacts, lang: string): RunFacts {
  return lang.toLowerCase().startsWith('de')
    ? { bot: facts.bot, model: 'bei Anthropic, einer Firma in den USA, und nicht auf eigener Hardware; gespeichert wird in den USA, verarbeitet überall dort, wo Anthropic Rechner hat', hardware: 'für das Sprachmodell die Rechner von Anthropic' }
    : { bot: facts.bot, model: 'at Anthropic, a company in the United States, and not on hardware of our own; text is stored in the United States and processed wherever Anthropic has computers', hardware: "for the language model, Anthropic's computers" };
}

export function hasAnyRunFact(facts: RunFacts): boolean {
  return facts.bot.trim() !== '' || facts.model.trim() !== '' || facts.hardware.trim() !== '';
}

/* ── Where she runs ───────────────────────────────────────────────────────── */

/**
 * A word that names what a program runs on. Deliberately nouns of PLACE and MACHINE only:
 * "model" is not here, because which model she runs on is a different question with its
 * own rule, and "local" alone is not here, because "a local restaurant" is not about her.
 */
const RUN_NOUN =
  '(?:vps|v-?server|servers?|cloud|data\\s?cent(?:er|re)s?|rechenzentrum|hardware|gpus?|' +
  'graphics\\s+cards?|grafikkarten?|cpus?|processors?|prozessor(?:en)?|v?ram|machines?|' +
  'maschine|rechner|computers?|pc|laptop|rack|rig|box|specs?|bare\\s+metal|' +
  'operating\\s+system|betriebssystem|os|host(?:ing|er)?)';

/**
 * Words between "you" and the machine that make it a question about machines in general
 * (CCB-S6-041): "your favourite GPU", "do you have a tip for a laptop".
 */
const NOT_HERS =
  '(?:opinions?|views?|favou?rites?|advice|recommend\\p{L}*|takes?|thoughts?|ideas?|tips?|info\\p{L}*|experiences?|preferred|preferences?|suggest\\p{L}*|knowledge|' +
  'on|about|of|for|with|to|meinung\\p{L}*|lieblings\\p{L}*|empfehl\\p{L}*|tipps?|ansicht|erfahrung\\p{L}*|ahnung|zu|über|ueber|von|mit|für|fuer|zum|zur)';
const OWN_WORDS = `(?:(?!${NOT_HERS}\\b)\\p{L}+\\s+)`;

/** Second person owning the thing: "your GPU", "deine Hardware". */
const OWNED = new RegExp(
  `\\b(?:your|ur|deine?[mnrs]?|eure?[mnrs]?)\\s+${OWN_WORDS}{0,2}${RUN_NOUN}\\b(?!\\s+(?:recommend|tip|advice|empfehlung))`,
  'iu',
);

/** "what GPU do you have", "which hardware are you running on", "welche GPU hast du". */
const WHAT_SHE_HAS = new RegExp(
  // The verb is part of it (CCB-S6-041): "what CPU would you recommend" is not about her.
  `\\b${RUN_NOUN}\\b.{0,20}\\b(?:(?:do|did|are|have|were)\\s+(?:you|u)\\s+(?:(?:actually|really|currently|even|now|still)\\s+)?(?:have|had|got|use|using|run|running|own|on|in|sit|sitting|live|living|hosted|made)\\b(?!\\s+in\\s+mind)|(?:do|are)\\s+(?:you|u)\\s*[?!.]*$|(?:hast|nutzt|benutzt|verwendest|bist|l(?:ä|ae)ufst)\\s+du\\b(?!\\s+(?:im\\s+sinn|empfohlen|schon\\s+geh(?:ö|oe)rt)))`,
  'iu',
);

/** Words that may stand in between without naming something else that runs there. */
const SMALL =
  '(?:(?:still|really|actually|currently|just|even|now|only|all|up|there|here|always|also|noch|gerade|wirklich|eigentlich|denn|etwa|nur|jetzt|hier|da|doch|auch|immer)\\s+){0,3}';

/** "are you on a VPS", "do you run in the cloud", "läufst du auf einem Server". */
const SHE_IS_ON = new RegExp(
  `\\b(?:(?:are|were)\\s+(?:you|u)\\s+${SMALL}(?:(?:running|hosted|living|sitting|stored|kept|based|installed|located)\\s+)?|do\\s+(?:you|u)\\s+${SMALL}(?:run|live|sit|exist|reside|stay|sleep)\\s+|(?:bist|l(?:ä|ae)ufst|wohnst|lebst|sitzt)\\s+du\\s+${SMALL})${SMALL}(?:on|in|at|auf|bei)\\s+(?:\\p{L}+(?:'s)?\\s+){0,6}${RUN_NOUN}\\b`,
  'iu',
);

/** "I bet you sit on some huge graphics card", "du läufst doch auf einem Server". */
const SHE_SITS_ON = new RegExp(
  `\\b(?:(?:you|u)\\s+${SMALL}(?:sit|run|live|work|think|stay|exist|reside|are\\s+(?:sitting|running|living|hosted))|du\\s+(?:sitzt|l(?:ä|ae)ufst|wohnst|lebst))\\s+${SMALL}(?:on|in|at|under|auf|bei|unter)\\b.{0,40}\\b${RUN_NOUN}\\b`,
  'iu',
);

/** "do you have a GPU", "hast du eine Grafikkarte". */
const SHE_HAS = new RegExp(
  // "Do you need a GPU for gaming" is about anybody; "do you need a GPU?" is about her.
  `\\b(?:(?:do|did)\\s+(?:you|u)\\s+(?:have|use|own)|(?:have\\s+you\\s+got)|(?:hast|nutzt|benutzt)\\s+du)\\s+${OWN_WORDS}{0,4}${RUN_NOUN}\\b(?!\\s+(?:recommend|tip|advice|in\\s+mind|empfehlung))` +
    `|\\b(?:do\\s+(?:you|u)\\s+need|brauchst\\s+du)\\s+${OWN_WORDS}{0,3}${RUN_NOUN}\\s*[?!.]*$`,
  'iu',
);

/** "where do you run", "where are you hosted", "what are you running on", "wo läufst du". */
const WHERE_SHE_RUNS = new RegExp(
  '\\bwhere\\b.{0,12}\\b(?:are|do|does)\\s+(?:you|u)\\b.{0,12}\\b(?:run|running|hosted|host|located|deployed)\\b' +
    '|\\bwhat\\b.{0,8}\\b(?:are|do)\\s+(?:you|u)\\b.{0,8}\\b(?:run|running|hosted)\\s+on\\b' +
    '|\\b(?:are|do)\\s+(?:you|u)\\b.{0,12}\\b(?:self-?hosted|cloud-?hosted|run(?:ning)?\\s+locally|hosted\\s+locally)\\b' +
    '|\\bwo\\s+l(?:ä|ae)ufst\\s+du\\b' +
    // "Wo bist du zur Schule gegangen?" is not about a server (CCB-S6-052): nothing may follow.
    '|\\bwo\\s+bist\\s+du\\b(?=\\s*(?:(?:denn|eigentlich|gerade|jetzt|genau|überhaupt|ueberhaupt|zu\\s?hause)\\s*)*[?!.]*$)' +
    '|\\bwo\\s+(?:bist|wirst)\\s+du\\b.{0,16}\\b(?:gehostet|betrieben|installiert)\\b' +
    '|\\b(?:worauf|auf\\s+was)\\s+l(?:ä|ae)ufst\\s+du\\b' +
    '|\\bl(?:ä|ae)ufst\\s+du\\s+lokal\\b',
  'iu',
);

/**
 * Does this message ask HER where she runs or what she runs on?
 *
 * Every shape ties the machine to the second person. "Can you recommend a GPU?" names a
 * GPU and says "you" and is not about her, which is why this is five shapes rather than
 * two word lists that happen to appear in the same sentence.
 */
export function asksWhereSheRuns(text: string): boolean {
  const t = text.trim();
  if (t.length === 0 || t.length > 200) return false;
  return (
    OWNED.test(t) ||
    WHAT_SHE_HAS.test(t) ||
    SHE_IS_ON.test(t) ||
    SHE_HAS.test(t) ||
    SHE_SITS_ON.test(t) ||
    WHERE_SHE_RUNS.test(t)
  );
}

/** Words a short follow-up may consist of: a place, a machine, or an operating system. */
const FOLLOW_UP_NOUN = new RegExp(
  `\\b(?:${RUN_NOUN}|mac\\s?os|osx|linux|windows|ubuntu|debian|docker|container|` +
    'kubernetes|aws|azure|hetzner|nvidia|amd|intel|rtx\\s?\\d*|apple\\s+silicon|' +
    'raspberry\\s+pi|local(?:ly)?|lokal|rented|gemietet|at\\s+home|zuhause)\\b',
  'iu',
);

/** How many words a follow-up may have. "Is it a VPS?" is four; "So is it a Linux box then?" is seven. */
const FOLLOW_UP_MAX_WORDS = 7;

/**
 * "What about AMD?" opens a subject of its own (CCB-S6-041): said about a processor, it was
 * answered with the text about where she runs.
 */
const OTHER_SUBJECT = /^(?:(?:and|so|ok|okay|und|also)\s+)?(?:what\s+about|how\s+about|was\s+ist\s+mit|wie\s+(?:w(?:ä|ae)re|steht)\s+(?:es\s+mit)?)(?![\p{L}\p{N}])/iu;

/** Does this take up a new subject beside the one spoken of: "what about X?" */
export const takesUpAnother = (text: string): boolean => OTHER_SUBJECT.test(text.trim());

/** What a program is hosted on, as opposed to what anybody can buy. */
const HOST_NOUN =
  /\b(?:vps|v-?server|servers?|cloud|data\s?cent(?:er|re)s?|rechenzentrum|self-?hosted|hosted|rented|gemietet|bare\s+metal|docker|kubernetes)\b/iu;
/** Does an "is it ..." question name something only a program would run on? */
export const namesAHost = (text: string): boolean => HOST_NOUN.test(text);

/** A bare fragment: "MacOS?", "A rented one?". */
const FRAGMENT_MAX_WORDS = 3;

/** "Is it ...", "So is that ...", "Ist das ...": a question about the thing just spoken of. */
const IS_IT =
  /^(?:(?:so|and|but|also|then|und|aber|also|dann)\s+)?(?:is|was|isn'?t|are|ist|war|sind)\s+(?:it|that|this|she|es|das|sie)(?![\p{L}\p{N}])/iu;

/**
 * Is this a follow-up to something she just said about where she runs?
 *
 * WEAK ON PURPOSE, AND NEVER SUFFICIENT ALONE. "Is it a VPS?" and "MacOS?" name no
 * subject, so nothing in the text says they are about her. The caller supplies that, and
 * asks for more the less the text carries: an "is it ..." question counts when she was
 * addressed or the topic is live; a bare fragment counts only as a direct reply to one of
 * THE MESSAGE IN WHICH SHE SAID IT, or while that topic is still live (CCB-S6-041: a reply to
 * any message of hers used to count, and "What about AMD?" under an answer about processors was
 * told where she runs). Without that context "Linux?" is somebody else's conversation.
 *
 * This is the half of the production defect that was about reading a follow-up "in the
 * light of what was just said": "MacOS?" came straight after "Is it a VPS?", and was sent
 * to the document search, which matched it against a protocol analysis on three letters.
 */
export function followUpShape(text: string): 'is-it' | 'fragment' | null {
  const t = text.trim();
  if (t.length === 0 || t.length > 80) return null;
  const words = t.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  if (words.length === 0 || words.length > FOLLOW_UP_MAX_WORDS) return null;
  if (!FOLLOW_UP_NOUN.test(t) || OTHER_SUBJECT.test(t)) return null;
  if (IS_IT.test(t)) return 'is-it';
  return words.length <= FRAGMENT_MAX_WORDS ? 'fragment' : null;
}

/* ── What she can do ──────────────────────────────────────────────────────── */

const WHAT_CAN_SHE_DO = new RegExp(
  '\\bwhat\\s+(?:else\\s+)?(?:can|could)\\s+(?:you|u)\\s+(?:actually\\s+|really\\s+|even\\s+)?(?:do|help\\s+(?:me\\s+)?with)\\b' +
    '|\\bwhat\\s+(?:are|r)\\s+(?:you|u)\\s+(?:able\\s+to\\s+do|capable\\s+of|good\\s+(?:at|for)|for)\\b' +
    '|\\bwhat\\s+(?:are|r)\\s+(?:your|ur)\\s+(?:abilities|capabilities|features|skills|functions)\\b' +
    '|\\bwhat\\s+do\\s+(?:you|u)\\s+do\\b' +
    '|\\bwhat\\s+is\\s+it\\s+(?:you|u)\\s+(?:can\\s+)?do\\b' +
    '|\\bwas\\s+kannst\\s+du\\b' +
    '|\\bwas\\s+(?:sind|waeren|wären)\\s+deine\\s+(?:f(?:ä|ae)higkeiten|funktionen)\\b' +
    '|\\bwas\\s+machst\\s+du\\s+(?:hier|so|eigentlich)\\b' +
    '|\\bwobei\\s+kannst\\s+du\\s+(?:mir\\s+)?helfen\\b',
  'iu',
);

/** "What can you do?" in the forms members actually type. Short, and about her. */
export function asksWhatSheCanDo(text: string): boolean {
  const t = text.trim();
  if (t.length === 0 || t.length > 120) return false;
  return WHAT_CAN_SHE_DO.test(t);
}

/**
 * What is switched on for THIS bot, as the engine found it. Every field is a fact the
 * application holds: a plugin enabled for the bot, a library with something in it, a
 * model that is reachable.
 */
export interface Features {
  /** A model words her replies, so she can hold a conversation at all. */
  conversation: boolean;
  /** The knowledge base is on for this bot AND holds at least one document. */
  documents: boolean;
  webSearch: boolean;
  prices: boolean;
  /** The music plugin is on for this bot AND the library holds at least one track. */
  music: boolean;
  /** The count of what the group made public (`/search`). */
  archiveSearch: boolean;
  publishing: boolean;
}

export const NO_FEATURES: Features = {
  conversation: false,
  documents: false,
  webSearch: false,
  prices: false,
  music: false,
  archiveSearch: false,
  publishing: false,
};

type Lang = 'en' | 'de';
const langOf = (lang: string): Lang => (lang === 'de' ? 'de' : 'en');

/**
 * The order she lists them in, and the words. A Record over the feature names, so a
 * feature added to {@link Features} without a phrase here does not compile.
 */
const ABILITY_PHRASE: Record<keyof Features, Record<Lang, string>> = {
  conversation: { en: 'talk with you', de: 'mit dir reden' },
  documents: {
    en: 'answer from the documents my operator gave me',
    de: 'aus den Dokumenten antworten, die mein Betreiber mir gegeben hat',
  },
  webSearch: { en: 'look things up on the web', de: 'im Netz nachschlagen' },
  prices: { en: 'tell you current coin prices', de: 'dir aktuelle Coin-Kurse nennen' },
  music: { en: 'play music from my library', de: 'Musik aus meiner Sammlung spielen' },
  archiveSearch: {
    en: 'count what this group has made public on a subject',
    de: 'zählen, was diese Gruppe zu einem Thema veröffentlicht hat',
  },
  publishing: {
    en: 'publish your posts when you ask me to, and take them back again',
    de: 'deine Beiträge veröffentlichen, wenn du mich darum bittest, und sie wieder zurücknehmen',
  },
};

const ABILITY_ORDER: readonly (keyof Features)[] = [
  'conversation',
  'documents',
  'webSearch',
  'prices',
  'music',
  'archiveSearch',
  'publishing',
];

/** What she can do here, one phrase per thing that is on, in a fixed order. */
export function abilityPhrases(features: Features, lang: string): string[] {
  const l = langOf(lang);
  return ABILITY_ORDER.filter((key) => features[key]).map((key) => ABILITY_PHRASE[key][l]);
}

/** "a, b and c" / "a, b und c" (or "or"). One item is returned as it is; none is an empty string. */
export function joinList(
  items: readonly string[],
  lang: string,
  conjunction: 'and' | 'or' = 'and',
): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0] as string;
  const de = langOf(lang) === 'de';
  const and = conjunction === 'or' ? (de ? 'oder' : 'or') : de ? 'und' : 'and';
  return `${items.slice(0, -1).join(', ')} ${and} ${items[items.length - 1] as string}`;
}

/* ── What she can NOT do, whatever is switched on ─────────────────────────── */

/**
 * Abilities no configuration gives her. Not a list of everything she lacks, which has no
 * end; these are the ones a member plausibly asks an AI character for, and the first is
 * the one she offered in production.
 */
export type LackedAbility = 'pictures' | 'seeing' | 'video' | 'reminders' | 'messaging';

interface LackedSpec {
  /** A member asking for it. */
  ask: RegExp;
  /** Her offering it, in the first person. */
  offer: RegExp;
  /**
   * Her offering it WITHOUT naming it: "I can help you find one online". Counted only in a
   * reply that names the thing somewhere, because "I can find some" in a reply about songs
   * is an offer she can keep.
   */
  offerByPronoun?: RegExp;
  /** The thing named, for the test above. */
  names?: RegExp;
  /** What it is called in the "no" she gives. */
  name: Record<Lang, string>;
}

const PICTURE = '(?:pictures?|pics?|images?|photos?|photographs?|drawings?|artworks?|illustrations?|memes?|gifs?|wallpapers?|bilder?|bild|fotos?|zeichnung(?:en)?)';
const MAKE = '(?:generate|create|make|draw|paint|produce|render|design|sketch|find|search\\s+for|look\\s+for|send|show|fetch|get|bring|share|post|erstellen?|erzeugen?|generieren?|malen?|zeichnen?|finden?|suchen?|schicken?|senden?|zeigen?)';
const FIRST_PERSON_OFFER = "(?:\\bi\\s+(?:can|could|will|would|might)\\b|\\bi'(?:ll|d)\\b|\\blet\\s+me\\b|\\bshall\\s+i\\b|\\bwant\\s+me\\s+to\\b|\\bich\\s+(?:kann|koennte|könnte|werde)\\b|\\bsoll\\s+ich\\b)";
/** What a member sends and she cannot look at (CCB-S6-041): asked three times, she said "Nope. Not happening." */
const SEEN = `(?:${PICTURE}|screenshots?|selfies?)`;
const LOOK_AT = '(?:read|see|view|look\\s+at|analy[sz]e|describe|recogni[sz]e|understand|interpret|identify|scan|watch|lesen|liest|sehen|siehst|ansehen|anschauen|anschaust|erkennen|erkennst|beschreiben|beschreibst|analysieren|verstehen|auswerten)';
const NEGATED = "(?:\\b(?:can(?:no|')t|cannot|can\\s+not|could\\s?n[o']t|won'?t|will\\s+not|not\\s+able|unable|kann\\s+(?:das\\s+)?(?:nicht|keine)|nicht\\s+in\\s+der\\s+lage)\\b)";

const NEGATED_RE = new RegExp(NEGATED, 'iu');

const LACKED: Record<LackedAbility, LackedSpec> = {
  pictures: {
    ask: new RegExp(`\\b${MAKE}\\b.{0,30}\\b${PICTURE}\\b|\\b${PICTURE}\\b.{0,20}\\b${MAKE}\\b`, 'iu'),
    offer: new RegExp(`${FIRST_PERSON_OFFER}.{0,40}\\b${MAKE}\\b.{0,40}\\b${PICTURE}\\b`, 'iu'),
    // A PRONOUN, so it must stand where a noun phrase ends: "find one online", "find some
    // for you", "find ones that fit". "Look up some castles" has a noun after it and is
    // an offer of a web lookup, which she can keep.
    offerByPronoun: new RegExp(
      `${FIRST_PERSON_OFFER}.{0,40}\\b${MAKE}\\b\\s+(?:you\\s+|dir\\s+)?(?:one|ones|some|a\\s+few|eins|welche|ein\\s+paar)\\b` +
        '(?=\\s*(?:[.,!?]|$|online\\b|for\\s+you\\b|that\\b|if\\b|instead\\b|too\\b|im\\s+netz\\b|f(?:ü|ue)r\\s+dich\\b|die\\b|wenn\\b))',
      'iu',
    ),
    names: new RegExp(`\\b${PICTURE}\\b`, 'iu'),
    name: {
      en: 'making, finding or sending pictures',
      de: 'Bilder erstellen, suchen oder schicken',
    },
  },
  seeing: {
    ask: new RegExp(`\\b${LOOK_AT}\\b.{0,30}\\b${SEEN}\\b|\\b${SEEN}\\b.{0,20}\\b${LOOK_AT}\\b`, 'iu'),
    offer: new RegExp(`${FIRST_PERSON_OFFER}.{0,30}\\b${LOOK_AT}\\b.{0,30}\\b${SEEN}\\b`, 'iu'),
    name: { en: 'looking at pictures or reading what is in them', de: 'Bilder ansehen oder lesen, was darauf steht' },
  },
  video: {
    ask: /\b(?:generate|create|make|produce|render|erstellen?|erzeugen?|generieren?)\b.{0,30}\b(?:videos?|clips?|animations?|films?|movies?)\b/iu,
    offer: new RegExp(`${FIRST_PERSON_OFFER}.{0,40}\\b(?:generate|create|make|produce|render)\\b.{0,40}\\b(?:videos?|clips?|animations?)\\b`, 'iu'),
    name: { en: 'making videos', de: 'Videos erstellen' },
  },
  reminders: {
    ask: /\b(?:remind\s+me|set\s+(?:a\s+|an\s+)?(?:reminder|alarm|timer)|wake\s+me|erinner(?:e|st)?\s+mich|weck(?:e|st)?\s+mich|mich\s+(?:\S+\s+){0,6}?(?:wecken|erinnern)|stell(?:e|st)?\s+(?:mir\s+)?(?:einen\s+)?(?:wecker|timer))\b/iu,
    offer: new RegExp(`${FIRST_PERSON_OFFER}.{0,40}\\b(?:remind\\s+you|set\\s+(?:a\\s+|an\\s+)?(?:reminder|alarm|timer))\\b`, 'iu'),
    name: { en: 'setting reminders or timers', de: 'Erinnerungen oder Timer stellen' },
  },
  // EMAIL, SMS AND PHONE CALLS ONLY. Not "messages outside this group": she does open a
  // direct chat with a member during an approval, so that would be a false "cannot". And
  // the call shapes name a phone, because "can you call me Sascha?" is not a phone call.
  messaging: {
    ask: /\b(?:send|write|schick(?:e|st)?|schreib(?:e|st)?)\b.{0,30}\b(?:e-?mails?|sms|text\s+messages?)\b|\b(?:phone|ring)\s+(?:me|him|her|them|someone|somebody)\b|\bgive\s+(?:me|him|her|them)\s+a\s+(?:call|ring)\b|\bcall\s+(?:my|his|her|their|the|this|that)\s+(?:phone|number|mobile|cell)\b|\bruf(?:e|st)?\s+(?:mich|ihn|sie|uns)\s+an\b/iu,
    offer: new RegExp(`${FIRST_PERSON_OFFER}.{0,40}\\b(?:send|write)\\b.{0,30}\\b(?:e-?mails?|sms|text\\s+messages?)\\b`, 'iu'),
    name: {
      en: 'sending email or SMS, or phoning anyone',
      de: 'E-Mails oder SMS schicken oder jemanden anrufen',
    },
  },
};

const LACKED_ORDER: readonly LackedAbility[] = ['pictures', 'seeing', 'video', 'reminders', 'messaging'];

/** A question to HER about doing something: "can you ...", "are you able to ...", "kannst du ...". */
const CAN_SHE =
  /\b(?:(?:can|could|will|would|do)\s+(?:you|u)|are\s+(?:you|u)\s+able\s+to|(?:kannst|k(?:ö|oe)nntest|w(?:ü|ue)rdest)\s+du)\b/iu;

/** An imperative: the message opens with the verb, with or without a "please". */
const OPENS_WITH_A_REQUEST = new RegExp(
  `^\\s*(?:please\\s+|pls\\s+|bitte\\s+)?(?:${MAKE}|read|describe|analy[sz]e|look\\s+at|beschreib\\p{L}*|lies|remind|set|send|write|phone|ring|erinner\\p{L}*|stell\\p{L}*|schick\\p{L}*|schreib\\p{L}*|ruf\\p{L}*)(?![\\p{L}\\p{N}])`,
  'iu',
);

/**
 * Is she being asked whether she can do something nobody can switch on?
 *
 * "Can you generate pictures?" is. "Generate me a picture" addressed to her is too, and so
 * is "draw me a cat": an imperative needs no "can you". The caller has already decided the
 * message is for her, so this only has to recognise the ability.
 */
export function asksForLackedAbility(text: string): LackedAbility | null {
  const t = text.trim();
  if (t.length === 0 || t.length > 160) return null;
  for (const ability of LACKED_ORDER) {
    if (!LACKED[ability].ask.test(t)) continue;
    // "Do you like pictures?" asks nothing of her; the making verb is what makes it a
    // request, and every `ask` shape above carries one. A question form or an opening
    // verb is the remaining test that it is a request rather than a remark.
    if (CAN_SHE.test(t) || OPENS_WITH_A_REQUEST.test(t)) return ability;
  }
  return null;
}

export function lackedAbilityName(ability: LackedAbility, lang: string): string {
  return LACKED[ability].name[langOf(lang)];
}

/** Every lacked ability by name, for the sentence in the prompt. */
export function lackedAbilityNames(lang: string): string[] {
  return LACKED_ORDER.map((a) => LACKED[a].name[langOf(lang)]);
}

/** Sentence splitting for the output guards. Keeps the terminator with its sentence. */
function sentences(text: string): string[] {
  return text.match(/[^.!?\n]+(?:[.!?]+|\n+|$)/g)?.filter((s) => s.trim() !== '') ?? [];
}

/**
 * Remove a sentence in which she OFFERS an ability she does not have.
 *
 * The mirror of `stripInventedRefusals`, which removes a refusal of something she can do.
 * D-232 booked this half and did not build it; production then showed it: "I can't
 * generate pictures, but I can help you find ones that fit exactly what you're after."
 *
 * The clause is cut at the "but" when the sentence carries an honest half in front of it,
 * so the member keeps the true "I can't generate pictures" and loses only the invention.
 * A sentence that says she CANNOT do it is never touched: that is the truth.
 */
export function stripFalseOffers(text: string): {
  text: string;
  removed: { ability: LackedAbility; sentence: string }[];
} {
  const removed: { ability: LackedAbility; sentence: string }[] = [];
  const kept: string[] = [];
  for (const sentence of sentences(text)) {
    // Judge each clause on its own, so an honest "I can't ..." in front of a "but" survives.
    const clauses = sentence.split(/(?<=[,;])\s*(?=(?:but|though|however|aber|doch)\b)/iu);
    const survivors: string[] = [];
    for (const clause of clauses) {
      const ability = LACKED_ORDER.find((a) => {
        if (NEGATED_RE.test(clause)) return false;
        if (LACKED[a].offer.test(clause)) return true;
        const spec = LACKED[a];
        // "I can't share pictures. However, I can help you find one online." The second
        // sentence names nothing, and the reply as a whole says what "one" is.
        return (
          spec.offerByPronoun !== undefined &&
          spec.names !== undefined &&
          spec.offerByPronoun.test(clause) &&
          spec.names.test(text)
        );
      });
      if (ability === undefined) {
        survivors.push(clause);
      } else {
        removed.push({ ability, sentence: clause.trim() });
      }
    }
    if (survivors.length === clauses.length) {
      kept.push(sentence);
      continue;
    }
    let rest = survivors.join(' ').trim().replace(/[,;]\s*$/u, '');
    if (rest === '') continue;
    if (!/[.!?]$/u.test(rest)) rest += '.';
    kept.push(`${rest} `);
  }
  if (removed.length === 0) return { text, removed };
  return { text: kept.join('').replace(/[ \t]+\n/g, '\n').trim(), removed };
}

/* ── Waving a question away ───────────────────────────────────────────────── */

/**
 * "That's the only thing I need to know": a sentence that declines to answer by declaring
 * the question unnecessary. Observed in production, in reply to a member asking which
 * model is best to use. The briefing's rule: a question is answered or looked up, not
 * waved away.
 *
 * NARROW ON PURPOSE. It matches the dismissal itself and nothing about tone: she may be
 * dry, short or rude within her dials, and "I do not know" is an honest answer this
 * never touches.
 */
const BRUSH_OFF =
  /\b(?:(?:that(?:'s|\s+is)|it(?:'s|\s+is)|this\s+is)\s+(?:all|the\s+only\s+thing|everything)\s+(?:i|you|we|anyone|anybody)\s+(?:need|needs|have|has)\s+to\s+know|(?:all|the\s+only\s+thing)\s+(?:i|you|anyone)\s+need(?:s)?\s+to\s+know|(?:you\s+)?(?:do\s+not|don'?t)\s+need\s+to\s+know\s+(?:that|more|anything\s+else)|(?:that(?:'s|\s+is)\s+)?none\s+of\s+your\s+(?:business|concern)|mehr\s+(?:muss|musst|brauch(?:e|st)?)\s+(?:ich|du)\s+nicht\s+(?:zu\s+)?wissen|das\s+geht\s+dich\s+nichts\s+an|make\s+me\s+(?:earn|want|care)(?:\s+(?:it|to))?|i(?:'|\u2019)?m\s+not\s+biting|you\s+want\s+(?:a\s+response|an\s+answer)|earn\s+(?:it|your\s+answer)|(?:keep|just)\s+saying\s+['"\u2018\u201c]?(?:no|nope)|too\s+exhausted\s+to\s+argue|verdien(?:e|\s+es)?\s+(?:dir|es\s+dir)|sag(?:e)?\s+einfach\s+weiter\s+nein)\b/iu;

export function brushesOff(text: string): boolean {
  return BRUSH_OFF.test(text);
}

/** Remove the dismissing sentences. What is left may be empty; the caller decides then. */
export function stripBrushOffs(text: string): { text: string; removed: string[] } {
  const removed: string[] = [];
  const kept: string[] = [];
  for (const sentence of sentences(text)) {
    if (BRUSH_OFF.test(sentence)) removed.push(sentence.trim());
    else kept.push(sentence);
  }
  if (removed.length === 0) return { text, removed };
  return { text: kept.join('').trim(), removed };
}

/* ── Weather ──────────────────────────────────────────────────────────────── */

const WEATHER =
  /\b(?:weather|forecast|temperature\s+(?:in|at|outside|today|tomorrow)|is\s+it\s+(?:raining|snowing|sunny|cold|hot|warm)\b.{0,20}\b(?:in|at|outside|today)|will\s+it\s+(?:rain|snow)|wetter|wettervorhersage|regnet\s+es|schneit\s+es)\b/iu;

const ASKS_A_PRICE = /\b(?:how\s+much\s+(?:is|are)|wie\s*viel\s+(?:ist|sind)|price|cost|costs|kostet|kosten|preis|kurs)\b|\b(?:weather|wetter)\s+(?:is\s+)?(?:worth|wert)\b/iu;

/** Said without a question mark, it has to open like a question or a request (CCB-S6-052). */
const WANTS_THE_WEATHER =
  /^(?:(?:hey|hi|ok|okay|so|and|und|also|please|bitte)[\s,]+)*(?:(?:the\s+)?(?:weather|forecast)|(?:das\s+)?wetter(?:vorhersage|bericht)?|what|how|is|will|does|wie|was|wird|ist|regnet|schneit|tell|give|show|check|get|sag|gib|zeig|schau|nenn)(?![\p{L}\p{N}])/iu;
/** "The weather here is awful", "it has been raining for three days": nobody asked anything. */
const TELLS_OF_THE_WEATHER = /^(?:the\s+|das\s+)?(?:weather|wetter)\s+(?:\p{L}+\s+){0,2}?(?:is|was|has|sucks|seems|looks|ist|war|wird|macht|spielt|nervt|hat)(?![\p{L}\p{N}])/iu;

/**
 * A question about the weather. She has no weather feature, and production sent one to
 * the price lookup three times: "Weather in every country" has the shape of a currency
 * conversion, a word, "in", a word.
 */
export function asksAboutWeather(text: string): boolean {
  const t = text.trim();
  if (t.length === 0 || t.length > 160) return false;
  // "What is the price of WEATHER?" and "$WEATHER" ask about a coin by that name
  // (CCB-S6-026). Whether there is one is for the price lookup to say, and it asks first.
  if (ASKS_A_PRICE.test(t) || declaredCoins(t).length > 0) return false;
  // "How is the weather where you are?" is a question to her and not one for the web (CCB-S6-073).
  if (/(?<!\p{L})(?:where (?:you|u) (?:are|live|sit|run)|at your (?:place|end|side)|in your (?:world|server|head|cloud)|bei dir|wo du (?:bist|wohnst|läufst|laeufst|sitzt))(?!\p{L})/iu.test(t)) return false;
  return WEATHER.test(t) && (/[?？]/u.test(t) || (WANTS_THE_WEATHER.test(t) && !TELLS_OF_THE_WEATHER.test(t)));
}

/* ── Composing the answers ────────────────────────────────────────────────── */

const RUN_COPY: Record<Lang, {
  bot: string;
  model: string;
  modelNamed: string;
  modelNameOnly: string;
  hardware: string;
  missing: Record<keyof RunFacts, string>;
  notTold: string;
}> = {
  en: {
    bot: 'The bot itself: {value}',
    model: 'The language model: {value}',
    modelNamed: 'The language model, {name}: {value}',
    modelNameOnly: 'The language model is {name}.',
    hardware: 'The hardware: {value}',
    missing: {
      bot: 'where the bot itself runs',
      model: 'where the language model runs',
      hardware: 'what hardware it is',
    },
    notTold: 'My operator has not told me {missing}, so I will not guess.',
  },
  de: {
    bot: 'Der Bot selbst: {value}',
    model: 'Das Sprachmodell: {value}',
    modelNamed: 'Das Sprachmodell, {name}: {value}',
    modelNameOnly: 'Das Sprachmodell ist {name}.',
    hardware: 'Die Hardware: {value}',
    missing: {
      bot: 'wo der Bot selbst läuft',
      model: 'wo das Sprachmodell läuft',
      hardware: 'welche Hardware es ist',
    },
    notTold: 'Mein Betreiber hat mir nicht gesagt, {missing}, also rate ich nicht.',
  },
};

/**
 * The lines of facts under the opening sentence, and whether any fact was set at all.
 *
 * The operator's words are printed EXACTLY as he typed them. Nothing here rephrases a
 * value, joins two of them into a sentence, or fills a gap: an unset field is named as
 * not told, which is the briefing's second rule, and that is why the three fields are
 * three lines rather than one paragraph.
 */
export function runFactLines(
  facts: RunFacts,
  modelName: string | null,
  lang: string,
): { lines: string[]; anySet: boolean } {
  const copy = RUN_COPY[langOf(lang)];
  const bot = facts.bot.trim();
  const model = facts.model.trim();
  const hardware = facts.hardware.trim();
  const name = (modelName ?? '').trim();
  const anySet = bot !== '' || model !== '' || hardware !== '';
  const lines: string[] = [];
  const missing: string[] = [];

  if (bot !== '') lines.push(copy.bot.replace('{value}', bot));
  else missing.push(copy.missing.bot);

  if (model !== '') {
    lines.push(
      name !== ''
        ? copy.modelNamed.replace('{name}', name).replace('{value}', model)
        : copy.model.replace('{value}', model),
    );
  } else {
    // The model's NAME is a fact the application holds whether or not the operator said
    // where it runs, so it is stated; where it runs is still named as not told.
    if (name !== '' && anySet) lines.push(copy.modelNameOnly.replace('{name}', name));
    missing.push(copy.missing.model);
  }

  if (hardware !== '') lines.push(copy.hardware.replace('{value}', hardware));
  else missing.push(copy.missing.hardware);

  if (anySet && missing.length > 0) {
    lines.push(copy.notTold.replace('{missing}', joinList(missing, lang, 'or')));
  }
  return { lines, anySet };
}

/**
 * The same facts as ONE sentence for the prompt (migration 089), so free conversation
 * cannot contradict what the deterministic answer says. English only: the prompt is.
 */
export function runFactsForPrompt(facts: RunFacts): string {
  const parts: string[] = [];
  const bot = facts.bot.trim();
  const model = facts.model.trim();
  const hardware = facts.hardware.trim();
  parts.push(bot !== '' ? `The bot itself runs here: ${bot}.` : 'Where the bot itself runs: not told.');
  parts.push(
    model !== '' ? `The language model runs here: ${model}.` : 'Where the language model runs: not told.',
  );
  parts.push(hardware !== '' ? `The hardware: ${hardware}.` : 'The hardware: not told.');
  return parts.join(' ');
}
