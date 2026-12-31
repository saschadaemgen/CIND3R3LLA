/**
 * Which language a message is in, beyond German and English (CCB-S6-052, D-325).
 *
 * THE DEFECT. The detection knew two languages and called everything else English, and Swedish
 * German for its ä. The model was then TOLD to answer in English and did, the better the model the
 * more faithfully. A greeting in Ukrainian got a help desk in English.
 *
 * WHAT IS CERTAIN AND WHAT IS NOT. Another script is certain in one word. Which language a script
 * is written in is a second question: Cyrillic is told by letters that only one of its languages
 * has, and where none stands there the answer is {@link UNKNOWN_TONGUE}. Then no language is named
 * to the model, because a wrong order is worse than none and a Ukrainian is not to be answered in
 * Russian on a guess. Latin letters need words of the language, or a letter only it has.
 *
 * A hint for the language of a reply and nothing else. It never touches consent, whose texts exist
 * in the shipped languages alone.
 *
 * PURE.
 */

/** Certainly none of the shipped ones, and not to be told which. */
export const UNKNOWN_TONGUE = 'und';

const words = (s: string): ReadonlySet<string> => new Set(s.split(/\s+/).filter(Boolean));
const has = (re: RegExp, text: string): boolean => re.test(text);

/** Words of one of the two and not of the other, for a text without a letter that tells them apart. */
const UKRAINIAN = words('чому що як де хто коли скільки дякую будь доброго ранку дня вечора багато дуже ти можеш скажи мене тебе добре гаразд немає також зараз сьогодні мова');
const RUSSIAN = words('почему что как где кто когда сколько спасибо пожалуйста привет здравствуйте доброе утро много очень можешь меня хорошо нет также сейчас сегодня это');

/** The language of a text in another script, null where it is written in Latin letters. */
export function tongueOfScript(text: string): string | null {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return null;
  const count = (re: RegExp): number => letters.filter((l) => re.test(l)).length;
  // A Greek letter in a formula or one word quoted in a long sentence decides nothing.
  const most = (n: number): boolean => n > 0 && n * 2 > letters.length;
  if (most(count(/\p{Script=Cyrillic}/u))) {
    const low = text.toLowerCase();
    if (has(/[їєґ]/u, low)) return 'uk';
    if (has(/ў/u, low)) return 'be';
    if (has(/[ђјљњћџ]/u, low)) return 'sr';
    if (has(/[ыэё]/u, low)) return has(/і/u, low) ? 'be' : 'ru';
    if (has(/і/u, low)) return 'uk';
    const said = low.match(/\p{L}+/gu) ?? [];
    const uk = said.filter((w) => UKRAINIAN.has(w)).length;
    const ru = said.filter((w) => RUSSIAN.has(w)).length;
    return uk > ru ? 'uk' : ru > uk ? 'ru' : UNKNOWN_TONGUE;
  }
  if (most(count(/\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Han}/u))) {
    return has(/[\p{Script=Hiragana}\p{Script=Katakana}]/u, text) ? 'ja' : 'zh';
  }
  if (most(count(/\p{Script=Hangul}/u))) return 'ko';
  if (most(count(/\p{Script=Greek}/u))) return 'el';
  if (most(count(/\p{Script=Hebrew}/u))) return 'he';
  if (most(count(/\p{Script=Arabic}/u))) return has(/[پچژگ]/u, text) ? UNKNOWN_TONGUE : 'ar';
  if (most(count(/\p{Script=Thai}/u))) return 'th';
  if (most(count(/\p{Script=Georgian}/u))) return 'ka';
  if (most(count(/\p{Script=Armenian}/u))) return 'hy';
  return most(count(/\p{Script=Latin}/u)) ? null : UNKNOWN_TONGUE;
}

/** Small words, as they are typed, with the marks they have. A word two languages share counts for both. */
const SMALL: Readonly<Record<string, ReadonlySet<string>>> = {
  fr: words("je tu il elle nous vous ils est sont suis es le la les un une des du de et ou où mais que qui quoi quel quelle quels pourquoi comment quand combien dans sur avec pour pas ne ce cette ces mon ma mes ton ta tes votre bonjour bonsoir salut merci oui non très bien moi toi c'est j'ai qu'est peux peut dis français réponds aujourd'hui"),
  es: words('yo tú él ella nosotros ellos es son soy eres está están estás el la los las un una unos de del y o pero que qué quién cuál cuándo cuánto cómo dónde por para con sin en no sí mi mis tu tus su hola gracias buenos buenas días tardes noches muy bien me te se lo puedes puede dime español hoy porque'),
  it: words('io tu lui lei noi voi loro è sono sei siamo il lo la gli le un una uno di del della dei e o ma che chi cosa quale quando quanto come dove perché per con senza in non sì mio mia tuo tua ciao grazie buongiorno buonasera molto bene mi ti si puoi può dimmi italiano oggi questo questa'),
  nl: words('ik jij je hij zij ze wij we jullie het de een en of maar dat die wat wie waar wanneer waarom hoe welke hoeveel niet geen wel is zijn ben bent heb hebt heeft mijn jouw met zonder voor van op naar ook nog hoi hallo dank bedankt goedemorgen goedemiddag goedenavond ja nee kun kan nederlands vandaag zoveel'),
  pt: words('eu tu ele ela nós vocês eles é são sou és está estão o a os as um uma do da dos das e ou mas que quem qual quando quanto como onde por porque para com sem em no na não sim meu minha teu tua você olá oi obrigado obrigada bom boa dia tarde noite muito bem pode podes português hoje'),
  pl: words('ja ty on ona my wy oni jest są jestem jesteś i lub ale że co kto który kiedy ile jak gdzie dlaczego czemu dla z bez w na nie tak mój moja twój twoja cześć hej dzień dobry wieczór dziękuję dzięki bardzo mnie ci się możesz może powiedz polsku dziś tego ten ta'),
  sv: words('jag du han hon vi ni de är var och eller men att som vad vem vilken när hur var varför för med utan i på inte ingen ja nej min mitt din ditt hej tack god morgon kväll mycket bra mig dig kan svenska idag det den en ett'),
  da: words('jeg du han hun vi i de er og eller men at som hvad hvem hvilken hvornår hvordan hvor hvorfor for med uden på ikke ingen ja nej min mit din dit hej tak god morgen aften meget godt mig dig kan dansk det den en et'),
  no: words('jeg du han hun vi dere de er og eller men at som hva hvem hvilken når hvordan hvor hvorfor for med uten på ikke ingen ja nei min mitt din ditt hei takk god morgen kveld veldig bra meg deg kan norsk det den en et'),
  tr: words('ben sen o biz siz onlar ve veya ama ne kim hangi zaman nasıl nerede neden niçin için ile değil evet hayır benim senin merhaba selam teşekkürler günaydın çok iyi bana sana mı mi mu mü bir bu şu var yok türkçe bugün'),
  cs: words('já ty on ona my vy oni je jsou jsem jsi a nebo ale že co kdo který kdy kolik jak kde proč pro s bez v na ne ano můj moje tvůj ahoj dobrý den děkuji díky velmi dobře mě tě se můžeš může řekni česky dnes to ten ta'),
  la: words('ego tu nos vos est sunt sum es et aut sed quod quid quis quae cur quando quomodo ubi unde cum sine in non mihi tibi me te salve ave gratias bene valde latine hodie tam diu nunc responde dic'),
  fi: words('minä sinä hän me te he on ovat olen olet ja tai mutta että mitä kuka mikä milloin miten missä miksi kanssa ilman ei kyllä minun sinun hei moi kiitos hyvää huomenta iltaa hyvin minulle voitko suomeksi tänään se tämä'),
  hu: words('én te ő mi ti ők van vannak vagyok vagy és de hogy mit mi ki melyik mikor hogyan hol miért nem igen az egy szia köszönöm jó reggelt napot estét nagyon jól nekem tudsz magyarul ma ez'),
  ro: words('eu tu el ea noi voi ei este sunt sunt ești și sau dar că ce cine care când cât cum unde de pentru cu fără în nu da meu mea tău ta bună salut mulțumesc ziua seara foarte bine îmi îți poți română azi'),
};

/** Letters that only one of these has, or one before all others. */
const OWN_LETTERS: readonly (readonly [RegExp, string])[] = [
  [/[¿¡ñ]/iu, 'es'],
  [/[ąęłśźż]/iu, 'pl'],
  [/[ěřů]/iu, 'cs'],
  [/[ğı]|ş/u, 'tr'],
  [/[őű]/iu, 'hu'],
  [/[ãõ]/iu, 'pt'],
  [/[ățș]/iu, 'ro'],
];

/** Greetings that stand alone. One word is enough here, because nothing else is said with it. */
const GREETINGS: Readonly<Record<string, string>> = {
  bonjour: 'fr', bonsoir: 'fr', salut: 'fr', hola: 'es', 'buenas tardes': 'es', 'buenos días': 'es', 'buenos dias': 'es', 'buenas noches': 'es', buenas: 'es',
  ciao: 'it', buongiorno: 'it', buonasera: 'it', hoi: 'nl', goedemorgen: 'nl', goedemiddag: 'nl', goedenavond: 'nl', olá: 'pt', ola: 'pt', 'bom dia': 'pt', 'boa tarde': 'pt', 'boa noite': 'pt',
  cześć: 'pl', czesc: 'pl', 'dzień dobry': 'pl', 'dzien dobry': 'pl', 'dobry wieczór': 'pl', merhaba: 'tr', selam: 'tr', günaydın: 'tr', ahoj: 'cs', 'dobrý den': 'cs', salve: 'la', hej: 'sv', 'god morgon': 'sv',
  hei: 'no', 'god morgen': 'no', moikka: 'fi', terve: 'fi', szia: 'hu', bună: 'ro',
};

const typed = (text: string): string[] =>
  text.toLowerCase().normalize('NFC').replace(/[’ʼ]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) ?? [];

const MORE_GREETINGS = new Set(['привіт', 'вітаю', 'добрий день', 'добрий вечір', 'доброго ранку', 'доброго дня', 'доброго вечора', 'привет', 'здравствуйте', 'добрый день', 'добрый вечер', 'доброе утро']);
/** A greeting in another language than German or English, and nothing else. */
export function isGreetingAlone(text: string): boolean {
  const all = typed(text).join(' ');
  return GREETINGS[all] !== undefined || MORE_GREETINGS.has(all);
}

/**
 * A language in Latin letters that is neither German nor English, or null. `others` is how many
 * words of German or English the text has: what is quoted in an English sentence does not turn it.
 */
export function tongueOfWords(text: string, others: number): string | null {
  const all = typed(text);
  if (all.length === 0) return null;
  const greeting = GREETINGS[all.join(' ')];
  if (greeting !== undefined) return greeting;
  const scores = Object.entries(SMALL)
    .map(([lang, set]) => ({
      lang,
      hits: [...new Set(all)].filter((w) => set.has(w) || (w.includes("'") && w.split("'").some((p) => p.length > 1 && set.has(p)))),
    }))
    .map(({ lang, hits }) => ({
      lang,
      // "A sandwich ... no" is not Portuguese: one of the words has to be longer than two letters.
      n: hits.some((w) => w.length > 2) ? hits.length : 0,
    }))
    .sort((a, b) => b.n - a.n);
  const letter = OWN_LETTERS.find(([re]) => re.test(text.normalize('NFC')))?.[1];
  if (letter !== undefined) {
    const own = scores.find((s) => s.lang === letter)?.n ?? 0;
    if (own > 0 && own >= others) return letter;
  }
  const [first, second] = scores;
  if (!first || !second) return null;
  if (first.n < 2 || first.n <= others || first.n * 5 < all.length) return null;
  // Danish and Norwegian, Spanish and Portuguese: where two are level, neither is named.
  return first.n > second.n ? first.lang : null;
}

/** Asked to ANSWER in a language, which outranks the one the question is asked in. */
const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  english: 'en', englisch: 'en', anglais: 'en', inglés: 'en', german: 'de', deutsch: 'de', allemand: 'de', alemán: 'de', french: 'fr', französisch: 'fr', franzoesisch: 'fr', français: 'fr',
  spanish: 'es', spanisch: 'es', español: 'es', italian: 'it', italienisch: 'it', italiano: 'it', dutch: 'nl', niederländisch: 'nl', niederlaendisch: 'nl', holländisch: 'nl', nederlands: 'nl',
  portuguese: 'pt', portugiesisch: 'pt', português: 'pt', polish: 'pl', polnisch: 'pl', polsku: 'pl', ukrainian: 'uk', ukrainisch: 'uk', українською: 'uk', russian: 'ru', russisch: 'ru', 'по-русски': 'ru',
  latin: 'la', latein: 'la', lateinisch: 'la', latine: 'la', swedish: 'sv', schwedisch: 'sv', svenska: 'sv', danish: 'da', dänisch: 'da', norwegian: 'no', norwegisch: 'no', turkish: 'tr', türkisch: 'tr',
  czech: 'cs', tschechisch: 'cs', greek: 'el', griechisch: 'el', japanese: 'ja', japanisch: 'ja', chinese: 'zh', chinesisch: 'zh', korean: 'ko', koreanisch: 'ko', arabic: 'ar', arabisch: 'ar',
};
const NAMED = Object.keys(LANGUAGE_NAMES).sort((a, b) => b.length - a.length).join('|');
const ANSWER_IN = new RegExp(
  `(?<![\\p{L}])(?:(?:answer|reply|respond|speak|talk|write|say (?:it|that|this)|tell me|continue|switch)|antworte\\p{L}*|sprich|red(?:e|est)|schreib\\p{L}*|sag (?:es|das|mir)|wechs\\p{L}*|réponds\\p{L}*|respond\\p{L}*|respónd\\p{L}*|rispond\\p{L}*|antwoord|odpowiedz|відповідай)(?![\\p{L}])[^.?!:]{0,24}?(?:\\b(?:in|auf|to|zu|en|po)\\s+(?:het\\s+)?|\\s)(${NAMED})(?![\\p{L}])`,
  'iu',
);

/** The language an answer was asked for in so many words, or null. */
export function asksForATongue(text: string): string | null {
  const name = ANSWER_IN.exec(text.normalize('NFC'))?.[1]?.toLowerCase();
  return name === undefined ? null : (LANGUAGE_NAMES[name] ?? null);
}

/**
 * Words that are the same everywhere, or say nothing about who writes: "ok", "lol", a name, a
 * figure. A model asked for their language names one all the same.
 */
const EVERYWHERE = words('ok okay okey okidoki oki k kk lol rofl haha hehe hihi xd hm hmm hmmm wow yes no super cool info test bravo stop pizza taxi hotel internet');

export function saysNothingOfItsTongue(text: string): boolean {
  const all = typed(text).filter((w) => /\p{L}/u.test(w));
  return all.length === 0 || all.every((w) => EVERYWHERE.has(w));
}

/** What the model is told: "Ukrainian" and not "uk", which it may take for something else. */
export function nameOfTongue(code: string): string {
  if (code === '' || code === UNKNOWN_TONGUE) return '';
  if (code === 'en' || code === 'de') return code;
  try {
    return new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(code) ?? '';
  } catch {
    return '';
  }
}

/** A code as the sorting model writes it, or null: "uk", "UK ", "uk-UA". */
export function readTongue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = /^\s*([a-z]{2,3})(?:[-_][a-z]+)?\s*$/i.exec(value)?.[1]?.toLowerCase() ?? '';
  return code !== '' && code !== UNKNOWN_TONGUE && nameOfTongue(code) !== '' ? code : null;
}
