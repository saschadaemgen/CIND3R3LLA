/**
 * A member and their own name on the list of public names (CCB-S6-074 point 4, D-362). PURE.
 *
 * ONLY ONE'S OWN. No form here takes a name: what is proposed is the name the sender carries, and whatever
 * stands behind the command is what they are known for. Fixed forms and a whole sentence, like the word for
 * new terms: what is not certain is no wish, and goes the way it always went.
 */

export const RELEASE = '/publicname';
export const TAKE_BACK = '/privatename';

export type OwnNameWish = { kind: 'release'; meaning: string } | { kind: 'take-back'; /** It says so without doubt. */ clear: boolean };

const german = (lang: string): boolean => lang.toLowerCase().startsWith('de');
const tidy = (text: string): string => text.trim().replace(/\s+/gu, ' ').replace(/^(?:please|bitte|ok|okay|so|hey)[\s,]+/iu, '').replace(/[\s,]+(?:please|bitte)?[\s.!]*$/iu, '');

const AS = String.raw`(?:\s*(?:,|:|-)?\s*(?:as|als|i am|i'm|ich bin|known as|bekannt als)?\s+(.+))?`;
const RELEASES: readonly RegExp[] = [
  new RegExp(`^(?:release|open|free) my name${AS}$`, 'iu'),
  new RegExp(`^(?:put|add|set) my name (?:on|to) (?:the|your) (?:list of public names|public names? list)${AS}$`, 'iu'),
  new RegExp(`^(?:gib|geb) meinen namen frei${AS}$`, 'iu'),
  new RegExp(`^(?:setz|setze|nimm|schreib|trag) meinen namen (?:auf|in) die liste der (?:ö|oe)ffentlichen namen${AS}$`, 'iu'),
];
const BACK_CLEAR = /^(?:take my name (?:off|from) (?:the|your) (?:list of public names|public names? list)|make my name private again|close my name(?: again)?|nimm meinen namen (?:wieder )?von der liste der (?:ö|oe)ffentlichen namen|mach meinen namen wieder privat)$/iu;
/** Said about something else as often. Counts only where there is a name to take back. */
const BACK = /^(?:take my name back|i take my name back|take my name off the list|ich nehme meinen namen zur(?:ü|ue)ck|nimm meinen namen (?:wieder )?(?:zur(?:ü|ue)ck|von der liste))$/iu;

/** What a message said to her wants with the sender's own name, or null. */
export function wishAboutOwnName(text: string): OwnNameWish | null {
  const said = tidy(text);
  if (said.includes('?')) return null;
  for (const r of RELEASES) {
    const m = r.exec(said);
    if (m) return { kind: 'release', meaning: (m[1] ?? '').trim() };
  }
  if (BACK_CLEAR.test(said)) return { kind: 'take-back', clear: true };
  return BACK.test(said) ? { kind: 'take-back', clear: false } : null;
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
    how: (wake: string) => `I need to know what you are known for. Write ${RELEASE} with it behind, like "${RELEASE} the musician", or say "${wake}, release my name as the musician".`,
    onlyOwn: 'Only your own name, and only what you are known for. For anybody else I take nothing, they have to do it themselves.',
    cannot: 'Your name here cannot go on that list: it is too short, an ordinary word, or has signs in it that I cannot use.',
    ask: (meaning: string, wake: string) =>
      `Shall I propose the name you use here as a public one, "${meaning}"? Whoever runs me decides, and until then nothing changes. ` +
      'If they confirm it, I can talk about that name and look it up where the public one is plainly meant: the word then goes to the model that words my answers and to the web search, always together with what it means. ' +
      'About you, as somebody in this group, I still say nothing. Everybody here can read what you just wrote. ' +
      `You take it back at any moment with ${TAKE_BACK}, or with "${wake}, take my name back".`,
    proposed: (wake: string) => `Proposed. Nothing is open before whoever runs me has confirmed it. To take it back: ${TAKE_BACK}, or "${wake}, take my name back".`,
    stopped: 'Taken back, and it holds from now on: your name is the name of a member again, and I look nothing up under it.',
    cancelled: 'Taken back. It had not been confirmed, so nothing was ever open.',
    listed: 'Your proposal is taken back. The name was put on the list by whoever runs me, though, and not by you, so it stays there. If you do not want that, write to the admins of this group: "Chat with admins".',
    nothing: 'There is nothing of yours to take back here. What you released in another group is taken back there. If your name is on the list and you did not put it there, write to the admins of this group: "Chat with admins".',
  },
  de: {
    how: (wake: string) => `Dazu muss ich wissen, wofür man dich kennt. Schreib ${RELEASE} und dahinter, was es ist, zum Beispiel "${RELEASE} der Musiker", oder sag "${wake}, gib meinen Namen frei als der Musiker".`,
    onlyOwn: 'Nur deinen eigenen Namen, und dahinter nur, wofür man dich kennt. Für andere nehme ich nichts an, das müssen sie selbst tun.',
    cannot: 'Dein Name hier kann nicht auf diese Liste: Er ist zu kurz, ein gewöhnliches Wort oder hat Zeichen, die ich nicht verwenden kann.',
    ask: (meaning: string, wake: string) =>
      `Soll ich den Namen, den du hier trägst, als öffentlichen vorschlagen, "${meaning}"? Wer mich betreibt, entscheidet, und bis dahin ändert sich nichts. ` +
      'Nach der Bestätigung kann ich über diesen Namen sprechen und ihn nachschlagen, wo offensichtlich die öffentliche Bedeutung gemeint ist: Das Wort geht dann an das Modell, das meine Antworten formuliert, und an die Websuche, immer zusammen mit der Bedeutung. ' +
      'Über dich als jemanden in dieser Gruppe sage ich weiterhin nichts. Was du gerade geschrieben hast, können hier alle lesen. ' +
      `Zurücknehmen kannst du es jederzeit mit ${TAKE_BACK} oder mit "${wake}, nimm meinen Namen zurück".`,
    proposed: (wake: string) => `Vorgeschlagen. Bevor es bestätigt ist, ist nichts offen. Zurücknehmen: ${TAKE_BACK} oder "${wake}, nimm meinen Namen zurück".`,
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
      ? `Dein Vorschlag ist bestätigt: ${o.name} steht als öffentlicher Name auf der Liste, mit der Bedeutung "${o.meaning}". Er gilt, sobald auch alle anderen Bescheid wissen, die hier so heißen. Zurücknehmen kannst du es jederzeit in der Gruppe mit ${TAKE_BACK}.`
      : 'Dein Name kommt nicht auf die Liste der öffentlichen Namen. Alles bleibt, wie es war.';
  }
  return o.confirmed
    ? `Your proposal is confirmed: ${o.name} is on the list as a public name, meaning "${o.meaning}". It holds as soon as everybody else here with that name knows. You take it back at any moment in the group with ${TAKE_BACK}.`
    : 'Your name does not go on the list of public names. Everything stays as it was.';
}
