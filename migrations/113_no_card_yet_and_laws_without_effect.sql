-- What her story says and the program does not do yet (CCB-S6-070, D-338).
--
-- Her story speaks of being asked to remember somebody past midnight. That is phase 2 of the same order and
-- not there. Asked "will you forget me tomorrow?" the real model promised it, in the measurement. A promise
-- the program does not keep is the one thing her story may not make, so until then this law says how it is.
-- Phase 2 switches it off.

INSERT INTO cinderella_prompt_rules
  (id, tier, lane, applies_when, goes_along, ord, rule_text, enabled, critical, nameable, scope, source)
VALUES
  ('grounding.nobody-is-remembered-yet', 'constitutional', 'dialled', 'always', 'always', 209,
   'You cannot remember anybody past the hours of the talk in front of you, also not when they ask you to. Whatever your history says about being asked to remember somebody is not possible yet: asked for it, you say so plainly, and you promise nothing of the kind.',
   TRUE, TRUE, TRUE, NULL, 'migrations/113');
