/**
 * How many members a stream's group has (CCB-S6-032, D-297). Numbers only.
 *
 * Read from the core's own list of the group, which is a local read and as fresh as what the
 * core has heard. Nothing is stored in the archive.
 */

import { log } from '../log.js';
import { status } from '../web/status.js';
import { captureRoomState, membershipIsCurrent } from './room-service.js';
import { isChannelRecord, isChannelRoom, type Room } from './rooms.js';

/**
 * Below this nothing is shown. In a group of two or three the number says who came or went to
 * anybody who knows one of them.
 */
export const SMALLEST_SHOWN = 5;
/** A role held by one person alone is that person, so it is not shown either. */
export const FEWEST_IN_ROLE = 2;
/** A page asks again within this time and gets the same answer. */
const KEEP_MS = 10_000;

interface Member {
  memberId?: string | undefined;
  memberStatus?: string | undefined;
  memberRole?: string | undefined;
  /** The profile's own mark of what it is (`peerType`), where the core knows it. */
  memberProfile?: { peerType?: string | undefined } | undefined;
}

/** What this needs from the core, in Cinderella's own terms (see `RoomSource`). */
export interface GroupSizeSource {
  listGroups(simplexUserId: number): Promise<
    readonly { groupId: number; useRelays?: boolean | undefined; membership?: Member | undefined }[]
  >;
  /** Everybody but herself, whatever their state. */
  listMembers(simplexUserId: number, groupId: number): Promise<readonly Member[]>;
}

export interface GroupSize {
  members: number;
  /** Owners count as administrators. */
  administrators: number;
  moderators: number;
  /** She, the operator's other bots in the group, and every member SimpleX marks as a bot. */
  bots: number;
}

/**
 * THE APP'S OWN COUNT, so that nobody finds two numbers: its member list leaves out who left
 * and who was removed, and adds oneself. Everybody else is in it, also who was invited and has
 * not come yet (`GroupChatInfoView` in both of its clients, read at 7.1.10). The core's own
 * `currentMembers` leaves those out and would differ. This is a rule to be equal to, which is
 * why it is a deny-list; whether SHE is in the group is asked with the allow-list.
 */
export function countAsTheAppDoes(members: readonly Member[], self: Member, ownBots: ReadonlySet<string> = new Set()): GroupSize {
  const others = members.filter((m) => m.memberStatus !== 'left' && m.memberStatus !== 'removed');
  const listed = [self, ...others];
  // Each once: she herself, then whoever of the others is a bot, the operator's own by its id in
  // this room and anybody else's by the mark on its profile (CCB-S6-053). They stay members too.
  const bots = others.filter((m) => m.memberProfile?.peerType === 'bot' || (m.memberId !== undefined && ownBots.has(m.memberId))).length + 1;
  const holding = (...roles: string[]): number =>
    listed.filter((m) => roles.includes(m.memberRole ?? '')).length;
  return {
    members: listed.length,
    administrators: holding('owner', 'admin'),
    moderators: holding('moderator'),
    bots,
  };
}

/** What a page may say, or null for nothing at all. A role left out is not in the object. */
export interface ShownSize {
  members: number;
  administrators?: number;
  moderators?: number;
  bots?: number;
}

export function shownSize(size: GroupSize | null, roles: boolean, bots = false): ShownSize | null {
  if (size === null || size.members < SMALLEST_SHOWN) return null;
  return {
    members: size.members,
    ...(roles && size.administrators >= FEWEST_IN_ROLE ? { administrators: size.administrators } : {}),
    ...(roles && size.moderators >= FEWEST_IN_ROLE ? { moderators: size.moderators } : {}),
    // From one on: the rule of at least two holds for people, and a bot is none.
    ...(bots && size.bots >= 1 ? { bots: size.bots } : {}),
  };
}

/**
 * The one room these archive ids are records of, or null: a stream of every group, or of
 * several, has no one size, and an id no bot knows today may be any group. A channel among them
 * is no group and does not make it two (CCB-S6-038).
 */
export function onlyRoom(groupIds: readonly number[], rooms: readonly Room[]): Room | null {
  if (groupIds.length === 0) return null;
  const [first, ...rest] = groupIds
    .map((id) => rooms.find((r) => r.records.some((rec) => rec.groupId === id)))
    .filter((r) => r === undefined || !isChannelRoom(r));
  return first !== undefined && rest.every((r) => r === first) ? first : null;
}

let source: GroupSizeSource | null = null;
const kept = new Map<string, { at: number; size: Promise<GroupSize | null> }>();
let failing = false;

/** Late-bound, like the room refresher: the console starts before the core does. */
export function setGroupSizeSource(s: GroupSizeSource | null): void {
  source = s;
  kept.clear();
  failing = false;
}

/** The operator's other bots in the room, by the id each of them has in it. */
async function ownBots(from: GroupSizeSource, room: Room, apart: number): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const rec of room.records) {
    if (rec.simplexUserId === apart) continue;
    const mine = (await from.listGroups(rec.simplexUserId)).find((g) => g.groupId === rec.groupId)?.membership;
    if (mine?.memberId !== undefined && membershipIsCurrent(mine.memberStatus)) ids.add(mine.memberId);
  }
  return ids;
}

async function read(from: GroupSizeSource, room: Room): Promise<GroupSize | null> {
  // Asked of the core now and not of the index, which remembers memberships that have ended.
  for (const rec of [...room.records].sort((a, b) => a.simplexUserId - b.simplexUserId)) {
    const group = (await from.listGroups(rec.simplexUserId)).find((g) => g.groupId === rec.groupId);
    if (!group?.membership || !membershipIsCurrent(group.membership.memberStatus)) continue;
    // A channel has subscribers, and the core knows only a few of them.
    if (isChannelRecord(group)) continue;
    const members = await from.listMembers(rec.simplexUserId, rec.groupId);
    return countAsTheAppDoes(members, group.membership, await ownBots(from, room, rec.simplexUserId));
  }
  return null;
}

/**
 * The size of the one group these ids are, or null where there is none to tell: she is not in
 * it, it is a channel, or the ids are not one group. Throws when the core cannot be asked, so
 * that a page can tell "there is nothing to show" from "not known right now".
 */
export async function groupSize(groupIds: readonly number[]): Promise<GroupSize | null> {
  const room = onlyRoom(groupIds, captureRoomState().rooms);
  if (room === null) return null;
  if (source === null) throw new Error('the core is not ready');
  const now = Date.now();
  const had = kept.get(room.key);
  if (had && now - had.at < KEEP_MS) return had.size;
  const size = read(source, room);
  kept.set(room.key, { at: now, size });
  try {
    const answer = await size;
    failing = false;
    return answer;
  } catch (err) {
    kept.delete(room.key);
    if (!failing) {
      failing = true;
      const message = err instanceof Error ? err.message : String(err);
      log.error('group size: the core did not say who is in the group', { room: room.key, error: message });
      status.error(`The number of members could not be read (${message}). Streams that show it keep the last one.`);
    }
    throw err;
  }
}
