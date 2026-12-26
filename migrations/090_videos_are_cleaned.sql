-- A published video is a cleaned copy (D-288).
--
-- Until now every video was marked "no stripper for this format", and that mark is what lets
-- the public route serve the member's own file. There is a stripper now, so the mark is no
-- longer true, and taking it away is the whole migration: the serving gate reads a file with
-- no derivative and no mark as not publishable, and makes the cleaned copy at the next boot
-- or at the first request, whichever comes first. A video that cannot be cleaned is withheld
-- and reported, as a picture is.

UPDATE messages
   SET media_strip_skipped = NULL
 WHERE media_strip_skipped IS NOT NULL
   AND media_derived_path IS NULL
   AND lower(media_mime) IN ('video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/x-msvideo');
