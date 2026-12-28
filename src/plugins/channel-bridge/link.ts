/**
 * What a pasted link is, read off the link itself (CCB-S6-049, D-313): said at once, before the
 * core is asked and without the network.
 *
 * SimpleX writes the kind into its short links as one letter: `/c#` a channel, `/g#` a group, `/a#`
 * an address, `/i#` an invitation. A long link does not say what it is for; there the core decides.
 */

import { createHash } from 'node:crypto';

export type LinkKind = 'channel' | 'group' | 'address' | 'invitation' | 'long' | 'other' | 'none';

const SHORT = /^(?:https:\/\/[^/\s#]+|simplex:)\/([a-z])(?:\/)?#([^\s?]+)\S*$/i;
const LETTERS: Record<string, LinkKind> = { c: 'channel', g: 'group', a: 'address', i: 'invitation' };

export function linkKind(link: string): LinkKind {
  const text = link.trim();
  const short = SHORT.exec(text);
  if (short) return LETTERS[(short[1] ?? '').toLowerCase()] ?? 'other';
  if (/^(?:https:\/\/[^/\s#]+|simplex:)\/invitation(?:\/)?#\S+$/i.test(text)) return 'invitation';
  if (/^(?:https:\/\/[^/\s#]+|simplex:)\/contact(?:\/)?#\S+$/i.test(text)) return 'long';
  return 'none';
}

const LOOKS = 'A channel link has /c# in it.';

/** What is wrong with a link, for whoever pasted it, or null where only the core can say. */
export function linkRefusal(link: string): string | null {
  switch (linkKind(link)) {
    case 'channel':
    case 'long':
      return null;
    case 'group':
      return `That is the link of a group. ${LOOKS}`;
    case 'address':
      return `That is the address of a person or a bot. ${LOOKS}`;
    case 'invitation':
      return `That is an invitation for one person. ${LOOKS}`;
    case 'other':
      return `That SimpleX link is not one of a channel. ${LOOKS}`;
    case 'none':
      return `That is no SimpleX link. ${LOOKS} Check that it was copied whole.`;
  }
}

/**
 * The same channel by its short link, whatever server name or addition stands around it. A hash,
 * because the link lets anybody in who has it. Null for anything but a channel's short link.
 */
export function linkKeyOf(link: string | null | undefined): string | null {
  const text = (link ?? '').trim();
  if (linkKind(text) !== 'channel') return null;
  return `short:${createHash('sha256').update(SHORT.exec(text)?.[2] ?? '').digest('hex').slice(0, 16)}`;
}
