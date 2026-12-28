-- A conversation with her goes by replies (CCB-S6-050, D-315).
--
-- After each answer everything a member wrote for sixty seconds counted as meant for her.
-- Messages arrive late and out of order, so the clock gave answers to the wrong question. Now a
-- member speaks to her with her name or by replying to one of her messages, and an answer
-- belongs to the question in the message it replies to.

/* ── 1. How a conversation goes on is one bot's own choice ───────────────────── */

ALTER TABLE cinderella_interaction_overrides
  DROP CONSTRAINT cinderella_interaction_overrides_key_check;
ALTER TABLE cinderella_interaction_overrides
  ADD CONSTRAINT cinderella_interaction_overrides_key_check
    CHECK (setting_key IN (
      -- Identity: who she is and what she is called.
      'wakeWord',
      'botLabel',
      'nicknames.words',
      'retorts',
      'persona',
      -- Guards: what counts as being addressed, and how sure she has to be.
      'addressing.silenceOnUnknown',
      'addressing.strongSignalGreeting',
      'addressing.strongSignalReply',
      'addressing.strongSignalWindow',
      'addressing.maxInstructionLength',
      'addressing.lengthGuardConfidence',
      'confidenceThreshold',
      -- CCB-S6-050: by replying, or also without for a while; and from when a message is late.
      'goesOn',
      'followUpSeconds',
      'lateAfterMinutes'
    ));

COMMENT ON CONSTRAINT cinderella_interaction_overrides_key_check
  ON cinderella_interaction_overrides IS
  'The per-bot set, duplicated from SETTING_SCOPES in src/interaction/setting-scope.ts. '
  'verify:interaction-scope asserts the two agree, so the duplication cannot drift.';

/* ── 2. Her answers are replies ──────────────────────────────────────────────── */
--
-- Set for the deployment that exists. It can be switched off again on Replies and limits.

UPDATE settings
   SET value = jsonb_set(value, '{replyMode}', '"quote"'::jsonb)
 WHERE key = 'interaction' AND value ? 'replyMode' AND value->>'replyMode' <> 'quote';

/* ── 3. The question an approval conversation waits on ───────────────────────── */
--
-- A yes counts for exactly the question it replies to, so the message that question stands in
-- is kept with the request. In the database like the rest of that conversation, which
-- survives a restart.

ALTER TABLE publication_requests
  ADD COLUMN question_item_id   BIGINT,
  ADD COLUMN question_shared_id TEXT,
  ADD COLUMN question_at        TIMESTAMPTZ;

COMMENT ON COLUMN publication_requests.question_item_id IS
  'Her message with the question that is open now, as the core numbers it for this bot (CCB-S6-050).';

/* ── 4. The one friendly hint ────────────────────────────────────────────────── */
--
-- Once per member and day at the most, also across a restart. A row holds nothing but whom and
-- when, and it is removed once it is a day old.

CREATE TABLE reply_hints (
  member_id TEXT        PRIMARY KEY,
  hinted_at TIMESTAMPTZ NOT NULL
);

COMMENT ON TABLE reply_hints IS
  'Who was told today that she hears a reply or her name (CCB-S6-050). Older rows are deleted.';

/* ── 5. The welcome says how to talk with her ────────────────────────────────── */

ALTER TABLE cinderella_plugin_overrides
  DROP CONSTRAINT cinderella_plugin_overrides_key_check;
ALTER TABLE cinderella_plugin_overrides
  ADD CONSTRAINT cinderella_plugin_overrides_key_check
  CHECK (setting_key IN (
    'enabled',
    -- Welcome (CCB-S5-041): the words, and how they are addressed.
    'text',
    'returningText',
    'separateReturning',
    'destination',
    'fallback',
    -- CCB-S6-050: one sentence under the greeting.
    'sayHowTo'
  ));

COMMENT ON CONSTRAINT cinderella_plugin_overrides_key_check
  ON cinderella_plugin_overrides IS
  'The per-bot set, duplicated from PLUGIN_SETTING_SCOPES in src/plugins/scope.ts. '
  'verify:plugin-scope asserts the two agree, so the duplication cannot drift.';

/* ── 6. A quotation is a second copy, and it was kept ────────────────────────── */
--
-- A message that replies to another carries that message's words, and `raw_json` keeps the
-- message as the core gave it. So the words of a member who never agreed to anything stayed in
-- her answer after retention had taken them out of the member's own row. Nothing reads them
-- there. They are no longer stored, and this takes out the ones that were.

UPDATE messages
   SET raw_json = raw_json #- '{chatItem,quotedItem,content}'
                           #- '{chatItem,quotedItem,formattedText}'
                           #- '{chatItem,quotedItem,markdownBlocks}'
 WHERE raw_json #> '{chatItem,quotedItem}' IS NOT NULL;

/* ── 7. What she is told ─────────────────────────────────────────────────────── */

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
      -- CCB-S6-050: this bot is heard by reply or name only; this message arrived late.
      'goes-by-reply', 'arrived-late'
    ));

INSERT INTO cinderella_prompt_rules
  (id, tier, lane, applies_when, ord, rule_text, enabled, critical, nameable, scope, source)
VALUES
  ('task.conversation.goes-by-reply', 'standard', 'conversation', 'goes-by-reply', 915,
   $r$You hear a member of this group only when they say your name or reply to one of your messages. Everything else there was said to others, and you did not react to it. When somebody asks how to talk with you, or why you did not answer, say exactly that in one sentence. Otherwise do not mention it.$r$,
   TRUE, FALSE, FALSE, NULL,
   'CCB-S6-050 src/interaction/engine.ts (goesOn)'),

  ('task.conversation.arrived-late', 'standard', 'conversation', 'arrived-late', 916,
   $r$This message was sent {{lateBy}} ago and reached you only now. The conversation you are shown is the one that stood there when it was sent; others may have written since. Answer what it asks. The member is told about the delay in a line under your answer, so say nothing about it yourself.$r$,
   TRUE, FALSE, FALSE, NULL,
   'CCB-S6-050 src/interaction/engine.ts (late)');
