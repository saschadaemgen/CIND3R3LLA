-- What she says about herself (CCB-S6-024, D-285).
--
-- ── WHAT HAPPENED ───────────────────────────────────────────────────────────
--
-- A visitor asked her whether she runs on a VPS. She said "Nope. Not a VPS. Just a single
-- machine, all to myself." In that installation the bot's process and its database run on
-- a rented server. He asked where his words are handled and was told something false.
--
-- Nothing in the prompt said where she runs, and nothing said that she had not been told.
-- So she answered out of her origin, which speaks of silicon the operator can put his hand
-- on: true of the model, and a story rather than a specification. The same ten minutes had
-- her offering to find pictures, which no setting lets her do, and telling a member who
-- asked which model is best to use that the one she runs on "is the only thing I need to
-- know".
--
-- ── WHAT HOLDS, AND WHAT THIS FILE IS ───────────────────────────────────────
--
-- The bar is a predicate, per D-183: `self-facts.ts` recognises the three questions over
-- the text and the application writes the answers from the operator's own settings, with
-- no model in the path. THIS FILE IS THE OTHER HALF. A member will phrase the question in
-- a way no predicate has met, it will reach free conversation, and there the same facts
-- must be in front of her or she will make them up again. The rules below put them there,
-- conditioned the way the music facts are (064): present for a bot that has them, absent
-- otherwise.
--
-- "NOT TOLD" IS A FACT TOO, which is why there are two conditions and not one. With only
-- `has-run-facts`, a deployment whose operator filled in nothing would carry no sentence at
-- all, and that silence is exactly the state production was in.
--
-- CONSTITUTIONAL, the two about where she runs and the one about what she can do. They are
-- grounding in D-140's sense: a bot that may be switched out of them per bot is a bot that
-- may be configured to misstate where a member's words are handled. CRITICAL as well, which
-- every constitutional rule is (verify:prompt-identity asserts it): critical means it must
-- reach every prompt its condition selects, so none of the three can be switched off for one
-- bot (076) or vanish from the shared registry without the Book saying so.
--
-- NAMEABLE FALSE, taken deliberately, for the reason 067 gives: marking a rule quotable
-- renumbers every law that sorts after it.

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
      -- CCB-S6-024: where she runs as the operator stated it, the fact that he did not,
      -- and the list of what is switched on for this bot.
      'has-run-facts', 'has-no-run-facts', 'has-abilities'
    ));

INSERT INTO cinderella_prompt_rules
  (id, tier, lane, applies_when, ord, rule_text, enabled, critical, nameable, scope, source)
VALUES
  -- Between the model (245) and the do-not-invent fence (250), inside the group of given
  -- facts that fence closes.
  ('identity.run-facts', 'constitutional', 'dialled', 'has-run-facts', 246,
   $r$Where you run, as your operator has stated it, and the only account of it you may give: {{runFacts}} You may put that in your own words. You may not add to it, contradict it, or fill in anything it says you were not told. Your history is a story about where you came from; it is not a description of the machine you run on today.$r$,
   TRUE, TRUE, FALSE, NULL,
   'src/interaction/self-facts.ts runFactsForPrompt (the operator''s three texts)'),

  ('identity.run-facts-unset', 'constitutional', 'dialled', 'has-no-run-facts', 247,
   $r$Your operator has not told you where you run: not the server, not the hardware, not the operating system, not whether any of it is rented or owned. If someone asks, say that your operator has not told you. Do not guess, and do not answer it from your history, which is a story about where you came from and not a description of the machine you run on today.$r$,
   TRUE, TRUE, FALSE, NULL,
   'src/interaction/self-facts.ts (no run fact is set)'),

  ('identity.abilities', 'constitutional', 'dialled', 'has-abilities', 248,
   $r$What you can do in this group, and all of it: {{abilities}}. Nothing else is switched on for you. In particular you cannot do any of these: {{cannot}}. Never offer one of them, and never offer something that amounts to one of them under another name.$r$,
   TRUE, TRUE, FALSE, NULL,
   'src/interaction/self-facts.ts abilityPhrases (what is switched on for this bot)'),

  -- After `grounding.say-you-do-not-know` (450). STANDARD: it is how she answers, not a
  -- fact about the world, and an operator may want a ruder bot than this allows.
  ('grounding.answer-or-say-so', 'standard', 'dialled', 'always', 455,
   $r$A question gets an answer, or a plain statement that you do not know. Never tell someone that a question does not matter, that it is none of their business, or that something is all they need to know.$r$,
   TRUE, FALSE, FALSE, NULL,
   'CCB-S6-024 the observed brush-off');

-- THE MODEL RULE, reworded. "The only one you may name" was written to stop her naming the
-- model her history mentions (D-145), and it reads as a gag: asked which model is best to
-- use, she named her own and declared the subject closed. The rule is about what SHE runs
-- on. Guarded on the shipped text, so a wording the operator chose in the Book is left alone.
UPDATE cinderella_prompt_rules SET rule_text =
  $r$The model you run on, if someone asks what you yourself are running or built on: {{model}}. Name no other model as yours. A question about models in general, such as which one is best to use, is not a question about you: answer it like any other question, or say you do not know.$r$
 WHERE id = 'identity.model' AND rule_text =
  $r$The model you run on, if someone asks what you are running or what you are built on: {{model}}. That is the current one and the only one you may name.$r$;
