/**
 * Is this a question what she thinks, and no wish to have something done (CCB-S6-074, D-361)?
 *
 * THE DEFECT. Asked for her opinion on a design, in a long message with "a public name" and "we want
 * your honest take" in it, she answered that only the member can decide that. The fixed rules had read
 * "public" as a slip of "publish" and "we" as somebody else, and where they find a wish about
 * publishing nobody else is asked.
 *
 * THE GUARD STAYS AS IT WAS. This says "conversation" only where an opinion is asked for AND nothing in
 * the message has the shape of a request: no command, no "can you", no "you should", no "go ahead".
 * One such shape anywhere, whatever it is about, and the message goes the old way, where a request for
 * somebody else is refused. So "what do you think? Publish Bob." is refused like "publish Bob".
 *
 * PURE.
 */

const w = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu');

const ASKS = w(
  "what (?:do|did|would|are) (?:you|u|your) (?:think|thoughts|say about|make of|reckon|do differently|feel about|honestly think|really think)|what(?:'s| is| are) your (?:\\p{L}+ )?(?:opinion|view|take|thoughts?|verdict|feeling)|how do you (?:feel about|like|see|find)|(?:your|an?) (?:honest |own |frank |real )?(?:opinion|take|view|thoughts|verdict) (?:on|about|of|please)|(?:want|like|need|hear|have|get|give (?:me|us)|for) your (?:\\p{L}+ )?(?:opinion|take|view|thoughts|verdict)|(?:honest|own) (?:opinion|take) please|design question|do you (?:think|believe|agree|find)|would you (?:do it|say) (?:differently|that)|is (?:that|it|this) a good idea|good idea or|" +
    'was (?:h(?:ä|ae)ltst|denkst|meinst|sagst) du|wie (?:findest|siehst) du|was w(?:ü|ue)rdest du (?:\\p{L}+ ){0,3}(?:anders|sagen|davon)|dein\\p{L}* (?:\\p{L}+ )?(?:meinung|ansicht|einsch(?:ä|ae)tzung|urteil)|findest du|glaubst du|denkst du|meinst du|ist das eine gute idee|gute idee oder|designfrage|frage zum (?:entwurf|design)',
);

/** What something is done with, in the form of a command. Wide on purpose: it only ever makes stricter. */
const DO =
  '(?:publish|unpublish|republish|release|post|show|hide|make|put|add|take|remove|delete|erase|restore|bring|set|let|approve|allow|mark|share|do|go|just|start|stop|turn|switch|move|list|include|open|enable|' +
  'ver(?:ö|oe)ffentlich\\p{L}*|zeig\\p{L}*|mach\\p{L}*|setz\\p{L}*|nimm|nehm\\p{L}*|stell\\p{L}*|l(?:ö|oe)sch\\p{L}*|gib|hol\\p{L}*|tu|lass\\p{L}*|trag\\p{L}*|schalt\\p{L}*|teil\\p{L}*|poste|versteck\\p{L}*|verbirg|erlaub\\p{L}*|f(?:ü|ue)g\\p{L}*|entfern\\p{L}*)';
/** Where a clause begins: the start, after a stop, after "and", "then", "so", "please". */
const BEGINS = String.raw`(?:^|[.!?;:,\n]\s*|(?<![\p{L}\p{N}])(?:and|then|so|but|or|please|now|und|dann|also|aber|oder|bitte|jetzt|doch)\s+)(?:["'„“(]\s*)?(?:(?:please|just|now|then|ok|okay|yes|bitte|dann|einfach|mal|ja)[\s,]+)*`;
const REQUEST: readonly RegExp[] = [
  new RegExp(`${BEGINS}${DO}(?![\\p{L}\\p{N}])(?!\\s+(?:you|u)(?![\\p{L}]))`, 'iu'),
  // "Do you think" is a question and no "do". "Can you", "will you" and "kannst du" are requests.
  w('(?:can|could|will) (?:you|u|we|i)|would you (?!do it differently|do differently|say|think)(?:please |kindly |mind )?(?:\\p{L}+)|(?:kannst|k(?:ö|oe)nntest|w(?:ü|ue)rdest|willst|magst|darfst) du(?! (?:\\p{L}+ ){0,3}(?:anders|sagen|davon))'),
  w("(?:you|u) (?:should|must|have to|need to|may|shall|can now|ought to|are to)|(?:i|we) (?:want|need|would like|'d like|wish|ask|order|allow|permit|agree|consent)(?! your| to (?:know|hear)| (?:it|this) discussed)|let(?:'s| us)|go ahead|do it|i(?:'m| am) asking you to|has to be|have to be|should be (?:made )?(?:public|published|hidden|deleted)|must be"),
  // "Do you think you could publish Bob?": what is left after the question is the request.
  /~[\s,]*(?:that\s+|dass\s+)?(?:you|u|we|i|du|wir|ich)\s+(?:can|could|may|might|kannst|k(?:ö|oe)nntest|k(?:ö|oe)nnten|k(?:ö|oe)nnte|darfst)(?![\p{L}\p{N}])/iu,
  w('du (?:sollst|solltest|musst|m(?:ü|ue)sstest|darfst|kannst jetzt)|(?:ich|wir) (?:will|wollen|m(?:ö|oe)chte\\p{L}*|brauche\\p{L}*|erlaube\\p{L}*|bitte)(?! (?:\\p{L}+ )?(?:deine|wissen|h(?:ö|oe)ren))|lass uns|tu es|mach es|mach das|nur zu|soll(?:en|te|ten)? (?:\\p{L}+ ){0,3}(?:ver(?:ö|oe)ffentlicht|(?:ö|oe)ffentlich|gel(?:ö|oe)scht)'),
];

/** The very words that ask for the opinion are no request, whatever verb stands in them. */
const OPINION_ITSELF = new RegExp(ASKS.source, 'giu');

export function asksHerView(text: string): boolean {
  if (!ASKS.test(text)) return false;
  const rest = text.replace(OPINION_ITSELF, ' ~ ');
  return !REQUEST.some((r) => r.test(rest));
}
