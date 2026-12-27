-- Voice messages and documents are cleaned before they are published (D-298).
--
-- Until now a file without a cleaner carried a mark that let the public route serve the
-- member's own file. The route serves cleaned copies only now, so the mark means the opposite:
-- "refused, never published". The old marks are taken away and the boot check judges every
-- such file afresh: it gets a clean copy, or a mark with the reason.

UPDATE messages
   SET media_strip_skipped = NULL
 WHERE media_strip_skipped IS NOT NULL
   AND media_derived_path IS NULL;
