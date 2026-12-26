-- A track may be marked for playing to the public (CCB-S6-027 addendum 1, D-289).
--
-- The slideshow of a public stream has a song. Until this migration the only release the
-- library knew was "in a playlist assigned to a bot", and the operator's first song is meant
-- for the slideshow and for no playlist, so that she does not start playing it in a group.
--
-- FALSE for every track there is: marking one is the operator's act, and nothing about an
-- existing track changes here.
ALTER TABLE cinderella_tracks ADD COLUMN public_play BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN cinderella_tracks.public_play IS
  'The operator allows this track in the public slideshow although no bot has it in a playlist.';
