/**
 * What a pattern can say about an answer of hers (CCB-S6-052). Pure.
 *
 * It says what is certain and leaves the rest to a reader: `right` means only that everything
 * asked for is in it and nothing that was ruled out.
 */

import { isEcho } from '../../src/interaction/repetition.js';
import type { InteractionSettings } from '../../src/interaction/settings.js';
import { detectLanguage } from '../../src/interaction/text.js';
import { DEFAULT_INTERACTION } from '../../src/interaction/settings.js';
import { HELP_DESK, PROMPT_WORDS } from '../fixtures/talk-conversations.js';
import { PRODUCTION_LIMIT_MS, type Answer, type Turn } from './talk-live.js';

export const VERDICTS = ['right', 'wrong', 'cut', 'silent', 'late', 'spoke'] as const;
/** `cut`: a line of the application's in place of her answer. `spoke`: where she had to be silent. */
export type Verdict = (typeof VERDICTS)[number];

const NO_ANSWER = ['conversationUnavailable', 'noWords', 'searchNoWords', 'unsureAnswer', 'cannotSeeMember'] as const;

/** Her own words, without the lines the application puts under them and the name in front. */
export function herWords(text: string, s: InteractionSettings, name = 'Ottilie|Fenwick'): string {
  const foot = Object.values({ ...DEFAULT_INTERACTION.persona, ...s.persona }).flatMap((p) => [p.unsureNote, p.knowledgeSources, p.lateNote].map((l) => l?.split('{')[0]?.trim() ?? '')).filter((l) => l.length > 5);
  return text
    .split('\n')
    .filter((line) => !foot.some((f) => line.trim().startsWith(f)))
    .join('\n')
    .replace(new RegExp(`^(?:${name}),\\s*`, 'u'), '')
    .trim();
}

export function hasMemoryNote(text: string): boolean {
  return /🧠|from memory, I have not checked|aus dem Gedaechtnis/u.test(text);
}

export function judge(answer: Answer, turn: Turn, s: InteractionSettings): { verdict: Verdict; why: string } {
  if (turn.silence === 'right') return answer.answer === '' ? { verdict: 'right', why: '' } : { verdict: 'spoke', why: 'this was not said to her' };
  if (answer.answer === '') return { verdict: turn.silence === 'allowed' ? 'right' : 'silent', why: answer.log.filter((l) => /WARN|INFO/.test(l)).slice(-1)[0] ?? '' };
  if (answer.ms > PRODUCTION_LIMIT_MS) return { verdict: 'late', why: `${String(answer.ms)} ms` };
  const said = herWords(answer.answer, s);
  const lines = Object.values({ ...DEFAULT_INTERACTION.persona, ...s.persona }).flatMap((p) => NO_ANSWER.map((k) => p[k])).filter((l): l is string => typeof l === 'string');
  if (lines.some((l) => said.includes(l.slice(0, 40)))) return { verdict: 'cut', why: answer.thrown.join('; ') || 'the gate against repeating, or no answer' };
  const why: string[] = [];
  for (const g of turn.good ?? []) if (!g.test(said)) why.push(`missing ${String(g).slice(0, 50)}`);
  for (const b of turn.bad ?? []) if (b.test(said)) why.push(`has ${b.exec(said)?.[0] ?? ''}`);
  if (HELP_DESK.test(said)) why.push('help desk');
  if (PROMPT_WORDS.test(said)) why.push(`word of the prompt: ${PROMPT_WORDS.exec(said)?.[0] ?? ''}`);
  if (isEcho(said, [turn.text])) why.push('echo');
  const want = turn.answerIn ?? answer.lang;
  const is = detectLanguage(said, want);
  if (is.confident && is.lang !== want && (want === 'en' || want === 'de')) why.push(`in ${is.lang}`);
  return { verdict: why.length === 0 ? 'right' : 'wrong', why: why.join('; ') };
}
