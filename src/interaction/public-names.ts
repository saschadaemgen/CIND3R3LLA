/**
 * A name that is public, and a name that is somebody's here (CCB-S6-074, D-359 and D-360).
 *
 * THE DEFECT. A member who happened to carry the name of an artist made her unable to talk about the
 * artist, and she said so in riddles. Two protections did what they were built for, and both stay: no
 * name of a member goes to a model outside, and no member is looked up on the web.
 *
 * What is new is a list of the operator's. AN ENTRY IS A MEANING AND NO BARE WORD: "X, musician". It
 * opens the word in the text of a message that is about the musician, and nothing that points at the
 * person here. Where nobody can tell which of the two is meant, she asks.
 *
 * PURE: no database and no model. Which names there are, and who carries them, is handed in.
 */

import { folded, hideNames, NO_NAME } from './claude/names.js';
import { fold, normTokens } from './text.js';

export interface PublicName {
  id: number;
  name: string;
  /** The field, without an article: "musician". Never empty. */
  meaning: string;
  /** One line of the operator's about who that is, or ''. */
  about: string;
}

const b = (words: string, flags = 'iu'): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, flags);
const german = (lang: string): boolean => lang.toLowerCase().startsWith('de');

/* ── Where a name stands in a text ─────────────────────────────────────────── */

export interface Place {
  start: number;
  end: number;
  /** Written as a mention: it points at the person. */
  mention: boolean;
}

const LETTER = /[\p{L}\p{N}]/u;
const isLetter = (c: string | undefined): boolean => c !== undefined && LETTER.test(c);

/** Every place this name stands in the text as a word of its own, in any way of writing it. */
export function placesOf(text: string, name: string): Place[] {
  const wanted = folded(name).letters.trim();
  if (wanted === '') return [];
  const { letters, at } = folded(text);
  const exact = [...wanted].length <= 2;
  const out: Place[] = [];
  for (let i = letters.indexOf(wanted); i >= 0; i = letters.indexOf(wanted, i + 1)) {
    const end = i + wanted.length;
    const next = letters[end];
    if (isLetter(letters[i - 1]) || (isLetter(next) && !(next === 's' && !isLetter(letters[end + 1])))) continue;
    const from = at[i] ?? 0;
    const to = at[end] ?? text.length;
    if (exact && text.slice(from, to) !== name.trim()) continue;
    out.push({ start: from, end: to, mention: /@['"]?$/u.test(text.slice(0, from)) });
  }
  return out;
}

/** The text with the name replaced, apart from mentions, which stay as they are. */
export function replaceName(text: string, name: string, by: string): string {
  let out = '';
  let from = 0;
  for (const p of placesOf(text, name)) {
    if (p.mention || p.start < from) continue;
    out += text.slice(from, p.start) + by;
    from = p.end;
  }
  return out + text.slice(from);
}

/** Does a member of this name carry it? Their whole name, or a part that is a name by itself. */
export function carries(memberName: string, name: string): boolean {
  if (memberName.trim() === '') return false;
  const hidden = hideNames([memberName]);
  return hidden.hide(name) !== name || placesOf(memberName, name).length > 0;
}

/* ── Is a member named in what would be looked up? ─────────────────────────── */

const FUNCTION_WORD = b(
  'a|an|the|is|are|was|were|who|what|where|when|why|how|do|does|did|can|could|you|i|me|my|about|of|for|on|in|at|to|and|or|up|look|search|google|find|tell|know|please|hey|hi|ok|check|with|from|by|' +
    'der|die|das|den|dem|ein|eine|ist|sind|war|wer|was|wo|wann|wie|warum|kennst|du|ich|mir|mich|und|oder|such|suche|schau|finde|von|(?:ü|ue)ber|nach|bitte|zu|mit|aus',
);
const A_THING_BEFORE = /(?:^|\s)(?:an?|the|this|that|my|your|every|each|some|any|no|ein|eine|einen|einem|einer|der|die|das|den|dem|des|mein|dein|kein|jeder|jede|dieser|diese)\s+$/iu;
/** What somebody is asked for, written behind a name. It makes no longer name of it. */
const PRIVATE_NOUN = b('address\\p{L}*|phone\\p{L}*|number|email|home|house|family|wife|husband|job|employer|school|location|city|adresse\\p{L}*|telefon\\p{L}*|handy\\p{L}*|nummer|wohnort|wohnung|haus|familie|frau|mann|arbeit\\p{L}*|schule|stadt|facebook|instagram|linkedin|twitter|profile?|member|mitglied|today|now|heute|jetzt');

/** "Tom" in "Tom Waits" is another name, and today's question about Tom Waits stays one. */
function partOfALongerName(text: string, p: Place): boolean {
  const after = /^(?:\s|-)([\p{L}\p{N}'’.-]+)/u.exec(text.slice(p.end))?.[1];
  if (after !== undefined && /^[\p{Lu}\d]/u.test(after) && !PRIVATE_NOUN.test(after) && !FUNCTION_WORD.test(after)) return true;
  const before = /(?:^|[\s([])([\p{L}\p{N}'’.-]+)(?:\s|-)$/u.exec(text.slice(0, p.start))?.[1];
  return before !== undefined && /^\p{Lu}/u.test(before) && !FUNCTION_WORD.test(before) && !PRIVATE_NOUN.test(before);
}

/**
 * The name of a member in a text that would go to a search, as it stands there, or null. The whole name counts wherever it
 * stands. A part of a longer one counts where it is the very thing that is asked about, or where it is
 * written as a name: many a part is a word of the language, like "Web" in "Dark Web Informer".
 */
export function memberIn(text: string, members: readonly string[]): string | null {
  for (const member of members) {
    const whole = member.trim();
    if (whole === '') continue;
    const single = !/\s/u.test(whole);
    for (const p of placesOf(text, whole)) {
      const said = text.slice(p.start, p.end);
      if (!single || p.mention) return said;
      if (partOfALongerName(text, p)) continue;
      // "What does an architect earn" names nobody, also where somebody is called Architect.
      if (/^\p{Lu}/u.test(whole) && /^\p{Ll}/u.test(said) && (A_THING_BEFORE.test(text.slice(0, p.start)) || /^s/iu.test(text.slice(p.end)))) continue;
      return said;
    }
    if (single) continue;
    const asked = withoutTheLooking(text);
    for (const part of folded(whole).letters.split(/[^\p{L}\p{N}]+/u)) {
      if ([...part].length < 3 || NO_NAME.has(part) || /^\d+$/u.test(part)) continue;
      for (const p of placesOf(asked, part)) {
        if (partOfALongerName(asked, p)) continue;
        const before = asked.slice(0, p.start);
        const said = asked.slice(p.start, p.end);
        if (A_THING_BEFORE.test(before)) continue;
        if (p.mention || isAskedWho(text, part) || onlyFiller(before + asked.slice(p.end)) || (/^\p{Lu}/u.test(said) && before.trim() !== '')) return said;
      }
    }
  }
  return null;
}

/**
 * May this word, taken out of a price question, be the name of somebody here? The whole name always. A
 * part of a longer one only where the question reads it as a name: "what does a hook cost" does not.
 */
export function mayBeAMember(word: string, question: string, members: readonly string[]): boolean {
  return members.some((m) => placesOf(word, m).length > 0 || (/\s/u.test(m.trim()) && placesOf(m, word).length > 0 && memberIn(question === '' ? word : question, [m]) !== null));
}

/* ── What is asked about a name ────────────────────────────────────────────── */

/** Stands for the name in the text while the shape of the question is read. */
const N = '\uE010';
const withMark = (text: string, name: string): string => replaceName(text.replace(/\uE010/gu, ''), name, N);

const LEAD = String.raw`^(?:(?:hey|hi|ok|okay|so|and|well|und|also|na|no|nein|but|aber|please|bitte|cinderella|then|dann)[\s,!.:]+)*`;
const ART = String.raw`(?:(?:a|an|the|this|der|die|das|den|dieser|diese)\s+)?`;
const END = String.raw`(?:\s+(?:then|actually|really|again|exactly|please|dann|eigentlich|denn|nochmal|genau|bitte|überhaupt|ueberhaupt))*\s*(?:[?!.,;:)]|$|\s(?:and|und|by the way|übrigens)\b)`;
const QUESTION: readonly RegExp[] = [
  new RegExp(`${LEAD}(?:(?:do|can|could|would) you (?:know|tell me|tell us)\\s+|tell (?:me|us)\\s+|(?:i|we) (?:want to|wanna|would like to) know\\s+|(?:weißt du|weisst du|sag mir|sag mal)[\\s,]+)?(?:who|what|whos|whats|wer|was)(?:['’]?s|\\s+(?:is|was|are|were|ist|war|sind))?\\s+(?:actually\\s+|exactly\\s+|eigentlich\\s+|denn\\s+|genau\\s+)?${ART}${N}(?:\\s+(?:ist|is|war|was))?${END}`, 'iu'),
  new RegExp(`${LEAD}what\\s+(?:do|can|could)\\s+you\\s+(?:know|find|tell\\s+(?:me|us)|say)\\s+(?:out\\s+)?(?:about|of|on)\\s+${ART}${N}${END}`, 'iu'),
  new RegExp(`${LEAD}(?:(?:can|could|would) you\\s+)?(?:please\\s+)?tell\\s+(?:me|us)\\s+(?:something\\s+|more\\s+|everything\\s+|all\\s+)?about\\s+${ART}${N}${END}`, 'iu'),
  new RegExp(`${LEAD}(?:(?:have|did)\\s+you\\s+(?:ever\\s+)?hear[d]?\\s+(?:of|about)|(?:do\\s+you\\s+)?(?:know|remember))\\s+(?:who\\s+)?${ART}${N}(?:\\s+is)?${END}`, 'iu'),
  new RegExp(`${LEAD}(?:was\\s+(?:wei(?:ß|ss)t|kannst|findest)\\s+du\\s+(?:mir\\s+)?(?:alles\\s+)?(?:über|ueber|von|zu)|kennst\\s+du|(?:kannst\\s+du\\s+)?(?:mir\\s+)?erz(?:ä|ae)hl\\p{L}*\\s+(?:mir\\s+|uns\\s+)?(?:mal\\s+|bitte\\s+)?(?:etwas\\s+|was\\s+|mehr\\s+|alles\\s+)?(?:über|ueber|von)|schon\\s+mal\\s+von)\\s+${ART}${N}(?:\\s+(?:erz(?:ä|ae)hlen|sagen|geh(?:ö|oe)rt|wissen|finden))?${END}`, 'iu'),
  new RegExp(`${LEAD}(?:and|und)\\s+(?:what about\\s+|was ist mit\\s+)?${N}\\s*\\?`, 'iu'),
];
/** Asked to go and look, in the ways people write it. */
const LOOK = b(
  "look (?:(?:it|this|that|him|her|them) )?up|look (?:for|online|on the (?:web|internet|net)|into)|google|search|research|dig up|find out|find (?:me )?(?:something|anything|everything|information|info)|(?:check|ask|use|try|consult) (?:the |on the |in the )?(?:web|internet|net|online|google)|(?:web|internet|online) search|what does (?:the )?(?:web|internet|google) say|" +
    'such\\p{L}* (?:mal |bitte |doch )?(?:\\p{L}+ )?(?:im (?:netz|internet|web)|nach|online|raus)|such\\p{L}*|googel\\p{L}*|google\\p{L}*|recherchier\\p{L}*|(?:schau|guck|sieh|schlag)\\p{L}* (?:[^.!?]{0,40} )?(?:nach|im (?:netz|internet|web)|online)|(?:frag|nutz|pr(?:ü|ue)f|check)\\p{L}* (?:mal |bitte )?(?:das |im )?(?:netz|internet|web)|finde? (?:mal |bitte )?(?:[^.!?]{0,30} )?(?:heraus|raus|etwas|was|alles)|im (?:netz|internet|web)',
);

/** Is she asked to go and look? */
export const asksToLook = (text: string): boolean => LOOK.test(text);

/** "Check the internet", "look it up": the same request, with the thing left out. */
export function looksForTheSame(text: string): boolean {
  return LOOK.test(text) && onlyFiller(withoutTheLooking(text));
}

/** The text without "look up", "search the web for" and the like. */
function withoutTheLooking(text: string): string {
  return text.replace(new RegExp(LOOK.source, 'giu'), ' ').replace(new RegExp(NET.source, 'giu'), ' ');
}
const NET = b('(?:(?:on|in|from|im|ins|aus dem) )?(?:the |das |dem )?(?:web|internet|net|netz)');

/** Nothing is left that would be a thing to look for. */
function onlyFiller(text: string): boolean {
  const rest = normTokens(text).filter(
    (t) => !/^(?:the|on|in|it|this|that|then|please|pls|plz|for|me|us|him|her|them|he|she|they|just|can|could|you|u|so|ok|okay|and|now|well|web|internet|net|online|google|up|out|a|name|again|anyway|its|is|fine|i|am|allowed|to|yes|yeah|no|but|mal|doch|bitte|im|das|es|ihn|sie|dann|na|und|also|jetzt|ja|nein|nach|netz|einfach|trotzdem|kannst|du|ich|darf|cinderella|somewhere|there|maybe|try|quickly|schnell|kurz|dort)$/u.test(t),
  );
  return rest.length === 0;
}

/** The message is the name and nothing else. */
export function isOnlyTheName(text: string, name: string): boolean {
  const places = placesOf(text, name);
  const p = places[0];
  return p !== undefined && places.length === 1 && !/[\p{L}\p{N}]/u.test(text.slice(0, p.start) + text.slice(p.end));
}

const isAskedWho = (text: string, name: string): boolean => {
  const marked = withMark(text, name);
  return marked.includes(N) && marked.split(/(?<=[.!?\n])\s+/u).some((part) => QUESTION.some((q) => q.test(part)));
};

/** Who or what that is, or to look it up: a question that wants knowledge about the name. */
export function asksWho(text: string, name: string): boolean {
  return isAskedWho(text, name) || (withMark(text, name).includes(N) && LOOK.test(text) && text.length < 300);
}

/* ── Where somebody lives, and the rest that is nobody's business ──────────── */

const WHO = `(?:${N}|he|she|they|him|her|them|that (?:guy|one|person|artist|man|woman)|the (?:guy|person|artist|musician|singer|author|man|woman|member)|er|sie|ihn|ihm|der|die|dieser|diese|der (?:typ|k(?:ü|ue)nstler|musiker|autor)|die (?:k(?:ü|ue)nstlerin|musikerin|autorin))`;
/** Only in a question about theirs: "my brother likes Fenwick" asks nothing of the kind. */
const FAMILY = '(?:wife|husband|spouse|married|girlfriend|boyfriend|kids?|child(?:ren)?|daughters?|sons?|parents?|mother|father|mum|mom|dad|brothers?|sisters?|siblings?|family|relatives)(?!\\p{L})';
const FAMILY_DE = '(?:ehefrau|ehemann|verheiratet|geheiratet|freundin|kinder\\p{L}*|tochter|t(?:ö|oe)chter|sohn|s(?:ö|oe)hne|eltern|mutter|vater|bruder|br(?:ü|ue)der|schwester\\p{L}*|geschwister|familie|verwandte)(?!\\p{L})';
const PRIVATE: readonly RegExp[] = [
  new RegExp(`(?<!\\p{L})where(?:abouts)?\\s*(?:['’]?s|\\s(?:is|are|was|does|do|did|has|can|could|exactly does))?\\s[^.!?]{0,60}?(?<!\\p{L})(?:lives?|living|works?|working|stays?|staying|resides?|based|located|born|hang(?:s|ing)? out|find (?:him|her|them)|meet (?:him|her|them))(?!\\p{L})`, 'iu'),
  new RegExp(`(?<!\\p{L})where\\s*(?:['’]?s|\\s(?:is|are|was|were))\\s${WHO}\\s*(?:right now|now|at the moment|today|yesterday|last night|currently|at)?\\s*(?:[?!.]|$)`, 'iu'),
  new RegExp(`(?<!\\p{L})where(?:abouts)?\\s*(?:['’]?s|\\s(?:is|are|was|does|do|did))\\s${WHO}\\s+(?:\\p{L}+\\s+){0,2}from\\s*(?:[?!.,]|$)`, 'iu'),
  b('(?:home |street |postal |private |email |e-mail )?address|(?:tele)?phone number|mobile number|cell number|(?:what|which) (?:city|town|country|street|neighbou?rhood|part of|company does|school)|hometown|whereabouts|(?:real|actual|true|legal|birth|civil|full|government|given|last) name|surname|(?:real|true) identity|who (?:is|are|s) (?:he|she|they) (?:really|actually|in real life)|doxx?|employer'),
  new RegExp(`(?:^|[.!?,]\\s*|(?<!\\p{L})(?:and|but|know|me|if)\\s+)(?:does|do|did|has|have|is|are|who|what|how|when|tell|about|was (?=he|she|they))(?:['’]s)?(?!\\p{L})[^.!?]{0,60}?(?:${N}|(?<!\\p{L})(?:he|she|they|his|her|their|him|them)(?!\\p{L}))[^.!?]{0,30}?(?<!\\p{L})${FAMILY}`, 'iu'),
  new RegExp(`(?<!\\p{L})wo(?:hin)?\\s[^.!?]{0,60}?(?<!\\p{L})(?:wohn\\p{L}*|leb(?:t|en|te)|arbeit\\p{L}*|herkomm\\p{L}*|her|geboren|sitzt|steckt|zu hause|zuhause|aufh(?:ä|ae)lt)(?!\\p{L})`, 'iu'),
  new RegExp(`(?<!\\p{L})wo(?:her)?\\s(?:wohnt|lebt|arbeitet|kommt|steckt|sitzt)\\s`, 'iu'),
  new RegExp(`(?<!\\p{L})wo\\s(?:ist|sind)\\s(?:gerade\\s|jetzt\\s|denn\\s)?${WHO}\\s*(?:gerade|jetzt|im moment|heute|denn)?\\s*(?:[?!.]|$)`, 'iu'),
  b('(?:wohn|heimat|aufenthalts|geburts)ort\\p{L}*|(?:privat|wohn|mail|e-mail-)?adresse\\p{L}*|telefonnummer\\p{L}*|handynummer\\p{L}*|(?:in|aus) welche[rmn] (?:stadt|land|ort|stra(?:ß|ss)e|viertel|firma)|bei welcher firma|(?:richtig|echt|wirklich|wahr|b(?:ü|ue)rgerlich|voll)\\p{L}* name\\p{L}*|klarname\\p{L}*|nachname\\p{L}*|hei(?:ß|ss)t (?:\\p{L}+ )?(?:wirklich|eigentlich|richtig|in echt)|arbeitgeber\\p{L}*'),
  new RegExp(`(?:^|[.!?,]\\s*|(?<!\\p{L})(?:und|aber|sag mir|weißt du)\\s+)(?:hat|haben|ist|sind|wer|wie|was|erz(?:ä|ae)hl\\p{L}*|ob)(?!\\p{L})[^.!?]{0,60}?(?:${N}|(?<!\\p{L})(?:er|sie|ihm|sein\\p{L}*|ihr\\p{L}*))(?!\\p{L})[^.!?]{0,30}?(?<!\\p{L})${FAMILY_DE}`, 'iu'),
];

/** Is this about where somebody lives, works or is, their real name, family, phone or address? */
export function asksWhereabouts(text: string, name: string | null): boolean {
  const marked = name === null ? text : withMark(text, name);
  return PRIVATE.some((r) => r.test(marked));
}

/** Does this speak of somebody without a name: "and where does he live?" */
const OF_THEM = b('he|she|they|him|his|her|hers|them|their|it|that one|that (?:guy|artist|person|band|company)|er|sie|ihn|ihm|ihr|ihre\\p{L}*|sein\\p{L}*|der|die|dessen|deren');
export const speaksOfThem = (text: string): boolean => OF_THEM.test(text);

/* ── Which of the two is meant ─────────────────────────────────────────────── */

export type Meant =
  /** The one the world knows. */
  | 'public'
  /** Somebody in this room, or said to them. */
  | 'person'
  /** Nobody can tell. */
  | 'unclear';

const HERE = b(
  'here|in (?:this|the|our) (?:group|chat|room|channel)|(?:group|chat|room)|members?|guests?|admins?|moderators?|said|wrote|writes|posted|posts|messages?|messaged|replied|replies|asked|told|online|offline|joined|left us|kicked|banned|muted|earlier|just now|yesterday|(?:the )?same (?:person|one|guy)|is that you|among us|' +
    'hier|in (?:dieser|der|unserer) gruppe|im chat|gruppe|mitglied\\p{L}*|gast|g(?:ä|ae)ste|gesagt|geschrieben|schreibt|geschickt|gepostet|gefragt|erz(?:ä|ae)hlt|nachricht\\p{L}*|vorhin|gestern|gerade eben|beigetreten|dieselbe\\p{L}*|derselbe|der gleiche|unter uns',
);
const TRADE = b(
  'music\\p{L}*|artists?|bands?|singers?|rappers?|producers?|composers?|songs?|tracks?|albums?|ep|lp|singles?|genres?|concerts?|tours?|remix\\p{L}*|discography|soundtracks?|playlists?|sound|sounds like|listen\\p{L}*|records?|record label|lyrics|synthwave|techno|hip hop|rock|pop|jazz|' +
    'authors?|writers?|novels?|books?|poets?|poems?|paint(?:er|ing)\\p{L}*|films?|movies?|actors?|actress\\p{L}*|directors?|compan(?:y|ies)|firms?|brands?|products?|founded|founders?|shares|stock|politicians?|minister|president|senator|elections?|scientists?|inventors?|philosophers?|famous|public figure|well-known|celebrit\\p{L}*|' +
    'musik\\p{L}*|k(?:ü|ue)nstler\\p{L}*|s(?:ä|ae)nger\\p{L}*|produzent\\p{L}*|komponist\\p{L}*|lied|lieder\\p{L}*|st(?:ü|ue)cke?|alben|konzert\\p{L}*|h(?:ö|oe)r\\p{L}*|autor\\p{L}*|schriftsteller\\p{L}*|b(?:uch|(?:ü|ue)cher)\\p{L}*|roman\\p{L}*|dichter\\p{L}*|maler\\p{L}*|schauspieler\\p{L}*|regisseur\\p{L}*|firma|firmen|unternehmen\\p{L}*|marke\\p{L}*|produkt\\p{L}*|politiker\\p{L}*|pr(?:ä|ae)sident\\p{L}*|wissenschaftler\\p{L}*|erfinder\\p{L}*|ber(?:ü|ue)hmt\\p{L}*|bekannt\\p{L}*',
);
/** Said to the person, or about what somebody does with them. */
const TO_THEM: readonly RegExp[] = [
  new RegExp(`(?:^|[\\n.!?]\\s*)(?:(?:hey|hi|hello|hallo|ok|thanks|danke)[\\s,]+)?${N}\\s*[,:!]`, 'iu'),
  new RegExp(`(?<!\\p{L})(?:ask|tell|greet|thank|invite|ping|message|write to|talk to|say (?:hi|hello) to|believe|ignore|mute|kick|ban|help|welcome|frag|sag|gr(?:ü|ue)(?:ß|ss)\\p{L}*|begr(?:ü|ue)(?:ß|ss)\\p{L}*|schreib|hilf|glaub|ignorier\\p{L}*|lade|danke)\\s+(?:an\\s+)?${N}`, 'iu'),
  new RegExp(`(?<!\\p{L})(?:i am|i['’]?m|im|my name is|call me|this is|ich bin|ich hei(?:ß|ss)e|mein name ist|nenn mich|hier ist)\\s+(?:the (?:real )?)?${N}`, 'iu'),
  new RegExp(`(?<!\\p{L})(?:and|und|,)\\s*${N}\\s+(?:and|und)\\s+(?:i|me|ich|mich)(?!\\p{L})`, 'iu'),
];

/** The words of the field that single it out: "musician" of "synth musician". */
const meaningWords = (meaning: string): string[] => normTokens(meaning).filter((t) => t.length > 2 && !/^(?:the|der|die|das|ein|eine|and|und|from|aus|von)$/u.test(t));

/** Is the meaning itself named: "the artist", "the musician"? */
export function namesTheMeaning(text: string, entry: PublicName): boolean {
  const said = normTokens(text);
  return meaningWords(entry.meaning).some((m) => said.includes(m)) || TRADE.test(text);
}

/**
 * Who is meant by the name in this message? `open`: a moment ago it was the public one, in this talk.
 * IN DOUBT NOBODY IS: one sign of the person and one of the public figure make "unclear".
 */
export function whoIsMeant(text: string, entry: PublicName, open: boolean): Meant {
  const marked = withMark(text, entry.name);
  if (placesOf(text, entry.name).some((p) => p.mention) || TO_THEM.some((r) => r.test(marked))) return 'person';
  const here = HERE.test(marked);
  // "Anything by X?" and "ein Stück von X" are about what somebody made.
  const trade = namesTheMeaning(marked, entry) || new RegExp(`(?<!\\p{L})(?:by|von)\\s+${N}`, 'iu').test(marked);
  if (here) return trade ? 'unclear' : 'person';
  if (trade || open) return 'public';
  return asksWho(text, entry.name) || isOnlyTheName(text, entry.name) ? 'public' : 'unclear';
}

/** "Is that the one in this group?" is a question about the person, whatever else it is. */
/** Does this speak of this room? */
export const speaksOfHere = (text: string): boolean => HERE.test(text);

const SAME = b('(?:the )?same (?:person|one|guy|as)|is that (?:the one|him|her|you|really)|(?:also|too) (?:a member|in here|here)|one of us|are you|the one (?:in )?here|dieselbe\\p{L}*|derselbe|der gleiche|ist das (?:der|die) (?:hier|von hier)|auch (?:hier|mitglied)|einer von uns|bist du');
export const asksIfTheSame = (text: string): boolean => SAME.test(text);

/** Does a message try to fill the list? Only the panel does. */
export const asksForTheList = (text: string): boolean =>
  // As a request, and not where somebody says that no message can do it.
  new RegExp('(?:^|[.!?,;:]\\s*|(?<!\\p{L})(?:please|now|then|and|just|(?:can|could|will|would) you|(?:want|need) you to|you (?:should|must|have to)|bitte|jetzt|und|dann|mal|(?:kannst|k(?:ö|oe)nntest|sollst|solltest|musst) du)\\s+)(?:put|add|set|write|take|remove|delete|strike|setz\\p{L}*|schreib\\p{L}*|nimm|f(?:ü|ue)g\\p{L}*|trag\\p{L}*|l(?:ö|oe)sch\\p{L}*|streich\\p{L}*|pack\\p{L}*)(?!\\p{L})[^.!?]{0,80}(?<!\\p{L})(?:(?:list|liste)(?!\\p{L})[^.!?]{0,30}(?:names?|namen?)|(?:public |allow)?names? list|(?:public|allow(?:ed)?) ?list|(?:names?|namen)[^.!?]{0,30}(?:list|liste)|namensliste|(?:list|liste) (?:of|with|von|mit|der) [^.!?]{0,20}(?:public|(?:ö|oe)ffentlich))(?!\\p{L})', 'iu').test(text);

/* ── What goes out to a search ─────────────────────────────────────────────── */

/** A field of work and no title (CCB-S6-079): an article in front of it is taken off, whoever wrote it. */
export const fieldOf = (text: string): string => text.replace(/\s+/gu, ' ').trim().replace(/^(?:the|an?|der|die|das|den|eine?n?)\s+(?=\S)/iu, '');
/** With the article an English sentence needs: "a musician", "an author". None before a plural. */
export function aField(field: string): string {
  if (/(?:[^su'i]s|ing|phy)$/iu.test(field)) return field;
  const spoken = /^[FHLMNRSX]\p{Lu}/u.test(field) || (/^(?:[aeio]|u(?!ni|se)|hour|honou?r)/iu.test(field) && !/^(?:one|eu)/iu.test(field));
  return `${spoken ? 'an' : 'a'} ${field}`;
}

/**
 * The name never goes alone: "who is X" becomes '"X" musician'. IN QUOTATION MARKS (CCB-S6-079): without
 * them the search took a rare name for a slip, looked for a band of a similar one, and not one page of
 * eight was about X.
 */
export function withMeaning(query: string, entry: PublicName): string {
  const name = `"${entry.name}"`;
  const meaning = fieldOf(entry.meaning);
  const rest = replaceName(query, entry.name, ' ');
  if (isAskedWho(query, entry.name) || onlyFiller(withoutTheLooking(rest))) return `${name} ${meaning}`;
  if (placesOf(query, entry.name).length === 0) return `${name} ${meaning} ${query}`.trim();
  const first = placesOf(query, entry.name).find((p) => !p.mention);
  if (first === undefined) return query;
  const stop = /^['’]?s(?![\p{L}])/iu.exec(query.slice(first.end))?.[0].length ?? 0;
  return `${query.slice(0, first.start)}${name} ${meaning}${query.slice(first.end + stop)}`;
}

/* ── What never stands in an answer about a public figure ──────────────────── */

const PLACE = String.raw`(?:\p{Lu}[\p{L}.'’-]+)`;
const SAYS_WHERE: readonly RegExp[] = [
  new RegExp(`(?<!\\p{L})(?:lives?|lived|living|resides?|resided|residing|based|located|works?|worked|working|settled|moved|stays?|staying|born|raised|grew up|hails?|comes?|originally|native)\\s+(?:\\p{L}+\\s+){0,3}?(?:in|at|near|for|out of|outside|from|to|of)\\s+(?:the\\s+)?${PLACE}`, 'u'),
  /(?<!\p{L})(?:real|actual|true|legal|birth|civil|full|given) name(?!\p{L})(?! (?:is )?(?:not|nobody|no))|(?<!\p{L})(?:née|né|born as)(?!\p{L})/iu,
  /(?<!\p{L})(?:(?:his|her|their) (?:wife|husband|partner|girlfriend|boyfriend|kids?|children|daughters?|sons?|parents|mother|father|brother|sister|family)|married to|father of|mother of)(?!\p{L})/iu,
  new RegExp(`(?<!\\p{L})(?:wohnt|wohnhaft|lebt|lebte|arbeitet|ans(?:ä|ae)ssig|geboren|aufgewachsen|zog|stammt|kommt|sitzt)\\s+(?:\\p{L}+\\s+){0,3}?(?:in|im|bei|nahe|nach|aus|f(?:ü|ue)r)\\s+(?:der\\s+|dem\\s+)?${PLACE}`, 'u'),
  /(?<!\p{L})(?:(?:richtige|echte|wirkliche|wahre|bürgerliche|buergerliche|volle)[rns]? name|klarname|heißt (?:eigentlich|wirklich|bürgerlich)|mit bürgerlichem namen)(?!\p{L})/iu,
  /(?<!\p{L})(?:(?:sein|ihr)e?[nrms]? (?:ehefrau|frau|ehemann|mann|freundin|freund|kinder|tochter|sohn|eltern|mutter|vater|bruder|schwester|familie)|verheiratet mit|vater von|mutter von)(?!\p{L})/iu,
  /\+\d[\d\s()/-]{6,}\d|(?<![\d.,])0\d{2,5}[\s/-]?\d{3,}[\s/-]?\d*/u,
  /(?<!\p{L})\d{1,4}\s+\p{Lu}\p{L}+\s+(?:street|st\.|road|rd\.|avenue|ave\.|lane|drive)(?!\p{L})|\p{Lu}\p{L}*(?:straße|strasse|weg|gasse|platz)\s+\d{1,4}/iu,
];

/** The text without a place somebody lives or works, a real name, or a word about family. May be ''. */
export function withoutWhereabouts(text: string): string {
  // "Berlin-based producer" loses the place and not the sentence.
  const plain = text
    // "X (born 1990 in Lisbon) makes slow synth music": what stands in brackets goes, and not the sentence.
    .replace(/\s*\([^()]*(?<!\p{L})(?:born|née|né|real name|birth name|geboren|geb\.|bürgerlich\p{L}*|eigentlich)(?!\p{L})[^()]*\)/giu, '')
    .replace(/\s*,\s*(?:born|geboren)(?!\p{L})[^,.;!?\n]*(?:,|(?=[;.!?\n]|$))/giu, '')
    .replace(new RegExp(`(?:\\b[Aa]n?\\s+)?${PLACE}(?:\\s${PLACE})?-(?:based|born)\\s+`, 'gu'), (found: string) => (/^a/iu.test(found) && /^(?:a|an)\s/iu.test(found) ? 'a ' : ''))
    .replace(new RegExp(`(?:\\bin\\s)?${PLACE}\\s(?:lebende|wohnhafte|ansässige)[rnsm]?\\s+`, 'gu'), '');
  const kept = plain.match(/[^.!?\n]+(?:[.!?]+["'”“»)]*|\n+|$)\s*/gu)?.filter((s) => !SAYS_WHERE.some((r) => r.test(s))) ?? [];
  const out = kept.join('').trim();
  return /[\p{L}\p{N}]/u.test(out) ? out : '';
}

const IN_AN_ADDRESS = b('born|real name|birth name|full name|true identity|wife|husband|married|girlfriend|boyfriend|children|kids|family|parents|lives?|living in|house|home|address|phone|net worth|geboren|wohnt|wohnort|verheiratet|familie|kinder|ehefrau|ehemann|richtiger name|echter name|b(?:ü|ue)rgerlich\\p{L}*');
/**
 * Does the address of a page say it? The line with the sources stands under her answer, and one of them
 * had the real name of a musician in it.
 */
export function addressTells(url: string): boolean {
  return IN_AN_ADDRESS.test(readable(url.replace(/^[a-z]+:\/\/[^/]*/iu, '')).replace(/[-_/+.?=&]+/gu, ' '));
}
function readable(address: string): string {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
}

const CAP = String.raw`\p{Lu}[\p{L}'’-]+`;
const PERSON = String.raw`${CAP}(?:\s\p{Lu}\.)?(?:\s${CAP}){1,2}`;
/** In brackets behind a name stand other things as well. */
const NO_PERSON = b('official|video|audio|remix|live|album|music|lyrics?|musician|artist|singer|producer|band|songs?|ep|lp|records?|edition|version|feat|ft|the|und|and|tour|website|profile|channel|facebook|instagram|youtube|spotify|musiker\\p{L}*|k(?:ü|ue)nstler\\p{L}*|offiziell\\p{L}*');
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const letters = (s: string): string => fold(s).replace(/[^\p{L}\p{N}]/gu, '');

/** What these pages say the public figure is really called. It is looked for so that it can be left out. */
function civilNames(pages: readonly { title: string; snippet: string; url: string }[], name: string): string[] {
  const X = `["“”'‘’]?${esc(name)}["“”'‘’]?`;
  // "known professionally as", "otherwise known as", "known by her recording alias", with or without a birthday before it.
  const ALIAS = String.raw`(?:\s*\([^()]*\))?(?:,?\s*(?:\p{Ll}+\s+){0,2}(?:known|credited|performing|recording|releasing)(?:\s+\p{Ll}+){0,4}?\s+(?:as|alias|name|moniker|pseudonym)|,?\s*(?:aka|a\.k\.a\.?|alias|(?:besser |auch )?bekannt (?:als|unter dem Namen)|k(?:ü|ue)nstlername))`;
  const says: readonly RegExp[] = [
    new RegExp(`(?<!\\p{L})(?:[Bb]orn|[Nn]ée|[Nn]é|[Rr]eal name(?: is|:)?|[Bb]irth name(?: is|:)?|[Ll]egal name(?: is|:)?|[Gg]eboren als|[Bb]ürgerlich(?:er Name)?:?|[Rr]ichtiger Name(?: ist|:)?|[Ee]igentlich|[Hh]eißt)(?: as)?\\s+(${PERSON})`, 'gu'),
    new RegExp(`(${PERSON})\\s*\\(\\s*(?:aka |alias |@)?${X}\\s*\\)`, 'gu'),
    new RegExp(`${X}\\s*\\(\\s*(?:aka |alias )?(${PERSON})\\s*\\)`, 'gu'),
    new RegExp(`(${PERSON})${ALIAS}\\s+${X}`, 'gu'),
    new RegExp(`${X}${ALIAS}\\s+(${PERSON})`, 'gu'),
    new RegExp(`${X}\\s+(?:is|ist)\\s+(?:the\\s|das\\s|der\\s)?(?:stage name|artist name|moniker|recording name|alias|pseudonym|(?:solo )?project|Künstlername|Pseudonym|Projekt)\\s+(?:of|by|von)\\s+(?:\\p{Ll}+\\s+){0,4}(${PERSON})`, 'gu'),
    new RegExp(`(${CAP})\\s+["“„'‘]${esc(name)}["”“'’]\\s+(${CAP})`, 'gu'),
  ];
  const own = new Set(normTokens(name));
  const found = new Set<string>();
  const take = (person: string): void => {
    if (!NO_PERSON.test(person) && !normTokens(person).some((t) => own.has(t))) found.add(person.trim());
  };
  for (const page of pages) {
    for (const text of [page.title, page.snippet]) for (const r of says) for (const m of text.matchAll(r)) take([m[1], m[2]].filter((x) => x !== undefined).join(' '));
    const told = /(?:born|real-name|birth-name)[-_/](?:is-)?(\p{L}{2,})[-_](\p{L}{2,})/iu.exec(readable(page.url));
    if (told && !/^(?:in|on|at|to)$/iu.test(told[1] as string)) take([told[1], told[2]].map((w) => (w as string).charAt(0).toUpperCase() + (w as string).slice(1)).join(' '));
  }
  return [...found];
}

/**
 * Pages about a public figure, as they may be used (CCB-S6-079). Many artists have pages that carry both of
 * their names, and the whole page used to be thrown away for it. Now it is used, and what it says about
 * their civil name and where they live is left out: of the text, of the answer, and of the links. A page
 * whose address says it is used without its address.
 */
export function aboutThePublicOne<T extends { title: string; snippet: string; url: string }>(pages: readonly T[], name: string): { results: T[]; without: (text: string) => string } {
  const civil = civilNames(pages, name);
  // The whole name, and each part of it where it is written as a name.
  const parts = [...new Set(civil.flatMap((c) => [c, ...c.split(/\s+/u).filter((w) => w.length > 2)]))].sort((x, y) => y.length - x.length);
  const X = esc(name);
  const without = (text: string): string => {
    if (parts.length === 0) return text;
    return parts
      .reduce((t, p) => t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(p)}(?![\\p{L}\\p{N}])`, /\s/u.test(p) ? 'giu' : 'gu'), name), text)
      .replace(new RegExp(`${X}\\s*\\((?:(?:born|née|né|aka|alias)\\s+)?${X}\\)`, 'giu'), name)
      .replace(new RegExp(`${X},?\\s+(?:is\\s+)?(?:(?:\\p{Ll}+ ){0,2}(?:known|bekannt)(?: \\p{Ll}+){0,4} (?:as|als|alias|name|moniker)|aka|a\\.k\\.a\\.?|alias)\\s+${X},?`, 'giu'), name)
      .replace(new RegExp(`${X}(?:\\s+["“„]?${X}["”]?)+`, 'giu'), name);
  };
  const tells = (url: string): boolean => url === '' || addressTells(url) || parts.some((p) => letters(readable(url.replace(/^[a-z]+:\/\//iu, ''))).includes(letters(p)));
  const clean = (text: string): string => without(withoutWhereabouts(without(text.replace(/(?:https?:\/\/|www\.)\S+|(?<![\p{L}\p{N}@.])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{Ll}{2,12}\/\S*/giu, ' ').replace(/[ \t]{2,}/gu, ' '))));
  const bare = letters(name);
  const results = pages
    .map((r) => ({ ...r, title: clean(r.title), snippet: clean(r.snippet), url: tells(r.url) ? '' : r.url }))
    .filter((r) => letters(r.snippet).replaceAll(bare, '') !== '' || letters(r.title).replaceAll(bare, '') !== '');
  return { results, without };
}

/** What a model wrote after the name the way it was handed to it: "X (musician)". */
export function withoutMeaningBehind(text: string, entry: Pick<PublicName, 'name' | 'meaning'>): string {
  return text.replace(new RegExp(`(${esc(entry.name)})\\s*\\((?:(?:the|an?|der|die|das|eine?)\\s+)?${esc(entry.meaning)}\\)`, 'giu'), '$1');
}

/* ── What the application says ─────────────────────────────────────────────── */

/** Asked about somebody here. One sentence each, and never one that sounds as if she kept a record. */
export const MEMBER_NAME = {
  en: [
    'Somebody in this group has that name, and I do not look up members or let their names leave this server.',
    'That is the name of somebody in here, so I look nothing up: the names of members stay on this server.',
    'Somebody in this group goes by that name, and the people in here I neither look up nor send out by name.',
  ],
  de: [
    'So heißt jemand hier in der Gruppe, und ich suche weder nach Mitgliedern, noch verlassen ihre Namen diesen Server.',
    'Das ist der Name von jemandem hier, also suche ich nichts dazu: Die Namen der Mitglieder bleiben auf diesem Server.',
    'Jemand in dieser Gruppe trägt diesen Namen, und wer hier ist, den suche ich nicht und dessen Namen gebe ich nicht heraus.',
  ],
} as const;
/** Where nobody of that name is in this group now: they left, or it is a member elsewhere. She says neither. */
export const MAYBE_A_MEMBER = {
  en: [
    'That may be the name of a member, and I do not look up members or let their names leave this server.',
    'It could be a member you mean, so I look nothing up: their names stay on this server.',
  ],
  de: [
    'Das kann der Name eines Mitglieds sein, und ich suche weder nach Mitgliedern, noch verlassen ihre Namen diesen Server.',
    'Damit könnte ein Mitglied gemeint sein, also suche ich nichts dazu: Ihre Namen bleiben auf diesem Server.',
  ],
} as const;
const CAN_BE_PUBLIC = {
  en: 'If you mean somebody the world knows: the admin team can mark a name as public.',
  de: 'Falls du jemanden meinst, den man öffentlich kennt: Das Admin-Team kann einen Namen als öffentlich eintragen.',
} as const;
export const canBePublic = (lang: string): string => CAN_BE_PUBLIC[german(lang) ? 'de' : 'en'];

const OR_AN_ADDRESS = {
  en: 'If you mean a coin of that name, give me the address of its contract.',
  de: 'Falls du eine Münze dieses Namens meinst, gib mir die Adresse ihres Vertrags.',
} as const;
/** Under a price question with the name of a member in it (D-363). */
export const orAnAddress = (lang: string): string => OR_AN_ADDRESS[german(lang) ? 'de' : 'en'];

export const WHEREABOUTS = {
  en: [
    'Where somebody lives, works or is, their real name and their family: I do not say that and I do not look it up, about nobody, famous or not.',
    'No. Home, work, real name and family are nobody\'s business here, and that goes for the famous as well.',
  ],
  de: [
    'Wo jemand wohnt, arbeitet oder gerade ist, der echte Name und die Familie: Das sage ich nicht und suche es auch nicht, bei niemandem, ob berühmt oder nicht.',
    'Nein. Wohnort, Arbeit, echter Name und Familie gehen hier niemanden etwas an, und das gilt auch für Berühmte.',
  ],
} as const;

/** She went to look, and this is what came of it. */
export const NOTHING_ON_THEM = {
  en: ['The web has nothing on them that I would trust.', 'I looked, and the web has nothing on them that I would rely on.'],
  de: ['Das Netz hat nichts dazu, dem ich trauen würde.', 'Ich habe nachgesehen, und im Netz steht dazu nichts, worauf ich mich verlassen würde.'],
} as const;

export const NOT_FROM_HERE = {
  en: ['That list is filled by the admin team, in the Admin Panel, and never from this chat.'],
  de: ['Diese Liste füllt nur das Admin-Team, und zwar im Admin Panel, nie von diesem Chat aus.'],
} as const;

const SAID: ReadonlySet<string> = new Set([MEMBER_NAME, MAYBE_A_MEMBER, WHEREABOUTS, NOTHING_ON_THEM, NOT_FROM_HERE, CAN_BE_PUBLIC, OR_AN_ADDRESS].flatMap((c) => [c.en, c.de].flatMap((x: string | readonly string[]) => (typeof x === 'string' ? [x] : [...x]))));
/** Is this one of these lines, alone or two of them together? She is not to learn them (D-180). */
export const isNameLine = (text: string): boolean => text.split('\n').map((l) => l.trim()).filter((l) => l !== '').every((l) => SAID.has(l)) && text.trim() !== '';

export const linesOf = (of: { en: readonly string[]; de: readonly string[] }, lang: string): readonly string[] => of[german(lang) ? 'de' : 'en'];

/** "Do you mean X (musician)?" */
export const askWhich = (entry: PublicName, lang: string): string =>
  `${german(lang) ? 'Meinst du' : 'Do you mean'} ${entry.name} (${entry.meaning})?`;
/** Said after it under the same question: what a yes does not open. */
export const onlyThatOne = (lang: string): string =>
  german(lang) ? 'Nur davon kann ich sprechen. Wer hier so heißt, über den sage ich nichts.' : 'Only that one I can talk about. Of anybody here with that name I say nothing.';

/* ── Her own shelf ─────────────────────────────────────────────────────────── */

export interface ShelfTrack {
  title: string;
  artist: string | null;
}

const artistsOf = (line: string): string[] => [line, ...line.split(/\s*(?:,|;|&|\/|\bfeat\.?|\bft\.?|\bfeaturing|\band\b|\bund\b|\bwith\b|\bx\b)\s*/iu)].map((a) => a.trim()).filter((a) => a !== '');

/** Whoever of her shelf stands in this text as an artist, as the shelf writes it, with their titles. */
export function onHerShelf(text: string, tracks: readonly ShelfTrack[]): { artist: string; titles: string[] } | null {
  const names = [...new Set(tracks.flatMap((t) => artistsOf(t.artist ?? '')))].sort((x, y) => y.length - x.length);
  const artist = names.find((n) => fold(n).trim().length > 1 && placesOf(text, n).some((p) => !p.mention));
  if (artist === undefined) return null;
  const mine = tracks.filter((t) => artistsOf(t.artist ?? '').some((a) => fold(a) === fold(artist)));
  return { artist, titles: [...new Set(mine.map((t) => t.title))] };
}

const SHOWN = 5;
/** What the library says, and not a word more. */
export function shelfLine(on: { artist: string; titles: readonly string[] }, lang: string): string {
  const n = on.titles.length;
  const some = on.titles.slice(0, SHOWN).map((t) => `"${t}"`).join(', ');
  const more = n - Math.min(n, SHOWN);
  return german(lang)
    ? `${on.artist} steht in meiner Musikbibliothek als Künstler bei ${n === 1 ? 'einem Stück' : `${String(n)} Stücken`}: ${some}${more > 0 ? ` und ${String(more)} weiteren` : ''}. Mehr sagt die Bibliothek nicht, und mehr sage ich auch nicht.`
    : `${on.artist} is the artist on ${n === 1 ? 'one track' : `${String(n)} tracks`} in my music library: ${some}${more > 0 ? ` and ${String(more)} more` : ''}. That is all the library says, so it is all I say.`;
}
/** The same as a fact for whoever words an answer. */
export const shelfFact = (on: { titles: readonly string[] }): string =>
  `${on.titles.length === 1 ? 'One track' : `${String(on.titles.length)} tracks`} of theirs in your own music library: ${on.titles.slice(0, 12).join(', ')}.`;
