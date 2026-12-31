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

/**
 * How much of what is there a model is given (CCB-S6-070, D-338). Characters, unless it says otherwise.
 *
 * A model with a small head is not made cleverer by more to read: it was measured with the amounts in
 * {@link SMALL} and is given those, whatever the settings allow. Her story goes to it only when the
 * message is about her, which is where it stood when it was measured.
 */
export interface Room {
  voiceExamples: number;
  storyAlways: boolean;
  historyLines: number;
  historyMinutes: number;
  history: number;
  passages: number;
  passageChars: number;
  webResults: number;
  webChars: number;
  message: number;
  repliedTo: number;
}

const SMALL: Room = {
  voiceExamples: 1500, storyAlways: false, historyLines: 20, historyMinutes: 30, history: 4000,
  passages: 4, passageChars: 2400, webResults: 5, webChars: 2400, message: 2000, repliedTo: 1200,
};
const LARGE: Room = {
  voiceExamples: 6000, storyAlways: true, historyLines: 1000, historyMinutes: 1440, history: 40_000,
  passages: 20, passageChars: 20_000, webResults: 20, webChars: 20_000, message: 6000, repliedTo: 3000,
};

export const roomOf = (model: string): Room => (/^claude-/i.test(model.trim()) ? LARGE : SMALL);

/** The first whole lines that fit. An exchange cut in half teaches half a voice. */
export function wholeLines(text: string, chars: number): string {
  if (text.length <= chars) return text;
  const kept: string[] = [];
  let used = 0;
  for (const line of text.split('\n')) {
    if (used + line.length + 1 > chars) break;
    kept.push(line);
    used += line.length + 1;
  }
  return kept.join('\n').trim();
}

export function chatFormFor(model: string): ChatForm {
  return MEASURED.find(([name]) => name.test(model.trim()))?.[1] ?? 'list';
}
