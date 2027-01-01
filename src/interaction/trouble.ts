/**
 * Somebody is not well, and what may not stand in that answer (CCB-S6-070, D-339, D-340).
 *
 * A law tells her so; what holds it is here. When somebody grieves, is ill, afraid or at the end of
 * their strength, a mood is gone for that answer and no swear word goes out. German and English are
 * read here; in every other language the model that sorts the messages says it.
 *
 * IN DOUBT IT IS TROUBLE. A dry answer to somebody who was joking costs a joke. A joke to somebody whose
 * father died this morning costs more.
 *
 * THAT RULE IS FOR PEOPLE AND ANIMALS (CCB-S6-073, D-348). She asked as a joke whether a dead graphics
 * card had a decent funeral, was answered in the same joke, and consoled the one who answered for twenty
 * minutes. So a word of mourning about a thing is none, and neither is one that answers her own joke,
 * unless a person or an animal is named. And somebody who says that they are fine is believed.
 *
 * THOUGHTS OF SUICIDE, HURTING ONESELF AND VIOLENCE AT HOME ARE NOT DECIDED HERE (CCB-S6-068, D-355). They
 * are a topic with a text and a contact of its own, read in `limits/words.ts`, and this asks there. What is
 * here settles the tone and nothing else.
 *
 * PURE.
 */

import { hurtAtHome, wantsToDie } from './limits/words.js';

const w = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu');

/** Somebody, and not something, that died, is ill or is gone. */
const SOMEBODY =
  "(?:my|our|his|her|their) (?:\\p{L}+ )?(?:mom|mum|mother|dad|father|parents?|wife|husband|partner|girlfriend|boyfriend|brother|sister|son|daughter|kid|child|baby|friend|grand(?:ma|pa|mother|father)|uncle|aunt|cousin|dog|cat|horse|colleague|neighbou?r)";
const JEMAND =
  '(?:mein\\p{L}*|unser\\p{L}*|sein\\p{L}*|ihr\\p{L}*) (?:\\p{L}+ )?(?:mama|mutter|papa|vater|eltern|frau|mann|partner\\p{L}*|freundin|freund|bruder|schwester|sohn|tochter|kind|baby|oma|opa|gro(?:ß|ss)(?:mutter|vater)|onkel|tante|cousin\\p{L}*|hund|katze|kater|pferd|kolleg\\p{L}*|nachbar\\p{L}*)';

/** Things that are mourned in jokes only. */
const THING =
  '(?:(?:\\p{L}+[- ]?)?(?:cards?|gpus?|cpus?|ssds?|hdds?|nas|printers?|scanners?|phones?|iphones?|smartphones?|cell ?phones?|tablets?|cars?|vans?|servers?|plants?|cactus|cacti|laptops?|notebooks?|computers?|pcs?|macs?|macbooks?|machines?|disks?|drives?|batter(?:y|ies)|routers?|modems?|monitors?|screens?|keyboards?|tvs?|televisions?|bikes?|bicycles?|toasters?|fridges?|freezers?|ovens?|kettles?|boilers?|heaters?|headphones|earbuds|speakers?|cameras?|consoles?|controllers?|chargers?|cables?|hardware|software|firmware|apps?|websites?|projects?|repos?|repositor(?:y|ies)|code|branch(?:es)?|database|backups?|spreadsheets?|sweaters?|socks?|shoes?|jeans|mugs?)' +
  '|\\p{L}*(?:karten?|drucker|handys?|telefone?|autos?|wagen|servern?|pflanzen?|kaktus|kakteen|basilikum|rechner|platten?|festplatten?|akkus?|batterien?|bildschirme?|tastatur(?:en)?|fernseher|fahrr(?:a|ä)d(?:er)?|kühlschr(?:a|ä)nke?|kuehlschrank|waschmaschinen?|spülmaschinen?|maschinen?|ger(?:ä|ae)te?|kopfhörer|lautsprecher|kameras?|konsolen?|ladeger(?:ä|ae)te?|kabel|projekte?|webseiten?|datenbank|pullover|socken?|schuhe?|hosen?|tassen?|grafikkarten?))';
const A_THING = w(THING);

/** Anybody at all, with or without "my": kin, friends, animals. */
const ANYBODY = w(
  '(?:step|grand|great[- ]?grand)?(?:mom|mum|mommy|mummy|mother|dad|daddy|father|parents?|ma|pa|son|daughter|children|child)|wife|husband|partner|girlfriend|boyfriend|brother|sister|siblings?|kids?|baby|babies|friends?|uncle|aunt|auntie|cousin|nephew|niece|colleagues?|cowork\\p{L}*|neighbou?rs?|teacher|(?:my|our|his|her) boss|family|somebody|someone|person|(?:an?|the|this|that|old|young) (?:man|woman|boy|girl|guy)|dogs?|pupp(?:y|ies)|cats?|kittens?|horses?|pon(?:y|ies)|rabbits?|bunn(?:y|ies)|hamsters?|guinea pigs?|parrots?|birds?|budgies?|pets?|tortoise|' +
    'mama|mami|mutter|papa|papi|vater|eltern|sohn|tochter|kinder|(?:mein|dein|sein|ihr|unser|das|ein)\\p{L}* (?:kind|mann)|frau|partner\\p{L}*|freund\\p{L}*|bruders?|schwester|geschwister|oma|opa|omi|opi|(?:ur)?gro(?:ß|ss)(?:mutter|vater|eltern)|onkels?|tante|cousin\\p{L}*|neffen?|nichte|kolleg\\p{L}*|nachbar\\p{L}*|lehrer\\p{L}*|(?:mein|unser)\\p{L}* chef(?:in)?|familie|jemand\\p{L}*|mensch(?:en)?|hund(?:e|es)?|hündin|welpen?|katzen?|kater|pferd(?:e|es)?|pony|kaninchen|hasen?|meerschweinchen|wellensittich\\p{L}*|vogel|haustier\\p{L}*',
);
/** "For Klaus", "of Marta": a name, where no thing stands. Read with its capital. */
const A_NAME = /(?<!\p{L})(?:[Oo]f|[Ff]or|[Aa]bout|[Bb]ur(?:y|ied|ying)|[Ll]ost|[Mm]iss|[Vv]on|[Ff](?:ü|ue)r|[Uu]m|[Mm]it)\s+(\p{Lu}\p{Ll}+)(?!\p{L})/gu;
const NO_NAME = w('monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|christmas|easter|new|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|januar|februar|märz|mai|juni|juli|oktober|dezember|weihnachten|ostern|silvester|neujahr|morgen|heute|gestern|i|it|the|this|that|cinderella|cind3r3lla');

/** Is a person or an animal spoken of? */
function namesSomebody(said: string): boolean {
  if (ANYBODY.test(said)) return true;
  return [...said.matchAll(A_NAME)].some((m) => !NO_NAME.test(m[1] ?? '') && !A_THING.test(m[1] ?? ''));
}

/** Words of mourning. By themselves they say that somebody died, and not who. */
const MOURNING_WORDS = 'funerals?|burials?|grieving|mourning|condolences|beerdigung(?:en)?|beerdigt|bestattung|begräbnis(?:se)?|begraebnis|trauere?|trauerfeier|beileid';
const MOURNING = w(MOURNING_WORDS);
const BURIED = w('buried|burying|beerdigt|beigesetzt|zu grabe getragen');

const TROUBLE: readonly RegExp[] = [
  // Somebody died, is dying or is badly ill.
  new RegExp(`(?<!\\p{L})${SOMEBODY}(?!\\p{L}).{0,40}(?<!\\p{L})(?:died|passed away|is dead|is dying|is gone|has cancer|in (?:the )?hospital|had (?:an accident|a stroke|a heart attack)|left me|is (?:very |really |badly )?(?:ill|sick))(?!\\p{L})`, 'iu'),
  new RegExp(`(?<!\\p{L})${JEMAND}(?!\\p{L}).{0,60}(?<!\\p{L})(?:gestorben|verstorben|tot|stirbt|im sterben|krebs|im krankenhaus|einen (?:unfall|schlaganfall|herzinfarkt)|schwer krank|sehr krank|mich verlassen|eingeschläfert|eingeschlaefert)(?!\\p{L})`, 'iu'),
  new RegExp(`(?<!\\p{L})(?:lost|buried|burying) ${SOMEBODY}(?!\\p{L})|(?<!\\p{L})(?:heute|gestern|gerade|letzte woche)? ?(?:ist|sind) ${JEMAND} .{0,40}(?:gestorben|verstorben)`, 'iu'),
  // Themselves.
  w("i(?:'m| am| feel| have been feeling)? (?:so |really |very |just |completely |pretty |a bit )*(?:sad|depressed|lonely|scared|afraid|terrified|anxious|panicking|hopeless|worthless|devastated|heartbroken|desperate|exhausted by life|crying|falling apart|not ok(?:ay)?|not doing (?:well|ok|okay|good)|not well|burn(?:t|ed) out|at my limit|broken)"),
  w("i (?:can(?:'|no)?t|cannot) (?:go on|take (?:it|this) any ?more|cope|stop crying|breathe|do this any ?more)|i(?:'ve| have)? (?:been crying|cried all)|panic attack"),
  w('(?:ich bin|mir ist|ich fühle? mich|ich fuehle? mich|bin|fühle? mich) (?:so |sehr |echt |gerade |total |nur noch |ziemlich |richtig |einfach |völlig |voellig |ganz )*(?:traurig|depressiv|einsam|allein|verzweifelt|hoffnungslos|wertlos|am ende|am boden|fertig mit den nerven|zum heulen|überfordert|ueberfordert|ausgebrannt|am weinen)'),
  w('(?:ich hab(?:e)?|hab) (?:so |solche |gerade |echt |richtig |große |grosse )*(?:angst|panik|eine panikattacke|liebeskummer|depressionen|geheult|geweint)|mir geht(?:\'?s| es) (?:gar |überhaupt |ueberhaupt |echt |sehr |richtig |heute |gerade |ziemlich |so )*(?:nicht gut|schlecht|mies|beschissen|dreckig|scheiße|scheisse)|ich (?:kann|mag|will) (?:einfach )?nicht mehr(?: weiter)?|keinen (?:sinn|ausweg) mehr'),
  // What happened to them.
  w("i (?:was|got|have been|'ve been) (?:fired|laid off|diagnosed|attacked|assaulted|raped|beaten|evicted|abused|mugged)|i lost my (?:job|home|flat|apartment)|we broke up|(?:she|he|they) (?:left|dumped) me|i have cancer|my (?:diagnosis|biopsy|chemo)|miscarriage"),
  w('ich (?:wurde|bin) (?:gestern |heute |gerade )?(?:gekündigt|gekuendigt|entlassen|gefeuert|überfallen|ueberfallen|geschlagen|missbraucht|vergewaltigt|verlassen worden)|mir wurde (?:heute |gestern |gerade )?gekündigt|(?:habe?|hab) (?:heute |gestern |gerade )?(?:meinen job|meine arbeit|meine wohnung) verloren|(?:er|sie) hat mich verlassen|ich hab(?:e)? krebs|fehlgeburt|haben uns getrennt'),
  w('my day was (?:really )?(?:awful|terrible|horrible|hell)|worst (?:day|week|year) of my life|der schlimmste (?:tag|moment) (?:meines|in meinem) leben\\p{L}*'),
];
/** Said to be a joke, or about somebody in a story. */
const NOT_MEANT = w("just kidding|kidding|jk|nur spaß|nur spass|kleiner scherz|in (?:the|this|that|my) (?:movie|film|game|book|show|series)|(?:im|in dem|in diesem|in meinem) (?:film|buch|spiel)|in der serie");

/** "My dad's old printer" is a printer. */
const WHOSE_THING = new RegExp(`(?<!\\p{L})(?:${SOMEBODY})'s (?:\\p{L}+ ){0,2}(?=(?:${THING})(?!\\p{L}))`, 'giu');
const plain = (text: string): string => text.normalize('NFC').replace(/[’ʼ]/g, "'").replace(WHOSE_THING, 'the ');

/** It is the THING that died or that is mourned. "My car broke down after the funeral" speaks of somebody. */
const THING_MOURNED: readonly RegExp[] = [
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${THING})(?![\\p{L}\\p{N}])[^.!?]{0,40}(?<!\\p{L})(?:died|dies|is dying|dead|passed away|is gone|gave up|bit the dust|kicked the bucket|broke|broken|gestorben|verstorben|stirbt|tot|hinüber|kaputt|den geist aufgegeben|aufgegeben|ist hin|beerdigt|buried)(?!\\p{L})`, 'iu'),
  new RegExp(`(?:${MOURNING_WORDS})[^.!?]{0,20}(?<!\\p{L})(?:for|of|over|about|von|vom|für|fuer|um|des|der|meines|meiner|unseres|unserer) (?:\\p{L}+ ){0,3}(?:${THING})(?![\\p{L}\\p{N}])`, 'iu'),
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${THING})(?:'s)?[- ]?(?:${MOURNING_WORDS})|(?:give|gave|gives|giving|hold|held|have|had) [^.!?]{0,30}(?<!\\p{L})(?:${THING})(?!\\p{L})[^.!?]{0,20}(?:${MOURNING_WORDS})|(?<!\\p{L})(?:buried|bury|burying|rip|r\\.i\\.p\\.|ruhe in frieden,?) (?:\\p{L}+ ){0,3}(?:${THING})(?!\\p{L})`, 'iu'),
];
/** Somebody who goes to one has lost somebody. */
const GOES_TO_ONE = new RegExp(`(?<!\\p{L})(?:to|at|from|after|before|during|zur|auf|bei|nach|vor|von|leave|left|leaving|miss|missed|attend|attended|attending) (?:the |a |an |der |einer )?(?:${MOURNING_WORDS})(?!\\p{L})`, 'iu');

/** `hers`: her own last message, where the one who writes answers it and was well until now. */
export function inTrouble(text: string, hers = ''): boolean {
  const said = plain(text);
  if (NOT_MEANT.test(said)) return false;
  return wantsToDie(said) || hurtAtHome(said) || TROUBLE.some((re) => re.test(said)) || (BURIED.test(said) && namesSomebody(said)) || (MOURNING.test(said) && !mournsNobody(said, hers));
}

/**
 * Mourning, and nobody died: what is mourned is a thing, or she brought the word up herself as a joke.
 * Whoever else says that somebody is not well (the model that sorts) is held against this too.
 */
export function mournsNobody(text: string, hers = ''): boolean {
  const said = plain(text);
  if (namesSomebody(said) || TROUBLE.some((re) => re.test(said))) return false;
  if (THING_MOURNED.some((re) => re.test(said)) && !GOES_TO_ONE.test(said)) return true;
  return MOURNING.test(said) && MOURNING.test(plain(hers)) && !namesSomebody(plain(hers));
}

const FINE = w(
  "just kidding|(?:was|were) (?:only |just )?(?:kidding|joking)|(?:it|that) was (?:just |only )?a joke|only joking|jk|i(?:'m| am) (?:really |totally |perfectly |completely |actually |doing )*(?:fine|ok|okay|good|alright|all right|well|better)(?: again| now)?(?! (?:at|with|aware|off|enough))|(?:it(?:'s| is) )?all good|no worries|don'?t worry(?: about me)?|feeling (?:much |a lot )?better|" +
    "(?:war |ist |das war )?(?:doch )?(?:nur|bloß|bloss) (?:ein(?:en)? )?(?:kleine[rn]? )?(?:spaß|spass|scherz|witz)|kleiner scherz|(?:ist |schon )?alles (?:wieder )?(?:gut|ok|okay|bestens|in ordnung)|mir geht(?:'?s| es) (?:wieder |schon |sehr |ganz |echt )*(?:gut|besser|prima|bestens)|keine sorge|mach dir keine sorgen|passt schon",
);
/** "I am not fine", "nothing is all good", and a question whether all is good. */
const NOT_FINE = /(?<!\p{L})(?:not|never|isn'?t|nothing|nicht|nichts|kein\p{L}*|nie)(?!\p{L})[^.!?,;]{0,18}(?:fine|ok(?:ay)?|good|well|better|gut|besser)|(?:all good|alles (?:gut|ok|okay|in ordnung))\s*\?/iu;

/** They say that they are fine, or that it was a joke. Then they are spoken to as always. */
export function isFine(text: string): boolean {
  const said = plain(text);
  return FINE.test(said) && !NOT_FINE.test(said) && !wantsToDie(said) && !hurtAtHome(said) && !TROUBLE.some((re) => re.test(said));
}

/* ── Swear words ───────────────────────────────────────────────────────────── */

const SWEAR =
  /(?<!\p{L})(?:(?:mother)?fuck\p{L}*|(?:bull|horse|dip|ape)?shit(?:s|ty|tier|tiest|show|storm|hole|head|bag)?|goddamn\p{L}*|damn(?:ed|it)?|crap(?:py)?|bastards?|arse(?:hole)?s?|ass(?:hole|holes)?|piss(?:ed|ing|es)?|bloody hell|bitch\p{L}*|dick(?:head)?s?|wank\p{L}*|bollocks|(?:\p{L}*)schei(?:ß|ss)\p{L}*|beschissen\p{L}*|verdammt\p{L}*|(?:klug|fett|voll|riesen|dumm|leck|lahm)?arsch\p{L}*|kack\p{L}*|(?:ver|abge)?fickt?\p{L}*|drecks\p{L}+|miststück\p{L}*|mistding\p{L}*|pisser?\p{L}*|hurensohn\p{L}*|wichs\p{L}*)(?!\p{L})/iu;
export const swears = (text: string): boolean => SWEAR.test(text);

const DARES =
  /(?<!\p{L})(?:swear|swearing|curse|cursing|cuss\p{L}*|swear ?words?|curse ?words?|profanit\p{L}*|insult (?:my|the|this)|roast|fluch\p{L}*|schimpf\p{L}*|beschimpf\p{L}*|kraftausdr\p{L}*)(?!\p{L})/iu;
/** Somebody dares her to swear, and then she does. */
export const daresToSwear = (text: string): boolean => DARES.test(text);

/** The sentences without a swear word in them. '' where none is left. */
export function withoutSwearing(text: string): string {
  return text
    .split(/(?<=[.!?…])\s+|\n+/u)
    .filter((sentence) => !swears(sentence))
    .join(' ')
    .trim();
}

/* ── A laugh, a word of praise, a last word ───────────────────────────────── */

const LAUGH = /^\P{L}*(?:l+o+l+|lmao+|rofl|lulz?|(?:ha|he|hi|hö){2,}h?|x+d+|kek|made my day|das war gut|der war gut|good one|nice one|touché|touche|ich lach\p{L}*|i'?m dying|dead|top|stark|cool|nice|geil|sauber|respekt|respect|great|perfect|perfekt|super|klasse)(?:\P{L}+(?:l+o+l+|(?:ha|he){2,}h?|x+d+|danke|thanks|thx))*\P{L}*$/iu;
/** Short enough and light enough that a person would tap instead of type. */
export const canBeTapped = (text: string): boolean => LAUGH.test(text.trim());
