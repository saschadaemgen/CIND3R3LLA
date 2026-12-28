/**
 * How a channel looks, read off the core (CCB-S6-043, D-309): its picture and its own link, and the
 * picture of a group for the row visitors choose from. See `db/source-pictures.ts` for what is kept.
 */

import type { Queryable } from '../../db/pool.js';
import { noteSource } from '../../db/source-pictures.js';
import { membershipIsCurrent } from '../../capture/room-service.js';
import { isChannelRecord } from '../../capture/rooms.js';
import type { ChannelPost } from '../../bot/parse.js';
import { log } from '../../log.js';
import { channelKeyFor } from './origin.js';

/** A group or channel as the core lists it. */
export interface ListedSource {
  groupId: number;
  useRelays?: boolean | undefined;
  viaGroupLinkUri?: string | undefined;
  groupProfile?:
    | { image?: string | undefined; publicGroup?: { groupType?: unknown; groupLink?: string | undefined } | undefined }
    | undefined;
  membership?: { memberStatus?: string } | undefined;
}

/** The key the bridge's own record holds, which is the one the posts carry. */
async function keyOf(db: Queryable, botProfileId: number, groupId: number, link: string | null): Promise<string> {
  const { rows } = await db.query<{ channel_key: string }>(
    'SELECT channel_key FROM cinderella_bridge_channels WHERE bot_profile_id = $1 AND source_group_id = $2',
    [botProfileId, groupId],
  );
  return rows[0]?.channel_key ?? channelKeyFor(link, botProfileId, groupId);
}

const quietly = async (what: string, run: () => Promise<void>): Promise<void> => {
  try {
    await run();
  } catch (err) {
    // A picture is never worth a post or the room index. It is tried again with the next one.
    log.warn(`Pictures: ${what} could not be kept (${err instanceof Error ? err.message : String(err)}).`);
  }
};

/** Every group and channel of one bot, whenever they were read. */
export async function noteListedSources(db: Queryable, botProfileId: number, groups: readonly ListedSource[]): Promise<void> {
  for (const g of groups) {
    const channel = isChannelRecord(g);
    // A rejoin leaves the old record behind under the same key, with the picture of its time.
    if (channel && !membershipIsCurrent(g.membership?.memberStatus)) continue;
    await quietly(`the picture of group ${String(g.groupId)}`, async () =>
      noteSource(db, {
        channelKey: channel ? await keyOf(db, botProfileId, g.groupId, g.viaGroupLinkUri ?? null) : null,
        groupId: g.groupId,
        image: g.groupProfile?.image,
        link: g.groupProfile?.publicGroup?.groupLink ?? g.viaGroupLinkUri,
      }),
    );
  }
}

/** With a post comes the channel as it is now. A post that says nothing of it changes nothing. */
export async function noteChannelLook(db: Queryable, botProfileId: number, post: ChannelPost): Promise<void> {
  if (!('channelPicture' in post)) return;
  await quietly(`the picture of channel ${String(post.groupId)}`, async () =>
    noteSource(db, {
      channelKey: await keyOf(db, botProfileId, post.groupId, post.viaLink),
      groupId: post.groupId,
      image: post.channelPicture,
      link: post.channelLink ?? post.viaLink ?? undefined,
    }),
  );
}
