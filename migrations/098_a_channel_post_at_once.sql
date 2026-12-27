-- A channel post can go into the group AT ONCE (CCB-S6-042, D-303).
--
-- The operator set up a channel, wrote a post and saw nothing for an hour, because the shortest
-- rhythm the console suggested was an hour. `interval_minutes = 0` is "at once": due at every
-- look, which is once a minute. It is a value of its own and not "1 minute", so that a pairing
-- somebody set to a minute keeps meaning what it meant.
--
-- No row is changed. Existing pairings keep their values.
ALTER TABLE cinderella_bridge_mappings DROP CONSTRAINT cinderella_bridge_mappings_bounds;
ALTER TABLE cinderella_bridge_mappings ADD CONSTRAINT cinderella_bridge_mappings_bounds CHECK (
  (interval_minutes IS NULL OR interval_minutes BETWEEN 0 AND 10080)
  AND (message_count IS NULL OR message_count BETWEEN 1 AND 10000)
  AND max_age_hours BETWEEN 1 AND 720
  AND max_repeats BETWEEN 1 AND 50
);
