/**
 * The channels of the Channel Bridge page (CCB-S6-046, CCB-S6-049): each with its picture, its name and
 * its state, under it every group the bot is in with one switch, and everything else in closed "Details".
 *
 * The state is `channelState`, which the pages of the streams read as well. Every switch is a form and
 * "Details" is a <details>, so all of it works without a script; `assets/admin-channels.js` makes a
 * switch work at once and lets a row change by itself.
 */

import type { Queryable } from '../../db/pool.js';
import { listEmbedInstances } from '../../db/embeds.js';
import { listMembershipChanges } from '../../db/group-memberships.js';
import { captureRoomState } from '../../capture/room-service.js';
import { lastFailure, needsOperator, STATE_WORDS } from '../../capture/channel-state.js';
import {
  AT_ONCE,
  DEFAULT_INTERVAL_MINUTES,
  DEFAULT_MAX_AGE_HOURS,
  DEFAULT_MAX_REPEATS,
  DEFAULT_MESSAGE_COUNT,
  nextTurn,
} from '../../plugins/channel-bridge/cadence.js';
import { refusalText, refuseMapping } from '../../plugins/channel-bridge/loop.js';
import { listChannelPublications } from '../../plugins/channel-bridge/publication.js';
import {
  listBridgeChannels,
  listBridgeMappings,
  memberMessagesSince,
  pendingBridgePosts,
  waitingRoutes,
  type BridgeMapping,
  type BridgeMediaState,
  type BridgePostRow,
} from '../../plugins/channel-bridge/store.js';
import { postsForPairing } from '../../plugins/channel-bridge/service.js';
import { arrivesWords, rhythmWords, turnWords } from '../panel/bridge-words.js';
import { fmtNear } from '../panel/clock.js';
import type { GroupList } from '../panel/groups.js';
import { escapeHtml, html, raw, type SafeHtml } from '../html.js';
import { asks } from '../panel/ask.js';
import type { Faces } from '../panel/faces.js';
import { channelChoices, type ChannelChoice } from './embed-channels.js';
import { actionForm, factList, field, fmtDate, linkButton, row, symbolFor, tag, truncate, type Control } from './ui.js';

const ANNOUNCEMENTS = '/publishing/announcements';
/** The form the small buttons of the page belong to, which stand inside the form of a switch. */
export const STEP_FORM = 'bridge-step';

/** What became of the file that came with a post, in words. Empty when it had none. */
const MEDIA_WORDS: Record<BridgeMediaState, string> = {
  none: '',
  pending: 'with a file that is still being fetched',
  stored: 'with a file',
  failed: 'with a file that could not be fetched',
  'too-large': 'with a file over the size limit, which is left out',
  swept: 'with a file, which was deleted after the time it is kept',
};

/** One group under a channel. */
export interface GroupLine {
  groupId: number;
  /** `Cyb3rD3sk` */
  name: string;
  /** `Cyb3rD3sk (group 8)` */
  label: string;
  mapping: BridgeMapping | null;
  on: boolean;
  /** Posts that wait for this group and can be brought now. */
  waiting: number;
  /** What the row says. */
  said: string;
  /** Something is in the way: said in amber. */
  trouble: boolean;
  /** It cannot be chosen, and why. It then has no switch and stands under Details. */
  refused: string | null;
}

export interface WaitingPost {
  post: BridgePostRow;
  /** When it comes, one sentence for each group it still goes into. */
  when: string[];
  /** The groups it can be brought into now. */
  now: number[];
}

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
  const publications = listChannelPublications(db);
  const [mine, everybodys, bridged, streams, changes] = await Promise.all([
    channelChoices(db, rooms, none, () => bridgeOn, botProfileId, publications),
    channelChoices(db, rooms, none, () => true, undefined, publications),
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

export interface ChannelView {
  row: ChannelRow;
  groups: GroupLine[];
  waiting: WaitingPost[];
}

const some = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** What stands under each channel: its groups, and the posts that wait. */
export async function channelViews(
  db: Queryable,
  rows: readonly ChannelRow[],
  o: { botProfileId: number; bridgeOn: boolean; groups: GroupList; running: boolean; now?: Date },
): Promise<ChannelView[]> {
  const now = o.now ?? new Date();
  const [mappings, joining] = await Promise.all([listBridgeMappings(db, o.botProfileId), waitingRoutes(db, o.botProfileId)]);
  const channels = new Set([...o.groups.channels, ...rows.flatMap((r) => r.choice.holders.map((h) => h.groupId))]);
  const out: ChannelView[] = [];
  for (const r of rows) {
    const ids = r.choice.holders.map((h) => h.groupId);
    const own = mappings.filter((m) => ids.includes(m.sourceGroupId));
    const mappingInto = (dest: number): BridgeMapping | null =>
      own.find((m) => m.destGroupId === dest && m.sourceGroupId === r.groupId) ?? own.find((m) => m.destGroupId === dest) ?? null;
    const wished = joining.filter((w) => ids.includes(w.sourceGroupId));
    const posts = await pendingBridgePosts(db, o.botProfileId, r.groupId);
    const whenOf = new Map<number, string[]>(posts.map((p) => [p.id, []]));
    const nowInto = new Map<number, number[]>(posts.map((p) => [p.id, []]));

    // While her groups could not be read, the ones that are known from before can be switched.
    const listed = o.groups.known
      ? o.groups.current
      : o.groups.left.filter((g) => g.name !== null || own.some((m) => m.destGroupId === g.groupId));
    const missing = own.filter((m) => !listed.some((g) => g.groupId === m.destGroupId)).map((m) => m.destGroupId);
    const all = [
      ...listed.map((g) => ({ groupId: g.groupId, name: g.name ?? g.label, label: g.label, left: false })),
      ...o.groups.left
        // One nobody has a name for, and that never heard this channel, says nothing to anybody.
        .filter((g) => o.groups.known && (g.name !== null || own.some((m) => m.destGroupId === g.groupId)))
        .map((g) => ({ groupId: g.groupId, name: g.name ?? g.label, label: g.label, left: true })),
      ...missing
        .filter((id) => !o.groups.left.some((g) => o.groups.known && g.groupId === id))
        .map((id) => ({ groupId: id, name: `A group whose name was not kept (group ${String(id)})`, label: `group ${String(id)}`, left: o.groups.known })),
    ];
    const twice = new Set(listed.filter((g, i) => listed.some((x, k) => k !== i && x.name === g.name)).map((g) => g.name));

    const groups: GroupLine[] = [];
    for (const g of all) {
      const mapping = mappingInto(g.groupId);
      const wish = wished.find((w) => w.destGroupId === g.groupId) ?? null;
      const on = mapping?.enabled ?? wish?.enabled ?? false;
      const loop = refuseMapping(
        { botProfileId: o.botProfileId, sourceGroupId: r.groupId, destGroupId: g.groupId },
        mappings.filter((m) => m !== mapping),
        (id) => channels.has(id),
      );
      const refused = g.left ? 'This bot is no longer in it, so nothing can go there.' : loop === null ? null : refusalText(loop);
      const line: GroupLine = {
        groupId: g.groupId,
        name: g.name !== '' && twice.has(g.name) ? g.label : g.name,
        label: g.label,
        mapping,
        on,
        waiting: 0,
        said: '',
        trouble: false,
        refused,
      };
      if (refused !== null) {
        line.said = refused;
        groups.push(line);
        continue;
      }
      if (!on) {
        line.said = mapping === null ? 'Its posts do not go here.' : `Its posts do not go here.${mapping.lastSentAt ? ` The last one went in ${fmtNear(mapping.lastSentAt, now)}.` : ''}`;
        groups.push(line);
        continue;
      }
      if (r.choice.joined === 'connecting') {
        line.said = 'New posts go here as soon as it is connected.';
      } else if (needsOperator(r.choice.joined)) {
        line.said = 'Nothing arrives here, because the channel is not connected. Connect it again above.';
        line.trouble = true;
      } else if (!o.bridgeOn) {
        line.said = 'Nothing goes in: the Channel Bridge is off for this bot. Switch it on at the top of this page.';
        line.trouble = true;
      } else if (!o.running) {
        line.said = 'Nothing goes in while she is not running. It goes on by itself once she runs again.';
        line.trouble = true;
      } else if (mapping !== null) line.said = arrivesWords(mapping);

      if (mapping !== null) {
        const siblings = own.filter((m) => m.id !== mapping.id && m.enabled && m.sourceGroupId === mapping.sourceGroupId);
        const mine = await postsForPairing(db, mapping, siblings);
        const turn = nextTurn(mapping, now, await memberMessagesSince(db, mapping.destGroupId, mapping.lastSentAt));
        let first: string | null = null;
        for (const p of mine) {
          if (p.dismissedAt !== null) continue;
          // Said as it will be: a post that is too old by then is stopped and not brought.
          const at = turn.due || turn.at === null ? now : turn.at;
          const old = (at.getTime() - p.postedAt.getTime()) / 3_600_000 > mapping.maxAgeHours;
          const words = line.trouble
            ? line.said
            : old
              ? `not by itself: it is older than ${String(mapping.maxAgeHours)} hours then, and is stopped`
              : turnWords(turn, now);
          whenOf.get(p.id)?.push(`Into ${line.name}: ${line.trouble ? words.charAt(0).toLowerCase() + words.slice(1) : `${words}.`}`);
          if (!line.trouble) {
            line.waiting++;
            nowInto.get(p.id)?.push(g.groupId);
          }
          if (!old) first ??= words;
        }
        if (!line.trouble && line.waiting > 0) {
          line.said = `${some(line.waiting, 'post waits', 'posts wait')} for this group${first === null ? ', too old to go in by itself' : ` and ${line.waiting === 1 ? 'goes' : 'go'} in ${first}`}.`;
        }
      }
      groups.push(line);
    }
    out.push({
      row: r,
      groups,
      waiting: posts.map((post) => ({ post, when: whenOf.get(post.id) ?? [], now: nowInto.get(post.id) ?? [] })),
    });
  }
  return out;
}

export const channelRowId = (groupId: number): string => `channel-${String(groupId)}`;

interface RowContext {
  csrf: string;
  botProfileId: number;
  botName: string;
  faces: Faces;
  /** Her groups could be read, so a group that is not listed is one she is not in. */
  groupsKnown: boolean;
  /** `bot=3`, on every link that has to stay on this bot. */
  tabQuery: string | undefined;
}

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
      return html`${STATE_WORDS.unfinished}.${at ? html` It was started ${at}.` : ''} No post can arrive.`;
    case 'gone':
      return html`${STATE_WORDS.gone}. ${r.leftAt ? html`${botName} left it ${fmtDate(r.leftAt)}.` : 'When that ended was not recorded.'}
        No post can arrive.`;
    case 'unknown':
      return html`${STATE_WORDS.unknown}.`;
  }
}

/** The one line under the name. Amber when somebody has to do something. */
function headLine(v: ChannelView): { kind: 'ok' | 'warn' | 'busy' | 'quiet'; said: string } {
  const { row: r } = v;
  const last = r.lastPostAt ? `last post ${fmtNear(r.lastPostAt)}` : 'no post yet';
  switch (r.choice.joined) {
    case 'connecting':
      return { kind: 'busy', said: STATE_WORDS.connecting };
    case 'unfinished':
      return { kind: 'warn', said: `${STATE_WORDS.unfinished}. ${r.failure ?? 'Most often a SimpleX server did not answer.'}` };
    case 'gone':
      return { kind: 'warn', said: `${STATE_WORDS.gone}, so no post arrives.${r.failure ? ` ${r.failure}` : ''}` };
    case 'unknown':
      return { kind: 'quiet', said: `${STATE_WORDS.unknown}, ${last}` };
    case 'in': {
      const open = v.groups.filter((g) => g.refused === null);
      if (open.length === 0) return { kind: 'warn', said: 'Connected, but it goes nowhere: this bot is in no group.' };
      if (!open.some((g) => g.on)) return { kind: 'warn', said: 'Connected, but it goes nowhere. Switch a group on.' };
      const now = r.startedAt !== null && Date.now() - new Date(r.startedAt).getTime() < 180_000;
      return { kind: 'ok', said: `${STATE_WORDS.in}${now ? ' just now' : ''}, ${last}` };
    }
  }
}

const hidden = (fields: Record<string, string | number>): SafeHtml[] =>
  Object.entries(fields).map(([name, value]) => html`<input type="hidden" name="${name}" value="${String(value)}" />`);

function groupRow(v: ChannelView, g: GroupLine, c: RowContext): SafeHtml {
  const id = `${channelRowId(v.row.groupId)}-into-${String(g.groupId)}`;
  const face = c.faces.group([g.groupId], g.name);
  return html`<form class="gr" id="${id}" method="post" action="/bridge/switch" data-switch data-find="${v.row.choice.name} into ${g.name}" data-hint="${truncate(g.said, 200)}">
    <input type="hidden" name="_csrf" value="${c.csrf}" />
    ${hidden({ botProfileId: c.botProfileId, sourceGroupId: v.row.groupId, destGroupId: g.groupId })}
    <i class="thru" aria-hidden="true"></i>
    ${face}
    <label class="gt" for="${id}-on"
      ><b>${g.name}</b><span class="gl2${g.trouble ? ' ch-warn' : ''}" data-line>${g.said}</span></label
    >
    <span class="gn2" data-now
      >${g.mapping !== null && g.waiting > 0
        ? html`<button type="submit" class="bt b2 bt-s" form="${STEP_FORM}" formaction="/bridge/mappings/${String(g.mapping.id)}/now">Bring it now</button>`
        : ''}</span
    >
    <span class="sw"
      ><input type="checkbox" role="switch" id="${id}-on" name="on" value="on" aria-describedby="${id}" ${g.on ? raw('checked') : ''} /><span class="trk"></span
      ><span class="knb"></span
    ></span>
    <button type="submit" class="bt b2 bt-s sa-nojs">${symbolFor('Save')}Save</button>
  </form>`;
}

/** What goes and what stays when a channel is removed. */
function removal(r: ChannelRow, v: ChannelView, c: RowContext): { goes: string; stays: SafeHtml; posts: number } {
  const { choice } = r;
  const into = v.groups.filter((g) => g.on).map((g) => g.name);
  // Counted as a stream counts them; a post from before streams had rows of their own is its announcement.
  const posts = choice.posts || choice.announced;
  const goes =
    (choice.joined === 'in'
      ? `${c.botName} leaves the channel, which its owner can see.`
      : choice.joined === 'connecting'
        ? 'Connecting is given up.'
        : `${c.botName} is not in it. What the chat program still holds of it is cleared.`) +
    (into.length === 0 ? '' : ` Its posts no longer go into ${into.join(' and ')}, and posts still waiting are dropped.`);
  const stays =
    posts === 0
      ? html`It brought no post into the archive, so nothing of it stays.`
      : html`Its ${some(posts, 'post stays', 'posts stay')} in the archive${choice.published
          ? r.streams.length > 0
            ? html`, and visitors go on reading ${posts === 1 ? 'it' : 'them'} in ${r.streams.map((s) => s.name).join(', ')}`
            : ', and stays public'
          : ''}.`;
  return { goes, stays, posts };
}

function removeForm(r: ChannelRow, v: ChannelView, c: RowContext, fromStreams: boolean): SafeHtml {
  const { goes, posts } = removal(r, v, c);
  const label = fromStreams ? 'Remove with its posts' : 'Remove';
  return html`<form method="post" action="/bridge/channel/remove" class="admin-action-form">
    <input type="hidden" name="_csrf" value="${c.csrf}" />
    ${hidden({ botProfileId: c.botProfileId, groupId: r.groupId, ...(fromStreams ? { fromStreams: 'on' } : {}) })}
    <button
      type="submit"
      class="bt b3"
      aria-label="${label}: ${r.choice.name}"
      ${asks({
        ask: `Remove ${r.choice.name}? ${goes}${
          posts === 0
            ? ''
            : fromStreams
              ? ` Nobody can read its ${posts === 1 ? 'post' : 'posts'} on the website any more; in the archive nothing is deleted.`
              : ` Its ${some(posts, 'post stays', 'posts stay')} in the archive${r.choice.published ? ' and public' : ''}.`
        }`,
        yes: 'Yes, remove it',
        done: 'Removed',
        gone: '.chw',
      })}
    >
      ${fromStreams ? symbolFor('Remove') : ''}${label}
    </button>
  </form>`;
}

/** Its buttons: connecting again where that is needed, and removing. */
function buttons(r: ChannelRow, v: ChannelView, c: RowContext): SafeHtml {
  if (r.choice.joined === 'unknown') return linkButton('/home#state', 'See her state');
  const again = !needsOperator(r.choice.joined)
    ? ''
    : r.linkHeld
      ? actionForm({
          action: '/bridge/channel/connect',
          csrf: c.csrf,
          label: 'Connect again',
          tone: 'primary',
          fields: { botProfileId: c.botProfileId, groupId: r.groupId },
        })
      : // The core has lost the link: it is needed once, in the screen that takes one.
        html`<a class="bt b1" href="/abilities/channel-bridge?${c.tabQuery ? `${c.tabQuery}&` : ''}add=1" data-add="add" data-again="${r.choice.name}">${symbolFor('Connect again')}Connect again</a>`;
  return html`${again}${removeForm(r, v, c, false)}`;
}

/* ── Details ──────────────────────────────────────────────────────────────── */

/**
 * A number that may be left empty, which is how a rhythm is switched off. Built like
 * `field.number`, which cannot hold "no value".
 */
function numberOrEmpty(
  name: string,
  value: number | null,
  o: { min: number; max: number; unit?: string; def?: number; form?: string; label: string },
): Control {
  const shown = value === null ? '' : String(value);
  const def = o.def === undefined ? undefined : String(o.def);
  return {
    name,
    changed: def !== undefined && shown !== def,
    ...(def !== undefined ? { defaultText: `${def}${o.unit ? ` ${o.unit}` : ''}` } : {}),
    html: html`<span class="fw fw-num"
        ><input
          class="fd"
          type="number"
          name="${name}"
          value="${shown}"
          min="${String(o.min)}"
          max="${String(o.max)}"
          ${def !== undefined ? raw(`data-default="${escapeHtml(def)}"`) : ''}
          data-ctl="${name}"
          aria-label="${o.label}"
          ${o.form ? raw(`form="${escapeHtml(o.form)}"`) : ''} /></span
      >${o.unit ? html`<span class="un">${o.unit}</span>` : ''}`,
  };
}

/** How often its posts go into one group. Kept while the switch is off, and there again with it. */
function rhythm(g: GroupLine, m: BridgeMapping, c: RowContext): SafeHtml {
  const id = `route-${String(m.id)}`;
  const f = { form: `${id}-rhythm` };
  const atOnce = m.intervalMinutes === AT_ONCE;
  const last = numberOrEmpty('maxRepeats', m.maxRepeats, { min: 1, max: 50, unit: 'times', def: DEFAULT_MAX_REPEATS, label: `Announce one post in ${g.name} at most`, ...f });
  return html`<div class="ch-b" id="${id}">
    <h3 class="ch-bh">${c.faces.group([g.groupId], g.name, true)}<span>How its posts go into ${g.name}</span></h3>
    <p class="ch-bp">${m.enabled ? upper(rhythmWords(m)) : `Switched off. With the switch it comes back as it was: ${rhythmWords(m)}`}. Last announced: ${m.lastSentAt ? fmtDate(m.lastSentAt.toISOString()) : 'never'}.</p>
    ${row({
      label: 'When a post goes in',
      id: `${id}-when`,
      hint: 'At once: at the next look, within about a minute, and once. On a rhythm: by the clock, by how busy the group is, or both, with the numbers below.',
      control: field.select(
        'when',
        atOnce ? 'at-once' : 'rhythm',
        [
          ['at-once', 'At once'],
          ['rhythm', 'On a rhythm'],
        ],
        { def: 'at-once', ...f },
      ),
    })}
    ${row({
      label: 'Announce every',
      id: `${id}-interval`,
      hint: 'For a rhythm, by the clock. Left empty, only the number of messages decides.',
      // While it is at once the numbers a rhythm would start with stand here, ready to be used.
      control: numberOrEmpty('intervalMinutes', atOnce ? DEFAULT_INTERVAL_MINUTES : m.intervalMinutes, { min: 1, max: 10080, unit: 'minutes', def: DEFAULT_INTERVAL_MINUTES, label: `Announce in ${g.name} every`, ...f }),
    })}
    ${row({
      label: 'Or after this many messages from members',
      id: `${id}-count`,
      hint: 'For a rhythm, by how busy the group is. Left empty, messages are not counted. With both set, whichever comes first announces. One of the two must stay set.',
      control: numberOrEmpty('messageCount', atOnce ? DEFAULT_MESSAGE_COUNT : m.messageCount, { min: 1, max: 10000, unit: 'messages', def: DEFAULT_MESSAGE_COUNT, label: `Or after this many messages from members of ${g.name}`, ...f }),
    })}
    ${row({
      label: 'Leave out posts older than',
      id: `${id}-age`,
      hint: 'A post older than this never goes in, and is listed under "What was brought over" as stopped.',
      control: numberOrEmpty('maxAgeHours', m.maxAgeHours, { min: 1, max: 720, unit: 'hours', def: DEFAULT_MAX_AGE_HOURS, label: `Leave posts out of ${g.name} that are older than`, ...f }),
    })}
    ${row({
      label: 'Announce one post at most',
      id: `${id}-repeats`,
      hint: 'For a rhythm. A post is announced again at each turn until it reaches this number. Then it is finished.',
      // The form these belong to stands in the last of their rows, so that without a script it has a
      // Save of its own.
      control: {
        ...last,
        html: html`${last.html}
          <form id="${id}-rhythm" method="post" action="/bridge/mappings/${String(m.id)}/cadence" class="bk-rf" data-save>
            <input type="hidden" name="_csrf" value="${c.csrf}" />
            <button type="submit" class="bt b2 bt-s sa-nojs">${symbolFor('Save the rhythm')}Save the rhythm</button>
          </form>`,
      },
    })}
    ${forget(g, m, c)}
  </div>`;
}

/** The record of one group. A switch that is off keeps it; this takes it away. */
function forget(g: GroupLine, m: BridgeMapping, c: RowContext): SafeHtml {
  return row({
    label: `Forget ${g.name}`,
    id: `route-${String(m.id)}-forget`,
    hint: 'Switching the group off keeps this rhythm and the record of what went in. This deletes both. What was already announced in the group stays there.',
    control: actionForm({
      action: `/bridge/mappings/${String(m.id)}/delete`,
      csrf: c.csrf,
      label: 'Forget it',
      tone: 'danger',
      confirm: {
        ask: `Forget ${g.name}? New posts stay out of it from now on, and its rhythm and the record of what went in are deleted.`,
        yes: 'Yes, forget it',
        done: 'Forgotten',
      },
    }),
  });
}

function waitingList(v: ChannelView, c: RowContext): SafeHtml | '' {
  if (v.waiting.length === 0) return '';
  return html`<div class="ch-b" id="${channelRowId(v.row.groupId)}-waiting" data-waiting-list>
    <h3 class="ch-bh"><span>Posts that wait</span></h3>
    <p class="ch-bp">A post waits until its file is here. Where posts go in at once, each goes in by itself. Where they have a rhythm, several at one turn are one announcement: the newest in full with its file, up to four older ones as one line each, and the rest counted.</p>
    ${v.waiting.map(
      ({ post: p, when, now }) => html`<div class="rw" id="waiting-${String(p.id)}" data-waiting="${String(p.id)}">
        <div class="rl rl-wide">
          <span class="rn"><span>${truncate(p.text, 120)}</span></span>
          <span class="rh"
            >Posted ${fmtDate(p.postedAt.toISOString())}.${p.repeatsDone > 0
              ? ` Announced ${p.repeatsDone === 1 ? 'once' : `${String(p.repeatsDone)} times`} so far.`
              : ''}${MEDIA_WORDS[p.mediaState] ? ` It came ${MEDIA_WORDS[p.mediaState]}.` : ''}
            <span data-when>${p.dismissedAt !== null ? '' : when.length === 0 ? (v.groups.some((g) => g.on) ? 'It was left out where a group is switched on.' : 'It goes nowhere: no group is switched on.') : when.join(' ')}</span></span
          >
        </div>
        <div class="rc rc-free">
          ${p.dismissedAt !== null
            ? // The state, not a dead button (D-162): a dismissal takes effect at the next run.
              tag('dismissed, stops at the next run')
            : html`${v.groups
                .filter((g) => now.includes(g.groupId))
                .map((g) =>
                  actionForm({
                    action: `/bridge/mappings/${String(g.mapping?.id)}/now`,
                    csrf: c.csrf,
                    label: now.length > 1 ? `Now into ${g.name}` : 'Bring it now',
                    small: true,
                    fields: { postId: p.id },
                  }),
                )}
              ${actionForm({ action: `/bridge/posts/${String(p.id)}/dismiss`, csrf: c.csrf, label: 'Dismiss', small: true })}`}
        </div>
      </div>`,
    )}
  </div>`;
}

function details(v: ChannelView, c: RowContext, open: boolean): SafeHtml {
  const { row: r } = v;
  const { choice } = r;
  const id = channelRowId(r.groupId);
  const q = c.tabQuery ? `?${c.tabQuery}` : '';
  const cannot = v.groups.filter((g) => g.refused !== null);
  const { stays, posts } = removal(r, v, c);
  return html`<details class="ch-d${open ? ' on' : ''}" data-dz id="${id}-details"${open ? raw(' open') : ''}>
    <summary>Details<svg class="chv" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 8l4 4-4 4" /></svg></summary>
    <div class="dzc">
      <div>
        ${factList([
          ['State', stateSaid(r, c.botName)],
          ['Last post', r.lastPostAt ? fmtDate(r.lastPostAt.toISOString()) : 'None yet'],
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
          // The numbers the log speaks, beside the names (CCB-S5-041).
          [
            'In the chat program',
            `Group ${String(r.groupId)}${v.groups.length === 0 ? '' : `. The groups: ${v.groups.map((g) => `${g.name.replace(/ \(group \d+\)$/, '')} is ${String(g.groupId)}`).join(', ')}`}`,
          ],
          ...(choice.joined === 'in' && !r.addressed
            ? ([
                [
                  'Address',
                  'Not known yet, so a decision to publish it would not carry over if this bot leaves and joins again.',
                ],
              ] as const)
            : []),
        ])}
        ${waitingList(v, c)}
        ${v.groups.filter((g) => g.mapping !== null && g.refused === null).map((g) => rhythm(g, g.mapping as BridgeMapping, c))}
        ${cannot.length > 0
          ? html`<div class="ch-b">
              <h3 class="ch-bh"><span>Groups that cannot be chosen</span></h3>
              ${cannot.map((g) =>
                row({
                  label: g.name,
                  id: `${id}-not-${String(g.groupId)}`,
                  face: c.faces.group([g.groupId], g.name),
                  hint: `${g.refused ?? ''}${g.mapping ? ' Its posts went there before. If the bot joins the group again, the group stands above with a switch.' : ''}`,
                  ...(g.mapping === null
                    ? {}
                    : {
                        control: actionForm({
                          action: `/bridge/mappings/${String(g.mapping.id)}/delete`,
                          csrf: c.csrf,
                          label: 'Forget it',
                          tone: 'danger',
                          confirm: { ask: `Forget ${g.name}? The record of what went in is deleted.`, yes: 'Yes, forget it', done: 'Forgotten', gone: '.rw' },
                        }),
                      }),
                }),
              )}
            </div>`
          : ''}
        ${c.groupsKnown ? '' : byNumber(r, c)}
        ${posts > 0 && choice.joined !== 'unknown'
          ? row({
              label: 'Remove it and take its posts off the website',
              id: `${id}-remove-all`,
              free: true,
              hint: html`${stays} "Remove" leaves that as it is. This takes them out of every stream as well; in the archive nothing is deleted.${r.heldByAnother
                  ? ' Another bot is in this channel too. That stays as it is, and so does what it brings over.'
                  : ''}`,
              control: removeForm(r, v, c, true),
            })
          : r.heldByAnother
            ? row({ label: 'Another bot is in this channel too', id: `${id}-other`, wideText: true, hint: 'Removing it here leaves that one as it is, and what it brings over as well.' })
            : ''}
      </div>
    </div>
  </details>`;
}

/** For as long as her groups cannot be read: a group that is not among the ones known from before. */
function byNumber(r: ChannelRow, c: RowContext): SafeHtml {
  return row({
    label: 'A group that is not listed above',
    id: `${channelRowId(r.groupId)}-number`,
    hint: 'She is not running, so the groups she is in could not be read. The number is the one the chat program gives the group. One she is not in is refused as soon as that is known.',
    free: true,
    control: html`<form method="post" action="/bridge/switch" class="bk-rf">
      <input type="hidden" name="_csrf" value="${c.csrf}" />
      ${hidden({ botProfileId: c.botProfileId, sourceGroupId: r.groupId, on: 'on' })}
      ${numberOrEmpty('destGroupId', null, { min: 1, max: 2147483647, label: 'Number of the group' }).html}
      <button type="submit" class="bt b2">${symbolFor('Add')}Add this group</button>
    </form>`,
  });
}

/** One channel, and under it everything it has to do with. */
export function channelArticle(v: ChannelView, c: RowContext, open: boolean): SafeHtml {
  const { row: r } = v;
  const id = channelRowId(r.groupId);
  const line = headLine(v);
  const chosen = v.groups.filter((g) => g.refused === null);
  return html`<div class="chw" id="${id}-w" data-item><div>
    <article class="ch ch-${line.kind}" id="${id}"${line.kind === 'busy' ? raw(' data-soon') : ''} data-channel="${String(r.groupId)}" data-state="${r.choice.joined}" data-find="${r.choice.name}" data-hint="${line.said}" aria-labelledby="${id}-name">
      <div class="ch-h">
        ${c.faces.channel(r.choice.key, r.choice.name)}
        <div class="ch-t">
          <h2 class="ch-n" id="${id}-name">${r.choice.name}</h2>
          <span class="ch-s"><i aria-hidden="true"></i><span class="ch-w" data-said>${line.said}</span></span>
        </div>
      </div>
      <div class="ch-x">${buttons(r, v, c)}</div>
      <div class="go">${chosen.map((g) => groupRow(v, g, c))}</div>
      ${details(v, c, open)}
    </article>
  </div></div>`;
}
