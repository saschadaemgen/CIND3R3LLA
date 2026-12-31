/**
 * What is true of one model and not of the next (CCB-S6-052, D-331).
 *
 * THE FINDING. Given the chat as a chat, each line in the seat of who said it, `qwen3:14b` was right
 * in 66 of 100 answers instead of 52; `qwen3.8:27b` in 71 instead of 88. So the form belongs to the
 * model in use and not to the program. A model that was not measured gets the list, which is what
 * every model had before.
 */

/** `list`: what was said before stands as a list in the last message. `turns`: as turns of a chat. */
export type ChatForm = 'list' | 'turns';

const MEASURED: readonly (readonly [RegExp, ChatForm])[] = [
  [/^qwen3:14b(?:$|-)/i, 'turns'],
  [/^qwen3\.8:27b(?:$|-)/i, 'list'],
];

export function chatFormFor(model: string): ChatForm {
  return MEASURED.find(([name]) => name.test(model.trim()))?.[1] ?? 'list';
}
