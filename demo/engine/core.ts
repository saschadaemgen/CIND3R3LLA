/**
 * Plays the SimpleX core for the panel's own actions: groups and channels she is in, contact address
 * and requests, joining, leaving, sending. It answers in the shapes the real one answers in, a moment
 * later as it would, and nobody is ever reached.
 */

import { setCoreTidyPort } from '../../src/bot/core-delete.js';
import { setBridgeSendPort } from '../../src/bot/bridge-port.js';
import { setEnforcementHandle } from '../../src/bot/enforcement.js';
import { setMusicSendPort } from '../../src/bot/music-port.js';
import { setRuntimeAdminHandle } from '../../src/bot/runtime/admin-actions.js';
import { setGroupSizeSource } from '../../src/capture/group-size.js';
import { refreshCaptureRooms, setRoomRefresher } from '../../src/capture/room-service.js';
import { setTermsAnnouncer, TermsAnnouncer } from '../../src/consent/terms-announce.js';
import { NO_LEGAL_PAGES } from '../../src/interaction/legal-pages.js';
import { PublicNameKeeper, setPublicNameKeeper } from '../../src/members/public-names.js';
import { noteJoinedChannels } from '../../src/plugins/channel-bridge/membership.js';
import type { PluginService } from '../../src/plugins/service.js';
import type { Queryable } from '../../src/db/pool.js';
import { status } from '../../src/web/status.js';
import { BOTS, CHANNELS, FOUND_CHANNELS, GROUP_NAMES, GROUPS, MEMBERS, memberId, type Who } from '../sample/world.js';
import { randomInt } from './shims/crypto.js';

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const PEOPLE = Object.values(MEMBERS);

interface Group { user: number; id: number; name: string; status: string; role: string; channel: boolean; link?: string; members: number; tried?: boolean }

export interface Core { rooms(): Promise<void> }

export async function playCore(db: Queryable, plugins: PluginService, botIds: { first: number; second: number }): Promise<Core> {
  const bots = [
    { botProfileId: botIds.first, simplexUserId: BOTS.first.user, displayName: BOTS.first.name },
    { botProfileId: botIds.second, simplexUserId: BOTS.second.user, displayName: BOTS.second.name },
  ];
  const room = (user: number, id: number, members: number, state = 'connected', role = 'admin'): Group => ({ user, id, name: GROUP_NAMES[id] as string, status: state, role, channel: false, members });
  const groups: Group[] = [
    room(1, 4, 64), room(1, 6, 31), room(1, 9, 22, 'connected', 'member'), room(1, 1, 30, 'removed', 'member'), room(2, 12, 18),
    ...CHANNELS.map((c): Group => ({ user: 1, id: c.id, name: c.name, status: c.status, role: 'observer', channel: true, link: c.link, members: 1 })),
  ];
  let next = 1200;

  // Who is in the café, for a member who proposes their own name. What she would write to them goes nowhere.
  setPublicNameKeeper(new PublicNameKeeper(db, {
    rooms: () => Promise.resolve([{ botProfileId: botIds.first, groupId: GROUPS.cafe, groupName: GROUP_NAMES[GROUPS.cafe] as string, members: Object.entries(MEMBERS).map(([who, name], i) => ({ memberId: memberId(who as Who), groupMemberId: i + 1, name })) }]),
    tell: async () => { await wait(300); return true; },
    lang: () => 'en',
  }));
  let found = 0;
  const seen = new Map<string, string>();
  const ttl = new Map<number, number>();

  const full = (g: Group): Record<string, unknown> => {
    const link = g.link === undefined ? undefined : `${g.link}-full`;
    return {
      groupId: g.id, localDisplayName: g.name, createdAt: new Date(Date.now() - 86_400_000).toISOString(), useRelays: g.channel,
      fullGroupPreferences: { timedMessages: g === groups.find((x) => !x.channel) ? { enable: 'on', ttl: 90 * 86_400 } : { enable: 'off' } },
      groupProfile: { displayName: g.name, ...(g.channel ? { publicGroup: { groupType: 'channel', ...(g.link ? { groupLink: g.link } : {}) } } : {}) },
      membership: { memberStatus: g.status, memberRole: g.role, memberId: `sample-self-${String(g.user)}`, memberProfile: { displayName: bots.find((b) => b.simplexUserId === g.user)?.displayName, peerType: 'bot' } },
      ...(link ? { viaGroupLinkUri: link } : {}),
      ...(g.tried !== undefined && link ? { preparedGroup: { connLinkToConnect: { connFullLink: link, connShortLink: g.link }, connLinkPreparedConnection: g.tried, connLinkStartedConnection: false } } : {}),
    };
  };
  const one = (id: number): Group => {
    const g = groups.find((x) => x.id === id);
    if (!g) throw new Error('The sample group is not there any more.');
    return g;
  };
  const listGroups = (user: number): Promise<never[]> => Promise.resolve(groups.filter((g) => g.user === user).map(full) as never[]);
  // The two records of the garden club are one room, so they share their people.
  const roomKey = (g: Group): string => (g.id === 1 ? '6' : String(g.id));
  const listMembers = (_user: number, id: number): Promise<never[]> => {
    const g = one(id);
    return Promise.resolve(Array.from({ length: g.members }, (_, i) => ({
      groupMemberId: id * 1000 + i, memberId: `sample-${roomKey(g)}-${String(i)}`, memberStatus: 'connected',
      memberRole: i === 0 ? 'owner' : i < 3 ? 'admin' : i < 6 ? 'moderator' : 'member', localDisplayName: PEOPLE[i % PEOPLE.length],
      memberProfile: { displayName: PEOPLE[i % PEOPLE.length], ...(i === 7 ? { peerType: 'bot' } : {}) },
      ...(i < 3 ? { memberContactId: 400 + i } : {}),
    })) as never[]);
  };

  const runtime = {
    state: 'ready', refreshOwnership: () => Promise.resolve(), listGroups, listMembers,
    ownerOf: (id: number) => groups.find((g) => g.id === id)?.user,
    prepareGroupFromLink: (user: number, link: { connShortLink?: string }, data: { groupProfile: { displayName: string } }) => {
      const id = next++;
      groups.push({ user, id, name: data.groupProfile.displayName, status: 'unknown', role: 'observer', channel: true, tried: false, members: 1, ...(link.connShortLink ? { link: link.connShortLink } : {}) });
      return Promise.resolve(id);
    },
    connectPreparedGroup: async (_user: number, id: number) => {
      one(id).tried = true;
      await wait(1400);
      one(id).status = 'connected';
    },
    leaveGroup: async (_user: number, id: number) => { await wait(300); one(id).status = 'left'; },
    deleteGroupRecord: (_user: number, id: number) => { groups.splice(groups.indexOf(one(id)), 1); return Promise.resolve(); },
    getChatItemTTL: (user: number) => Promise.resolve(ttl.get(user) ?? 0),
    setChatItemTTL: (user: number, seconds: number) => { ttl.set(user, seconds); return Promise.resolve(); },
    scheduler: { run: (_user: number, _label: string, run: () => unknown) => Promise.resolve(run()) },
    updateProfile: () => Promise.resolve(),
    runAs: (_user: number, _label: string, run: () => unknown) => Promise.resolve(run()),
    schedule: (_user: number, _label: string, run: () => unknown) => Promise.resolve(run()),
  };

  const item = (groupId: number, text: string): Record<string, unknown> => ({
    chatInfo: { type: 'group', groupInfo: full(one(groupId)) },
    chatItem: { chatDir: { type: 'groupSnd' }, meta: { itemId: 700_000 + randomInt(200_000), itemSharedMsgId: `sample-${String(randomInt(1e9))}`, itemTs: new Date().toISOString(), itemText: text }, content: { type: 'sndMsgContent', msgContent: { type: 'text', text } } },
  });
  const send = async (groupId: number, text: string): Promise<{ itemId: number; sharedMsgId: string; raw: unknown }> => {
    await wait(250);
    const raw = item(groupId, text);
    const meta = (raw['chatItem'] as { meta: { itemId: number; itemSharedMsgId: string } }).meta;
    return { itemId: meta.itemId, sharedMsgId: meta.itemSharedMsgId, raw };
  };

  const plan = async (user: number, link: string): Promise<unknown> => {
    await wait(500);
    const short = link.trim();
    const held = groups.find((g) => g.user === user && g.link === short && !['left', 'removed', 'deleted'].includes(g.status));
    if (held) return [{ type: 'groupLink', groupLinkPlan: { type: 'known', groupInfo: full(held) } }, {}];
    if (!/\/c(#|%23)/.test(short)) return [{ type: 'contactAddress', contactAddressPlan: { type: 'ok' } }, {}];
    const name = CHANNELS.find((c) => c.link === short)?.name ?? seen.get(short) ?? (FOUND_CHANNELS[found++ % FOUND_CHANNELS.length] as string);
    seen.set(short, name);
    return [
      { type: 'groupLink', groupLinkPlan: { type: 'ok', groupSLinkInfo_: { direct: false, groupRelays: ['sample'] }, groupSLinkData_: { groupProfile: { displayName: name } } } },
      { connFullLink: `${short}-full`, connShortLink: short },
    ];
  };

  const chat = {
    apiConnectPlan: plan,
    apiGetUserAddress: async (user: number) => {
      const r = await db.query<{ link: string | null }>('SELECT contact_address_link AS link FROM cinderella_bot_profiles WHERE simplex_user_id = $1', [user]);
      return r.rows[0]?.link ? { connLinkContact: { connShortLink: r.rows[0].link } } : undefined;
    },
    apiCreateUserAddress: async (user: number) => { await wait(700); return { connShortLink: `https://simplex.chat/a#sample-address-of-bot-${String(user)}` }; },
    apiAcceptContactRequest: async (id: number) => {
      await wait(400);
      const r = await db.query<{ name: string }>('SELECT requester_name AS name FROM cinderella_bot_contact_requests WHERE contact_request_id = $1', [id]);
      return { contactId: 500 + id, localDisplayName: r.rows[0]?.name ?? 'Sample', profile: { displayName: r.rows[0]?.name ?? 'Sample' } };
    },
    apiRejectContactRequest: () => wait(200),
    apiJoinGroup: async (id: number) => {
      await wait(600);
      const r = await db.query<{ name: string; bot: string; role: string }>('SELECT group_name AS name, simplex_user_id AS bot, invited_as_role AS role FROM cinderella_bot_group_invitations WHERE group_id = $1', [id]);
      if (!groups.some((g) => g.id === id)) groups.push({ user: Number(r.rows[0]?.bot ?? 1), id, name: r.rows[0]?.name ?? 'Sample group', status: 'connected', role: r.rows[0]?.role ?? 'member', channel: false, members: 14 });
      return full(one(id));
    },
    apiUpdateProfile: () => wait(200),
  };
  Object.assign(runtime, { chat });

  setRuntimeAdminHandle({
    runtime,
    whenReady: () => Promise.resolve(),
    close: () => Promise.resolve(),
    bots: bots.map((b) => ({
      config: b, simplexUserId: b.simplexUserId,
      user: { userId: b.simplexUserId, profile: { displayName: b.displayName, fullName: '', peerType: 'bot' } },
      runScheduled: (_label: string, run: () => unknown) => Promise.resolve(run()),
      sendGroupText: (groupId: number, text: string) => send(groupId, text),
    })),
    chat,
  } as never);

  setEnforcementHandle({ runForGroup: (_group, _label, run) => run(), chat: { apiSetMembersRole: () => wait(300), apiBlockMembersForAll: () => wait(300), apiRemoveMembers: () => wait(300) } });

  const enabledHere = (botProfileId: number): boolean => plugins.isEnabledFor(botProfileId, 'capture');
  const rooms = async (): Promise<void> => {
    await refreshCaptureRooms({
      bots, listMembers,
      listGroups: async (user) => {
        const list = await listGroups(user);
        const bot = bots.find((b) => b.simplexUserId === user);
        if (bot) await noteJoinedChannels(db, bot.botProfileId, list);
        return list;
      },
    }, enabledHere, []);
    status.groupsChanged(bots.map((b) => {
      const mine = groups.filter((g) => g.user === b.simplexUserId);
      return { bot: b.displayName, current: mine.filter((g) => g.status === 'connected' && !g.channel).map((g) => g.name), endedCount: mine.filter((g) => ['left', 'removed'].includes(g.status)).length };
    }));
  };
  setRoomRefresher(rooms);
  setGroupSizeSource({ listGroups, listMembers } as never);
  setCoreTidyPort({
    look: async (_group, items) => { await wait(400); return new Map(items.map((i) => [i.itemId, 'same' as const])); },
    erase: (_group, items) => Promise.resolve(new Set(items)),
    limitPrivateChats: () => Promise.resolve({ set: 4, failed: 0 }),
  });
  setBridgeSendPort({ sendText: send, sendFile: (id: number, _f: string, caption: string) => send(id, caption), updateText: () => wait(100), deleteBroadcast: () => wait(100) } as never);
  setMusicSendPort({ sendText: send, sendVideo: (id: number, _f: string, caption: string) => send(id, caption), sendVoice: (id: number) => send(id, '') } as never);
  setTermsAnnouncer(new TermsAnnouncer({
    db, transaction: (fn) => fn(db), legalPages: () => NO_LEGAL_PAGES, claudeAnswers: () => false,
    port: { ready: () => true, find: () => Promise.resolve('no'), send: async () => { await wait(300); return []; } },
  }));
  await rooms();
  return { rooms };
}
