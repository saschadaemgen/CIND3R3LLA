/**
 * A member and their own name on the list of public names (CCB-S6-074 point 4, D-362). PURE.
 *
 * ONLY ONE'S OWN. No form here takes a name: what is proposed is the name the sender carries, and whatever
 * they say beside it is what they are known for. She asks for that where it is missing, shows what she made
 * of it, and a yes to that is what counts (CCB-S6-078).
 */

export const RELEASE = '/publicname';
export const TAKE_BACK = '/privatename';

export type OwnNameWish = { kind: 'release'; meaning: string } | { kind: 'take-back'; /** It says so without doubt. */ clear: boolean };

const german = (lang: string): boolean => lang.toLowerCase().startsWith('de');
const LEAD = /^(?:(?:please|pls|bitte|ok|okay|so|hey|hi|can you|could you|would you|kannst du|k(?:ö|oe)nntest du|w(?:ü|ue)rdest du|i want you to|ich m(?:ö|oe)chte dass du|ich will dass du)[\s,]+)*/iu;
const tidy = (text: string): string => text.trim().replace(/[’`´]/gu, "'").replace(/\s+/gu, ' ').replace(LEAD, '').replace(/[\s,]+(?:please|pls|bitte)?[\s.!?]*$/iu, '');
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
  return null;
}

/* ── What somebody is known for (CCB-S6-078) ──────────────────────────────── */

const INTO = String.raw`(?:(?:well|so|rather|better|more|it'?s|that'?s|make it|say|put|call it|known|as|for|i am|i'm|im|i work as|people know me as|eher|lieber|besser|sag|schreib|bekannt|als|f(?:ü|ue)r|ich bin|ich arbeite als|man kennt mich als)[\s,:]+)`;
const WITH_ARTICLE = new RegExp(String.raw`^${INTO}*(the|a|an|der|die|das|ein|eine)\s+(\p{L}[\p{L}\p{N}'-]*(?:\s+[\p{L}\p{N}'-]+){0,3})$`, 'iu');
const AS_WHAT = new RegExp(String.raw`^${INTO}*(?:as|als|i am|i'm|im|ich bin)\s+(\p{L}[\p{L}-]*(?:\s+\p{L}[\p{L}-]*)?)$`, 'iu');
const ARTICLE: Readonly<Record<string, string>> = { a: 'the', an: 'the', ein: 'der', eine: 'die' };
/** What one does, in the few forms that need no model. */
const DOING: readonly (readonly [RegExp, en: string, de: string])[] = [
  [/^(?:i (?:make|write|produce|play) music|music|(?:ich )?mache? musik|musik)$/iu, 'the musician', 'jemand, der Musik macht'],
  [/^(?:i (?:write|author) (?:books|novels)|(?:ich )?schreibe? (?:b(?:ü|ue)cher|romane))$/iu, 'the author', 'jemand, der Bücher schreibt'],
  [/^(?:i (?:take photos|photograph)|photography|(?:ich )?fotografiere|fotografie)$/iu, 'the photographer', 'jemand, der fotografiert'],
  [/^(?:i paint|painting|(?:ich )?male|malerei)$/iu, 'the painter', 'jemand, der malt'],
];

/** What an answer says somebody is known for, by its form alone, or null where that does not tell. */
export function meaningIn(text: string, lang: string): string | null {
  if (text.includes('?')) return null;
  const said = text.trim().replace(/[’`´]/gu, "'").replace(/\s+/gu, ' ').replace(/^(?:please|bitte)[\s,]+/iu, '').replace(/[\s,]*(?:please|bitte)?[\s.!]*$/iu, '').replace(/["“”„«»]/gu, '');
  for (const [form, en, de] of DOING) if (form.test(said)) return german(lang) ? de : en;
  const a = WITH_ARTICLE.exec(said);
  if (a) return `${ARTICLE[(a[1] as string).toLowerCase()] ?? (a[1] as string).toLowerCase()} ${a[2] as string}`;
  const b = AS_WHAT.exec(said);
  return b ? (german(lang) ? (b[1] as string) : `the ${b[1] as string}`) : null;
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
    known: 'What are you known for? A word or two is enough, like "the musician".',
    onlyOwn: 'Only your own name, and only what you are known for. For anybody else I take nothing, they have to do it themselves.',
    cannot: 'Your name here cannot go on that list: it is too short, an ordinary word, or has signs in it that I cannot use.',
    ask: (meaning: string) =>
      `Shall I propose the name you use here as a public one, "${meaning}"? If these are not the right words, tell me better ones. Whoever runs me decides, and until then nothing changes. ` +
      'If they confirm it, I can talk about that name and look it up where the public one is plainly meant: the word then goes to the model that words my answers and to the web search, always together with what it means. ' +
      'About you, as somebody in this group, I still say nothing. Everybody here can read what you just wrote. ' +
      'You can take your name back at any moment, just tell me.',
    about:
      'Some names are also known in public, that of a musician for one. Whoever runs me keeps a short list of such names. You can propose your own, and they decide. Once it is confirmed, I can talk about that name and look it up where the public one is plainly meant, ' +
      'and the word then goes to the model that words my answers and to the web search. About you, as somebody in this group, I still say nothing, and you can take your name back at any moment. If you want that, tell me what you are known for.',
    askBack: 'Shall I take your name back? Then it is the name of a member again and nothing else, from that moment on.',
    proposed: 'Proposed. Nothing is open before whoever runs me has confirmed it. If you change your mind, just tell me to take your name back.',
    stopped: 'Taken back, and it holds from now on: your name is the name of a member again, and I look nothing up under it.',
    cancelled: 'Taken back. It had not been confirmed, so nothing was ever open.',
    listed: 'Your proposal is taken back. The name was put on the list by whoever runs me, though, and not by you, so it stays there. If you do not want that, write to the admins of this group: "Chat with admins".',
    nothing: 'There is nothing of yours to take back here. What you released in another group is taken back there. If your name is on the list and you did not put it there, write to the admins of this group: "Chat with admins".',
  },
  de: {
    known: 'Wofür kennt man dich? Ein, zwei Worte reichen, zum Beispiel "der Musiker".',
    onlyOwn: 'Nur deinen eigenen Namen, und dahinter nur, wofür man dich kennt. Für andere nehme ich nichts an, das müssen sie selbst tun.',
    cannot: 'Dein Name hier kann nicht auf diese Liste: Er ist zu kurz, ein gewöhnliches Wort oder hat Zeichen, die ich nicht verwenden kann.',
    ask: (meaning: string) =>
      `Soll ich den Namen, den du hier trägst, als öffentlichen vorschlagen, "${meaning}"? Passen die Worte nicht, sag mir bessere. Wer mich betreibt, entscheidet, und bis dahin ändert sich nichts. ` +
      'Nach der Bestätigung kann ich über diesen Namen sprechen und ihn nachschlagen, wo offensichtlich die öffentliche Bedeutung gemeint ist: Das Wort geht dann an das Modell, das meine Antworten formuliert, und an die Websuche, immer zusammen mit der Bedeutung. ' +
      'Über dich als jemanden in dieser Gruppe sage ich weiterhin nichts. Was du gerade geschrieben hast, können hier alle lesen. ' +
      'Zurücknehmen kannst du deinen Namen jederzeit, sag es mir einfach.',
    about:
      'Manche Namen kennt man auch öffentlich, den eines Musikers zum Beispiel. Wer mich betreibt, führt eine kurze Liste solcher Namen. Du kannst deinen eigenen vorschlagen, entschieden wird dort. Ist er bestätigt, kann ich über diesen Namen sprechen und ihn nachschlagen, wo offensichtlich die öffentliche Bedeutung gemeint ist. ' +
      'Das Wort geht dann an das Modell, das meine Antworten formuliert, und an die Websuche. Über dich als jemanden in dieser Gruppe sage ich weiterhin nichts, und zurücknehmen kannst du deinen Namen jederzeit. Möchtest du das, sag mir, wofür man dich kennt.',
    askBack: 'Soll ich deinen Namen zurücknehmen? Dann ist er ab diesem Moment wieder nur der Name eines Mitglieds.',
    proposed: 'Vorgeschlagen. Bevor es bestätigt ist, ist nichts offen. Überlegst du es dir anders, sag mir einfach, dass ich deinen Namen zurücknehmen soll.',
    stopped: 'Zurückgenommen, und das gilt ab sofort: Dein Name ist wieder der Name eines Mitglieds, und ich suche nichts darunter.',
    cancelled: 'Zurückgenommen. Es war noch nicht bestätigt, also war nie etwas offen.',
    listed: 'Dein Vorschlag ist zurückgenommen. Der Name steht aber auf der Liste, weil ihn eingetragen hat, wer mich betreibt, und nicht du. Deshalb bleibt er dort. Möchtest du das nicht, schreib den Admins dieser Gruppe über "Chat mit Admins".',
    nothing: 'Hier gibt es nichts von dir zurückzunehmen. Was du in einer anderen Gruppe freigegeben hast, nimmst du dort zurück. Steht dein Name auf der Liste und du hast ihn nicht vorgeschlagen, schreib den Admins dieser Gruppe über "Chat mit Admins".',
  },
} as const;
export const ownNameTexts = (lang: string): (typeof COPY)['en'] | (typeof COPY)['de'] => COPY[german(lang) ? 'de' : 'en'];

/** Said privately to the one who proposed it. */
export function decisionText(o: { confirmed: boolean; name: string; meaning: string }, lang: string): string {
  if (german(lang)) {
    return o.confirmed
      ? `Dein Vorschlag ist bestätigt: ${o.name} steht als öffentlicher Name auf der Liste, mit der Bedeutung "${o.meaning}". Er gilt, sobald auch alle anderen Bescheid wissen, die hier so heißen. Zurücknehmen kannst du ihn jederzeit, sag es mir einfach in der Gruppe.`
      : 'Dein Name kommt nicht auf die Liste der öffentlichen Namen. Alles bleibt, wie es war.';
  }
  return o.confirmed
    ? `Your proposal is confirmed: ${o.name} is on the list as a public name, meaning "${o.meaning}". It holds as soon as everybody else here with that name knows. You can take it back at any moment, just tell me in the group.`
    : 'Your name does not go on the list of public names. Everything stays as it was.';
}
