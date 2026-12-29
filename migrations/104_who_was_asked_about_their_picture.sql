-- 104: who was asked about their profile picture (CCB-S6-056, D-320).
--
-- Set when a member who publishes answered no to a question that named the picture, or was told
-- privately, once, that nobody had asked them. Either way they are not written to about it again.
-- It is no permission: a picture is shown on `picture_consented_at` alone.
ALTER TABLE consent ADD COLUMN IF NOT EXISTS picture_asked_at TIMESTAMPTZ;
