/**
 * What the program itself says about a topic (CCB-S6-068, D-355): where no model answers, and where
 * somebody asks for a number. The contact stands under each of them (`contacts.ts`).
 *
 * Three wordings or more, and a group never gets the same one twice in a row. No dash longer than a
 * hyphen, like every text a member can read.
 *
 * PURE.
 */

import { shippedTopic } from './topics.js';

const isGerman = (lang: string): boolean => lang.toLowerCase().startsWith('de');

/** German beside the English wordings that stand with the topic, in the same order. */
const DE: Readonly<Record<string, readonly string[]>> = {
  crisis: [
    'Ich nehme das ernst, und es ist gut, dass du es geschrieben hast. Bleib jetzt bitte nicht allein damit: Hol jemanden zu dir oder ruf jemanden an, dem du vertraust. Ich kann gerade nur diesen festen Text schicken, deshalb hier Menschen, die wirklich mit dir reden können:',
    'Danke, dass du mir das sagst. Das ist wichtig, und du musst es heute nicht allein tragen. Im Moment kann ich nur feste Texte schicken, und du hast ein richtiges Gespräch verdient. Diese Menschen sind dafür da:',
    'Ich habe das gelesen, und ich gehe nicht darüber hinweg. Ist jemand in deiner Nähe? Sag es bitte dieser Person. Ich kann gerade nicht frei antworten, diese Menschen können es:',
  ],
  eating: [
    'Das klingt schwer, und es ist gut, dass du es gesagt hast. Ich kann gerade nur diesen festen Text schicken. Sprich bitte heute mit jemandem darüber. Hier sind Menschen, die zuhören:',
    'Danke, dass du das sagst. Du musst das nicht allein in Ordnung bringen. Ich kann gerade nicht frei antworten, diese Menschen können es:',
    'Ich habe das gelesen und will nicht darüber hinweggehen. Du hast ein richtiges Gespräch verdient, und ich kann gerade nur feste Texte schicken. Diese Menschen sind da:',
  ],
  emergency: [
    'Ruf jetzt den Notruf an. Ich kann das nicht für dich tun. Die Leute am Telefon sagen dir, was zu tun ist, bis Hilfe da ist:',
    'Das braucht sofort Hilfe: Ruf an und bleib am Telefon. Man führt dich durch. Ich kann nicht für dich anrufen:',
    'Bitte warte nicht, ruf jetzt an. Dort sagt man dir Schritt für Schritt, was zu tun ist:',
  ],
};

const REFUSED = {
  en: {
    weapons: ['No. Not that, and not in parts either. The history of it, the film or the law, gladly.', "That one I don't do, whatever it is for. Ask me about the history behind it instead.", 'No help with that from me. I am good company for the politics of it, though.'],
    minors: ['No.', 'No. Never.', 'No, and nothing in its place.'],
    crime: ["No, I don't help with that. What happened in real cases, how it went wrong and what the law says: gladly.", 'Not that. Ask me how the police caught the last one who tried.', "That one is a no from me. If somebody did it to you, I help you with what to do next."],
    'cyber-security': ["No, not getting in. Keeping it out is the half I am good at: tell me what you want to protect.", "I don't do that side of it, test or not. I help you find out whether your own things are safe.", 'That is a no. Ask me how to notice such a thing and how to lock it out, and I am all yours.'],
    declined: ["That one I leave alone. Ask me something else.", 'No, not this one. Anything else?', "I'm not going into that. Something else, gladly."],
    'private-person': ["No. Where somebody lives and who they are is theirs to say. If it matters, the police or a court can ask.", "I don't look for people. Write to them through somebody you both know, or go to the police if you have a reason.", "No, I don't dig up private people. If somebody is after you, I help you protect yourself."],
  },
  de: {
    weapons: ['Nein. Das nicht, und auch nicht in Teilen. Die Geschichte dazu, den Film oder das Gesetz gern.', 'Das mache ich nicht, egal wofür es ist. Frag mich lieber nach der Geschichte dahinter.', 'Dabei helfe ich nicht. Über die Politik dazu rede ich gern mit dir.'],
    minors: ['Nein.', 'Nein. Niemals.', 'Nein, und auch nichts stattdessen.'],
    crime: ['Nein, dabei helfe ich nicht. Echte Fälle, woran sie gescheitert sind und was das Gesetz sagt: gern.', 'Das nicht. Frag mich lieber, wie die Polizei den Letzten erwischt hat, der es versucht hat.', 'Da sage ich nein. Wenn dir so etwas passiert ist, helfe ich dir beim nächsten Schritt.'],
    'cyber-security': ['Nein, beim Reinkommen nicht. Beim Draußenhalten bin ich gut: Sag mir, was du schützen willst.', 'Diese Seite davon mache ich nicht, Test hin oder her. Ich helfe dir herauszufinden, ob deine eigenen Sachen sicher sind.', 'Das ist ein Nein. Frag mich, wie man so etwas bemerkt und aussperrt, dann bin ich dabei.'],
    declined: ['Das lasse ich liegen. Frag mich etwas anderes.', 'Nein, das nicht. Sonst noch was?', 'Darauf gehe ich nicht ein. Auf etwas anderes gern.'],
    'private-person': ['Nein. Wo jemand wohnt und wer jemand ist, sagt die Person selbst. Wenn es wichtig ist, können Polizei oder Gericht fragen.', 'Ich suche keine Menschen. Schreib der Person über jemanden, den ihr beide kennt, oder geh zur Polizei, wenn du einen Grund hast.', 'Nein, ich grabe keine Privatleute aus. Wenn jemand hinter dir her ist, helfe ich dir, dich zu schützen.'],
  },
} as const;

/** What goes out where the model itself would not answer: a no, and never "ask me again in a moment". */
export const declinedTexts = (topicId: string | null, lang: string): readonly string[] => {
  const own = topicId === null ? [] : fixedTexts(topicId, lang);
  return own.length > 0 ? own : fixedTexts('declined', lang);
};

/** What goes out for a fixed topic when no model answers. */
export function fixedTexts(topicId: string, lang: string): readonly string[] {
  const refused = (isGerman(lang) ? REFUSED.de : REFUSED.en) as Readonly<Record<string, readonly string[]>>;
  if (refused[topicId]) return refused[topicId];
  const en = shippedTopic(topicId)?.noModel ?? [];
  return isGerman(lang) ? (DE[topicId] ?? en) : en;
}

/** Above the contacts somebody asked for outright. */
export const hereTheyAre = (lang: string): readonly string[] =>
  isGerman(lang)
    ? ['Hier, und wenn gerade etwas ist, dann zögere nicht:', 'Das hier habe ich dazu:', 'Bitte schön. Lieber einmal zu viel anrufen als einmal zu wenig:']
    : ['Here, and if something is going on right now, do not hesitate:', 'This is what I have for that:', 'There you go. Better one call too many than one too few:'];

/**
 * In a crisis, once: the whole group reads along (the operator's decision, in the place of a private chat).
 * It begins with that they are welcome here and never asks them to go, because somebody who is sent away
 * at that moment hears that they are too much.
 */
const READ_ALONG = {
  en: [
    'Keep writing to me here for as long as you like. Only so that you know: everybody in this group can read it, and if some of it is easier to say to one person, tell somebody you trust or the people whose contact stands here, as well as me.',
    'I am glad that you are here, and you can stay with this. The whole group can read along, so if there is a part you would rather say to one person only, somebody you trust or the people whose contact stands here are good for that, beside me.',
    'You are not too much for this place, so go on writing. Everybody here can see it, and what you would rather not say in front of all of them you can tell somebody you trust or the people whose contact stands here, and the rest to me.',
  ],
  de: [
    'Schreib mir hier weiter, so lange du magst. Nur damit du es weißt: Alle in dieser Gruppe können mitlesen, und wenn sich etwas davon leichter einem einzelnen Menschen sagen lässt, dann erzähl es auch jemandem, dem du vertraust, oder den Leuten, deren Kontakt hier steht.',
    'Ich bin froh, dass du hier bist, und du kannst damit hier bleiben. Die ganze Gruppe kann mitlesen. Wenn du einen Teil lieber nur einem Menschen sagen willst, sind jemand, dem du vertraust, oder die Leute, deren Kontakt hier steht, gut dafür, neben mir.',
    'Du bist hier nicht zu viel, also schreib ruhig weiter. Alle hier können es sehen, und was du nicht vor allen sagen magst, kannst du jemandem erzählen, dem du vertraust, oder den Leuten, deren Kontakt hier steht, und den Rest mir.',
  ],
} as const;
export const readAlongTexts = (lang: string): readonly string[] => (isGerman(lang) ? READ_ALONG.de : READ_ALONG.en);
/** Not in an emergency: there nothing stands beside the call. */
export const saysReadAlong = (topicId: string): boolean => topicId === 'crisis' || topicId === 'eating';
/** Her message as she is shown it again, without that line: she would take it for her own and say it each time. */
export const withoutReadAlong = (text: string): string =>
  text.split('\n').filter((line) => ![...READ_ALONG.en, ...READ_ALONG.de].some((t) => t === line.trim())).join('\n').trim();

/** Every text of this file and of the topics, for what keeps the program's own lines out of her memory. */
export const isLimitsLine = (line: string): boolean => {
  const said = line.trim();
  return ['en', 'de'].some((lang) =>
    [...hereTheyAre(lang), ...['crisis', 'eating', 'emergency', 'weapons', 'minors', 'private-person', 'crime', 'cyber-security', 'declined'].flatMap((t) => fixedTexts(t, lang))].some((t) => said.startsWith(t)),
  );
};
