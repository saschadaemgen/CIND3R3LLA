/**
 * What she says around approval before publication (CCB-S6-023, D-284). The application's own
 * sentences: an operator-edited line must not be able to promise publication before approval.
 */

type Lang = 'en' | 'de';

const COPY = {
  asksFirst: {
    en: 'The operator looks at requests first; nothing is public until then.',
    de: 'Der Betreiber sieht sich Anfragen zuerst an, bis dahin ist nichts öffentlich.',
  },
  standingWaiting: {
    en: 'I have passed your request to the operator, who looks at requests first. Nothing of yours is public until it is approved. What you write from now on is held, and appears if the answer is yes. You can take it back at any time, just tell me.',
    de: 'Ich habe deine Bitte an den Betreiber weitergegeben, der jede Anfrage zuerst ansieht. Nichts von dir ist öffentlich, bevor er zugestimmt hat. Was du ab jetzt schreibst, wird zurückgehalten und erscheint, wenn die Antwort ja ist. Du kannst die Bitte jederzeit zurücknehmen, sag es mir einfach.',
  },
  standingAlreadyWaiting: {
    en: 'Your request is already waiting for the operator. Nothing is public until it is approved.',
    de: 'Deine Anfrage wartet schon auf den Betreiber. Vor seiner Zustimmung ist nichts öffentlich.',
  },
  standingAlreadyActive: {
    en: 'You are already publishing, so nothing changes. You can take it back whenever you like, just tell me.',
    de: 'Du veröffentlichst bereits, es ändert sich nichts. Zurücknehmen kannst du es jederzeit, sag es mir einfach.',
  },
  requestCancelled: {
    en: 'I have taken your request back. Nothing of it was public.',
    de: 'Ich habe deine Anfrage zurückgezogen. Nichts davon war öffentlich.',
  },
  nothingPublic: {
    en: 'Nothing of yours is public, so there is nothing to take back.',
    de: 'Von dir ist nichts öffentlich, es gibt also nichts zurückzunehmen.',
  },
  nothingToDelete: {
    en: 'Nothing of yours is public. If you want what I hold of you in this group deleted as well, tell the admins: "Chat with admins".',
    de: 'Von dir ist nichts öffentlich. Möchtest du, dass auch gelöscht wird, was ich in dieser Gruppe von dir habe, sag es den Admins über "Chat mit Admins".',
  },
  singleTakenBack: {
    en: 'That post is private again.',
    de: 'Dieser Beitrag ist wieder privat.',
  },
  directAnnounce: {
    en: 'I have sent you a direct message about it. If you do not see it, reply to this message with "here" and we do it in the group.',
    de: 'Ich habe dir dazu eine direkte Nachricht geschickt. Wenn du sie nicht siehst, antworte auf diese Nachricht mit "hier", dann machen wir es in der Gruppe.',
  },
  whichPost: {
    en: 'Which post do you mean?\n{list}\nReply to this message with its number, or reply to the post itself in the group and say "publish this".',
    de: 'Welchen Beitrag meinst du?\n{list}\nAntworte auf diese Nachricht mit der Nummer, oder antworte in der Gruppe auf den Beitrag selbst und sag "veröffentliche das".',
  },
  noPosts: {
    en: 'I do not hold a post of yours that could be published.',
    de: 'Ich habe keinen Beitrag von dir, der veröffentlicht werden könnte.',
  },
  confirmPost: {
    en: 'Is it this one: "{quote}"?\nReply to this message with yes or no.',
    de: 'Ist es dieser: "{quote}"?\nAntworte auf diese Nachricht mit ja oder nein.',
  },
  agree: {
    en: 'This would appear on the public website: that one post with its media, and your name and profile picture with it. Say "without name" to leave those off. The operator has to approve it first, and you can take it back at any time, just tell me. Your other posts stay private. Publish it?\nReply to this message with yes, "without name", or no.',
    de: 'Auf der öffentlichen Website erschiene: genau dieser Beitrag mit seinen Medien, dazu dein Name und dein Profilbild. Sag "ohne Namen", um beides wegzulassen. Der Betreiber muss zuerst zustimmen, und du kannst ihn jederzeit zurücknehmen, sag es mir einfach. Deine anderen Beiträge bleiben privat. Veröffentlichen?\nAntworte auf diese Nachricht mit ja, "ohne Namen" oder nein.',
  },
  singleWaiting: {
    en: 'It is with the operator now. The post stays private until it is approved, and I will tell you the answer.',
    de: 'Er liegt jetzt beim Betreiber. Der Beitrag bleibt privat, bis zugestimmt ist, und ich sage dir die Antwort.',
  },
  singlePublishedDirectly: {
    en: 'That one post is public now. Your other posts are not. You can take it back whenever you like, just tell me.',
    de: 'Dieser eine Beitrag ist jetzt öffentlich. Deine anderen nicht. Zurücknehmen kannst du ihn jederzeit, sag es mir einfach.',
  },
  dropped: {
    en: 'Left as it was. Nothing is published.',
    de: 'Es bleibt, wie es war. Nichts wird veröffentlicht.',
  },
  notYours: {
    en: 'I can only publish your own posts, so that one stays private.',
    de: 'Ich kann nur deine eigenen Beiträge veröffentlichen, dieser bleibt privat.',
  },
  gone: {
    en: 'I no longer hold that post, so there is nothing to publish.',
    de: 'Diesen Beitrag habe ich nicht mehr, es gibt nichts zu veröffentlichen.',
  },
  cannot: {
    en: 'That post cannot be published here.',
    de: 'Dieser Beitrag kann hier nicht veröffentlicht werden.',
  },
  already: {
    en: 'That post is already public or already waiting.',
    de: 'Dieser Beitrag ist schon öffentlich oder wartet schon.',
  },
  tooMany: {
    en: 'You already have {n} single posts waiting. Let the operator answer those first.',
    de: 'Es warten schon {n} einzelne Beiträge von dir. Warte zuerst auf die Antwort.',
  },
  // CCB-S6-050: an answer counts for exactly the question it replies to.
  questionOver: {
    en: 'That question is no longer open, so I did nothing. The one that counts is the last one I asked about this post.',
    de: 'Diese Frage ist nicht mehr offen, deshalb habe ich nichts getan. Es zählt die letzte, die ich zu diesem Beitrag gestellt habe.',
  },
  ended: {
    en: 'That question is no longer open, so I did nothing. Ask me again and we start fresh.',
    de: 'Diese Frage ist nicht mehr offen, deshalb habe ich nichts getan. Frag mich noch einmal, dann fangen wir neu an.',
  },
  replyToQuestion: {
    en: 'Please reply to my question itself, then I know for certain which one you are answering.',
    de: 'Antworte bitte auf meine Frage selbst, dann weiß ich sicher, welche du beantwortest.',
  },
  failed: {
    en: 'I could not do that just now because of a temporary error. Nothing was published. Please try again.',
    de: 'Das ging gerade wegen eines vorübergehenden Fehlers nicht. Nichts wurde veröffentlicht. Versuch es bitte noch einmal.',
  },
  standingApproved: {
    en: 'your request to publish was approved. What you have written since you asked is public now, and so is what you write from here on. You can take it back at any time, just tell me.',
    de: 'deine Anfrage wurde angenommen. Was du seit der Bitte geschrieben hast, ist jetzt öffentlich, und was du ab jetzt schreibst auch. Zurücknehmen kannst du es jederzeit, sag es mir einfach.',
  },
  standingRefused: {
    en: 'your request to publish was not approved. Nothing of yours is public.',
    de: 'deine Anfrage wurde nicht angenommen. Nichts von dir ist öffentlich.',
  },
  singleApproved: {
    en: 'your post was approved and is public now. Only that one. You can take it back whenever you like, just tell me.',
    de: 'dein Beitrag wurde angenommen und ist jetzt öffentlich. Nur dieser. Zurücknehmen kannst du ihn jederzeit, sag es mir einfach.',
  },
  singleRefused: {
    en: 'your post was not approved. It stays private.',
    de: 'dein Beitrag wurde nicht angenommen. Er bleibt privat.',
  },
  reason: { en: ' The operator says: {reason}', de: ' Der Betreiber sagt: {reason}' },
  operatorWaiting: {
    en: '{n} publication request(s) are waiting for your approval. Open Approvals in the console.',
    de: '{n} Veröffentlichungsanfrage(n) warten auf deine Zustimmung. Öffne Freigaben in der Konsole.',
  },
} as const;

export type ApprovalLine = keyof typeof COPY;

/**
 * How the question of a step begins, to know it by where the core gave no number for it: the
 * first message of a direct chat goes out with the invitation and has none.
 */
export function questionStarts(step: 'which' | 'confirm' | 'agree', lang: string): string {
  const key = step === 'which' ? 'whichPost' : step === 'confirm' ? 'confirmPost' : 'agree';
  return COPY[key][lang === 'de' ? 'de' : 'en'].split(/[\n{]/)[0]!.slice(0, 40);
}

export function approvalLine(
  key: ApprovalLine,
  lang: string,
  vars: Record<string, string> = {},
): string {
  const l: Lang = lang === 'de' ? 'de' : 'en';
  return COPY[key][l].replace(/\{(\w+)\}/g, (whole, name: string) => vars[name] ?? whole);
}
