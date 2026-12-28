/**
 * The bridge's list of channels follows what the bots are in (CCB-S6-046, D-311), and a channel can
 * be taken off it with nothing left behind.
 */

import type { Queryable } from '../../db/pool.js';
import { listEmbedInstances, updateEmbedInstance, type EmbedInstance } from '../../db/embeds.js';
import { captureRoomState, membershipIsCurrent } from '../../capture/room-service.js';
import { isChannelRecord, isChannelRoom, type GroupRecord } from '../../capture/rooms.js';
import { channelState, needsOperator, type ChannelState } from '../../capture/channel-state.js';
import { channelKeyFor } from './origin.js';
import { listChannelPublications, setChannelPublication } from './publication.js';
import {
  deleteBridgeChannel,
  dropWaitingRoutes,
  insertBridgeMapping,
  keepRoutes,
  listBridgeChannels,
  listBridgeMappings,
  renumberBridgeChannel,
  setBridgeMappingEnabled,
  upsertBridgeChannel,
  waitingRoutes,
  type BridgeChannel,
} from './store.js';

export interface Holder {
  botProfileId: number;
  groupId: number;
}

export interface HeldChannel {
  name: string;
  holders: Holder[];
  /** Whether the bridge has it on its list. */
  bridged: boolean;
}

/**
 * One entry for each CHANNEL, whatever number of records there are of it: joining again gives it a
 * new number, and its link does not change. The bridge's own record comes first, because its key is
 * the one the posts carry.
 */
export function channelsByKey(bridged: readonly BridgeChannel[], records: readonly GroupRecord[]): Map<string, HeldChannel> {
  const byKey = new Map<string, HeldChannel>();
  const add = (key: string, name: string, h: Holder, fromBridge: boolean): void => {
    const e = byKey.get(key) ?? { name, holders: [], bridged: false };
    if (!e.holders.some((x) => x.botProfileId === h.botProfileId && x.groupId === h.groupId)) e.holders.push(h);
    e.bridged ||= fromBridge;
    byKey.set(key, e);
  };
  for (const c of bridged) {
    add(c.channelKey, c.channelName, { botProfileId: c.botProfileId, groupId: c.sourceGroupId }, true);
  }
  for (const r of records) {
    if (bridged.some((c) => c.botProfileId === r.botProfileId && c.sourceGroupId === r.groupId)) continue;
    add(channelKeyFor(r.link ?? null, r.botProfileId, r.groupId), r.displayName, { botProfileId: r.botProfileId, groupId: r.groupId }, false);
  }
  return byKey;
}

/** The channels whose state needs the operator, by name, for the menu and for Home. */
export async function channelsInTrouble(db: Queryable): Promise<{ name: string; state: ChannelState; botProfileId: number }[]> {
  const { rooms } = captureRoomState();
  if (rooms.length === 0) return [];
  const records = rooms.filter(isChannelRoom).flatMap((r) => r.records);
  const out: { name: string; state: ChannelState; botProfileId: number }[] = [];
  const bridged = await listBridgeChannels(db);
  for (const bot of new Set([...bridged.map((c) => c.botProfileId), ...records.map((r) => r.botProfileId)])) {
    const own = records.filter((r) => r.botProfileId === bot);
    for (const e of channelsByKey(bridged.filter((c) => c.botProfileId === bot), own).values()) {
      const state = channelState(own.filter((r) => e.holders.some((h) => h.groupId === r.groupId)), true);
      if (needsOperator(state)) out.push({ name: e.name, state, botProfileId: bot });
    }
  }
  return out;
}

interface ListedChannel {
  groupId: number;
  localDisplayName: string;
  useRelays?: boolean | undefined;
  viaGroupLinkUri?: string | undefined;
  groupProfile?: { displayName?: string; publicGroup?: { groupType?: unknown } | undefined } | undefined;
  membership?: { memberStatus?: string } | undefined;
}

/**
 * Puts every channel the bot is in on the bridge's list. One it joined anew has a new number: what
 * hung on the old one (its pairings, what waits, the last post) moves over, once the bot is no longer
 * in the channel under the old number.
 */
export async function noteJoinedChannels(db: Queryable, botProfileId: number, groups: readonly ListedChannel[]): Promise<void> {
  const inNow = groups.filter((g) => isChannelRecord(g) && membershipIsCurrent(g.membership?.memberStatus));
  if (inNow.length === 0) return;
  const listed = await listBridgeChannels(db, botProfileId);
  for (const g of inNow) {
    if (listed.some((c) => c.sourceGroupId === g.groupId && (c.link !== null || !g.viaGroupLinkUri))) continue;
    const link = g.viaGroupLinkUri ?? null;
    const key = channelKeyFor(link, botProfileId, g.groupId);
    const before = listed.filter(
      (c) => c.channelKey === key && c.sourceGroupId !== g.groupId && !inNow.some((x) => x.groupId === c.sourceGroupId),
    );
    await upsertBridgeChannel(db, {
      botProfileId,
      sourceGroupId: g.groupId,
      channelName: g.groupProfile?.displayName || g.localDisplayName,
      link,
    });
    for (const old of before) await renumberBridgeChannel(db, botProfileId, old.sourceGroupId, g.groupId);
  }
  await startWaitingRoutes(db, botProfileId, new Set(inNow.map((g) => g.groupId)));
}

/**
 * The groups chosen while a channel was being joined, now that the bot is in it (CCB-S6-049). What the
 * channel had said before that is left out: SimpleX may hand a new member the latest posts, and nobody
 * asked for those.
 */
async function startWaitingRoutes(db: Queryable, botProfileId: number, inNow: ReadonlySet<number>): Promise<void> {
  const due = (await waitingRoutes(db, botProfileId)).filter((r) => inNow.has(r.sourceGroupId));
  if (due.length === 0) return;
  const there = await listBridgeMappings(db, botProfileId);
  for (const r of due) {
    const m = there.find((x) => x.sourceGroupId === r.sourceGroupId && x.destGroupId === r.destGroupId);
    if (m) {
      if (m.enabled !== r.enabled) await setBridgeMappingEnabled(db, m.id, r.enabled);
      continue;
    }
    const id = await insertBridgeMapping(db, { ...r, botProfileId, startsAfter: r.at });
    if (!r.enabled) await setBridgeMappingEnabled(db, id, false);
  }
  for (const id of new Set(due.map((r) => r.sourceGroupId))) await dropWaitingRoutes(db, botProfileId, id);
}

/**
 * A stream whose LAST tick this is, that shows every group while other public channels exist: without
 * the tick it would begin to show the announcements of those. The tick stays there and shows nothing.
 */
const wouldWiden = (i: EmbedInstance, publicId: string, othersShown: boolean): boolean =>
  othersShown && i.settings.groupIds.length === 0 && i.settings.channelIds.every((id) => id === publicId);

export interface Forgotten {
  pairings: number;
  /** Its posts in the archive, which are never deleted here. */
  posts: number;
  /** The streams it no longer stands in. */
  streams: string[];
  /** Streams where the tick had to stay, although it shows nothing. */
  kept: string[];
}

/**
 * Takes a channel out of everything the bridge and the streams hold of it for one bot. The core's
 * side is done before (`removeBotFromChannel`).
 *
 * Its posts stay in the archive. Without `fromStreams` they also stay where visitors read them, so a
 * channel that brought something keeps its tick and its switch; one that brought nothing keeps
 * neither. While another bot is in the channel, only `fromStreams` touches the streams.
 */
export async function forgetChannel(
  db: Queryable,
  o: {
    botProfileId: number;
    key: string;
    /** What its short link is known by, so that adding it again finds the groups it went into. */
    linkKey: string | null;
    groupIds: readonly number[];
    heldByAnother: boolean;
    fromStreams: boolean;
    announcementsShown: boolean;
    actor: string;
  },
): Promise<Forgotten> {
  const gone = new Set(o.groupIds);
  const went = [
    ...(await listBridgeMappings(db, o.botProfileId)).filter((m) => gone.has(m.sourceGroupId)),
    ...(await waitingRoutes(db, o.botProfileId)).filter((r) => gone.has(r.sourceGroupId)),
  ];
  for (const groupId of o.groupIds) await dropWaitingRoutes(db, o.botProfileId, groupId);
  await keepRoutes(db, o.botProfileId, { key: o.key, linkKey: o.linkKey }, went.map((r) => ({ ...r, sourceGroupId: null })));
  let pairings = 0;
  for (const groupId of o.groupIds) pairings += (await deleteBridgeChannel(db, o.botProfileId, groupId)).mappings;

  const all = await listChannelPublications(db);
  const pub = all.find((p) => p.channelKey === o.key);
  const out: Forgotten = { pairings, posts: pub?.posts ?? 0, streams: [], kept: [] };
  if (!pub) return out;
  const brought = pub.posts + pub.archived;
  if (o.fromStreams && pub.publish) await setChannelPublication(db, o.key, { publish: false }, o.actor);
  if (!o.fromStreams && (o.heldByAnother || brought > 0)) return out;

  const othersShown = o.announcementsShown && all.some((p) => p.publish && p.channelKey !== o.key);
  for (const i of await listEmbedInstances(db)) {
    if (!i.settings.channelIds.includes(pub.publicId)) continue;
    if (wouldWiden(i, pub.publicId, othersShown)) {
      out.kept.push(i.name);
      continue;
    }
    await updateEmbedInstance(db, i.id, i.name, {
      ...i.settings,
      channelIds: i.settings.channelIds.filter((id) => id !== pub.publicId),
    });
    out.streams.push(i.name);
  }
  // Nothing of it was ever announced and nobody is in it: no switch is left to decide about nothing.
  if (!o.heldByAnother && brought === 0 && out.kept.length === 0) {
    await db.query(
      `DELETE FROM cinderella_bridge_channel_publication p
        WHERE channel_key = $1 AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.bridge_channel_key = p.channel_key)`,
      [o.key],
    );
    await db.query('DELETE FROM cinderella_source_pictures WHERE source = $1', [o.key]);
  }
  return out;
}
