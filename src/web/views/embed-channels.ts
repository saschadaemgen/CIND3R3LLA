/**
 * "Channels in this stream" on a stream's page (CCB-S6-038, D-299; laid out in rows under CCB-S6-035).
 *
 * One line per CHANNEL, whatever number of records the bots hold of it: a rejoin gives it a new
 * group id, and its link does not change. A line says what the channel still needs before its
 * posts can appear and offers that step here. A step is a button of a small form of its own
 * (see STEPS_FORM): it does that one thing and leaves the settings of the page as they are stored.
 */

import type { Queryable } from '../../db/pool.js';
import type { EmbedInstance, EmbedSettings } from '../../db/embeds.js';
import { writeAudit } from '../../db/audit.js';
import { isChannelRoom, type Room } from '../../capture/rooms.js';
import { channelState, STATE_WORDS, type ChannelState } from '../../capture/channel-state.js';
import { channelsByKey, type Holder } from '../../plugins/channel-bridge/membership.js';
import {
  insertBridgeMapping,
  leaveOutUntil,
  listBridgeChannels,
  listBridgeMappings,
  setBridgeMappingEnabled,
  upsertBridgeChannel,
  type BridgeMapping,
} from '../../plugins/channel-bridge/store.js';
import {
  listChannelPublications,
  type ChannelPublicationView,
  setChannelPublication,
} from '../../plugins/channel-bridge/publication.js';
import { refuseMapping, refusalText } from '../../plugins/channel-bridge/loop.js';
import { settleLeftOut } from '../../plugins/channel-bridge/service.js';
import { NEW_PAIRING } from '../../plugins/channel-bridge/cadence.js';
import { rhythmWords } from '../panel/bridge-words.js';
import { html, raw, SafeHtml } from '../html.js';
import type { Faces } from '../panel/faces.js';
import { field, linkButton, row, section, tag, truncate, symbolFor } from './ui.js';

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
  /** Of all bots that hold it, or of the one that was asked for. */
  joined: ChannelState;
  /** False when the bridge is switched off for every bot that holds it. */
  bridgeOn: boolean;
  carried: BridgeMapping[];
  paused: BridgeMapping[];
  published: boolean;
  anonymised: boolean;
  /** Its posts in the archive, one row each. */
  posts: number;
  /** Her announcements of it in the archive. */
  announced: number;
  /** Posts received that no group has heard yet. */
  waiting: number;
  /** Of these, how many would go into a group as soon as one is switched on. */
  older: number;
}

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
  /** Only what this bot holds. */
  onlyBot?: number,
  /** Read already, where two lists are made for one page. */
  read: Promise<ChannelPublicationView[]> = listChannelPublications(db),
): Promise<ChannelChoice[]> {
  const [bridged, publications, mappings, waiting] = await Promise.all([
    listBridgeChannels(db, onlyBot),
    read,
    listBridgeMappings(db),
    db.query<{ channel_key: string; n: number; older: number }>(
      `SELECT c.channel_key, count(DISTINCT coalesce(p.shared_msg_id, p.id::text))::int AS n,
              (count(DISTINCT coalesce(p.shared_msg_id, p.id::text))
                 FILTER (WHERE p.dismissed_at IS NULL AND p.posted_at > now() - make_interval(hours => $1)))::int AS older
         FROM cinderella_bridge_posts p
         JOIN cinderella_bridge_channels c
           ON c.bot_profile_id = p.bot_profile_id AND c.source_group_id = p.source_group_id
        WHERE p.deleted_at IS NULL AND p.repeats_done = 0 AND p.resolution IS NULL
        GROUP BY c.channel_key`,
      [NEW_PAIRING.maxAgeHours],
    ),
  ]);
  const records = rooms
    .filter(isChannelRoom)
    .flatMap((r) => r.records)
    .filter((r) => onlyBot === undefined || r.botProfileId === onlyBot);
  const known = rooms.length > 0;

  const byKey = channelsByKey(bridged, records);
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
      joined: channelState(here, known),
      bridgeOn: e.holders.some((h) => bridgeOnFor(h.botProfileId)),
      carried: own.filter((m) => m.enabled),
      paused: own.filter((m) => !m.enabled),
      published: pub?.publish === true,
      anonymised: pub?.anonymise === true,
      posts: pub?.posts ?? 0,
      announced: pub?.archived ?? 0,
      waiting: waiting.rows.find((w) => w.channel_key === key)?.n ?? 0,
      older: waiting.rows.find((w) => w.channel_key === key)?.older ?? 0,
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
      announced: pub?.archived ?? 0,
      waiting: 0,
      older: 0,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

/* ── the section ──────────────────────────────────────────────────────────── */

/**
 * The form a step button belongs to. Its own, and not the page's settings form: the panel
 * gathers the changes of a settings form in its save bar and sends them without pressing any
 * button, so a step that lived there would never be sent. It also means Enter in a field can
 * never press a step, which can make a channel public.
 */
export const STEPS_FORM = 'stream-steps';

const stepButton = (value: string, label: string): SafeHtml =>
  html`<button type="submit" form="${STEPS_FORM}" name="step" value="${value}" class="bt b2">${symbolFor(label)}${label}</button>`;
const count = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/**
 * Switching a group on, here as on the bridge's own page: where posts from before would go out with it,
 * their number stands on the button, and a second one leaves them out.
 */
const switchOn = (what: 'carry' | 'resume', id: string, older: number, label: string): SafeHtml =>
  older === 0
    ? stepButton(`${what}:${id}`, label)
    : html`${stepButton(`${what}:${id}`, `${label}, with ${count(older, 'older post', 'older posts')}`)}
        ${stepButton(`${what}-next:${id}`, `${label}, from the next post on`)}`;

/**
 * One thing a chosen channel still needs, with the step that settles it on the spot.
 *
 * Laid out as a row and findable as one (`data-find`), with the amber dot of something that
 * is waiting for the operator.
 */
function need(id: string, title: string, text: string | SafeHtml, action?: SafeHtml): SafeHtml {
  const said = (text instanceof SafeHtml ? text.value.replace(/<[^>]*>/g, ' ') : text).replace(/\s+/g, ' ').trim();
  return html`<div class="rw st-need" id="${id}" data-find="${title}" data-hint="${truncate(said, 200)}" data-need>
    <div class="rl rl-wide">
      <span class="rn"><span class="dot" aria-hidden="true"></span><span>${title}</span></span>
      <span class="rh">${text}</span>
    </div>
    ${action ?? ''}
  </div>`;
}

export interface ChannelsFacts {
  faces: Faces;
  choices: readonly ChannelChoice[];
  rooms: readonly Room[];
  /** The day of the last message per group, to tell two groups of one name apart. */
  days?: ReadonlyMap<number, string>;
  settings: Pick<EmbedSettings, 'groupIds' | 'channelIds'>;
  /** The operator's switch for announcements in a stream of every group. */
  announcementsShown: boolean;
  /** The other streams that show a public channel without a tick here: every group, none ticked. */
  openStreams: readonly string[];
  /** The step that was just pressed (`publish:<id>`), so its channel can say what is true now. */
  done?: string;
}

/** The id a channel's row and its lines are reached by. */
export const channelRowId = (id: string): string => `channel-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`;

/**
 * What is true now, under the row of the channel whose step was just pressed. A step that is
 * done takes its own line away, and without this the place one was looking at simply went
 * blank.
 */
function doneLine(id: string, title: string, text: string): SafeHtml {
  return html`<div class="rw st-need st-done" id="${id}" role="status">
    <div class="rl rl-wide">
      <span class="rn">${title}</span>
      <span class="rh">${text}</span>
    </div>
  </div>`;
}

/** The groups a bot can carry a channel into: those it is in that are no channels. */
export function destinations(c: ChannelChoice, rooms: readonly Room[]): { value: string; name: string; id: number }[] {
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
export function channelsSentence(f: Omit<ChannelsFacts, 'faces'>): string {
  const names = f.choices.filter((c) => c.ticked).map((c) => c.name);
  if (names.length > 0) return `Ticked: ${names.join(', ')}.`;
  if (f.settings.groupIds.length > 0) return 'No channel is ticked, so this stream shows no channel posts.';
  return f.announcementsShown
    ? 'No channel is ticked. This stream shows every group, so it also shows the announcements of every public channel, each time they were repeated.'
    : 'No channel is ticked, and announcements are switched off for streams of every group, so this stream shows no channel posts.';
}

const BRIDGE = html`<a href="/abilities/channel-bridge">Abilities, Channel Bridge</a>`;

/** The channel's own row on the bridge's page, opened. */
export function channelHref(c: ChannelChoice): string {
  const h = c.holders[c.holders.length - 1];
  return h === undefined
    ? '/abilities/channel-bridge'
    : `/abilities/channel-bridge?bot=${String(h.botProfileId)}&open=${String(h.groupId)}#channel-${String(h.groupId)}`;
}
const toChannel = (c: ChannelChoice): SafeHtml => linkButton(channelHref(c), 'Connect it again');

/** The row of one channel, and under it what it still needs. */
function lines(c: ChannelChoice, f: ChannelsFacts): SafeHtml[] {
  const id = c.publicId ?? c.value;
  const needs: SafeHtml[] = [];
  const rowId = channelRowId(id);
  const at = (what: string): string => `${rowId}-${what}`;
  const groupName = (groupId: number): string =>
    f.rooms.find((r) => r.records.some((rec) => rec.groupId === groupId))?.displayName ?? `a group whose name was not kept (group ${String(groupId)})`;
  // What the step that was just pressed made true, read off the channel as it is NOW.
  const pressed = f.done !== undefined && f.done.slice(f.done.indexOf(':') + 1) === id ? f.done.slice(0, f.done.indexOf(':')).replace(/-next$/, '') : null;
  const first = c.carried[0];
  const done: SafeHtml[] = [];
  if (pressed === 'publish' && c.published) {
    done.push(
      doneLine(
        at('done'),
        `Done: ${c.name} is public now`,
        `Anybody can read every post of it that a group has heard or will hear, in this stream and in the announcements alone.${
          c.carried.length === 0 ? ' Nothing appears until it also goes into a group.' : ''
        }`,
      ),
    );
  } else if ((pressed === 'carry' || pressed === 'resume') && first) {
    done.push(
      doneLine(
        at('done'),
        `Done: ${c.name} goes into ${groupName(first.destGroupId)} now`,
        `She announces its posts in the chat of ${groupName(first.destGroupId)}, ${rhythmWords(first)}. A post stands in this stream once it was announced there${
          c.published ? '.' : ', and once the channel is public.'
        }`,
      ),
    );
  } else if (pressed === 'move' && c.asGroup.length === 0 && c.ticked) {
    done.push(doneLine(at('done'), `Done: ${c.name} is among the channels now`, 'It is chosen as a channel and no longer stored among the groups.'));
  }
  const canCarry = c.holders.length > 0 && (c.joined === 'in' || c.joined === 'unknown');
  // Taken off the bridge's list on purpose: nothing is waiting for anybody.
  const removed = c.holders.length === 0;
  const ids = c.holders.length > 0 ? `, id ${c.holders.map((h) => String(h.groupId)).join(', ')}` : '';
  let state: string | SafeHtml;

  if (c.asGroup.length > 0) {
    state = 'It is stored among the groups of this stream, where it shows none of its posts.';
    needs.push(
      need(
        at('move'),
        'This is a channel, but it was ticked as a group',
        'That shows none of its posts. Moving it keeps the groups that are chosen and puts this one among the channels.',
        stepButton(`move:${c.value}`, 'Move it to the channels'),
      ),
    );
  } else if (c.ticked) {
    if (removed) {
      // Said in the state below.
    } else if (c.joined === 'gone') {
      needs.push(
        need(
          at('gone'),
          STATE_WORDS.gone,
          html`So nothing new arrives.
          ${c.posts > 0
            ? `What it brought stays in the stream (${count(c.posts, 'post', 'posts')}) until you switch it off here and save.`
            : 'Switch it off here and save to remove it.'}`,
          toChannel(c),
        ),
      );
    } else if (c.joined === 'unfinished') {
      needs.push(need(at('join'), STATE_WORDS.unfinished, 'So no post arrives. What stopped it and the way to try again are said beside the channel.', toChannel(c)));
    } else if (!c.bridgeOn) {
      needs.push(
        need(
          at('bridge'),
          'The Channel Bridge is switched off for this bot',
          html`So no post is taken in. Switch it on under <a href="/abilities">Abilities, All abilities</a>.`,
        ),
      );
    }

    if (canCarry && c.carried.length === 0) {
      const into = destinations(c, f.rooms);
      const chosen = into.find((d) => f.settings.groupIds.includes(d.id)) ?? into[0];
      if (c.paused[0]) {
        needs.push(
          need(
            at('carry'),
            `It goes nowhere: ${groupName(c.paused[0].destGroupId)} is switched off for it`,
            `Switched on, she announces this channel's posts in the chat of ${groupName(c.paused[0].destGroupId)}, ${rhythmWords(c.paused[0])}. A post reaches the stream only once a group has heard it.`,
            switchOn('resume', id, c.older, 'Switch it on'),
          ),
        );
      } else if (into.length === 0) {
        needs.push(
          need(
            at('carry'),
            'It goes into no group yet',
            'A post reaches the stream once a group has heard it, and the bot is in no group this channel could go into.',
          ),
        );
      } else {
        needs.push(
          need(
            at('carry'),
            'It goes into no group yet',
            html`Switched on, she announces this channel's posts in the chat of the group you choose, where
              its members read them: ${rhythmWords(NEW_PAIRING)}, and none older than
              ${String(NEW_PAIRING.maxAgeHours)} hours. This can be changed afterwards under
              <a href="${channelHref(c)}">Channel Bridge, ${c.name}</a>. A post reaches
              this stream once a group has heard it.${c.waiting > 0
                ? ` ${count(c.waiting, 'post is', 'posts are')} waiting.`
                : ''}
              ${c.published
                ? 'The channel is public, so what is announced can be read by anybody on the website.'
                : 'This makes nothing public.'}`,
            html`<div class="rc rc-free st-carry">
              <span class="fw"
                ><select class="fd" name="into:${id}" form="${STEPS_FORM}" aria-label="Group ${c.name} goes into">
                  ${into.map(
                    (d) =>
                      html`<option value="${d.value}" data-face="${f.faces.mark([d.id], d.name).src ?? ''}" data-letter="${f.faces.mark([d.id], d.name).letter}" ${d === chosen ? raw('selected') : ''}>
                        ${d.name}${into.filter((x) => x.name === d.name).length > 1 && f.days?.get(d.id) ? `, last message ${f.days.get(d.id) ?? ''}` : ''} (group ${String(d.id)})
                      </option>`,
                  )}
                </select></span
              >
              ${switchOn('carry', id, c.older, 'Switch this group on')}
            </div>`,
          ),
        );
      }
    }
    // For a channel nobody is in and that brought nothing, being public changes nothing yet.
    if (!c.published && !removed && (canCarry || c.posts > 0)) {
      const also =
        f.announcementsShown && f.openStreams.length > 0
          ? ` It also appears in the streams that show every group: ${f.openStreams.join(', ')}.`
          : '';
      needs.push(
        need(
          at('public'),
          'Not public yet',
          `So no visitor sees its posts. Once it is public, anybody can read every post of this channel that a group has heard or will hear, here and in the announcements alone.${also}`,
          stepButton(`publish:${id}`, `Make ${c.name} public`),
        ),
      );
    }

    state = removed
      ? html`Chosen. No bot is in it any more, so nothing new arrives.
        ${c.posts > 0 && c.published
          ? `What it brought stays in the stream (${count(c.posts, 'post', 'posts')}) until you switch it off here and save.`
          : 'It shows nothing here. Switch it off and save to take it off this list.'}`
      : c.joined === 'connecting'
      ? html`Chosen. ${STATE_WORDS.connecting}: ${BRIDGE} says when it is done.`
      : needs.length > 0
        ? 'Chosen. What it still needs before its posts appear is said below.'
        : html`${count(c.posts, 'post', 'posts')} in this stream${c.anonymised ? ', without the name of the channel' : ''}.
          ${c.posts === 0 ? 'The first one appears after the next announcement in the group.' : ''} How often it is
          announced is set under
          <a href="${channelHref(c)}">Channel Bridge, ${c.name}, Details</a>, whether it is public
          under <a href="/publishing/announcements">Announcements block</a>.`;
  } else if (c.joined === 'unfinished' || c.joined === 'gone') {
    state = html`Not chosen. ${STATE_WORDS[c.joined]}, so it could show nothing new. Connect it again under
      <a href="${channelHref(c)}">Channel Bridge, ${c.name}</a>.`;
  } else if (c.joined === 'connecting') {
    state = html`Not chosen. ${STATE_WORDS.connecting}: ${BRIDGE} says when it is done.`;
  } else {
    const missing = [
      ...(c.carried.length > 0 ? [] : ['to go into a group']),
      ...(c.published ? [] : ['to be made public']),
    ];
    state =
      missing.length === 0
        ? 'Not chosen. It goes into a group and is public, so its posts would stand in this stream as soon as it is chosen and saved.'
        : `Not chosen. Before its posts can appear it still needs ${missing.join(' and ')}. Choose it and save: each step is then offered right here.`;
  }

  return [
    row({
      label: c.name,
      id: rowId,
      face: f.faces.channel(c.key, c.name),
      hint: html`A channel${ids}. ${state}`,
      control:
        c.asGroup.length > 0
          ? html`<input type="hidden" name="groups" value="${c.asGroup.join(',')}" />${tag('Among the groups', 'warn')}`
          : field.toggle('channels', c.ticked, { value: c.value, on: 'Chosen', off: 'Not chosen', label: c.name }),
    }),
    ...done,
    ...needs,
  ];
}

/**
 * The section. Its switches belong to the page's one settings form, which the caller wraps
 * around this; its step buttons belong to the form named {@link STEPS_FORM}, which the caller
 * renders once outside it.
 */
export function channelsSection(f: ChannelsFacts): SafeHtml {
  return section({
    title: 'Channels in this stream',
    id: 'channels',
    scope: 'This stream',
    purpose:
      "Which channels' posts stand among the members' messages, each post once. Choose a channel and save: whatever it still needs before its posts can appear is then said beside it, with the step to take right there.",
    rows: [
      row({ label: 'Shown now', id: 'channels-now', hint: channelsSentence(f) }),
      ...f.choices.flatMap((c) => lines(c, f)),
      f.choices.length === 0
        ? row({
            label: 'No bot knows a channel yet',
            id: 'channels-none',
            hint: html`A bot joins a channel with its link under ${BRIDGE}. It can be chosen here as soon as it is
              known.`,
          })
        : null,
    ],
    body: html`<div class="cb mut">
      <p>
        As soon as one channel is chosen, the choices alone decide. Without any, a stream of every group follows the
        switch for announcements in the stream (now ${f.announcementsShown ? 'on' : 'off'}) on
        <a href="/publishing/announcements">Announcements block</a>, and a stream limited to groups shows no channel
        posts.
      </p>
    </div>`,
  });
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

/** Switches a group on for a channel, or makes it public. Returns why nothing was done, or null. */
export async function channelStep(
  db: Queryable,
  rooms: readonly Room[],
  instance: EmbedInstance,
  stepName: string,
  into: unknown,
  actor: string,
): Promise<string | null> {
  const at = stepName.indexOf(':');
  // `-next` leaves out the posts from before.
  const what = stepName.slice(0, at).replace(/-next$/, '');
  const fromNext = stepName.slice(0, at).endsWith('-next') ? new Date() : null;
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
      if (fromNext !== null) await leaveOutUntil(db, m.id, fromNext);
      await setBridgeMappingEnabled(db, m.id, true);
      if (fromNext !== null) await settleLeftOut(db, m.id);
      await writeAudit(db, actor, 'bridge.mapping.toggle', `mapping:${String(m.id)}`, { enabled: true });
    }
    return c.paused.length > 0 ? null : `"${c.name}" goes into its group already.`;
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
    if (!to || !source) return 'No group was chosen, so nothing was switched on.';
    if (c.carried.some((m) => m.botProfileId === botProfileId && m.destGroupId === destGroupId)) return null;
    const off = c.paused.find((m) => m.botProfileId === botProfileId && m.destGroupId === destGroupId);
    if (off) {
      if (fromNext !== null) await leaveOutUntil(db, off.id, fromNext);
      await setBridgeMappingEnabled(db, off.id, true);
      if (fromNext !== null) await settleLeftOut(db, off.id);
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
      return 'The bot is not in that group, so nothing can go into it.';
    }
    const mapping = await insertBridgeMapping(db, {
      botProfileId,
      sourceGroupId: source.groupId,
      destGroupId,
      ...NEW_PAIRING,
      startsAfter: fromNext,
    });
    if (fromNext !== null) await settleLeftOut(db, mapping);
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
