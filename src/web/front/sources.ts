/**
 * Where a stream's posts come from, for a visitor (CCB-S6-043, D-309): how a channel is told from a
 * member, and the row of groups and channels to choose from.
 *
 * THE RULE THIS FILE HOLDS: the name of a group reaches a visitor only while the operator's switch
 * is on, and only as the operator saved it. A source that is asked for and is not one of this
 * stream's gives an empty stream, whatever the reason, so nobody learns whether it exists.
 */

import { channelLooks, groupSource, sourcePicture, withPicture } from '../../db/source-pictures.js';
import { listStreamSources, type ArchiveType, type PublicFilters, type PublicItem } from '../../db/public-archive.js';
import type { Queryable } from '../../db/pool.js';
import type { EmbedSettings } from '../../db/embeds.js';
import { captureRoomState } from '../../capture/room-service.js';
import { html, raw, type SafeHtml } from '../html.js';
import { CHANNEL_LABEL } from './message-text.js';
import { tintOf } from './talk-art.js';

/** One tag of the row. */
export interface StreamSource {
  id: string;
  name: string;
  channel: boolean;
  picture: boolean;
}

const ID = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_CHOSEN = 50;

/** The groups that may be named, with every record the bots hold of each today: a rejoin adds one. */
function namedGroups(s: EmbedSettings): EmbedSettings['sources']['groups'] {
  if (!s.sources.choose) return [];
  const { rooms } = captureRoomState();
  return s.sources.groups
    .map((g) => ({
      ...g,
      ids: [
        ...new Set([
          ...g.ids,
          ...rooms
            .filter((r) => r.records.some((rec) => g.ids.includes(rec.groupId)))
            .flatMap((r) => r.records.map((rec) => rec.groupId)),
        ]),
      ],
    }))
    .filter((g) => s.groupIds.length === 0 || g.ids.some((id) => s.groupIds.includes(id)));
}

/** What `src=` asks for, as a filter. Undefined where nothing is asked or nothing may be chosen. */
export function chosenSources(s: EmbedSettings, asked: string | string[] | undefined): PublicFilters['from'] {
  if (!s.sources.choose || asked === undefined) return undefined;
  const given = [asked].flat().filter((v) => v !== '').slice(0, MAX_CHOSEN);
  if (given.length === 0) return undefined;
  const src = [...new Set(given.filter((v) => ID.test(v)))];
  const groups = namedGroups(s).filter((g) => src.includes(g.id));
  return {
    src,
    groups: groups.flatMap((g) => g.ids),
    channels: src.filter((v) => !groups.some((g) => g.id === v)),
  };
}

/** The tags of a page: only what a visitor of this stream can really see posts of. */
export async function offeredSources(
  db: Queryable,
  s: EmbedSettings,
  enabledTypes: readonly ArchiveType[],
): Promise<StreamSource[]> {
  if (!s.sources.choose) return [];
  const found = await listStreamSources(db, enabledTypes, s);
  const groups = namedGroups(s).filter((g) => g.ids.some((id) => found.groups.includes(id)));
  const [pictured, looks] = await Promise.all([
    withPicture(db, groups.flatMap((g) => g.ids.map(groupSource))),
    channelLooks(db, found.channels.map((c) => c.publicId)),
  ]);
  const byName = (a: StreamSource, b: StreamSource): number => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  return [
    ...groups
      .map((g) => ({ id: g.id, name: g.name, channel: false, picture: g.ids.some((id) => pictured.has(groupSource(id))) }))
      .sort(byName),
    ...found.channels
      .map((c) => ({
        id: c.publicId,
        name: s.sources.channels[c.publicId] ?? c.name,
        channel: true,
        picture: looks.get(c.publicId)?.hasPicture === true,
      }))
      .sort(byName),
  ];
}

/**
 * The bytes behind `/source/<id>`: of a channel that is public with its name and stands in this
 * stream, or of a group whose name a visitor may read. Anything else is null, which is a 404.
 */
export async function pictureOfSource(
  db: Queryable,
  s: EmbedSettings,
  id: string,
  announcementsShown: boolean,
): Promise<Buffer | null> {
  if (!ID.test(id)) return null;
  const group = namedGroups(s).find((g) => g.id === id);
  if (group) return sourcePicture(db, group.ids.map(groupSource));
  const here =
    s.channelIds.length > 0 ? s.channelIds.includes(id) : s.groupIds.length === 0 && announcementsShown;
  if (!here) return null;
  const look = (await channelLooks(db, [id])).get(id);
  return look ? sourcePicture(db, [look.key]) : null;
}

/** Puts on each post what tells where it is from. Called by `decorateItems` for every page. */
export async function placeSources(db: Queryable, items: readonly PublicItem[], s: EmbedSettings): Promise<void> {
  const named = items.filter((it) => it.channelPost && it.channel !== null && it.channel.name !== null);
  const looks = await channelLooks(db, named.map((it) => it.channel?.publicId ?? ''));
  for (const it of named) {
    const id = it.channel?.publicId ?? '';
    const look = looks.get(id);
    if (look) it.look = { picture: look.hasPicture, link: look.link };
    const name = s.sources.choose ? s.sources.channels[id] : undefined;
    if (name !== undefined) it.senderDisplayName = name;
  }
  const groups = namedGroups(s);
  const pictured = groups.length > 0 ? await withPicture(db, groups.flatMap((g) => g.ids.map(groupSource))) : new Set<string>();
  for (const it of items) {
    // A channel's own post is from the channel. Everything else, her announcement of one too,
    // was said in a group; a group that is not named is not told apart from another one.
    if (it.channelPost) {
      const id = it.channel?.publicId ?? '';
      it.source = { key: `c:${id}`, channel: true, name: it.senderDisplayName, picture: it.look?.picture ? id : null };
      continue;
    }
    const g = groups.find((x) => x.ids.includes(it.groupId));
    it.source = {
      key: `g:${g?.id ?? ''}`,
      channel: false,
      name: g?.name ?? null,
      picture: g && g.ids.some((id) => pictured.has(groupSource(id))) ? g.id : null,
    };
    if (groups.length >= 2 && it.channel === null) it.fromGroup = g?.name;
  }
}

/** The colour of each channel's picture, for the conversation look. */
export async function tintSources(db: Queryable, items: readonly PublicItem[]): Promise<void> {
  const channels = items.filter((it) => it.channelPost && it.look?.picture === true && it.channel !== null);
  if (channels.length === 0) return;
  const ids = [...new Set(channels.map((it) => it.channel?.publicId ?? ''))];
  const looks = await channelLooks(db, ids);
  for (const id of ids) {
    const look = looks.get(id);
    const bytes = look ? await sourcePicture(db, [look.key]) : null;
    const tint = bytes ? await tintOf(id, bytes) : null;
    for (const it of channels) if (it.channel?.publicId === id) it.tint = tint;
  }
}

/* ── how it is drawn ──────────────────────────────────────────────────────── */

/* The sign of a channel or a group is often black, and so is the stream: a light ground of its own
   and a light ring with a dark edge make it a picture on either look (CCB-S6-047). Inside its
   own size: what stands out would be cut off at the edge of a frame. */
export const SIGN = 'box-sizing:border-box;background:#e8e8ec;border:2px solid #e8e8ec;outline:1px solid rgba(20,20,24,.38);outline-offset:-1px';

const HORN = 'M3 11l18-6v14L3 14zM11.6 17a3 3 0 1 1-5.8-1.7';
export const MEGAPHONE = `<svg class="horn" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${HORN}"/></svg>`;
/** The same as the path a script draws. */
export const MEGAPHONE_PATH = HORN;

export const sourceUrl = (basePath: string, id: string): string => `${basePath}/source/${id}`;

/** The megaphone and the word, beside a channel's name. */
export function channelMark(lang: string | undefined): SafeHtml {
  return html`<span class="chan">${raw(MEGAPHONE)}${CHANNEL_LABEL[lang === 'de' ? 'de' : 'en']}</span>`;
}

/** The sender's name; a channel's leads to the channel where the operator switched that on. */
export function senderName(it: PublicItem, lang: string | undefined): SafeHtml {
  const link = it.channelPost ? it.look?.link : null;
  return link
    ? html`<a class="to-channel" href="${link}" target="_blank" rel="noopener noreferrer nofollow" title="${lang === 'de' ? 'Diesen Kanal in SimpleX öffnen' : 'Open this channel in SimpleX'}">${it.senderDisplayName}</a>`
    : html`${it.senderDisplayName}`;
}

/** Quietly, which group a post is from. */
export function groupMark(it: PublicItem, lang: string | undefined): SafeHtml | null {
  return it.fromGroup === undefined ? null : html`<span class="from-group">${lang === 'de' ? 'aus' : 'in'} ${it.fromGroup}</span>`;
}
