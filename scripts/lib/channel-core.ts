/**
 * A stand-in for the SimpleX core where channels are joined and left (CCB-S6-046).
 *
 * It answers as the real one was MEASURED to answer on 7.2.0, with throwaway profiles and a channel of
 * our own on 2026-12-28, and not as one would like it to:
 *
 *   - a channel's short link is planned as `known` while any record of it is there whose membership is
 *     not over, a join that never got through included; and as `ok` once it is over
 *   - a record on which a join failed cannot be connected again: UNIQUE constraint
 *   - an accepted join goes unknown, accepted, connected, and `userJoinedGroup` comes last
 *   - a record she left stays until it is deleted
 */

import { setRuntimeAdminHandle } from '../../src/bot/runtime/admin-actions.js';
import { refreshCaptureRooms, setRoomRefresher } from '../../src/capture/room-service.js';
import { noteJoinedChannels } from '../../src/plugins/channel-bridge/membership.js';
import type { Queryable } from '../../src/db/pool.js';

/** What production's core said on 2026-12-26, with the address made up. */
export const NO_ANSWER = {
  type: 'errorAgent',
  agentError: {
    type: 'BROKER',
    brokerAddress: 'smp://AAAAexampleKeyAAAA=@smp5.example.net,exampleonionaddress.onion',
    brokerErr: { type: 'NETWORK', networkError: { type: 'timeoutError' } },
  },
};
export const refusal = (chatError: unknown): Error =>
  new Error('The core rejected the command', { cause: Object.assign(new Error('see chatError property'), { chatError }) });

export interface CoreGroup {
  user: number;
  groupId: number;
  name: string;
  status: string;
  channel: boolean;
  short?: string;
  /** The core has the link of its own preparation, as against only the one in the channel's profile. */
  prepared?: boolean;
  /** A join on it went as far as the servers. */
  tried?: boolean;
  createdAt?: string;
}

/** How a join ends: in, refused by the network, taken and never answered, or held until `release`. */
export type Ending = 'joins' | 'fails' | 'silent' | 'waits';

export class ChannelCore {
  readonly did: string[] = [];
  ending: Ending = 'joins';
  release: () => void = () => undefined;
  private next: number;

  constructor(
    readonly groups: CoreGroup[],
    private readonly bots: readonly { botProfileId: number; simplexUserId: number; displayName: string }[],
  ) {
    this.next = Math.max(0, ...groups.map((g) => g.groupId)) + 1;
  }

  private full(g: CoreGroup): Record<string, unknown> {
    const full = g.short === undefined ? undefined : `full:${g.short}`;
    return {
      groupId: g.groupId,
      localDisplayName: g.name,
      createdAt: g.createdAt ?? '2026-12-26T15:56:34.039Z',
      useRelays: g.channel,
      groupProfile: {
        displayName: g.name,
        ...(g.channel ? { publicGroup: { groupType: 'channel', ...(g.short ? { groupLink: g.short } : {}) } } : {}),
      },
      membership: { memberStatus: g.status },
      ...(full && (g.tried || !g.prepared) ? { viaGroupLinkUri: full } : {}),
      ...(g.prepared && full ? { preparedGroup: { connLinkToConnect: { connFullLink: full, connShortLink: g.short }, connLinkPreparedConnection: g.tried === true, connLinkStartedConnection: false } } : {}),
    };
  }

  private one(groupId: number): CoreGroup {
    const g = this.groups.find((x) => x.groupId === groupId);
    if (!g) throw refusal({ type: 'errorStore', storeError: { type: 'groupNotFound', groupId } });
    return g;
  }

  readonly runtime = {
    state: 'ready',
    refreshOwnership: () => Promise.resolve(),
    listGroups: (user: number) => Promise.resolve(this.groups.filter((g) => g.user === user).map((g) => this.full(g))),
    listMembers: (user: number, groupId: number) =>
      // A channel she is in twice shares its members; two different ones share nobody.
      Promise.resolve([{ memberId: `m-${String(user)}-${this.one(groupId).short ?? String(groupId)}` }]),
    prepareGroupFromLink: (user: number, link: { connShortLink?: string }, data: { groupProfile: { displayName: string } }) => {
      const groupId = this.next++;
      this.did.push(`prepare ${String(groupId)}`);
      this.groups.push({ user, groupId, name: data.groupProfile.displayName, status: 'unknown', channel: true, prepared: true, createdAt: new Date().toISOString(), ...(link.connShortLink ? { short: link.connShortLink } : {}) });
      return Promise.resolve(groupId);
    },
    connectPreparedGroup: async (_user: number, groupId: number) => {
      this.did.push(`connect ${String(groupId)}`);
      const g = this.one(groupId);
      if (g.tried) throw refusal({ type: 'errorStore', storeError: { type: 'dBException', message: 'UNIQUE constraint failed: group_members.group_id, group_members.member_id' } });
      g.tried = true;
      if (this.ending === 'waits') await new Promise<void>((done) => (this.release = done));
      if (this.ending === 'fails') throw refusal(NO_ANSWER);
      if (this.ending === 'silent') return;
      g.status = 'connected';
    },
    leaveGroup: (_user: number, groupId: number) => {
      this.did.push(`leave ${String(groupId)}`);
      this.one(groupId).status = 'left';
      return Promise.resolve();
    },
    deleteGroupRecord: (_user: number, groupId: number) => {
      this.did.push(`clear ${String(groupId)}`);
      this.groups.splice(this.groups.indexOf(this.one(groupId)), 1);
      return Promise.resolve();
    },
  };

  /** Links of channels somebody runs, by name; anything else is no channel. */
  known: Record<string, string> = {};
  /** The picture behind a link, as the core gives it. */
  pictures: Record<string, string> = {};

  private plan(user: number, link: string): unknown {
    this.did.push('plan');
    const held = this.groups.find((g) => g.user === user && g.short === link && !['left', 'removed', 'deleted'].includes(g.status));
    if (held) return [{ type: 'groupLink', groupLinkPlan: { type: 'known', groupInfo: this.full(held) } }, {}];
    const name = this.known[link];
    if (name === undefined) return [{ type: 'contactAddress', contactAddressPlan: { type: 'ok' } }, {}];
    return [
      { type: 'groupLink', groupLinkPlan: { type: 'ok', groupSLinkInfo_: { direct: false, groupRelays: ['r'] }, groupSLinkData_: { groupProfile: { displayName: name, ...(this.pictures[link] ? { image: this.pictures[link] } : {}) } } } },
      { connFullLink: `full:${link}`, connShortLink: link },
    ];
  }

  /** Puts it in the place of the running one and reads the rooms. */
  async install(db: Queryable): Promise<void> {
    setRuntimeAdminHandle({
      bots: this.bots.map((b) => ({ config: b, simplexUserId: b.simplexUserId, runScheduled: (_l: string, run: () => unknown) => Promise.resolve(run()) })),
      chat: { apiConnectPlan: (user: number, link: string) => Promise.resolve(this.plan(user, link)) },
      runtime: this.runtime,
    } as never);
    const read = async (): Promise<void> => {
      await refreshCaptureRooms(
        {
          bots: this.bots,
          listMembers: this.runtime.listMembers,
          listGroups: async (user) => {
            const groups = (await this.runtime.listGroups(user)) as never[];
            const bot = this.bots.find((b) => b.simplexUserId === user);
            if (bot) await noteJoinedChannels(db, bot.botProfileId, groups);
            return groups;
          },
        },
        () => true,
        [],
      );
    };
    setRoomRefresher(read);
    await read();
  }
}
