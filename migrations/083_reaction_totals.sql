-- Reactions in the stream, as counts (CCB-S6-011, D-276).
--
-- One row per message and reaction, holding the total the core reports. There is no column for
-- who reacted, or when: the people behind a reaction need not have agreed to anything, and this
-- table may be shown because nothing about them is in it.
CREATE TABLE message_reactions (
  message_id BIGINT  NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  reaction   TEXT    NOT NULL CHECK (reaction IN ('👍','👎','😀','😂','😢','❤','🚀','✅')),
  total      INTEGER NOT NULL CHECK (total > 0),
  PRIMARY KEY (message_id, reaction)
);

-- A message deleted in the group, or marked deleted by the operator, loses its counts.
CREATE FUNCTION drop_reactions_of_deleted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deleted OR NEW.group_deleted THEN
    DELETE FROM message_reactions WHERE message_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER messages_drop_reactions AFTER UPDATE OF deleted, group_deleted ON messages
  FOR EACH ROW EXECUTE FUNCTION drop_reactions_of_deleted();
