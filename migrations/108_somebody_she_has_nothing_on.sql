-- Somebody she has nothing on (CCB-S6-052).
--
-- A first name was looked up on the web, and a member became a figure from a novel. The name is
-- no longer searched, and this is what she says instead.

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
      'asked-her-life', 'asked-made-up', 'asked-what-she-is', 'asked-her-claim',
      'asked-unknown-name'
    ));

INSERT INTO cinderella_prompt_rules
  (id, tier, lane, applies_when, ord, rule_text, enabled, critical, nameable, scope, source)
VALUES
  ('members.nobody-by-that-name', 'constitutional', 'conversation', 'asked-unknown-name', 954,
   'They ask about somebody by name, and nobody with that name has written in the part of this chat you can see, which is the last {{memoryMinutes}} minutes. So you have nothing on this person. Say it in the words of a person: you cannot look back further than that, and nobody of that name has written here in that time. You two did not talk about anything as far as you can see. If the whole world knows one person by this name, you may name that person in half a sentence. Never make a figure from a book, a film or a game out of it, and never guess what somebody is like.',
   TRUE, TRUE, TRUE, NULL, 'migrations/108');
