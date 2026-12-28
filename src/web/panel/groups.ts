/**
 * The groups a person can choose from, wherever the panel asks for one (CCB-S6-042).
 *
 * The lists used to be made of whatever number the archive had ever seen, so they offered
 * "group 1" beside the groups she is in, and one name twice. A person knows a group by its name
 * and by what went on in it, so:
 *
 *   - the groups a bot IS IN stand first, by name;
 *   - what it is no longer in stands apart, says so, and cannot be chosen for something new;
 *   - two of one name are told apart by the date of their last message;
 *   - the number the logs speak stays behind the name (CCB-S5-041), never in place of it.
 *
 * "Is in" is `current`, which fails closed (D-201): a membership is offered when it is evidenced
 * and not when nothing speaks against it. While no group has been read from a bot at all, nothing
 * is known about it, and `known` says so: then nothing is called left and nothing is refused.
 *
 * Only read from: nothing here deletes or changes a record.
 */

import type { Queryable } from '../../db/pool.js';
import { captureRoomState } from '../../capture/room-service.js';
import { fmtDay } from './clock.js';
import { isChannelRoom, type Room } from '../../capture/rooms.js';
import type { SelectOption } from '../views/ui.js';
import type { FaceMark, Faces } from './faces.js';

export interface GroupOption {
  botProfileId: number | null;
  groupId: number;
  /** What it is called, or null where no record holds a name. */
  name: string | null;
  /** The newest message recorded from it, `2026-12-27`, or null. */
  lastMessage: string | null;
  /** Name, date where the name alone does not tell it apart, and the number. */
  label: string;
}

export interface GroupList {
  /** Whether the bot's groups have been read. False while she is not running. */
  known: boolean;
  current: GroupOption[];
  left: GroupOption[];
  /** Numbers that are channels: nobody talks in one, so none is ever a group to choose. */
  channels: ReadonlySet<number>;
}

export const LEFT_HEADING = 'No longer in these groups, cannot be chosen';

/** Every label of one list, told apart from each other. */
function labelled(list: Omit<GroupOption, 'label'>[]): GroupOption[] {
  const times = new Map<string, number>();
  for (const g of list) times.set(g.name ?? '', (times.get(g.name ?? '') ?? 0) + 1);
  return list
    .map((g) => {
      const date = g.lastMessage === null ? 'no message recorded' : `last message ${g.lastMessage}`;
      const number = `(group ${String(g.groupId)})`;
      const label =
        g.name === null
          ? `A group whose name was not kept, ${date} ${number}`
          : (times.get(g.name) ?? 0) > 1
            ? `${g.name}, ${date} ${number}`
            : `${g.name} ${number}`;
      return { ...g, label };
    })
    .sort((a, b) => Number(a.name === null) - Number(b.name === null) || (a.name ?? '').localeCompare(b.name ?? '') || (b.lastMessage ?? '').localeCompare(a.lastMessage ?? ''));
}

/** The day of the newest message per group number. */
export async function lastMessageDays(db: Queryable): Promise<Map<number, string>> {
  const { rows } = await db.query<{ id: string | number; last: Date | string }>(
    `SELECT group_id AS id, max(sent_at) AS last
       FROM messages WHERE NOT channel_post GROUP BY group_id`,
  );
  return new Map(rows.map((r) => [Number(r.id), fmtDay(r.last)]));
}

/** The groups of one bot, or of every bot with `null`. Channels are never among them. */
export async function groupsOf(db: Queryable, botProfileId: number | null): Promise<GroupList> {
  const { rooms } = captureRoomState();
  const mine = (id: number): boolean => botProfileId === null || id === botProfileId;
  const records = rooms.flatMap((room) => room.records.map((rec) => ({ room, rec })));
  const known = records.some(({ rec }) => mine(rec.botProfileId));
  const days = await lastMessageDays(db);
  const history = (
    await db.query<{ bot: string | number; id: string | number; name: string; channel: boolean }>(
      `SELECT DISTINCT ON (bot_profile_id, group_id) bot_profile_id AS bot, group_id AS id, group_name AS name,
              bool_or(channel) OVER (PARTITION BY bot_profile_id, group_id) AS channel
         FROM cinderella_bot_group_memberships ORDER BY bot_profile_id, group_id, at DESC, id DESC`,
    )
  ).rows.map((r) => ({ bot: Number(r.bot), id: Number(r.id), name: r.name, channel: r.channel }));
  const bridged = new Set(
    (await db.query<{ id: string | number }>('SELECT source_group_id AS id FROM cinderella_bridge_channels')).rows.map((r) => Number(r.id)),
  );
  const channel = new Set([
    ...bridged,
    // One that was removed is known by the history alone.
    ...history.filter((h) => h.channel).map((h) => h.id),
    ...records.filter(({ room, rec }) => isChannelRoom(room) || rec.channel === true).map(({ rec }) => rec.groupId),
  ]);

  const current: Omit<GroupOption, 'label'>[] = [];
  const left: Omit<GroupOption, 'label'>[] = [];
  const placed = new Set<number>();
  const put = (list: typeof left, bot: number | null, groupId: number, name: string | null): void => {
    placed.add(groupId);
    if (!channel.has(groupId)) list.push({ botProfileId: bot, groupId, name: name === '' ? null : name, lastMessage: days.get(groupId) ?? null });
  };
  for (const { room, rec } of records) {
    // A number another bot holds is that bot's group, and no group of this one that went missing.
    if (!mine(rec.botProfileId)) placed.add(rec.groupId);
    else put(rec.current ? current : left, rec.botProfileId, rec.groupId, rec.current ? room.displayName : rec.displayName);
  }
  for (const h of history) {
    if (placed.has(h.id)) continue;
    if (mine(h.bot)) put(left, h.bot, h.id, h.name);
    else placed.add(h.id);
  }
  for (const id of days.keys()) if (!placed.has(id)) put(left, null, id, null);
  return { known, current: labelled(current), left: labelled(left), channels: channel };
}

/**
 * The choices of a select. What was left is shown and cannot be taken, with one exception: a value
 * that is STORED already stays choosable, or saving anything beside it would lose it.
 */
export function groupSelectOptions(list: GroupList, stored: number | null = null, faces?: Faces): SelectOption[] {
  const face = (g: GroupOption): { face?: FaceMark } => (faces ? { face: faces.mark([g.groupId], g.name ?? g.label) } : {});
  const value = (g: GroupOption): string => String(g.groupId);
  const all = [...list.current, ...list.left];
  return [
    ...list.current.map((g) => [value(g), g.label, face(g)] as const),
    ...(stored !== null && !all.some((g) => g.groupId === stored) ? [[String(stored), `A group that is not known (group ${String(stored)})`] as const] : []),
    ...list.left.map(
      (g) =>
        [
          value(g),
          g.label,
          list.known
            ? { group: LEFT_HEADING, disabled: g.groupId !== stored, ...face(g) }
            : { group: 'Recorded before, not checked: she is not running', ...face(g) },
        ] as const,
    ),
  ];
}

/** Why a group cannot be chosen for something new, or null. Asked again when a form is sent. */
export function refuseLeftGroup(rooms: readonly Room[], botProfileId: number | null, groupId: number): string | null {
  const records = rooms.flatMap((r) => r.records).filter((r) => botProfileId === null || r.botProfileId === botProfileId);
  if (records.length === 0) return null;
  return records.some((r) => r.groupId === groupId && r.current)
    ? null
    : 'The bot is not in that group any more, so it cannot be chosen for something new. Nothing was changed.';
}
