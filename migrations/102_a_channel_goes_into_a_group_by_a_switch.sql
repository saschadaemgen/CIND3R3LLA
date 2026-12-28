-- 102: a channel goes into a group by a switch (CCB-S6-049, D-313).

-- Switching a group on may leave out what is older. `starts_after` is the time of the newest post
-- that was left out, or of the joining: a post from then or before never goes into THIS group, and
-- may still go into another one. NULL, as every existing row has it: nothing is left out.
ALTER TABLE cinderella_bridge_mappings ADD COLUMN IF NOT EXISTS starts_after TIMESTAMPTZ;

-- A post that no group is left for has ended, and says why.
ALTER TABLE cinderella_bridge_posts DROP CONSTRAINT cinderella_bridge_posts_resolution_check;
ALTER TABLE cinderella_bridge_posts ADD CONSTRAINT cinderella_bridge_posts_resolution_check
  CHECK (resolution IN ('completed', 'aged-out', 'dismissed', 'loop-refused', 'left-out'));
ALTER TABLE cinderella_bridge_suppressions DROP CONSTRAINT cinderella_bridge_suppressions_reason_check;
ALTER TABLE cinderella_bridge_suppressions ADD CONSTRAINT cinderella_bridge_suppressions_reason_check
  CHECK (reason IN ('aged-out', 'dismissed', 'loop-refused', 'left-out'));

-- The groups of a channel that is not on the bridge's list: one that was removed (where it went, so
-- that adding it again can offer the same), or one that is being joined (`source_group_id` set: where
-- it goes as soon as the bot is in). A channel is known here by its short link, which is the same
-- after a new joining, and by its key. Of the link only a hash is kept.
CREATE TABLE cinderella_bridge_kept_routes (
  bot_profile_id   BIGINT      NOT NULL REFERENCES cinderella_bot_profiles (id) ON DELETE CASCADE,
  channel_key      TEXT        NOT NULL,
  link_key         TEXT,
  source_group_id  BIGINT,
  dest_group_id    BIGINT      NOT NULL,
  enabled          BOOLEAN     NOT NULL,
  interval_minutes INTEGER,
  message_count    INTEGER,
  max_age_hours    INTEGER     NOT NULL,
  max_repeats      INTEGER     NOT NULL,
  at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (bot_profile_id, channel_key, dest_group_id),
  CHECK (interval_minutes IS NOT NULL OR message_count IS NOT NULL)
);
