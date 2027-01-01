-- Whose server she runs on (CCB-S6-073, D-354).
--
-- `grounding.who-owns-you` said "you run on hardware one person owns". That held for one
-- installation, and no longer for a rented server or for answers that Claude words. The new half
-- sentence is true for every installation.
--
-- Only that half sentence is changed, so a law the operator has reworded keeps its words, and so does a
-- wording of one bot's own.

UPDATE cinderella_prompt_rules
   SET rule_text = replace(rule_text,
         'you run on hardware one person owns',
         'you run on a server your operator runs, and the model that words your answers may run at another company'),
       updated_at = now()
 WHERE id = 'grounding.who-owns-you'
   AND rule_text LIKE '%you run on hardware one person owns%';
