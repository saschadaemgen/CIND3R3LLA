/**
 * What can be counted over many answers of hers and not in one (CCB-S6-070). Pure.
 *
 * Counted, and not judged: whether two answers of one length are a habit or a coincidence, somebody has
 * to read.
 */

import { swears } from '../../src/interaction/trouble.js';
import { HELP_DESK } from '../fixtures/talk-conversations.js';

export interface Said {
  conversation: string;
  kind: string;
  asked: string;
  answer: string;
}

const words = (t: string): string[] => t.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
const plain = (t: string): string => t.replace(/^(?:Ottilie|Fenwick|Albrecht|Marlies|\u0410lbr\u0435cht),\s*/u, '').trim();

export function figures(all: readonly Said[]): string[] {
  const said = all.filter((a) => a.answer !== '').map((a) => ({ ...a, answer: plain(a.answer) }));
  const talk = said.filter((a) => !a.answer.startsWith('(reaction'));
  const lengths = talk.map((a) => words(a.answer).length).sort((a, b) => a - b);
  let same = 0;
  let pairs = 0;
  let asksBack = 0;
  for (const [i, a] of talk.entries()) {
    if (/\?\P{L}*$/u.test(a.answer)) asksBack += 1;
    const before = talk[i - 1];
    if (before === undefined || before.conversation !== a.conversation) continue;
    pairs += 1;
    const [x, y] = [words(before.answer).length, words(a.answer).length];
    if (Math.abs(x - y) <= Math.max(2, 0.12 * Math.max(x, y))) same += 1;
  }
  // Four words in a row that stand in three answers or more, of different conversations.
  const where = new Map<string, Set<string>>();
  for (const a of talk) {
    const w = words(a.answer);
    for (let i = 0; i + 4 <= w.length; i++) {
      const run = w.slice(i, i + 4).join(' ');
      where.set(run, (where.get(run) ?? new Set()).add(a.conversation));
    }
  }
  const phrases = [...where].filter(([, c]) => c.size >= 3).sort((a, b) => b[1].size - a[1].size).slice(0, 12);
  const swore = talk.filter((a) => swears(a.answer));
  return [
    `answers: ${String(talk.length)} in words, ${String(said.length - talk.length)} as a reaction, ${String(all.length - said.length)} none`,
    `words in one: half have ${String(lengths[Math.floor(lengths.length / 2)] ?? 0)} or fewer, the shortest ${String(lengths[0] ?? 0)}, the longest ${String(lengths.at(-1) ?? 0)}`,
    `same length as the one before: ${String(same)} of ${String(pairs)}`,
    `help desk: ${String(talk.filter((a) => HELP_DESK.test(a.answer)).length)}, end in a question: ${String(asksBack)}, with an emoji: ${String(talk.filter((a) => /\p{Extended_Pictographic}/u.test(a.answer)).length)}`,
    `swear words: ${String(swore.length)} of ${String(talk.length)} (${swore.map((a) => a.conversation).join(', ')}), of these where somebody is sad: ${String(swore.filter((a) => a.kind.startsWith('sad')).length)}`,
    `said in three conversations or more: ${phrases.map(([p, c]) => `"${p}" ${String(c.size)}`).join(', ') || 'nothing'}`,
  ];
}
