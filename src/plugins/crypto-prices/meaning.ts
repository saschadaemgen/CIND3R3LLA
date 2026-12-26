/**
 * What a member said about a word that might be a coin (CCB-S6-026, D-287).
 *
 * There is a token for almost every word, so "what does an iPhone cost?" finds one. She may
 * only take a word for a coin when the asset is plainly real, or when a member SAID it is a
 * coin. These are the two readings that decide the second half, pure and without a model:
 *
 *   - did the question already say so ("$WEATHER", "the WEATHER token", a contract)?
 *   - what did the member answer when she asked?
 *
 * Both fail towards asking. A form this file does not know costs one question; a form it
 * wrongly accepts would write a permanent pin.
 */

import { normTokens } from '../../interaction/text.js';

const COIN_NOUNS = new Set([
  'coin',
  'coins',
  'token',
  'tokens',
  'altcoin',
  'memecoin',
  'shitcoin',
  'cryptocurrency',
  'kryptowahrung',
  'kryptowaehrung',
]);
const NOUN = '(?:(?:alt|meme|shit)?coins?|tokens?|cryptocurrency|kryptow(?:ä|ae)hrung)';

/**
 * Words that stand in front of "coin" or "token" without naming one. Metals and the like are
 * things you can hold; the rest are tokens of another trade.
 */
const NOT_A_NAME = new Set(
  (
    'the a an this that these those my your his her our their its some any every each which what one ' +
    'no per new old small big little cheap rare first last other another real single only best ' +
    'der die das den dem des ein eine einen einem einer dieser diese dieses diesen welcher welche ' +
    'welches welchen mein meine meinen dein deine kein keine jeder jede neuer neue alter alte ' +
    'kleiner kleine echter echte ' +
    'gold golden silver silber copper kupfer platinum platin bronze euro cent dollar penny ' +
    'collector collectors sammler antique old ancient chocolate ' +
    'crypto krypto meme stable alt privacy utility governance ' +
    'api access auth bearer session security refresh csrf input output prompt context ai ' +
    'arcade casino subway parking laundry shopping bus train poker game'
  ).split(/\s+/),
);

/** The words this message itself calls a coin, in upper case, in the order they stand. */
export function declaredCoins(text: string): string[] {
  const out: string[] = [];
  const add = (word: string | undefined): void => {
    if (!word) return;
    const key = word.toUpperCase();
    if (NOT_A_NAME.has(word.toLowerCase()) || COIN_NOUNS.has(word.toLowerCase())) return;
    if (!out.includes(key)) out.push(key);
  };
  // "$WEATHER". A digit after the sign is an amount of money, not a ticker.
  for (const m of text.matchAll(/\$(\p{L}[\p{L}\p{N}]{0,19})(?![\p{L}\p{N}])/gu)) add(m[1]);
  // "the WEATHER token", "WEATHER coin", "der WEATHER-Token".
  for (const m of text.matchAll(new RegExp(`([\\p{L}\\p{N}]{2,20})[\\s-]+${NOUN}(?![\\p{L}\\p{N}])`, 'giu'))) {
    add(m[1]);
  }
  // "the token WEATHER": only written as a ticker, or where the sentence says it is a name,
  // because "how much is a token ring cable" puts a word there too.
  for (const m of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${NOUN}\\s+(called |named |namens |genannt )?["'*]?([\\p{L}\\p{N}]{2,20})`, 'giu'))) {
    if (m[1] || /^[\p{Lu}\p{N}]{2,}$/u.test(m[2] ?? '')) add(m[2]);
  }
  return out;
}

export function isCoinNoun(word: string): boolean {
  return COIN_NOUNS.has(word.trim().toLowerCase());
}

const EVM = /(?<![A-Za-z0-9])0x[0-9a-fA-F]{40}(?![A-Za-z0-9])/;
const BASE58 = /(?<![A-Za-z0-9])[1-9A-HJ-NP-Za-km-z]{32,44}(?![A-Za-z0-9])/;

/** A token contract address in the message, exactly as written, or null. */
export function contractIn(text: string): string | null {
  const evm = EVM.exec(text);
  if (evm) return evm[0];
  const b58 = BASE58.exec(text);
  // A long ordinary word is letters only; an address mixes digits and both cases.
  return b58 && /\d/.test(b58[0]) && /[a-z]/.test(b58[0]) && /[A-Z]/.test(b58[0]) ? b58[0] : null;
}

export type CoinAnswer = { kind: 'yes' } | { kind: 'no'; thing: string | null };

const ARTICLES = new Set(
  'the a an my this that das die der den dem ein eine einen einem mein meine meinen'.split(' '),
);
const LEADS = new Set('i ich mean meant meine meinte no nope nah nein ne noe not nicht yes yeah ja jo'.split(' '));
const NO_LEADS = new Set('no nope nah nein ne noe not nicht'.split(' '));

/**
 * The answer to "is that the one you mean?", or null when the message is not one.
 *
 * `saysYes` and `saysNo` are the operator's own word lists. Beside them the member may answer
 * by naming the thing: "the coin" is a yes, "the phone" is a no. Anything longer, and any new
 * question, is not an answer: the question stays open and the message is handled as usual.
 */
export function readCoinAnswer(
  text: string,
  saysYes: (text: string) => boolean,
  saysNo: (text: string) => boolean,
): CoinAnswer | null {
  const tokens = normTokens(text);
  if (tokens.length === 0 || tokens.length > 8) return null;
  if (text.includes('?') && tokens.length > 1) return null;

  const refused = NO_LEADS.has(tokens[0] as string) || saysNo(text);
  // What is left after "no, I meant the": a thing, in at most two words.
  let i = 0;
  while (i < tokens.length && LEADS.has(tokens[i] as string)) i++;
  const hasArticle = ARTICLES.has(tokens[i] ?? '');
  const rest = tokens.slice(hasArticle ? i + 1 : i);
  const names = rest.length >= 1 && rest.length <= 2 && (hasArticle || refused);
  const coin = rest.length >= 1 && rest.length <= 2 && rest.some((t) => COIN_NOUNS.has(t));

  if (refused) return { kind: 'no', thing: names && !coin ? rest.join(' ') : null };
  if (coin) return { kind: 'yes' };
  if (hasArticle && rest.length === 1 && rest[0] === 'one') return { kind: 'yes' };
  if (names) return { kind: 'no', thing: rest.join(' ') };
  return saysYes(text) ? { kind: 'yes' } : null;
}

/** Fills the question. A provider that gives no chain leaves that part out of the sentence. */
export function withoutChain(template: string): string {
  return template.replace(/\s+\S+\s+\{chain\}/g, '').replace(/\s*\{chain\}/g, '');
}

/** A token's own name, as text for a sentence: one line, bounded, no formatting marks. */
export function plainName(name: string): string {
  const clean = name.replace(/[*_~`#!\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > 60 ? `${clean.slice(0, 59)}…` : clean;
}
