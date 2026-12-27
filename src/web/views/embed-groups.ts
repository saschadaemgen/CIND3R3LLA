/**
 * "Groups in this stream" on the embed editor (CCB-S6-001).
 *
 * An instance stores `messages.group_id` values. A visitor's operator thinks in groups, and
 * one group can sit behind several of those ids: the core keeps a record per bot and per
 * membership (see `capture/rooms.ts`). So one checkbox stands for one ROOM and carries every
 * record id it has, and a stored id that belongs to no room is shown as missing and stays
 * ticked. Dropping it on the next Save could empty the selection, and an empty selection
 * means every group.
 */

import { isChannelRoom, type CaptureDecision, type Room } from '../../capture/rooms.js';
import { html, raw, type SafeHtml } from '../html.js';
import { card } from './ui.js';

export interface GroupChoice {
  name: string;
  /** Every `group_id` this checkbox stands for. */
  ids: number[];
  ticked: boolean;
  /** 'capturing' and 'idle' are rooms the bot reports; 'missing' is a stored id with no room. */
  state: 'capturing' | 'idle' | 'missing';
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
): GroupChoice[] {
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
      unstored: ticked ? ids.filter((id) => !chosen.has(id)) : [],
    });
  }

  for (const id of stored) {
    if (placed.has(id) || channelIds.has(id)) continue;
    out.push({
      name: lastKnownName.get(id) ?? `Group ${String(id)}`,
      ids: [id],
      ticked: true,
      state: 'missing',
      unstored: [],
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || (a.ids[0] ?? 0) - (b.ids[0] ?? 0));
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

export function groupsCard(
  instanceId: string,
  choices: readonly GroupChoice[],
  stored: readonly number[],
  roomsKnown: boolean,
): SafeHtml {
  const note = (c: GroupChoice): SafeHtml | null => {
    if (c.state === 'missing') {
      return roomsKnown
        ? html`<span class="text-xs text-amber-700"
            >This group no longer exists on any bot. The stream still shows only what was stored for
            it and has not widened. Untick it and Save to remove it.</span
          >`
        : html`<span class="text-xs text-amber-700"
            >Cannot be checked right now: no groups have been read from the bot.</span
          >`;
    }
    if (c.unstored.length > 0) {
      return html`<span class="text-xs text-amber-700"
        >Part of this group is not in the stream yet (${idLabel(c.unstored)}), for example after the
        bot rejoined. Press Save to include it.</span
      >`;
    }
    if (c.state === 'idle') {
      return html`<span class="text-xs text-amber-700"
        >No bot is capturing this group right now, so nothing new arrives from it.
        <a href="/capture" class="underline">Capture</a></span
      >`;
    }
    return null;
  };

  return card(
    'Groups in this stream',
    html`<div class="flex flex-col gap-3">
      <p class="text-sm font-medium text-slate-700">${streamSentence(choices, stored)}</p>
      <div class="flex flex-col gap-2">
        ${choices.map(
          (c) =>
            html`<div class="flex flex-col gap-0.5">
              <label class="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="groups"
                  value="${c.ids.join(',')}"
                  ${c.ticked ? raw('checked') : ''}
                  class="rounded"
                />
                ${c.name} <span class="text-xs text-slate-400">${idLabel(c.ids)}</span>
              </label>
              ${note(c)}
            </div>`,
        )}
        ${
          choices.length === 0
            ? html`<p class="text-sm text-slate-500">
                No group is being captured yet. <a href="/capture" class="underline">Capture</a>
              </p>`
            : null
        }
      </div>
      <p class="text-xs text-slate-500">Nothing ticked shows every group.</p>
      <p class="text-xs text-slate-500">
        Channels are chosen below. The announcement block
        (<code>/embed/${instanceId}/channels</code>) shows what was announced in the ticked groups,
        whatever channels are ticked here.
      </p>
    </div>`,
  );
}
