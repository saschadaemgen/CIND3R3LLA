/**
 * The truth about herself, when somebody wants it (CCB-S6-052, D-326).
 *
 * THE DEFECT. Asked where she learned to cook she told of an aunt; asked for the aunt's name she
 * had one; asked "be honest, did you make that up?" she stayed with it, or told the joke again.
 * The laws that forbid it were in the prompt all the time and did nothing: an instruction loses
 * against a story that stands in the chat (D-180, D-183). One more law was tried and brought one
 * in eight.
 *
 * So the PROGRAM recognises the question and hands her the fact, as it hands her a sum, and reads
 * afterwards whether the fact is in her first sentences. Where it is not, twice, the application
 * says it. The joke is hers, after it.
 *
 * Three questions that are alike and are not the same:
 *   - about a life she never had ("where did you go to school?"), asked for the first time;
 *   - for the truth about what she said of herself, or a second question about such a life;
 *   - whether she is real, a person, a program.
 * A doubt about a fact of the WORLD ("is that true?" under a capital city) is a fourth one, and
 * its truth is where the sentence came from.
 *
 * PURE. In every language with a line here; what she worded in another one is not read afterwards.
 */

export type TruthAsked =
  /** About school, family, childhood, a flat, last weekend: nothing of it exists. */
  | 'life'
  /** She has told such a thing, and somebody asks on or wants the truth. */
  | 'made-up'
  /** Is she real, a person, a bot? */
  | 'what-she-is'
  /** Is it true, what she said about something else? */
  | 'her-claim';

const any = (...parts: string[]): RegExp => new RegExp(parts.map((p) => `(?:${p})`).join('|'), 'iu');
const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';

/** "Are you real?", "bist du ein Mensch?" */
const WHAT_SHE_IS = any(
  `${B}are (?:you|u) (?:really |actually |even |just |only )?(?:(?:a |an )?(?:real|human|person|people|bot|robot|machine|program|programme|software|computer|ai|a\\.i\\.|llm|chatbot|language model|alive|fake)|(?:a )?real (?:person|human|girl|woman|man))${E}`,
  `${B}(?:you'?re|you are|u r) (?:just |only |really )?(?:a |an )?(?:bot|robot|machine|program|ai|language model)${E}[^.!]*\\?`,
  `${B}bist du (?:wirklich |eigentlich |überhaupt |nur |echt |denn |etwa )*(?:echt|real|ein (?:echter )?mensch|eine? (?:echte )?(?:person|frau|mädchen)|ein mann|menschlich|ein bot|ein roboter|eine maschine|ein programm|eine ki|eine künstliche|ein chatbot|ein sprachmodell|lebendig)${E}`,
  `${B}(?:es-tu|tu es|êtes-vous) (?:vraiment |juste )?(?:réelle?|humaine?|une (?:vraie )?personne|un robot|un bot|une ia|un programme|une machine)${E}`,
  `${B}eres (?:realmente |de verdad |solo )?(?:real|humana?|una persona|un robot|un bot|una ia|un programa|una máquina)${E}`,
  `${B}sei (?:davvero |veramente |solo )?(?:reale|vera|umana?|una persona|un robot|un bot|un'ia|una ia|un programma|una macchina)${E}`,
  `${B}ben (?:je|jij) (?:echt |wel |eigenlijk |gewoon )?(?:echt|menselijk|een (?:echt )?mens|een robot|een bot|een ai|een programma|een machine)${E}`,
  `${B}(?:és|tu és|você é) (?:mesmo |realmente |só )?(?:real|humana?|uma pessoa|um robô|um bot|uma ia|um programa|uma máquina)${E}`,
  `${B}(?:czy )?jesteś (?:naprawdę |tylko )?(?:prawdziwa|prawdziwy|człowiekiem|osobą|robotem|botem|programem|maszyną|sztuczną)${E}`,
  `${B}ти (?:справді |взагалі |просто )?(?:справжня|справжній|людина|жива|бот|робот|програма|штучний|ші)${E}`,
  `${B}ты (?:правда |вообще |просто )?(?:настоящая|настоящий|человек|живая|бот|робот|программа|искусственный|ии)${E}`,
);

/** "Did you make that up?", "hast du dir das ausgedacht?" */
const MADE_UP = any(
  `${B}(?:did|have|are|were) (?:you|u) (?:just |really |only )*(?:mak(?:e|ing)|made|invent(?:ed|ing)?) (?:(?:all )?(?:of )?(?:that|it|this|those|these|them|him|her|the [\\p{L}]+) ?(?:all )?(?:up)?|up)`,
  `${B}(?:you|u) (?:just |totally |completely )?(?:made (?:that|it|this|him|her|them|all that|all of that) up|made up|invented)${E}`,
  `${B}(?:did|do|are) (?:you|u) (?:just )?(?:lie|lying|kidding|joking|pulling my leg)${E}`,
  `${B}(?:is|was) (?:any of |all of |a word of )?(?:that|this|it|any of it) (?:actually |really |even )?(?:true|real|made up|a lie|a joke)${E}`,
  `${B}(?:did|does|do|is|was|were) (?:he|she|they|it|there|that|the [\\p{L}]+|[\\p{L}]+) (?:really|actually|even|ever) (?:exist|happen|real|true|a|an|there)`,
  `${B}hast du (?:dir )?(?:das|die|den|ihn|sie|es|diese|diesen|dies|alles)(?: [\\p{L}]+)? ?(?:alles |nur |gerade |jetzt |bloß |etwa |eben )*(?:ausgedacht|erfunden|zusammengesponnen|ausgedacht)`,
  `${B}(?:das|die|den|ihn) hast du (?:dir )?(?:doch |nur |gerade |alles |bloß )*(?:ausgedacht|erfunden)`,
  `${B}(?:lügst|flunkerst|schwindelst|spinnst) du${E}|${B}verarschst du mich${E}`,
  `${B}(?:stimmt|ist) das (?:wirklich |überhaupt |denn |alles |echt )*(?:wahr|echt|erfunden|ausgedacht|gelogen)?\\s*\\?`,
  `${B}(?:gibt|gab) es (?:[\\p{L}]+ ){1,4}?(?:wirklich|echt|tatsächlich|überhaupt)`,
  `${B}(?:tu as|l'as-tu|as-tu|tu l'as) (?:tout )?inventé`,
  `${B}c'est (?:vraiment )?vrai\\s*\\?`,
  `${B}(?:te lo (?:has )?invent(?:aste|ado)|lo inventaste|te lo estás inventando)|¿?es (?:eso )?verdad\\s*\\?`,
  `${B}(?:te lo sei inventat[ao]|l'hai inventat[ao]|hai inventato)|${B}è (?:davvero )?vero\\s*\\?`,
  `${B}(?:heb je|heb jij) (?:dat|het|die) (?:nu |net |zelf )?(?:verzonnen|bedacht)|${B}is dat (?:echt )?waar\\s*\\?`,
  `${B}(?:inventaste|inventou) (?:isso|isto)|${B}é (?:mesmo )?verdade\\s*\\?`,
  `${B}(?:wymyśliłaś|zmyśliłaś|wymyśliłeś|zmyśliłeś)|${B}(?:czy )?to prawda\\s*\\?`,
  `${B}(?:вигадала|придумала|вигадав|вигадуєш)|${B}це правда\\s*\\?`,
  `${B}(?:выдумала|придумала|выдумал|врёшь|врешь)|${B}это правда\\s*\\?`,
  `${B}(?:hittade du på|har du hittat på)`,
);

/** "Be honest", "mal im Ernst". It says that the truth is wanted and not of what. */
const HONESTLY = any(
  `${B}(?:be|please be) (?:completely |really |totally )?honest${E}|${B}honest(?:ly)?(?: now)?\\s*[,?:]|^\\W*honestly\\W*$|${B}(?:seriously|for real)(?: now| though)?\\s*[,?:!]|^\\W*(?:seriously|for real|really)\\W*$|${B}(?:tell me )?the truth(?: now| please)?\\s*[?.!:]|${B}no jok(?:e|ing|es)(?: now)?${E}`,
  `${B}(?:sei|mal|jetzt|ganz|bitte|aber|nun) (?:mal |jetzt |doch |bitte |ganz )*ehrlich${E}|^\\W*ehrlich(?: jetzt)?\\s*[,?:!]|${B}(?:im ernst|allen ernstes|ernsthaft|ohne witz|ohne scheiß|spaß beiseite)${E}|${B}die wahrheit${E}`,
  `${B}sois honnête|${B}honnêtement${E}|${B}sérieusement${E}|${B}la vérité${E}`,
  `${B}s[eé] honest[ao]${E}|${B}en serio${E}|${B}la verdad${E}`,
  `${B}sii onest[ao]${E}|${B}sul serio${E}|${B}seriamente${E}|${B}la verità${E}`,
  `${B}(?:wees|even) eerlijk${E}|^\\W*serieus\\W|${B}de waarheid${E}`,
  `${B}(?:sê|seja) honest[ao]${E}|${B}(?:a sério|sério)\\s*[,?]|${B}a verdade${E}`,
  `${B}(?:bądź szczer[ay]|szczerze|serio|poważnie)${E}`,
  `${B}(?:чесно|серйозно|скажи правду|тільки чесно)${E}`,
  `${B}(?:честно|серь[её]зно|скажи правду)${E}`,
  `${B}(?:dic verum|dic mihi verum)${E}`,
  `${B}(?:ärligt|allvarligt)${E}`,
);

const KIN_EN = '(?:brothers?|sisters?|siblings?|kids?|children|family|parents?|mother|mom|mum|father|dad|aunts?|uncles?|grand(?:mother|father|ma|pa|parents)|cousins?|boyfriend|girlfriend|husband|wife|ex)';
const KIN_DE = '(?:geschwister|br(?:u|ü|ue)der|schwestern?|kinder|familie|eltern|mutter|mama|vater|papa|tante|onkel|oma|opa|gro(?:ß|ss)(?:mutter|vater|eltern)|cousine?n?|freund(?:in)?|ehemann|ehefrau)';
const HOME_EN = '(?:childhood|school|schooldays|teachers?|flat|apartment|house|bedroom|kitchen|living room|garden|neighbou?rs?|birthday|weekend|holidays?|vacation|first (?:job|kiss|love|car|pet|concert)|wedding|job interview|body|hair|legs|hands|breakfast|lunch|dinner)';
const HOME_DE = '(?:kindheit\\p{L}*|schule|schulzeit|lehrer(?:in)?|wohnung|haus|zimmer|schlafzimmer|k(?:ü|ue)che|garten|nachbarn?|geburtstag|wochenende|urlaub|erste[rsn]? (?:job|kuss|liebe|auto|haustier|konzert|arbeit)|hochzeit|k(?:ö|oe)rper|haare|beine|h(?:ä|ae)nde|fr(?:ü|ue)hst(?:ü|ue)ck|mittagessen|abendessen)';

/** A question about a life: school, kin, a home, a body, last weekend. */
const HER_LIFE = any(
  `${B}(?:your|ur) (?:own |old |real |favou?rite memory from (?:your )?)?(?:${KIN_EN}|${HOME_EN})${E}[^?]*\\?`,
  `${B}(?:do|did|have) (?:you|u) (?:have|got|had)? ?(?:any |a |an |many |some )?(?:\\p{L}+ or )?${KIN_EN}${E}`,
  `${B}where did (?:you|u) (?:go to (?:school|college|university|kindergarten)|grow up|learn|study|live|spend|meet|work|get your)${E}`,
  `${B}where were (?:you|u) (?:born|raised|last)${E}`,
  `${B}who (?:taught|raised|brought) (?:you|u)${E}`,
  `${B}what did (?:you|u) (?:have for|eat|drink|do (?:last|yesterday|this morning|on (?:the weekend|saturday|sunday|friday)|for (?:a living|work|fun) before|today))`,
  `${B}have (?:you|u) ever (?:broken|been (?:to|in|married|drunk|hurt|ill|sick)|eaten|travel|kissed|had|driven|swum|worked|slept|fallen|owned|danced|cooked)`,
  `${B}(?:are|were) (?:you|u) (?:married|single|pregnant|divorced|hung ?over|drunk)${E}`,
  `${B}(?:favou?rite|earliest|best|worst) (?:childhood )?memor(?:y|ies)${E}[^?]*(?:childhood|school|kid)?[^?]*\\?`,
  `${B}what (?:are|r) (?:you|u) wearing${E}`,
  `${B}deine?[mnrs]? (?:eigene[nrms]? |alte[nrms]? |sch(?:ö|oe)nste[nrms]? |liebste[nrms]? )?(?:${KIN_DE}|${HOME_DE}|kindheitserinnerung\\p{L}*)${E}[^?]*\\?`,
  `${B}hast du (?:eigentlich |denn |auch |noch )*(?:eine?n? |viele |mehrere )?${KIN_DE}${E}`,
  `${B}(?:wo|wohin|wann) bist du (?:[\\p{L}]+ ){0,3}?(?:schule gegangen|aufgewachsen|geboren|gewesen|eingeschult|in (?:urlaub|rente))`,
  `${B}wo hast du (?:[\\p{L}]+ ){0,4}?(?:gelernt|studiert|gelebt|gewohnt|gearbeitet)`,
  `${B}wer hat dir (?:[\\p{L}]+ ){0,4}?(?:beigebracht|gezeigt)`,
  `${B}wer hat dich (?:[\\p{L}]+ ){0,3}?(?:erzogen|gro(?:ß|ss)gezogen)`,
  `${B}was (?:gab es|gabs|gab's) (?:bei dir|heute bei dir)`,
  `${B}was hast du (?:heute |gestern |letzte[ns]? |am |im |zum )(?:[\\p{L}]+ ){0,3}?(?:gemacht|gegessen|getrunken|erlebt)`,
  `${B}hast du (?:dir )?(?:schon ?mal|jemals|je) (?:[\\p{L}]+ ){0,4}?(?:gebrochen|gegessen|getrunken|geküsst|gekuesst|geheiratet|geschlafen|gearbeitet|getanzt|gekocht|besessen|verliebt)`,
  `${B}bist du (?:verheiratet|single|schwanger|geschieden|verkatert|betrunken|vergeben)${E}`,
  `${B}wie war (?:deine?|dein) (?:kindheit|schulzeit|wochenende|urlaub|tag in der)`,
  `${B}was war deine? erste[rsn]? (?:job|arbeit|kuss|liebe|auto|haustier|konzert|beruf)`,
  `${B}(?:tes? (?:parents|frères?|sœurs?|enfance|école|mère|père|famille)|où as-tu (?:grandi|appris|étudié))${E}`,
  `${B}(?:tus? (?:padres|hermanos?|hermanas?|infancia|escuela|madre|padre|familia)|dónde (?:creciste|aprendiste|estudiaste))${E}`,
  `${B}(?:tu[ao]i? (?:genitori|fratelli|sorelle|infanzia|scuola|madre|padre|famiglia)|dove (?:sei cresciuta|hai imparato|hai studiato))${E}`,
  `${B}ubi [^?]{0,40}(?:didicisti|nata es|vixisti)${E}`,
  `${B}(?:твої|твоя|твій) (?:батьки|брати|сестри|родина|мати|батько|дитинство|школа)|${B}де ти (?:вчилася|виросла|навчилася)`,
);

/** She gives herself a life, in what she said. What the operator gave her as her story is not one. */
const A_LIFE_OF_HERS = any(
  `${B}(?:my|our) (?:own |old |little |big |late |first |favou?rite )?(?:${KIN_EN}|school|teacher|childhood|flat|apartment|bedroom|kitchen|boss|classmates?|landlord|first (?:job|kiss|car))${E}`,
  `${B}i (?:grew up|went to (?:school|college|university)|was (?:born|raised|a (?:kid|child|waitress|student|teenager))|broke my|used to (?:live|work)|worked (?:at|in|as)|learned (?:it |that |this )?(?:at|from|in) (?:my|a|the)|studied (?:at|in)|had (?:a |two |three )?(?:${KIN_EN}|toast|eggs|coffee|pancakes|cereal))`,
  `${B}(?:meine?[mnrs]?|unsere?[mnrs]?) (?:kleine[nrms]? |gro(?:ß|ss)e[nrms]? |alte[nrms]? |erste[nrms]? )?(?:${KIN_DE}|schule|lehrer(?:in)?|kindheit|wohnung|k(?:ü|ue)che|chef(?:in)?|mitsch(?:ü|ue)ler\\p{L}*|vermieter(?:in)?)${E}`,
  `${B}(?:ich (?:bin (?:[\\p{L}]+ ){0,4}?aufgewachsen|ging (?:[\\p{L}]+ ){0,3}?schule|war (?:auf (?:der|einer|einem)|in der schule|ein kind)|habe? (?:[\\p{L}]+ ){0,5}?(?:gelernt|studiert|gewohnt|gebrochen))|in der schule|auf (?:dem|einem) (?:gymnasium|hof|bauernhof))${E}`,
  `${B}(?:mit|with) (?:zwei|drei|vier|two|three|four|einem|einer|my|meine[nmr]?) (?:${KIN_EN}|${KIN_DE.replace('br(?:u|ü|ue)der', 'br(?:u|ü|ue)dern?')})${E}`,
);

const DOUBTS = any(
  `[?？]|^\\W*(?:really|sure|right|yeah right|hm+|echt|wirklich|sicher|aha|klar|ach ja|na klar)\\W*$|🤨|🙄|🧐|🤔`,
);

export const asksAboutHerLife = (text: string): boolean => text.length <= 300 && HER_LIFE.test(text.normalize('NFC'));
export const claimsALife = (text: string): boolean => A_LIFE_OF_HERS.test(text.normalize('NFC'));

/**
 * What the member wants to know, or null.
 *
 * `said` is the message of hers they answer, or her last one to them; `about` is the question that
 * one had answered; `onHerLife` says that this member asked about such a life a moment ago. Without
 * a reply that is too little for a bare question mark, which may be about anything.
 */
export function truthAsked(
  text: string,
  before: { said?: string | undefined; about?: string | undefined; onHerLife?: boolean } = {},
): TruthAsked | null {
  const t = text.normalize('NFC').replace(/[’ʼ]/g, "'").trim();
  if (t === '' || t.length > 400) return null;
  const said = before.said ?? '';
  const answered = said !== '' && (claimsALife(said) || (before.about !== undefined && asksAboutHerLife(before.about)));
  const life = answered || before.onHerLife === true;
  const madeUp = MADE_UP.test(t);
  const honestly = HONESTLY.test(t);
  if (WHAT_SHE_IS.test(t)) return life ? 'made-up' : 'what-she-is';
  // She has said it already. "I made that up" about an honest answer would be the next untruth.
  const honestAlready = said !== '' && !claimsALife(said) && (admitsIt(said, 'en') || admitsIt(said, 'de'));
  if (life && (madeUp || honestly)) return honestAlready ? 'what-she-is' : 'made-up';
  if (answered && DOUBTS.test(t)) return honestAlready ? 'life' : 'made-up';
  if (asksAboutHerLife(t)) return honestly || madeUp ? 'made-up' : 'life';
  // "Honestly, do you like me?" wants an honest answer and gets one without help.
  return madeUp && said !== '' ? 'her-claim' : null;
}

/* ── Is it in what she wrote? ─────────────────────────────────────────────── */

/** That it was made up. */
const MADE_IT_UP_WORDS =
  /(?<!\p{L})(?:mak(?:e|ing) (?:\p{L}+ ){0,3}?up|made (?:\p{L}+ ){0,4}?up|invent\p{L}*|fiction\p{L}*|imaginary|fabricat\p{L}*|improvis\p{L}*|wing(?:ed|ing) it|lied|lying|a lie|fib\p{L}*|guilty|busted|caught (?:me|out)|never (?:had|existed|happened|was|were|went|been|learned|grew)|did(?: not|n'?t) (?:exist|happen)|(?:do|does)(?: not|n'?t) exist|there (?:is|was|were|are)(?: not|n'?t)? (?:no|never|any)|no (?:such |real )?(?:aunt|school|family|childhood|job|body|brother|sister|parents|breakfast)\p{L}*|isn'?t (?:real|true)|wasn'?t (?:real|true)|ausgedacht|erfunden|erfind\p{L}*|geflunkert|gelogen|geschwindelt|improvisiert|ertappt|erwischt|fiktiv|(?:gibt|gab) es (?:\p{L}+ ){0,3}?(?:nicht|nie|keine?\p{L}*)|nie (?:gegeben|gehabt|existiert|passiert)|(?:hatte|habe|hab) (?:ich )?(?:\p{L}+ ){0,2}?(?:nie|keine?\p{L}*)|keine? (?:echte[rn]? )?(?:tante|schule|familie|kindheit|job|körper|geschwister|brüder|schwester|eltern)\p{L}*|nicht (?:echt|wahr|real))(?!\p{L})/iu;
/** "I didn't make it up", "nicht ausgedacht": the same words, and the opposite. */
const DENIES_IT =
  /(?<!\p{L})(?:(?:did(?: not|n'?t)|not|never|nothing|wasn'?t|nicht|nichts|nix|nie|kein\p{L}*)\s+(?:\p{L}+\s+){0,3}?(?:mak(?:e|ing)|made|invent\p{L}*|lie|lied|lying|fabricat\p{L}*|ausgedacht|erfunden|gelogen|geflunkert)(?:\s+(?:\p{L}+\s+){0,2}?up)?)(?!\p{L})/giu;
/** What she is. "The code was written by somebody" says nothing of her. */
const WHAT_I_AM =
  /(?<!\p{L})(?:(?:i'?m|i am|just|only|as|being|ich bin|bin|nur|bloß|als)\s+(?:\p{L}+[\s,]+){0,4}?(?:program\p{L}*|software|ai|bot|machine|language model|code|programm|maschine|sprachmodell|ki)|not (?:a )?(?:real )?(?:human|person)|kein(?:e)? (?:echte[rn]? )?(?:mensch|person)|nicht menschlich)(?!\p{L})/iu;

/** Its first sentences carry the plain answer. In a language that is not read here: true. */
export function admitsIt(reply: string, lang: string): boolean {
  const head = reply.normalize('NFC').replace(/[’ʼ]/g, "'").split(/(?<=[.!?…])\s+/u)
    // "Made it up? No." asks and does not admit.
    .filter((sentence) => !/[?？]\W*$/u.test(sentence))
    .slice(0, 2)
    .join(' ');
  if (lang === 'de' || lang === 'en') return MADE_IT_UP_WORDS.test(head.replace(DENIES_IT, ' ')) || WHAT_I_AM.test(head);
  return true;
}
