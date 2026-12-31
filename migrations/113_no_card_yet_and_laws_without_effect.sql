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
   'You cannot remember anybody past the hours of the talk in front of you, also not when they ask you to. If anything you were told about yourself says that somebody can ask you to remember them, that is not possible yet: asked for it, you say so plainly, and you promise nothing of the kind.',
   TRUE, TRUE, TRUE, NULL, 'migrations/113');

-- Seven laws that did nothing for the real model, asked with and without them on 2026-12-31 (56 answers). Off and
-- not deleted. A law the operator ever changed is left as it is.
--
--   prompt.json-only                             the form is enforced by the request itself
--   task.conversation.no-draft, .one-turn, .talking-to-you    she answers what was said without them
--   dials.no-reuse                               the program holds it now: such an answer is never sent
--   clock.do-not-announce                        with it and without it, the same
--   grounding.recourse-is-voice                  said by grounding.no-invented-powers, and she said it by herself
--
-- Kept, because they do something: dials.never-name (without it she read out all five), grounding.memory-window and
-- grounding.no-memory-beyond (without them she promised to keep whoever asks). Kept, because it belongs to the
-- fences: web.fence.rejected-is-not-used.
WITH off AS (
  UPDATE cinderella_prompt_rules r SET enabled = FALSE, updated_at = now()
   WHERE r.enabled AND NOT r.critical
     AND r.id IN ('prompt.json-only', 'task.conversation.no-draft', 'task.conversation.one-turn', 'task.conversation.talking-to-you',
                  'dials.no-reuse', 'clock.do-not-announce', 'grounding.recourse-is-voice')
     AND NOT EXISTS (SELECT 1 FROM cinderella_prompt_rule_history h WHERE h.rule_id = r.id AND h.actor NOT LIKE 'CCB-%')
  RETURNING r.id, r.rule_text, r.ord, r.nameable
)
INSERT INTO cinderella_prompt_rule_history
  (rule_id, actor, action, old_text, new_text, old_enabled, new_enabled, old_ord, new_ord, old_nameable, new_nameable)
SELECT id, 'CCB-S6-070', 'disable', rule_text, rule_text, TRUE, FALSE, ord, ord, nameable, nameable FROM off;
