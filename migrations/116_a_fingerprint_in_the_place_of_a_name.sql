-- 116: a fingerprint in the place of a name (CCB-S6-072, D-346).
--
-- What an emptied message is recognised by once its name is gone: values made with a secret of the
-- installation, from which no name can be read. `src/members/name-marks.ts` says what each stands for.
-- NULL: the message still has its name, or was emptied before there were fingerprints.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS sender_name_marks TEXT[];
CREATE INDEX IF NOT EXISTS messages_name_marks_idx ON messages USING GIN (sender_name_marks)
  WHERE sender_name_marks IS NOT NULL;
