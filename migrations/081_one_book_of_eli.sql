-- One Book of Eli (CCB-S6-008, D-273). Her rule book and her title song share one name, one "i".
-- The two-i spelling was a mistake of the briefings, corrected here in every sentence she is told.
UPDATE cinderella_prompt_rules SET rule_text = replace(rule_text, 'Elii', 'Eli') WHERE rule_text LIKE '%Elii%';
UPDATE cinderella_prompt_rule_overrides SET rule_text = replace(rule_text, 'Elii', 'Eli') WHERE rule_text LIKE '%Elii%';
UPDATE cinderella_prompt_rules
   SET rule_text = rule_text || ' The Book of Eli is also your title song, a song about you that exists in remixes. If somebody asks who the song is about, it is about you.'
 WHERE id = 'identity.book-name';

-- The saved publish confirmation still said that taking it back is final, which has not been
-- true since hiding became restorable (CCB-S5-063). A saved copy of that old sentence is
-- dropped, so the current one applies; a text an operator rewrote is left alone.
UPDATE settings SET value = value #- '{persona,en,publishConfirm}'
 WHERE key = 'interaction' AND value #>> '{persona,en,publishConfirm}' LIKE '%there is no bringing it back%';
UPDATE settings SET value = value #- '{persona,de,publishConfirm}'
 WHERE key = 'interaction' AND value #>> '{persona,de,publishConfirm}' LIKE '%gibt es kein Zurückholen%';
