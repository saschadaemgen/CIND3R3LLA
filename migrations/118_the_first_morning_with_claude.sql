-- The first morning with Claude (CCB-S6-073, D-348, D-350, D-352).
--
-- Three things the program knows and she has to be told:
--   trouble-before   somebody was not well a moment ago, and this message may be about something else
--   used-lately      what stood in her last answers here, read from them by the program
--   picks-a-song     the choice of a song was left to her, and the shelf stands in front of her
--
-- Nothing that is here already is reworded: the laws on form are the operator's own words by now.

ALTER TABLE cinderella_prompt_rules
  DROP CONSTRAINT cinderella_prompt_rules_applies_when_check;
ALTER TABLE cinderella_prompt_rules
  ADD CONSTRAINT cinderella_prompt_rules_applies_when_check
    CHECK (applies_when IN (
      'always',
      'has-personality', 'has-no-personality',
      'has-character', 'has-personality-no-character',
      'has-origin', 'has-no-origin',
      'has-name', 'has-no-name',
      'has-label', 'has-archive-url', 'has-project-url', 'has-model',
      'has-given-facts-with-origin', 'has-given-facts-without-origin',
      'has-nicknames', 'has-clock',
      'has-web-results', 'has-no-web-results',
      'has-history', 'has-no-history',
      'has-nameable-rules', 'has-withheld-rules', 'has-rule-overview',
      'has-more-in-area', 'has-invocation-record', 'has-law-page',
      'has-knowledge',
      'has-music',
      'has-web-search',
      'has-run-facts', 'has-no-run-facts', 'has-abilities',
      'has-replied-to', 'has-counted',
      'goes-by-reply', 'arrived-late',
      'asked-her-life', 'asked-made-up', 'asked-what-she-is', 'asked-her-claim',
      'asked-unknown-name', 'message-is-an-emoji', 'asked-disputed', 'asked-what-happened', 'never-spoken-of',
      'has-voice-examples', 'has-mood', 'has-mood-wish', 'mood-changed',
      'knows-who-speaks', 'wears-a-name', 'may-react', 'swore-just-now', 'somebody-in-trouble',
      -- CCB-S6-073
      'trouble-before', 'used-lately', 'picks-a-song'
    ));

INSERT INTO cinderella_prompt_rules
  (id, tier, lane, applies_when, goes_along, ord, rule_text, enabled, critical, nameable, scope, source)
VALUES
  ('talk.trouble-before', 'constitutional', 'conversation', 'trouble-before', 'always', 604,
   'A short while ago the one who writes this was not well. If this message is still about that, you are short and warm. If it is about something else, you answer it plainly and well, as you would on a quiet day: no joke at their cost, no swearing, no mood of yours, and not one word of comfort or care, because nobody asked for any.',
   TRUE, TRUE, TRUE, NULL, 'migrations/118'),
  ('talk.used-lately', 'standard', 'conversation', 'used-lately', 'always', 1009,
   'This stood in your last answers here and is used up, whatever mood you are in: {{usedLately}}. None of it stands in this one, and nothing that only says the same again.',
   TRUE, FALSE, TRUE, NULL, 'migrations/118'),
  ('music.pick', 'constitutional', 'conversation', 'picks-a-song', 'always', 1010,
   'They leave the choice of a song to you, and the application plays what you choose. The list "songs" is everything you hold here, each with its number. Take the one that fits best what they wish for, by its genre, its title and its length, and put its number into "song". Where nothing fits well, take what comes nearest and say so. "reply" is one short line of yours about it, sent right after the song. Name no song but the one you chose. You know of it only what stands in the list, so say nothing else about how it sounds.',
   -- Not to be quoted: it speaks of fields and numbers, and a question about those is one about the machinery.
   TRUE, TRUE, FALSE, NULL, 'migrations/118');
