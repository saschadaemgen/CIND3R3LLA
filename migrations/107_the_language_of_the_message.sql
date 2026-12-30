-- She answers in the language of the message (CCB-S6-052, D-325).
--
-- The request always named a language, and it was English for everything that was not German. Now
-- it names the one the message is in, and none at all where nobody can tell.
UPDATE cinderella_prompt_rules
   SET rule_text = 'Answer in the language named under "language". Where none is named, answer in the language the member''s message is written in, whichever it is. In German use natural du-form.',
       updated_at = now()
 WHERE id = 'prompt.language'
   AND rule_text = 'Use the requested language. In German use natural du-form.';
