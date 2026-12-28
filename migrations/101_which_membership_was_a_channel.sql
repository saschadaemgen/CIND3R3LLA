-- 101: the history of memberships says which of them was a channel (CCB-S6-046, D-311).
--
-- While a channel's record is in the core, that record says so. Once the channel is removed only the
-- history is left, and the lists of groups offered it as a group she is no longer in.

ALTER TABLE cinderella_bot_group_memberships
  ADD COLUMN IF NOT EXISTS channel BOOLEAN NOT NULL DEFAULT FALSE;

-- Known from the bridge's list, or, where the record was cleared already, from the posts it brought.
UPDATE cinderella_bot_group_memberships m
   SET channel = TRUE
 WHERE EXISTS (SELECT 1 FROM cinderella_bridge_channels c
                WHERE c.bot_profile_id = m.bot_profile_id AND c.source_group_id = m.group_id)
    OR EXISTS (SELECT 1 FROM messages x WHERE x.group_id = m.group_id AND x.channel_post);
