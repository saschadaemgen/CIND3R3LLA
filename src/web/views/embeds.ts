/**
 * Embed instances (A4): the widget-config admin UI + copy-paste snippet
 * generator. All design/theme/filter decisions live HERE, centrally — the host
 * page only ever carries the dumb iframe tag. The public /embed/<instance-id>
 * route and the widget rendering itself are a later season.
 */

import type { FastifyInstance } from 'fastify';
import { writeAudit } from '../../db/audit.js';
import {
  createEmbedInstance,
  deleteEmbedInstance,
  getEmbedInstance,
  listEmbedInstances,
  normalizeEmbedSettings,
  SLIDESHOW_SECONDS,
  updateEmbedInstance,
  type EmbedSettings,
} from '../../db/embeds.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import { SHARE_LABELS, SHARE_NETWORKS } from '../share.js';
import { songLevels } from '../../plugins/music/levels.js';
import { getPlayableTrack, listPlayableTracks, type Track } from '../../plugins/music/store.js';
import type { ViewContext } from '../server.js';
import { badge, card, fmtDate, pageHeader } from './ui.js';
import { captureRoomState } from '../../capture/room-service.js';
import { FEWEST_IN_ROLE, groupSize, onlyRoom, SMALLEST_SHOWN } from '../../capture/group-size.js';
import { groupChoices, groupsCard } from './embed-groups.js';
import {
  channelChoices,
  channelGroupIds,
  channelsCard,
  channelStep,
  channelTicks,
  moveToChannels,
} from './embed-channels.js';
import { listBridgeChannels } from '../../plugins/channel-bridge/store.js';
import { CHANNEL_BRIDGE_ID } from '../../plugins/channel-bridge/plugin.js';
import { listAllPluginOverrides } from '../../db/plugin-overrides.js';
import { applyPluginOverrides } from '../../plugins/scope.js';
import { isPluginEnabled } from '../../plugins/registry.js';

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
    seamless: s('seamless') === 'on',
    listenAlong: s('listenAlong') === 'on',
    slideshow: {
      enabled: s('show_enabled') === 'on',
      seconds: s('show_seconds'),
      trackId: s('show_track'),
    },
    memberPictures: s('memberPictures') === 'on',
    showReactions: s('showReactions') === 'on',
    groupSize: { show: s('size_show') === 'on', roles: s('size_roles') === 'on' },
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
      analytics: { scriptUrl: s('seo_analytics_scriptUrl') },
    },
  });
}

/** The "Slideshow" card (CCB-S6-027). Only songs that may be played publicly are offered. */
function slideshowFields(show: EmbedSettings['slideshow'], songs: readonly Track[]): SafeHtml {
  const gone = show.trackId !== null && !songs.some((t) => t.id === show.trackId);
  return html`<div class="flex flex-col gap-3">
    ${checkbox('show_enabled', 'Offer visitors a slideshow of the pictures', show.enabled)}
    <label class="flex flex-col gap-1 text-sm sm:max-w-xs">
      <span class="font-medium text-slate-600">Seconds per picture (${String(SLIDESHOW_SECONDS.min)} to ${String(SLIDESHOW_SECONDS.max)})</span>
      <input
        type="number"
        name="show_seconds"
        value="${String(show.seconds)}"
        min="${String(SLIDESHOW_SECONDS.min)}"
        max="${String(SLIDESHOW_SECONDS.max)}"
        step="1"
        required
        class="w-24 rounded-lg border border-slate-300 px-3 py-2 text-sm"
      />
    </label>
    <label class="flex flex-col gap-1 text-sm sm:max-w-md">
      <span class="font-medium text-slate-600">Song</span>
      <select name="show_track" class="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
        <option value="" ${show.trackId === null ? raw('selected') : ''}>None, the slideshow is silent</option>
        ${gone
          ? html`<option value="${String(show.trackId)}" selected>The chosen song is no longer released</option>`
          : null}
        ${songs.map(
          (t) =>
            html`<option value="${String(t.id)}" ${t.id === show.trackId ? raw('selected') : ''}>
              ${t.artist ? `${t.title} - ${t.artist}` : t.title}
            </option>`,
        )}
      </select>
    </label>
    ${gone
      ? html`<p class="text-sm text-amber-700">
          The chosen song is no longer marked for the slideshow, or it was removed. The slideshow
          runs silent until you choose another one or mark it again on the Music page.
        </p>`
      : null}
    <p class="text-sm text-slate-500">
      Visitors start it above the stream or from an open picture. Videos do not take part. The
      song plays to every visitor of this stream, starting at 60 percent; the visitor can change it. The list holds the
      tracks marked "May be the song of a public slideshow" and the music in a playlist of a bot.
      Upload, rename or mark a track on the <a class="underline" href="/music">Music page</a>.
    </p>
  </div>`;
}

/** A labelled text input for the SEO form. */
function textField(name: string, label: string, value: string, placeholder = ''): SafeHtml {
  return html`<label class="flex flex-col gap-1 text-sm">
    <span class="font-medium text-slate-600">${label}</span>
    <input
      name="${name}"
      value="${value}"
      placeholder="${placeholder}"
      maxlength="500"
      class="rounded-lg border border-slate-300 px-3 py-2 text-sm"
    />
  </label>`;
}

/** `needs`: the box that has to be ticked before this one can be (`admin-effects.js`). */
function checkbox(name: string, label: string, checked: boolean, needs?: { name: string; met: boolean }): SafeHtml {
  return html`<label class="flex items-center gap-2 text-sm">
    <input type="checkbox" name="${name}" ${checked ? raw('checked') : ''} ${needs ? html`data-needs="${needs.name}" ${needs.met ? null : raw('disabled')}` : null} class="rounded" />
    ${label}
  </label>`;
}

/** The two switches, and what they would show at this moment. */
async function groupSizeFields(s: EmbedSettings): Promise<SafeHtml> {
  const room = onlyRoom(s.groupIds, captureRoomState().rooms);
  const size = room ? await groupSize(s.groupIds).catch(() => 'unknown' as const) : null;
  const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
  const now = !room
    ? s.groupIds.length === 0
      ? 'This stream shows every group, so there is no one size to show. Choose a single group under "Groups in this stream" first.'
      : 'This works for a stream of exactly one group that a bot is in. Check "Groups in this stream".'
    : size === 'unknown'
      ? `The size of "${room.displayName}" cannot be read right now. Reload this page in a moment.`
      : size === null
        ? `No bot is a member of "${room.displayName}" at the moment, or it is a channel, so nothing is shown.`
        : `"${room.displayName}" has ${plural(size.members, 'member', 'members')} now, with ${plural(size.administrators, 'administrator', 'administrators')} and ${plural(size.moderators, 'moderator', 'moderators')}.`;
  return html`<div class="flex flex-col gap-2">
    ${checkbox('size_show', 'Show the number of members', s.groupSize.show)}
    ${checkbox('size_roles', 'Show administrators and moderators', s.groupSize.roles, { name: 'size_show', met: s.groupSize.show })}
    <p class="text-sm font-medium text-slate-700">${now}</p>
    <p class="text-sm text-slate-500">
      Above the stream, for every visitor, and it changes with the group. Numbers only, counted as the
      SimpleX app counts: everybody except who left or was removed, CIND3R3LLA included. Owners count as
      administrators. A group of fewer than ${String(SMALLEST_SHOWN)} is not shown at all, and a role only when at least
      ${String(FEWEST_IN_ROLE)} hold it, so that no number stands for one person.
    </p>
  </div>`;
}

function colorField(name: string, label: string, value: string): SafeHtml {
  return html`<label
    class="flex items-center justify-between gap-2 text-sm sm:flex-col sm:items-start"
  >
    <span class="text-slate-600">${label}</span>
    <input
      type="color"
      name="${name}"
      value="${value}"
      class="h-9 w-16 rounded border border-slate-300"
    />
  </label>`;
}

export function registerEmbeds(app: FastifyInstance, ctx: ViewContext): void {
  app.get('/embeds', async (req, reply) => {
    const instances = await listEmbedInstances(ctx.db);
    const csrf = req.session?.csrfToken ?? '';

    const body = html`
      ${pageHeader(
        'Embed instances',
        'Widget design lives here, centrally — host pages only carry the iframe tag. The public widget ships in a later season.',
      )}
      <div class="flex flex-col gap-6">
        ${card(
          'Instances',
          instances.length > 0
            ? html`<ul class="flex flex-col">
                ${instances.map(
                  (i) =>
                    html`<li
                      class="flex flex-col gap-1 border-t border-slate-100 py-3 first:border-t-0 sm:flex-row sm:items-center sm:gap-4"
                    >
                      <a href="/embeds/${i.id}" class="font-medium underline">${i.name}</a>
                      <span class="font-mono text-xs text-slate-400">${i.id}</span>
                      <span class="flex gap-1"
                        >${badge(i.settings.theme.mode)} ${badge(i.settings.layout)}</span
                      >
                      <span class="text-xs text-slate-400 sm:ml-auto"
                        >updated ${fmtDate(i.updatedAt)}</span
                      >
                    </li>`,
                )}
              </ul>`
            : html`<p class="text-sm text-slate-500">
                No embed instances yet — create one below.
              </p>`,
        )}
        ${card(
          'Create instance',
          html`<form
            method="post"
            action="/embeds"
            class="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <input type="hidden" name="_csrf" value="${csrf}" />
            <label class="flex flex-1 flex-col gap-1 text-sm">
              <span class="font-medium text-slate-600">Name (internal label)</span>
              <input
                name="name"
                required
                maxlength="80"
                class="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <button
              type="submit"
              class="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
            >
              Create
            </button>
          </form>`,
        )}
      </div>
    `;

    reply.type('text/html');
    return page({ title: 'Embeds', active: 'embeds', csrfToken: csrf, body });
  });

  app.post('/embeds', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = typeof body['name'] === 'string' ? body['name'].trim().slice(0, 80) : '';
    if (!name) return reply.redirect('/embeds');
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
    return reply.redirect(`/embeds/${instance.id}`);
  });

  app.get<{ Params: { id: string }; Querystring: { saved?: string; problem?: string } }>(
    '/embeds/:id',
    async (req, reply) => {
      const instance = await getEmbedInstance(ctx.db, req.params.id);
      if (!instance) return reply.code(404).send({ error: 'embed instance not found' });
      const csrf = req.session?.csrfToken ?? '';
      const s = instance.settings;
      const snippet = embedSnippet(ctx.adminCfg.publicOrigin, instance.id);
      const { rooms, decisions } = captureRoomState();
      const channels = channelGroupIds(rooms, await listBridgeChannels(ctx.db));
      // The name a group had when a bot last joined it, for a stored id no bot holds now.
      const names = await ctx.db.query<{ id: string | number; name: string }>(
        'SELECT group_id AS id, group_name AS name FROM cinderella_bot_group_memberships ORDER BY at',
      );
      const choices = groupChoices(
        rooms,
        decisions,
        channels,
        s.groupIds,
        new Map(names.rows.map((r) => [Number(r.id), r.name])),
      );

      // The stored switches and not the running cache: after a start it is empty, and answers "off".
      const overrides = await listAllPluginOverrides(ctx.db);
      const bridgeOnFor = (bot: number): boolean =>
        isPluginEnabled(
          applyPluginOverrides(ctx.plugins.getStates(), overrides.filter((o) => o.botProfileId === bot)),
          CHANNEL_BRIDGE_ID,
        );
      const channelList = await channelChoices(ctx.db, rooms, s, bridgeOnFor);
      const openStreams = (await listEmbedInstances(ctx.db))
        .filter((i) => i.id !== instance.id && i.settings.groupIds.length === 0 && i.settings.channelIds.length === 0)
        .map((i) => i.name);

      const songs = await listPlayableTracks(ctx.db);

      const body = html`
        ${pageHeader(`Embed: ${instance.name}`, `Instance ${instance.id}`)}
        ${
          req.query.saved
            ? html`<p
                class="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
              >
                Saved — all embeds of this instance update instantly.
              </p>`
            : null
        }
        ${
          req.query.problem
            ? html`<p class="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
                ${req.query.problem.slice(0, 500)}
              </p>`
            : null
        }
        <form method="post" action="/embeds/${instance.id}" class="flex flex-col gap-6">
          <input type="hidden" name="_csrf" value="${csrf}" />
          <!-- Enter in a field presses a form's first button. That has to be a plain Save and never
               one of the steps below, which can make a channel public. -->
          <button type="submit" class="sr-only" tabindex="-1" aria-hidden="true">Save</button>
          ${card(
            'Name',
            html`<input
              name="name"
              value="${instance.name}"
              required
              maxlength="80"
              class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm sm:max-w-md"
            />`,
          )}
          ${groupsCard(instance.id, choices, s.groupIds, rooms.length > 0)}
          ${channelsCard({
            choices: channelList,
            rooms,
            settings: s,
            announcementsShown: ctx.archive.get().categories.bridge,
            openStreams,
          })}
          ${card(
            'Theme',
            html`<div class="flex flex-col gap-4">
              <label class="flex flex-col gap-1 text-sm sm:max-w-xs">
                <span class="font-medium text-slate-600">Mode</span>
                <select name="mode" class="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
                  ${(['auto', 'light', 'dark'] as const).map(
                    (m) =>
                      html`<option value="${m}" ${m === s.theme.mode ? raw('selected') : ''}>
                        ${m}
                      </option>`,
                  )}
                </select>
              </label>
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:max-w-md">
                ${colorField('colorAccent', 'Accent', s.theme.colorAccent)}
                ${colorField('colorBackground', 'Background', s.theme.colorBackground)}
                ${colorField('colorText', 'Text', s.theme.colorText)}
              </div>
            </div>`,
          )}
          ${card(
            'Layout',
            html`<select
              name="layout"
              class="rounded-lg border border-slate-300 px-2 py-1.5 text-sm sm:max-w-xs"
            >
              ${(['list', 'grid'] as const).map(
                (l) =>
                  html`<option value="${l}" ${l === s.layout ? raw('selected') : ''}>${l}</option>`,
              )}
            </select>`,
          )}
          ${card(
            'Seamless appearance',
            html`<div class="flex flex-col gap-2">
              ${checkbox('seamless', 'Make the stream part of the host page', s.seamless)}
              <p class="text-sm text-slate-500">
                Inside a frame: no title, intro or theme switch, flat posts on the Background colour,
                and a height that follows the content. Opening the address directly still shows the
                complete page. The Mode, Layout and share bar settings do not apply inside the frame.
              </p>
              <p class="text-sm text-slate-500">
                Short view for a home page: add <code>?view=teaser</code> to the frame address.
              </p>
            </div>`,
          )}
          ${card(
            'Listen along',
            html`<div class="flex flex-col gap-2">
              ${checkbox('listenAlong', 'Offer visitors a "Listen along" switch', s.listenAlong)}
              <p class="text-sm text-slate-500">
                Off when a page loads. Once a visitor presses it, songs she plays from then on start by
                themselves in the stream. Needs the Voice media type; not offered in the teaser form.
              </p>
            </div>`,
          )}
          ${card('Slideshow', slideshowFields(s.slideshow, songs))}
          ${card(
            'Members',
            html`<div class="flex flex-col gap-2">
              ${checkbox('memberPictures', 'Show the profile pictures of members who agreed to it (seamless view)', s.memberPictures)}
              ${checkbox('showReactions', 'Show reactions', s.showReactions)}
              <p class="text-sm text-slate-500">
                Reactions of members who opted in, as numbers without names. Reactions of everybody
                else are neither counted nor stored for the stream.
              </p>
            </div>`,
          )}
          ${card('Size of the group', await groupSizeFields(s))}
          ${card(
            'Enabled filters (visitor-facing)',
            html`<div class="flex flex-col gap-2 sm:flex-row sm:gap-6">
              ${checkbox('f_byType', 'Filter by media type', s.filters.byType)}
              ${checkbox('f_byTime', 'Filter by time', s.filters.byTime)}
              ${checkbox('f_search', 'Full-text search', s.filters.search)}
              ${checkbox('f_byRating', 'Sort by rating', s.filters.byRating)}
            </div>
            <p class="mt-2 text-sm text-slate-500">
              Sort by rating lets a visitor choose between Newest and Top rated. The rating is counted from the
              reactions under a post, so it is offered only while "Show reactions" is on.
            </p>`,
          )}
          ${card(
            'Visible media types',
            html`<div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              ${checkbox('m_text', 'Text', s.media.text)}
              ${checkbox('m_image', 'Images', s.media.image)}
              ${checkbox('m_video', 'Videos', s.media.video)}
              ${checkbox('m_voice', 'Voice', s.media.voice)}
              ${checkbox('m_file', 'Files', s.media.file)}
              ${checkbox('m_link', 'Links', s.media.link)}
            </div>`,
          )}
          ${card(
            'Media player',
            html`<div class="flex flex-col gap-2">
              ${checkbox('p_showDownload', 'Show media download button', s.player.showDownload)}
              <p class="text-xs text-slate-500">
                Adds a download button to videos (and images later). When off, the native video
                player's download control is disabled too (<code>controlsList=nodownload</code>).
              </p>
            </div>`,
          )}
          ${card(
            'Share bar',
            html`<div class="flex flex-col gap-3">
              <p class="text-xs text-slate-500">
                A per-card share bar on the public archive. Every target is a plain link built here and
                opened on click - no third-party script, no tracking, no cookie-banner entry. It slides
                out on hover on desktop and is permanently visible on touch devices; copy-link is always
                offered. Default on.
              </p>
              ${checkbox('sh_enabled', 'Show the share bar', s.share.enabled)}
              ${checkbox('sh_always', 'Always visible (instead of revealed on hover)', s.share.alwaysVisible)}
              <fieldset class="flex flex-col gap-2">
                <legend class="text-sm font-medium text-slate-600">Networks offered</legend>
                <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  ${SHARE_NETWORKS.map((n) =>
                    checkbox(`sh_net_${n}`, SHARE_LABELS[n], s.share.networks.includes(n)),
                  )}
                </div>
              </fieldset>
            </div>`,
          )}
          ${card(
            'Bot attribution',
            html`<div class="flex flex-col gap-3 sm:max-w-2xl">
              <p class="text-xs text-slate-500">
                On CIND3R3LLA's own messages in the archive, show what she is. Her name and this label
                together link to the URL below, opening in a new tab. Blank the label to show nothing;
                blank the URL to show the label without a link. If you run your own instance, point this
                at your own project rather than ours.
              </p>
              ${checkbox('attr_enabled', 'Show attribution on her messages', s.attribution.enabled)}
              ${textField('attr_label', 'Label (shown after her name)', s.attribution.label, '(SimpleX AI Bot)')}
              ${textField('attr_url', 'Link URL (https)', s.attribution.url, 'https://github.com/...')}
            </div>`,
          )}
          ${card(
            'SEO — meta',
            html`<div class="flex flex-col gap-3 sm:max-w-2xl">
              ${textField('seo_titleTemplate', 'Title template', s.seo.titleTemplate, '{instance}{section}')}
              <label class="flex flex-col gap-1 text-sm">
                <span class="font-medium text-slate-600">Meta description</span>
                <textarea
                  name="seo_description"
                  rows="2"
                  maxlength="500"
                  class="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
${s.seo.description}</textarea>
              </label>
              ${textField('seo_keywords', 'Keywords (comma-separated)', s.seo.keywords)}
              <div class="grid gap-3 sm:grid-cols-2">
                ${textField('seo_robots', 'Robots directive', s.seo.robots, 'index, follow')}
                ${textField('seo_canonicalBase', 'Canonical base (https, optional)', s.seo.canonicalBase)}
              </div>
            </div>`,
          )}
          ${card(
            'SEO — social (Open Graph / Twitter)',
            html`<div class="grid gap-3 sm:grid-cols-2 sm:max-w-2xl">
              ${textField('seo_og_siteName', 'Site name', s.seo.og.siteName)}
              ${textField('seo_og_locale', 'Locale', s.seo.og.locale, 'en_US')}
              ${textField('seo_og_type', 'OG type', s.seo.og.type, 'website')}
              ${textField('seo_og_twitterSite', 'Twitter @site', s.seo.og.twitterSite)}
              ${textField('seo_og_imageUrl', 'Social image URL (https)', s.seo.og.imageUrl)}
              <div class="flex items-end">
                ${checkbox('seo_og_autoImage', 'Auto-generate preview image', s.seo.og.autoImage)}
              </div>
            </div>`,
          )}
          ${card(
            'SEO — organization (structured data)',
            html`<div class="grid gap-3 sm:grid-cols-2 sm:max-w-2xl">
              ${textField('seo_org_name', 'Organization name', s.seo.org.name)}
              ${textField('seo_org_url', 'Organization URL (https)', s.seo.org.url)}
              ${textField('seo_org_logoUrl', 'Logo URL (https)', s.seo.org.logoUrl)}
              <label class="flex flex-col gap-1 text-sm">
                <span class="font-medium text-slate-600">sameAs profile URLs (one per line)</span>
                <textarea
                  name="seo_org_sameAs"
                  rows="2"
                  class="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
${s.seo.org.sameAs}</textarea>
              </label>
            </div>`,
          )}
          ${card(
            'SEO — structured data types (JSON-LD)',
            html`<div class="flex flex-col gap-3">
              <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
                ${checkbox('seo_jsonld_website', 'WebSite + SearchAction', s.seo.jsonld.website)}
                ${checkbox('seo_jsonld_organization', 'Organization', s.seo.jsonld.organization)}
                ${checkbox('seo_jsonld_itemList', 'ItemList + Breadcrumb', s.seo.jsonld.itemList)}
                ${checkbox('seo_jsonld_postings', 'Per-message postings', s.seo.jsonld.postings)}
                ${checkbox('seo_jsonld_media', 'Image/Video objects', s.seo.jsonld.media)}
              </div>
              <label class="flex flex-col gap-1 text-sm sm:max-w-xs">
                <span class="font-medium text-slate-600">Posting type</span>
                <select
                  name="seo_jsonld_postingType"
                  class="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                >
                  ${(['DiscussionForumPosting', 'Article', 'SocialMediaPosting'] as const).map(
                    (t) =>
                      html`<option
                        value="${t}"
                        ${t === s.seo.jsonld.postingType ? raw('selected') : ''}
                      >
                        ${t}
                      </option>`,
                  )}
                </select>
              </label>
            </div>`,
          )}
          ${card(
            'SEO — feed & analytics',
            html`<div class="flex flex-col gap-3 sm:max-w-2xl">
              ${checkbox('seo_feed_enabled', 'Publish an RSS feed (/feed.xml)', s.seo.feed.enabled)}
              ${textField('seo_analytics_scriptUrl', 'Analytics script URL (https, optional)', s.seo.analytics.scriptUrl)}
              <p class="text-xs text-amber-700">
                Off by default. Setting an analytics script relaxes the Content-Security-Policy for
                this instance's public pages only (its origin is added to
                <code>script-src</code>/<code>connect-src</code>) — the global CSP is not weakened.
                Message content is never sent to third parties.
              </p>
            </div>`,
          )}
          <div class="flex gap-3">
            <button
              type="submit"
              class="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
            >
              Save
            </button>
            <a href="/embeds" class="px-2 py-2 text-sm text-slate-500 underline">Back</a>
          </div>
        </form>

        ${card(
          'Copy-paste snippet',
          html`<p class="mb-2 text-xs text-slate-500">
              Paste into any host page. Content, design, and filters stay centralized here — the
              auto-height script keeps the iframe sized. (The /embed route goes live with the
              public-front season.)
            </p>
            <textarea
              readonly
              rows="4"
              class="w-full rounded-lg border border-slate-300 bg-slate-50 p-3 font-mono text-xs"
            >
${snippet}</textarea>`,
        )}

        <!-- CSP forbids inline JS, so deletion uses a two-step confirm checkbox
             instead of confirm(). -->
        <form
          method="post"
          action="/embeds/${instance.id}/delete"
          class="mt-6 flex items-center gap-3"
        >
          <input type="hidden" name="_csrf" value="${csrf}" />
          <label class="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" name="confirm" required class="rounded" />
            I understand host pages using this instance will show nothing
          </label>
          <button
            type="submit"
            class="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50"
          >
            Delete instance
          </button>
        </form>
      `;

      reply.type('text/html');
      return page({ title: `Embed ${instance.name}`, active: 'embeds', csrfToken: csrf, body });
    },
  );

  app.post<{ Params: { id: string } }>('/embeds/:id', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance) return reply.code(404).send({ error: 'embed instance not found' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name =
      typeof body['name'] === 'string' && body['name'].trim().length > 0
        ? body['name'].trim().slice(0, 80)
        : instance.name;
    const { rooms } = captureRoomState();
    const actor = req.session?.username ?? 'unknown';
    let settings = settingsFromForm(body);
    settings = normalizeEmbedSettings({
      ...settings,
      channelIds: await channelTicks(ctx.db, rooms, [body['channels']].flat()),
    });
    const step = typeof body['step'] === 'string' ? body['step'] : '';
    let problem: string | null = null;
    if (step.startsWith('move:')) {
      const moved = await moveToChannels(ctx.db, rooms, settings, step.slice('move:'.length));
      if ('refused' in moved) problem = moved.refused;
      else settings = moved.settings;
    }
    await updateEmbedInstance(ctx.db, instance.id, name, settings);
    await writeAudit(
      ctx.db,
      req.session?.username ?? 'unknown',
      'embed.update',
      `embed:${instance.id}`,
      {
        name,
        settings,
      },
    );
    // Measured when it is chosen, so the first visitor does not wait for it (CCB-S6-030).
    const song = settings.slideshow.trackId === null ? null : await getPlayableTrack(ctx.db, settings.slideshow.trackId);
    if (song) void songLevels(ctx.db, ctx.cfg.musicRoot, song);
    if (step !== '' && !step.startsWith('move:')) {
      const into = body[`into:${step.slice(step.indexOf(':') + 1)}`];
      problem = await channelStep(ctx.db, rooms, { ...instance, name, settings }, step, into, actor);
    }
    if (problem !== null) {
      return reply.redirect(`/embeds/${instance.id}?problem=${encodeURIComponent(problem)}#channels`);
    }
    return reply.redirect(`/embeds/${instance.id}?saved=1${step === '' ? '' : '#channels'}`);
  });

  app.post<{ Params: { id: string } }>('/embeds/:id/delete', async (req, reply) => {
    const instance = await getEmbedInstance(ctx.db, req.params.id);
    if (!instance) return reply.code(404).send({ error: 'embed instance not found' });
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body['confirm'] !== 'on') return reply.redirect(`/embeds/${instance.id}`);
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
    return reply.redirect('/embeds');
  });
}
