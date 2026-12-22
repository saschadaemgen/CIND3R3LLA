-- 079: which track a song post was (CCB-S6-004, D-268).
--
-- Her song arrives in the group as one message with cover, title and player, and was archived
-- as its title line alone, so the website could not show what the group saw. The post now
-- names the library track. The files are not copied: they are served from the library, and
-- only through the published post, so the cover follows exactly the post's consent.

ALTER TABLE messages
  ADD COLUMN music_track_id BIGINT REFERENCES cinderella_tracks (id) ON DELETE SET NULL;

ALTER TABLE messages
  ADD CONSTRAINT messages_music_track_check
  CHECK (music_track_id IS NULL OR (is_bot AND bot_category = 'music'));

-- The songs already posted: the play log says which track went to which room and when, and
-- the post's text is that track's caption. Both must agree, or the post stays as it is.
UPDATE messages m
   SET music_track_id = x.track_id
  FROM (
    SELECT DISTINCT ON (m2.id) m2.id, p.track_id
      FROM messages m2
      JOIN cinderella_track_plays p
        ON p.group_id = m2.group_id
       AND abs(extract(epoch FROM p.played_at - m2.sent_at)) < 120
      JOIN cinderella_tracks t ON t.id = p.track_id
     WHERE m2.is_bot AND m2.bot_category = 'music'
       AND m2.text_body = CASE WHEN coalesce(t.artist, '') = '' THEN t.title
                               ELSE t.title || ' - ' || t.artist END
     ORDER BY m2.id, abs(extract(epoch FROM p.played_at - m2.sent_at))
  ) x
 WHERE m.id = x.id;
