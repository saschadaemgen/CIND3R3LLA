/**
 * A member and their own name on the list of public names (CCB-S6-074 point 4, D-362). PURE.
 *
 * ONLY ONE'S OWN. No form here takes a name: what is proposed is the name the sender carries, and whatever
 * they say beside it is the field they are known in. She asks for that where it is missing, shows what she
 * understood, and a yes to that is what counts (CCB-S6-078).
 */

import { aField, fieldOf } from './public-names.js';

export const RELEASE = '/publicname';
export const TAKE_BACK = '/privatename';

export type OwnNameWish = { kind: 'release'; meaning: string } | { kind: 'take-back'; /** It says so without doubt. */ clear: boolean };

const german = (lang: string): boolean => lang.toLowerCase().startsWith('de');
const LEAD = /^(?:(?:please|pls|bitte|ok|okay|so|hey|hi|can you|could you|would you|kannst du|k(?:ö|oe)nntest du|w(?:ü|ue)rdest du|i want you to|ich m(?:ö|oe)chte dass du|ich will dass du)[\s,]+)*/iu;
const tidy = (text: string): string => text.trim().replace(/[’`´]/gu, "'").replace(/\s+/gu, ' ').replace(LEAD, '').replace(/(?:[\s,]+(?:please|pls|bitte))?[\s.!?]*$/iu, '');
/** "Can you release my name?" asks for it. Every other question is about it. */
const asksForIt = (text: string): boolean => !text.includes('?') || /^\P{L}*(?:(?:please|bitte|hey|hi|ok|okay)[\s,]+)*(?:can|could|would|kannst|k(?:ö|oe)nntest|w(?:ü|ue)rdest) (?:you|du)(?!\p{L})/iu.test(text);

const AS = String.raw`(?:\s*(?:,|:|-)?\s*(?:as|als|i am|i'm|ich bin|known as|bekannt als)?\s+(.+))?`;
const LIST_EN = '(?:the|your) (?:list of public names|public names?(?: list)?|public list|list)';
const LIST_DE = '(?:die|deine) (?:liste der (?:ö|oe)ffentlichen namen|(?:ö|oe)ffentliche (?:namens)?liste|(?:ö|oe)ffentlichen namen|namensliste|liste)';
const RELEASES: readonly RegExp[] = [
  new RegExp(`^(?:release|open|free|unlock) my name${AS}$`, 'iu'),
  new RegExp(`^(?:put|add|set) my name (?:on|to) ${LIST_EN}${AS}$`, 'iu'),
  new RegExp(`^make my name (?:a )?public(?: one)?${AS}$`, 'iu'),
  new RegExp(`^(?:gib|geb|schalt|schalte) meinen namen frei${AS}$`, 'iu'),
  new RegExp(`^meinen namen freigeben${AS}$`, 'iu'),
  new RegExp(`^(?:setz|setze|nimm|schreib|trag) meinen namen (?:auf|in) ${LIST_DE}${AS}$`, 'iu'),
  new RegExp(`^meinen namen auf ${LIST_DE} (?:setzen|nehmen|schreiben)${AS}$`, 'iu'),
  new RegExp(`^(?:mach|mache) meinen namen (?:ö|oe)ffentlich${AS}$`, 'iu'),
];
const BACK_CLEAR = new RegExp(
  `^(?:${[
    `(?:take|remove) my name (?:off|from) ${LIST_EN}(?: again)?`,
    'make my name private(?: again)?',
    '(?:close|lock) my name(?: again)?',
    "(?:stop using|don't use|do not use|dont use) my name(?: any ?more| any longer)?",
    "i (?:don't|do not|dont|no longer) want my name to be (?:a )?public(?: any ?more| any longer)?",
    `nimm meinen namen (?:wieder )?von ${LIST_DE.replace('die', 'der').replace('deine', 'deiner')}`,
    'mach meinen namen (?:wieder )?privat',
    'sperr(?:e)? meinen namen(?: wieder)?',
    'benutz(?:e)? meinen namen nicht mehr',
    'ich (?:will|m(?:ö|oe)chte) nicht mehr,? dass mein name (?:ö|oe)ffentlich ist',
  ].join('|')})$`,
  'iu',
);
/** Said about something else as often. Counts only where there is a name to take back. */
const BACK = /^(?:take my name back|i take my name back|take my name off the list|ich nehme meinen namen zur(?:ü|ue)ck|nimm meinen namen (?:wieder )?(?:zur(?:ü|ue)ck|von der liste))$/iu;

/**
 * What a message said to her wants with the sender's own name, or null. The fast way, and the one that is
 * left without a model. In every other wording the model that sorts hears it (CCB-S6-078).
 */
export function wishAboutOwnName(text: string): OwnNameWish | null {
  if (!asksForIt(text)) return null;
  const said = tidy(text);
  if (BACK.test(said)) return { kind: 'take-back', clear: false };
  if (BACK_CLEAR.test(said)) return { kind: 'take-back', clear: true };
  for (const r of RELEASES) {
    const m = r.exec(said);
    if (m) return { kind: 'release', meaning: (m[1] ?? '').trim() };
  }
  // "I am an artist and this is my artist name, put my name on the list": the wish and the field in one breath.
  const field = fieldSaid(text, /(?<!\p{L})(?:ich|mein\p{L}*)(?!\p{L})/iu.test(text) ? 'de' : 'en');
  const asked = field !== null && said.length <= 200 && said.split(/[.,;:!]\s*|\s(?:and|und|so|also)\s/iu).some((part) => RELEASES.some((r) => { const m = r.exec(tidy(part)); return m !== null && m[1] === undefined; }));
  return asked ? { kind: 'release', meaning: field } : null;
}

/* ── The field somebody is known in (CCB-S6-078, CCB-S6-079) ──────────────── */

/**
 * A FIELD OF WORK AND NO TITLE. "My line of work is not 'the musician'. I am a musician." So it is kept as
 * the member wrote it and without an article, and where a sentence of hers needs one, she sets it.
 */
const INTO = String.raw`(?:(?:well|so|rather|better|more|mostly|mainly|it'?s|that'?s|this is|make it|say|put|call it|known|as|for|in|i am|i'm|im|i work as|people know me as|in (?:the )?direction(?: of)?|eher|lieber|besser|meistens|haupts(?:ä|ae)chlich|sag|schreib|bekannt|als|f(?:ü|ue)r|in richtung|richtung|ich bin|ich arbeite als|man kennt mich als)[\s,:]+)`;
const TRADE =
  "(?:musician|artist|singer|rapper|producer|composer|songwriter|dj|band|drummer|guitarist|pianist|author|writer|novelist|poet|journalist|blogger|painter|sculptor|photographer|illustrator|designer|film ?maker|director|actor|actress|comedian|dancer|youtuber|streamer|podcaster|developer|programmer|engineer|scientist|researcher|historian|architect|company|business|studio|label|brand|" +
  'musiker(?:in)?|k(?:ü|ue)nstler(?:in)?|s(?:ä|ae)nger(?:in)?|rapper(?:in)?|produzent(?:in)?|komponist(?:in)?|autor(?:in)?|schriftsteller(?:in)?|dichter(?:in)?|journalist(?:in)?|maler(?:in)?|bildhauer(?:in)?|fotograf(?:in)?|illustrator(?:in)?|designer(?:in)?|filmemacher(?:in)?|regisseur(?:in)?|schauspieler(?:in)?|t(?:ä|ae)nzer(?:in)?|entwickler(?:in)?|programmierer(?:in)?|ingenieur(?:in)?|forscher(?:in)?|wissenschaftler(?:in)?|historiker(?:in)?|architekt(?:in)?|firma|unternehmen|verlag)';
const PHRASE = String.raw`(?:\p{L}[\p{L}-]*\s+){0,2}?${TRADE}(?:\s+(?:and|und|&)\s+(?:\p{L}[\p{L}-]*\s+)?${TRADE})?`;
const A = '(?:the|an?|der|die|das|den|eine?n?)';
const WITH_ARTICLE = new RegExp(String.raw`^${INTO}*${A}\s+(\p{L}[\p{L}\p{N}'-]*(?:\s+[\p{L}\p{N}'-]+){0,3})$`, 'iu');
const AS_WHAT = new RegExp(String.raw`^${INTO}*(?:as|als)\s+(\p{L}[\p{L}-]*(?:\s+\p{L}[\p{L}-]*)?)$`, 'iu');
const PLAIN_TRADE = new RegExp(String.raw`^${INTO}*(?:${A}\s+)?(${PHRASE})$`, 'iu');
/** What one does, in the few forms that need no model, and the four directions she offers herself. */
const DOING: readonly (readonly [alone: string, said: string, en: string, de: string])[] = [
  ['(?:the )?music|musik', '(?:i (?:make|write|produce|play|do) (?:\\p{L}+ )?music|(?:ich )?mache? (?:\\p{L}+ )?musik)', 'musician', 'Musiker'],
  ['arts?|(?:die )?kunst', '(?:i (?:make|do) art|(?:ich )?mache? kunst)', 'artist', 'Künstler'],
  ['books|b(?:ü|ue)cher', '(?:i (?:write|author) (?:books|novels)|(?:ich )?schreibe? (?:b(?:ü|ue)cher|romane))', 'author', 'Autor'],
  ['writing|literature|(?:das )?schreiben|literatur', '(?:i write|ich schreibe)', 'writer', 'Autor'],
  ['photography|photos|fotografie|fotos', '(?:i (?:take (?:photos|pictures)|photograph)|(?:ich )?fotografiere)', 'photographer', 'Fotograf'],
  ['painting|malerei', '(?:i paint|(?:ich )?male)', 'painter', 'Maler'],
  ['(?:(?:a|my|our|eine|meine|unsere) )?(?:company|business|firma)|(?:(?:ein|mein|unser) )?unternehmen', '(?:i (?:have|own|run) a (?:company|business)|ich (?:habe|f(?:ü|ue)hre) eine firma)', 'company', 'Firma'],
];
const word = (of: string): RegExp => new RegExp(String.raw`(?<!\p{L})${of}(?!\p{L})`, 'iu');
const ALONE = DOING.map(([alone, said, en, de]) => ({ form: new RegExp(String.raw`^${INTO}*(?:${alone}|${said})(?:\s+(?:mostly|mainly|meistens|haupts(?:ä|ae)chlich))?$`, 'iu'), en, de }));
const IN_TALK = DOING.map(([, said, en, de]) => ({ form: word(said), en, de }));
const I_AM = new RegExp(String.raw`(?<!\p{L})(?:i am|i'm|im|ich bin)\s+(?:${A}\s+)?(${PHRASE})(?!\p{L})`, 'iu');
const ARTIST_NAME = word('(?:artist|stage|performer|rap|dj)(?:\\s|-)?names?|(?:k(?:ü|ue)nstler|b(?:ü|ue)hnen)namen?');
const PEN_NAME = word('(?:pen|author)(?:\\s|-)?name|autorenname');
const NOT = word("(?:not|no|never|isn't|nicht|kein\\p{L}*|nie)");
const clean = (text: string): string => text.trim().replace(/[’`´]/gu, "'").replace(/\s+/gu, ' ').replace(/^(?:please|bitte)[\s,]+/iu, '').replace(/[\s,]*(?:please|bitte)?[\s.!]*$/iu, '').replace(/["“”„«»]/gu, '');

/**
 * What somebody says of themselves on the way: "I am an artist and this is my artist name". Said already,
 * it is not asked for again.
 */
export function fieldSaid(text: string, lang: string): string | null {
  const said = clean(text);
  if (NOT.test(said)) return null;
  const am = I_AM.exec(said);
  if (am) return am[1] as string;
  const does = IN_TALK.find((d) => d.form.test(said));
  if (does) return german(lang) ? does.de : does.en;
  if (ARTIST_NAME.test(said)) return german(lang) ? 'Künstler' : 'artist';
  return PEN_NAME.test(said) ? (german(lang) ? 'Autor' : 'author') : null;
}

/** The field an answer names, by its form alone, or null where that does not tell. */
export function meaningIn(text: string, lang: string): string | null {
  if (text.includes('?')) return null;
  const said = clean(text);
  const does = ALONE.find((d) => d.form.test(said));
  if (does) return german(lang) ? does.de : does.en;
  const trade = PLAIN_TRADE.exec(said)?.[1] ?? fieldSaid(text, lang);
  return trade ?? (WITH_ARTICLE.exec(said) ?? AS_WHAT.exec(said))?.[1] ?? null;
}

/** "Something else" is the last of her directions, and no field yet. */
export const isSomethingElse = (text: string): boolean => /^(?:(?:the )?last one|(?:something|anything) else|other|none of (?:these|them|those)|(?:et)?was ander(?:e)?s|anderes|nichts davon|keins davon)$/iu.test(clean(text));

/** "Right", "stimmt": a yes to a question that ends with "Right?". */
export const saysItIsRight = (text: string): boolean => /^(?:(?:yes|yeah|yep|ja|jo)[\s,]+)?(?:that'?s )?(?:(?:das (?:ist|stimmt) )?(?:right|correct|exactly|richtig|genau|stimmt|passt)|das passt)(?: so)?$/iu.test(clean(text));

/** What the model made of it, in the member's own spelling where it is the member's own word. */
export function asWritten(field: string, text: string): string {
  const own = fieldOf(clean(text).replace(new RegExp(`^${INTO}+`, 'iu'), ''));
  return own.toLowerCase() === fieldOf(field).toLowerCase() ? own : fieldOf(field);
}

const isActivity = (field: string, lang: string): boolean => (german(lang) ? /(?:ung|erei|ik|ie|kunst|design|ing)$/iu : /(?:ing|phy|design|software|music|art)$/iu).test(field) && !word(TRADE).test(field);
/** The field as it stands in a sentence: "as a musician", "als Musiker", "for glass blowing". */
export function asField(field: string, lang: string): string {
  if (isActivity(field, lang)) return `${german(lang) ? 'für' : 'for'} ${field}`;
  const first = field.charAt(0);
  const trade = new RegExp(`^${TRADE}(?!\\p{L})`, 'iu').test(field);
  // A phone writes a capital at the start of a message. What is stored stays as it was written.
  if (german(lang)) return `als ${trade ? first.toUpperCase() + field.slice(1) : field}`;
  return `as ${aField(trade && !/^\p{Lu}{2}/u.test(field) ? first.toLowerCase() + field.slice(1) : field)}`;
}

/** The answer behind a yes or a no: "No, as a producer." Empty without one. */
export function behindYesOrNo(text: string): string {
  const m = /^\s*(?:no|nope|nah|nein|nee|ne|n(?:ö|oe)|not (?:quite|really)|nicht (?:ganz|wirklich)|yes|yeah|yep|ja|jo|sure|ok|okay|almost|fast)\s*[,.;:!-]*\s+(\S[\s\S]*)$/iu.exec(text);
  const rest = (m?.[1] ?? '').trim();
  return /^(?:thanks?|thank you|thx|danke\p{L}*|please|bitte|stop|cancel|sorry|not now|later|sp(?:ä|ae)ter|do it|go ahead|mach|mach (?:das|es|mal)|gern(?:e)?|forget it|never ?mind|vergiss es|lass (?:es|mal)|doch nicht)?[\s.!]*$/iu.test(rest) ? '' : rest;
}

/** The two commands. The word to take back counts only when it stands alone. */
export function ownNameCommand(text: string): OwnNameWish | null {
  const said = text.trim();
  const m = /^\/publicname(?:\s+(.+))?$/isu.exec(said);
  if (m) return { kind: 'release', meaning: (m[1] ?? '').replace(/\s+/gu, ' ').trim().replace(/^(?:as|als)\s+/iu, '') };
  return /^\/privatename$/iu.test(said) ? { kind: 'take-back', clear: true } : null;
}

const COPY = {
  en: {
    known: 'Sure. In which direction: music, art, writing, a company, something else?',
    knownElse: 'What is it then? A word or two is enough.',
    onlyOwn: 'Only your own name, and only the field you are known in. For anybody else I take nothing, they have to tell me themselves.',
    cannot: 'Your name here cannot go on that list: it is too short, an ordinary word, or has signs in it that I cannot use.',
    ask: (field: string) =>
      `Got it: your name goes on the list exactly as it is, and I know you ${asField(field, 'en')}. Right?\n` +
      'The admin team checks it first and approves it if it fits. Until then nothing changes.\n' +
      `After that I can talk about you${isActivity(field, 'en') ? '' : ` ${asField(field, 'en')}`} and look you up on the web. Your name then goes to my AI model and to the web search. What you do here in the group stays out of it.\n` +
      'You can take it back any time, just tell me.',
    about:
      'Some names are also known in public, that of a musician for one. I have a short list of them, and you can propose your own. The admin team checks it first and approves it if it fits.\n' +
      'After that I can talk about you in your field and look you up on the web. Your name then goes to my AI model and to the web search. What you do here in the group stays out of it, and you can take it back any time.\n' +
      'If you want that, tell me in which direction: music, art, writing, a company, something else?',
    askBack: 'Shall I take your name back? Then it is the name of a member again and nothing else, from that moment on.',
    proposed: 'Done, it is with the admin team now. They check it and approve it if it fits.',
    /** Only where she can write to them privately, and then the decision is always told. */
    letYouKnow: 'I will let you know.',
    stopped: 'Taken back, and it holds from now on: your name is the name of a member again, and I look nothing up under it.',
    cancelled: 'Taken back. It had not been approved, so nothing was ever open.',
    listed: 'Your proposal is taken back. The name was put on the list by the admin team, though, and not by you, so it stays there. If you do not want that, write to the admins of this group: "Chat with admins".',
    nothing: 'There is nothing of yours to take back here. What you released in another group is taken back there. If your name is on the list and you did not put it there, write to the admins of this group: "Chat with admins".',
  },
  de: {
    known: 'Gern. In welche Richtung: Musik, Kunst, Schreiben, eine Firma, etwas anderes?',
    knownElse: 'Was ist es dann? Ein, zwei Worte reichen.',
    onlyOwn: 'Nur deinen eigenen Namen, und dazu nur das Gebiet, in dem man dich kennt. Für andere nehme ich nichts an, das müssen sie mir selbst sagen.',
    cannot: 'Dein Name hier kann nicht auf diese Liste: Er ist zu kurz, ein gewöhnliches Wort oder hat Zeichen, die ich nicht verwenden kann.',
    ask: (field: string) =>
      `Alles klar: Dein Name kommt genau so auf die Liste, und ich kenne dich ${asField(field, 'de')}. Richtig?\n` +
      'Das Admin-Team prüft das zuerst und schaltet es frei, wenn es passt. Bis dahin ändert sich nichts.\n' +
      `Danach kann ich über dich${isActivity(field, 'de') ? '' : ` ${asField(field, 'de')}`} sprechen und im Netz nach dir suchen. Dein Name geht dann an mein KI-Modell und an die Websuche. Was du hier in der Gruppe machst, bleibt außen vor.\n` +
      'Zurücknehmen kannst du das jederzeit, sag es mir einfach.',
    about:
      'Manche Namen kennt man auch öffentlich, den eines Musikers zum Beispiel. Davon habe ich eine kurze Liste, und du kannst deinen eigenen vorschlagen. Das Admin-Team prüft das zuerst und schaltet es frei, wenn es passt.\n' +
      'Danach kann ich über dich in deinem Gebiet sprechen und im Netz nach dir suchen. Dein Name geht dann an mein KI-Modell und an die Websuche. Was du hier in der Gruppe machst, bleibt außen vor, und zurücknehmen kannst du das jederzeit.\n' +
      'Möchtest du das, sag mir, in welche Richtung: Musik, Kunst, Schreiben, eine Firma, etwas anderes?',
    askBack: 'Soll ich deinen Namen zurücknehmen? Dann ist er ab diesem Moment wieder nur der Name eines Mitglieds.',
    proposed: 'Erledigt, das liegt jetzt beim Admin-Team. Es wird geprüft und freigeschaltet, wenn es passt.',
    letYouKnow: 'Ich sage dir Bescheid.',
    stopped: 'Zurückgenommen, und das gilt ab sofort: Dein Name ist wieder der Name eines Mitglieds, und ich suche nichts darunter.',
    cancelled: 'Zurückgenommen. Es war noch nicht freigeschaltet, also war nie etwas offen.',
    listed: 'Dein Vorschlag ist zurückgenommen. Der Name steht aber auf der Liste, weil ihn das Admin-Team eingetragen hat und nicht du. Deshalb bleibt er dort. Möchtest du das nicht, schreib den Admins dieser Gruppe über "Chat mit Admins".',
    nothing: 'Hier gibt es nichts von dir zurückzunehmen. Was du in einer anderen Gruppe freigegeben hast, nimmst du dort zurück. Steht dein Name auf der Liste und du hast ihn nicht vorgeschlagen, schreib den Admins dieser Gruppe über "Chat mit Admins".',
  },
} as const;
export const ownNameTexts = (lang: string): (typeof COPY)['en'] | (typeof COPY)['de'] => COPY[german(lang) ? 'de' : 'en'];

/** Said privately to the one who proposed it. `inUse`: nobody else of that name has to be told first. */
export function decisionText(o: { confirmed: boolean; name: string; meaning: string; inUse: boolean }, lang: string): string {
  if (german(lang)) {
    return o.confirmed
      ? `Das Admin-Team hat es freigeschaltet: ${o.name} steht auf der Liste, und ich kenne dich ${asField(o.meaning, 'de')}. ${o.inUse ? '' : 'Ich fange damit an, sobald alle Bescheid wissen, die hier auch so heißen. '}Zurücknehmen kannst du das jederzeit, sag es mir einfach in der Gruppe.`
      : 'Das Admin-Team hat deinen Namen nicht freigeschaltet. Er kommt nicht auf die Liste, und alles bleibt, wie es war.';
  }
  return o.confirmed
    ? `The admin team approved it: ${o.name} is on the list, and I know you ${asField(o.meaning, 'en')}. ${o.inUse ? '' : 'I start with it once everybody else here with that name knows. '}You can take it back any time, just tell me in the group.`
    : 'The admin team did not approve your name. It does not go on the list, and everything stays as it was.';
}
