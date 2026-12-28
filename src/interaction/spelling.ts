/**
 * Letters as they are typed without the keyboard for them (CCB-S6-041 part 1, D-306).
 *
 * "ANØM" and "ANOM" are one name. Comparing goes through `fold` in text.ts, which knows these
 * letters too; this is the same thing for text that is SHOWN to a search engine, so it keeps the
 * capitals and leaves the German umlauts as they are.
 */
const PLAIN: readonly [RegExp, string][] = [
  [/ø/g, 'o'], [/Ø/g, 'O'], [/ł/g, 'l'], [/Ł/g, 'L'], [/æ/g, 'ae'], [/Æ/g, 'AE'], [/œ/g, 'oe'], [/Œ/g, 'OE'],
  [/ß/g, 'ss'], [/ẞ/g, 'SS'], [/[đð]/g, 'd'], [/[ĐÐ]/g, 'D'], [/þ/g, 'th'], [/Þ/g, 'Th'], [/ı/g, 'i'],
];

export function plainLetters(text: string): string {
  let out = text.normalize('NFC');
  for (const [re, to] of PLAIN) out = out.replace(re, to);
  return out.replace(/[^\p{ASCII}äöüÄÖÜ]/gu, (c) => {
    const bare = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return bare === '' ? c : bare;
  });
}
