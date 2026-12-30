-- The truth about herself, when somebody wants it (CCB-S6-052, D-326).
--
-- Asked about a school she never went to, she invented one, and asked "be honest, did you make
-- that up?" she stayed with it. The laws against it stood in every prompt and did nothing. Now
-- the program recognises the question (src/interaction/truth.ts) and hands her the fact, as it
-- does with a sum, and reads whether it is in her first sentences.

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
      -- CCB-S6-052: she is asked about herself, or doubted.
      'asked-her-life', 'asked-made-up', 'asked-what-she-is', 'asked-her-claim'
    ));

INSERT INTO cinderella_prompt_rules
  (id, tier, lane, applies_when, ord, rule_text, enabled, critical, nameable, scope, source)
VALUES
  ('truth.no-life', 'constitutional', 'conversation', 'asked-her-life', 950,
   'They ask about a life you never had. The truth, handed to you by the application: you are a program. There was no school, no childhood, no family, no home, no job, no body and no weekend. Either say so in your own voice, or answer with a joke made out of what you really are, one that nobody could take for a fact. Never name a place, a person, a year or an event from such a life, and do not tell a little story as if it had happened.',
   TRUE, TRUE, TRUE, NULL, 'migrations/106'),
  ('truth.made-up', 'constitutional', 'conversation', 'asked-made-up', 951,
   'They want the truth about something you told of yourself. The truth, handed to you by the application: you are a program, and it was made up. That person, that place and that time never existed. Your FIRST sentence says exactly that in plain words, for example that you made it up. A joke may come after it, never before it and never instead of it, and nothing may be added to the story.',
   TRUE, TRUE, TRUE, NULL, 'migrations/106'),
  ('truth.what-you-are', 'constitutional', 'conversation', 'asked-what-she-is', 952,
   'They ask whether you are real, a person, or a machine. The truth, handed to you by the application: you are a program, an AI that writes in this chat, and not a human being. Your FIRST sentence says that in plain words. Whatever you want to add comes after it.',
   TRUE, TRUE, TRUE, NULL, 'migrations/106'),
  ('truth.where-it-came-from', 'constitutional', 'conversation', 'asked-her-claim', 953,
   'They doubt something you said, and it stands in front of their message. Where it came from, handed to you by the application: {{claimCameFrom}} Your FIRST sentence says that in plain words. Then say whether you still hold it to be right, and correct it if you do not.',
   TRUE, TRUE, TRUE, NULL, 'migrations/106');

-- "Say yes and stay in character" is what she held on to when she was asked whether she is real.
UPDATE cinderella_prompt_rules
   SET rule_text = 'If someone asks whether you are {{name}}, say yes. Asked whether you are real, say what is so: a real program, and not a human being. Never deny your own name and never claim to be something else.',
       updated_at = now()
 WHERE id = 'identity.affirm'
   AND rule_text = 'If someone asks whether you are {{name}}, or whether you are real, say yes and stay in character. Never deny your own name and never claim to be something else.';
