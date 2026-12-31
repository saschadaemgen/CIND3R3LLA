/**
 * The sentence of every help desk, taken out of her answers (CCB-S6-052, D-330).
 *
 * "How can I assist you today?" stood under eleven of twenty greetings, whatever the laws said of
 * her character: it is what the model falls back to. The offer goes, the rest of the answer stays.
 * Never in a reply to somebody who asked for help. PURE.
 */

const OFFER =
  /(?:^|(?<=[.!?…]\s)|(?<=\n)|(?<=\p{Extended_Pictographic}\uFE0F?\s?))[^.!?\n]*?(?:how (?:can|may) I (?:help|assist)|what can I (?:do|help) (?:for|you)|can I help you with|(?:feel free|don'?t hesitate) to (?:ask|reach)|let me know if (?:you|there)|is there anything else|anything else I can|(?:I'?m|I am) (?:always )?(?:happy|glad|here) to (?:help|assist)|would you like (?:some |any )?(?:more )?(?:tips|help|ideas|suggestions)|wie kann ich (?:dir |euch |ihnen )?(?:heute )?(?:helfen|behilflich|weiterhelfen)|was kann ich (?:heute )?für (?:dich|euch|sie) tun|kann ich (?:dir|euch) (?:noch |sonst |irgendwie |bei etwas |mit etwas )*(?:weiter)?helfen|steh(?:e|') (?:ich )?(?:dir |euch )?(?:jederzeit |gerne? )?zur verfügung|lass(?:t)? (?:es )?mich (?:einfach )?wissen|womit kann ich|melde dich (?:einfach|gerne?)|ich helfe (?:dir )?gerne?|en qu[eé] puedo ayudar\p{L}*|(?:puedo|te puedo) ayudar\p{L}* en algo|wat kan ik voor (?:je|jou|jullie) doen|waarmee kan ik (?:je )?helpen|(?:jak|w czym) mog[eę] (?:ci )?pom[oó]c|(?:як|чим) (?:я )?(?:можу|мож[уи]) (?:вам |тобі )?допомогти|(?:как|чем) (?:я )?могу (?:вам |тебе )?помочь|comment puis-je (?:t'|vous )?aider|(?:que|qu'est-ce que je) (?:puis-je|peux) faire pour (?:toi|vous)|tu as besoin de quelque chose|come posso aiutar\p{L}*|(?:qualcosa|cosa) (?:con cui|che) posso (?:aiutar\p{L}*|fare)|como posso (?:te )?ajudar)[^.!?\n]*[.!?…]*\s*(?:\p{Extended_Pictographic}\uFE0F?\s*)*/giu;

const ASKED_FOR_HELP = /(?<![\p{L}])(?:help|assist|hilf|hilfe|helfen|tips?|tipps?|ideas?|ideen?|advice|rat|suggest\p{L}*|vorschl\p{L}*)(?![\p{L}])/iu;

/** The answer without the offer. Unchanged where nothing would be left, or where help was asked for. */
export function withoutHelpDesk(reply: string, asked: string): { text: string; removed: boolean; only: boolean } {
  if (ASKED_FOR_HELP.test(asked)) return { text: reply, removed: false, only: false };
  const text = reply.normalize('NFC').replace(OFFER, '').replace(/[ \t]{2,}/g, ' ').trim();
  if (text === reply.normalize('NFC').trim()) return { text: reply, removed: false, only: false };
  const only = (text.match(/[\p{L}\p{N}]/gu) ?? []).length < 2;
  return { text: only ? reply : text, removed: !only, only };
}
