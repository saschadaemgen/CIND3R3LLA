-- When a track joined a playlist, so that "the latest track from ..." has an answer
-- (CCB-S6-017, D-281). Saving a playlist rewrites its rows; the application carries this
-- time over. Rows that exist already take the track's upload time, the nearest record there is.
ALTER TABLE cinderella_playlist_tracks ADD COLUMN added_at TIMESTAMPTZ NOT NULL DEFAULT now();
UPDATE cinderella_playlist_tracks pt SET added_at = t.uploaded_at
  FROM cinderella_tracks t WHERE t.id = pt.track_id;
