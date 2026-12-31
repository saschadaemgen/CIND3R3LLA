/**
 * Names out, names in (CCB-S6-066, D-335).
 *
 * "member A" stands for a name in everything that is sent, and the program puts the name back into the
 * answer. A name is found as people write it: in other letters of the same look, with an accent more or
 * less, in capitals, as the first part of a longer one, with the s of the genitive.
 */

export interface Hidden {
  /** The text without names. */
  hide(text: string): string;
  /** The answer with the names back in. Null when it names somebody nobody spoke of. */
  restore(text: string): string | null;
}

/** Letters as they sound: 𝓑𝓸𝓫 and BÓB are bob. The second list says where each one stood. */
export function folded(text: string): { letters: string; at: number[] } {
  let letters = '';
  const at: number[] = [];
  let i = 0;
  for (const ch of text) {
    const plain = ch.normalize('NFKD').replace(/\p{M}|\p{Cf}/gu, '').toLowerCase();
    for (const unit of plain) {
      letters += unit;
      for (let k = 0; k < unit.length; k++) at.push(i);
    }
    i += ch.length;
  }
  at.push(text.length);
  return { letters, at };
}

/** Words that are part of many names and no name by themselves. */
export const NO_NAME: ReadonlySet<string> = new Set(
  ('the der die das ein eine and und von van de la le el of mr mrs dr sir captain master big little old new dark black white red blue green ' +
    'king queen lord lady ghost wolf cat dog moon star night light fire ice bot admin user member mitglied anonymous guest gast test ' +
    'simplex simple chat group team crypto bitcoin privacy news free open real just only not you she her his with from').split(' '),
);

const LETTER = /[\p{L}\p{N}]/u;
const isLetter = (s: string | undefined): boolean => s !== undefined && LETTER.test(s);

const label = (n: number): string => (n < 26 ? String.fromCharCode(65 + n) : `${label(Math.floor(n / 26) - 1)}${String.fromCharCode(65 + (n % 26))}`);

/** Addresses that lead into a chat: an invitation, a contact, a file. In any of their forms. */
const INVITATION =
  /(?:simplex:\/|https?:\/\/)[^\s<>"']*(?:#\/?\?v=|\/(?:contact|invitation|file)(?:\/|#)|\/[acgifr]#)[^\s<>"']*|simplex:\/[^\s<>"']+/giu;

export function hideNames(names: readonly string[], o: { hers?: readonly string[]; ids?: readonly string[] } = {}): Hidden {
  const hers = new Set((o.hers ?? []).flatMap((n) => [folded(n).letters.trim(), ...folded(n).letters.split(/[^\p{L}\p{N}]+/u)]).filter((n) => n !== ''));
  /** What is looked for, the longest first, and whose name it is. */
  const wanted: { letters: string; who: string; exact: string | null }[] = [];
  const seen = new Set<string>();
  const add = (letters: string, who: string, exact: string | null): void => {
    if (letters === '' || hers.has(letters) || seen.has(letters)) return;
    seen.add(letters);
    wanted.push({ letters, who, exact });
  };
  const whole = [...new Set(names.map((n) => n.trim()).filter((n) => n !== ''))];
  // The whole names first, so that a part of one never takes the place of another member's name.
  for (const name of whole) {
    const letters = folded(name).letters.trim();
    // Two letters or fewer are a word of the language as often as a name: only as they are written.
    add(letters, name, [...letters].length <= 2 ? name : null);
  }
  for (const name of whole) {
    const letters = folded(name).letters.trim();
    const parts = letters.split(/[^\p{L}\p{N}]+/u).filter((p) => p !== '');
    if (parts.length < 2 && parts[0] === letters) continue;
    for (const part of parts) if ([...part].length >= 3 && !NO_NAME.has(part) && !/^\d+$/.test(part)) add(part, name, null);
  }
  wanted.sort((a, b) => b.letters.length - a.letters.length);

  const nameOf = new Map<string, string>();
  const labelOf = new Map<string, string>();
  const called = (who: string): string => {
    const had = labelOf.get(who);
    if (had !== undefined) return had;
    const next = `member ${label(labelOf.size)}`;
    labelOf.set(who, next);
    nameOf.set(next.slice(7), who);
    return next;
  };

  const hide = (text: string): string => {
    let clean = text.replace(INVITATION, '(link removed)');
    for (const id of o.ids ?? []) if (id.length >= 6) clean = clean.split(id).join('(removed)');
    if (wanted.length === 0) return clean;
    const { letters, at } = folded(clean);
    let out = '';
    let from = 0;
    let i = 0;
    while (i < letters.length) {
      // "\n" in a text that is packed as JSON is a line break and no letter before a name.
      const packed = letters[i - 2] === '\\' && 'nrt'.includes(letters[i - 1] ?? '-');
      const hit = isLetter(letters[i - 1]) && !packed
        ? undefined
        : wanted.find((w) => {
            if (!letters.startsWith(w.letters, i)) return false;
            const end = i + w.letters.length;
            const next = letters[end];
            // The genitive: "Bobs Auto". Only where the word ends with it.
            const over = isLetter(w.letters.at(-1)) && isLetter(next) && !(next === 's' && !isLetter(letters[end + 1]));
            if (over) return false;
            return w.exact === null || clean.slice(at[i], at[end]) === w.exact;
          });
      if (hit === undefined) {
        i++;
        continue;
      }
      const start = at[i] ?? 0;
      const end = at[i + hit.letters.length] ?? clean.length;
      if (start < from) {
        i++;
        continue;
      }
      out += clean.slice(from, start) + called(hit.who);
      from = end;
      i += hit.letters.length;
    }
    return out + clean.slice(from);
  };

  const restore = (text: string): string | null => {
    let unknown = false;
    const back = text.replace(/(?<![\p{L}\p{N}])(?:member|mitglied)[ \u00A0_-](\p{L}{1,3})(?![\p{L}\p{N}])/giu, (found: string, letters: string) => {
      // "a member a day" is no name: the letter is a capital. An s behind it is the genitive.
      const said = /^([A-Z]{1,2})(s?)$/.exec(letters);
      if (said === null) return found;
      const name = nameOf.get(said[1] ?? '');
      if (name === undefined) {
        unknown = true;
        return found;
      }
      return `${name}${said[2] ?? ''}`;
    });
    return unknown ? null : back;
  };

  return { hide, restore };
}
