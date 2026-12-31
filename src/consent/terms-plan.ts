/**
 * Which groups are told about new terms, and by whom (CCB-S6-071, D-347).
 *
 * The groups in which somebody who is published has written. One bot says it, the one that records
 * the room, and in the group she is in today: a room she joined again has a new number.
 *
 * PURE.
 */

import type { CaptureDecision, Room } from '../capture/rooms.js';

export interface GroupToTell {
  botProfileId: number;
  groupId: number;
  name: string;
  /** Published members who wrote there. */
  members: number;
}

export interface TellPlan {
  tell: GroupToTell[];
  /** Groups with such members in which no bot is any more. By number: nothing else is known of them. */
  left: { groupId: number; members: number }[];
}

export function planToTell(
  published: readonly { groupId: number; members: number }[],
  rooms: readonly Room[],
  decisions: readonly CaptureDecision[],
): TellPlan {
  const tell = new Map<string, GroupToTell>();
  const left: TellPlan['left'] = [];
  for (const p of published) {
    const here = rooms.filter((r) => r.records.some((rec) => rec.groupId === p.groupId && rec.channel !== true) && r.records.some((rec) => rec.current));
    if (here.length === 0) left.push(p);
    for (const room of here) {
      const records = room.records.filter((r) => r.current && r.channel !== true);
      const chosen = decisions.find((d) => d.roomKey === room.key);
      const by =
        records.find((r) => r.botProfileId === chosen?.botProfileId && r.groupId === chosen.groupId) ??
        [...records].sort((a, b) => a.simplexUserId - b.simplexUserId || a.groupId - b.groupId)[0];
      if (by === undefined) continue;
      const had = tell.get(room.key);
      if (had) had.members += p.members;
      else tell.set(room.key, { botProfileId: by.botProfileId, groupId: by.groupId, name: room.displayName, members: p.members });
    }
  }
  return { tell: [...tell.values()].sort((a, b) => a.name.localeCompare(b.name)), left };
}
