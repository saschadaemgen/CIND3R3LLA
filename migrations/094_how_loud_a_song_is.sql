-- 094: how loud a song's bass and treble are, sixty times a second (CCB-S6-030, D-294).
--
-- The light behind the slideshow moves with the operator's song. A page could listen to the
-- song itself for that, but then the sound would run through the page's own machinery and stop
-- where a browser does not let it. So it is measured once, here, and read by the song's position.
--
-- Two rows of numbers from 0 to 255, as base64. Nothing of the song can be heard from them.

CREATE TABLE cinderella_track_levels (
  track_id     BIGINT PRIMARY KEY REFERENCES cinderella_tracks (id) ON DELETE CASCADE,
  -- The file they were measured from. Another file under the same track is measured again.
  file_path    TEXT NOT NULL,
  fps          INTEGER NOT NULL CHECK (fps > 0),
  bass         TEXT NOT NULL,
  high         TEXT NOT NULL,
  measured_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
