/**
 * "Channels in this stream" on the embed editor (CCB-S6-038, D-299).
 *
 * One line per CHANNEL, whatever number of records the bots hold of it: a rejoin gives it a new
 * group id, and its link does not change. A line says what the channel still needs before its
 * posts can appear and offers that step here. Each step is a button of the page's own form, so
 * pressing one also saves what was ticked, and nothing chosen on the page is lost.
 */

import type { Queryable } from '../../db/pool.js';
import type { EmbedInstance, EmbedSettings } from '../../db/embeds.js';
import { writeAudit } from '../../db/audit.js';
import { isChannelRoom, type GroupRecord, type Room } from '../../capture/rooms.js';
import { channelKeyFor } from '../../plugins/channel-bridge/origin.js';
import {
  insertBridgeMapping,
  listBridgeChannels,
  listBridgeMappings,
  setBridgeMappingEnabled,
  upsertBridgeChannel,
  type BridgeMapping,
} from '../../plugins/channel-bridge/store.js';
import {
  listChannelPublications,
  setChannelPublication,
} from '../../plugins/channel-bridge/publication.js';
import { refuseMapping, refusalText } from '../../plugins/channel-bridge/loop.js';
import {
  DEFAULT_INTERVAL_MINUTES,
  DEFAULT_MAX_AGE_HOURS,
  DEFAULT_MAX_REPEATS,
  DEFAULT_MESSAGE_COUNT,
} from '../../plugins/channel-bridge/cadence.js';
import { html, raw, type SafeHtml } from '../html.js';
import { badge, card } from './ui.js';

interface Holder {
  botProfileId: number;
  groupId: number;
}

export interface ChannelChoice {
  key: string;
  name: string;
  /** What the tick sends: the channel's public id, or `new:<bot>:<group>` while the bridge has none. */
  value: string;
  publicId: string | null;
  ticked: boolean;
  holders: Holder[];
  /** Ids of it that are stored among the GROUPS, where they show nothing. */
  asGroup: number[];
  /**
   * 'in': a bot is subscribed. 'unfinished': joining was started and never got through.
   * 'gone': no bot is in it any more. 'unknown': the bots' groups have not been read.
   */
  joined: 'in' | 'unfinished' | 'gone' | 'unknown';
  /** False when the bridge is switched off for every bot that holds it. */
  bridgeOn: boolean;
  carried: BridgeMapping[];
  paused: BridgeMapping[];
  published: boolean;
  anonymised: boolean;
  /** Its posts in the archive, one row each. */
  posts: number;
  /** Posts received that no group has heard yet. */
  waiting: number;
}

const joinedOf = (records: readonly GroupRecord[], known: boolean): ChannelChoice['joined'] => {
  if (!known) return 'unknown';
  if (records.some((r) => r.current)) return 'in';
  return records.some((r) => r.active) ? 'unfinished' : 'gone';
};

/** Every group id the bots or the bridge know to be a channel. */
export function channelGroupIds(
  rooms: readonly Room[],
  bridged: readonly { sourceGroupId: number }[],
): Set<number> {
  return new Set([
    ...bridged.map((c) => c.sourceGroupId),
    ...rooms.filter(isChannelRoom).flatMap((r) => r.records.map((rec) => rec.groupId)),
  ]);
}

export async function channelChoices(
  db: Queryable,
  rooms: readonly Room[],
  settings: Pick<EmbedSettings, 'groupIds' | 'channelIds'>,
  bridgeOnFor: (botProfileId: number) => boolean,
): Promise<ChannelChoice[]> {
  const [bridged, publications, mappings, waiting] = await Promise.all([
    listBridgeChannels(db),
    listChannelPublications(db),
    listBridgeMappings(db),
    db.query<{ channel_key: string; n: number }>(
      `SELECT c.channel_key, count(DISTINCT coalesce(p.shared_msg_id, p.id::text))::int AS n
         FROM cinderella_bridge_posts p
         JOIN cinderella_bridge_channels c
           ON c.bot_profile_id = p.bot_profile_id AND c.source_group_id = p.source_group_id
        WHERE p.deleted_at IS NULL AND p.repeats_done = 0 AND p.resolution IS NULL
        GROUP BY c.channel_key`,
    ),
  ]);
  const records = rooms.filter(isChannelRoom).flatMap((r) => r.records);
  const known = rooms.length > 0;

  // Per channel: who holds it, and what it is called. The bridge's record first, because its key
  // is the one the posts carry.
  const byKey = new Map<string, { name: string; holders: Holder[]; bridged: boolean }>();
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
    const held = bridged.find((c) => c.botProfileId === r.botProfileId && c.sourceGroupId === r.groupId);
    if (held) continue;
    add(
      channelKeyFor(r.link ?? null, r.botProfileId, r.groupId),
      r.displayName,
      { botProfileId: r.botProfileId, groupId: r.groupId },
      false,
    );
  }

  const out: ChannelChoice[] = [];
  for (const [key, e] of byKey) {
    const pub = publications.find((p) => p.channelKey === key);
    const mine = (h: Holder): boolean => e.holders.some((x) => x.botProfileId === h.botProfileId && x.groupId === h.groupId);
    const here = records.filter((r) => mine({ botProfileId: r.botProfileId, groupId: r.groupId }));
    // After a rejoin the old record keeps its mapping, and nothing arrives there any more.
    const alive = (m: BridgeMapping): boolean =>
      !here.some((r) => r.current) ||
      here.some((r) => r.current && r.botProfileId === m.botProfileId && r.groupId === m.sourceGroupId);
    const own = mappings.filter(
      (m) => mine({ botProfileId: m.botProfileId, groupId: m.sourceGroupId }) && alive(m),
    );
    const first = e.holders[e.holders.length - 1] as Holder;
    out.push({
      key,
      name: e.name,
      value: pub && e.bridged ? pub.publicId : `new:${String(first.botProfileId)}:${String(first.groupId)}`,
      publicId: pub?.publicId ?? null,
      ticked: pub !== undefined && settings.channelIds.includes(pub.publicId),
      holders: e.holders,
      asGroup: e.holders.map((h) => h.groupId).filter((id) => settings.groupIds.includes(id)),
      joined: joinedOf(here, known),
      bridgeOn: e.holders.some((h) => bridgeOnFor(h.botProfileId)),
      carried: own.filter((m) => m.enabled),
      paused: own.filter((m) => !m.enabled),
      published: pub?.publish === true,
      anonymised: pub?.anonymise === true,
      posts: pub?.posts ?? 0,
      waiting: waiting.rows.find((w) => w.channel_key === key)?.n ?? 0,
    });
  }
  // A stored tick no bot holds a channel for stays visible until the operator removes it.
  for (const id of settings.channelIds) {
    if (out.some((c) => c.publicId === id)) continue;
    const pub = publications.find((p) => p.publicId === id);
    out.push({
      key: pub?.channelKey ?? id,
      name: pub?.channelName ?? 'A channel that is no longer known',
      value: id,
      publicId: id,
      ticked: true,
      holders: [],
      asGroup: [],
      joined: 'gone',
      bridgeOn: true,
      carried: [],
      paused: [],
      published: pub?.publish === true,
      anonymised: pub?.anonymise === true,
      posts: pub?.posts ?? 0,
      waiting: 0,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

/* ── the card ─────────────────────────────────────────────────────────────── */

const BUTTON = 'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50';
const step = (value: string, label: string): SafeHtml =>
  html`<button type="submit" name="step" value="${value}" class="${BUTTON}">${label}</button>`;
const count = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

export interface ChannelsCardFacts {
  choices: readonly ChannelChoice[];
  rooms: readonly Room[];
  settings: Pick<EmbedSettings, 'groupIds' | 'channelIds'>;
  /** The operator's switch "Show announcements in the stream". */
  announcementsShown: boolean;
  /** The other streams that show a public channel without a tick here: every group, none ticked. */
  openStreams: readonly string[];
}

/** The groups a bot can carry a channel into: those it is in that are no channels. */
function destinations(c: ChannelChoice, rooms: readonly Room[]): { value: string; name: string; id: number }[] {
  return rooms
    .filter((r) => !isChannelRoom(r))
    .flatMap((r) =>
      r.records
        .filter((rec) => rec.current && c.holders.some((h) => h.botProfileId === rec.botProfileId))
        .map((rec) => ({
          value: `${String(rec.botProfileId)}:${String(rec.groupId)}`,
          name: r.displayName,
          id: rec.groupId,
        })),
    );
}

/** What ticking and the operator's one switch for all streams do together, for THIS stream. */
export function channelsSentence(f: ChannelsCardFacts): string {
  const names = f.choices.filter((c) => c.ticked).map((c) => c.name);
  if (names.length > 0) return `Ticked: ${names.join(', ')}.`;
  if (f.settings.groupIds.length > 0) return 'No channel is ticked, so this stream shows no channel posts.';
  return f.announcementsShown
    ? 'No channel is ticked. This stream shows every group, so it also shows the announcements of every public channel, each time they were repeated.'
    : 'No channel is ticked, and announcements are switched off for streams of every group, so this stream shows no channel posts.';
}

function line(c: ChannelChoice, f: ChannelsCardFacts): SafeHtml {
  const id = c.publicId ?? c.value;
  const row = (tone: 'amber' | 'green', content: SafeHtml): SafeHtml =>
    html`<div class="flex flex-col items-start gap-2 text-sm ${tone === 'amber' ? 'text-amber-700' : 'text-emerald-800'}">${content}</div>`;
  const notes: SafeHtml[] = [];

  if (c.asGroup.length > 0) {
    notes.push(
      row(
        'amber',
        html`<span>This is a channel, but it was ticked as a group. That shows none of its posts.</span>
          ${step(`move:${c.value}`, 'Move it to the channels')}`,
      ),
    );
  } else if (c.ticked) {
    if (c.holders.length === 0 || c.joined === 'gone') {
      notes.push(
        row(
          'amber',
          html`<span>No bot is in this channel any more, so nothing new arrives. ${
            c.posts > 0
              ? `What it brought stays in the stream (${count(c.posts, 'post', 'posts')}) until you untick it and Save.`
              : 'Untick it and Save to remove it.'
          } To follow it again, <a href="/bridge" class="underline">join it with its link</a>.</span>`,
        ),
      );
    } else if (c.joined === 'unfinished') {
      notes.push(
        row(
          'amber',
          html`<span>Joining this channel was started and never finished, so no post arrives.
            <a href="/bridge" class="underline">Join it again with its link</a>; the unfinished try is cleared by itself.</span>`,
        ),
      );
    } else if (!c.bridgeOn) {
      notes.push(
        row(
          'amber',
          html`<span>The Channel Bridge is switched off for this bot, so no post is taken in.
            <a href="/plugins" class="underline">Switch it on</a></span>`,
        ),
      );
    }

    const canCarry = c.holders.length > 0 && c.joined !== 'gone' && c.joined !== 'unfinished';
    if (canCarry && c.carried.length === 0) {
      const into = destinations(c, f.rooms);
      const chosen = into.find((d) => f.settings.groupIds.includes(d.id)) ?? into[0];
      const pausedInto = c.paused[0];
      notes.push(
        row(
          'amber',
          pausedInto
            ? html`<span>Not carried into a group: carrying is switched off. A post reaches the stream once a group has heard it.</span>
                ${step(`resume:${id}`, 'Switch carrying on')}`
            : into.length === 0
              ? html`<span>Not carried into a group yet, and the bot is in no group it could carry it into.</span>`
              : html`<span>Not carried into a group yet. A post reaches the stream once a group has heard it.${
                    c.waiting > 0 ? ` ${count(c.waiting, 'post is', 'posts are')} waiting.` : ''
                  }</span>
                  <span class="flex flex-wrap items-center gap-2">
                    <select name="into:${id}" aria-label="Group for ${c.name}" class="rounded-lg border border-slate-300 px-2 py-1.5 text-sm text-slate-900">
                      ${into.map(
                        (d) => html`<option value="${d.value}" ${d === chosen ? raw('selected') : ''}>${d.name} (id ${String(d.id)})</option>`,
                      )}
                    </select>
                    ${step(`carry:${id}`, 'Carry it into this group')}
                  </span>
                  <span class="text-slate-500">CIND3R3LLA then announces its posts to that group: every ${String(DEFAULT_INTERVAL_MINUTES)} minutes or
                    ${String(DEFAULT_MESSAGE_COUNT)} messages, each post up to ${String(DEFAULT_MAX_REPEATS)} times and none older than ${String(DEFAULT_MAX_AGE_HOURS)} hours. ${
                      c.published
                        ? 'The channel is public, so what is announced can be read by anybody on the website.'
                        : 'This makes nothing public.'
                    }</span>`,
        ),
      );
    }
    // For a channel nobody is in and that brought nothing, being public changes nothing yet.
    if (!c.published && (canCarry || c.posts > 0)) {
      const also =
        f.announcementsShown && f.openStreams.length > 0
          ? ` It also appears in the streams that show every group: ${f.openStreams.join(', ')}.`
          : '';
      notes.push(
        row(
          'amber',
          html`<span>Not public yet, so no visitor sees its posts.</span>
            ${step(`publish:${id}`, `Make ${c.name} public`)}
            <span class="text-slate-500">Anybody can then read every post of this channel that a group has heard or will hear, here and in the
              announcement block.${also}</span>`,
        ),
      );
    }
    if (c.published && canCarry && c.carried.length > 0) {
      notes.push(
        row(
          'green',
          html`<span>${count(c.posts, 'post', 'posts')} in this stream${c.anonymised ? ', without the name of the channel' : ''}.${
            c.carried.length > 0 && c.posts === 0
              ? ' The first one appears after the next announcement in the group.'
              : ''
          } <a href="/bridge/mappings" class="underline">Rhythm</a>, <a href="/bridge/publishing" class="underline">publishing</a></span>`,
        ),
      );
    }
  }

  return html`<div class="flex flex-col gap-2 border-t border-slate-100 pt-3 first:border-t-0 first:pt-0">
    <label class="flex flex-wrap items-center gap-2 text-sm">
      ${
        c.asGroup.length > 0
          ? html`<input type="hidden" name="groups" value="${c.asGroup.join(',')}" />`
          : html`<input type="checkbox" name="channels" value="${c.value}" ${c.ticked ? raw('checked') : ''} class="rounded" />`
      }
      <span>${c.name}</span>
      ${c.holders.length > 0 ? html`<span class="text-xs text-slate-400">id ${c.holders.map((h) => String(h.groupId)).join(', ')}</span>` : null}
      ${c.joined === 'unfinished' ? badge('not joined', 'amber') : c.joined === 'gone' ? badge('left over', 'amber') : null}
      ${c.asGroup.length === 0 && !c.ticked && c.joined !== 'unfinished' && c.joined !== 'gone'
        ? html`${badge(c.carried.length > 0 ? 'carried' : 'not carried')} ${badge(c.published ? 'public' : 'not public', c.published ? 'green' : 'slate')}`
        : null}
    </label>
    ${notes.length > 0 ? html`<div class="flex flex-col gap-3 pl-6">${notes}</div>` : null}
  </div>`;
}

export function channelsCard(f: ChannelsCardFacts): SafeHtml {
  return card(
    'Channels in this stream',
    html`<div id="channels" class="flex flex-col gap-3">
      <p class="text-sm font-medium text-slate-700">${channelsSentence(f)}</p>
      ${
        f.choices.length === 0
          ? html`<p class="text-sm text-slate-500">No bot knows a channel yet. <a href="/bridge" class="underline">Join one</a></p>`
          : html`<div class="flex flex-col gap-3">${f.choices.map((c) => line(c, f))}</div>`
      }
      <p class="text-sm text-slate-500">
        A ticked channel's posts stand among the members' messages, each of them once. Tick a channel and press Save: what
        it still needs is then said here.
      </p>
      <p class="text-sm text-slate-500">
        As soon as one channel is ticked, the ticks alone decide. Without any, a stream of every group follows the switch
        "Show announcements in the stream" (now ${f.announcementsShown ? 'on' : 'off'}) on
        <a href="/bridge/publishing" class="underline">Publishing</a>, and a stream limited to groups shows no channel posts.
      </p>
      <div>
        <button type="submit" class="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700">Save</button>
      </div>
    </div>`,
  );
}

/* ── saving and the steps ─────────────────────────────────────────────────── */

/**
 * The ticks as they are stored. One the bridge does not know yet (`new:<bot>:<group>`) is put on
 * its list first, exactly as "Refresh from the core" does, which is what gives it an identity.
 */
export async function channelTicks(
  db: Queryable,
  rooms: readonly Room[],
  sent: readonly unknown[],
): Promise<string[]> {
  const out: string[] = [];
  for (const v of sent) {
    if (typeof v !== 'string') continue;
    const fresh = /^new:(\d{1,15}):(\d{1,15})$/.exec(v);
    if (!fresh) {
      out.push(v);
      continue;
    }
    const id = await publicIdOf(db, rooms, Number(fresh[1]), Number(fresh[2]));
    if (id !== null) out.push(id);
  }
  return out;
}

async function publicIdOf(
  db: Queryable,
  rooms: readonly Room[],
  botProfileId: number,
  groupId: number,
): Promise<string | null> {
  const record = rooms
    .filter(isChannelRoom)
    .flatMap((r) => r.records)
    .find((r) => r.botProfileId === botProfileId && r.groupId === groupId);
  if (record) {
    await upsertBridgeChannel(db, {
      botProfileId,
      sourceGroupId: groupId,
      channelName: record.displayName,
      link: record.link ?? null,
    });
  }
  const held = (await listBridgeChannels(db, botProfileId)).find((c) => c.sourceGroupId === groupId);
  if (!held) return null;
  return (await listChannelPublications(db)).find((p) => p.channelKey === held.channelKey)?.publicId ?? null;
}

/**
 * Moves a channel out of the stream's groups into its channels, or says why not. The last group
 * is never taken away: without one the stream would show every group.
 */
export async function moveToChannels(
  db: Queryable,
  rooms: readonly Room[],
  settings: EmbedSettings,
  value: string,
): Promise<{ settings: EmbedSettings } | { refused: string }> {
  const choice = (await channelChoices(db, rooms, settings, () => true)).find((c) => c.value === value);
  if (!choice || choice.asGroup.length === 0) return { settings };
  const groupIds = settings.groupIds.filter((id) => !choice.asGroup.includes(id));
  if (groupIds.length === 0) {
    return {
      refused:
        `"${choice.name}" is the only thing ticked under the groups. Without a group this stream would show every group, ` +
        'so nothing was moved. Tick the group it should show, then press the button again.',
    };
  }
  const [id] = await channelTicks(db, rooms, [value]);
  if (id === undefined) return { refused: `"${choice.name}" could not be put on the list of channels. Nothing was changed.` };
  return { settings: { ...settings, groupIds, channelIds: [...new Set([...settings.channelIds, id])].sort() } };
}

/** Carry, switch carrying on, or make public. Returns why nothing was done, or null. */
export async function channelStep(
  db: Queryable,
  rooms: readonly Room[],
  instance: EmbedInstance,
  stepName: string,
  into: unknown,
  actor: string,
): Promise<string | null> {
  const at = stepName.indexOf(':');
  const what = stepName.slice(0, at);
  let id = stepName.slice(at + 1);
  if (id.startsWith('new:')) id = (await channelTicks(db, rooms, [id]))[0] ?? '';
  const c = (await channelChoices(db, rooms, instance.settings, () => true)).find((x) => x.publicId === id);
  if (!c) return 'That channel is no longer on the list, so nothing was changed.';

  if (what === 'publish') {
    const row = await setChannelPublication(db, c.key, { publish: true }, actor);
    if (row === null) return `"${c.name}" has no publishing record, so it was not made public.`;
    await writeAudit(db, actor, 'bridge.publication.publish', `channel:${c.key}`, {
      publish: true,
      channelName: c.name,
      from: `embed:${instance.id}`,
    });
    return null;
  }
  if (what === 'resume') {
    for (const m of c.paused) {
      await setBridgeMappingEnabled(db, m.id, true);
      await writeAudit(db, actor, 'bridge.mapping.toggle', `mapping:${String(m.id)}`, { enabled: true });
    }
    return c.paused.length > 0 ? null : `Carrying "${c.name}" was not switched off.`;
  }
  if (what === 'carry') {
    const to = typeof into === 'string' ? /^(\d{1,15}):(\d{1,15})$/.exec(into) : null;
    const botProfileId = Number(to?.[1]);
    const destGroupId = Number(to?.[2]);
    const holders = c.holders.filter((h) => h.botProfileId === botProfileId);
    // Of several records the live one: a rejoin leaves the old one behind, and nothing arrives there.
    const live = rooms.flatMap((r) => r.records).filter((r) => r.current);
    const source =
      holders.find((h) => live.some((r) => r.botProfileId === h.botProfileId && r.groupId === h.groupId)) ?? holders[0];
    if (!to || !source) return 'No group was chosen, so nothing is carried.';
    if (c.carried.some((m) => m.botProfileId === botProfileId && m.destGroupId === destGroupId)) return null;
    const off = c.paused.find((m) => m.botProfileId === botProfileId && m.destGroupId === destGroupId);
    if (off) {
      await setBridgeMappingEnabled(db, off.id, true);
      await writeAudit(db, actor, 'bridge.mapping.toggle', `mapping:${String(off.id)}`, { enabled: true });
      return null;
    }
    const known = channelGroupIds(rooms, await listBridgeChannels(db, botProfileId));
    const refusal = refuseMapping(
      { botProfileId, sourceGroupId: source.groupId, destGroupId },
      await listBridgeMappings(db, botProfileId),
      (g) => known.has(g),
    );
    if (refusal !== null) return refusalText(refusal);
    if (!destinations(c, rooms).some((d) => d.value === into)) {
      return 'The bot is not in that group, so nothing is carried into it.';
    }
    const mapping = await insertBridgeMapping(db, {
      botProfileId,
      sourceGroupId: source.groupId,
      destGroupId,
      intervalMinutes: DEFAULT_INTERVAL_MINUTES,
      messageCount: DEFAULT_MESSAGE_COUNT,
      maxAgeHours: DEFAULT_MAX_AGE_HOURS,
      maxRepeats: DEFAULT_MAX_REPEATS,
    });
    await writeAudit(db, actor, 'bridge.mapping.create', `mapping:${String(mapping)}`, {
      botProfileId,
      sourceGroupId: source.groupId,
      destGroupId,
      from: `embed:${instance.id}`,
    });
    return null;
  }
  return 'That step is not known, so nothing was changed.';
}
