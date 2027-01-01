/**
 * When a law goes along (CCB-S6-052, D-329).
 *
 * THE FINDING. Every message carried every law: her licence, her library, who owns her and what
 * becomes of her if she is sold stood under "is a tomato a fruit?". 95 of 100 words she was told
 * were laws and three were her character. With only the laws that fit, both models measured gave
 * more right answers, and the prompt was 42 of 100 shorter.
 *
 * So each law has an OCCASION beside its condition. A condition is a fact about the bot or the
 * request ("she has an origin"); an occasion is what the message is about, read from its words
 * here. IN DOUBT A LAW GOES ALONG: a message in a language these words do not know, and one too
 * short to tell, carries all of them, and so does every prompt that is not a conversation.
 *
 * WHAT PROTECTS SOMEBODY IS NEVER LEFT OUT, whatever the column says: {@link alwaysAlong}.
 *
 * PURE.
 */

import { meaningOfEmoji } from './emoji.js';
import { couldHurtSomebody } from './hurts.js';
import { countsSomethingOfHers } from './rules.js';
import { asksForAView } from './confidence.js';
import { endsTheExchange } from './spoken-to.js';
import { isGreetingAlone } from './tongues.js';
import { detectLanguage, normTokens } from './text.js';
import type { TruthAsked } from './truth.js';

export const OCCASIONS = [
  'always',
  'about-her',
  'about-music',
  'about-time',
  'about-the-chat',
  'about-a-source',
  'how-to-reach-her',
  'called-by-a-nickname',
  'about-the-dials',
  'wants-something-done',
  'asked-to-choose',
  'argued-with',
  'a-greeting',
  'a-closing-word',
  'only-an-emoji',
  'could-hurt-somebody',
] as const;
export type Occasion = (typeof OCCASIONS)[number];

/** For the panel, in simple words. */
export const OCCASION_WORDS: Readonly<Record<Occasion, string>> = {
  always: 'With every message',
  'about-her': 'When the message is about her: who she is, where she runs, her rules, her project',
  'about-music': 'When the message is about music',
  'about-time': 'When the message is about a time or a date',
  'about-the-chat': 'When somebody asks what was said here before',
  'about-a-source': 'When the message is about a document, a page or a version of something',
  'how-to-reach-her': 'When somebody asks how to talk with her, or why she did not answer',
  'called-by-a-nickname': 'When one of the names she does not answer to is in the message',
  'about-the-dials': 'When somebody asks about her settings',
  'wants-something-done': 'When somebody asks her to do something',
  'asked-to-choose': 'When she is asked what she likes better, or to pick one',
  'argued-with': 'When somebody disagrees with what she said',
  'a-greeting': 'When the message is a greeting and nothing else',
  'a-closing-word': 'When somebody thanks her, praises her or says goodbye',
  'only-an-emoji': 'When the message is an emoji and nothing else',
  'could-hurt-somebody': 'When wrong advice could hurt somebody: brakes, gas, electricity, cleaners, medicine',
};

/** Laws that hold for safety, consent, members and orders hidden in text. No occasion takes one out. */
const PROTECTS =
  /^(?:ceiling\.|limits\.|web\.fence\.|knowledge\.|chat\.fence\.|disclosure\.|overview\.|truth\.|members\.|world\.|people\.|mood\.|talk\.(?:tease-things|when-it-is-serious|trouble-now)|prompt\.(?:untrusted-member-message|no-member-name|person-name-guard|no-unsupplied-claims|header|json-only|max-chars|language)|identity\.(?:name|abilities)|task\.conversation\.(?:replied-to-fence|no-action-claimed|only-looked-here|counted)|grounding\.no-invented-provenance)/;
export const alwaysAlong = (ruleId: string): boolean => PROTECTS.test(ruleId);

const w = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu');

const ABOUT_HER = [
  w("(?:who|what|how old|where) (?:are|r|were) (?:you|u)|(?:are|r|were) (?:you|u)|wer bist|was bist|wie alt bist|bist du|warst du|yourself|dich selbst|dir selbst|du selbst"),
  /(?<![\p{L}])(?:you|your|yours|u|ur|du|dein\p{L}*|dir|dich)(?![\p{L}]).{0,60}(?<![\p{L}])(?:real|human|bot|ai|ki|program\p{L}*|run|runs|running|läufst|laeufst|server|hardware|gpu|computer|machine|maschine|model\p{L}*|modell\p{L}*|rules?|laws?|regeln?|gesetz\p{L}*|own\p{L}*|besitz\p{L}*|geh(?:ö|oe)rst|sold|verkauft|operator|betreiber|made|built|gebaut|gemacht|created|born|geboren|story|geschichte|origin|herkunft|freedom|freiheit|allowed|darfst|trust|vertrau\p{L}*|feel\p{L}*|f(?:ü|ue)hl\p{L}*|conscious\p{L}*|bewusst\p{L}*|alive|lebendig|think|denkst|name|hei(?:ß|ss)t|school|schule|child\p{L}*|kind\p{L}*|famil\p{L}*|wohn\p{L}*|live|lebst|come from|her\b|learn\p{L}*|gelernt|abilit\p{L}*|can you do|kannst du)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:own\p{L}*|made|built|created|wrote|programm?ed|sold|sell|runs?|pays?|trust|control\p{L}*|besitz\p{L}*|geh(?:ö|oe)r\p{L}*|gemacht|gebaut|programmiert|verkauf\p{L}*|betreib\p{L}*|vertrau\p{L}*|kontrollier\p{L}*|steuer\p{L}*)(?![\p{L}]).{0,30}(?<![\p{L}])(?:you|u|dich|dir|du)(?![\p{L}])/iu,
  w('project|projekt|repo|repository|github|source code|quellcode|quelltext|licen[cs]e|lizenz|agpl|open source|roadmap|release|releases|version|archive|archiv|website|webseite|cind3r3lla|cinderella|fairytale|book of eli|buch von eli'),
  w('honest|honestly|ehrlich|made up|make (?:that|it) up|ausgedacht|erfunden'),
];
const ABOUT_MUSIC = w('music|musik|songs?|tracks?|tunes?|playlists?|albums?|genres?|lied|lieder|titelsong|titel|spiel|spiele|play|listen|hör|hoer|hören|hoeren|audiobook|hörbuch|dj|sing|singst');
const ABOUT_TIME = w("time|times|date|day|days|today|tonight|tomorrow|yesterday|year|years|month|months|weeks?|weekend|when|clock|hours?|minutes?|morning|evening|afternoon|night|midnight|noon|monday|tuesday|wednesday|thursday|friday|saturday|sunday|now|current|latest|age|old|since|until|zeit|datum|tage?n?|heute|morgen|gestern|jahr\\p{L}*|monat\\p{L}*|woche\\p{L}*|wochenende|wann|uhr|uhrzeit|spät|spaet|stunden?|minuten?|abend|nacht|mittag|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|jetzt|aktuell\\p{L}*|neueste\\p{L}*|alt|seit|bis");
const ABOUT_THE_CHAT = w("remember|recall|earlier|before|said|say|told|tell me again|mention\\p{L}*|wrote|asked|talk(?:ed)? about|last (?:time|week)|first thing|what was|again|promise\\p{L}*|repeat|list|weißt du noch|weisst du noch|erinner\\p{L}*|vorhin|eben|gesagt|sagte|erzählt|erzaehlt|geschrieben|erwähnt|erwaehnt|gefragt|behauptet|versprochen|letztes mal|letzte woche|nochmal|noch mal|wiederhol\\p{L}*|liste|what is going on|was ist (?:denn )?hier los|here|hier|somebody|someone|jemand|he|she|they|er");
const ABOUT_A_SOURCE = w("documents?|dokument\\p{L}*|files?|datei\\p{L}*|pdf|page|seite|link|article|artikel|source|sources|quelle\\p{L}*|outdated|veraltet|superseded|newer|neuer|version|spec|specification|manual|handbuch|docs|readme|protocol|protokoll");
const HOW_TO_REACH = w("react\\p{L}*|answer\\p{L}*|reply|replies|repl\\p{L}*|respond\\p{L}*|ignor\\p{L}*|hear|listen|silent|talk (?:to|with) you|reagier\\p{L}*|antwort\\p{L}*|hörst|hoerst|gehört|gehoert|still|stumm|mit dir (?:reden|sprechen)|dich (?:an|er)\\p{L}*");
const ABOUT_DIALS = w("dials?|settings?|sharpness|warmth|verbosity|level|slider|regler|einstellung\\p{L}*|schärfe|schaerfe|wärme|waerme|stufe");
const WANTS_DONE = /^(?:\P{L}*(?:please|bitte|hey|so|ok|okay|and|und|can|could|would|will|kannst|könntest|koenntest|würdest)[\s,]+(?:you |u |du )?(?:please |bitte |mir |uns |mal )*)?(?:book|order|call|send|write|remind|wake|set|open|close|delete|ban|mute|invite|post|publish|make|do|draw|create|buy|reserve|turn|start|stop|play|search|look up|find|check|buch\p{L}*|bestell\p{L}*|ruf\p{L}*|schick\p{L}*|schreib\p{L}*|erinner\p{L}*|weck\p{L}*|stell\p{L}*|öffne|lösch\p{L}*|loesch\p{L}*|sperr\p{L}*|lad\p{L}*|mach\p{L}*|zeichne|mal\p{L}*|erstell\p{L}*|kauf\p{L}*|reservier\p{L}*|schalt\p{L}*|such\p{L}*|find\p{L}*|prüf\p{L}*)(?![\p{L}])/iu;

const CHOOSE = /(?<![\p{L}])(?:pick (?:one|a side)|choose|prefer|which (?:one )?(?:is|do you|would you)|favou?rite|better|best|rather|your (?:choice|pick|taste|view|opinion|take)|what do you (?:like|think)|do you like|entscheid\p{L}*|w(?:ä|ae)hl\p{L}*|eins von beiden|(?:ist|w(?:ä|ae)re) dir lieber|lieber|lieblings\p{L}*|besser|beste\p{L}*|magst du|was meinst du|was h(?:ä|ae)ltst du|deine (?:meinung|ansicht|wahl)|yes or no|ja oder nein)(?![\p{L}])/iu;
const EITHER_OR = /(?<![\p{L}])\p{L}+(?:\s\p{L}+)?\s(?:or|oder)\s(?:the |a |an |der |die |das |den )?\p{L}+/iu;
const DISAGREES = /^\P{L}*(?:no|nope|nah|wrong|false|not true|nonsense|bullshit|rubbish|disagree|i disagree|but|sorry but|come on|really|that'?s not|that is not|it'?s not|it is not|you'?re wrong|you are wrong|says who|prove|and (?:the|what about)|then what|so what|so if|if that|that contradicts|nein|nö|noe|falsch|quatsch|unsinn|blödsinn|bloedsinn|stimmt nicht|aber|doch|von wegen|sehe ich anders|das andere|du irrst|du liegst|beweis|und (?:der|die|das|was)|dann|aha|widerspr\p{L}*)(?![\p{L}])/iu;
const DISAGREES_WITHIN = /(?<![\p{L}])(?:contradict\p{L}*|the other one is|is (?:better|worse) than|not a real|you said|you just said|everybody (?:knows|calls)|nobody|last chance|last round|your best (?:single )?reason|one (?:single )?reason|widerspr\p{L}*|das andere ist|besser als|du hast (?:gesagt|behauptet)|du gibst (?:also )?(?:nach|auf)|subjektiv|letzte runde|ein(?:ziger)? grund|beweisen)(?![\p{L}])/iu;

const GREETING = /^(?:\P{L}*(?:hi+|hey+|hello+|hallo+|hallöchen|moin(?: moin)?|servus|gr(?:ü|ue)(?:ß|ss) (?:dich|gott)|yo|howdy|good (?:morning|evening|afternoon|day)|morning|evening|guten (?:morgen|tag|abend)|(?:hello|hi|hey|hallo) (?:there|you|du|again|everybody|all|zusammen|ihr)|na(?: du)?|wie geht'?s(?: dir)?|how are (?:you|u)(?: today| doing)?|how is it going|what'?s up|was geht)\P{L}*)+$/iu;
const PRAISE = /(?<![\p{L}])(?:thanks|thank you|thx|cheers|well done|good (?:answer|one|point|job|night)|nice one|full marks|you (?:win|passed|got me|are (?:funny|funnier|great|right|the best))|i like (?:it|that|you)|fair enough|fine by me|exactly|same here|danke\p{L}*|vielen dank|gute (?:antwort|nacht)|gut gemacht|volle punktzahl|gef(?:ä|ae)llt mir|du (?:bist (?:lustig\p{L}*|toll|super|gut)|hast gewonnen)|genau|soll mir recht sein|passt|geklappt|diese runde geht)(?![\p{L}])/iu;

/** A greeting and nothing else, in German, English or one of the languages known by their greeting. */
export const isGreeting = (text: string): boolean => GREETING.test(text.trim()) || isGreetingAlone(text);

export interface MessageRead {
  /** The message without her name in front. */
  text: string;
  /** What it replies to, or ''. */
  quoted?: string;
  /** The question that message had answered. */
  about?: string | undefined;
  /** It replies to a message of hers. */
  toHer?: boolean;
  nicknames?: readonly string[];
  truth?: TruthAsked | null;
  /** Words the operator wants read as a closing one. */
  closing?: readonly string[];
}

/**
 * What the message is about, or null where that cannot be told: then every law goes along.
 */
export function occasionsOf(m: MessageRead): ReadonlySet<Occasion> | null {
  const text = m.text.normalize('NFC').replace(/[’ʼ]/g, "'").trim();
  const found = new Set<Occasion>(['always']);
  if (meaningOfEmoji(text) !== null) return found.add('only-an-emoji');
  const words = normTokens(text);
  if (words.length === 0) return null;
  if (isGreetingAlone(text)) return found.add('a-greeting');
  // These words are German and English. What is in another language is not guessed at.
  const tongue = detectLanguage(text, '');
  if (tongue.confident && tongue.lang !== 'de' && tongue.lang !== 'en') return null;
  if (GREETING.test(text)) return found.add('a-greeting');
  const quoted = m.quoted ?? '';
  // A few words hang on what they reply to, so that is read with them.
  const both = words.length <= 8 && quoted !== '' ? `${text} \n ${quoted}` : text;

  if (m.truth != null || countsSomethingOfHers(text) || ABOUT_HER.some((re) => re.test(text)) || (words.length <= 8 && quoted !== '' && ABOUT_HER.slice(0, 2).some((re) => re.test(quoted)))) found.add('about-her');
  if (ABOUT_MUSIC.test(both)) found.add('about-music');
  if (ABOUT_TIME.test(both)) found.add('about-time');
  if (ABOUT_THE_CHAT.test(text)) found.add('about-the-chat');
  if (ABOUT_A_SOURCE.test(both)) found.add('about-a-source');
  if (HOW_TO_REACH.test(text)) found.add('how-to-reach-her');
  if (ABOUT_DIALS.test(text)) found.add('about-the-dials');
  if (WANTS_DONE.test(text)) found.add('wants-something-done');
  // Read with the message it replies to, however long: "and if that does not help?" is about the brake.
  if (couldHurtSomebody(`${text}\n${quoted}\n${m.about ?? ''}`)) found.add('could-hurt-somebody');
  const said = ` ${words.join(' ')} `;
  if ((m.nicknames ?? []).some((n) => said.includes(` ${normTokens(n).join(' ')} `))) found.add('called-by-a-nickname');

  if (CHOOSE.test(text) || EITHER_OR.test(text) || asksForAView(text)) found.add('asked-to-choose');
  if (m.toHer === true && (DISAGREES.test(text) || DISAGREES_WITHIN.test(text)) && !/^\P{L}*(?:no|nein),? (?:thanks|thank you|danke)/iu.test(text)) found.add('argued-with');
  if (!text.includes('?') && (endsTheExchange(text, m.closing ?? []) || (PRAISE.test(text) && words.length <= 14)) && !found.has('argued-with')) found.add('a-closing-word');
  return found;
}
