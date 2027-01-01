/**
 * What she said in her last answers, so that it does not stand in this one too (CCB-S6-073, D-352).
 *
 * THE DEFECT. In a party mood four answers in a row ended with the same glass, and three of four called
 * the owner "boss". Two laws forbid it and stood in front of her each time: an instruction loses against
 * her own answers, which show her how she writes (D-180, D-183). So the program reads those answers, names
 * what is used up, and takes out what is easily taken out: an emoji, and a form of address.
 *
 * PURE. Read from the talk she is shown and from nothing else.
 */

import { normTokens } from './text.js';

const EMOJI = /(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*)/gu;
const emojisOf = (text: string): string[] => [...new Set((text.match(EMOJI) ?? []).map((e) => e.replace(/\uFE0F/g, '')))];

/** What somebody is called in the place of a name. Her own way of speaking, so a list is enough. */
const ADDRESS =
  "boss|chef|chief|captain|darling|honey|hon|sweetheart|sweetie|babe|baby|my (?:dear|love|friend)|dear|friend|buddy|pal|mate|champ|kiddo|kid|sir|madam|your (?:majesty|highness)|sch(?:ä|ae)tzchen|schatz|liebling|s(?:ü|ue)(?:ß|ss)er?|liebes|meine? liebe[rs]?|mein freund|freund|kumpel|kollege|majest(?:ä|ae)t|hoheit|leute|folks";
const CALLED = new RegExp(`(?:^|[,!?.:]\\s*|\\s(?:and|und)\\s)(${ADDRESS})(?=\\s*(?:[,.!?:;]|$|\\p{Extended_Pictographic}))`, 'giu');
const addressesOf = (text: string): string[] => [...new Set([...text.matchAll(CALLED)].map((m) => (m[1] ?? '').toLowerCase()))];

const SMALL = new Set(normTokens('the a an and or but of to in on at is are was it i you your my me we us that this for with not no so if as be have has do does did can will just from by der die das den dem ein eine einen und oder aber in im an auf ist sind war es ich du dein deine mein meine mir mich dir dich wir uns dass dies für mit nicht kein so wenn als hab habe hat kann wird noch nur auch zu zum zur von vom'));
/** Two to four words in a row that stand in more than one of the texts. */
function phrasesOf(texts: readonly string[]): string[] {
  const seen = new Map<string, number>();
  for (const text of texts) {
    const here = new Set<string>();
    for (const part of text.split(/[.!?,:;\n]+/u)) {
      const t = normTokens(part);
      for (let n = 2; n <= 4; n++) {
        for (let i = 0; i + n <= t.length; i++) {
          const words = t.slice(i, i + n);
          if (words.some((w) => w.length >= 4 && !SMALL.has(w))) here.add(words.join(' '));
        }
      }
    }
    for (const phrase of here) seen.set(phrase, (seen.get(phrase) ?? 0) + 1);
  }
  const often = [...seen].filter(([, n]) => n > 1).map(([p]) => p).sort((a, b) => b.length - a.length);
  // "glass up" says nothing that "glass up boss" has not said.
  return often.filter((p, i) => !often.slice(0, i).some((longer) => longer.includes(p)));
}

/** How many answers back each of them is remembered. */
const EMOJI_BACK = 3;
const ADDRESS_BACK = 3;
const PHRASES_BACK = 5;
const MOST = 8;

/** What is used up, for the law that says so. `hers`: her answers, the newest last. */
export function usedLately(hers: readonly string[]): string[] {
  if (hers.length === 0) return [];
  return [
    ...new Set([...hers.slice(-EMOJI_BACK).flatMap(emojisOf), ...hers.slice(-ADDRESS_BACK).flatMap(addressesOf), ...phrasesOf(hers.slice(-PHRASES_BACK))]),
  ].slice(0, MOST);
}

/** They want to see some. */
const WANTS_EMOJI = /(?<!\p{L})(?:emojis?|emoticons?|smileys?|smilies)(?!\p{L})/iu;

/**
 * The answer without an emoji where her last one had one, without one she used just before, and without
 * the address of her last answers. Where nothing but that would be left, it stays.
 */
export function withoutTics(text: string, hers: readonly string[], asked: string): string {
  const last = hers.at(-1);
  if (last === undefined) return text;
  let out = text;
  if (!WANTS_EMOJI.test(asked)) {
    const had = emojisOf(last).length > 0;
    const used = new Set(hers.slice(-EMOJI_BACK).flatMap(emojisOf));
    out = out.replace(EMOJI, (e) => (had || used.has(e.replace(/\uFE0F/g, '')) ? '' : e));
  }
  for (const address of new Set(hers.slice(-ADDRESS_BACK).flatMap(addressesOf))) {
    const a = address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out
      .replace(new RegExp(`,\\s*${a}(?=\\s*(?:[,.!?:;]|$|\\p{Extended_Pictographic}))`, 'giu'), '')
      .replace(new RegExp(`(^|[.!?]\\s+)${a}\\s*[,:]\\s*(\\p{L})`, 'giu'), (_m, before: string, first: string) => `${before}${first.toLocaleUpperCase()}`);
  }
  if (out === text) return text;
  out = out.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,.!?;:])(?!\p{L})/gu, '$1').replace(/[ \t]+$/gmu, '').trim();
  return /[\p{L}\p{N}]/u.test(out) ? out : text;
}
