/**
 * "Groups in this stream" on a stream's page (CCB-S6-001, laid out in rows under CCB-S6-035).
 *
 * An instance stores `messages.group_id` values. A visitor's operator thinks in groups, and
 * one group can sit behind several of those ids: the core keeps a record per bot and per
 * membership (see `capture/rooms.ts`). So one checkbox stands for one ROOM and carries every
 * record id it has, and a stored id that belongs to no room is shown as missing and stays
 * ticked. Dropping it on the next Save could empty the selection, and an empty selection
 * means every group.
 */

import { isChannelRoom, type CaptureDecision, type Room } from '../../capture/rooms.js';
import { html, type SafeHtml } from '../html.js';
import type { Faces } from '../panel/faces.js';
import { field, row, section } from './ui.js';

export interface GroupChoice {
  name: string;
  /** Every `group_id` this checkbox stands for. */
  ids: number[];
  ticked: boolean;
  /** 'capturing' and 'idle' are rooms the bot reports; 'missing' is a stored id with no room. */
  state: 'capturing' | 'idle' | 'missing';
  /** Whether a bot is in it now. What was left stands after the rest. */
  current: boolean;
  /** The newest day a message was recorded, said where two groups share a name. */
  lastMessage: string | null;
  /** Ids of a ticked room that the instance does not hold yet, so are not in the stream. */
  unstored: number[];
}

/**
 * The checkboxes: every group with a capturing record, plus whatever is already stored.
 *
 * `channelIds` are the group ids known to be channels, by the core or by the bridge. A channel is
 * never offered here, ticked or not: a tick already stored for one is shown under "Channels in
 * this stream" as the mistake it is (CCB-S6-038).
 */
export function groupChoices(
  rooms: readonly Room[],
  decisions: readonly CaptureDecision[],
  channelIds: ReadonlySet<number>,
  stored: readonly number[],
  lastKnownName: ReadonlyMap<number, string>,
  days: ReadonlyMap<number, string> = new Map(),
): GroupChoice[] {
  const newest = (ids: readonly number[]): string | null => ids.map((id) => days.get(id) ?? '').sort().at(-1) || null;
  const chosen = new Set(stored);
  const placed = new Set<number>();
  const out: GroupChoice[] = [];

  for (const room of rooms) {
    const ids = [...new Set(room.records.map((r) => r.groupId))].sort((a, b) => a - b);
    const ticked = ids.some((id) => chosen.has(id));
    const capturing = decisions.some((d) => d.roomKey === room.key && d.groupId !== null);
    if (isChannelRoom(room) || ids.every((id) => channelIds.has(id))) continue;
    if (!ticked && !capturing) continue;
    for (const id of ids) placed.add(id);
    out.push({
      name: room.displayName,
      ids,
      ticked,
      state: capturing ? 'capturing' : 'idle',
      current: room.records.some((r) => r.current),
      lastMessage: newest(ids),
      unstored: ticked ? ids.filter((id) => !chosen.has(id)) : [],
    });
  }

  for (const id of stored) {
    if (placed.has(id) || channelIds.has(id)) continue;
    out.push({
      name: lastKnownName.get(id) ?? 'A group whose name was not kept',
      ids: [id],
      ticked: true,
      state: 'missing',
      current: false,
      lastMessage: newest([id]),
      unstored: [],
    });
  }
  return out.sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name) || (a.ids[0] ?? 0) - (b.ids[0] ?? 0));
}

const idLabel = (ids: readonly number[]): string =>
  `${ids.length === 1 ? 'id' : 'ids'} ${ids.join(', ')}`;

/** What the SAVED settings show, in one plain sentence. */
export function streamSentence(choices: readonly GroupChoice[], stored: readonly number[]): string {
  if (stored.length === 0) return 'This stream currently shows every group.';
  const names = choices.filter((c) => c.ticked).map((c) => c.name);
  if (names.length === 0) return 'This stream currently shows no group: what is ticked is a channel, see below.';
  return `This stream currently shows only: ${names.join(', ')}.`;
}

/**
 * The section: one switch per group, and what the SAVED settings show right now.
 *
 * The switches belong to the page's one settings form, which the caller wraps around this.
 */
export function groupsSection(
  instanceId: string,
  choices: readonly GroupChoice[],
  stored: readonly number[],
  roomsKnown: boolean,
  faces: Faces,
): SafeHtml {
  const note = (c: GroupChoice): SafeHtml | string | undefined => {
    if (c.state === 'missing') {
      return roomsKnown
        ? 'This group no longer exists on any bot. The stream still shows only what was stored for it and has not widened. Switch it off and save to remove it.'
        : 'Cannot be checked right now: no groups have been read from the bot.';
    }
    if (!c.current && roomsKnown) {
      return 'She is no longer in this group. What was published from it stays in the stream, and nothing new arrives. Once switched off and saved, it cannot be chosen again.';
    }
    if (c.unstored.length > 0) {
      return `Part of this group is not in the stream yet (${idLabel(c.unstored)}), for example after the bot rejoined. Save the page to include it.`;
    }
    if (c.state === 'idle') {
      return html`No bot is recording this group right now, so nothing new arrives from it. Which bot records which
        room is decided under <a href="/publishing/archive/rooms">Archive, Rooms and bots</a>.`;
    }
    return undefined;
  };

  const twice = (c: GroupChoice): boolean => choices.filter((x) => x.name === c.name).length > 1;
  const last = (c: GroupChoice): string => (c.lastMessage === null ? 'no message recorded' : `last message ${c.lastMessage}`);
  return section({
    title: 'Groups in this stream',
    id: 'groups',
    scope: 'This stream',
    purpose:
      'Which groups this stream shows the published messages of. One switch stands for one group, however many bots are in it. Nothing ticked shows every group.',
    rows: [
      row({ label: 'Shown now', id: 'groups-now', hint: streamSentence(choices, stored) }),
      ...choices.map((c) => {
        const warn = note(c);
        return row({
          label: twice(c) ? `${c.name}, ${last(c)}` : c.name,
          id: `group-${c.ids.join('-')}`,
          face: faces.group(c.ids, c.name),
          hint: `${c.current || !roomsKnown ? 'A group' : 'A group she has left'}, ${last(c)}, ${idLabel(c.ids)}.`,
          ...(warn !== undefined ? { warn } : {}),
          control: field.toggle('groups', c.ticked, { value: c.ids.join(','), on: 'Chosen', off: 'Not chosen', label: c.name }),
        });
      }),
      choices.length === 0
        ? row({
            label: 'No group is being recorded yet',
            id: 'groups-none',
            hint: html`A group can be chosen here once a bot records it. That is decided under
              <a href="/publishing/archive/rooms">Archive, Rooms and bots</a>.`,
          })
        : null,
    ],
    body: html`<div class="cb mut">
      <p>
        Channels are chosen in the next section. The announcements alone, without the members' messages, have an
        address of their own (<code>/embed/${instanceId}/channels</code>): it shows what was announced in the groups
        chosen here, whatever channels are chosen below.
      </p>
    </div>`,
  });
}
