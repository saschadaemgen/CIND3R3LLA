-- 114: a channel post arrives as what it is (CCB-S6-072, D-343).
--
-- What kind of post it was, the still and the length it came with. The bridge sent everything that
-- was not a picture as a file to download, so a video did not play. NULL on posts from before.
ALTER TABLE cinderella_bridge_posts
  ADD COLUMN IF NOT EXISTS media_kind TEXT
    CONSTRAINT cinderella_bridge_posts_media_kind_check CHECK (media_kind IN ('image', 'video', 'voice', 'file')),
  ADD COLUMN IF NOT EXISTS media_preview TEXT,
  ADD COLUMN IF NOT EXISTS media_seconds INTEGER;

-- What was sent, without its words, so that a change of the words leaves the picture or the video
-- in place. And why a post went out without its file: said in the panel, never silent.
ALTER TABLE cinderella_bridge_forwards
  ADD COLUMN IF NOT EXISTS sent_content JSONB,
  ADD COLUMN IF NOT EXISTS file_note TEXT;
