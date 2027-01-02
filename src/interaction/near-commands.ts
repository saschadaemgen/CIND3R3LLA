/**
 * A command that is nearly one she knows (CCB-S6-073, D-351).
 *
 * After new terms forty people have to write one word, and "/rebublish" was told that she does not know
 * that command. She names the right one. SHE NEVER CARRIES ONE OUT ON A GUESS: for /publish, /unpublish and
 * /republish that is a rule of consent, because the member's own word is the consent.
 *
 * Fixed texts, and no persona text: they name a word exactly. PURE.
 */

import { levenshtein } from './text.js';
import { COMMANDS, plainWords, type Command } from './wishes.js';

/** They change what is public. They count only when the message is the command and nothing else. */
export const CONSENT_WORDS: readonly string[] = ['publish', 'unpublish', 'republish'];
const OTHERS: readonly string[] = COMMANDS.filter((c) => !CONSENT_WORDS.includes(c));

const SHAPE = /^\s*[/\\]{1,2}\s*([\p{L}][\p{L}\p{N}_-]{1,31})(.*)$/su;

/** One letter off in a short word, two in a longer one. A swap of two letters is two. */
const room = (word: string): number => (word.length >= 6 ? 2 : 1);

export interface NearCommand {
  /** The commands that may be meant, the nearest only. More than one where they are equally near. */
  words: string[];
  /** It is spelled right, and something else stands beside it. */
  notAlone: boolean;
}

/** What may be meant, or null when nothing she knows is near. */
export function nearCommand(text: string, o: { publishing?: boolean } = {}): NearCommand | null {
  const m = SHAPE.exec(text);
  if (m === null) return null;
  const typed = (m[1] ?? '').toLowerCase();
  const known = [...(o.publishing === false ? [] : CONSENT_WORDS), ...OTHERS];
  if (known.includes(typed)) return { words: [typed], notAlone: (m[2] ?? '').trim() !== '' };
  const far = known.map((word) => ({ word, d: levenshtein(typed, word, 2) })).filter((x) => x.d <= Math.min(room(typed), room(x.word)));
  if (far.length === 0) return null;
  const best = Math.min(...far.map((x) => x.d));
  return { words: far.filter((x) => x.d === best).map((x) => x.word), notAlone: false };
}

/** Plain words first, and the shortcut in brackets behind them (CCB-S6-078). */
export function nearCommandLine(near: NearCommand, lang: string): string {
  const de = lang.toLowerCase().startsWith('de');
  const said = near.words.map((w) => `"${plainWords(w as Command, lang)}" (/${w})`);
  const named = said.length === 1 ? (said[0] as string) : `${said.slice(0, -1).join(', ')} ${de ? 'oder' : 'or'} ${said.at(-1) as string}`;
  // What is shown has "glass slipper" and "the musician" in it, and is an example.
  if (near.notAlone) return de ? `Sag einfach ${named}. Die Abkürzung zählt nur, wenn sie allein in der Nachricht steht.` : `Just say ${named}. The shortcut counts only when it stands alone in the message.`;
  if (said.length > 1) return de ? `Das ist keins meiner Worte. Meinst du ${named}?` : `That is none of my words. Do you mean ${named}?`;
  return de ? `Das ist fast richtig. Sag einfach ${named}.` : `That is nearly it. Just say ${named}.`;
}
