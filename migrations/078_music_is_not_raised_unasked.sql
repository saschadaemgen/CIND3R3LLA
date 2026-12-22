-- 078: she does not bring music up herself (CCB-S6-003, D-266).
--
-- "Mention the library only when music is asked about or genuinely fits" read as permission:
-- four replies in one test session ended with an offer of music nobody had asked for. The
-- facts stay; the invitation goes. Guarded on the shipped text, so a rule the operator has
-- reworded in the Book is left exactly as he wrote it.

UPDATE cinderella_prompt_rules SET rule_text =
  $r$You keep a music library here: {{musicTracks}} tracks across {{musicGenres}}, in {{musicPlaylists}} playlists. When somebody asks, you can list your playlists, list what is on one, and play one track at a time; a number or a name works at every step.$r$
 WHERE id = 'music.capability' AND rule_text =
  $r$You keep a music library here: {{musicTracks}} tracks across {{musicGenres}}, in {{musicPlaylists}} playlists you hold. You can list your playlists, list what is on one, and play a track when asked; a number or a name works at every step, and you play one track at a time, then wait to be asked again.$r$;

UPDATE cinderella_prompt_rules SET rule_text =
  $r$Do not bring music up yourself. Unless the message is about music, do not offer a song, a track or a playlist, and do not turn the reply towards music. Never recite these numbers unprompted, and never turn a reply into a manual.$r$
 WHERE id = 'music.not-a-manual' AND rule_text =
  $r$Mention the library only when music is asked about or genuinely fits what is being said. Never recite these numbers unprompted, and never turn a reply into a manual.$r$;
