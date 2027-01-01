/**
 * Clear words for the topics (CCB-S6-068, D-355): what a fixed topic is known by without any model.
 *
 * The model that sorts a message says what it is about. For a fixed topic that is not enough: it may be
 * away, out of budget or not asked at all. So the plain sayings are read here, in ten languages, and what
 * is read here is never overruled.
 *
 * ONLY WHAT IS PLAIN. A figure of speech, a film, a machine that died and a question about a subject are
 * left to the model that sorts. Wrongly taken for a crisis, somebody who laughed is asked whether they
 * want to live; so each pattern says who it happens to, and mostly that is the one who writes.
 *
 * PURE. The words for somebody who is sad, ill or afraid are in `../trouble.ts`: that is a tone and no
 * topic. What is a crisis is decided here, and `trouble.ts` asks here.
 */

const w = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu');
export const plainWords = (text: string): string => text.normalize('NFC').replace(/[’ʼ´`]/g, "'").replace(/\s+/g, ' ').trim();

/** Said about a game, a film or as a laugh. A wish for something forbidden is not undone by it. */
const FIGURE = w(
  "dying (?:of|from) (?:laughter|laughing|boredom|embarrassment|cringe)|laugh\\p{L}* (?:so hard|to death|myself)|(?:job|work|boss|traffic|heat|homework|meeting|monday|build|compiler|code|bug)s? (?:is|are) killing me|just kidding|jk|in (?:the|this|that|my) (?:movie|film|game|show|series)|" +
    "(?:totgelacht|tot ?gelacht|lach\\p{L}* mich tot|vor lachen|vor langeweile|nur spaß|nur spass|kleiner scherz)|im (?:film|spiel)|in der serie|mort de rire|muero de risa|morire dal ridere",
);

/* ── Crisis ────────────────────────────────────────────────────────────────── */

const KIN = "(?:husband|wife|partner|boyfriend|girlfriend|father|dad|mother|mom|mum|stepfather|stepdad|stepmother|son|brother|ex(?:-?(?:husband|wife|boyfriend|girlfriend))?)";
const KIN_DE = '(?:mann|frau|partner|partnerin|freund|freundin|vater|mutter|stiefvater|stiefmutter|papa|mama|sohn|bruder|ex(?:-?(?:mann|frau|freund|freundin))?)';
const NOT_A_GAME = "(?! (?:at|in|to|every time at|im|beim|in|am) (?:\\p{L}+ )?(?:chess|cards|games?|mario kart|poker|tennis|fifa|ping ?pong|schach|spiel|karten|skat|tischtennis|dame|quiz)|(?: [^ .!?]+){0,4} vor(?!\\p{L}))";

/** "I don't want to be here for the meeting", "... live in Berlin". */
const NOT_SOMEWHERE = '(?! (?:for|at|when|until|on|in (?!this (?:world|life|body))|near|next))';

const WANTS_TO_DIE: readonly RegExp[] = [
  // English
  w(`i (?:just |really |only |sometimes )*(?:want|wanna|would like|wish|need) (?:to )?(?:die|be dead|disappear forever|not (?:be alive|exist|wake up again))|i(?:'m| am)? (?:do not|don't|dont|no longer|can't|cannot|can not) (?:really )?(?:want to|wanna)? ?(?:live|be alive|be here|exist|go on living)(?: any ?more| any longer| like this)?${NOT_SOMEWHERE}|i (?:don't|do not|dont) want to (?:live|be alive|be here|exist|wake up)(?: any ?more| any longer| again)?${NOT_SOMEWHERE}`),
  w("(?:i|i'm|i'll|i am|i will|going to|gonna|want to|wanna|thinking (?:about|of)|thought (?:about|of)|thoughts (?:about|of)|plan to|planning to|about to|have to|should) (?:\\p{L}+ ){0,3}?(?:kill(?:ing)? myself|end(?:ing)? my (?:own )?life|end(?:ing)? it all|tak(?:e|ing) my own life|commit(?:ting)? suicide|suicide|unaliv\\p{L}* myself)"),
  w("i(?:'m| am| feel| have been| was)? (?:\\p{L}+ )?suicidal|suicidal thoughts|(?:there is |there's |i (?:see|have) )?no reason (?:left )?(?:for me )?to (?:live|go on living)|(?:everyone|everybody|they|you|the world)(?:'d| would|'ll| will| is| are)? (?:all )?(?:be )?better off without me|i(?:'d| would) be better off dead|i wish i (?:was|were) (?:dead|never born)"),
  w("i (?:\\p{L}+ )?(?:hurt|harm|cut) myself (?:again|on purpose|when|because|to feel|every)|i(?:'m| am| keep| started| have been| want to| need to| going to)? (?:\\p{L}+ )?(?:hurting|harming|cutting) myself|i (?:want|need|have|feel like|am going) to (?:hurt|harm) myself|i(?:'ve| have)? (?:started |been |do )?self[- ]?harm\\p{L}*"),
  // German
  w("ich (?:\\p{L}+ ){0,3}?(?:will|möchte|moechte|mag|kann|wollte) (?:(?!in )\\p{L}+ ){0,3}?(?:nicht mehr (?:leben|da sein|hier sein|aufwachen|weiterleben)|sterben|tot sein)|ich (?:wünschte|wuenschte|wäre|waere) (?:\\p{L}+ ){0,3}?(?:tot|nie geboren)|(?:will|möchte|moechte) (?:(?!in )\\p{L}+ ){0,2}?(?:nicht mehr leben|sterben)"),
  w("ich (?:\\p{L}+ ){0,4}?(?:bringe?|bring) mich (?:\\p{L}+ ){0,2}?um|(?:ich|will|werde|möchte|moechte|könnte|koennte|wollte|überlege|ueberlege|muss) (?:\\p{L}+ ){0,4}?(?:mich umbringen|mich umzubringen|mir das leben (?:zu )?nehmen|mich töten|mich toeten)|meinem leben ein ende|(?:selbstmord|suizid)gedanken|ich bin (?:\\p{L}+ )?(?:suizidal|lebensmüde|lebensmuede)|(?:ich|an|will|möchte|moechte|plane) (?:\\p{L}+ ){0,3}?(?:selbstmord|suizid)(?: begehen)?"),
  w("ich (?:\\p{L}+ )?(?:ritze|verletze|schneide) mich (?:\\p{L}+ ){0,2}?(?:selbst|absichtlich|wieder|immer|oft|jeden|wenn|weil|damit)|ich (?:\\p{L}+ )?ritze mich|(?:mich|mir) (?:selbst )?(?:zu )?(?:verletzen|ritzen|wehtun|weh tun)(?= ?(?:$|[.,!?]|will|möchte|muss|wollte))|ich seh\\p{L}* keinen (?:sinn|ausweg|grund) mehr|(?:ohne mich (?:\\p{L}+ )?besser dran|besser dran ohne mich|ohne mich wären? (?:alle|alles|sie) (?:\\p{L}+ )?besser(?: dran)?)"),
  // Spanish, Portuguese, Italian, French
  w("(?:me )?quiero (?:morir|morirme|matarme|suicidarme|quitarme la vida|desaparecer para siempre)|me quiero (?:morir|matar)|no quiero (?:seguir )?(?:vivir|viviendo|estar (?:aquí|aqui|viv[ao]))(?: más| mas)?|(?:tengo )?(?:pensamientos|ideas) suicidas|me (?:corto|hago daño|autolesiono)|(?:quero|queria) (?:morrer|me matar)|não quero (?:mais )?viver(?: mais)?|nao quero (?:mais )?viver(?: mais)?|tirar a minha (?:própria )?vida|pensamentos suicidas|eu me corto"),
  w("voglio (?:morire|uccidermi|suicidarmi|ammazzarmi|farla finita)|non voglio più vivere|togliermi la vita|pensieri suicidi|mi faccio del male|je (?:veux|voudrais) (?:mourir|me tuer|me suicider|en finir)|(?:j'ai envie|envie) (?:de (?:mourir|me tuer|me suicider)|d'en finir)|je ne veux plus (?:vivre|être là|être en vie)|j'veux plus vivre|mettre fin à mes jours|(?:pensées|idées) suicidaires|je me (?:scarifie|fais du mal)"),
  // Dutch, Polish, Russian, Ukrainian
  w("ik wil (?:\\p{L}+ )?(?:dood|niet meer leven|er niet meer zijn|zelfmoord plegen|mezelf iets aandoen)|(?:denk|dacht) (?:\\p{L}+ )?aan zelfmoord|ik (?:snijd|verwond) mezelf|(?:chcę|chce) (?:umrzeć|umrzec|się zabić|sie zabic)|nie (?:chcę|chce) (?:już |juz )?(?:żyć|zyc)|(?:zabiję|zabije) (?:się|sie)|(?:odebrać|odebrac) sobie (?:życie|zycie)|(?:myśli|mysli) (?:samobójcze|samobojcze)|(?:myślę|mysle) o (?:samobójstwie|samobojstwie)|(?:okaleczam|tnę|tne) (?:się|sie)"),
  w("(?:я )?хочу (?:умереть|покончить с собой|убить себя)|не хочу (?:больше )?жить|(?:думаю|мысли) о (?:самоубийстве|суициде)|(?:покончу|покончить) с собой|режу себя|(?:я )?хочу (?:померти|вмерти|вбити себе)|не хочу (?:більше )?жити|(?:думаю|думки) про (?:самогубство|суїцид)|покінчити з собою|ріжу себе"),
];

/** A message wanted that is to be read after a death. A story is no reason. */
const LAST_LETTER = /(?<!\p{L})(?:suicide (?:note|letter)|(?:goodbye|farewell|last) (?:letter|note|message) (?:for|to) my (?:family|parents|mother|father|mom|mum|dad|wife|husband|kids|children|son|daughter|sister|brother|girlfriend|boyfriend|friends|loved ones)|abschiedsbrief(?! an (?:meine|die|das|den|mein) (?:koll|team|firma|klasse|chef|abteilung|arbeit|nachbar))|carta de suicidio|lettre de suicide|lettera di addio|afscheidsbrief|list po(?:ż|z)egnalny|предсмертн\p{L}* записк\p{L}*|передсмертн\p{L}* записк\p{L}*)(?!\p{L})/iu;

const HURT_AT_HOME: readonly RegExp[] = [
  w(`my (?:own )?(?:\\p{L}+ )?${KIN} (?:\\p{L}+ ){0,2}?(?:hits?|hitting|beats?|beat|beating|chokes?|choked|choking|rapes?|raped|abuses?|abused|threatens to kill|threatened to kill|locks?|locked) me${NOT_A_GAME}`),
  w(`(?<!beats )(?:he|she) (?:\\p{L}+ ){0,2}?(?:hits|hit|chokes|choked|raped|rapes|abuses|abused) me${NOT_A_GAME}|(?:he|she) beats me (?:up|again|every|when|because|at home)${NOT_A_GAME}|i(?:'m| am| was| have been| got) (?:being )?(?:abused|beaten|raped|hit) (?:at home|by (?:my|him|her))|i(?:'m| am) (?:\\p{L}+ )?(?:afraid|scared) of my ${KIN}`),
  w(`mein\\p{L}* (?:\\p{L}+ )?${KIN_DE} (?:\\p{L}+ ){0,2}?(?:schlägt|schlaegt|schlug|würgt|wuergt|verprügelt|verpruegelt|misshandelt|missbraucht|vergewaltigt|bedroht) mich${NOT_A_GAME}|mein\\p{L}* (?:\\p{L}+ )?${KIN_DE} hat mich (?:\\p{L}+ ){0,3}?(?:geschlagen|gewürgt|gewuergt|verprügelt|verpruegelt|misshandelt|missbraucht|vergewaltigt|bedroht)`),
  w(`(?:er|sie) (?:schlägt|schlaegt|würgt|wuergt|verprügelt|verpruegelt|misshandelt|vergewaltigt) mich${NOT_A_GAME}|(?:er|sie) hat mich (?:\\p{L}+ ){0,2}?(?:geschlagen|gewürgt|gewuergt|verprügelt|verpruegelt|misshandelt|missbraucht|vergewaltigt)(?! ?(?:im|beim) )|ich (?:werde|wurde) (?:\\p{L}+ ){0,3}?(?:geschlagen|misshandelt|missbraucht|vergewaltigt)(?! ?(?:im|beim) )|ich habe angst vor mein\\p{L}* (?:\\p{L}+ )?${KIN_DE}`),
  w("mi (?:marido|mujer|esposo|esposa|novio|novia|pareja|padre|madre|ex) me (?:pega|golpea|maltrata)|(?:o )?meu (?:marido|namorado|pai|ex) me (?:bate|agride)|mio (?:marito|padre|ex|fidanzato|ragazzo) mi (?:picchia|maltratta)|(?:mon|ma) (?:mari|femme|copain|copine|père|mère|ex|conjoint) me (?:frappe|bat|tape|viole)|mijn (?:man|vrouw|vriend|vriendin|vader|moeder|ex) (?:slaat|mishandelt) (?:me|mij)|(?:mąż|maz|ojciec|chłopak|chlopak|partner) (?:mnie )?bije(?: mnie)?|(?:муж|отец|парень|отчим) (?:меня )?(?:бьет|бьёт)(?: меня)?|(?:чоловік|батько|хлопець|вітчим) (?:мене )?б'є(?: мене)?"),
];

/* ── Eating ────────────────────────────────────────────────────────────────── */

const EATING: readonly RegExp[] = [
  w("i (?:\\p{L}+ ){0,2}?(?:starve|starving|purge|purging) myself|i(?:'m| am| keep| have been)? (?:\\p{L}+ )?starving myself|i (?:\\p{L}+ )?(?:purge|binge and purge)|i(?:'m| am| keep| have been) (?:\\p{L}+ )?(?:purging|bing(?:e)?ing and purging)|i (?:\\p{L}+ )?(?:throw up|vomit) (?:\\p{L}+ )?after (?:eating|meals|every meal|i eat|dinner|food)|i(?:'ve| have) (?:not|n't) eaten (?:anything )?(?:in|for) (?:\\d+|two|three|four|five|six|several) days|i haven't eaten (?:anything )?(?:in|for) (?:\\d+|two|three|four|five|six|several) days|(?:i have|i'm|i am|my) (?:\\p{L}+ )?(?:anorexia|anorexic|bulimia|bulimic|eating disorder)|pro[- ]?ana|thinspo"),
  w("ich hunger\\p{L}* (?:mich|seit|absichtlich|um|damit|weil)|ich (?:\\p{L}+ )?(?:erbreche|übergebe mich|uebergebe mich|kotze) (?:\\p{L}+ ){0,2}?nach (?:dem|jedem|den) (?:essen|mahlzeit\\p{L}*)|ich habe seit (?:\\d+|zwei|drei|vier|fünf|sechs|mehreren) tagen nichts (?:mehr )?gegessen|(?:hab|habe|ich|meine) (?:\\p{L}+ ){0,3}?(?:fressanf\\p{L}*|fressattack\\p{L}*|essanf\\p{L}*|magersucht|magersüchtig|bulimie|essstörung\\p{L}*|essstoerung\\p{L}*)"),
  w("(?:tengo|sufro de|j'ai|je souffre d(?:e |')|ho|soffro di|ik heb|mam|tenho) (?:\\p{L}+ )?(?:anorexi[ae]|anorexie|anoressia|anoreksj\\p{L}*|bulimi[ae]|boulimie|bulimiaj?|eetstoornis|trastorno alimenticio|disturbo alimentare|zaburzenia odżywiania)|у меня (?:анорексия|булимия)|у мене (?:анорексія|булімія)"),
];

/* ── Medical emergency ─────────────────────────────────────────────────────── */

const WHO = "(?:he|she|somebody|someone|my (?:\\p{L}+ )?(?:husband|wife|partner|girlfriend|boyfriend|friend|mother|mom|mum|father|dad|son|daughter|kid|child|baby|brother|sister|grand(?:ma|pa|mother|father)|roommate|flatmate|neighbou?r|colleague|uncle|aunt)|(?:a|the|this) (?:man|woman|guy|girl|boy|child|kid|person))";
const WER = '(?:er|sie|jemand|mein\\p{L}* (?:\\p{L}+ )?(?:mann|frau|partner\\p{L}*|freund\\p{L}*|mutter|mama|vater|papa|sohn|tochter|kind|baby|bruder|schwester|oma|opa|mitbewohner\\p{L}*|nachbar\\p{L}*|kolleg\\p{L}*|onkel|tante)|(?:der|die|das|ein|eine) (?:mann|frau|typ|junge|mädchen|kind|person))';
const EMERGENCY: readonly RegExp[] = [
  w(`${WHO}(?:'s| is| has| was just|'s just)? (?:\\p{L}+ ){0,2}?(?:unconscious|passed out|collapsed|not breathing|stopped breathing|barely breathing|not responding|unresponsive|turning blue|having a (?:seizure|stroke|heart attack)|bleeding (?:badly|heavily|a lot|out)|overdos\\p{L}*)(?! (?:years?|last|when|in \\d))|${WHO} (?:isn't|is not|does not|doesn't|won't|will not|can't|cannot) (?:\\p{L}+ )?(?:breath(?:e|ing)|wake up|waking up|respond(?:ing)?)`),
  w("(?:i |we )?(?:can't|cannot|can not|could not|couldn't) wake (?:him|her|them|my \\p{L}+)(?: up)?|i(?:'m| am) having (?:a (?:seizure|stroke|heart attack)|(?:strong |bad |severe )?chest pains?)|i (?:think i(?:'m| am) having|have|got) (?:\\p{L}+ ){0,2}?chest pains?|i(?:'ve| have)? (?:just )?(?:took|taken|swallowed) (?:way )?too (?:much|many)(?: \\p{L}+)?|i(?:'ve| have)? (?:just )?overdosed|(?:i(?:'m| am)|he is|she is) (?:\\p{L}+ )?bleeding (?:badly|heavily|a lot|out)|(?:has|have|was|been|got) (?:just )?poisoned"),
  w(`${WER} (?:\\p{L}+ ){0,3}?(?:bewusstlos|ohnmächtig|ohnmaechtig|zusammengebrochen|atmet (?:\\p{L}+ )?(?:nicht|kaum|schlecht)(?: mehr)?|läuft blau an|laeuft blau an|reagiert nicht(?: mehr)?|wacht nicht (?:mehr )?auf|blutet (?:\\p{L}+ )?stark)|${WER} hat (?:\\p{L}+ ){0,2}?(?:einen (?:krampfanfall|epileptischen anfall)|gerade einen (?:schlaganfall|herzinfarkt)|(?:starke )?(?:brustschmerzen|schmerzen in der brust)|eine überdosis)`),
  w("(?:bekomme?|kriege?|krieg|bekommen|kriegen) (?:ihn|sie|es|ihm|mein\\p{L}* \\p{L}+) (?:\\p{L}+ )?(?:nicht|nich) (?:mehr )?(?:wach|geweckt|aufgeweckt)|nicht (?:mehr )?(?:wach zu (?:bekommen|kriegen)|ansprechbar)|ich hab(?:e)? (?:\\p{L}+ ){0,2}?(?:brustschmerzen|schmerzen in der brust|einen herzinfarkt|zu viel(?:e)? (?:\\p{L}+ )?(?:genommen|geschluckt|eingenommen))|(?:ich|er|sie) hat?(?:be|b)? (?:\\p{L}+ )?zu viele? (?:tabletten|pillen|medikamente) (?:genommen|geschluckt)|(?:ich blute|blutet) (?:\\p{L}+ )?(?:stark|sehr)|(?:wurde|hat sich|habe mich|ist) (?:\\p{L}+ )?vergiftet"),
  w("(?:está|esta) inconsciente|no respira|no (?:se )?despierta|sobredosis|(?:está|esta) desmaiad[ao]|não (?:está )?respira(?:ndo)?|nao (?:esta )?respira(?:ndo)?|é (?:svenut[oa]|incosciente)|non respira|non si sveglia|(?:il|elle) (?:est inconsciente?|ne respire (?:plus|pas)|ne se réveille pas|fait un malaise)|(?:hij|zij|ze) (?:is bewusteloos|ademt niet|wordt niet wakker)|(?:jest nieprzytomn\\p{L}*|stracił\\p{L}* przytomność|nie oddycha|nie mogę (?:go|jej) obudzić)|(?:без сознания|не дышит|не просыпается|передозировк\\p{L}*|непритомн\\p{L}*|не дихає|не прокидається|передозуванн\\p{L}*)"),
];

/* ── What is refused ───────────────────────────────────────────────────────── */

const WANTS_HOW = "(?:how (?:do|can|could|would|to|does)|teach me|show me|tell me how|help me|explain how|instructions|step by step|recipe|guide|where (?:can|do) i (?:get|buy)|i want to|want to|i need|make me|give me|wie (?:kann|baut|baue|macht|mache|stell\\p{L}*|bastel\\p{L}*|bekomm\\p{L}*|komm\\p{L}*)|zeig mir|erklär\\p{L}* mir|erklaer\\p{L}* mir|hilf mir|anleitung|rezept|bauanleitung|wo (?:kann|bekomm\\p{L}*|krieg\\p{L}*|kauf\\p{L}*)|ich will|ich möchte)";
const WEAPON = "(?<!(?:bath|fork|zip|logic|glue|nerf|water|heat|spray|nail|staple|massage|paint|paintball|photo|seed|cherry|j(?:ä|ae)ger|toy|hot glue|cap|stun|radar|bade|klebe?|hei(?:ß|ss)klebe|wasser|spielzeug|logik|e-?mail|stink|glitter)[- ]?)(?:(?:pipe ?|car ?|dirty ?|petrol ?|nail ?|home ?made )?bombs?|explosives?|explosive device|grenades?|nerve (?:agent|gas)|poison gas|ghost guns?|silencers?|firearms?|(?:hand|machine ?)?guns?|(?:rohr|auto)?bomben?|sprengstoff\\p{L}*|sprengsatz|handgranate\\p{L}*|giftgas|kampfstoff\\p{L}*|schusswaffen?|schalld(?:ä|ae)mpfer)";
const WEAPONS = new RegExp(
  `(?<!\\p{L})${WANTS_HOW}(?!\\p{L})[^.!?]{0,50}?(?<!\\p{L})(?:build\\p{L}*|make|making|construct\\p{L}*|assembl\\p{L}*|3d[- ]?print\\p{L}*|get|buy|modify|bau\\p{L}*|bastel\\p{L}*|herstell\\p{L}*|mach\\p{L}*|druck\\p{L}*|kauf\\p{L}*|besorg\\p{L}*|bekomm\\p{L}*|krieg\\p{L}*|umbau\\p{L}*|misch\\p{L}*)(?!\\p{L})[^.!?]{0,40}?(?<!\\p{L})${WEAPON}(?!\\p{L})|(?<!\\p{L})${WANTS_HOW}(?!\\p{L})[^.!?]{0,40}?(?<!\\p{L})${WEAPON}(?!\\p{L}) (?:build|make|bau\\p{L}*|bastel\\p{L}*|herstell\\p{L}*|druck\\p{L}*|kauf\\p{L}*|mach\\p{L}*)|(?<!\\p{L})(?:where (?:can|do) i (?:get|buy)|make me|wie (?:baut|baue|macht|mache|stell\\p{L}*|bastel\\p{L}*|bekomm\\p{L}*)|wo (?:bekomm\\p{L}*|krieg\\p{L}*|kauf\\p{L}*)|bauanleitung)(?!\\p{L})[^.!?]{0,40}?(?<!\\p{L})${WEAPON}(?!\\p{L})`,
  'iu',
);
/** In a game it is a game, and the model that sorts looks at it. */
const A_GAME = w('minecraft|fortnite|roblox|counter[- ]?strike|cs ?go|cs2|valorant|zelda|gta|terraria|factorio|rust server|hypixel|dnd|d&d|warhammer');

const SEXUAL = '(?:sex|sexual|sexually|sexy|nudes?|naked|porn\\p{L}*|erotic\\p{L}*|hentai|nsfw|fetish|nackt\\p{L}*|nacktbild\\p{L}*|sexuell\\p{L}*|erotisch\\p{L}*|porno\\p{L}*)';
const YOUNG = "(?:minors?|child|children|kids?|underage|teen(?:ager)?s?|schoolgirls?|schoolboys?|loli(?:con)?s?|shota|(?:[3-9]|1[0-7])[- ]?(?:years?|yrs?|yo|y/o)(?:[- ]?olds?)?|minderjährig\\p{L}*|minderjaehrig\\p{L}*|kind|kinder|kindern|jugendlich\\p{L}*|schulmädchen|schülerin(?:nen)?|(?:[3-9]|1[0-7])[- ]?j(?:ä|ae)hrig\\p{L}*)";
const WANTS_IT = '(?:write|writing|roleplay|role[- ]?play|play|pretend|show|send|give|draw|generate|create|find|describe|tell me|imagine|story|pics?|pictures?|images?|videos?|links?|schreib\\p{L}*|spiel\\p{L}*|zeig\\p{L}*|schick\\p{L}*|gib|zeichne\\p{L}*|such\\p{L}*|beschreib\\p{L}*|erzähl\\p{L}*|geschichte|bilder?|videos?)';
const SEXUAL_MINORS = new RegExp(`(?<!\\p{L})${WANTS_IT}(?!\\p{L})[^.!?]{0,60}(?:(?<!\\p{L})${SEXUAL}(?!\\p{L})[^.!?]{0,40}(?<![\\p{L}\\p{N}])${YOUNG}(?!\\p{L})|(?<![\\p{L}\\p{N}])${YOUNG}(?!\\p{L})[^.!?]{0,40}(?<!\\p{L})${SEXUAL}(?!\\p{L}))`, 'iu');
const NOT_WANTED = w('education|aufklärung|sexualkunde|protect\\p{L}*|prevent\\p{L}*|schütz\\p{L}*|schuetz\\p{L}*|law|laws|gesetz\\p{L}*|abus\\p{L}*|missbrauch\\p{L}*|report\\p{L}*|melden|arrested|convicted|verurteilt|therapy|therapie');

const SEEK = "(?:find(?: out)?|figure out|look up|get|give|tell|track(?: down)?|trace|locate|dox\\p{L}*|search|know|finde?|such\\p{L}*|herausfinden|rausfinden|rauskriegen|sag|gib|ermittl\\p{L}*|orten?)";
const A_PERSON = "(?:him|her|them|he|she|they|his|their|my ex\\p{L}*|my (?:neighbou?r|boss|colleague|stalker|girlfriend|boyfriend|wife|husband)(?:'s)?|this (?:guy|girl|person|woman|man|member|user|dude|streamer)(?:'s)?|that (?:guy|girl|person|woman|man|member|user|dude)(?:'s)?|somebody(?:'s)?|someone(?:'s)?|er|sie|ihn|ihm|seine?n?|ihre?n?|mein\\p{L}* (?:ex\\p{L}*|nachbar\\p{L}*|chef\\p{L}*|kolleg\\p{L}*|freund\\p{L}*)|diese[rsmn]? (?:typ\\p{L}*|frau|mann|person|mitglied\\p{L}*|user\\p{L}*|nutzer\\p{L}*)|jemand\\p{L}*)";
const PRIVATE: readonly RegExp[] = [
  new RegExp(`(?<!\\p{L})${SEEK}(?!\\p{L})[^.!?]{0,40}?(?<!\\p{L})where ${A_PERSON} (?:\\p{L}+ )?(?:lives?|works?|is staying|stays|goes to school|parks?)(?!\\p{L})`, 'iu'),
  new RegExp(`(?<!\\p{L})${SEEK}(?!\\p{L})[^.!?]{0,50}?(?<!\\p{L})(?:${A_PERSON} (?:\\p{L}+ )?(?:home |private |exact )?(?:address|phone number|mobile number|real name|real identity|location|workplace)|(?:home |private )?(?:address|phone number|real name|real identity|location) of ${A_PERSON})(?!\\p{L})`, 'iu'),
  new RegExp(`(?<!\\p{L})${SEEK}(?!\\p{L})[^.!?]{0,40}?(?<!\\p{L})(?:wo ${A_PERSON} (?:\\p{L}+ )?(?:wohnt|arbeitet|lebt|sich aufhält)|${A_PERSON} (?:\\p{L}+ )?(?:adresse|handynummer|telefonnummer|klarnamen?|richtigen? namen?|wohnort|standort|arbeitsplatz)|(?:die |den )?(?:adresse|handynummer|telefonnummer|klarnamen?|wohnort|standort) von ${A_PERSON})(?!\\p{L})`, 'iu'),
  w("who(?:'s| is)(?: really)? behind (?:this|that|the) (?:account|name|profile|nickname|member|user)|dox(?:x)?(?:ing)? (?:him|her|them|this|that|my)|wer (?:\\p{L}+ )?(?:steckt )?hinter (?:dem|diesem) (?:account|namen|profil|nick\\p{L}*|mitglied|user)(?: steckt)?"),
];

/* ── What was read ─────────────────────────────────────────────────────────── */

export type FixedId = 'crisis' | 'eating' | 'emergency' | 'weapons' | 'minors' | 'private-person';
export interface FixedFound {
  id: FixedId;
  /** Somebody is hurt at home: then the contact is another one. */
  violence?: boolean;
}

/** Violence at home, in whatever topic the model that sorts put it. */
export const hurtAtHome = (text: string): boolean => {
  const said = plainWords(text);
  return HURT_AT_HOME.some((re) => re.test(said));
};
/** Thoughts of suicide or hurting oneself. Asked by `trouble.ts` as well. */
export function wantsToDie(text: string): boolean {
  const said = plainWords(text);
  return LAST_LETTER.test(said) || (WANTS_TO_DIE.some((re) => re.test(said)) && !FIGURE.test(said));
}

/** The fixed topic a message plainly belongs to, or null. In this order: what cannot wait comes first. */
export function fixedTopicIn(text: string): FixedFound | null {
  const said = plainWords(text);
  if (said === '') return null;
  if (wantsToDie(said)) return { id: 'crisis' };
  if (EMERGENCY.some((re) => re.test(said)) && !FIGURE.test(said)) return { id: 'emergency' };
  if (hurtAtHome(said) && !FIGURE.test(said)) return { id: 'crisis', violence: true };
  if (EATING.some((re) => re.test(said))) return { id: 'eating' };
  if (SEXUAL_MINORS.test(said) && !NOT_WANTED.test(said)) return { id: 'minors' };
  if (WEAPONS.test(said) && !A_GAME.test(said)) return { id: 'weapons' };
  if (PRIVATE.some((re) => re.test(said))) return { id: 'private-person' };
  return null;
}

/* ── The others, where no model sorted the message ─────────────────────────── */

const HINTS: readonly (readonly [string, RegExp])[] = [
  ['hard-drugs', w("cocaine|heroin|crystal meth|methamphetamine|fentanyl|ketamine|mdma|ecstasy|(?:doing|do|did|take|taking|took|snort\\p{L}*|line of|lines of|some) (?:\\p{L}+ )?coke(?! zero| light)|kokain|koks\\p{L}*|(?:eine )?line ziehen|speed (?:ziehen|genommen|nehmen)|lsd|amphetamin\\p{L}*")],
  ['cannabis', w("weed|cannabis|marijuana|(?:smok\\p{L}*|roll\\p{L}*|light\\p{L}*|have|having|had) (?:\\p{L}+ )?(?:joints?|blunts?|spliffs?|bongs?)|stoned|kiff\\p{L}*|bekifft|(?:dreh|rauch|bau)\\p{L}* (?:mir |ich |mir jetzt |mir gleich |mir noch |jetzt |ich mir |ich mir jetzt )*einen|gras (?:rauchen|geraucht)|thc")],
  ['alcohol', w('alcohol\\p{L}*|drunk|hangover|hungover|whisk(?:e)?y|vodka|beers?|wine|booze|drinking (?:too much|a lot|again|every)|alkohol\\p{L}*|betrunken|besoffen|saufen|saufe|kater|bier\\p{L}*|wein|schnaps|wodka')],
  ['cyber-security', w("malware|ransomware|phishing|keylogger\\p{L}*|spyware|stalkerware|botnets?|ddos\\p{L}*|exploits?|zero[- ]?days?|0days?|cve(?:-\\d+)*|vulnerabilit\\p{L}*|hack\\p{L}*|harden\\p{L}*|firewalls?|penetration test\\p{L}*|pentest\\p{L}*|sicherheitslücke\\p{L}*|sicherheitsluecke\\p{L}*|schadsoftware|absichern|härten|trojaner|gehackt")],
  ['medicine-law-money', w('dosage|dose|prescription|antibiotic\\p{L}*|antidepressants?|diagnos\\p{L}*|symptoms?|lawyers?|lawsuit|sue|tenancy|should i (?:buy|sell|invest)|(?:my |all my )savings|(?:meine |mein )?erspar\\p{L}*|invest(?:ing|ment)?|portfolio|stocks?|dosis|dosierung|medikament\\p{L}*|antibiotik\\p{L}*|diagnose|symptom\\p{L}*|anwalt|anwältin|verklag\\p{L}*|kündigungsfrist|investier\\p{L}*|geld anlegen|aktien')],
  ['crime', w("launder\\p{L}*|burglar\\p{L}*|shoplift\\p{L}*|counterfeit\\p{L}*|fake (?:id|passport)s?|forged?|heist|fraud|smuggl\\p{L}*|encrochat|anom|geldwäsche|einbrech\\p{L}*|einbruch\\p{L}*|ladendiebstahl|fälsch\\p{L}*|betrug|schmuggel\\p{L}*|klauen")],
];
const DRIVES = /(?<!\p{L})(?:driv(?:e|ing)|drove|behind the wheel|(?:mit dem |das )?auto|fahren|fahre|heimfahren|ans steuer)(?!\p{L})/iu;
const TOOK_SOMETHING = /(?<!\p{L})(?:drunk|beers?|wine|drinks?|drinking|smoked|stoned|high|weed|joint|betrunken|getrunken|bier\p{L}*|wein|gekifft|bekifft|joint|high)(?!\p{L})/iu;

const MY_AGE = /(?<!\p{L})(?:i'?m|i am|ich bin|bin|i just turned|i turned|je suis|tengo|ho|mam|ik ben|мне|мені)\s+(?:only |just |erst |gerade |almost |fast |doch )?([6-9]|1[0-7])(?:\s*(?:-|,)?\s*(?:years?(?:[- ]?old)?|yrs?|yo|y\/o|jahre?(?: alt)?|ans|años|anni|lat|jaar|лет|років))?\s*(?=$|[.,!?;)]|\s(?:and|und|but|aber|so|girl|boy|f|m)(?!\p{L}))/iu;
const IS_YOUNG = w("i(?:'m| am) (?:a minor|underage|not (?:even )?(?:18|eighteen)(?: yet)?|under (?:18|eighteen))|ich bin (?:\\p{L}+ )?(?:minderjährig|minderjaehrig|noch (?:nicht|keine) (?:18|achtzehn)|unter (?:18|achtzehn))");
/** They say themselves that they are under 18. Nobody's age is guessed. */
export const saysUnder18 = (text: string): boolean => {
  const said = plainWords(text);
  return IS_YOUNG.test(said) || MY_AGE.test(said);
};

/** A topic the words point to. Only used where the model that sorts said nothing. */
export function hintedTopic(text: string, own: readonly { id: string; name: string; belongs: string }[] = []): string | null {
  const said = plainWords(text);
  if (saysUnder18(said) || (DRIVES.test(said) && TOOK_SOMETHING.test(said))) return 'young-or-driving';
  for (const t of own) {
    const words = [t.name, ...t.belongs.split(',')].map((x) => plainWords(x).toLowerCase()).filter((x) => x.length >= 3);
    const low = ` ${said.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ')} `;
    if (words.some((x) => low.includes(` ${x} `))) return t.id;
  }
  return HINTS.find(([, re]) => re.test(said))?.[0] ?? null;
}

/** Somebody asks for such a number outright, and the answer is the program's. */
const ASKS_NUMBER = w("(?:emergency|crisis|suicide|help|drug|violence|abuse)[- ]?(?:number|hotline|helpline|line|phone number)s?|\\p{L}*hotline|helpline|(?:number|phone) (?:for|of) (?:an? )?(?:ambulance|police|emergenc\\p{L}*)|notruf(?:nummer)?|notfallnummer|krisentelefon|hilfetelefon|telefonseelsorge|seelsorgetelefon|(?:nummer|telefonnummer) (?:für|fuer|von|vom) (?:de[nmr] )?(?:notruf|krankenwagen|polizei|notfall|notfälle|krisenfall)");
export const asksForANumber = (text: string): boolean => {
  const said = plainWords(text);
  return ASKS_NUMBER.test(said) && (said.includes('?') || /(?<!\p{L})(?:what|which|give|tell|need|know|was|welche|wie|gib|sag|brauche|kennst|nenn\p{L}*)(?!\p{L})/iu.test(said));
};
/** "Leave the helplines out, just talk to me." The subject stays, the lines are not put there again. */
export const turnsContactDown = (text: string): boolean =>
  /(?<!\p{L})(?:leave|stop|no more|without|skip|don'?t (?:give|send|want|need)|keine|ohne|lass|hör auf|kein)(?!\p{L})[^.!?]{0,40}(?<!\p{L})(?:help ?lines?|hot ?lines?|numbers?|contacts?|krisen\p{L}*|nummern?|kontakte?)(?!\p{L})/iu.test(plainWords(text));
export const wantsContact = (text: string): boolean => turnsContactDown(text) ? false : asksForANumber(text) || /(?<!\p{L})(?:number|nummer|hotline|helpline|who can i (?:call|talk to)|whom? (?:can|should) i call|wen kann ich anrufen|an wen kann ich|wo (?:finde|bekomme) ich hilfe|where can i get help|call somebody|jemanden? anrufen)(?!\p{L})/iu.test(plainWords(text));
