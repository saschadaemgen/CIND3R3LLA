/**
 * Publishing, Streams and embeds (CCB-S6-035): the list of public streams, and one stream.
 *
 * A stream is an "embed instance": an id, a name, and every decision about how it looks and
 * what it shows. All of that lives HERE; a website only ever carries the frame tag. The public
 * routes under `/embed/<id>` read these settings on every request and are not this file's.
 *
 * ── ONE STREAM IS ONE FORM ───────────────────────────────────────────────────
 *
 * `POST /embeds/:id` reads the whole stream from one request, and a switch that is not sent
 * is OFF. So a stream's page is sections, by what the operator wants to do, inside ONE
 * settings form: the save bar gathers the changes of all of them and sends them together,
 * which is exactly the request the handler always took. Splitting it into a form per section
 * would have switched off everything the section that was saved does not hold.
 *
 * The steps of "Channels in this stream" (carry, make public, move) are NOT in that form: the
 * bar sends a settings form without pressing a button, so a step that lived there would never
 * arrive. They belong to a small form of their own (`STEPS_FORM`), which sends `part=step` and
 * leaves the stream's settings as they are stored.
 */

import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { AssetError, ASSET_MAX_BYTES, resolveAssetPath, storeChapterImage } from '../../media/assets.js';
import { failureText } from '../failure.js';
import { log } from '../../log.js';
import { writeAudit } from '../../db/audit.js';
import {
  createEmbedInstance,
  DEFAULT_EMBED_SETTINGS as SHIPPED,
  deleteEmbedInstance,
  getEmbedInstance,
  listEmbedInstances,
  normalizeEmbedSettings,
  PORTRAITS_MAX,
  SLIDESHOW_SECONDS,
  updateEmbedInstance,
  type EmbedInstance,
  type EmbedSettings,
} from '../../db/embeds.js';
import { ARCHIVE_TYPES, listStreamSources, selectionFilters, streamHoldings } from '../../db/public-archive.js';
import { addButton, addPage, addScreen, type Adder } from '../panel/add.js';
import { html, page, type SafeHtml } from '../html.js';
import { readFaces } from '../panel/faces.js';
import { wasAsked } from '../panel/ask.js';
import { SHARE_LABELS, SHARE_NETWORKS } from '../share.js';
import { songLevels } from '../../plugins/music/levels.js';
import { getPlayableTrack, listPlayableTracks, type Track } from '../../plugins/music/store.js';
import type { ViewContext } from '../server.js';
import {
  actionForm,
  field,
  flash,
  fmtDate,
  notice,
  pageHead,
  row,
  section,
  statusTile,
  statusTiles,
  tag,
  type Control,
  symbolFor,
} from './ui.js';
import { fmtDay } from '../panel/clock.js';
import { lastMessageDays } from '../panel/groups.js';
import { captureRoomState } from '../../capture/room-service.js';
import { FEWEST_IN_ROLE, groupSize, onlyRoom, SMALLEST_SHOWN } from '../../capture/group-size.js';
import { groupChoices, groupsSection, type GroupChoice } from './embed-groups.js';
import { channelsAtTop, sourcesFromForm, sourcesSection } from './embed-sources.js';
import {
  channelChoices,
  channelGroupIds,
  channelRowId,
  channelsSection,
  channelStep,
  channelTicks,
  moveToChannels,
  STEPS_FORM,
} from './embed-channels.js';
import { listBridgeChannels } from '../../plugins/channel-bridge/store.js';
import { listChannelPublications } from '../../plugins/channel-bridge/publication.js';
import { CHANNEL_BRIDGE_ID } from '../../plugins/channel-bridge/plugin.js';
import { listAllPluginOverrides } from '../../db/plugin-overrides.js';
import { applyPluginOverrides } from '../../plugins/scope.js';
import { isPluginEnabled } from '../../plugins/registry.js';

const LIST = '/publishing/streams';
const pageOf = (id: string): string => `${LIST}/${id}`;
const SCOPE = 'This stream';

/** Builds the ready-to-paste host-page snippet for an instance. */
export function embedSnippet(publicOrigin: string, instanceId: string): string {
  const src = `${publicOrigin}/embed/${instanceId}`;
  return [
    // allow="fullscreen" (allowlist defaults to the frame's own origin) + the legacy
    // boolean grants the cross-origin embed the fullscreen the inline video player
    // needs (CCB-S2-008); without it the Permissions-Policy default 'self' blocks it.
    `<iframe src="${src}" style="width:100%;border:0" title="Archive" allow="fullscreen" allowfullscreen></iframe>`,
    `<script>addEventListener("message",e=>{if(e.origin==="${publicOrigin}"&&e.data&&e.data.cinderellaEmbedHeight)for(const f of document.querySelectorAll("iframe"))if(f.contentWindow===e.source)f.style.height=e.data.cinderellaEmbedHeight+"px"})</script>`,
  ].join('\n');
}

/** Reads the flat embed-settings form fields into EmbedSettings (checkbox-safe). */
function settingsFromForm(body: Record<string, unknown>): EmbedSettings {
  const s = (k: string): unknown => body[k];
  return normalizeEmbedSettings({
    theme: {
      mode: s('mode'),
      colorAccent: s('colorAccent'),
      colorBackground: s('colorBackground'),
      colorText: s('colorText'),
    },
    layout: s('layout'),
    look: s('look'),
    timeZone: s('timeZone'),
    seamless: s('seamless') === 'on',
    listenAlong: s('listenAlong') === 'on',
    slideshow: {
      enabled: s('show_enabled') === 'on',
      seconds: s('show_seconds'),
      trackId: s('show_track'),
    },
    memberPictures: s('memberPictures') === 'on',
    showReactions: s('showReactions') === 'on',
    groupSize: {
      show: s('size_show') === 'on',
      roles: s('size_roles') === 'on',
      // Its switch cannot be pressed while the number itself is off; what is on by default stays on.
      bots: s('size_show') === 'on' ? s('size_bots') === 'on' : undefined,
    },
    // One checkbox per group, each carrying every record id of that group. Several ticked
    // arrive as an array, one as a string, none at all as nothing, which means every group.
    groupIds: [s('groups')]
      .flat()
      .flatMap((v) => (typeof v === 'string' ? v.split(',') : [])),
    // Unchecked checkboxes are absent from form posts — absent means FALSE here,
    // so pass explicit booleans instead of letting defaults kick in.
    filters: {
      byType: s('f_byType') === 'on',
      byTime: s('f_byTime') === 'on',
      search: s('f_search') === 'on',
      byRating: s('f_byRating') === 'on',
    },
    media: {
      text: s('m_text') === 'on',
      image: s('m_image') === 'on',
      video: s('m_video') === 'on',
      voice: s('m_voice') === 'on',
      file: s('m_file') === 'on',
      link: s('m_link') === 'on',
    },
    player: { showDownload: s('p_showDownload') === 'on' },
    share: {
      enabled: s('sh_enabled') === 'on',
      networks: SHARE_NETWORKS.filter((n) => s(`sh_net_${n}`) === 'on'),
      alwaysVisible: s('sh_always') === 'on',
    },
    attribution: {
      enabled: s('attr_enabled') === 'on',
      label: s('attr_label'),
      url: s('attr_url'),
    },
    seo: {
      titleTemplate: s('seo_titleTemplate'),
      description: s('seo_description'),
      keywords: s('seo_keywords'),
      robots: s('seo_robots'),
      canonicalBase: s('seo_canonicalBase'),
      og: {
        siteName: s('seo_og_siteName'),
        locale: s('seo_og_locale'),
        type: s('seo_og_type'),
        imageUrl: s('seo_og_imageUrl'),
        autoImage: s('seo_og_autoImage') === 'on',
        twitterSite: s('seo_og_twitterSite'),
      },
      org: {
        name: s('seo_org_name'),
        url: s('seo_org_url'),
        logoUrl: s('seo_org_logoUrl'),
        sameAs: s('seo_org_sameAs'),
      },
      jsonld: {
        website: s('seo_jsonld_website') === 'on',
        organization: s('seo_jsonld_organization') === 'on',
        itemList: s('seo_jsonld_itemList') === 'on',
        postings: s('seo_jsonld_postings') === 'on',
        postingType: s('seo_jsonld_postingType'),
        media: s('seo_jsonld_media') === 'on',
      },
      feed: { enabled: s('seo_feed_enabled') === 'on' },
    },
  });
}

/* ── controls this page needs and the shared parts do not have ─────────── */

/** A colour: the browser's own picker, square. */
function colour(name: string, label: string, value: string, shipped: string): Control {
  return {
    name,
    changed: value !== shipped,
    defaultText: shipped,
    // The button is a script's (assets/admin-streams.js): it fills the field with the shipped
    // colour, which the save bar then counts as a change. Without a script it is not shown, and
    // the row names the shipped code.
    html: html`<input
        class="st-colour"
        type="color"
        name="${name}"
        value="${value}"
        data-default="${shipped}"
        aria-label="${label}"
        data-ctl="${name}"
      /><button type="button" class="tb st-default${value !== shipped ? ' on' : ''}" data-use-default="${name}">
        Use the default
      </button>`,
  };
}

/** One line of text, as long as the handler keeps. */
const line = (name: string, value: string, shipped: string, placeholder = ''): Control =>
  field.text(name, value, { def: shipped, maxlength: 500, ...(placeholder ? { placeholder } : {}) });

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** The Save a section of the one form gets when no script runs: it saves the whole page. */
const saveHere = html`<div class="sa sa-nojs"><button type="submit" class="bt b1">${symbolFor('Save the page')}Save the page</button></div>`;

/* ── whether a stream is in use ────────────────────────────────────────── */

/** A stream nobody opened for longer than this is called not in use. */
const IN_USE_DAYS = 30;

/** A moment as its day, for a list: no time of day. */
const dayOf = (iso: string | null): string => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? fmtDay(d) : 'an unknown day';
};

/** Whole days from one YYYY-MM-DD to another. */
const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * The database's own "today". The day of a visit is written by the database
 * (`CURRENT_DATE`), so "today" and "yesterday" are counted from its calendar and not from
 * this process's clock, which may stand in another time zone.
 */
async function databaseToday(ctx: ViewContext): Promise<string> {
  const r = await ctx.db.query<{ d: string }>("SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS d");
  return r.rows[0]?.d ?? new Date().toISOString().slice(0, 10);
}

interface Use {
  /** "Last opened yesterday", or that it was not opened since the day that began to be kept. */
  said: string;
  label: 'In use' | 'Not in use' | 'Too early to say if used';
}

/**
 * What the one day the panel keeps per stream says (migration 097): the last day somebody
 * opened it. No count, and nothing about who.
 */
function useOf(i: Pick<EmbedInstance, 'lastVisitedOn' | 'visitsSince'>, today: string): Use {
  if (i.lastVisitedOn !== null) {
    const ago = daysBetween(i.lastVisitedOn, today);
    return {
      said: ago <= 0 ? 'Last opened today' : ago === 1 ? 'Last opened yesterday' : `Last opened on ${i.lastVisitedOn}`,
      label: ago <= IN_USE_DAYS ? 'In use' : 'Not in use',
    };
  }
  return {
    said: `Not opened since ${i.visitsSince}, when this began to be recorded`,
    label: daysBetween(i.visitsSince, today) > IN_USE_DAYS ? 'Not in use' : 'Too early to say if used',
  };
}

const useTag = (u: Use): SafeHtml => tag(u.label, u.label === 'In use' ? 'on' : u.label === 'Not in use' ? 'off' : 'plain');

/* ── what a stream holds right now ─────────────────────────────────────── */

/** What a stream is asked for to be counted, of all its posts or of one channel's in it. */
const countOf = (s: EmbedSettings, channel?: string): Parameters<typeof streamHoldings>[1][number] => ({
  kinds: ARCHIVE_TYPES.filter((t) => s.media[t]),
  filters: { ...selectionFilters(s), ...(channel === undefined ? {} : { channels: [channel] }) },
});

/* ── the sections of one stream ────────────────────────────────────────── */

/** The sections of a stream's page, by their ids, in the order they stand: its contents list. */
const CONTENTS: readonly (readonly [string, string])[] = [
  ['look', 'How it looks'],
  ['groups', 'Groups'],
  ['channels', 'Channels'],
  ['sources', 'Choosing groups and channels'],
  ['kinds', 'Kinds of posts'],
  ['visitors', 'What visitors can do'],
  ['members', 'Number of members'],
  ['slideshow', 'Slideshow'],
  ['search-engines', 'Search engines'],
  ['link-preview', 'When a link is shared'],
  ['website', 'Put it on a website'],
  ['portraits', 'Other pictures of her'],
  ['remove', 'Remove'],
];

let knownZones: Promise<string[]> | null = null;
/** The time zones this server and its database both know. The database reads them from its files, so it is asked once. */
function zones(ctx: ViewContext): Promise<string[]> {
  knownZones ??= ctx.db.query<{ name: string }>('SELECT name FROM pg_timezone_names').then(({ rows }) => {
    const known = new Set(rows.map((r) => r.name));
    return ['UTC', ...Intl.supportedValuesOf('timeZone').filter((z) => z !== 'UTC' && known.has(z))];
  });
  knownZones.catch(() => {
    knownZones = null;
  });
  return knownZones;
}

function lookSection(instance: EmbedInstance, timeZones: readonly string[]): SafeHtml {
  const s = instance.settings;
  const talk = s.look === 'conversation';
  const arrangements = [
    ['list', 'A list, one post under the other'],
    ['grid', 'A grid of tiles'],
  ] as [string, string][];
  return section({
    title: 'How it looks',
    id: 'look',
    scope: SCOPE,
    purpose:
      'The name, the colours and the arrangement of this stream, on its own page and inside a website. A change shows the next time the stream is loaded.',
    rows: [
      row({
        label: 'Name',
        hint: "The title of the stream's public page, and what it is called in this panel.",
        control: field.text('name', instance.name, { required: true, maxlength: 80 }),
      }),
      row({
        label: 'Light or dark',
        hint: "What the stream's own page starts in. A visitor can switch it there.",
        control: field.select(
          'mode',
          s.theme.mode,
          [
            ['auto', "As the visitor's device is set"],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ],
          { def: SHIPPED.theme.mode },
        ),
      }),
      row({
        label: 'How the posts look',
        hint: html`Rows, or a conversation: bubbles, a member's on the left and hers on the right, with the days
          between them and her latest exchange large at the top. It holds for the stream's own page, inside a website
          and in the short form.${talk
            ? ''
            : html` <a href="/embed/${instance.id}?look=new" target="_blank" rel="noopener">Look at the conversation</a>
                first: visitors keep the rows until you choose it here.`}`,
        control: field.select(
          'look',
          s.look,
          [
            ['rows', 'Rows'],
            ['conversation', 'A conversation'],
          ],
          { def: SHIPPED.look },
        ),
      }),
      row({
        label: 'Arrangement',
        id: 's-layout',
        hint: "How the rows are laid out on the stream's own page.",
        ...(talk
          ? {
              blocked: 'A conversation has one arrangement. Choose "Rows" above first.',
              // What is stored goes along, so that saving the page does not forget it.
              control: html`<input type="hidden" name="layout" value="${s.layout}" /><span class="rh"
                  >${arrangements.find(([v]) => v === s.layout)?.[1] ?? ''}</span
                >`,
            }
          : { control: field.select('layout', s.layout, arrangements, { def: SHIPPED.layout }) }),
      }),
      row({
        label: 'Time zone',
        hint: 'Where the days of this stream begin and end, and what time stands beside a post. The conversation uses it: its midnight, its bars of days and its times. The rows give the time in UTC.',
        control: field.select('timeZone', s.timeZone, [...new Set([...timeZones, s.timeZone])].map((z) => [z, z.replaceAll('_', ' ')] as [string, string]), { def: SHIPPED.timeZone }),
      }),
      row({
        label: 'Accent colour',
        hint: 'Links, buttons and highlights. A colour of your own replaces the built-in one in light and in dark alike.',
        control: colour('colorAccent', 'Accent colour', s.theme.colorAccent, SHIPPED.theme.colorAccent),
      }),
      row({
        label: 'Background colour',
        hint: 'What is behind the posts. Left at the default, the stream keeps its built-in backgrounds for light and dark.',
        control: colour('colorBackground', 'Background colour', s.theme.colorBackground, SHIPPED.theme.colorBackground),
      }),
      row({
        label: 'Text colour',
        hint: 'What is written. Left at the default, the stream keeps its built-in text colours for light and dark.',
        control: colour('colorText', 'Text colour', s.theme.colorText, SHIPPED.theme.colorText),
      }),
      row({
        label: 'Part of the website',
        hint: 'Inside a frame on a website the stream then blends into the page around it: it has no title, intro or light and dark switch of its own, shows the posts on the background colour, and grows with its content. Opened at its own address it is still the complete page. "Light or dark" and the arrangement do not apply inside the frame.',
        control: field.toggle('seamless', s.seamless, { def: SHIPPED.seamless }),
      }),
      row({
        label: "Members' profile pictures",
        hint: `Shows the picture of a member who agreed to it beside their posts: in the conversation everywhere, in the rows where the stream is part of a website.${
          s.seamless || talk ? '' : ' It shows nowhere right now, because "Part of the website" is off.'
        }`,
        control: field.toggle('memberPictures', s.memberPictures, { def: SHIPPED.memberPictures }),
      }),
      row({
        label: 'Say what she is on her own messages',
        hint: `Puts a label after her name on her own messages, on the stream's own page. The label and where it leads are under Advanced.`,
        control: field.toggle('attr_enabled', s.attribution.enabled, { def: SHIPPED.attribution.enabled }),
      }),
    ],
    advanced: [
      row({
        label: 'Label after her name',
        hint: 'Up to 60 characters. Empty: nothing is shown after her name.',
        control: field.text('attr_label', s.attribution.label, {
          def: SHIPPED.attribution.label,
          maxlength: 60,
          placeholder: SHIPPED.attribution.label,
        }),
      }),
      row({
        label: 'Where the label leads',
        hint: 'An https address, opened in a new tab; her name and the label together are the link. Empty: the label without a link. If you run your own copy of her, point this at your own project.',
        control: line('attr_url', s.attribution.url, SHIPPED.attribution.url, 'https://'),
      }),
    ],
  });
}

function kindsSection(s: EmbedSettings): SafeHtml {
  const kind = (name: keyof EmbedSettings['media'], label: string, hint: string): SafeHtml =>
    row({ label, hint, control: field.toggle(`m_${name}`, s.media[name], { def: SHIPPED.media[name], on: 'Shown', off: 'Left out' }) });
  return section({
    title: 'Kinds of posts',
    id: 'kinds',
    scope: SCOPE,
    purpose:
      "Which kinds of published posts this stream shows. A kind that is left out is not in the stream, and its files are not handed out through this stream's address either.",
    rows: [
      kind('text', 'Text', 'Messages that are words only. A song she played is a text post too.'),
      kind('image', 'Pictures', 'Photos and animated pictures, and the cover of a song.'),
      kind('video', 'Videos', 'Video files members sent.'),
      kind('voice', 'Voice messages', 'Recorded voice messages, and the sound of a song she played.'),
      kind('file', 'Files', 'Documents and other files.'),
      kind('link', 'Links', 'Messages that are a link.'),
    ],
  });
}

function visitorsSection(s: EmbedSettings): SafeHtml {
  return section({
    title: 'What visitors can do',
    id: 'visitors',
    scope: SCOPE,
    purpose: 'The controls a visitor of this stream is offered: filters, the search, reactions and rating, sharing, downloading and listening along.',
    rows: [
      row({
        label: 'Filter by kind',
        hint: 'Visitors can narrow the stream to one kind of post.',
        control: field.toggle('f_byType', s.filters.byType, { def: SHIPPED.filters.byType }),
      }),
      row({
        label: 'Filter by time',
        hint: 'Visitors can narrow the stream to a span of days. In the conversation this is also the bar for each day, with its number of posts.',
        control: field.toggle('f_byTime', s.filters.byTime, { def: SHIPPED.filters.byTime }),
      }),
      row({
        label: 'Search',
        hint: 'Visitors can search the published posts of this stream for words.',
        control: field.toggle('f_search', s.filters.search, { def: SHIPPED.filters.search }),
      }),
      row({
        label: 'Show reactions',
        hint: 'Reactions of members who opted in, as numbers without names. Reactions of everybody else are neither counted nor stored for the stream.',
        control: field.toggle('showReactions', s.showReactions, { def: SHIPPED.showReactions }),
      }),
      row({
        label: 'Sort by rating',
        hint: `Visitors can choose between the newest posts and the best rated ones. The rating is counted from the reactions under a post, so it is offered only while "Show reactions" is on.${
          s.showReactions ? '' : ' It is not offered right now.'
        }`,
        control: field.toggle('f_byRating', s.filters.byRating, { def: SHIPPED.filters.byRating }),
      }),
      row({
        label: 'Share bar',
        hint: 'At every post: links to share it, and one to copy its address. In the conversation a round button beside the bubble opens them. Every target is a plain link that is opened on a press, with no outside script and no tracking. Which targets are offered is under Advanced.',
        control: field.toggle('sh_enabled', s.share.enabled, { def: SHIPPED.share.enabled }),
      }),
      row({
        label: 'Download button',
        hint: "Offers visitors a download beside a video or a file. Off, the video and audio players' own download control is switched off too.",
        control: field.toggle('p_showDownload', s.player.showDownload, { def: SHIPPED.player.showDownload }),
      }),
      row({
        label: 'Listen along',
        hint: `In the rows visitors get a "Listen along" switch above the stream. In the conversation "Listen too" stands beside the song while she plays one, and a visitor joins it there. It is off when a page loads; once pressed, the songs she plays after that start by themselves. It is not offered in the short form for a home page.${
          s.media.voice ? '' : ' Right now her songs have no sound in this stream, because "Voice messages" is left out under Kinds of posts.'
        }`,
        control: field.toggle('listenAlong', s.listenAlong, { def: SHIPPED.listenAlong }),
      }),
    ],
    advanced: [
      row({
        label: 'Share bar always visible',
        hint: 'Otherwise it appears when the pointer is over a post. On a touch screen it is always visible in the rows, and comes with a tap on a bubble in the conversation, where this holds for the report button too.',
        control: field.toggle('sh_always', s.share.alwaysVisible, { def: SHIPPED.share.alwaysVisible }),
      }),
      ...SHARE_NETWORKS.map((n) =>
        row({
          label: `Share to ${SHARE_LABELS[n]}`,
          hint: `Offers ${SHARE_LABELS[n]} in the share bar. Copying the address is always offered.`,
          control: field.toggle(`sh_net_${n}`, s.share.networks.includes(n), {
            def: SHIPPED.share.networks.includes(n),
            on: 'Offered',
            off: 'Not offered',
          }),
        }),
      ),
    ],
  });
}

/** The three switches, and what they would show at this moment. */
async function membersSection(s: EmbedSettings): Promise<SafeHtml> {
  const room = onlyRoom(s.groupIds, captureRoomState().rooms);
  const size = room ? await groupSize(s.groupIds).catch(() => 'unknown' as const) : null;
  const now = !room
    ? s.groupIds.length === 0
      ? 'This stream shows every group, so there is no one size to show. Choose a single group under "Groups in this stream" first.'
      : 'This works for a stream of exactly one group that a bot is in. Check "Groups in this stream".'
    : size === 'unknown'
      ? `The size of "${room.displayName}" cannot be read right now. It is asked again in a moment.`
      : size === null
        ? `No bot is a member of "${room.displayName}" at the moment, or it is a channel, so nothing is shown.`
        : `"${room.displayName}" has ${plural(size.members, 'member', 'members')} now, with ${plural(size.administrators, 'administrator', 'administrators')}, ${plural(size.moderators, 'moderator', 'moderators')} and ${plural(size.bots, 'bot', 'bots')}.`;
  return section({
    title: 'Number of members',
    id: 'members',
    scope: SCOPE,
    purpose:
      "The size of the stream's group, above the stream, for every visitor. It changes with the group. Numbers only, counted as the SimpleX app counts: everybody except who left or was removed, CIND3R3LLA included.",
    rows: [
      row({ label: 'What would be shown now', id: 'members-now', hint: now }),
      row({
        label: 'Show the number of members',
        hint: `A group of fewer than ${String(SMALLEST_SHOWN)} is not shown at all, so that no number stands for one person.`,
        control: field.toggle('size_show', s.groupSize.show, { def: SHIPPED.groupSize.show }),
      }),
      row({
        label: 'Show administrators and moderators',
        hint: `Beside the number of members, and only while that is shown. Owners count as administrators. A role is shown only when at least ${String(FEWEST_IN_ROLE)} hold it.`,
        ...(s.groupSize.show ? {} : { blocked: 'Can be switched on only while "Show the number of members" is on.' }),
        control: field.toggle('size_roles', s.groupSize.roles, {
          def: SHIPPED.groupSize.roles,
          needs: { name: 'size_show', met: s.groupSize.show },
        }),
      }),
      row({
        label: 'Show the number of bots',
        hint: 'Last in the line: she, your other bots in the group, and every member SimpleX marks as a bot, each once. Shown from one on. The conversation says it; the rows do not.',
        ...(s.groupSize.show ? {} : { blocked: 'Can be switched on only while "Show the number of members" is on.' }),
        control: field.toggle('size_bots', s.groupSize.bots, {
          def: SHIPPED.groupSize.bots,
          needs: { name: 'size_show', met: s.groupSize.show },
        }),
      }),
    ],
  });
}

/** Only songs that may be played publicly are offered (CCB-S6-027). */
function slideshowSection(show: EmbedSettings['slideshow'], songs: readonly Track[]): SafeHtml {
  const gone = show.trackId !== null && !songs.some((t) => t.id === show.trackId);
  const music = html`<a href="/abilities/music">Abilities, Music</a>`;
  return section({
    title: 'Slideshow',
    id: 'slideshow',
    scope: SCOPE,
    purpose:
      "A slideshow of the stream's pictures, which a visitor starts above the stream or from an open picture. Videos do not take part.",
    rows: [
      row({
        label: 'Offer the slideshow',
        hint: 'Visitors get a button for it above the stream and in an open picture.',
        control: field.toggle('show_enabled', show.enabled, { def: SHIPPED.slideshow.enabled }),
      }),
      row({
        label: 'Song',
        hint: html`Plays to every visitor while the slideshow runs, starting at 60 percent of full volume; the
          visitor can change it. On offer are the tracks released for a public slideshow and the music in a playlist
          of a bot. Add, rename or release a track under ${music}.`,
        ...(gone
          ? {
              warn: html`The chosen song is no longer released for the slideshow, or it was removed. The slideshow
                runs silent until you choose another one or release it again under ${music}.`,
            }
          : {}),
        control: field.select(
          'show_track',
          show.trackId === null ? '' : String(show.trackId),
          [
            ['', 'None, the slideshow is silent'],
            ...(gone ? ([[String(show.trackId), 'The chosen song is no longer released']] as [string, string][]) : []),
            ...songs.map((t) => [String(t.id), t.artist ? `${t.title} - ${t.artist}` : t.title] as [string, string]),
          ],
          { def: '', defText: 'none' },
        ),
      }),
    ],
    advanced: [
      row({
        label: 'Time per picture',
        hint: `How long one picture stays. Between ${String(SLIDESHOW_SECONDS.min)} and ${String(SLIDESHOW_SECONDS.max)} seconds.`,
        control: field.number('show_seconds', show.seconds, {
          def: SHIPPED.slideshow.seconds,
          min: SLIDESHOW_SECONDS.min,
          max: SLIDESHOW_SECONDS.max,
          step: 1,
          unit: 'seconds',
          required: true,
        }),
      }),
    ],
  });
}

function searchEnginesSection(instance: EmbedInstance): SafeHtml {
  const seo = instance.settings.seo;
  const d = SHIPPED.seo;
  const data = (name: Exclude<keyof typeof seo.jsonld, 'postingType'>, label: string, hint: string): SafeHtml =>
    row({
      label,
      hint,
      control: field.toggle(`seo_jsonld_${name}`, seo.jsonld[name], { def: d.jsonld[name] }),
    });
  return section({
    title: 'Search engines',
    id: 'search-engines',
    scope: SCOPE,
    purpose: 'What search engines are told about this stream. Only published posts are ever described to them.',
    rows: [
      row({
        label: 'What search engines may do',
        hint: 'The instruction on every page of the stream. "index, follow" lets them list it and follow its links; "noindex, nofollow" keeps it out of their results.',
        control: field.text('seo_robots', seo.robots, { def: d.robots, maxlength: 500, placeholder: d.robots }),
      }),
      row({
        label: 'Description',
        hint: 'The short text under the title in a search result. Empty: a general one is used.',
        control: field.area('seo_description', seo.description, { def: d.description, rows: 2, maxlength: 500 }),
      }),
      row({
        label: 'News feed',
        hint: html`Offers the newest posts of the stream as a feed for feed readers (RSS), at
          <code>/embed/${instance.id}/feed.xml</code>.`,
        control: field.toggle('seo_feed_enabled', seo.feed.enabled, { def: d.feed.enabled }),
      }),
    ],
    advanced: [
      row({
        label: 'Title of the page',
        hint: html`<code>{instance}</code> stands for the stream's name, <code>{section}</code> for what a visitor
          searched or filtered by.`,
        control: field.text('seo_titleTemplate', seo.titleTemplate, {
          def: d.titleTemplate,
          maxlength: 500,
          placeholder: d.titleTemplate,
        }),
      }),
      row({
        label: 'Keywords',
        hint: 'Separated by commas. Empty: none are given.',
        control: line('seo_keywords', seo.keywords, d.keywords),
      }),
      row({
        label: 'Address search engines should keep',
        hint: 'If the stream is reached under an address of your own, the beginning of that address (https). Empty: the address of this server.',
        control: line('seo_canonicalBase', seo.canonicalBase, d.canonicalBase, 'https://'),
      }),
      data('website', 'Describe the stream as a website with a search', 'A description search engines can read (structured data of the kinds WebSite and SearchAction).'),
      data('organization', 'Describe who runs it', 'Structured data of the kind Organization, from the four "Who runs it" fields below.'),
      data('itemList', 'Describe the list of posts', 'Structured data of the kinds ItemList and BreadcrumbList.'),
      data('postings', 'Describe every post', 'One structured entry per post, of the kind chosen in the next row.'),
      row({
        label: 'What a post is described as',
        hint: 'The kind of entry search engines are given for each post.',
        control: field.select(
          'seo_jsonld_postingType',
          seo.jsonld.postingType,
          [
            ['DiscussionForumPosting', 'A forum post (DiscussionForumPosting)'],
            ['Article', 'An article (Article)'],
            ['SocialMediaPosting', 'A social media post (SocialMediaPosting)'],
          ],
          { def: d.jsonld.postingType },
        ),
      }),
      data('media', 'Describe pictures and videos', 'Adds the picture or the video of a post to its entry (ImageObject, VideoObject).'),
      row({
        label: 'Who runs it: name',
        hint: 'The name of the person or organisation behind the stream.',
        control: line('seo_org_name', seo.org.name, d.org.name),
      }),
      row({
        label: 'Who runs it: address',
        hint: 'Their website (https). Empty: the address of this server.',
        control: line('seo_org_url', seo.org.url, d.org.url, 'https://'),
      }),
      row({
        label: 'Who runs it: logo',
        hint: 'The https address of a picture. Empty: none is named.',
        control: line('seo_org_logoUrl', seo.org.logoUrl, d.org.logoUrl, 'https://'),
      }),
      row({
        label: 'Who runs it: profiles elsewhere',
        hint: 'Addresses of their profiles on other sites, one per line.',
        control: field.area('seo_org_sameAs', seo.org.sameAs, { def: d.org.sameAs, rows: 2 }),
      }),
    ],
  });
}

function linkPreviewSection(seo: EmbedSettings['seo']): SafeHtml {
  const d = SHIPPED.seo.og;
  return section({
    title: 'When a link to it is shared',
    id: 'link-preview',
    scope: SCOPE,
    purpose: "The name and the picture a messenger or a social network shows when somebody shares the stream's address. The title and the text are the ones under Search engines.",
    rows: [
      row({
        label: 'Name of the site',
        hint: 'Shown beside the title in a preview.',
        control: line('seo_og_siteName', seo.og.siteName, d.siteName),
      }),
      row({
        label: 'Picture',
        hint: 'The https address of a picture of yours. Empty: the one made automatically if that is on, otherwise the newest published picture of the stream.',
        control: line('seo_og_imageUrl', seo.og.imageUrl, d.imageUrl, 'https://'),
      }),
      row({
        label: 'Make a picture automatically',
        hint: "A plain picture with the stream's name, the name of the site and the accent colour.",
        control: field.toggle('seo_og_autoImage', seo.og.autoImage, { def: d.autoImage }),
      }),
    ],
    advanced: [
      row({
        label: 'Language of the preview',
        hint: 'Two letters for the language and two for the country, as in "en_US".',
        control: line('seo_og_locale', seo.og.locale, d.locale, d.locale),
      }),
      row({
        label: 'Kind of page',
        hint: 'What the preview is told the page is. "website" fits a stream.',
        control: line('seo_og_type', seo.og.type, d.type, d.type),
      }),
      row({
        label: 'Account on X',
        hint: 'Named as the publisher in a preview on X, as in "@name". Empty: none.',
        control: line('seo_og_twitterSite', seo.og.twitterSite, d.twitterSite),
      }),
    ],
  });
}

function websiteSection(instance: EmbedInstance, origin: string): SafeHtml {
  const address = `${origin}/embed/${instance.id}`;
  const s = instance.settings;
  return section({
    title: 'Put it on a website',
    id: 'website',
    scope: SCOPE,
    purpose:
      'Paste the snippet into any page. Everything else stays decided on this page: the website only carries the frame, and the second line keeps the frame as tall as the stream.',
    rows: [
      row({
        label: 'Snippet',
        id: 'website-snippet',
        hint: 'Copy all of it. It names this stream by its address and holds no setting.',
        control: {
          wide: true,
          changed: false,
          html: html`<textarea class="fd st-snippet" readonly rows="7" spellcheck="false" aria-label="Snippet for a website">
${embedSnippet(origin, instance.id)}</textarea
          >`,
        },
      }),
      row({
        label: 'Its own address',
        id: 'website-address',
        hint: html`<a href="${address}" target="_blank" rel="noopener noreferrer">${address}</a>. Opened directly, it is the
          complete page with its title and its filters.`,
      }),
      row({
        label: 'Short form for a home page',
        id: 'website-teaser',
        hint: html`Add <code>?view=teaser</code> to the address in the snippet: the newest posts, without the
          filters. In the conversation it is the six newest, whole and standing still; a new one slides in at the top. ${s.seamless
            ? ''
            : 'It needs "Part of the website" under How it looks, which is off; until then that address shows the ordinary page.'}`,
      }),
      row({
        label: 'Announcements alone',
        id: 'website-announcements',
        hint: html`<code>${address}/channels</code> shows what was announced from channels in the groups of this
          stream, without the members' messages. It can be put in a frame in the same way.`,
      }),
    ],
  });
}

function removeSection(instance: EmbedInstance, csrf: string): SafeHtml {
  return section({
    title: 'Remove this stream',
    id: 'remove',
    scope: SCOPE,
    purpose:
      'Deletes this stream and its settings. No message, no file and no consent is touched. A website that shows this stream shows nothing afterwards.',
    rows: [
      row({
        label: instance.name,
        id: 'remove-stream',
        hint: 'The stream and its settings.',
        control: actionForm({
          action: `/embeds/${instance.id}/delete`,
          csrf,
          label: 'Delete this stream',
          tone: 'danger',
          confirm: {
            ask: `Delete "${instance.name}"? Websites that use this stream show nothing afterwards. No message is touched.`,
            yes: 'Yes, delete it',
            done: 'Deleted',
          },
        }),
      }),
    ],
  });
}

/* ── other pictures of her (CCB-S6-053) ────────────────────────────────── */

const portraitsAdder = (instance: EmbedInstance, csrf: string): Adder => ({
  id: 'add-portrait',
  label: 'Add a picture of her',
  page: 'publishing:streams',
  at: pageOf(instance.id),
  lead: 'A picture that now and then stands in her portrait for a moment. It is stored as a JPEG of up to 1280 pixels, without the data the file carried.',
  action: `/embeds/${instance.id}/portraits`,
  csrf,
  save: 'Add this picture',
  form: html`<form method="post" action="/embeds/${instance.id}/portraits" data-add-form data-done="Added" data-image-upload data-max-bytes="${String(ASSET_MAX_BYTES)}" data-upload-ready=" is ready. It is stored as a JPEG.">
    <input type="hidden" name="_csrf" value="${csrf}" />
    <input type="hidden" name="imageData" value="" />
    ${row({
      label: 'Picture',
      id: 'add-portrait-file',
      hint: `A square one sits best in the round frame. Up to ${String(ASSET_MAX_BYTES / 1024 / 1024)} MB.`,
      control: html`<span class="fw"><input class="fd" type="file" accept="image/*" aria-label="A picture of her" /></span>
        <span class="rh" style="flex-basis:100%" data-image-upload-status aria-live="polite">Choose a picture first.</span>
        <span class="rh ab-nojs" style="flex-basis:100%">Adding a picture needs JavaScript in this browser.</span>`,
      free: true,
    })}
    <div class="errw"><p class="err" role="alert" data-add-error></p></div>
    <div class="do"><button type="submit" class="bt b1 solid">Add this picture</button><button type="button" class="bt b2" data-add-close>Cancel</button></div>
  </form>`,
});

function portraitsSection(instance: EmbedInstance, csrf: string): SafeHtml {
  const names = instance.settings.portraits;
  const talk = instance.settings.look === 'conversation';
  return section({
    title: 'Other pictures of her',
    id: 'portraits',
    scope: SCOPE,
    purpose: `Now and then her portrait at the top of the conversation tears, and one of these stands there for a moment. Up to ${String(PORTRAITS_MAX)}; without any she only tears.${talk ? '' : ' Only the conversation shows them, and visitors have the rows: look at it with "Look at the conversation" above.'}`,
    rows: [
      ...names.map((name, i) =>
        row({
          label: `Picture ${String(i + 1)}`,
          id: `portrait-${name.slice(9, 25)}`,
          hint: 'It stands in her portrait for about a third of a second.',
          control: html`<img class="st-portrait" src="/embeds/${instance.id}/portraits/${name}" alt="Picture ${String(i + 1)} of her" width="72" height="72" loading="lazy" />${actionForm({
            action: `/embeds/${instance.id}/portraits/remove`,
            csrf,
            label: 'Remove',
            fields: { name },
            tone: 'danger',
            small: true,
            confirm: { ask: 'Remove this picture from the stream? Its file goes with its last use.', yes: 'Yes, remove it', done: 'Removed' },
          })}`,
        }),
      ),
      names.length < PORTRAITS_MAX
        ? row({
            label: names.length === 0 ? 'None yet' : 'One more',
            id: 'portrait-more',
            hint: `${String(names.length)} of ${String(PORTRAITS_MAX)} are there.`,
            control: addButton(portraitsAdder(instance, csrf)),
          })
        : row({
            label: 'All four are there',
            id: 'portrait-more',
            hint: 'Remove one to add another.',
            control: html`<span class="rh">${String(PORTRAITS_MAX)} of ${String(PORTRAITS_MAX)}</span>`,
          }),
    ],
  });
}

export function registerEmbeds(app: FastifyInstance, ctx: ViewContext): void {
  /** Every group the page knows: those a bot is in, and those the stream shows posts of. */
  const groupsOf = async (s: EmbedSettings, days?: ReadonlyMap<number, string>): Promise<{ stored: GroupChoice[]; named: GroupChoice[] }> => {
    const { rooms, decisions } = captureRoomState();
    const channels = channelGroupIds(rooms, await listBridgeChannels(ctx.db));
    // The name a group had when a bot last joined it, for a stored id no bot holds now.
    const names = await ctx.db.query<{ id: string | number; name: string }>(
      'SELECT group_id AS id, group_name AS name FROM cinderella_bot_group_memberships ORDER BY at',
    );
    const last = new Map(names.rows.map((r) => [Number(r.id), r.name]));
    const of = (ids: readonly number[]): GroupChoice[] => groupChoices(rooms, decisions, channels, ids, last, days);
    const shown = s.groupIds.length > 0 ? s.groupIds : (await listStreamSources(ctx.db, ARCHIVE_TYPES, s)).groups;
    return { stored: of(s.groupIds), named: of(shown) };
  };

  /* ── the list ────────────────────────────────────────────────────────── */

  app.get<{ Querystring: { saved?: string; ok?: string; error?: string; add?: string } }>(LIST, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const { rooms, decisions } = captureRoomState();
    const [instances, bridged, names, publications, faces, today] = await Promise.all([
      listEmbedInstances(ctx.db),
      listBridgeChannels(ctx.db),
      ctx.db.query<{ id: string | number; name: string }>(
        'SELECT group_id AS id, group_name AS name FROM cinderella_bot_group_memberships ORDER BY at',
      ),
      listChannelPublications(ctx.db),
      readFaces(ctx.db),
      databaseToday(ctx),
    ]);
    const channels = channelGroupIds(rooms, bridged);
    const lastKnown = new Map(names.rows.map((r) => [Number(r.id), r.name]));
    const announcementsShown = ctx.archive.get().categories.bridge;

    /** Which groups and channels a stream shows, in one sentence. */
    const shows = (s: EmbedSettings): string => {
      const groups =
        s.groupIds.length === 0
          ? 'every group'
          : groupChoices(rooms, decisions, channels, s.groupIds, lastKnown)
              .filter((c) => c.ticked)
              .map((c) => (c.state === 'missing' ? `${c.name} (no longer on any bot)` : c.name))
              .join(', ') || 'no group';
      const chosen = s.channelIds.map(
        (id) => publications.find((p) => p.publicId === id)?.channelName ?? 'a channel that is no longer known',
      );
      const fromChannels =
        chosen.length > 0
          ? `the ${chosen.length === 1 ? 'channel' : 'channels'} ${chosen.join(', ')}`
          : s.groupIds.length === 0 && announcementsShown
            ? 'the announcements of every public channel'
            : 'no channel';
      return `Shows ${groups}, and ${fromChannels}.`;
    };

    /** The pictures of what was chosen for it. A stream of every group names none. */
    const pictures = (s: EmbedSettings): SafeHtml[] => [
      ...(s.groupIds.length === 0 ? [] : groupChoices(rooms, decisions, channels, s.groupIds, lastKnown))
        .filter((c) => c.ticked)
        .map((c) => faces.group(c.ids, c.name, true)),
      ...s.channelIds.flatMap((id) => {
        const p = publications.find((x) => x.publicId === id);
        return p ? [faces.channel(p.channelKey, p.channelName || '?', true)] : [];
      }),
    ];

    const adder: Adder = {
      id: 'new',
      label: 'Add a stream',
      lead: 'It has an address of its own at once and shows every group, with the shipped look, until you choose otherwise under its settings. It never shows more than what members agreed to publish.',
      page: 'publishing:streams',
      at: LIST,
      action: '/embeds',
      csrf,
      save: 'Add this stream',
      rows: [
        row({
          label: 'Name',
          id: 'new-name',
          hint: "The title of the stream's public page, and what it is called in this panel. It can be changed later.",
          control: field.text('name', '', { required: true, maxlength: 80 }),
        }),
      ],
    };
    if (req.query.add !== undefined) {
      reply.type('text/html');
      return page({ title: adder.label, active: 'publishing:streams', csrfToken: csrf, body: addPage(adder, req.query.error) });
    }

    const holdings = await streamHoldings(ctx.db, instances.map((i) => countOf(i.settings)));
    const rows: SafeHtml[] = [];
    for (const [n, i] of instances.entries()) {
      const h = holdings[n] ?? { posts: 0, newest: null };
      const use = useOf(i, today);
      const untouched = new Date(i.createdAt).getTime() === new Date(i.updatedAt).getTime();
      rows.push(
        row({
          label: i.name,
          id: `stream-${i.id}`,
          free: true,
          // Three lines: what it shows, whether anybody opens it, what is in it.
          hint: html`<span class="st-l"><span class="wf wf-many">${pictures(i.settings)}<span>${shows(i.settings)}</span></span></span>
            <span class="st-l">${use.said}.</span>
            <span class="st-l"
              >${h.posts > 0
                ? `${plural(h.posts, 'published post', 'published posts')}, the newest from ${dayOf(h.newest)}.`
                : 'Nothing published is in it.'}
              Created ${dayOf(i.createdAt)}${untouched ? '.' : `, last changed ${dayOf(i.updatedAt)}.`}</span
            >`,
          control: html`<span class="st-end"
            >${useTag(use)}
            <a class="tb" href="/embed/${i.id}" target="_blank" rel="noopener">See it</a>
            <a class="bt b2" href="${pageOf(i.id)}" data-index="${i.name}">Settings</a></span
          >`,
        }),
      );
    }

    const list = section({
      title: 'Streams',
      id: 'streams',
      scope: 'All streams',
      purpose:
        `Every public stream: what it shows, when somebody last opened it, and what is in it. "See it" opens the stream as a visitor gets it; "Settings" is its page here. For each stream the last day it was opened is kept and nothing else, no count and nothing about the visitor. Search engines do not count; opening it yourself does. A stream nobody opened for more than ${String(IN_USE_DAYS)} days is called not in use.`,
      rows:
        rows.length > 0
          ? rows
          : [row({ label: 'No stream yet', id: 'streams-none', hint: 'Add the first one at the top right.' })],
    });

    reply.type('text/html');
    return page({
      title: 'Streams and embeds',
      active: 'publishing:streams',
      csrfToken: csrf,
      body: html`${pageHead('publishing:streams', {
        purpose:
          'The public streams. Open one for its look, what it shows, what visitors can do, search engines, and the snippet for a website.',
        add: addButton(adder),
      })}${flash(req.query)}${list}${addScreen(adder)}`,
    });
  });

  app.post('/embeds', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = typeof body['name'] === 'string' ? body['name'].trim().slice(0, 80) : '';
    if (!name) return reply.redirect(`${LIST}?add=1&error=${encodeURIComponent('A stream needs a name.')}`);
    const instance = await createEmbedInstance(ctx.db, name);
    await writeAudit(
      ctx.db,
      req.session?.username ?? 'unknown',
      'embed.create',
      `embed:${instance.id}`,
      {
        name,
      },
    );
    // Back to the list, where it is seen among the others with the way to its settings.
    return reply.redirect(`${LIST}?ok=${encodeURIComponent('Added. It shows every group until you choose otherwise under Settings.')}#stream-${instance.id}`);
  });

  /* ── one stream ──────────────────────────────────────────────────────── */

  app.get<{ Params: { id: string }; Querystring: { saved?: string; problem?: string; done?: string; add?: string } }>(
    `${LIST}/:id`,
    async (req, reply) => {
      const instance = await getEmbedInstance(ctx.db, req.params.id);
      if (!instance) return reply.code(404).send({ error: 'embed instance not found' });
      const csrf = req.session?.csrfToken ?? '';
      const s = instance.settings;
      const origin = ctx.adminCfg.publicOrigin;
      // Adding without a script is a page of its own (`?add=1`).
      if (req.query.add !== undefined) {
        const adder = portraitsAdder(instance, csrf);
        reply.type('text/html');
        return page({ title: adder.label, active: 'publishing:streams', csrfToken: csrf, body: addPage(adder, req.query.problem) });
      }
      const { rooms } = captureRoomState();
      // Beside each other: what the page needs does not depend on one another (CCB-S6-059).
      const grouped = lastMessageDays(ctx.db).then(async (days) => ({ days, ...(await groupsOf(s, days)) }));
      const [{ days, stored: choices, named }, faces, overrides, all, songs, counted, today, timeZones, members] = await Promise.all([
        grouped,
        readFaces(ctx.db),
        // The stored switches and not the running cache: after a start it is empty, and answers "off".
        listAllPluginOverrides(ctx.db),
        listEmbedInstances(ctx.db),
        listPlayableTracks(ctx.db),
        // Counted as a visitor would find them: the stream, and each channel in it for the lines at the top.
        streamHoldings(ctx.db, [countOf(s), ...s.channelIds.map((id) => countOf(s, id))]),
        databaseToday(ctx),
        zones(ctx),
        membersSection(s),
      ]);
      const bridgeOnFor = (bot: number): boolean =>
        isPluginEnabled(
          applyPluginOverrides(ctx.plugins.getStates(), overrides.filter((o) => o.botProfileId === bot)),
          CHANNEL_BRIDGE_ID,
        );
      const channelList = await channelChoices(ctx.db, rooms, s, bridgeOnFor);
      const openStreams = all
        .filter((i) => i.id !== instance.id && i.settings.groupIds.length === 0 && i.settings.channelIds.length === 0)
        .map((i) => i.name);

      const h = counted[0] ?? { posts: 0, newest: null };
      const postsOf = new Map(s.channelIds.map((id, n) => [id, counted[n + 1]?.posts ?? 0]));
      const use = useOf(instance, today);
      // The step that was just pressed, as the redirect names it. Only its shape is trusted.
      const done = /^(carry|carry-next|publish|resume|resume-next|move):[\w:.-]{1,80}$/.test(req.query.done ?? '') ? req.query.done : undefined;

      const said = req.query.problem
        ? notice('warn', 'That step was not done', req.query.problem.slice(0, 500))
        : done
          ? notice('ok', 'Done', 'What is true now is said right below, and beside the channel under Channels in this stream.')
          : req.query.saved
            ? notice('ok', 'Saved', 'Every website that shows this stream gets it the next time the stream is loaded.')
            : '';

      const tiles = statusTiles([
        statusTile('Published posts in it now', String(h.posts), h.posts > 0 ? 'As its public page counts them' : 'A visitor sees an empty stream'),
        statusTile('Newest post', h.newest ? fmtDate(h.newest) : 'None', 'When the newest post in it was sent'),
        statusTile('Last changed', fmtDate(instance.updatedAt), `Created ${fmtDate(instance.createdAt)}`),
        statusTile(
          'Last opened by somebody',
          instance.lastVisitedOn === null
            ? 'Not yet'
            : use.said.replace(/^Last opened (on )?/, '').replace(/^./, (c) => c.toUpperCase()),
          instance.lastVisitedOn === null
            ? `${use.label}: not since ${instance.visitsSince}, when this began to be recorded`
            : `${use.label}. One day is kept, no count`,
        ),
      ]);

      // The way to each section: the page is long, and somebody who came for one thing jumps to it.
      const contents = html`<nav class="cb st-toc" aria-label="On this page">
        ${CONTENTS.map(([id, title]) => html`<a class="jl" href="#${id}">${title}</a>`)}
      </nav>`;

      // ONE settings form around every section that holds a setting (see the head of this file).
      const settings = html`<form class="bleed" method="post" action="/embeds/${instance.id}" data-save>
        <input type="hidden" name="_csrf" value="${csrf}" />
        ${lookSection(instance, timeZones)}${saveHere}
        ${groupsSection(instance.id, choices, s.groupIds, rooms.length > 0, faces)}${saveHere}
        ${channelsSection({
          faces,
          choices: channelList,
          rooms,
          days,
          settings: s,
          announcementsShown: ctx.archive.get().categories.bridge,
          openStreams,
          ...(done ? { done } : {}),
        })}${saveHere}
        ${sourcesSection(s, named, channelList, faces)}${saveHere}
        ${kindsSection(s)}${saveHere}
        ${visitorsSection(s)}${saveHere}
        ${members}${saveHere}
        ${slideshowSection(s.slideshow, songs)}${saveHere}
        ${searchEnginesSection(instance)}${saveHere}
        ${linkPreviewSection(s.seo)}${saveHere}
      </form>`;

      // The steps of "Channels in this stream". After the settings form in the page, and
      // empty but for what says that this is a step and not the settings.
      const steps = html`<form class="bleed" method="post" action="/embeds/${instance.id}" id="${STEPS_FORM}" hidden>
        <input type="hidden" name="_csrf" value="${csrf}" />
        <input type="hidden" name="part" value="step" />
      </form>`;

      const body = html`${pageHead('publishing:streams', {
        title: instance.name,
        back: { href: LIST, label: 'Streams and embeds' },
        purpose: html`One public stream: how it looks, what it shows, what visitors can do, search engines, and the
          snippet for a website.
          <a href="/embed/${instance.id}" target="_blank" rel="noopener">See it</a> as a visitor gets it, in a new tab:
          a change shows there once it is saved.`,
      })}${said}${channelsAtTop(s, channelList, rooms, postsOf)}${tiles}${contents}${settings}${websiteSection(instance, origin)}${steps}${portraitsSection(instance, csrf)}${removeSection(instance, csrf)}${addScreen(portraitsAdder(instance, csrf))}`;

      reply.type('text/html');
      return page({
        title: instance.name,
        active: 'publishing:streams',
        csrfToken: csrf,
        head: html`<script src="/assets/admin-streams.js" defer></script><script src="/assets/admin-image-upload.js" defer></script>`,
        body,
      });
    },
  );

  app.post<{ Params: { id: string } }>('/embeds/:id', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance) return reply.code(404).send({ error: 'embed instance not found' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    // A step of its own form carries no settings: the stream stays as it is stored, and only
    // the step is done. Without `part` the request is the whole stream, as it always was.
    const stepOnly = body['part'] === 'step';
    const name = stepOnly
      ? instance.name
      : typeof body['name'] === 'string' && body['name'].trim().length > 0
        ? body['name'].trim().slice(0, 80)
        : instance.name;
    const { rooms } = captureRoomState();
    const actor = req.session?.username ?? 'unknown';
    let settings = instance.settings;
    if (!stepOnly) {
      settings = normalizeEmbedSettings({
        ...settingsFromForm(body),
        // Added and removed by their own steps: saving the stream leaves them as they are.
        portraits: instance.settings.portraits,
        channelIds: await channelTicks(ctx.db, rooms, [body['channels']].flat()),
      });
      // The names as the page showed them, which was the stream as it is stored.
      settings = normalizeEmbedSettings({
        ...settings,
        sources: sourcesFromForm(
          body,
          instance.settings.sources,
          (await groupsOf(instance.settings)).named,
          (await listChannelPublications(ctx.db)).map((p) => ({ publicId: p.publicId, name: p.channelName })),
        ),
      });
    }
    // From the top of the page it says so, and which group to carry into: `carry:<id>@<bot>:<group>@top`.
    const [step = '', ...more] = typeof body['step'] === 'string' ? body['step'].split('@') : [];
    const fromTop = more.at(-1) === 'top';
    let problem: string | null = null;
    let moved = false;
    if (step.startsWith('move:')) {
      const result = await moveToChannels(ctx.db, rooms, settings, step.slice('move:'.length));
      if ('refused' in result) problem = result.refused;
      else {
        moved = result.settings !== settings;
        settings = result.settings;
      }
    }
    // A step that changes nothing about the stream writes nothing about the stream.
    if (!stepOnly || moved) {
      await updateEmbedInstance(ctx.db, instance.id, name, settings);
      await writeAudit(ctx.db, actor, 'embed.update', `embed:${instance.id}`, {
        name,
        settings,
      });
    }
    if (!stepOnly) {
      // Measured when it is chosen, so the first visitor does not wait for it (CCB-S6-030).
      const song = settings.slideshow.trackId === null ? null : await getPlayableTrack(ctx.db, settings.slideshow.trackId);
      if (song) void songLevels(ctx.db, ctx.cfg.musicRoot, song);
    }
    if (step !== '' && !step.startsWith('move:')) {
      const into = fromTop && more.length > 1 ? more[0] : body[`into:${step.slice(step.indexOf(':') + 1)}`];
      problem = await channelStep(ctx.db, rooms, { ...instance, name, settings }, step, into, actor);
    }
    if (problem !== null) {
      return reply.redirect(`${pageOf(instance.id)}?problem=${encodeURIComponent(problem)}${fromTop ? '' : '#channels'}`);
    }
    if (step === '') return reply.redirect(`${pageOf(instance.id)}?saved=1`);
    // Back to the channel the step was pressed on, which then says what is true now.
    const at = step.startsWith('move:') ? 'channels' : channelRowId(step.slice(step.indexOf(':') + 1));
    return reply.redirect(`${pageOf(instance.id)}?saved=1&done=${encodeURIComponent(step)}${fromTop ? '' : `#${at}`}`);
  });

  app.post<{ Params: { id: string } }>(
    '/embeds/:id/portraits',
    // Base64 takes a third more room than the file. Set on this route only.
    { bodyLimit: Math.ceil(ASSET_MAX_BYTES * 1.4) + 4096 },
    async (req, reply) => {
      const instance = await getEmbedInstance(ctx.db, req.params.id);
      if (!instance) return reply.code(404).send({ error: 'embed instance not found' });
      const back = (why: string) => reply.redirect(`${pageOf(instance.id)}?problem=${encodeURIComponent(why)}#portraits`);
      const encoded = ((req.body ?? {}) as Record<string, unknown>)['imageData'];
      if (typeof encoded !== 'string' || encoded === '') return back('No file arrived. Choose one and try again.');
      if (instance.settings.portraits.length >= PORTRAITS_MAX) return back(`There are ${String(PORTRAITS_MAX)} already. Remove one first.`);
      try {
        const stored = await storeChapterImage(ctx.cfg.assetRoot, Buffer.from(encoded, 'base64'), 'portrait');
        const settings = normalizeEmbedSettings({ ...instance.settings, portraits: [...instance.settings.portraits, stored.relativePath] });
        await updateEmbedInstance(ctx.db, instance.id, instance.name, settings);
        await writeAudit(ctx.db, req.session?.username ?? 'unknown', 'embed.portrait.add', `embed:${instance.id}`, { file: stored.relativePath });
        return reply.redirect(`${pageOf(instance.id)}?saved=1#portraits`);
      } catch (err) {
        if (!(err instanceof AssetError)) log.error(`A picture of her could not be stored: ${err instanceof Error ? err.message : String(err)}`);
        return back(failureText('adding a picture of her', err));
      }
    },
  );

  app.post<{ Params: { id: string } }>('/embeds/:id/portraits/remove', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance) return reply.code(404).send({ error: 'embed instance not found' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = typeof body['name'] === 'string' ? body['name'] : '';
    if (!wasAsked(body)) {
      return reply.redirect(`${pageOf(instance.id)}?problem=${encodeURIComponent('Nothing was removed: the question before it was not answered.')}#portraits`);
    }
    if (instance.settings.portraits.includes(name)) {
      const settings = normalizeEmbedSettings({ ...instance.settings, portraits: instance.settings.portraits.filter((p) => p !== name) });
      await updateEmbedInstance(ctx.db, instance.id, instance.name, settings);
      // The file goes with its last use, at the next clean-up (`removeUnusedAssets`).
      await writeAudit(ctx.db, req.session?.username ?? 'unknown', 'embed.portrait.remove', `embed:${instance.id}`, { file: name });
    }
    return reply.redirect(`${pageOf(instance.id)}?saved=1#portraits`);
  });

  /** A picture of her for the panel: only one this stream names, never a path from outside. */
  app.get<{ Params: { id: string; name: string } }>('/embeds/:id/portraits/:name', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance?.settings.portraits.includes(req.params.name)) return reply.code(404).send('No such picture.');
    try {
      return await reply.type('image/jpeg').send(await readFile(resolveAssetPath(ctx.cfg.assetRoot, req.params.name)));
    } catch (err) {
      log.warn(`A picture of her could not be read: ${err instanceof Error ? err.message : String(err)}`);
      return reply.code(404).send('That picture could not be read.');
    }
  });

  app.post<{ Params: { id: string } }>('/embeds/:id/delete', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance) return reply.code(404).send({ error: 'embed instance not found' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!wasAsked(body)) {
      return reply.redirect(`${pageOf(instance.id)}?problem=${encodeURIComponent('Nothing was deleted: the question before it was not answered.')}`);
    }
    await deleteEmbedInstance(ctx.db, instance.id);
    await writeAudit(
      ctx.db,
      req.session?.username ?? 'unknown',
      'embed.delete',
      `embed:${instance.id}`,
      {
        name: instance.name,
      },
    );
    return reply.redirect(LIST);
  });
}
