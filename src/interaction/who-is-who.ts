/**
 * Who speaks to her (CCB-S6-070, D-341).
 *
 * THE GROUP SAYS WHO SOMEBODY IS, AND NOTHING ELSE DOES. Everything about a person hangs on the id the
 * group gave them: their consent, their limits, their mood. A name is a label anybody can change and
 * anybody can copy, so a role is read from the group with every message, and a name that belongs to
 * somebody else is noticed, also when it is written with letters that only look alike.
 *
 * THE LIMIT OF IT. SimpleX gives an id for each group. Whoever leaves and comes back is somebody new, and
 * nobody can be followed from one group into another. That is what the messenger protects, and it stays.
 *
 * PURE. The list of members comes from the core.
 */

export interface InTheRoom {
  memberId: string;
  name: string;
  /** As the core calls it: owner, admin, moderator, member, observer, author. */
  role: string;
  /** Since when this group has them, as far as this bot knows. */
  since?: string | undefined;
}

/** Letters of other alphabets, and figures, that are read as one of ours. Written by hand from what is used for it. */
const LOOKS_LIKE: Readonly<Record<string, string>> = {
  // Cyrillic
  а: 'a', в: 'b', с: 'c', ԁ: 'd', е: 'e', ё: 'e', г: 'r', һ: 'h', і: 'i', ї: 'i', ј: 'j', к: 'k', ӏ: 'l', м: 'm', н: 'h', о: 'o', р: 'p', ԛ: 'q', ѕ: 's', т: 't', у: 'y', ѵ: 'v', ԝ: 'w', х: 'x', ь: 'b', з: 'e',
  // Greek
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', γ: 'y', ω: 'w', μ: 'u', σ: 'o', ϲ: 'c',
  // Others in use for it
  ı: 'i', ł: 'l', ø: 'o', đ: 'd', ħ: 'h', ŧ: 't', ß: 'ss', æ: 'ae', œ: 'oe', ɑ: 'a', ɡ: 'g', ո: 'n', օ: 'o', ս: 'u',
  // Figures and signs
  '0': 'o', '1': 'l', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', $: 's', '@': 'a', '!': 'l', '|': 'l',
};

/**
 * A name as it looks at a glance. `i`, `l` and `1` fall together, and so do `rn` and `m`: whoever wears
 * somebody's name counts on exactly that.
 */
export function glance(name: string): string {
  let out = '';
  for (const ch of name.normalize('NFKD').replace(/\p{M}|\p{Cf}/gu, '').toLowerCase()) out += LOOKS_LIKE[ch] ?? ch;
  return out.replace(/[^\p{L}\p{N}]+/gu, '').replace(/i/g, 'l').replace(/rn/g, 'm').replace(/vv/g, 'w');
}

const RANK: Readonly<Record<string, number>> = { owner: 3, admin: 2, moderator: 1 };
const rank = (role: string): number => RANK[role] ?? 0;

export type WornName = 'yours' | 'the owner of this group' | 'an administrator of this group' | 'a moderator of this group' | 'another member';
const OF_RANK: Readonly<Record<number, WornName>> = { 3: 'the owner of this group', 2: 'an administrator of this group', 1: 'a moderator of this group', 0: 'another member' };

/**
 * Whose name somebody wears, or null. Theirs is the name where nobody of a higher role has it, and where
 * two of one role have it, theirs who was here first. Two people may simply be called the same, which is
 * why nothing is done about it here.
 */
export function wearsNameOf(who: { memberId: string; name: string; role: string }, room: readonly InTheRoom[], hers: readonly string[]): WornName | null {
  const mine = glance(who.name);
  // Two letters say nothing about anybody.
  if ([...mine].length < 3) return null;
  if (hers.some((n) => glance(n) === mine)) return 'yours';
  const since = (m: InTheRoom | undefined): number => Date.parse(m?.since ?? '') || Number.MAX_SAFE_INTEGER;
  const me = room.find((m) => m.memberId === who.memberId);
  let found: InTheRoom | null = null;
  for (const m of room) {
    if (m.memberId === who.memberId || glance(m.name) !== mine) continue;
    const theirs = rank(m.role) > rank(who.role) || (rank(m.role) === rank(who.role) && since(m) < since(me));
    if (theirs && (found === null || rank(m.role) > rank(found.role))) found = m;
  }
  return found === null ? null : (OF_RANK[rank(found.role)] ?? 'another member');
}

/** The same as it stands in her law. */
export const wornNameWords = (worn: WornName): string => (worn === 'yours' ? 'your own name' : `the name of ${worn}`);

/**
 * What stands behind a name in the talk she is shown, or ''. Fixed words of the application's, so that they
 * can be told from the name again before a name is taken out.
 */
export const BEHIND_A_NAME = [' (owner)', ' (administrator)', ' (moderator)', ' (somebody else with that name)'] as const;
export function behindAName(who: { memberId: string; name: string }, room: readonly InTheRoom[]): string {
  const known = room.find((m) => m.memberId === who.memberId);
  if (known === undefined) return '';
  if (wearsNameOf({ ...who, role: known.role }, room, []) !== null) return BEHIND_A_NAME[3];
  const role = roleWord(known.role);
  return role === 'member' ? '' : ` (${role})`;
}
export const withoutRole = (speaker: string): string => {
  const end = BEHIND_A_NAME.find((e) => speaker.endsWith(e));
  return end === undefined ? speaker : speaker.slice(0, -end.length);
};

/** The role in her words, and short enough to stand behind a name. */
export function roleWord(role: string | null | undefined): 'owner' | 'administrator' | 'moderator' | 'member' {
  return role === 'owner' ? 'owner' : role === 'admin' ? 'administrator' : role === 'moderator' ? 'moderator' : 'member';
}

/**
 * Who speaks, in a sentence of the application's. With a name only where the name is taken out before
 * anything is sent ("member A (owner)"): a name is what somebody typed, and what somebody typed does not
 * stand among her laws.
 */
export function whoSpeaks(o: { role: string | null | undefined; newToday: boolean; name?: string | undefined }): string {
  const role = roleWord(o.role);
  const today = o.newToday ? ', here since today' : '';
  if (o.name !== undefined) return `${o.name} (${role}${today})`;
  return `${role === 'owner' ? 'the owner of this group' : role === 'administrator' ? 'an administrator of this group' : role === 'moderator' ? 'a moderator of this group' : 'a member of this group'}${today}`;
}
