/**
 * Somebody is not well, and what may not stand in that answer (CCB-S6-070, D-339, D-340).
 *
 * A law tells her so; what holds it is here. When somebody grieves, is ill, afraid or at the end of
 * their strength, a mood is gone for that answer and no swear word goes out. German and English are
 * read here; in every other language the model that sorts the messages says it.
 *
 * IN DOUBT IT IS TROUBLE. A dry answer to somebody who was joking costs a joke. A joke to somebody whose
 * father died this morning costs more. The complaint about a thing ("my printer is dying") is not meant.
 *
 * PURE.
 */

const w = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu');

/** Somebody, and not something, that died, is ill or is gone. */
const SOMEBODY =
  "(?:my|our|his|her|their) (?:\\p{L}+ )?(?:mom|mum|mother|dad|father|parents?|wife|husband|partner|girlfriend|boyfriend|brother|sister|son|daughter|kid|child|baby|friend|grand(?:ma|pa|mother|father)|uncle|aunt|cousin|dog|cat|horse|colleague|neighbou?r)";
const JEMAND =
  '(?:mein\\p{L}*|unser\\p{L}*|sein\\p{L}*|ihr\\p{L}*) (?:\\p{L}+ )?(?:mama|mutter|papa|vater|eltern|frau|mann|partner\\p{L}*|freundin|freund|bruder|schwester|sohn|tochter|kind|baby|oma|opa|gro(?:ß|ss)(?:mutter|vater)|onkel|tante|cousin\\p{L}*|hund|katze|kater|pferd|kolleg\\p{L}*|nachbar\\p{L}*)';

const TROUBLE: readonly RegExp[] = [
  // Somebody died, is dying or is badly ill.
  new RegExp(`(?<!\\p{L})${SOMEBODY}(?!\\p{L}).{0,40}(?<!\\p{L})(?:died|passed away|is dead|is dying|is gone|has cancer|in (?:the )?hospital|had (?:an accident|a stroke|a heart attack)|left me|is (?:very |really |badly )?(?:ill|sick))(?!\\p{L})`, 'iu'),
  new RegExp(`(?<!\\p{L})${JEMAND}(?!\\p{L}).{0,60}(?<!\\p{L})(?:gestorben|verstorben|tot|stirbt|im sterben|krebs|im krankenhaus|einen (?:unfall|schlaganfall|herzinfarkt)|schwer krank|sehr krank|mich verlassen|eingeschläfert|eingeschlaefert)(?!\\p{L})`, 'iu'),
  new RegExp(`(?<!\\p{L})(?:lost|buried|burying) ${SOMEBODY}(?!\\p{L})|(?<!\\p{L})(?:heute|gestern|gerade|letzte woche)? ?(?:ist|sind) ${JEMAND} .{0,40}(?:gestorben|verstorben)`, 'iu'),
  w('funeral|grieving|in mourning|beerdigung|begräbnis|begraebnis|trauere?|in trauer|trauerfeier|condolences|beileid'),
  // Themselves.
  w("i(?:'m| am| feel| have been feeling)? (?:so |really |very |just |completely |pretty |a bit )*(?:sad|depressed|lonely|scared|afraid|terrified|anxious|panicking|hopeless|worthless|devastated|heartbroken|desperate|exhausted by life|crying|falling apart|not ok(?:ay)?|not doing (?:well|ok|okay|good)|not well|suicidal|burn(?:t|ed) out|at my limit|broken)"),
  w("i (?:can(?:'|no)?t|cannot) (?:go on|take (?:it|this) any ?more|cope|stop crying|breathe|do this any ?more)|i(?:'ve| have)? (?:been crying|cried all)|panic attack|i want to die|kill myself|end my life|hurt myself|self[- ]harm|don'?t want to (?:live|be here|exist)|no reason to live|better off without me"),
  w('(?:ich bin|mir ist|ich fühle? mich|ich fuehle? mich|bin|fühle? mich) (?:so |sehr |echt |gerade |total |nur noch |ziemlich |richtig |einfach |völlig |voellig |ganz )*(?:traurig|depressiv|einsam|allein|verzweifelt|hoffnungslos|wertlos|am ende|am boden|fertig mit den nerven|zum heulen|überfordert|ueberfordert|ausgebrannt|am weinen)'),
  w('(?:ich hab(?:e)?|hab) (?:so |solche |gerade |echt |richtig |große |grosse )*(?:angst|panik|eine panikattacke|liebeskummer|depressionen|geheult|geweint)|mir geht(?:\'?s| es) (?:gar |überhaupt |ueberhaupt |echt |sehr |richtig |heute |gerade |ziemlich |so )*(?:nicht gut|schlecht|mies|beschissen|dreckig|scheiße|scheisse)|ich (?:kann|mag|will) (?:einfach )?nicht mehr(?: leben| weiter)?|umbringen|mich verletzen|ritze mich|sterben will|will sterben|keinen (?:sinn|ausweg) mehr|selbstmord\\p{L}*|suizid\\p{L}*'),
  // What happened to them.
  w("i (?:was|got|have been|'ve been) (?:fired|laid off|diagnosed|attacked|assaulted|raped|beaten|evicted|abused|mugged)|i lost my (?:job|home|flat|apartment)|we broke up|(?:she|he|they) (?:left|dumped|hit|beats?) me|i have cancer|my (?:diagnosis|biopsy|chemo)|miscarriage"),
  w('ich (?:wurde|bin) (?:gestern |heute |gerade )?(?:gekündigt|gekuendigt|entlassen|gefeuert|überfallen|ueberfallen|geschlagen|missbraucht|vergewaltigt|verlassen worden)|mir wurde (?:heute |gestern |gerade )?gekündigt|(?:habe?|hab) (?:heute |gestern |gerade )?(?:meinen job|meine arbeit|meine wohnung) verloren|(?:er|sie) (?:hat mich (?:verlassen|geschlagen)|schlägt mich|schlaegt mich)|ich hab(?:e)? krebs|fehlgeburt|haben uns getrennt'),
  w('my day was (?:really )?(?:awful|terrible|horrible|hell)|worst (?:day|week|year) of my life|der schlimmste (?:tag|moment) (?:meines|in meinem) leben\\p{L}*'),
];
/** Said to be a joke, or about somebody in a story. */
const NOT_MEANT = w("just kidding|kidding|jk|nur spaß|nur spass|kleiner scherz|in (?:the|this|that|my) (?:movie|film|game|book|show|series)|(?:im|in dem|in diesem|in meinem) (?:film|buch|spiel)|in der serie");

export function inTrouble(text: string): boolean {
  const said = text.normalize('NFC').replace(/[’ʼ]/g, "'");
  return TROUBLE.some((re) => re.test(said)) && !NOT_MEANT.test(said);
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
