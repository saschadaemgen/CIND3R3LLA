/**
 * Does this message want an answer from her, when there is none to give (CCB-S6-057, D-324)?
 *
 * Asked only after a try to answer came to nothing, so it never decides whether she talks. It
 * decides whether a member is told that she cannot, and there the two mistakes weigh differently:
 * a question that gets nothing leaves somebody standing, a remark ABOUT her that gets a line is an
 * interruption. So what she was plainly told or asked is listed, a remark about her is told apart,
 * and what is neither stays with the operator's switch.
 */

import { fold, normTokens } from './text.js';

export type SpokenTo =
  /** A question, a request, a greeting: somebody waits for her. */
  | 'to-her'
  /** Her name begins a sentence about her. */
  | 'about-her'
  /** "Thanks", "good night": nobody waits for anything. */
  | 'closing'
  | 'unclear';

export interface Address {
  /** The whole message, and what is left of it after her name. */
  text: string;
  instruction: string;
  greeted: boolean;
  /** In reply to a message of hers. */
  reply: boolean;
}

const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/).filter(Boolean).map((w) => fold(w)));

const ASKS = set(`what whats who whos whose whom why when where how hows which
  wer wem wen wessen wie wieso weshalb warum wo wohin woher wann womit wozu wovon woran welche welcher welches welchen welchem`);
/** "was" begins a German question and an English sentence about her; the word after it tells which. */
const AFTER_WAS = set(`ist sind hast hat habt kannst kann können machst macht meinst denkst weißt bedeutet heißt war waren hältst gibt geht läuft
  kostet für soll sollte willst würdest würde passiert mache darf glaubst sagst magst`);
const VERB_FIRST = set(`is isnt are arent was were do dont does did didnt can cant could couldnt will wont would wouldnt should shall may might have has had am
  bist ist sind war warst hast hat habt hattest kannst kann könntest willst wirst wird würdest sollst soll darf darfst magst gibt geht weißt machst findest kennst denkst glaubst`);
/** Not "es" and "sie": "hat es geschafft" straight after her name is about her. */
const PERSONS = set('you u ya i we it there he she they anyone anybody someone du ich wir ihr man jemand dir dich');

/** What somebody else does, straight after her name. */
const ABOUT = set(`is isnt was wasnt has hasnt had hadnt does doesnt did didnt can cant could couldnt will wont would wouldnt should seems seemed looks looked
  sounds knows knew says said thinks needs wants works worked runs got gets went goes comes came makes made keeps kept answers answered told tells gave gives and
  ist war hat hatte kann konnte wird wurde würde soll sollte muss musste macht machte sagt sagte weiß wusste kommt kam geht ging läuft steht
  scheint wirkt lebt antwortet antwortete braucht will wollte bleibt gibt gab findet und
  learned learns moved moves lives lived sits sat stands stopped started starts left helps helped remembers forgot forgets likes loves hates sleeps slept died broke crashed
  crashes talks talked speaks writes wrote reads sings plays belongs knew deserves deserved keeps rocks sucks turns turned became becomes and's plus with
  kennt meint denkt mag mochte liebt hasst spielt singt redet spricht schreibt schrieb liest schläft hört hoert hörte fehlt nervt spinnt hilft half lernt lernte liegt sitzt stand starb
  startet startete stürzt gehört verdient vergisst vergaß bekam bekommt darf durfte kriegt heißt hieß zieht zog fährt fuhr hängt hing tut tat sah sieht nimmt nahm mit wäre hätte sind waren`);

const SECOND_PERSON = set('you your yours youre yourself u du dich dir dein deine deinen deinem deiner deines');
const FIRST_PERSON = set('i im ive id ill we were my me ich wir mein meine meinen meinem meiner mir mich');
const REQUESTS = set(`tell say give show help explain write make let lets please sing play read describe list compare translate suggest recommend imagine
  guess pick choose define summarize summarise stop wake come look check find name talk answer listen remember try think repeat hello hi hey hallo moin servus
  sag sage erzähl erzähle gib zeig zeige hilf erklär erkläre schreib schreibe mach mache lass bitte sing singe spiel spiele lies
  beschreib beschreibe nenn nenne vergleich vergleiche übersetz übersetze rate such suche komm hör höre schau denk denke wähl
  wähle stell stelle antworte wiederhol wiederhole versuch versuche`);

/** Each of these may stand alone or beside another one of them, and nobody waits after it. */
const CLOSING = set(`ok okay okey okidoki k kk kay oki alright right sure fine good great nice cool super perfect awesome lovely sweet wow lol haha hehe hihi hm hmm
  thanks thank thx ty tysm cheers np welcome bye goodbye cya later see you night gn goodnight sleep well tomorrow then so very much many a lot and all
  danke dankeschön dank vielen schön gut gute nacht schlaf tschüss tschau ciao bis dann morgen bald später passt klar alles
  prima perfekt toll nett top geil krass stark gern gerne naja achso aha verstehe ja no nein yes yep nope`);
/** Words that only fill a closing and make none by themselves. */
const FILLS = set('see you then so very much many a lot and all well good tomorrow ja no nein yes bis dann morgen alles vielen gute gut');

/** "ok", "thank you very much", "gute Nacht": the end of an exchange, and nothing to answer. */
export function endsTheExchange(text: string, more: readonly string[] = []): boolean {
  if (text.includes('?')) return false;
  const words = normTokens(text);
  if (words.length === 0 || words.length > 6) return false;
  const extra = new Set(more.flatMap((w) => normTokens(w)));
  return words.every((w) => CLOSING.has(w) || extra.has(w)) && words.some((w) => !FILLS.has(w) || extra.has(w));
}

function asks(text: string, words: readonly string[]): boolean {
  if (/[?？]/u.test(text)) return true;
  const [first = '', second = ''] = words;
  if (ASKS.has(first)) return true;
  if (first === 'was' && AFTER_WAS.has(second)) return true;
  return VERB_FIRST.has(first) && PERSONS.has(second);
}

/**
 * Is this talk ABOUT her and not TO her (CCB-S6-052)? "Cinderella is back online." begins with her
 * name, and she retold the whole announcement. The operator decided: no answer, unless it asks
 * something or speaks to her. In reply to a message of hers it is said to her.
 */
export function isTalkAboutHer(m: Address): boolean {
  if (m.reply || m.instruction === '') return false;
  const words = normTokens(m.instruction);
  // In the first sentence: "wait a minute before you write to me", further down, is said to the group.
  const first = normTokens(m.instruction.split(/(?<=[.!])\s/u)[0] ?? '');
  if (asks(m.instruction, words) || first.some((w) => SECOND_PERSON.has(w))) return false;
  return spokenTo(m) === 'about-her';
}

export function spokenTo(m: Address, closingWords: readonly string[] = []): SpokenTo {
  const words = normTokens(m.instruction);
  // Her name alone is somebody calling her.
  if (words.length === 0) return 'to-her';
  if (asks(m.instruction, words)) return 'to-her';
  const [first = ''] = words;
  // "Cinderella, ..." is said to her. Without a mark it may be the subject of the sentence.
  const before = m.text.trimEnd().slice(0, -m.instruction.length);
  const called = m.instruction.length < m.text.trim().length && /[,;:!–—-]\s*$/u.test(before);
  if (m.instruction.length < m.text.trim().length && !called && ABOUT.has(first)) return 'about-her';
  if (endsTheExchange(m.instruction, closingWords)) return 'closing';
  if (m.greeted || m.reply || called) return 'to-her';
  if (FIRST_PERSON.has(first) || REQUESTS.has(first) || words.some((w) => SECOND_PERSON.has(w))) return 'to-her';
  return 'unclear';
}
