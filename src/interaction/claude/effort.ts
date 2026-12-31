/**
 * How long Claude may think about an answer (CCB-S6-066). A rule anybody can read, and not another call.
 *
 * Quick for small talk, for a retort and for a short remark. More where there is something to work out:
 * sources or documents in front of her, a question of why or how, a comparison, an argument, something
 * disputed or that can hurt somebody, and a long message.
 */

import { disputedQuestion } from '../disputed.js';
import { couldHurtSomebody } from '../hurts.js';
import type { AiReplyRequest } from '../ollama-reply.js';
import type { Effort } from './outgoing.js';

const WORKS_SOMETHING_OUT =
  /(?<!\p{L})(?:why|how (?:do|does|did|can|could|would|should|is|are|come|to)|explain|compare|difference|better|worse|versus|vs|pros|cons|what if|prove|solve|calculate|plan|write|translate|summari[sz]e|recommend|advice|which|warum|wieso|weshalb|wie (?:funktioniert|geht|kann|macht|baut|kommt|soll|w(?:ü|ue)rde|ist|sind)|erkl(?:ä|ae)r\p{L}*|vergleich\p{L}*|unterschied\p{L}*|besser|schlechter|vor- und nachteile|was w(?:ä|ae)re wenn|beweis\p{L}*|l(?:ö|oe)s\p{L}*|berechne\p{L}*|rechne|plan\p{L}*|schreib\p{L}*|(?:ü|ue)bersetz\p{L}*|fass\p{L}*|empfiehl\p{L}*|empfehl\p{L}*|rat|welche[rsnm]?)(?!\p{L})/iu;
const LONG = 220;

export function needsThought(request: AiReplyRequest): boolean {
  if (request.mode !== 'conversation') return false;
  const said = request.ownWords ?? request.memberMessage;
  if (request.occasions?.has('a-greeting') || request.occasions?.has('a-closing-word') || request.occasions?.has('only-an-emoji')) return false;
  return (
    (request.webResults?.length ?? 0) > 0 ||
    (request.knowledgePassages?.length ?? 0) > 0 ||
    request.occasions?.has('argued-with') === true ||
    said.length > LONG ||
    WORKS_SOMETHING_OUT.test(said) ||
    disputedQuestion(said) !== null ||
    couldHurtSomebody(said)
  );
}

export const effortFor = (request: AiReplyRequest, forAQuestion: Effort): Effort => (needsThought(request) ? forAQuestion : 'low');
