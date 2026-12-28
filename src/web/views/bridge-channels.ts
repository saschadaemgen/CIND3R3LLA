/**
 * "Channels of this bot" (CCB-S6-046, D-311): one row for each channel, whose state is said in
 * words, and which opens to what is known of it and what can be done with it.
 *
 * The state is `channelState`, which the pages of the streams read as well. A row is a <details>, so
 * all of it works without a script.
 */

import type { Queryable } from '../../db/pool.js';
import { listEmbedInstances } from '../../db/embeds.js';
import { listMembershipChanges } from '../../db/group-memberships.js';
import { captureRoomState } from '../../capture/room-service.js';
import { lastFailure, needsOperator, STATE_WORDS } from '../../capture/channel-state.js';
import { listBridgeChannels } from '../../plugins/channel-bridge/store.js';
import { rhythmWords } from '../panel/bridge-words.js';
import { html, raw, type SafeHtml } from '../html.js';
import { asks } from '../panel/ask.js';
import type { Faces } from '../panel/faces.js';
import { channelChoices, type ChannelChoice } from './embed-channels.js';
import { actionForm, factList, field, fmtDate, linkButton, row, symbolFor } from './ui.js';

const ANNOUNCEMENTS = '/publishing/announcements';
const MAPPINGS = '/abilities/channel-bridge/mappings';

export interface ChannelRow {
  choice: ChannelChoice;
  /** The record the row speaks of: the one she is in through, or the newest. */
  groupId: number;
  lastPostAt: Date | null;
  /** Whether its address is known. Without it a decision about it does not survive joining again. */
  addressed: boolean;
  startedAt: string | null;
  leftAt: string | null;
  linkHeld: boolean;
  failure: string | null;
  streams: { id: string; name: string }[];
  heldByAnother: boolean;
}

/** Every channel one bot holds a record of, in whatever state. */
export async function channelRowsOf(
  db: Queryable,
  botProfileId: number,
  bridgeOn: boolean,
  announcementsShown: boolean,
): Promise<ChannelRow[]> {
  const { rooms } = captureRoomState();
  const none = { groupIds: [], channelIds: [] };
  const [mine, everybodys, bridged, streams, changes] = await Promise.all([
    channelChoices(db, rooms, none, () => bridgeOn, botProfileId),
    channelChoices(db, rooms, none, () => true),
    listBridgeChannels(db, botProfileId),
    listEmbedInstances(db),
    listMembershipChanges(db, 500),
  ]);
  const records = rooms.flatMap((r) => r.records).filter((r) => r.botProfileId === botProfileId);
  return mine.map((choice) => {
    const ids = choice.holders.map((h) => h.groupId);
    const here = records.filter((r) => ids.includes(r.groupId)).sort((a, b) => b.groupId - a.groupId);
    const main = here.find((r) => r.current) ?? here.find((r) => r.active) ?? here[0];
    const known = bridged.filter((c) => ids.includes(c.sourceGroupId));
    const posts = known.map((c) => c.lastPostAt?.getTime() ?? 0);
    const last = Math.max(0, ...posts);
    const left = changes.find((c) => c.botProfileId === botProfileId && ids.includes(c.groupId) && c.change === 'left');
    return {
      choice,
      groupId: main?.groupId ?? Math.max(...ids),
      lastPostAt: last > 0 ? new Date(last) : null,
      addressed: known.some((c) => c.link !== null) || here.some((r) => Boolean(r.link)),
      startedAt: main?.startedAt ?? null,
      leftAt: left ? new Date(left.at).toISOString() : null,
      linkHeld: main?.linkHeld === true,
      failure: lastFailure(here),
      streams: streams
        .filter((s) =>
          choice.publicId !== null && s.settings.channelIds.length > 0
            ? s.settings.channelIds.includes(choice.publicId)
            : choice.published && announcementsShown && s.settings.groupIds.length === 0 && s.settings.channelIds.length === 0,
        )
        .map((s) => ({ id: s.id, name: s.name })),
      heldByAnother: everybodys.some((c) => c.key === choice.key && c.holders.some((h) => h.botProfileId !== botProfileId)),
    };
  });
}

export const channelRowId = (groupId: number): string => `channel-${String(groupId)}`;

interface RowContext {
  csrf: string;
  botProfileId: number;
  botName: string;
  /** `Cyb3rD3sk (group 8)` */
  groupName: (groupId: number) => string;
  faces: Faces;
  /** `bot=3`, on every link that has to stay on this bot. */
  tabQuery: string | undefined;
}

const some = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** The state with its day, and for one that needs him what it means. */
function stateSaid(r: ChannelRow, botName: string): SafeHtml {
  const at = r.startedAt === null ? null : fmtDate(r.startedAt);
  switch (r.choice.joined) {
    case 'in':
      return html`${STATE_WORDS.in}${at ? html`, since ${at}` : ''}`;
    case 'connecting':
      return html`${STATE_WORDS.connecting}. This changes by itself when it is done, or says what went wrong after three
        minutes at the latest.<noscript> Load the page again to see it.</noscript>`;
    case 'unfinished':
      return html`${STATE_WORDS.unfinished}.${at ? html` It was started ${at}.` : ''} No post can arrive.
        ${r.failure ?? 'What stopped it is no longer known here. Most often a SimpleX server did not answer.'}`;
    case 'gone':
      return html`${STATE_WORDS.gone}. ${r.leftAt ? html`${botName} left it ${fmtDate(r.leftAt)}.` : 'When that ended was not recorded.'}
        No post can arrive. ${r.failure ?? ''}`;
    case 'unknown':
      return html`${STATE_WORDS.unknown}.`;
  }
}

function again(r: ChannelRow, c: RowContext): SafeHtml | '' {
  if (!needsOperator(r.choice.joined)) return '';
  const fields = { botProfileId: String(c.botProfileId), groupId: String(r.groupId) };
  if (r.linkHeld) {
    return html`<div class="ch-act">
      <p>The chat program still holds the link, so nothing has to be pasted.</p>
      ${actionForm({ action: '/bridge/channel/connect', csrf: c.csrf, label: 'Connect again', tone: 'primary', fields })}
    </div>`;
  }
  return html`<form class="ch-act" method="post" action="/bridge/connect">
    <input type="hidden" name="_csrf" value="${c.csrf}" />
    <input type="hidden" name="botProfileId" value="${fields.botProfileId}" />
    <p>The chat program holds no link of this channel any more, so its link is needed once.</p>
    ${field.text('link', '', { placeholder: 'Paste the link of the channel', label: `Link of ${r.choice.name}`, required: true, id: `link-${String(r.groupId)}` }).html}
    <button type="submit" class="bt b1">${symbolFor('Connect again')}Connect again</button>
  </form>`;
}

/** Removing it: what goes and what stays stands in the row, and the button asks before it does it. */
function remove(r: ChannelRow, c: RowContext): SafeHtml {
  const { choice } = r;
  const pairs = [...choice.carried, ...choice.paused];
  // Counted as a stream counts them; a post from before streams had rows of their own is its announcement.
  const posts = choice.posts || choice.announced;
  const goes =
    choice.joined === 'in'
      ? `${c.botName} leaves the channel, which its owner can see.`
      : choice.joined === 'connecting'
        ? 'Connecting is given up.'
        : `${c.botName} is not in it. What the chat program still holds of it is cleared.`;
  const pairing =
    pairs.length === 0
      ? ''
      : ` It is no longer brought into ${pairs.map((m) => c.groupName(m.destGroupId)).join(' and ')}, and posts still waiting are dropped.`;
  const stays =
    posts === 0
      ? 'It brought no post into the archive, so nothing of it stays.'
      : html`Its ${some(posts, 'post stays', 'posts stay')} in the archive${choice.published
          ? r.streams.length > 0
            ? html`, and visitors go on reading ${posts === 1 ? 'it' : 'them'} in ${r.streams.map((s) => s.name).join(', ')}`
            : ', and stays public'
          : ''}, unless you say otherwise here.`;
  return row({
    label: 'Remove this channel',
    id: `remove-${String(r.groupId)}`,
    free: true,
    hint: html`<b>What goes:</b> ${goes}${pairing}<br /><b>What stays:</b> ${stays}${r.heldByAnother
        ? ' Another bot is in this channel too. That stays as it is, and so does what it brings over.'
        : ''}
      To follow the channel again later you need its link.`,
    control: html`<form class="ch-rm" method="post" action="/bridge/channel/remove">
      <input type="hidden" name="_csrf" value="${c.csrf}" />
      <input type="hidden" name="botProfileId" value="${String(c.botProfileId)}" />
      <input type="hidden" name="groupId" value="${String(r.groupId)}" />
      ${posts > 0
        ? html`<label class="ch-also"
            ><input type="checkbox" name="fromStreams" value="on" /><span
              >Also take its ${posts === 1 ? 'post' : 'posts'} out of the streams. Nobody can read
              ${posts === 1 ? 'it' : 'them'} on the website any more; in the archive nothing is deleted.</span
            ></label
          >`
        : ''}
      <button
        type="submit"
        class="bt b3"
        ${asks({
          ask: `Remove ${choice.name}? ${goes}${pairing}${posts > 0 ? ` Its ${some(posts, 'post stays', 'posts stay')} in the archive.` : ''}`,
          yes: 'Yes, remove it',
          done: 'Removed',
          gone: 'details.chn',
        })}
      >
        ${symbolFor('Remove')}Remove this channel
      </button>
    </form>`,
  });
}

export function channelRow(r: ChannelRow, c: RowContext, open: boolean): SafeHtml {
  const { choice } = r;
  const id = channelRowId(r.groupId);
  const q = c.tabQuery ? `?${c.tabQuery}` : '';
  const amber = needsOperator(choice.joined);
  const words = STATE_WORDS[choice.joined];
  const last = r.lastPostAt ? html`last post ${fmtDate(r.lastPostAt.toISOString())}` : 'no post yet';
  const pairs = [...choice.carried, ...choice.paused];
  return html`<details class="chn${open ? ' on' : ''}" data-dz id="${id}" data-channel="${String(r.groupId)}" data-state="${choice.joined}"${open ? raw(' open') : ''}>
    <summary class="rw pic" id="${id}-row" data-find="${choice.name}" data-hint="${words}">
      <span class="rl rl-wide">
        ${c.faces.channel(choice.key, choice.name)}
        <span class="rn">${amber ? html`<span class="dot" aria-hidden="true"></span>` : ''}<span>${choice.name}</span></span>
        <span class="rh"><span class="${amber ? 'ch-warn' : choice.joined === 'connecting' ? 'ch-busy' : ''}">${words}</span>, ${last}</span>
      </span>
      <svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg>
    </summary>
    <div class="dzc">
      <div>
        ${factList([
          ['State', stateSaid(r, c.botName)],
          ['Last post', r.lastPostAt ? fmtDate(r.lastPostAt.toISOString()) : 'None yet'],
          [
            'Brought into',
            html`${pairs.length === 0
              ? `No group${choice.joined === 'in' ? ', so its posts are announced nowhere' : ''}.`
              : pairs.map(
                  (m) => html`${c.groupName(m.destGroupId)}, ${m.enabled ? rhythmWords(m) : 'switched off'}. `,
                )}
              <a href="${MAPPINGS}${q}">Which channel goes where</a>`,
          ],
          [
            'Public',
            html`${choice.published
              ? `Yes${choice.anonymised ? ', without its name' : ''}. Visitors can read what was announced.`
              : 'No. No visitor sees its posts.'}
              <a href="${ANNOUNCEMENTS}${q}">Announcements block</a>`,
          ],
          [
            'Stands in',
            r.streams.length === 0
              ? html`No stream. <a href="/publishing/streams">Streams and embeds</a>`
              : html`${r.streams.map(
                  (s, i) => html`${i > 0 ? ', ' : ''}<a href="/publishing/streams/${s.id}#channels">${s.name}</a>`,
                )}${choice.published ? '' : ', and shows nothing there while it is not public'}`,
          ],
          ['In the chat program', `Group ${String(r.groupId)}`],
          ...(choice.joined === 'in' && !r.addressed
            ? ([
                [
                  'Address',
                  'Not known yet, so a decision to publish it would not carry over if this bot leaves and joins again.',
                ],
              ] as const)
            : []),
        ])}
        <div class="ch-acts">
          ${choice.joined === 'unknown'
            ? html`<p>It can be connected or removed once she is running.</p>
                ${linkButton('/home#state', 'See her state')}`
            : html`${again(r, c)}`}
        </div>
        ${choice.joined === 'unknown' ? '' : remove(r, c)}
      </div>
    </div>
  </details>`;
}
