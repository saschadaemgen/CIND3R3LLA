/**
 * Music: the library, the playlists, which bot plays what, and storage
 * (CCB-S5-044, D-216/D-217; in sections with real forms since CCB-S6-035).
 *
 * Four tabs, each with its own address, and two pages reached from a list: one track, one
 * playlist. Every page is written out by the server with real forms and real links, so it
 * can be read and saved with no script. `assets/admin-music.js` adds three things on top:
 * the play buttons, adding several files in one go, and nothing else.
 *
 * TWO THINGS ARE DELIBERATELY NOT SETTABLE, and the pages say so beside them: how a track
 * is sent (the cover decides it) and the order on a rhythm (every track once before any
 * repeats, worked out from the record of plays). Every route that changes something keeps
 * its address, its method and its field names.
 *
 * A FILE TRAVELS AS TEXT. The panel has no multipart reader: a file is read in the browser
 * and sent as base64 in an ordinary field (`imageData`), the pattern of every upload in the
 * panel. So adding a file needs a script, and the page says so where there is none.
 */

import type { FastifyInstance } from 'fastify';
import { createReadStream } from 'node:fs';
import { stat, rm, readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { fmtTime } from '../panel/clock.js';
import type { ViewContext } from '../server.js';
import { addButton, addPage, addScreen, type Adder } from '../panel/add.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import { wasAsked } from '../panel/ask.js';
import {
  actionForm,
  factList,
  field,
  flash,
  notice,
  pageHead,
  row,
  section,
  statusTile,
  statusTiles,
  table,
  tag,
  type Control,
  symbolFor,
  type SelectOption,
} from './ui.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { resolveSelectedBot } from '../selected-bot.js';
import { writeAudit } from '../../db/audit.js';
import { status } from '../status.js';
import { log } from '../../log.js';
import {
  assignPlaylist,
  createPlaylist,
  deletePlaylist,
  deleteTrack,
  getAssignment,
  getTrack,
  listAssignments,
  listPlaylists,
  listTracks,
  playlistTracks,
  removeAssignment,
  renamePlaylist,
  setAssignmentCadence,
  setAssignmentOnRequest,
  setPlaylistTracks,
  trackPlayCounts,
  updateTrackMeta,
  TRACK_KINDS,
  type TrackKind,
} from '../../plugins/music/store.js';
import { libraryDiskUsage, addTrack, removeTrackFiles, storeTrackCover } from '../../plugins/music/library.js';
import { enqueueMusicEncode } from '../../queue/jobs/music.js';
import { ENCODE_VERSION } from '../../media/encode.js';
import { musicDiagnostics } from '../../plugins/music/music-log.js';
import { fileDeliverySnapshot } from '../../bot/file-log.js';
import { MUSIC_ID, MUSIC_UPLOADS_ID } from '../../plugins/music/plugin.js';
import { MUSIC_DEFAULTS } from '../../plugins/music/settings.js';
import { groupSelectOptions, groupsOf, refuseLeftGroup, type GroupList } from '../panel/groups.js';
import { captureRoomState } from '../../capture/room-service.js';
import { abilityStateParts, abilityStateRow } from './plugins.js';
import { failureText } from '../failure.js';

/** Uploads arrive as base64 form fields, the recital-image pattern (no multipart). */
const TRACK_MAX_BYTES = 100 * 1024 * 1024;
const COVER_MAX_BYTES = 8 * 1024 * 1024;
const MB = 1024 * 1024;

const LIBRARY = '/abilities/music';
const PLAYLISTS = '/abilities/music/playlists';
const ASSIGNMENTS = '/abilities/music/assignments';
const STORAGE = '/abilities/music/storage';
const trackPage = (id: number): string => `${LIBRARY}/tracks/${String(id)}`;
const playlistPage = (id: number): string => `${PLAYLISTS}/${String(id)}`;

function bodyString(body: unknown, key: string): string {
  const value = (body as Record<string, unknown> | null)?.[key];
  return typeof value === 'string' ? value : '';
}

/** The last of several values sent under one name: a hidden "0" in front of a switch. */
function bodyLast(body: unknown, key: string): string {
  const value = (body as Record<string, unknown> | null)?.[key];
  const last: unknown = Array.isArray(value) ? value[value.length - 1] : value;
  return typeof last === 'string' ? last : '';
}

function bodyInt(body: unknown, key: string): number | null {
  const raw = bodyString(body, key).trim();
  if (raw === '') return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Where a form asks to be answered: its own page, named in a hidden field.
 *
 * Only an address of the Music pages is taken, and only one made of plain characters, so the
 * field cannot send anybody anywhere else. Anything other than that is answered at `fallback`.
 */
function answerAt(body: unknown, fallback: string): string {
  const asked = bodyString(body, 'returnTo');
  return /^\/abilities\/music(\/[a-z0-9/-]*)?(\?[a-z0-9=&%+._-]*)?(#[A-Za-z0-9_-]*)?$/.test(asked) ? asked : fallback;
}

/** `target` with one more query parameter, in front of its anchor. */
function withQuery(target: string, extra: string): string {
  const hash = target.indexOf('#');
  const path = hash < 0 ? target : target.slice(0, hash);
  const anchor = hash < 0 ? '' : target.slice(hash);
  return `${path}${path.includes('?') ? '&' : '?'}${extra}${anchor}`;
}
const saved = (target: string): string => withQuery(target, 'saved=1');
const said = (target: string, text: string): string => withQuery(target, `ok=${encodeURIComponent(text)}`);
const refused = (target: string, text: string): string => withQuery(target, `error=${encodeURIComponent(text)}`);

/**
 * Adaptive, because "0.0 MB" over a non-empty library reads as "nothing stored"
 * (D-212): KB below a megabyte (never "0 KB"), one decimal of MB below a gigabyte, two of
 * GB above.
 */
function mb(bytes: number): string {
  if (!bytes) return '0 bytes';
  if (bytes >= MB && bytes < 1024 * MB && bytes % MB === 0) return `${String(bytes / MB)} MB`;
  if (bytes < MB) return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
  if (bytes < 1024 * MB) return `${(bytes / MB).toFixed(1)} MB`;
  return `${(bytes / (1024 * MB)).toFixed(2)} GB`;
}

/** Durations: `unknown` is a real value, never a zero and never a blank. */
function mmss(seconds: number | null): string {
  if (seconds === null || seconds === undefined) return 'unknown';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${String(h)}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m)}:${String(s).padStart(2, '0')}`;
}

function stamp(d: Date | null): string {
  if (d === null) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** What a kind is called on the page. The value sent is the kind itself. */
const KIND_LABEL: Record<TrackKind, string> = {
  music: 'Song',
  audiobook: 'Audiobook',
  documentary: 'Documentary',
  spot: 'Spot',
};
const KIND_OPTIONS = TRACK_KINDS.map((k) => [k, KIND_LABEL[k]] as const);

/** Why a slot on a rhythm was left out, in the operator's words. */
const SKIP_LABEL: Record<string, string> = {
  'not-due': 'not due yet',
  'budget-spent': 'the room had its number for the day',
  'gap-too-recent': 'the quiet time was being kept',
  'send-in-flight': 'another file was still on its way',
  'playlist-empty': 'the playlist was empty',
};

interface TrackView {
  id: number;
  kind: TrackKind;
  title: string;
  artist: string | null;
  album: string | null;
  genre: string | null;
  dur: number | null;
  size: number;
  mime: string | null;
  file: string;
  cover: boolean;
  pub: boolean;
  vid: number;
  vidAt: string;
  plays: number;
  up: string;
  upd: string;
}

interface SectionData {
  tracks: TrackView[];
  playlists: { id: number; name: string; trackIds: number[] }[];
  assignments: {
    id: number;
    botId: number;
    bot: string;
    playlistId: number;
    playlist: string;
    mode: 'on-request' | 'cadence';
    dest: number | null;
    mins: number | null;
    msgs: number | null;
    last: string;
  }[];
  bots: { id: number; name: string }[];
  usage: { orig: number; enc: number };
}

/** A number field that may be empty: "no such trigger" is a value here. */
function numberOrEmpty(name: string, value: number | null, min: number, max: number, unit: string): Control {
  return {
    name,
    changed: false,
    html: html`<span class="fw fw-num"
        ><input
          class="fd"
          type="number"
          inputmode="numeric"
          name="${name}"
          value="${value === null ? '' : String(value)}"
          min="${String(min)}"
          max="${String(max)}"
          placeholder="none"
      /></span>
      <span class="un">${unit}</span>`,
  };
}

/** The button that plays a track in the panel's own player. Shown only where a script runs. */
function playButton(t: { id: number; title: string; artist: string | null }): SafeHtml {
  return html`<button
    type="button"
    class="ab-play ab-js"
    data-play-track="${String(t.id)}"
    data-title="${t.title}"
    data-artist="${t.artist ?? ''}"
    aria-label="Play ${t.title}"
  >
    <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M8 5l11 7-11 7z" /></svg>
  </button>`;
}

function coverThumb(t: { id: number; cover: boolean }): SafeHtml {
  return t.cover
    ? html`<img class="ab-cov" src="/music/tracks/${String(t.id)}/cover.jpg" alt="" width="40" height="40" loading="lazy" />`
    : html`<span class="ab-cov ab-cov-none" aria-hidden="true"></span>`;
}

export function registerMusic(app: FastifyInstance, ctx: ViewContext): void {
  const { db, plugins, cfg } = ctx;

  async function sectionData(): Promise<SectionData> {
    const [tracks, playlists, assignmentsRaw, botProfiles, plays, usage] = await Promise.all([
      listTracks(db),
      listPlaylists(db),
      listAssignments(db),
      listBotOnboardingProfiles(db),
      trackPlayCounts(db),
      libraryDiskUsage(cfg.musicRoot),
    ]);
    const botName = new Map(botProfiles.map((b) => [b.id, b.displayName]));
    const contents = new Map<number, number[]>();
    for (const pl of playlists) {
      contents.set(pl.id, (await playlistTracks(db, pl.id)).map((t) => t.id));
    }
    const encodedSize = new Map<number, number>();
    for (const t of tracks) {
      if (t.encodedPath !== null) {
        const s = await stat(t.encodedPath).catch(() => null);
        if (s !== null) encodedSize.set(t.id, s.size);
      }
    }
    return {
      tracks: tracks.map((t) => ({
        id: t.id,
        kind: t.kind,
        title: t.title,
        artist: t.artist,
        album: t.album,
        genre: t.genre,
        dur: t.durationSeconds,
        size: t.fileSize,
        mime: t.mime,
        file: basename(t.filePath),
        cover: t.coverPath !== null,
        pub: t.publicPlay,
        vid: encodedSize.get(t.id) ?? 0,
        vidAt: stamp(t.encodedAt),
        plays: plays.get(t.id) ?? 0,
        up: stamp(t.uploadedAt),
        upd: stamp(t.updatedAt),
      })),
      playlists: playlists.map((pl) => ({ id: pl.id, name: pl.name, trackIds: contents.get(pl.id) ?? [] })),
      assignments: assignmentsRaw.map((a) => ({
        id: a.id,
        botId: a.botProfileId,
        bot: botName.get(a.botProfileId) ?? `bot ${String(a.botProfileId)}`,
        playlistId: a.playlistId,
        playlist: a.playlistName,
        mode: a.mode === 'cadence' ? 'cadence' : 'on-request',
        dest: a.destGroupId,
        mins: a.intervalMinutes,
        msgs: a.messageCount,
        last: stamp(a.lastSentAt),
      })),
      bots: botProfiles.map((b) => ({ id: b.id, name: b.displayName })),
      usage: { orig: usage.originalsBytes, enc: usage.encodedBytes },
    };
  }

  /** The bot the page is editing, and the switcher that names it. */
  async function botFor(req: { query: unknown; session?: unknown }) {
    const profiles = await listBotOnboardingProfiles(db);
    const session = req.session as { selectedBotProfileId?: number | null } | null | undefined;
    const selection = resolveSelectedBot(
      profiles,
      (req.query as { bot?: string } | undefined)?.bot,
      session?.selectedBotProfileId ?? null,
    );
    return { profiles, selection };
  }

  const script = html`<script src="/assets/admin-music.js" defer></script>`;

  /* ── LIBRARY ─────────────────────────────────────────────────────────────── */

  interface LibraryQuery {
  /** Adding, as a page of its own. */
  add?: string;
    bot?: string;
    saved?: string;
    ok?: string;
    error?: string;
    /** How many tracks were just added: the line after an upload says what to do next. */
    added?: string;
    q?: string;
    kind?: string;
    genre?: string;
    state?: string;
    sort?: string;
  }

  app.get<{ Querystring: LibraryQuery }>(LIBRARY, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const { profiles, selection } = await botFor(req);
    const data = await sectionData();
    const q = req.query;

    const inPlaylists = new Map<number, { id: number; name: string }[]>();
    for (const pl of data.playlists) {
      for (const id of pl.trackIds) {
        const list = inPlaylists.get(id) ?? [];
        list.push({ id: pl.id, name: pl.name });
        inPlaylists.set(id, list);
      }
    }
    // A song is offered to a public slideshow when it is released here, or when a bot that
    // is switched on was given a playlist holding it. The same rule the public read applies.
    const enabledBots = new Set(profiles.filter((b) => b.enabled).map((b) => b.id));
    const playedLists = new Set(data.assignments.filter((a) => enabledBots.has(a.botId)).map((a) => a.playlistId));
    const throughPlaylist = (id: number): boolean => (inPlaylists.get(id) ?? []).some((p) => playedLists.has(p.id));

    const needle = (q.q ?? '').trim().toLowerCase();
    const genres = [...new Set(data.tracks.map((t) => t.genre).filter((g): g is string => g !== null && g !== ''))].sort(
      (a, b) => a.localeCompare(b),
    );
    let shown = data.tracks.filter((t) => {
      if (needle && ![t.title, t.artist ?? '', t.album ?? '', t.file].some((v) => v.toLowerCase().includes(needle))) return false;
      if (q.kind && t.kind !== q.kind) return false;
      if (q.genre && (t.genre ?? '') !== q.genre) return false;
      if (q.state === 'nocover' && t.cover) return false;
      if (q.state === 'novideo' && !(t.cover && t.vid === 0)) return false;
      if (q.state === 'video' && t.vid === 0) return false;
      if (q.state === 'nopl' && (inPlaylists.get(t.id) ?? []).length > 0) return false;
      if (q.state === 'nodur' && t.dur !== null) return false;
      if (q.state === 'public' && !t.pub) return false;
      return true;
    });
    const sort = q.sort ?? 'title';
    shown = [...shown].sort((a, b) =>
      sort === 'artist'
        ? (a.artist ?? '').localeCompare(b.artist ?? '') || a.title.localeCompare(b.title)
        : sort === 'newest'
          ? b.up.localeCompare(a.up) || b.id - a.id
          : sort === 'plays'
            ? b.plays - a.plays || a.title.localeCompare(b.title)
            : sort === 'length'
              ? (b.dur ?? 0) - (a.dur ?? 0)
              : a.title.localeCompare(b.title),
    );
    const filtered = Boolean(needle || q.kind || q.genre || q.state);

    // AFTER AN UPLOAD. A track in the library is not played, and the line that says it arrived
    // is the moment somebody believes it is: so it says what is still to do, with the way there.
    // It stands in the Tracks section, because that is where the page comes back to.
    const addedCount = /^[0-9]{1,4}$/.test(q.added ?? '') ? Number(q.added) : 0;
    const justAdded =
      addedCount > 0
        ? notice(
            'ok',
            q.ok && q.ok !== '1'
              ? q.ok
              : addedCount === 1
                ? 'One track was added to the library'
                : `${String(addedCount)} tracks were added to the library`,
            html`${addedCount === 1 ? 'It is' : 'They are'} not played yet: she plays only what is in a playlist that
              a bot was given. Tick ${addedCount === 1 ? 'it' : 'them'} below and put
              ${addedCount === 1 ? 'it' : 'them'} into a playlist, then give that playlist to a bot.`,
            html`<a class="tb" href="${PLAYLISTS}">Playlists</a> <a class="tb" href="${ASSIGNMENTS}">Who plays what</a>`,
          )
        : html``;

    // The switch for this bot, as a line. With no ability service there is nothing to say.
    const hasAbilities = (plugins as typeof plugins | undefined) !== undefined;
    const state = hasAbilities
      ? section({
          title: 'On or off',
          id: 'state',
          scope: 'bot',
          botName: selection.selectedName,
          purpose: 'Whether a bot plays music is set per bot, on the All abilities page.',
          rows: [
            await abilityStateRow(
              ctx,
              selection,
              MUSIC_ID,
              'She does not understand a request for music at all while it is off.',
              { csrf, page: LIBRARY, anchor: 'state' },
            ),
          ],
        })
      : '';

    const adder: Adder = {
      id: 'add',
      label: 'Add tracks',
      page: 'abilities:music',
      at: LIBRARY,
      lead: html`Title, artist, album, genre and often the cover are read from the file itself. Up to
        ${mb(TRACK_MAX_BYTES)} for each file. A track in the library is not played yet: she plays only what is in a
        playlist that a bot was given.`,
      action: '/music/tracks/upload',
      csrf,
      formId: 'mus-upload',
      save: 'Add to the library',
      hidden: { imageData: '', fileName: '', coverData: '', returnTo: `${LIBRARY}#tracks` },
      rows: [
        row({
          label: 'Files',
          id: 'add-files',
          hint: 'One file or several. Each is sent by itself, one after the other.',
          control: html`<span class="fw"
              ><input class="fd" type="file" accept="audio/*" multiple data-mus-files data-max-bytes="${String(TRACK_MAX_BYTES)}"
            /></span>
            <span class="rh ab-nojs" style="flex-basis:100%"
              >Adding a file needs JavaScript in this browser: the panel reads the file and sends it as text inside
              the form.</span
            >
            <span class="rh" style="flex-basis:100%" data-mus-status aria-live="polite"></span>`,
          free: true,
        }),
        row({
          label: 'What it is',
          id: 'add-kind',
          hint: html`A spot is advertising. Spots she plays by herself are counted apart from everything else: a room gets
            its own number of spots a day, set under <a href="${STORAGE}#unasked">Storage and limits</a>. Only a song
            can be the song of a public slideshow.`,
          control: field.select('kind', 'music', KIND_OPTIONS),
        }),
        row({
          label: 'May be played publicly',
          id: 'add-public',
          hint: html`Releases a song for the slideshow of a public stream as soon as it is added. Which song a stream
            plays is chosen on the stream, under <a href="/publishing/streams">Streams and embeds</a>.`,
          control: {
            ...field.toggle('publicPlay', false, { value: '1' }),
            html: html`<input type="hidden" name="publicPlay" value="0" />${field.toggle('publicPlay', false, { value: '1' }).html}`,
          },
        }),
      ],
      more: [
        row({
          label: 'Title',
          id: 'add-title',
          hint: 'Used when one file is added. Empty means the title in the file, or its name.',
          control: field.text('title', '', { maxlength: 200 }),
        }),
        row({
          label: 'Artist',
          id: 'add-artist',
          hint: 'Empty means the artist in each file. Filled in, it holds for every file added now.',
          control: field.text('artist', '', { maxlength: 200 }),
        }),
        row({
          label: 'Album',
          id: 'add-album',
          hint: 'Empty means the album in each file.',
          control: field.text('album', '', { maxlength: 200 }),
        }),
        row({
          label: 'Genre',
          id: 'add-genre',
          hint: 'Empty means the genre in each file. She can only name a genre the library holds.',
          control: field.text('genre', '', { maxlength: 80 }),
        }),
        row({
          label: 'Cover picture',
          id: 'add-cover',
          hint: `A picture for every file added now. It is used instead of the picture in the file. Up to ${mb(COVER_MAX_BYTES)}.`,
          control: html`<span class="fw"><input class="fd" type="file" accept="image/*" data-mus-cover data-max-bytes="${String(COVER_MAX_BYTES)}" /></span>`,
          free: true,
        }),
      ],
    };
    if (q.add !== undefined) {
      reply.type('text/html');
      return page({ title: adder.label, active: 'abilities:music', csrfToken: csrf, head: script, body: addPage(adder, q.error) });
    }

    const filterBar = html`<form method="get" action="${LIBRARY}" class="ab-filter">
      <span class="fw ab-grow"
        ><input class="fd" type="search" name="q" value="${q.q ?? ''}" placeholder="Title, artist, album or file" aria-label="Search the library"
      /></span>
      <span class="fw"
        ><select class="fd" name="kind" aria-label="What it is">
          <option value="">Every kind</option>
          ${KIND_OPTIONS.map(([v, label]) => html`<option value="${v}" ${q.kind === v ? raw('selected') : ''}>${label}</option>`)}
        </select></span
      >
      <span class="fw"
        ><select class="fd" name="genre" aria-label="Genre">
          <option value="">Every genre</option>
          ${genres.map((g) => html`<option value="${g}" ${q.genre === g ? raw('selected') : ''}>${g}</option>`)}
        </select></span
      >
      <span class="fw"
        ><select class="fd" name="state" aria-label="Which tracks">
          ${(
            [
              ['', 'All tracks'],
              ['public', 'Released for the slideshow'],
              ['nopl', 'In no playlist'],
              ['nocover', 'Without a cover'],
              ['novideo', 'Cover, video not built'],
              ['video', 'Video built'],
              ['nodur', 'Length unknown'],
            ] as const
          ).map(([v, label]) => html`<option value="${v}" ${(q.state ?? '') === v ? raw('selected') : ''}>${label}</option>`)}
        </select></span
      >
      <span class="fw"
        ><select class="fd" name="sort" aria-label="Order">
          ${(
            [
              ['title', 'By title'],
              ['artist', 'By artist'],
              ['newest', 'Newest first'],
              ['plays', 'Most played first'],
              ['length', 'Longest first'],
            ] as const
          ).map(([v, label]) => html`<option value="${v}" ${sort === v ? raw('selected') : ''}>${label}</option>`)}
        </select></span
      >
      <button type="submit" class="bt b2">Show</button>
      ${filtered ? html`<a class="tb" href="${LIBRARY}#tracks">Show all</a>` : ''}
    </form>`;

    const returnHere = `${LIBRARY}#tracks`;
    const slideshowCell = (t: TrackView): SafeHtml => {
      if (t.kind !== 'music') return html`<span class="mut sm">Only a song</span>`;
      const flip = actionForm({
        action: `/music/tracks/${String(t.id)}/meta`,
        csrf,
        label: t.pub ? 'Withdraw' : 'Release',
        small: true,
        fields: {
          kind: t.kind,
          title: t.title,
          artist: t.artist ?? '',
          album: t.album ?? '',
          genre: t.genre ?? '',
          publicPlay: t.pub ? '0' : '1',
          returnTo: returnHere,
        },
      });
      return html`<div class="ab-stack">
        ${t.pub ? tag('Released', 'on') : throughPlaylist(t.id) ? tag('Through a playlist') : tag('Not released', 'off')} ${flip}
      </div>`;
    };

    const trackRows = shown.map(
      (t) => html`<tr id="track-${String(t.id)}">
        <td><input type="checkbox" name="trackIds" value="${String(t.id)}" form="mus-bulk" aria-label="Tick ${t.title}" /></td>
        <td>
          <div class="ab-tt">
            ${coverThumb(t)} ${playButton(t)}
            <span class="ab-tn"
              ><a href="${trackPage(t.id)}"><strong>${t.title}</strong></a
              ><span class="mut sm">${[t.artist, t.album].filter(Boolean).join(', ') || 'no artist'}</span
              ><span class="mut sm"
                >${[
                  KIND_LABEL[t.kind],
                  t.genre,
                  t.dur === null ? 'length unknown' : mmss(t.dur),
                  t.plays === 1 ? 'played once' : `played ${String(t.plays)} times`,
                ]
                  .filter(Boolean)
                  .join(', ')}</span
              ></span
            >
          </div>
        </td>
        <td class="sm">
          ${(inPlaylists.get(t.id) ?? []).length === 0
            ? html`<span class="mut">none</span>`
            : (inPlaylists.get(t.id) ?? []).map((p, i) => html`${i > 0 ? ', ' : ''}<a href="${playlistPage(p.id)}">${p.name}</a>`)}
        </td>
        <td>${slideshowCell(t)}</td>
        <td><a class="tb" href="${trackPage(t.id)}">Edit</a></td>
      </tr>`,
    );

    const tracksSection = section({
      title: 'Tracks',
      id: 'tracks',
      scope: 'all',
      purpose: html`Everything in the library. A song that is released can be chosen as the song of a public
        slideshow, on the stream it belongs to under <a href="/publishing/streams">Streams and embeds</a>. A song is
        also offered there while a bot that is switched on plays a playlist holding it. Edit opens the track: its
        words, its cover and its file.`,
      body: html`${justAdded}
        <div class="cb">${filterBar}</div>
        ${data.tracks.length === 0
          ? html`<div class="cb mut">The library is empty. Add the first track at the top right.</div>`
          : shown.length === 0
            ? html`<div class="cb mut">No track fits this search. <a href="${LIBRARY}#tracks">Show all</a></div>`
            : html`${table(['', 'Track', 'In playlists', 'Public slideshow', ''], trackRows, 600)}
                <div class="cb mut sm">
                  ${String(shown.length)} of ${String(data.tracks.length)} track(s).
                </div>
                <form method="post" action="/music/playlists/add-tracks" id="mus-bulk" class="ab-bulk">
                  <input type="hidden" name="_csrf" value="${csrf}" />
                  <input type="hidden" name="returnTo" value="${returnHere}" />
                  ${data.playlists.length === 0
                    ? html`<span class="mut"
                        >To put ticked tracks into a playlist, <a href="${PLAYLISTS}?add=1">create a playlist</a> first.</span
                      >`
                    : html`<label class="ab-bl" for="mus-bulk-pl">Put the ticked tracks into</label>
                        <span class="fw"
                          ><select class="fd" name="playlistId" id="mus-bulk-pl">
                            ${data.playlists.map((p) => html`<option value="${String(p.id)}">${p.name}</option>`)}
                          </select></span
                        >
                        <button type="submit" class="bt b2">${symbolFor('Add to the playlist')}Add to the playlist</button>
                        <button type="button" class="tb ab-js" data-mus-tick-all>Tick all shown</button>`}
                </form>`}`,
    });

    const island = html`<script type="application/json" id="music-data">${raw(
      JSON.stringify({
        csrf,
        page: 'library',
        trackMaxBytes: TRACK_MAX_BYTES,
        encodeVersion: ENCODE_VERSION,
        ...data,
      }).replace(/</g, '\\u003c'),
    )}</script>`;

    reply.type('text/html');
    return page({
      title: 'Music library',
      active: 'abilities:music',
      csrfToken: csrf,
      botSwitcher: { ...selection, returnTo: LIBRARY },
      head: script,
      body: html`${pageHead('abilities:music', { tab: 'library', add: addButton(adder) })}${addedCount > 0 ? '' : flash(q)}${island}${state}${tracksSection}${addScreen(adder)}`,
    });
  });

  /* ── ONE TRACK ───────────────────────────────────────────────────────────── */

  app.get<{ Params: { id: string }; Querystring: { saved?: string; ok?: string; error?: string; bot?: string } }>(
    `${LIBRARY}/tracks/:id`,
    async (req, reply) => {
      const csrf = req.session?.csrfToken ?? '';
      const id = Number.parseInt(req.params.id, 10);
      const data = await sectionData();
      const t = data.tracks.find((x) => x.id === id);
      if (t === undefined) return reply.redirect(refused(`${LIBRARY}#tracks`, 'No such track.'));
      const { selection } = await botFor(req);
      const here = trackPage(t.id);
      const lists = data.playlists.filter((p) => p.trackIds.includes(t.id));

      const details = section({
        title: 'What it is called',
        id: 'details',
        scope: 'all',
        purpose: 'The words she uses for this track, and what she finds it by when a member asks.',
        form: { action: `/music/tracks/${String(t.id)}/meta`, csrf, hidden: { returnTo: `${here}#details` } },
        rows: [
          row({ label: 'Title', control: field.text('title', t.title, { maxlength: 200, required: true }) }),
          row({ label: 'Artist', control: field.text('artist', t.artist ?? '', { maxlength: 200 }) }),
          row({ label: 'Album', control: field.text('album', t.album ?? '', { maxlength: 200 }) }),
          row({
            label: 'Genre',
            hint: 'She can only name a genre the library holds.',
            control: field.text('genre', t.genre ?? '', { maxlength: 80 }),
          }),
          row({
            label: 'What it is',
            hint: html`A spot is advertising. Spots she plays by herself are counted apart from everything else: a room gets
            its own number of spots a day, set under <a href="${STORAGE}#unasked">Storage and limits</a>. Only a song
            can be the song of a public slideshow.`,
            control: field.select('kind', t.kind, KIND_OPTIONS),
          }),
          row({
            label: 'May be played publicly',
            hint: html`Releases this song for the slideshow of a public stream. Which song a stream plays is chosen on
              the stream, under <a href="/publishing/streams">Streams and embeds</a>. Off, a visitor hears it only
              while a bot that is switched on plays a playlist holding it.`,
            ...(t.kind !== 'music' ? { warn: 'Only a song can be played publicly. This is not a song.' } : {}),
            control: {
              ...field.toggle('publicPlay', t.pub, { value: '1' }),
              html: html`<input type="hidden" name="publicPlay" value="0" />${field.toggle('publicPlay', t.pub, { value: '1' }).html}`,
            },
          }),
        ],
      });

      const cover = section({
        title: 'Cover',
        id: 'cover',
        scope: 'all',
        purpose:
          'The cover decides how she sends the track, and that is not a setting: with a cover it goes out as a video showing the cover, without one as a line with the title and a voice player.',
        body: html`<div class="cb ab-cover">
          ${t.cover
            ? html`<img class="ab-cov-big" src="/music/tracks/${String(t.id)}/cover.jpg" alt="Cover of ${t.title}" width="160" height="160" />`
            : html`<span class="ab-cov-big ab-cov-none" aria-hidden="true"></span>`}
          <form
            method="post"
            action="/music/tracks/${String(t.id)}/cover"
            data-image-upload
            data-max-bytes="${String(COVER_MAX_BYTES)}"
            data-upload-ready=" is ready. It is stored as a JPEG."
            class="ab-up"
          >
            <input type="hidden" name="_csrf" value="${csrf}" />
            <input type="hidden" name="imageData" value="" />
            <input type="hidden" name="returnTo" value="${here}#cover" />
            <span class="fw"><input class="fd" type="file" accept="image/*" aria-label="Cover picture" /></span>
            <span class="rh" data-image-upload-status
              >${t.cover ? 'Choose a picture to replace the cover.' : 'No cover yet. Choose a picture.'} Up to
              ${mb(COVER_MAX_BYTES)}.</span
            >
            <span class="rh ab-nojs">Choosing a picture needs JavaScript in this browser.</span>
            <button type="submit" class="bt b2">${t.cover ? 'Replace the cover' : 'Add the cover'}</button>
          </form>
        </div>`,
      });

      const video = section({
        title: 'The video she sends',
        id: 'video',
        scope: 'all',
        purpose:
          'A track with a cover is sent as a video: the cover as its picture and the sound exactly as you uploaded it. The video is built once and kept, so sending is quick.',
        rows: [
          !t.cover
            ? row({
                label: 'No video',
                id: 'video-state',
                hint: 'There is no cover, so there is nothing to build. She sends this track as a line with the title and a voice player.',
                control: html`<a class="tb" href="#cover">Add a cover</a>`,
                free: true,
              })
            : t.vid > 0
              ? row({
                  label: 'Built',
                  id: 'video-state',
                  hint: `${mb(t.vid)}, built ${t.vidAt || 'at an unknown time'}.`,
                  control: html`<div class="ab-acts">
                    ${actionForm({ action: `/music/tracks/${String(t.id)}/encode`, csrf, label: 'Build it again', fields: { returnTo: `${here}#video` } })}
                    ${actionForm({
                      action: `/music/tracks/${String(t.id)}/encode/delete`,
                      csrf,
                      label: 'Delete the video',
                      tone: 'danger',
                      fields: { returnTo: `${here}#video` },
                      confirm: {
                        ask: 'Delete the built video? The track and its cover stay.',
                        yes: 'Yes, delete it',
                        done: 'Deleted',
                      },
                    })}
                  </div>`,
                  free: true,
                })
              : row({
                  label: 'Not built',
                  id: 'video-state',
                  hint: 'A video is built in the background after a cover is added. If this still says not built after a few minutes, build it here.',
                  control: actionForm({ action: `/music/tracks/${String(t.id)}/encode`, csrf, label: 'Build it now', fields: { returnTo: `${here}#video` } }),
                  free: true,
                }),
        ],
      });

      const file = section({
        title: 'The file',
        id: 'file',
        scope: 'all',
        purpose: 'What was uploaded. It is kept byte for byte.',
        body: html`<div class="cb">
          <p class="ab-js" style="margin:0 0 12px">${playButton(t)} <span class="mut sm">Listen to it in the panel. Nobody else hears it, and it is not counted as a play.</span></p>
          ${factList([
            ['File', t.file],
            ['Size', mb(t.size)],
            ['Kind of file', t.mime ?? 'unknown'],
            ['Length', mmss(t.dur)],
            ['Added', t.up || 'unknown'],
            ['Last changed', t.upd || 'unknown'],
            ['Played to members', `${String(t.plays)} time(s)`],
            [
              'In playlists',
              lists.length === 0
                ? html`<span class="mut">none</span>`
                : html`${lists.map((p, i) => html`${i > 0 ? ', ' : ''}<a href="${playlistPage(p.id)}">${p.name}</a>`)}`,
            ],
          ])}
        </div>`,
      });

      const remove = section({
        title: 'Delete this track',
        id: 'delete',
        scope: 'all',
        purpose:
          'Deletes the file, its cover and its video, takes the track out of every playlist, and deletes the record of its plays. It cannot be undone.',
        rows: [
          row({
            label: t.title,
            id: 'delete-track',
            hint: 'The file, its cover and its video.',
            control: actionForm({
              action: `/music/tracks/${String(t.id)}/delete`,
              csrf,
              label: 'Delete the track',
              tone: 'danger',
              fields: { returnTo: `${LIBRARY}#tracks` },
              confirm: {
                ask: `Delete "${t.title}"? The file, its cover and its video are gone for good.`,
                yes: 'Yes, delete it',
                done: 'Deleted',
              },
            }),
          }),
        ],
      });

      reply.type('text/html');
      return page({
        title: t.title,
        active: 'abilities:music',
        csrfToken: csrf,
        botSwitcher: { ...selection, returnTo: here },
        head: html`${script}<script src="/assets/admin-image-upload.js" defer></script>`,
        body: html`${pageHead('abilities:music', {
          title: t.title,
          purpose: [t.artist, t.album].filter(Boolean).join(', ') || 'A track in the library.',
          back: { href: `${LIBRARY}#track-${String(t.id)}`, label: 'Music library' },
        })}${flash(req.query)}${details}${cover}${video}${file}${remove}`,
      });
    },
  );

  /* ── PLAYLISTS ───────────────────────────────────────────────────────────── */

  app.get<{ Querystring: { bot?: string; saved?: string; ok?: string; error?: string; add?: string } }>(PLAYLISTS, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const { selection } = await botFor(req);
    const data = await sectionData();
    const byId = new Map(data.tracks.map((t) => [t.id, t]));

    const rows = data.playlists.map((p) => {
      const tracks = p.trackIds.map((id) => byId.get(id)).filter((t): t is TrackView => t !== undefined);
      const known = tracks.filter((t) => t.dur !== null);
      const length = tracks.length === 0 ? 'empty' : `${mmss(known.reduce((n, t) => n + (t.dur ?? 0), 0))}${known.length < tracks.length ? ' and more' : ''}`;
      const holders = data.assignments.filter((a) => a.playlistId === p.id);
      return html`<tr id="playlist-${String(p.id)}">
        <td>
          <div class="ab-tt">
            ${tracks.length > 0
              ? html`<button
                  type="button"
                  class="ab-play ab-js"
                  data-play-queue="${p.name}"
                  data-tracks="${JSON.stringify(tracks.map((t) => ({ id: t.id, title: t.title, artist: t.artist ?? '' })))}"
                  aria-label="Play ${p.name}"
                >
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M8 5l11 7-11 7z" /></svg>
                </button>`
              : ''}
            <a href="${playlistPage(p.id)}"><strong>${p.name}</strong></a>
          </div>
        </td>
        <td>${String(tracks.length)}</td>
        <td class="sm">${length}</td>
        <td class="sm">${holders.length === 0 ? html`<span class="mut">no bot</span>` : holders.map((a) => a.bot).join(', ')}</td>
        <td><a class="tb" href="${playlistPage(p.id)}">Open</a></td>
      </tr>`;
    });

    const list = section({
      title: 'Playlists',
      id: 'playlists',
      scope: 'all',
      purpose: html`A playlist is what a bot is given: she finds and plays only tracks in a playlist she was given.
        Open one to put it in order, add tracks or rename it. Which bot plays which is under
        <a href="${ASSIGNMENTS}">Who plays what</a>.`,
      body:
        data.playlists.length === 0
          ? html`<div class="cb mut">There is no playlist yet. Add the first one at the top right.</div>`
          : table(['Playlist', 'Tracks', 'Length', 'Played by', ''], rows, 640),
    });

    const adder: Adder = {
      id: 'new',
      label: 'Add a playlist',
      lead: 'It starts empty. Tracks are added on its own page, or by ticking them in the library.',
      page: 'abilities:music',
      at: PLAYLISTS,
      action: '/music/playlists/create',
      csrf,
      save: 'Add this playlist',
      hidden: { returnTo: `${PLAYLISTS}#playlists` },
      rows: [
        row({
          label: 'Name',
          id: 'new-name',
          hint: 'Two playlists cannot have the same name.',
          control: field.text('name', '', { maxlength: 120, required: true, placeholder: 'Evening set' }),
        }),
      ],
    };
    if (req.query.add !== undefined) {
      reply.type('text/html');
      return page({ title: adder.label, active: 'abilities:music', csrfToken: csrf, body: addPage(adder, req.query.error) });
    }

    reply.type('text/html');
    return page({
      title: 'Playlists',
      active: 'abilities:music',
      csrfToken: csrf,
      botSwitcher: { ...selection, returnTo: PLAYLISTS },
      head: script,
      body: html`${pageHead('abilities:music', { tab: 'playlists', add: addButton(adder) })}${flash(req.query)}${list}${addScreen(adder)}`,
    });
  });

  /* ── ONE PLAYLIST ────────────────────────────────────────────────────────── */

  app.get<{ Params: { id: string }; Querystring: { saved?: string; ok?: string; error?: string; bot?: string } }>(
    `${PLAYLISTS}/:id`,
    async (req, reply) => {
      const csrf = req.session?.csrfToken ?? '';
      const id = Number.parseInt(req.params.id, 10);
      const data = await sectionData();
      const p = data.playlists.find((x) => x.id === id);
      if (p === undefined) return reply.redirect(refused(`${PLAYLISTS}#playlists`, 'No such playlist.'));
      const { selection } = await botFor(req);
      const here = playlistPage(p.id);
      const byId = new Map(data.tracks.map((t) => [t.id, t]));
      const tracks = p.trackIds.map((tid) => byId.get(tid)).filter((t): t is TrackView => t !== undefined);
      const others = data.tracks.filter((t) => !p.trackIds.includes(t.id));
      const holders = data.assignments.filter((a) => a.playlistId === p.id);
      const moved = (from: number, to: number): string => {
        const ids = tracks.map((t) => t.id);
        const [one] = ids.splice(from, 1);
        if (one !== undefined) ids.splice(to, 0, one);
        return ids.join(',');
      };

      const name = section({
        title: 'Name',
        id: 'name',
        scope: 'all',
        form: { action: `/music/playlists/${String(p.id)}/rename`, csrf, hidden: { returnTo: `${here}#name` } },
        rows: [
          row({
            label: 'Name',
            hint: 'What the playlist is called in the panel. Members do not see it.',
            control: field.text('name', p.name, { maxlength: 120, required: true }),
          }),
        ],
      });

      const order = section({
        title: 'Tracks, in order',
        id: 'tracks',
        scope: 'all',
        purpose:
          'The order holds when a member asks for a place in the playlist. On a rhythm she picks at random, every track once before any repeats; that is not a setting.',
        body:
          tracks.length === 0
            ? html`<div class="cb mut">This playlist is empty. Add tracks below.</div>`
            : table(
                ['', 'Track', 'Length', 'Move', ''],
                tracks.map(
                  (t, i) => html`<tr>
                    <td class="mut sm">${String(i + 1)}</td>
                    <td>
                      <div class="ab-tt">
                        ${coverThumb(t)} ${playButton(t)}
                        <span class="ab-tn"
                          ><a href="${trackPage(t.id)}"><strong>${t.title}</strong></a
                          ><span class="mut sm">${t.artist ?? 'no artist'}</span></span
                        >
                      </div>
                    </td>
                    <td class="sm">${mmss(t.dur)}</td>
                    <td>
                      <div class="ab-acts">
                        ${actionForm({
                          action: `/music/playlists/${String(p.id)}/order`,
                          csrf,
                          label: 'Up',
                          small: true,
                          disabled: i === 0,
                          fields: { trackIds: moved(i, i - 1), returnTo: `${here}#tracks` },
                        })}
                        ${actionForm({
                          action: `/music/playlists/${String(p.id)}/order`,
                          csrf,
                          label: 'Down',
                          small: true,
                          disabled: i === tracks.length - 1,
                          fields: { trackIds: moved(i, i + 1), returnTo: `${here}#tracks` },
                        })}
                      </div>
                    </td>
                    <td>
                      ${actionForm({
                        action: `/music/playlists/${String(p.id)}/remove-track`,
                        csrf,
                        label: 'Take out',
                        small: true,
                        fields: { trackId: t.id, returnTo: `${here}#tracks` },
                      })}
                    </td>
                  </tr>`,
                ),
                640,
              ),
      });

      const add = section({
        title: 'Add tracks',
        id: 'add',
        scope: 'all',
        purpose: 'Every track of the library that is not in this playlist yet. Tick the ones to add; they go to the end.',
        body:
          data.tracks.length === 0
            ? html`<div class="cb mut">The library is empty. <a href="${LIBRARY}?add=1">Add a track</a> first.</div>`
            : others.length === 0
              ? html`<div class="cb mut">Every track of the library is in this playlist.</div>`
              : html`<form method="post" action="/music/playlists/add-tracks">
                  <input type="hidden" name="_csrf" value="${csrf}" />
                  <input type="hidden" name="playlistId" value="${String(p.id)}" />
                  <input type="hidden" name="returnTo" value="${here}#tracks" />
                  ${table(
                    ['', 'Track', 'What it is', 'Length'],
                    others.map(
                      (t) => html`<tr>
                        <td><input type="checkbox" name="trackIds" value="${String(t.id)}" aria-label="Tick ${t.title}" /></td>
                        <td><strong>${t.title}</strong> <span class="mut sm">${t.artist ?? ''}</span></td>
                        <td class="sm">${KIND_LABEL[t.kind]}${t.genre ? `, ${t.genre}` : ''}</td>
                        <td class="sm">${mmss(t.dur)}</td>
                      </tr>`,
                    ),
                    560,
                  )}
                  <div class="sa"><button type="submit" class="bt b1">${symbolFor('Add the ticked tracks')}Add the ticked tracks</button></div>
                </form>`,
      });

      const who = section({
        title: 'Who plays it',
        id: 'who',
        scope: 'Each bot by itself',
        rows: [
          row({
            label: holders.length === 0 ? 'No bot plays this playlist' : holders.map((a) => a.bot).join(', '),
            id: 'who-plays',
            hint:
              holders.length === 0
                ? 'Until a bot is given it, nobody hears these tracks from her.'
                : 'These bots find and play the tracks of this playlist.',
            control: html`<a class="tb" href="${ASSIGNMENTS}">Who plays what</a>`,
            free: true,
          }),
        ],
      });

      const remove = section({
        title: 'Delete this playlist',
        id: 'delete',
        scope: 'all',
        purpose: `The tracks stay in the library. ${holders.length === 0 ? 'No bot plays it.' : `${holders.map((a) => a.bot).join(', ')} will no longer have it.`} It cannot be undone.`,
        rows: [
          row({
            label: p.name,
            id: 'delete-playlist',
            hint: 'The list alone. No track is deleted.',
            control: actionForm({
              action: `/music/playlists/${String(p.id)}/delete`,
              csrf,
              label: 'Delete the playlist',
              tone: 'danger',
              fields: { returnTo: `${PLAYLISTS}#playlists` },
              confirm: {
                ask: `Delete "${p.name}"? The list is gone for good, its tracks stay in the library.`,
                yes: 'Yes, delete it',
                done: 'Deleted',
              },
            }),
          }),
        ],
      });

      reply.type('text/html');
      return page({
        title: p.name,
        active: 'abilities:music',
        csrfToken: csrf,
        botSwitcher: { ...selection, returnTo: here },
        head: script,
        body: html`${pageHead('abilities:music', {
          title: p.name,
          purpose: `${String(tracks.length)} track(s). A playlist is what a bot is given to play from.`,
          back: { href: `${PLAYLISTS}#playlist-${String(p.id)}`, label: 'Playlists' },
        })}${flash(req.query)}${name}${order}${add}${who}${remove}`,
      });
    },
  );

  /* ── WHO PLAYS WHAT ──────────────────────────────────────────────────────── */

  app.get<{ Querystring: { bot?: string; saved?: string; ok?: string; error?: string; add?: string } }>(ASSIGNMENTS, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const { profiles, selection } = await botFor(req);
    const data = await sectionData();

    // NAME FIRST, NUMBER BESIDE IT (CCB-S5-041): the room a bot is in, by the name the room
    // index knows, with the group number she uses for it. The number belongs to one bot.
    //
    // A CHANNEL IS LEFT OUT. Nobody talks in a channel and a bot cannot play into one, so
    // offering it here is offering a room that can never get a track. An assignment that
    // already names one keeps its number in the list below, so nothing is changed by looking.
    const listOf = new Map<number, GroupList>();
    for (const id of new Set(data.assignments.map((a) => a.botId))) listOf.set(id, await groupsOf(db, id));

    const ordered = [...data.assignments].sort(
      (a, b) => Number(b.botId === selection.selectedId) - Number(a.botId === selection.selectedId) || a.bot.localeCompare(b.bot),
    );

    const blocks = ordered.map((a) => {
      const list = listOf.get(a.botId) ?? { known: false, current: [], left: [], channels: new Set<number>() };
      const here = `${ASSIGNMENTS}#a-${String(a.id)}`;
      const options: SelectOption[] = [['', 'Choose a room'], ...groupSelectOptions(list, a.dest)];
      const room: Control =
        list.known
          ? field.select('destGroupId', a.dest === null ? '' : String(a.dest), options)
          : numberOrEmpty('destGroupId', a.dest, 1, 2_000_000_000, 'group number');
      // The two actions are forms of their own, so they stand AFTER the section: a form
      // inside the section's form would be dropped by the browser and send the rhythm instead.
      const settings = section({
        title: `${a.bot}: ${a.playlist}`,
        id: `a-${String(a.id)}`,
        scope: 'bot',
        botName: a.bot,
        aside: a.mode === 'cadence' ? tag('On a rhythm', 'on') : tag('Only when asked'),
        purpose: html`${a.bot} finds and plays the tracks of
          <a href="${playlistPage(a.playlistId)}">${a.playlist}</a> when a member asks.
          ${a.mode === 'cadence'
            ? `She also plays one by herself on the rhythm below.${a.last ? ` The last one went out ${a.last}.` : ' None has gone out yet.'}`
            : 'She plays nothing by herself. To change that, choose a room and at least one of the two rhythms, and save.'}`,
        form: { action: `/music/assignments/${String(a.id)}/cadence`, csrf, hidden: { returnTo: here } },
        rows: [
          row({
            label: 'Room she plays into',
            id: `a-${String(a.id)}-room`,
            hint:
              list.known
                ? 'One of the groups this bot is in. Channels are not listed, and a group it is no longer in cannot be chosen.'
                : 'The rooms of this bot are not known while she is not running, so the room is given by its group number.',
            ...(a.dest !== null && list.left.some((g) => g.groupId === a.dest) && list.known
              ? { warn: 'This bot is no longer in the room it was given, so nothing is played there. Choose another one.' }
              : {}),
            control: room,
          }),
          row({
            label: 'A track every so many minutes',
            id: `a-${String(a.id)}-minutes`,
            hint: 'From 1 to 10080, which is a week. Empty means time alone never starts a track.',
            control: numberOrEmpty('intervalMinutes', a.mins, 1, 10080, 'minutes'),
          }),
          row({
            label: 'A track every so many messages',
            id: `a-${String(a.id)}-messages`,
            hint: 'Counted over what members write in that room, from 1 to 10000. With both filled in, whichever comes first starts a track.',
            control: numberOrEmpty('messageCount', a.msgs, 1, 10000, 'messages'),
          }),
        ],
      });
      return html`${settings}
        <div class="sa ab-after" id="a-${String(a.id)}-actions">
          ${a.mode === 'cadence'
            ? actionForm({
                action: `/music/assignments/${String(a.id)}/onrequest`,
                csrf,
                label: 'Play only when asked',
                fields: { returnTo: here },
              })
            : ''}
          ${actionForm({
            action: `/music/assignments/${String(a.id)}/delete`,
            csrf,
            label: 'Take the playlist away',
            tone: 'danger',
            fields: { returnTo: ASSIGNMENTS },
            confirm: {
              ask: `Take ${a.playlist} away from ${a.bot}? The playlist and its tracks stay.`,
              yes: 'Yes, take it away',
              done: 'Taken away',
            },
          })}
        </div>`;
    });

    const cannotGive =
      profiles.length === 0
        ? html`There is no bot yet. <a href="/engine/bot-setup?new=1">Create a bot</a> first.`
        : data.playlists.length === 0
          ? html`There is no playlist yet. <a href="${PLAYLISTS}?add=1">Create a playlist</a> first.`
          : null;

    const adder: Adder = {
      id: 'give',
      label: 'Give a playlist',
      page: 'abilities:music',
      at: ASSIGNMENTS,
      action: '/music/assign',
      csrf,
      save: 'Give the playlist',
      done: 'Given',
      hidden: { returnTo: ASSIGNMENTS },
      blocked: cannotGive,
      lead:
        'A bot finds and plays only tracks of a playlist it was given. It starts with playing only when a member asks; a rhythm is a second step, set on the playlist once it is given.',
      rows: [
        row({
          label: 'Bot',
          id: 'give-bot',
          control: field.select(
            'botProfileId',
            String(selection.selectedId ?? profiles[0]?.id ?? ''),
            profiles.map((b) => [String(b.id), b.displayName] as const),
          ),
        }),
        row({
          label: 'Playlist',
          id: 'give-playlist',
          control: field.select(
            'playlistId',
            String(data.playlists[0]?.id ?? ''),
            data.playlists.map((p) => [String(p.id), `${p.name} (${String(p.trackIds.length)} tracks)`] as const),
          ),
        }),
      ],
    };
    if (req.query.add !== undefined) {
      reply.type('text/html');
      return page({ title: adder.label, active: 'abilities:music', csrfToken: csrf, body: addPage(adder, req.query.error) });
    }

    const how = section({
      title: 'How playing by herself works',
      id: 'how',
      scope: 'all',
      purpose: 'Fixed in the program and the same for every bot. None of it is a setting.',
      rows: [
        row({
          label: 'Which track comes next',
          id: 'how-next',
          wideText: true,
          hint: 'She picks at random from the playlist, and every track is played once before any is played again. It is worked out from the record of plays.',
        }),
        row({
          label: 'A track a member asks for is always played',
          id: 'how-asked',
          wideText: true,
          hint: html`The daily numbers and the quiet time hold only for what she plays by herself. They are set for all
            bots under <a href="${STORAGE}#unasked">Storage</a>.`,
        }),
        row({
          label: 'One file at a time',
          id: 'how-one',
          wideText: true,
          hint: 'While one track is still on its way into a room, she starts no second one there and says so if asked.',
        }),
      ],
    });

    reply.type('text/html');
    return page({
      title: 'Who plays what',
      active: 'abilities:music',
      csrfToken: csrf,
      botSwitcher: { ...selection, returnTo: ASSIGNMENTS },
      head: script,
      body: html`${pageHead('abilities:music', { tab: 'assignments', add: addButton(adder) })}${flash(req.query)}
      ${blocks.length === 0
        ? notice(
            'plain',
            'No bot was given a playlist yet',
            'That is not a fault: she answers questions about music and plays nothing until one is given at the top right.',
          )
        : blocks}
      ${how}${addScreen(adder)}`,
    });
  });

  /* ── STORAGE ─────────────────────────────────────────────────────────────── */

  app.get<{ Querystring: { bot?: string; saved?: string; ok?: string; error?: string } }>(STORAGE, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const { selection } = await botFor(req);
    const data = await sectionData();
    const settings = plugins.musicSettings();
    const d = MUSIC_DEFAULTS;
    const diag = musicDiagnostics();
    const delivery = fileDeliverySnapshot();

    const kindCount = (k: TrackKind): number => data.tracks.filter((t) => t.kind === k).length;
    const kindLine = TRACK_KINDS.map((k) => `${KIND_LABEL[k].toLowerCase()} ${String(kindCount(k))}`).join(', ');
    const cached = data.tracks.filter((t) => t.vid > 0).length;
    const totalPlays = data.tracks.reduce((n, t) => n + t.plays, 0);

    const genreCounts = new Map<string, number>();
    for (const t of data.tracks) {
      const g = t.genre ?? '(no genre)';
      genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
    }
    const genres = [...genreCounts.entries()].sort((a, b) =>
      a[0] === '(no genre)' ? 1 : b[0] === '(no genre)' ? -1 : a[0].localeCompare(b[0]),
    );
    const topPlayed = [...data.tracks].filter((t) => t.plays > 0).sort((a, b) => b.plays - a.plays).slice(0, 6);

    const skips = Object.entries(diag.skips).filter(([, n]) => n > 0);
    const action = '/music/settings';

    const tiles = statusTiles([
      statusTile('Tracks', String(data.tracks.length), kindLine),
      statusTile('Files and covers', mb(data.usage.orig), 'as you uploaded them'),
      statusTile('Built videos', mb(data.usage.enc), `${String(cached)} of ${String(data.tracks.length)} tracks`),
      statusTile('Plays recorded', String(totalPlays), 'no member is recorded with them'),
    ]);

    const unasked = section({
      title: 'What she may play without being asked',
      id: 'unasked',
      scope: 'all',
      purpose:
        'How much a room gets in a day when nobody asked for it. Songs and spots are counted apart, so a day full of music cannot use up the advertising, or the other way round. A track a member asks for is never counted.',
      form: { action, csrf, hidden: { returnTo: `${STORAGE}#unasked` } },
      rows: [
        row({
          label: 'Tracks a room gets in a day',
          hint: 'Songs, audiobooks and documentaries she plays by herself, for each room.',
          control: field.number('musicDailyCap', settings.musicDailyCap, { def: d.musicDailyCap, min: 1, max: 48, unit: 'a day' }),
        }),
        row({
          label: 'Spots a room gets in a day',
          hint: 'Advertising she plays by herself, for each room.',
          control: field.number('spotDailyCap', settings.spotDailyCap, { def: d.spotDailyCap, min: 1, max: 48, unit: 'a day' }),
        }),
      ],
      advanced: [
        row({
          label: 'Quiet time between two tracks',
          hint: 'The shortest time between two tracks she plays by herself in one room. 0 means none.',
          control: field.number('musicGapMinutes', settings.musicGapMinutes, { def: d.musicGapMinutes, min: 0, max: 1440, unit: 'minutes' }),
        }),
        row({
          label: 'Quiet time between two spots',
          hint: 'The shortest time between two spots in one room. 0 means none.',
          control: field.number('spotGapMinutes', settings.spotGapMinutes, { def: d.spotGapMinutes, min: 0, max: 1440, unit: 'minutes' }),
        }),
      ],
    });

    // This row stands inside the section's own form, so its step is a form of its own that is
    // rendered after the section and tied to the button by id.
    const uploadsState = await abilityStateParts(
      ctx,
      selection,
      MUSIC_UPLOADS_ID,
      'She does not take files from members while it is off.',
      { csrf, page: STORAGE, anchor: 'member-uploads', detached: true },
    );
    const uploads = section({
      title: 'Member uploads',
      id: 'member-uploads',
      scope: 'all',
      purpose:
        'A member sends an MP3 and asks her to make it playable; she sends it back as a player. She does not keep the file, and it never enters the library. A file is taken by its name and by its first bytes, and anything else is refused. Whether a bot does this at all is its own switch.',
      form: { action, csrf, hidden: { returnTo: `${STORAGE}#member-uploads` } },
      rows: [
        uploadsState.row,
        row({
          label: 'Largest file a member may send',
          hint: `A larger file is refused. What you add to the library yourself has its own limit of ${mb(TRACK_MAX_BYTES)} for each file.`,
          control: field.number('memberUploadMb', Math.round(settings.memberUploadMaxBytes / MB), {
            def: Math.round(d.memberUploadMaxBytes / MB),
            min: 1,
            max: 1024,
            unit: 'MB',
          }),
        }),
      ],
    });

    const holds = section({
      title: 'What the library holds',
      id: 'holds',
      scope: 'all',
      purpose:
        'The genres are everything she can say about genre: she cannot name one this list does not show. The plays are counted from the record of plays each time, so deleting a track leaves nothing of it behind.',
      body:
        data.tracks.length === 0
          ? html`<div class="cb mut">The library is empty. <a href="${LIBRARY}?add=1">Add a track</a>.</div>`
          : html`${table(
                ['Genre', 'Tracks'],
                genres.map(([g, n]) => html`<tr><td class="${g === '(no genre)' ? 'mut' : ''}">${g === '(no genre)' ? 'no genre' : g}</td><td>${String(n)}</td></tr>`),
                320,
              )}
              ${topPlayed.length === 0
                ? html`<div class="cb mut">No track was played to a member yet.</div>`
                : table(
                    ['Most played', 'Length', 'Plays'],
                    topPlayed.map(
                      (t) => html`<tr>
                        <td><div class="ab-tt">${playButton(t)} <a href="${trackPage(t.id)}">${t.title}</a></div></td>
                        <td class="sm">${mmss(t.dur)}</td>
                        <td>${String(t.plays)}</td>
                      </tr>`,
                    ),
                    420,
                  )}`,
    });

    const working = section({
      title: 'Is it working',
      id: 'working',
      scope: 'all',
      purpose:
        'Counted in memory since she last started, so all of it is empty after a restart. A slot left out is the limits doing their work, not a fault. A video that could not be built costs the picture and never the track: it goes out as a title and a voice player.',
      body: html`<div class="cb">
        ${factList([
          ['Last look at the rhythms', diag.lastTickAt === null ? 'not since she started' : `${stamp(new Date(diag.lastTickAt))}`],
          ['Tracks she played by herself', String(diag.announcementsSent)],
          [
            'Slots left out',
            skips.length === 0 ? 'none' : skips.map(([k, n]) => `${SKIP_LABEL[k] ?? k}: ${String(n)}`).join(', '),
          ],
          [
            'Last fault',
            diag.lastError === null
              ? 'none since she started'
              : html`<span class="tag tag-warn">fault</span> ${diag.lastError.where}: ${diag.lastError.message}`,
          ],
        ])}
      </div>`,
    });

    const arriving = section({
      title: 'Do the files arrive',
      id: 'arriving',
      scope: 'all',
      purpose:
        'A file that was sent has not arrived yet. A few minutes after every file she sends, the panel asks the SimpleX core what became of it. Counted since she last started.',
      body: html`<div class="cb">
        ${factList([
          ['Files watched', String(delivery.counts.watched)],
          ['Arrived', String(delivery.counts.complete)],
          [
            'Never started to upload',
            delivery.counts.stuck === 0 ? '0' : html`<span class="tag tag-warn">${String(delivery.counts.stuck)}</span>`,
          ],
          [
            'Failed on the way',
            delivery.counts.sendError === 0 ? '0' : html`<span class="tag tag-warn">${String(delivery.counts.sendError)}</span>`,
          ],
          ['Passing warnings', String(delivery.counts.sendWarning)],
        ])}
        ${delivery.entries.length === 0
          ? html`<p class="mut sm" style="margin:12px 0 0">Nothing was recorded since she started.</p>`
          : html`<div style="margin-top:12px">
              ${delivery.entries.slice(0, 10).map(
                (e) => html`<p class="sm" style="margin:0 0 4px">
                  ${fmtTime(e.at, true)}, ${e.outcome}${e.groupId !== null ? `, group ${String(e.groupId)}` : ''}, ${e.label}${e.detail ? `, ${e.detail}` : ''}
                </p>`,
              )}
            </div>`}
      </div>`,
    });

    reply.type('text/html');
    return page({
      title: 'Music storage',
      active: 'abilities:music',
      csrfToken: csrf,
      botSwitcher: { ...selection, returnTo: STORAGE },
      head: script,
      body: html`${pageHead('abilities:music', { tab: 'storage' })}${flash(req.query)}${tiles}${unasked}${uploads}${uploadsState.after}${holds}${working}${arriving}`,
    });
  });

  /* ── THE AUDIO PREVIEW (D-225 route 1) ───────────────────────────────────── */
  //
  // Addressed by track id and never by path (the admin-media rule). Serves the
  // ORIGINAL bytes: the preview must prove what was uploaded, not what was
  // encoded. Answers Range so seeking does not refetch. A preview writes NO
  // row to cinderella_track_plays: a play record means a member received a
  // track, and the console listening is not that.
  app.get<{ Params: { id: string } }>('/music/tracks/:id/audio', async (req, reply) => {
    const id = Number.parseInt(req.params.id, 10);
    const track = Number.isInteger(id) ? await getTrack(db, id) : null;
    if (track === null) return reply.code(404).type('text/plain').send('Not found');
    const info = await stat(track.filePath).catch(() => null);
    if (info === null) return reply.code(404).type('text/plain').send('Not found');
    reply.header('cache-control', 'no-store');
    reply.header('accept-ranges', 'bytes');
    reply.type(track.mime ?? 'audio/mpeg');
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range !== null && (range[1] !== '' || range[2] !== '')) {
      const start = range[1] === '' ? Math.max(0, info.size - Number(range[2])) : Number(range[1]);
      const end = range[2] === '' || range[1] === '' ? info.size - 1 : Math.min(Number(range[2]), info.size - 1);
      if (start >= info.size || start > end) {
        reply.header('content-range', `bytes */${String(info.size)}`);
        return reply.code(416).send();
      }
      reply.code(206);
      reply.header('content-range', `bytes ${String(start)}-${String(end)}/${String(info.size)}`);
      reply.header('content-length', String(end - start + 1));
      return reply.send(createReadStream(track.filePath, { start, end }));
    }
    reply.header('content-length', String(info.size));
    return reply.send(createReadStream(track.filePath));
  });

  /* ── PRESERVED MUTATION ROUTES (paths, methods and bodies unchanged) ─────── */
  //
  // What changed under CCB-S6-035 is only where a request that is not from a script is
  // answered: on the page of the Music section it was sent from (`returnTo`, checked), or
  // on the page that shows what it changed.

  const answered = (req: { body: unknown }, reply: { send: (v: unknown) => unknown }, ok: boolean, error?: string): unknown => {
    if (bodyString(req.body, 'ajax') !== '1') return null;
    return reply.send(error === undefined ? { ok } : { ok, error });
  };

  app.post<{ Body: Record<string, unknown> }>(
    '/music/tracks/upload',
    { bodyLimit: Math.ceil(TRACK_MAX_BYTES * 1.4) + 65536 },
    async (req, reply) => {
      const at = answerAt(req.body, `${LIBRARY}#tracks`);
      const fileData = bodyString(req.body, 'imageData');
      const fileName = bodyString(req.body, 'fileName') || 'upload.mp3';
      const kindRaw = bodyString(req.body, 'kind');
      const kind: TrackKind = (TRACK_KINDS as readonly string[]).includes(kindRaw)
        ? (kindRaw as TrackKind)
        : 'music';
      if (fileData === '') {
        return reply.redirect(refused(`${LIBRARY}?add=1`, 'No file arrived. Choose one first.'));
      }
      let bytes: Buffer;
      try {
        bytes = Buffer.from(fileData, 'base64');
      } catch {
        return reply.redirect(refused(`${LIBRARY}?add=1`, 'The upload was not readable.'));
      }
      if (bytes.length === 0 || bytes.length > TRACK_MAX_BYTES) {
        return reply.redirect(refused(`${LIBRARY}?add=1`, `The file must be between 1 byte and ${mb(TRACK_MAX_BYTES)}.`));
      }
      // The fields the operator EDITED on the form win over the tag; the tag
      // fills only what was left empty.
      const typedTitle = bodyString(req.body, 'title').trim();
      const typedArtist = bodyString(req.body, 'artist').trim();
      const typedGenre = bodyString(req.body, 'genre').trim();
      const typedAlbum = bodyString(req.body, 'album').trim();
      const coverData = bodyString(req.body, 'coverData');
      const wantsJson = bodyString(req.body, 'ajax') === '1';
      const fail = (message: string) => {
        log.error(`music: upload failed: ${message}`);
        status.error(`Music: upload failed: ${message}`);
        if (wantsJson) return reply.code(400).send({ ok: false, error: message.slice(0, 200) });
        return reply.redirect(refused(`${LIBRARY}?add=1`, `Upload failed: ${message.slice(0, 200)}`));
      };
      try {
        // Released for the public slideshow in the same step, when the form says so. A
        // request that does not name the mark adds the track unreleased, as before.
        const publicPlay = bodyLast(req.body, 'publicPlay') === '1';
        const { trackId, title, hadCover, tags, mime } = await addTrack(db, cfg.musicRoot, {
          bytes,
          fileName,
          kind,
          title: typedTitle,
          artist: typedArtist,
          album: typedAlbum,
          genre: typedGenre,
          cover: coverData !== '' ? Buffer.from(coverData, 'base64') : null,
          ...(publicPlay ? { publicPlay: true } : {}),
        }, (id) => enqueueMusicEncode(db, id, ENCODE_VERSION));
        await writeAudit(db, req.session?.username ?? 'unknown', 'music.track.upload', `track:${String(trackId)}`, {
          title, kind, bytes: bytes.length, hadCover, ...(publicPlay ? { publicPlay: true } : {}),
        });
        const covered = hadCover
          ? 'with a cover; its video is built in the background'
          : 'without a cover: she sends it as a voice player until you add one';
        if (wantsJson) {
          // Additive fields (D-225): what the tag read established.
          return reply.send({
            ok: true, trackId, title, hadCover,
            artist: typedArtist || tags.artist,
            album: typedAlbum || tags.album,
            genre: typedGenre || tags.genre,
            duration: tags.durationSeconds,
            size: bytes.length,
            mime,
            file: fileName,
          });
        }
        return reply.redirect(withQuery(said(at, `Added "${title}", ${covered}.`), 'added=1'));
      } catch (error) {
        return fail(failureText('adding a track', error));
      }
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/tracks/:id/meta',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const at = answerAt(req.body, `${LIBRARY}#track-${String(id)}`);
      const kindRaw = bodyString(req.body, 'kind');
      const ok = await updateTrackMeta(db, id, {
        kind: (TRACK_KINDS as readonly string[]).includes(kindRaw) ? (kindRaw as TrackKind) : 'music',
        title: bodyString(req.body, 'title').trim() || 'Untitled',
        artist: bodyString(req.body, 'artist').trim() || null,
        album: bodyString(req.body, 'album').trim() || null,
        genre: bodyString(req.body, 'genre').trim() || null,
        // Sent by the page's own form; a caller that does not know the mark leaves it alone.
        // The switch sends "0" in a hidden field and "1" when it is on: the last one is meant.
        ...('publicPlay' in (req.body ?? {}) ? { publicPlay: bodyLast(req.body, 'publicPlay') === '1' } : {}),
      });
      await writeAudit(db, req.session?.username ?? 'unknown', 'music.track.meta', `track:${String(id)}`, { ok });
      return answered(req, reply, ok, ok ? undefined : 'No such track.') ?? reply.redirect(ok ? saved(at) : refused(`${LIBRARY}#tracks`, 'No such track.'));
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/tracks/:id/cover',
    { bodyLimit: Math.ceil(COVER_MAX_BYTES * 1.4) + 65536 },
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const at = answerAt(req.body, `${trackPage(id)}#cover`);
      const data = bodyString(req.body, 'imageData');
      if (data === '') return answered(req, reply, false, 'No image arrived.') ?? reply.redirect(refused(at, 'No image arrived.'));
      const track = await getTrack(db, id);
      if (track === null) return answered(req, reply, false, 'No such track.') ?? reply.redirect(refused(`${LIBRARY}#tracks`, 'No such track.'));
      try {
        const bytes = Buffer.from(data, 'base64');
        if (bytes.length === 0 || bytes.length > COVER_MAX_BYTES) {
          const msg = `A cover must be between 1 byte and ${mb(COVER_MAX_BYTES)}.`;
          return answered(req, reply, false, msg) ?? reply.redirect(refused(at, msg));
        }
        await storeTrackCover(db, cfg.musicRoot, id, bytes);
        // The same 504 lesson as the upload: the re-encode a new cover needs is
        // the queue's work, not this request's.
        await enqueueMusicEncode(db, id, ENCODE_VERSION);
        await writeAudit(db, req.session?.username ?? 'unknown', 'music.track.cover', `track:${String(id)}`, {});
        return answered(req, reply, true) ?? reply.redirect(saved(at));
      } catch (error) {
        const message = failureText('changing a cover', error);
        return answered(req, reply, false, message.slice(0, 200)) ?? reply.redirect(refused(at, `Cover failed: ${message.slice(0, 200)}`));
      }
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/tracks/:id/delete',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      // Refused without the confirmation, as it always was; the answer now says why.
      if (!wasAsked(req.body)) {
        return reply.redirect(refused(`${trackPage(id)}#delete`, 'Nothing was deleted: the question before it was not answered.'));
      }
      const at = answerAt(req.body, `${LIBRARY}#tracks`);
      const track = await deleteTrack(db, id);
      if (track === null) return answered(req, reply, false, 'No such track.') ?? reply.redirect(refused(`${LIBRARY}#tracks`, 'No such track.'));
      await removeTrackFiles(cfg.musicRoot, id);
      await writeAudit(db, req.session?.username ?? 'unknown', 'music.track.delete', `track:${String(id)}`, { title: track.title });
      return answered(req, reply, true) ?? reply.redirect(said(at, `Deleted "${track.title}".`));
    },
  );

  /* ── THE CACHED-VIDEO ROUTES (D-225 routes 4 and 5, operator-approved) ───── */

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/tracks/:id/encode',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const at = answerAt(req.body, `${trackPage(id)}#video`);
      const track = await getTrack(db, id);
      if (track === null) return answered(req, reply, false, 'No such track.') ?? reply.redirect(refused(`${LIBRARY}#tracks`, 'No such track.'));
      if (track.coverPath === null) {
        const msg = 'Nothing to encode: this track has no cover.';
        return answered(req, reply, false, msg) ?? reply.redirect(refused(at, msg));
      }
      // A rebuild must not be blocked by the cache: clear the stamp first, so
      // ensureEncoded cannot serve the old file, then queue (the 504 rule).
      await db.query(
        `UPDATE cinderella_tracks SET encoded_path = NULL, encoded_at = NULL, encode_version = NULL WHERE id = $1`,
        [id],
      );
      await enqueueMusicEncode(db, id, ENCODE_VERSION);
      await writeAudit(db, req.session?.username ?? 'unknown', 'music.track.encode', `track:${String(id)}`, {});
      return answered(req, reply, true) ?? reply.redirect(said(at, 'The video is being built in the background.'));
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/tracks/:id/encode/delete',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const at = answerAt(req.body, `${trackPage(id)}#video`);
      const track = await getTrack(db, id);
      if (track === null) return answered(req, reply, false, 'No such track.') ?? reply.redirect(refused(`${LIBRARY}#tracks`, 'No such track.'));
      if (track.encodedPath !== null) {
        await rm(track.encodedPath, { force: true }).catch(() => undefined);
      }
      await db.query(
        `UPDATE cinderella_tracks SET encoded_path = NULL, encoded_at = NULL, encode_version = NULL WHERE id = $1`,
        [id],
      );
      await writeAudit(db, req.session?.username ?? 'unknown', 'music.track.encode-delete', `track:${String(id)}`, {});
      return answered(req, reply, true) ?? reply.redirect(saved(at));
    },
  );

  app.post<{ Body: Record<string, unknown> }>('/music/playlists/create', async (req, reply) => {
    const name = bodyString(req.body, 'name').trim();
    if (name === '') return answered(req, reply, false, 'A playlist needs a name.') ?? reply.redirect(refused(`${PLAYLISTS}?add=1`, 'A playlist needs a name.'));
    try {
      const id = await createPlaylist(db, name);
      await writeAudit(db, req.session?.username ?? 'unknown', 'music.playlist.create', `playlist:${String(id)}`, { name });
      if (bodyString(req.body, 'ajax') === '1') return reply.send({ ok: true, id });
      // Back to the list, where it is seen among the others with the way to its own page.
      return reply.redirect(said(`${PLAYLISTS}#playlist-${String(id)}`, `Added "${name}". Open it to put tracks in.`));
    } catch {
      const msg = `A playlist called "${name}" already exists.`;
      return answered(req, reply, false, msg) ?? reply.redirect(refused(`${PLAYLISTS}?add=1`, msg));
    }
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/playlists/:id/delete',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      if (!wasAsked(req.body)) {
        return reply.redirect(refused(`${playlistPage(id)}#delete`, 'Nothing was deleted: the question before it was not answered.'));
      }
      const at = answerAt(req.body, `${PLAYLISTS}#playlists`);
      const ok = await deletePlaylist(db, id);
      await writeAudit(db, req.session?.username ?? 'unknown', 'music.playlist.delete', `playlist:${String(id)}`, { ok });
      return answered(req, reply, ok, ok ? undefined : 'No such playlist.') ?? reply.redirect(ok ? saved(at) : refused(`${PLAYLISTS}#playlists`, 'No such playlist.'));
    },
  );

  /* ── PLAYLIST ORDER AND RENAME (D-225 routes 2 and 3) ────────────────────── */

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/playlists/:id/order',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const at = answerAt(req.body, `${playlistPage(id)}#tracks`);
      const raw = (req.body)['trackIds'];
      const ids = (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [])
        .map((v) => Number.parseInt(String(v), 10))
        .filter((n) => Number.isInteger(n) && n > 0);
      await setPlaylistTracks(db, id, ids);
      await writeAudit(db, req.session?.username ?? 'unknown', 'music.playlist.order', `playlist:${String(id)}`, { count: ids.length });
      return answered(req, reply, true) ?? reply.redirect(saved(at));
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/playlists/:id/rename',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const at = answerAt(req.body, `${playlistPage(id)}#name`);
      const name = bodyString(req.body, 'name').trim();
      if (name === '') return answered(req, reply, false, 'A playlist needs a name.') ?? reply.redirect(refused(at, 'A playlist needs a name.'));
      const ok = await renamePlaylist(db, id, name);
      await writeAudit(db, req.session?.username ?? 'unknown', 'music.playlist.rename', `playlist:${String(id)}`, { name, ok });
      return answered(req, reply, ok, ok ? undefined : 'No such playlist.') ?? reply.redirect(ok ? saved(at) : refused(`${PLAYLISTS}#playlists`, 'No such playlist.'));
    },
  );

  /** The cover thumbnail, by track id, never by path (the admin-media rule). */
  app.get<{ Params: { id: string } }>('/music/tracks/:id/cover.jpg', async (req, reply) => {
    const id = Number.parseInt(req.params.id, 10);
    const track = Number.isInteger(id) ? await getTrack(db, id) : null;
    if (track === null || track.coverPath === null) {
      return reply.code(404).type('text/plain').send('Not found');
    }
    const bytes = await readFile(track.coverPath).catch(() => null);
    if (bytes === null) return reply.code(404).type('text/plain').send('Not found');
    reply.header('cache-control', 'no-store');
    reply.type('image/jpeg');
    return reply.send(bytes);
  });

  /** Forty tracks, one press: the ticked rows into one playlist. */
  app.post<{ Body: Record<string, unknown> }>('/music/playlists/add-tracks', async (req, reply) => {
    const at = answerAt(req.body, `${LIBRARY}#tracks`);
    const playlistId = bodyInt(req.body, 'playlistId');
    if (playlistId === null) return answered(req, reply, false, 'Pick a playlist.') ?? reply.redirect(refused(at, 'Pick a playlist.'));
    const raw = (req.body)['trackIds'];
    const picked = (Array.isArray(raw) ? raw : raw === undefined ? [] : typeof raw === 'string' && raw.includes(',') ? raw.split(',') : [raw])
      .map((v) => Number.parseInt(String(v), 10))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (picked.length === 0) {
      const msg = 'Nothing was ticked, so nothing was added.';
      return answered(req, reply, false, msg) ?? reply.redirect(refused(at, msg));
    }
    const current = (await playlistTracks(db, playlistId)).map((t) => t.id);
    const merged = [...current, ...picked.filter((id) => !current.includes(id))];
    await setPlaylistTracks(db, playlistId, merged);
    await writeAudit(db, req.session?.username ?? 'unknown', 'music.playlist.add-tracks', `playlist:${String(playlistId)}`, {
      added: merged.length - current.length,
      ticked: picked.length,
    });
    if (bodyString(req.body, 'ajax') === '1') {
      return reply.send({ ok: true, added: merged.length - current.length, skipped: picked.length - (merged.length - current.length) });
    }
    return reply.redirect(said(at,
      `${String(merged.length - current.length)} added, ${String(picked.length - (merged.length - current.length))} were already in it.`));
  });

  app.post<{ Body: Record<string, unknown> }>('/music/playlists/add-track', async (req, reply) => {
    const at = answerAt(req.body, `${LIBRARY}#tracks`);
    const playlistId = bodyInt(req.body, 'playlistId');
    const trackId = bodyInt(req.body, 'trackId');
    if (playlistId === null || trackId === null) return answered(req, reply, false, 'Pick both.') ?? reply.redirect(refused(at, 'Pick both.'));
    const current = (await playlistTracks(db, playlistId)).map((t) => t.id);
    if (!current.includes(trackId)) {
      await setPlaylistTracks(db, playlistId, [...current, trackId]);
    }
    return answered(req, reply, true) ?? reply.redirect(saved(at));
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/playlists/:id/remove-track',
    async (req, reply) => {
      const playlistId = Number.parseInt(req.params.id, 10);
      const at = answerAt(req.body, `${playlistPage(playlistId)}#tracks`);
      const trackId = bodyInt(req.body, 'trackId');
      const current = (await playlistTracks(db, playlistId)).map((t) => t.id);
      await setPlaylistTracks(db, playlistId, current.filter((t) => t !== trackId));
      return answered(req, reply, true) ?? reply.redirect(saved(at));
    },
  );

  app.post<{ Body: Record<string, unknown> }>('/music/assign', async (req, reply) => {
    const botProfileId = bodyInt(req.body, 'botProfileId');
    const playlistId = bodyInt(req.body, 'playlistId');
    if (botProfileId === null || playlistId === null) return answered(req, reply, false, 'Pick a bot and a playlist.') ?? reply.redirect(refused(`${ASSIGNMENTS}?add=1`, 'Pick a bot and a playlist.'));
    const id = await assignPlaylist(db, botProfileId, playlistId);
    await writeAudit(db, req.session?.username ?? 'unknown', 'music.assign', `assignment:${String(id)}`, { botProfileId, playlistId });
    if (bodyString(req.body, 'ajax') === '1') return reply.send({ ok: true, id });
    return reply.redirect(`${ASSIGNMENTS}?bot=${String(botProfileId)}&saved=1#a-${String(id)}`);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/assignments/:id/cadence',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const here = `${ASSIGNMENTS}#a-${String(id)}`;
      const a = await getAssignment(db, id);
      if (a === null) return answered(req, reply, false, 'No such assignment.') ?? reply.redirect(refused(ASSIGNMENTS, 'This bot no longer has that playlist.'));
      const destGroupId = bodyInt(req.body, 'destGroupId');
      const intervalMinutes = bodyInt(req.body, 'intervalMinutes');
      const messageCount = bodyInt(req.body, 'messageCount');
      if (destGroupId === null) {
        const msg = 'A rhythm needs a room to play into.';
        return answered(req, reply, false, msg) ?? reply.redirect(refused(here, msg));
      }
      const gone = destGroupId === a.destGroupId ? null : refuseLeftGroup(captureRoomState().rooms, a.botProfileId, destGroupId);
      if (gone !== null) return answered(req, reply, false, gone) ?? reply.redirect(refused(here, gone));
      if (intervalMinutes === null && messageCount === null) {
        const msg = 'A rhythm needs at least one of the two: minutes, messages, or both.';
        return answered(req, reply, false, msg) ?? reply.redirect(refused(here, msg));
      }
      await setAssignmentCadence(db, id, { destGroupId, intervalMinutes, messageCount });
      await writeAudit(db, req.session?.username ?? 'unknown', 'music.assignment.cadence', `assignment:${String(id)}`, { destGroupId, intervalMinutes, messageCount });
      return answered(req, reply, true) ?? reply.redirect(`${ASSIGNMENTS}?bot=${String(a.botProfileId)}&saved=1#a-${String(id)}`);
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/assignments/:id/onrequest',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const a = await getAssignment(db, id);
      if (a === null) return answered(req, reply, false, 'No such assignment.') ?? reply.redirect(refused(ASSIGNMENTS, 'This bot no longer has that playlist.'));
      await setAssignmentOnRequest(db, id);
      await writeAudit(db, req.session?.username ?? 'unknown', 'music.assignment.onrequest', `assignment:${String(id)}`, {});
      return answered(req, reply, true) ?? reply.redirect(`${ASSIGNMENTS}?bot=${String(a.botProfileId)}&saved=1#a-${String(id)}`);
    },
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/music/assignments/:id/delete',
    async (req, reply) => {
      const id = Number.parseInt(req.params.id, 10);
      const a = await getAssignment(db, id);
      if (a === null) return answered(req, reply, false, 'No such assignment.') ?? reply.redirect(refused(ASSIGNMENTS, 'This bot no longer has that playlist.'));
      await removeAssignment(db, id);
      await writeAudit(db, req.session?.username ?? 'unknown', 'music.assignment.delete', `assignment:${String(id)}`, {});
      return answered(req, reply, true) ?? reply.redirect(`${ASSIGNMENTS}?bot=${String(a.botProfileId)}&saved=1`);
    },
  );

  /**
   * The five figures that hold for all bots.
   *
   * Two sections of the Storage page send this, each with its own fields, so only what was
   * sent is changed; a request with all five is saved exactly as it always was. The size of
   * a member's file may arrive in megabytes (`memberUploadMb`, what the page's field holds)
   * or in bytes (`memberUploadMaxBytes`, what it always was); bytes win when both arrive.
   */
  app.post<{ Body: Record<string, unknown> }>('/music/settings', async (req, reply) => {
    const body: Record<string, unknown> = req.body ?? {};
    const sent: Record<string, string> = {};
    for (const k of ['musicDailyCap', 'musicGapMinutes', 'spotDailyCap', 'spotGapMinutes', 'memberUploadMaxBytes']) {
      if (k in body) sent[k] = bodyString(body, k);
    }
    if (!('memberUploadMaxBytes' in sent) && 'memberUploadMb' in body) {
      const megabytes = Number.parseInt(bodyString(body, 'memberUploadMb'), 10);
      if (Number.isFinite(megabytes)) sent['memberUploadMaxBytes'] = String(megabytes * MB);
    }
    await plugins.saveMusic(sent, req.session?.username ?? 'unknown');
    return answered(req, reply, true) ?? reply.redirect(saved(answerAt(body, STORAGE)));
  });
}
