/**
 * How long an answer may be, for a model that writes well enough to fill whatever it is given (CCB-S6-070).
 *
 * MEASURED. The law "vary the length, sometimes one word" stood in front of her, and of 120 answers not one
 * had fewer than ten words: "Rude." got two sentences. Told a smaller figure she keeps to it. So the length
 * follows the message by a rule anybody can read, and the dial stays the most of it.
 */

import { longReplyCharBudget, replyCharBudget } from '../personality.js';
import type { AiReplyRequest } from '../ollama-reply.js';
import { normTokens } from '../text.js';
import { needsThought } from './effort.js';

const TINY = 90;
const SMALL = 180;
const SHORT_QUESTION = 240;

export function lengthFor(request: AiReplyRequest): number | undefined {
  if (request.maxChars !== undefined || request.mode !== 'conversation') return request.maxChars;
  const dial = request.personality?.verbosity ?? 5;
  if (needsThought(request)) return longReplyCharBudget(dial);
  const most = replyCharBudget(dial);
  // Where the application gave her something to say, or somebody is not well, no figure hurries her.
  if (
    request.inTrouble === true || (request.topic !== undefined && !request.topic.relaxed) || request.moodNews !== undefined || request.ruleOverview !== undefined || request.lawPage === true ||
    (request.nameableRules?.length ?? 0) > 0 || (request.counted?.length ?? 0) > 0 || (request.requiredLiterals?.length ?? 0) > 0 || (request.truth ?? null) !== null
  ) return most;
  const said = request.ownWords ?? request.memberMessage;
  const words = normTokens(said).length;
  const asks = said.includes('?');
  const passing = ['a-greeting', 'a-closing-word', 'only-an-emoji'].some((o) => request.occasions?.has(o as never) === true);
  if (passing || (!asks && words <= 4)) return Math.min(most, TINY);
  if (!asks && words <= 14) return Math.min(most, SMALL);
  return asks && words <= 8 && request.occasions?.has('about-her') !== true ? Math.min(most, SHORT_QUESTION) : most;
}
