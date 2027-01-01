/**
 * The music library's tables (CCB-S5-044, D-216/D-217): tracks, playlists,
 * assignments, and the plays log.
 *
 * Plain readers and writers over migration 063. The DECISIONS live elsewhere:
 * cadence.ts plans a tick, service.ts orchestrates, library.ts owns the files.
 * Nothing here consults the SDK, so every function is answerable in PGlite.
 *
 * ── EVERY AGGREGATE IS DERIVED, NONE IS STORED (D-217 rule 2) ────────────────
 *
 * The DJ sheet's counts, "most played", "popular now", the daily budgets and
 * the minimum gap are all GROUP BY / windowed reads over `cinderella_track_plays`
 * at the moment of asking - the moderation-window pattern. That is what makes
 * "delete only my music preferences" cheap when the memory work lands: deleting
 * the rows deletes everything derived from them, because nothing derived was
 * ever stored.
 */

import type { Queryable } from '../../db/pool.js';
import type { Library } from './request.js';

export type TrackKind = 'music' | 'audiobook' | 'documentary' | 'spot';
export const TRACK_KINDS: readonly TrackKind[] = ['music', 'audiobook', 'documentary', 'spot'];

export interface Track {
  id: number;
  kind: TrackKind;
  title: string;
  artist: string | null;
  album: string | null;
  genre: string | null;
  durationSeconds: number | null;
  filePath: string;
  fileSize: number;
  mime: string;
  coverPath: string | null;
  encodedPath: string | null;
  encodedAt: Date | null;
  encodeVersion: number | null;
  /** Allowed in the public slideshow although no bot has it in a playlist (migration 091). */
  publicPlay: boolean;
  uploadedAt: Date;
  updatedAt: Date;
}

interface TrackRow {
  id: string | number;
  kind: string;
  title: string;
  artist: string | null;
  album: string | null;
  genre: string | null;
  duration_seconds: number | null;
  file_path: string;
  file_size: string | number;
  mime: string;
  cover_path: string | null;
  encoded_path: string | null;
  encoded_at: string | Date | null;
  encode_version: number | null;
  public_play: boolean;
  uploaded_at: string | Date;
}

function mapTrack(r: TrackRow): Track {
  return {
    id: Number(r.id),
    kind: r.kind as TrackKind,
    title: r.title,
    artist: r.artist,
    album: r.album,
    genre: r.genre,
    durationSeconds: r.duration_seconds,
    filePath: r.file_path,
    fileSize: Number(r.file_size),
    mime: r.mime,
    coverPath: r.cover_path,
    encodedPath: r.encoded_path,
    encodedAt: r.encoded_at === null ? null : new Date(r.encoded_at),
    encodeVersion: r.encode_version,
    publicPlay: r.public_play,
    uploadedAt: new Date(r.uploaded_at),
    updatedAt: new Date((r as { updated_at?: string | Date }).updated_at ?? r.uploaded_at),
  };
}

export interface NewTrack {
  kind: TrackKind;
  title: string;
  artist: string | null;
  album: string | null;
  genre: string | null;
  durationSeconds: number | null;
  filePath: string;
  fileSize: number;
  mime: string;
  coverPath: string | null;
  publicPlay?: boolean;
}

export async function insertTrack(db: Queryable, t: NewTrack): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO cinderella_tracks
       (kind, title, artist, album, genre, duration_seconds, file_path, file_size, mime, cover_path, public_play)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id`,
    [t.kind, t.title, t.artist, t.album, t.genre, t.durationSeconds, t.filePath, t.fileSize, t.mime, t.coverPath, t.publicPlay === true],
  );
  return Number(rows[0]?.id);
}

export async function updateTrackMeta(
  db: Queryable,
  id: number,
  m: {
    kind: TrackKind;
    title: string;
    artist: string | null;
    album: string | null;
    genre: string | null;
    /** Absent: the mark stays as it is. */
    publicPlay?: boolean;
  },
): Promise<boolean> {
  const result = await db.query(
    `UPDATE cinderella_tracks
        SET kind = $2, title = $3, artist = $4, album = $5, genre = $6,
            public_play = COALESCE($7::boolean, public_play), updated_at = now()
      WHERE id = $1`,
    [id, m.kind, m.title, m.artist, m.album, m.genre, m.publicPlay ?? null],
  );
  return result.rowCount === 1;
}

export async function setTrackCover(db: Queryable, id: number, coverPath: string | null): Promise<void> {
  // A cover change invalidates the cached encode: the video IS the cover.
  await db.query(
    `UPDATE cinderella_tracks
        SET cover_path = $2, encoded_path = NULL, encoded_at = NULL, encode_version = NULL,
            updated_at = now()
      WHERE id = $1`,
    [id, coverPath],
  );
}

export async function setTrackEncoded(
  db: Queryable,
  id: number,
  encodedPath: string,
  version: number,
): Promise<void> {
  await db.query(
    `UPDATE cinderella_tracks
        SET encoded_path = $2, encoded_at = now(), encode_version = $3, updated_at = now()
      WHERE id = $1`,
    [id, encodedPath, version],
  );
}

export async function getTrack(db: Queryable, id: number): Promise<Track | null> {
  const { rows } = await db.query<TrackRow>(`SELECT * FROM cinderella_tracks WHERE id = $1`, [id]);
  return rows[0] === undefined ? null : mapTrack(rows[0]);
}

/**
 * Tracks that may be played to the public (CCB-S6-027, D-289): music the operator has released,
 * either by the mark on the track itself or by assigning one of its playlists to an enabled bot,
 * which already plays it in a public room (D-216). Any other uploaded track is a draft, and
 * spots, audiobooks and documentaries are not songs.
 */
const PLAYABLE_SQL = `t.kind = 'music' AND (t.public_play OR EXISTS (
  SELECT 1 FROM cinderella_playlist_tracks pt
    JOIN cinderella_playlist_assignments a ON a.playlist_id = pt.playlist_id
    JOIN cinderella_bot_profiles b ON b.id = a.bot_profile_id AND b.enabled
   WHERE pt.track_id = t.id))`;

export async function listPlayableTracks(db: Queryable): Promise<Track[]> {
  const { rows } = await db.query<TrackRow>(
    `SELECT t.* FROM cinderella_tracks t WHERE ${PLAYABLE_SQL} ORDER BY lower(t.title), t.id`,
  );
  return rows.map(mapTrack);
}

/** The track, or null when it is gone or is no longer released. Asked on every read. */
export async function getPlayableTrack(db: Queryable, id: number): Promise<Track | null> {
  const { rows } = await db.query<TrackRow>(
    `SELECT t.* FROM cinderella_tracks t WHERE t.id = $1 AND ${PLAYABLE_SQL}`,
    [id],
  );
  return rows[0] ? mapTrack(rows[0]) : null;
}

export async function listTracks(db: Queryable): Promise<Track[]> {
  const { rows } = await db.query<TrackRow>(
    `SELECT * FROM cinderella_tracks ORDER BY title, id`,
  );
  return rows.map(mapTrack);
}

/** Deleting a track cascades its playlist memberships and plays; files are the caller's. */
export async function deleteTrack(db: Queryable, id: number): Promise<Track | null> {
  const track = await getTrack(db, id);
  if (track === null) return null;
  await db.query(`DELETE FROM cinderella_tracks WHERE id = $1`, [id]);
  return track;
}

/* ── playlists ────────────────────────────────────────────────────────────── */

export interface Playlist {
  id: number;
  name: string;
  trackCount: number;
}

export async function createPlaylist(db: Queryable, name: string): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO cinderella_playlists (name) VALUES ($1) RETURNING id`,
    [name],
  );
  return Number(rows[0]?.id);
}

export async function listPlaylists(db: Queryable): Promise<Playlist[]> {
  const { rows } = await db.query<{ id: string | number; name: string; n: string | number }>(
    `SELECT p.id, p.name,
            (SELECT count(*) FROM cinderella_playlist_tracks t WHERE t.playlist_id = p.id) AS n
       FROM cinderella_playlists p
      ORDER BY p.name`,
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name, trackCount: Number(r.n) }));
}

export async function renamePlaylist(db: Queryable, id: number, name: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE cinderella_playlists SET name = $2 WHERE id = $1`,
    [id, name],
  );
  return result.rowCount === 1;
}

export async function deletePlaylist(db: Queryable, id: number): Promise<boolean> {
  const result = await db.query(`DELETE FROM cinderella_playlists WHERE id = $1`, [id]);
  return result.rowCount === 1;
}

export async function setPlaylistTracks(
  db: Queryable,
  playlistId: number,
  trackIds: readonly number[],
): Promise<void> {
  // When each track joined survives the rewrite (CCB-S6-017).
  const held = await db.query<{ track_id: string | number; added_at: Date }>(
    `DELETE FROM cinderella_playlist_tracks WHERE playlist_id = $1 RETURNING track_id, added_at`,
    [playlistId],
  );
  const joined = new Map(held.rows.map((r) => [Number(r.track_id), r.added_at]));
  for (let i = 0; i < trackIds.length; i++) {
    await db.query(
      `INSERT INTO cinderella_playlist_tracks (playlist_id, track_id, position, added_at)
       VALUES ($1, $2, $3, coalesce($4::timestamptz, now())) ON CONFLICT DO NOTHING`,
      [playlistId, trackIds[i], i, joined.get(trackIds[i] as number) ?? null],
    );
  }
}

/** Everything a bot can reach, for working out which song is meant (CCB-S6-017). */
export async function libraryForBot(db: Queryable, botProfileId: number): Promise<Library> {
  const { rows } = await db.query<{
    playlist: string;
    id: string | number;
    title: string;
    artist: string | null;
    genre: string | null;
    duration_seconds: number | null;
    kind: string;
    added_at: Date;
  }>(
    `SELECT p.name AS playlist, t.id, t.title, t.artist, t.genre, t.duration_seconds, t.kind, pt.added_at
       FROM cinderella_playlist_assignments a
       JOIN cinderella_playlists p ON p.id = a.playlist_id
       JOIN cinderella_playlist_tracks pt ON pt.playlist_id = p.id
       JOIN cinderella_tracks t ON t.id = pt.track_id
      WHERE a.bot_profile_id = $1
      ORDER BY p.name, pt.position, t.id`,
    [botProfileId],
  );
  const tracks = new Map<number, Library['tracks'][number]>();
  const playlists = new Map<string, Library['playlists'][number]>();
  const genres = new Set<string>();
  for (const r of rows) {
    const id = Number(r.id);
    tracks.set(id, {
      id, title: r.title, artist: r.artist, kind: r.kind, genre: (r.genre ?? '').split(',').map((g) => g.trim()).filter((g) => g !== '').join(', ') || null,
      ...(r.duration_seconds === null ? {} : { minutes: Math.max(1, Math.round(r.duration_seconds / 60)) }),
    });
    const list = playlists.get(r.playlist) ?? { name: r.playlist, tracks: [] };
    if (!list.tracks.some((t) => t.id === id)) {
      list.tracks.push({ id, addedAt: new Date(r.added_at).getTime() });
    }
    playlists.set(r.playlist, list);
    for (const g of (r.genre ?? '').split(',')) if (g.trim() !== '') genres.add(g.trim());
  }
  return { tracks: [...tracks.values()], playlists: [...playlists.values()], genres: [...genres] };
}

export async function playlistTracks(db: Queryable, playlistId: number): Promise<Track[]> {
  const { rows } = await db.query<TrackRow>(
    `SELECT t.* FROM cinderella_tracks t
       JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
      WHERE pt.playlist_id = $1
      ORDER BY pt.position, t.id`,
    [playlistId],
  );
  return rows.map(mapTrack);
}

/* ── assignments ──────────────────────────────────────────────────────────── */

export type AssignmentMode = 'on-request' | 'cadence';

export interface PlaylistAssignment {
  id: number;
  botProfileId: number;
  playlistId: number;
  playlistName: string;
  mode: AssignmentMode;
  destGroupId: number | null;
  intervalMinutes: number | null;
  messageCount: number | null;
  lastSentAt: Date | null;
  createdAt: Date;
}

interface AssignmentRow {
  id: string | number;
  bot_profile_id: string | number;
  playlist_id: string | number;
  playlist_name: string;
  mode: string;
  dest_group_id: string | number | null;
  interval_minutes: number | null;
  message_count: number | null;
  last_sent_at: string | Date | null;
  created_at: string | Date;
}

function mapAssignment(r: AssignmentRow): PlaylistAssignment {
  return {
    id: Number(r.id),
    botProfileId: Number(r.bot_profile_id),
    playlistId: Number(r.playlist_id),
    playlistName: r.playlist_name,
    mode: r.mode as AssignmentMode,
    destGroupId: r.dest_group_id === null ? null : Number(r.dest_group_id),
    intervalMinutes: r.interval_minutes,
    messageCount: r.message_count,
    lastSentAt: r.last_sent_at === null ? null : new Date(r.last_sent_at),
    createdAt: new Date(r.created_at),
  };
}

const ASSIGNMENT_SELECT = `SELECT a.*, p.name AS playlist_name
   FROM cinderella_playlist_assignments a
   JOIN cinderella_playlists p ON p.id = a.playlist_id`;

/**
 * Assigns a playlist to a bot, ON-REQUEST - the operator's decision: a cadence
 * is a deliberate choice, never a default, so creation cannot take cadence
 * fields at all and switching modes is its own action.
 */
export async function assignPlaylist(
  db: Queryable,
  botProfileId: number,
  playlistId: number,
): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO cinderella_playlist_assignments (bot_profile_id, playlist_id)
     VALUES ($1, $2)
     ON CONFLICT ON CONSTRAINT cinderella_playlist_assignments_unique DO UPDATE
       SET updated_at = now()
     RETURNING id`,
    [botProfileId, playlistId],
  );
  return Number(rows[0]?.id);
}

export async function setAssignmentCadence(
  db: Queryable,
  id: number,
  c: { destGroupId: number; intervalMinutes: number | null; messageCount: number | null },
): Promise<boolean> {
  const result = await db.query(
    `UPDATE cinderella_playlist_assignments
        SET mode = 'cadence', dest_group_id = $2, interval_minutes = $3, message_count = $4,
            updated_at = now()
      WHERE id = $1`,
    [id, c.destGroupId, c.intervalMinutes, c.messageCount],
  );
  return result.rowCount === 1;
}

export async function setAssignmentOnRequest(db: Queryable, id: number): Promise<boolean> {
  const result = await db.query(
    `UPDATE cinderella_playlist_assignments
        SET mode = 'on-request', dest_group_id = NULL, interval_minutes = NULL,
            message_count = NULL, updated_at = now()
      WHERE id = $1`,
    [id],
  );
  return result.rowCount === 1;
}

export async function removeAssignment(db: Queryable, id: number): Promise<boolean> {
  const result = await db.query(
    `DELETE FROM cinderella_playlist_assignments WHERE id = $1`,
    [id],
  );
  return result.rowCount === 1;
}

/** The playlists THIS bot holds - the absent-capability boundary the harness mutates. */
export async function assignmentsForBot(
  db: Queryable,
  botProfileId: number,
): Promise<PlaylistAssignment[]> {
  const { rows } = await db.query<AssignmentRow>(
    `${ASSIGNMENT_SELECT} WHERE a.bot_profile_id = $1 ORDER BY p.name`,
    [botProfileId],
  );
  return rows.map(mapAssignment);
}

export async function listAssignments(db: Queryable): Promise<PlaylistAssignment[]> {
  const { rows } = await db.query<AssignmentRow>(`${ASSIGNMENT_SELECT} ORDER BY a.id`);
  return rows.map(mapAssignment);
}

export async function getAssignment(db: Queryable, id: number): Promise<PlaylistAssignment | null> {
  const { rows } = await db.query<AssignmentRow>(`${ASSIGNMENT_SELECT} WHERE a.id = $1`, [id]);
  return rows[0] === undefined ? null : mapAssignment(rows[0]);
}

export async function setAssignmentLastSent(db: Queryable, id: number, at: Date): Promise<void> {
  await db.query(
    `UPDATE cinderella_playlist_assignments SET last_sent_at = $2, updated_at = now() WHERE id = $1`,
    [id, at],
  );
}

/* ── the plays log ────────────────────────────────────────────────────────── */

export interface NewPlay {
  trackId: number;
  botProfileId: number;
  groupId: number;
  assignmentId: number | null;
  requested: boolean;
  kindAtPlay: TrackKind;
  /**
   * ALWAYS NULL this briefing (D-217): the consent that would permit a member
   * id does not exist yet, so every play is anonymous. The parameter exists so
   * the memory work changes a call site, not a schema.
   */
  memberId: string | null;
  playedAt: Date;
}

export async function recordPlay(db: Queryable, p: NewPlay): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO cinderella_track_plays
       (track_id, bot_profile_id, group_id, assignment_id, requested, kind_at_play, member_id, played_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [p.trackId, p.botProfileId, p.groupId, p.assignmentId, p.requested, p.kindAtPlay, p.memberId, p.playedAt],
  );
  return Number(rows[0]?.id);
}

/**
 * Unbidden sends already spent in this room today, and the most recent one,
 * per budget class - the whole budget question in one derived read. "Today" is
 * the UTC day of `now`, which is one honest arbitrary boundary rather than N
 * configurable ones.
 */
export async function unbiddenSpend(
  db: Queryable,
  groupId: number,
  spotClass: boolean,
  now: Date,
): Promise<{ today: number; lastAt: Date | null }> {
  const { rows } = await db.query<{ n: string | number; last: string | Date | null }>(
    `SELECT count(*) FILTER (WHERE played_at >= date_trunc('day', $2::timestamptz)) AS n,
            max(played_at) AS last
       FROM cinderella_track_plays
      WHERE group_id = $1 AND NOT requested
        AND (CASE WHEN $3 THEN kind_at_play = 'spot' ELSE kind_at_play <> 'spot' END)`,
    [groupId, now, spotClass],
  );
  const r = rows[0];
  return {
    today: Number(r?.n ?? 0),
    lastAt: r?.last == null ? null : new Date(r.last),
  };
}

/**
 * The next track for a cadence assignment: SHUFFLE WITHOUT REPLACEMENT,
 * derived - the track in the playlist with the fewest plays under this
 * assignment, ties broken by longest-unplayed, then lowest id. Every track
 * plays once before any plays twice, with no cycle state stored anywhere.
 */
export async function nextCadenceTrack(
  db: Queryable,
  assignmentId: number,
  playlistId: number,
): Promise<Track | null> {
  const { rows } = await db.query<TrackRow>(
    `SELECT t.* FROM cinderella_tracks t
       JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id AND pt.playlist_id = $2
       LEFT JOIN cinderella_track_plays pl
         ON pl.track_id = t.id AND pl.assignment_id = $1
      GROUP BY t.id
      ORDER BY count(pl.id) ASC, max(pl.played_at) ASC NULLS FIRST, t.id ASC
      LIMIT 1`,
    [assignmentId, playlistId],
  );
  return rows[0] === undefined ? null : mapTrack(rows[0]);
}

/* ── the DJ sheet (all derived; D-217 rule 2) ─────────────────────────────── */

export interface LibraryFacts {
  totalTracks: number;
  byKind: { kind: TrackKind; count: number }[];
  /** The genre vocabulary IS the library's own GROUP BY - she cannot invent one. */
  byGenre: { genre: string; count: number }[];
  mostPlayed: { title: string; artist: string | null; plays: number }[];
  /** The last seven days, so "popular now" means now. */
  popularNow: { title: string; artist: string | null; plays: number }[];
}

export async function libraryFacts(db: Queryable, now: Date): Promise<LibraryFacts> {
  const total = await db.query<{ n: string | number }>(
    `SELECT count(*) AS n FROM cinderella_tracks`,
  );
  const kinds = await db.query<{ kind: string; n: string | number }>(
    `SELECT kind, count(*) AS n FROM cinderella_tracks GROUP BY kind ORDER BY count(*) DESC`,
  );
  // Comma-separated genres SPLIT (the first-use report): "Folk, Shanty" is two
  // genres on one track, and the vocabulary she is handed must say so. Derived
  // at read like everything else here - the column keeps the operator's string.
  // Folded ONCE (D-221): 'progressive' and 'Progressive' are one genre, and
  // the display form is decided here - initcap of the folded form - rather
  // than however the tag arrived. The stored tag keeps the operator's string.
  const genres = await db.query<{ genre: string; n: string | number }>(
    `SELECT initcap(lower(btrim(g))) AS genre, count(*) AS n
       FROM cinderella_tracks, unnest(string_to_array(genre, ',')) AS g
      WHERE genre IS NOT NULL AND btrim(g) <> ''
      GROUP BY lower(btrim(g)) ORDER BY count(*) DESC, initcap(lower(btrim(g)))`,
  );
  const most = await db.query<{ title: string; artist: string | null; n: string | number }>(
    `SELECT t.title, t.artist, count(*) AS n
       FROM cinderella_track_plays p JOIN cinderella_tracks t ON t.id = p.track_id
      GROUP BY t.id, t.title, t.artist ORDER BY count(*) DESC, t.title LIMIT 5`,
  );
  const recent = await db.query<{ title: string; artist: string | null; n: string | number }>(
    `SELECT t.title, t.artist, count(*) AS n
       FROM cinderella_track_plays p JOIN cinderella_tracks t ON t.id = p.track_id
      WHERE p.played_at >= $1::timestamptz - interval '7 days'
      GROUP BY t.id, t.title, t.artist ORDER BY count(*) DESC, t.title LIMIT 5`,
    [now],
  );
  return {
    totalTracks: Number(total.rows[0]?.n ?? 0),
    byKind: kinds.rows.map((r) => ({ kind: r.kind as TrackKind, count: Number(r.n) })),
    byGenre: genres.rows.map((r) => ({ genre: r.genre, count: Number(r.n) })),
    mostPlayed: most.rows.map((r) => ({ title: r.title, artist: r.artist, plays: Number(r.n) })),
    popularNow: recent.rows.map((r) => ({ title: r.title, artist: r.artist, plays: Number(r.n) })),
  };
}

/**
 * Finds a track BY TITLE among the playlists this bot holds - "play me this".
 * Case-insensitive exact first, then substring; scoped to the bot's own
 * assignments so a title in a playlist it was never given is unfindable, which
 * is the absent-capability property at the data layer.
 */
export async function findTrackForBot(
  db: Queryable,
  botProfileId: number,
  title: string,
): Promise<Track | null> {
  const scoped = `FROM cinderella_tracks t
       JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
       JOIN cinderella_playlist_assignments a
         ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1`;
  const exact = await db.query<TrackRow>(
    `SELECT DISTINCT t.* ${scoped} WHERE lower(t.title) = lower($2) LIMIT 1`,
    [botProfileId, title],
  );
  if (exact.rows[0] !== undefined) return mapTrack(exact.rows[0]);
  const partial = await db.query<TrackRow>(
    `SELECT DISTINCT t.* ${scoped} WHERE t.title ILIKE '%' || $2 || '%' ORDER BY t.id LIMIT 1`,
    [botProfileId, title],
  );
  return partial.rows[0] === undefined ? null : mapTrack(partial.rows[0]);
}

/**
 * Is this exact track reachable by this bot through ANY of its assignments?
 * The number path resolves a track id out of a list SHE showed, but the check
 * stays: a stale context, a removed assignment, or a crafted number must not
 * let a bot play past the playlist boundary (the briefing-named mutation's
 * guarantee, held for ids exactly as for titles).
 */
export async function trackReachableByBot(
  db: Queryable,
  botProfileId: number,
  trackId: number,
): Promise<boolean> {
  const { rows } = await db.query<{ one: number }>(
    `SELECT 1 AS one FROM cinderella_playlist_tracks pt
       JOIN cinderella_playlist_assignments a
         ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1
      WHERE pt.track_id = $2
      LIMIT 1`,
    [botProfileId, trackId],
  );
  return rows.length > 0;
}

/** A random track from ONE named playlist, scoped to the bot - "play 2" over a playlists list. */
export async function randomTrackFromPlaylistForBot(
  db: Queryable,
  botProfileId: number,
  playlistName: string,
): Promise<Track | null> {
  const { rows } = await db.query<TrackRow>(
    `SELECT * FROM (
       SELECT DISTINCT t.* FROM cinderella_tracks t
         JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
         JOIN cinderella_playlist_assignments a
           ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1
         JOIN cinderella_playlists p ON p.id = pt.playlist_id
        WHERE lower(p.name) = lower($2)
     ) s ORDER BY random() LIMIT 1`,
    [botProfileId, playlistName],
  );
  return rows[0] === undefined ? null : mapTrack(rows[0]);
}

/**
 * A random track of one GENRE this bot can reach - the ladder's last rung
 * (D-220). Scoped through the assignments like every other read here, so the
 * rung cannot step over the playlist boundary; the genre is matched against
 * the same comma-split vocabulary the DJ sheet is derived from.
 */
export async function randomTrackByGenreForBot(
  db: Queryable,
  botProfileId: number,
  genre: string,
): Promise<Track | null> {
  const { rows } = await db.query<TrackRow>(
    `SELECT * FROM (
       SELECT DISTINCT t.* FROM cinderella_tracks t
         JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
         JOIN cinderella_playlist_assignments a
           ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1
        WHERE t.genre IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM unnest(string_to_array(t.genre, ',')) AS g
             WHERE regexp_replace(lower(btrim(g)), '[^a-z0-9]+', '', 'g')
                 = regexp_replace(lower(btrim($2)), '[^a-z0-9]+', '', 'g')
          )
     ) s ORDER BY random() LIMIT 1`,
    [botProfileId, genre],
  );
  return rows[0] === undefined ? null : mapTrack(rows[0]);
}

/**
 * The DJ sheet PER BOT (D-220): what this bot can actually reach through its
 * assignments, because the deployment-wide sheet advertised genres a second
 * bot could never play - "she cannot claim a genre she does not hold" is
 * D-216's own sentence and the deployment-wide numbers broke it. The console's
 * library page keeps the deployment view; this is what SHE is told about
 * herself.
 */
export async function libraryFactsForBot(
  db: Queryable,
  botProfileId: number,
): Promise<{ tracks: number; genres: { name: string; count: number }[] }> {
  const total = await db.query<{ n: string | number }>(
    `SELECT count(DISTINCT t.id) AS n FROM cinderella_tracks t
       JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
       JOIN cinderella_playlist_assignments a
         ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1`,
    [botProfileId],
  );
  const genres = await db.query<{ genre: string; n: string | number }>(
    `SELECT initcap(lower(btrim(g))) AS genre, count(DISTINCT t.id) AS n
       FROM cinderella_tracks t
       JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
       JOIN cinderella_playlist_assignments a
         ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1,
       unnest(string_to_array(t.genre, ',')) AS g
      WHERE t.genre IS NOT NULL AND btrim(g) <> ''
      GROUP BY lower(btrim(g)) ORDER BY count(DISTINCT t.id) DESC, initcap(lower(btrim(g)))`,
    [botProfileId],
  );
  return {
    tracks: Number(total.rows[0]?.n ?? 0),
    genres: genres.rows.map((r) => ({ name: r.genre, count: Number(r.n) })),
  };
}

/**
 * THE PER-ROOM ADVANCE (D-222): every requested pick orders by how often this
 * ROOM has heard each candidate, oldest-heard first among ties, random among
 * the untouched. Two members asking for the same playlist minutes apart get
 * two different tracks; the whole playlist plays before anything repeats -
 * the cadence's shuffle-without-replacement, scoped to the room instead of
 * the assignment, because a requested play belongs to the room that asked.
 */
const ADVANCE_ORDER = `GROUP BY t.id
      ORDER BY count(pl.id) ASC, max(pl.played_at) ASC NULLS FIRST, random()
      LIMIT 1`;

/**
 * Every version of one title this bot holds, the least played in this room first: how she
 * chooses among the remixes of her title song (CCB-S6-008).
 */
export async function versionsOfTitleForBot(
  db: Queryable,
  botProfileId: number,
  groupId: number,
  title: string,
): Promise<Track[]> {
  const { rows } = await db.query<TrackRow>(
    `SELECT t.* FROM cinderella_tracks t
       LEFT JOIN cinderella_track_plays pl ON pl.track_id = t.id AND pl.group_id = $3
      WHERE t.title ILIKE '%' || $2 || '%'
        AND EXISTS (SELECT 1 FROM cinderella_playlist_tracks pt
                      JOIN cinderella_playlist_assignments a
                        ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1
                     WHERE pt.track_id = t.id)
      GROUP BY t.id
      ORDER BY count(pl.id) ASC, max(pl.played_at) ASC NULLS FIRST, random()`,
    [botProfileId, title, groupId],
  );
  return rows.map(mapTrack);
}

export async function nextTrackFromPlaylistForBot(
  db: Queryable,
  botProfileId: number,
  groupId: number,
  playlistName: string,
): Promise<Track | null> {
  const { rows } = await db.query<TrackRow>(
    `SELECT t.* FROM cinderella_tracks t
       JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
       JOIN cinderella_playlist_assignments a
         ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1
       JOIN cinderella_playlists p ON p.id = pt.playlist_id
       LEFT JOIN cinderella_track_plays pl ON pl.track_id = t.id AND pl.group_id = $3
      WHERE lower(p.name) = lower($2)
      ${ADVANCE_ORDER}`,
    [botProfileId, playlistName, groupId],
  );
  return rows[0] === undefined ? null : mapTrack(rows[0]);
}

export async function nextTrackByGenreForBot(
  db: Queryable,
  botProfileId: number,
  groupId: number,
  genre: string,
): Promise<Track | null> {
  const { rows } = await db.query<TrackRow>(
    `SELECT t.* FROM cinderella_tracks t
       JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
       JOIN cinderella_playlist_assignments a
         ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1
       LEFT JOIN cinderella_track_plays pl ON pl.track_id = t.id AND pl.group_id = $3
      WHERE t.genre IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM unnest(string_to_array(t.genre, ',')) AS g
           WHERE regexp_replace(lower(btrim(g)), '[^a-z0-9]+', '', 'g')
               = regexp_replace(lower(btrim($2)), '[^a-z0-9]+', '', 'g')
        )
      ${ADVANCE_ORDER}`,
    [botProfileId, genre, groupId],
  );
  return rows[0] === undefined ? null : mapTrack(rows[0]);
}

/** "play Aurora Night" where Aurora Night is the ARTIST (D-222): folded equality. */
export async function nextTrackByArtistForBot(
  db: Queryable,
  botProfileId: number,
  groupId: number,
  artist: string,
): Promise<Track | null> {
  const { rows } = await db.query<TrackRow>(
    `SELECT t.* FROM cinderella_tracks t
       JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
       JOIN cinderella_playlist_assignments a
         ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1
       LEFT JOIN cinderella_track_plays pl ON pl.track_id = t.id AND pl.group_id = $3
      WHERE t.artist IS NOT NULL
        AND regexp_replace(lower(btrim(t.artist)), '[^a-z0-9]+', '', 'g')
          = regexp_replace(lower(btrim($2)), '[^a-z0-9]+', '', 'g')
      ${ADVANCE_ORDER}`,
    [botProfileId, artist, groupId],
  );
  return rows[0] === undefined ? null : mapTrack(rows[0]);
}

export async function nextTrackForBot(
  db: Queryable,
  botProfileId: number,
  groupId: number,
): Promise<Track | null> {
  const { rows } = await db.query<TrackRow>(
    `SELECT t.* FROM cinderella_tracks t
       JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
       JOIN cinderella_playlist_assignments a
         ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1
       LEFT JOIN cinderella_track_plays pl ON pl.track_id = t.id AND pl.group_id = $2
      ${ADVANCE_ORDER}`,
    [botProfileId, groupId],
  );
  return rows[0] === undefined ? null : mapTrack(rows[0]);
}

/** Plays per track, derived per read (D-217: no stored aggregate anywhere). */
export async function trackPlayCounts(db: Queryable): Promise<Map<number, number>> {
  const { rows } = await db.query<{ track_id: string | number; n: string | number }>(
    `SELECT track_id, count(*) AS n FROM cinderella_track_plays GROUP BY track_id`,
  );
  return new Map(rows.map((r) => [Number(r.track_id), Number(r.n)]));
}

/** The room's most recent play, whatever asked for it - what "next" follows. */
export async function lastPlayedInGroup(
  db: Queryable,
  botProfileId: number,
  groupId: number,
): Promise<Track | null> {
  const { rows } = await db.query<TrackRow>(
    `SELECT t.* FROM cinderella_track_plays pl
       JOIN cinderella_tracks t ON t.id = pl.track_id
      WHERE pl.bot_profile_id = $1 AND pl.group_id = $2
      ORDER BY pl.played_at DESC LIMIT 1`,
    [botProfileId, groupId],
  );
  return rows[0] === undefined ? null : mapTrack(rows[0]);
}

/** What was played last in this room, the newest first, so that a choice is not the same again (CCB-S6-073). */
export async function playedLastInGroup(db: Queryable, botProfileId: number, groupId: number, most: number): Promise<number[]> {
  const { rows } = await db.query<{ track_id: string | number }>(
    'SELECT track_id FROM cinderella_track_plays WHERE bot_profile_id = $1 AND group_id = $2 AND track_id IS NOT NULL ORDER BY played_at DESC LIMIT $3',
    [botProfileId, groupId, most],
  );
  return rows.map((r) => Number(r.track_id));
}

/** Every reachable track of one genre, for the numbered genre listing (D-222). */
export async function tracksByGenreForBot(
  db: Queryable,
  botProfileId: number,
  genre: string,
): Promise<Track[]> {
  const { rows } = await db.query<TrackRow>(
    `SELECT DISTINCT t.* FROM cinderella_tracks t
       JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
       JOIN cinderella_playlist_assignments a
         ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1
      WHERE t.genre IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM unnest(string_to_array(t.genre, ',')) AS g
           WHERE regexp_replace(lower(btrim(g)), '[^a-z0-9]+', '', 'g')
               = regexp_replace(lower(btrim($2)), '[^a-z0-9]+', '', 'g')
        )
      ORDER BY t.title ASC, t.id ASC`,
    [botProfileId, genre],
  );
  return rows.map(mapTrack);
}

/**
 * The three numbers the has-music prompt rules interpolate, in one place (D-220).
 *
 * This is the `MusicPromptFacts` shape, and it is what the console's prompt previews
 * call: the D-220 audit found them rendering "the assembled word" with no library in
 * it, because the derivation lived only in the runtime wiring and every surface that
 * wanted to show the prompt had to rebuild it, so none did.
 *
 * ── WHY IT NARROWS THE GENRES, AND WHY THAT IS NOT A SECOND DERIVATION ───────
 *
 * `libraryFactsForBot` returns `{name, count}` per genre since D-221, because the DJ
 * sheet CARDS need the counts and the ops contract in `engine.ts` carries them. The
 * PROMPT does not: `MusicPromptFacts.genres` is `string[]` and the has-music rules
 * interpolate it with `join(', ')`. So the names are taken here, exactly as the reply
 * path takes them in `Engine.musicPromptFacts`. One query answers both surfaces; the
 * narrowing is where the counts and the names part.
 *
 * ── WHAT THE MERGE OF TWO BRANCHES DID TO IT (D-229) ────────────────────────
 *
 * This shipped as `{ ...library, playlists }` against the PRE-D-221 shape, where
 * `libraryFactsForBot` already returned bare names. D-221 changed that return type on
 * `main` while this function was being written on a branch, so the merge put the counted
 * shape underneath a signature still promising `string[]`. Worth being plain about what
 * the spread would have produced had the compiler not refused it: `genres.join(', ')`
 * over objects, so every previewed prompt would have advertised her library as
 * "[object Object], [object Object]". Neither branch was wrong and neither branch's
 * checks could see it, because the disagreement only existed once both were applied.
 */
export async function promptFactsForBot(
  db: Queryable,
  botProfileId: number,
): Promise<{ tracks: number; genres: string[]; playlists: number }> {
  const library = await libraryFactsForBot(db, botProfileId);
  return {
    tracks: library.tracks,
    genres: library.genres.map((g) => g.name),
    playlists: (await assignmentsForBot(db, botProfileId)).length,
  };
}

/** A random track from this bot's playlists - "play me something". */
export async function randomTrackForBot(
  db: Queryable,
  botProfileId: number,
): Promise<Track | null> {
  // DISTINCT and ORDER BY random() cannot share a level (the expression must be
  // selectable), so the dedup runs inside and the shuffle outside.
  const { rows } = await db.query<TrackRow>(
    `SELECT * FROM (
       SELECT DISTINCT t.* FROM cinderella_tracks t
         JOIN cinderella_playlist_tracks pt ON pt.track_id = t.id
         JOIN cinderella_playlist_assignments a
           ON a.playlist_id = pt.playlist_id AND a.bot_profile_id = $1
     ) s ORDER BY random() LIMIT 1`,
    [botProfileId],
  );
  return rows[0] === undefined ? null : mapTrack(rows[0]);
}
