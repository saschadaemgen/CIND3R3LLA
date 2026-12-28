-- A channel's post looks like the channel, and visitors choose the source (CCB-S6-043, D-309).
--
-- The picture a channel or a group has in SimpleX, as a small copy without its metadata. One row
-- for each: `link:...` or `local:...` is a channel's key, `group:<id>` a group's record. Not a
-- member's, and nothing here says whether it is shown: that is asked on every read.
CREATE TABLE cinderella_source_pictures (
  source      TEXT PRIMARY KEY CHECK (source ~ '^(link|local|group):'),
  picture     BYTEA NOT NULL,
  source_sha  TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- "Visitors may open this channel". Off for every channel there is. The link is the channel's own,
-- as its profile names it, and is kept here because a cleared record takes its copy along.
ALTER TABLE cinderella_bridge_channel_publication
  ADD COLUMN open_link    BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN channel_link TEXT CHECK (channel_link IS NULL OR channel_link LIKE 'https://%');
