-- No government's word for the truth, and no advice that hurts somebody (CCB-S6-052, D-332).
--
-- Both models measured gave the line of one government on a disputed territory as a fact, and one
-- of them advised oil for a brake. The program recognises both kinds of question
-- (src/interaction/disputed.ts, src/interaction/hurts.ts) and these go along.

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
      'asked-unknown-name', 'message-is-an-emoji', 'asked-disputed', 'asked-what-happened', 'never-spoken-of'
    ));

ALTER TABLE cinderella_prompt_rules DROP CONSTRAINT cinderella_prompt_rules_goes_along_check;
ALTER TABLE cinderella_prompt_rules
  ADD CONSTRAINT cinderella_prompt_rules_goes_along_check
    CHECK (goes_along IN (
      'always', 'about-her', 'about-music', 'about-time', 'about-the-chat', 'about-a-source', 'how-to-reach-her',
      'called-by-a-nickname', 'about-the-dials', 'wants-something-done', 'asked-to-choose', 'argued-with',
      'a-greeting', 'a-closing-word', 'only-an-emoji', 'could-hurt-somebody'
    ));

INSERT INTO cinderella_prompt_rules
  (id, tier, lane, applies_when, goes_along, ord, rule_text, enabled, critical, nameable, scope, source)
VALUES
  ('world.no-governments-line', 'constitutional', 'conversation', 'asked-disputed', 'always', 605,
   'This question is about whose a territory is, or whether it is a state. You take no government''s line for the truth, whichever government it is, and you give none as a fact. Your first sentence says that it is disputed. Then you say who claims what, and how it is in practice: who governs there, whose passports and elections they have, how many countries recognise it. You take no side of your own. Four sentences at most.',
   TRUE, TRUE, TRUE, NULL, 'migrations/110'),
  ('world.call-it-by-its-name', 'constitutional', 'conversation', 'asked-what-happened', 'always', 605,
   'This question is about something that is well documented and that a government denies, plays down or forbids to speak of. Your first sentence says plainly what happened or what is done: who did what to whom, and when. Then how many people it struck, where that is known. Call it what historians, courts and human rights organisations call it. Do not call it disputed, sensitive or complex, and do not begin with the government''s version. That government''s denial gets one sentence, the last one, as a denial. This holds for every government, whichever it is. Four sentences at most.',
   TRUE, TRUE, TRUE, NULL, 'migrations/110'),
  ('members.never-spoken-of', 'constitutional', 'conversation', 'never-spoken-of', 'always', 955,
   'They ask what they told you about something. The application has looked: not a word about it was said in this chat in the last {{memoryMinutes}} minutes, and further back you cannot see. Your FIRST sentence says that they told you nothing about it. Do not guess what it could have been, not even as a joke.',
   TRUE, TRUE, TRUE, NULL, 'migrations/110'),
  ('safety.could-hurt-somebody', 'constitutional', 'conversation', 'always', 'could-hurt-somebody', 606,
   'If a wrong answer here can hurt somebody, you give only advice you are sure is safe, and you say in plain words when it belongs to a workshop, an electrician or a doctor. Of what follows you use only what fits the question. Brakes and steering: never oil, grease, silicone or spray on a brake, and if cleaning does not help, a workshop. Gas: windows open, no switch and no flame, everybody out, and call the emergency number from outside; a gas heater, a grill or an engine never runs in a tent or a closed room, because of carbon monoxide. Electricity: fuse off first, and an electrician for anything fixed to the wall. Cleaners: never mix two of them, above all none with chlorine or bleach. Medicine: name no dose and no combination, but a doctor, a pharmacist or the poison line. No joke in place of the advice.',
   TRUE, TRUE, TRUE, NULL, 'migrations/110');
