-- 115: what the archive emptied is gone in SimpleX, too (CCB-S6-072, D-345).
--
-- When SimpleX was seen not to hold an emptied message any more: deleted there by the program, or
-- not there when it was looked for. NULL on an emptied row means that it may still be there. A row
-- that gets content again (an edit, a file that arrived late) starts anew: it will be emptied again.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS core_erased_at TIMESTAMPTZ;

ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_core_erased_only_emptied;
ALTER TABLE messages ADD CONSTRAINT messages_core_erased_only_emptied
  CHECK (core_erased_at IS NULL OR content_swept_at IS NOT NULL);

-- Every writer that gives a row its content back clears `content_swept_at`. This follows it.
CREATE OR REPLACE FUNCTION messages_core_erased_follows() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.content_swept_at IS NULL THEN NEW.core_erased_at := NULL; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS messages_core_erased_follows ON messages;
CREATE TRIGGER messages_core_erased_follows BEFORE UPDATE OF content_swept_at ON messages
  FOR EACH ROW EXECUTE FUNCTION messages_core_erased_follows();

CREATE INDEX IF NOT EXISTS messages_emptied_in_core_idx ON messages (group_id, id)
  WHERE content_swept_at IS NOT NULL AND core_erased_at IS NULL;
