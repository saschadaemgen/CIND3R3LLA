-- 117: the terms have a version, and one word to stay published (CCB-S6-071, D-347).
--
-- A member agrees to the terms as they are. When they change, whoever agreed to older ones is
-- PAUSED: what is public stays, and nothing new of theirs goes public until they say themselves
-- that they agree to the new ones. NOTHING HERE MOVES ANYBODY: a version is written to a consent
-- by the member's own message and by nothing else.
--
-- The pause is worked out and not stored, like the rest of publication (D-003). What is stored is
-- the end of one, because what was written in between stays private for good.

CREATE TABLE consent_terms (
  version         INTEGER     PRIMARY KEY CHECK (version >= 1),
  /* From when on it holds. For version 1 the day versions began. */
  published_at    TIMESTAMPTZ NOT NULL,
  published_by    TEXT        NOT NULL,
  /* What the question said, as it was asked. NULL for version 1: the wording in the program. */
  text_en         TEXT,
  text_de         TEXT,
  names_claude    BOOLEAN     NOT NULL DEFAULT FALSE,
  privacy_page    TEXT,
  privacy_page_de TEXT
);
INSERT INTO consent_terms (version, published_at, published_by) VALUES (1, now(), 'before-versions');

-- The default is the OLDEST version: a consent written without saying which one is paused as soon
-- as there is a newer one, and never the other way round. Everybody who agreed so far gets the 1.
ALTER TABLE consent ADD COLUMN terms_version INTEGER NOT NULL DEFAULT 1 REFERENCES consent_terms(version);
ALTER TABLE consent ADD COLUMN terms_agreed_at TIMESTAMPTZ;
/* The version for which they were told once that one word brings them back. */
ALTER TABLE consent ADD COLUMN terms_hinted INTEGER;
ALTER TABLE publication_requests ADD COLUMN terms_version INTEGER NOT NULL DEFAULT 1 REFERENCES consent_terms(version);

-- The journal says which version a decision was for, and which one stood before.
ALTER TABLE consent_actions DROP CONSTRAINT consent_actions_action_check;
ALTER TABLE consent_actions ADD CONSTRAINT consent_actions_action_check
  CHECK (action IN ('opt_in', 'opt_out', 'hide', 'delete', 'restore', 'republish'));
ALTER TABLE consent_actions ADD COLUMN terms_version INTEGER;
ALTER TABLE consent_actions ADD COLUMN prev_terms_version INTEGER;

-- A pause that ended. Two clocks on purpose: what reached her after the change is judged by hers,
-- and what a member wrote before their word by the member's. SimpleX gives whole seconds, so within
-- the second of the word it is again hers that says which came first.
CREATE TABLE consent_pauses (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id    TEXT        NOT NULL,
  from_version INTEGER     NOT NULL,
  to_version   INTEGER     NOT NULL,
  paused_from  TIMESTAMPTZ NOT NULL,
  /* When the member sent the word, and when it was recorded. */
  word_at      TIMESTAMPTZ NOT NULL,
  ended_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (to_version > from_version)
);
CREATE INDEX consent_pauses_member_idx ON consent_pauses (member_id);

-- What she tells each group about it, once. The row is written with the version, and she works
-- through the rows: a restart in between loses none and says none twice.
CREATE TABLE consent_terms_announcements (
  version        INTEGER     NOT NULL REFERENCES consent_terms(version),
  bot_profile_id BIGINT      NOT NULL REFERENCES cinderella_bot_profiles(id) ON DELETE CASCADE,
  group_id       BIGINT      NOT NULL,
  group_name     TEXT        NOT NULL,
  lang           TEXT        NOT NULL,
  text           TEXT        NOT NULL,
  /* waiting: not said yet. sending: begun, and looked for in the chat before it is said again.
     unclear: it cannot be told whether it was said, so she does not say it. dropped: newer terms. */
  state          TEXT        NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','sending','sent','unclear','dropped')),
  began_at       TIMESTAMPTZ,
  sent_at        TIMESTAMPTZ,
  PRIMARY KEY (version, bot_profile_id, group_id)
);

-- An edit is something new. When a message was changed was not kept until now; NULL: never, or before this.
ALTER TABLE messages ADD COLUMN edited_at TIMESTAMPTZ;
CREATE FUNCTION note_message_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.text_body IS DISTINCT FROM OLD.text_body AND NEW.content_swept_at IS NULL THEN
    NEW.edited_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER messages_note_edit BEFORE UPDATE OF text_body ON messages
  FOR EACH ROW EXECUTE FUNCTION note_message_edit();

-- A consent with the moment since when it is paused, or NULL. Every reader asks here.
CREATE VIEW consent_now AS
SELECT c.member_id, c.opted_in_at, c.revoked_at, c.approved_at, c.picture_consented_at,
       c.reactions_consented_at, c.terms_version, c.terms_agreed_at, c.terms_hinted,
       (SELECT min(t.published_at) FROM consent_terms t WHERE t.version > c.terms_version) AS paused_from
  FROM consent c;

-- The two views of 096 with the pause in them. Nothing else about them changed.
CREATE OR REPLACE VIEW message_publish_state AS
 WITH base AS (
         SELECT m.id,
            m.group_id,
            m.group_msg_id,
            m.sender_member_id,
            m.sent_at,
            m.is_bot,
            m.bot_category,
            m.reply_to_id,
            m.deleted = false AND m.group_deleted = false AND m.moderation_state <> 'rejected'::moderation_state AND NOT (EXISTS ( SELECT 1
                   FROM evidence_holds h
                  WHERE h.message_id = m.id AND (h.source = 'csam'::text OR h.state = 'escalated'::text) AND (h.state = ANY (ARRAY['active'::text, 'escalated'::text])))) AND (NOT m.is_bot OR m.mentions_scanned AND (b.mention_guard <> 'withhold'::text OR NOT (EXISTS ( SELECT 1
                   FROM message_mentions mm
                     LEFT JOIN consent_now mc ON mc.member_id = mm.member_id
                  WHERE mm.message_id = m.id AND (mm.member_id IS NULL OR mc.member_id IS NULL OR mc.revoked_at IS NOT NULL OR mc.approved_at IS NULL
                    OR mc.paused_from <= m.captured_at OR EXISTS (SELECT 1 FROM consent_pauses q
                      WHERE q.member_id = mm.member_id AND m.captured_at >= q.paused_from AND m.captured_at < q.ended_at)))))) AND
                CASE
                    WHEN m.is_bot AND m.bot_category = 'bridge'::text THEN m.bridge_channel_key IS NOT NULL AND (EXISTS ( SELECT 1
                       FROM cinderella_bridge_channel_publication p
                      WHERE p.channel_key = m.bridge_channel_key AND p.publish))
                    WHEN m.is_bot THEN b.publish_bot AND m.bot_category IS NOT NULL
                      AND m.bot_category <> 'consent'::text AND (b.categories -> m.bot_category) = 'true'::jsonb
                    ELSE (m.member_category IS NULL OR (mp.categories -> m.member_category) = 'true'::jsonb)
                      AND (s.released OR (c.member_id IS NOT NULL AND c.revoked_at IS NULL AND c.approved_at IS NOT NULL AND m.sent_at >= c.opted_in_at AND NOT t.paused))
                      AND COALESCE(m.member_category, ''::text) NOT IN ('consent', 'confirmation', 'pending') AND (s.released OR NOT (EXISTS ( SELECT 1
                       FROM consent_gaps g
                      WHERE g.member_id = m.sender_member_id AND m.sent_at >= g.gap_start AND m.sent_at < g.gap_end)))
                END AS self_published,
            s.released,
            (c.member_id IS NOT NULL AND c.revoked_at IS NULL AND c.approved_at IS NOT NULL AND m.sent_at >= c.opted_in_at AND NOT t.paused
              AND NOT (EXISTS ( SELECT 1 FROM consent_gaps g
                                 WHERE g.member_id = m.sender_member_id AND m.sent_at >= g.gap_start AND m.sent_at < g.gap_end))) AS standing,
            -- A channel post itself is shown only by a stream that ticked its channel.
            NOT m.channel_post AND (NOT m.is_bot OR m.bot_category IS DISTINCT FROM 'bridge'::text OR (b.categories -> 'bridge'::text) = 'true'::jsonb) AS in_stream
           FROM messages m
             LEFT JOIN consent_now c ON c.member_id = m.sender_member_id
             CROSS JOIN bot_publish_settings b
             CROSS JOIN member_publish_settings mp
             CROSS JOIN LATERAL (
               -- One post released once: the author asked for it and the operator said yes.
               SELECT NOT m.is_bot AND EXISTS (
                        SELECT 1 FROM publication_requests q
                         WHERE q.message_id = m.id AND q.kind = 'single' AND q.state = 'approved'
                           AND q.member_id = m.sender_member_id) AS released
             ) s
             CROSS JOIN LATERAL (
               -- Written or changed while its author had not agreed to the terms that were in force.
               SELECT COALESCE(GREATEST(m.captured_at, m.edited_at) >= c.paused_from, FALSE)
                   OR EXISTS (SELECT 1 FROM consent_pauses q
                               WHERE q.member_id = m.sender_member_id
                                 AND ((m.captured_at >= q.paused_from
                                       AND (m.sent_at < q.word_at OR m.sent_at = q.word_at AND m.captured_at < q.ended_at))
                                   OR (m.edited_at >= q.paused_from AND m.edited_at < q.ended_at))) AS paused
             ) t
        )
 SELECT b.id,
    b.group_id,
    b.group_msg_id,
    b.sender_member_id,
    b.sent_at,
    b.self_published AND (b.released OR b.reply_to_id IS NULL OR COALESCE(p.self_published AND p.standing, false)) AS published,
    b.in_stream,
    b.standing
   FROM base b
     LEFT JOIN base p ON p.id = b.reply_to_id;

CREATE OR REPLACE VIEW published_messages AS
SELECT
  m.id,
  m.group_id,
  m.group_msg_id,
  m.shared_msg_id,
  m.sender_member_id,
  -- A single post released without its author's name carries none.
  CASE WHEN NOT m.is_bot AND NOT COALESCE(s.standing, false) AND EXISTS (
         SELECT 1 FROM publication_requests q
          WHERE q.message_id = m.id AND q.kind = 'single' AND q.state = 'approved' AND NOT q.with_name)
       THEN 'A member'
       -- A channel post is sent by its channel, so an unnamed channel is unnamed here too.
       WHEN m.channel_post AND anon.hide THEN 'A channel'
       ELSE m.sender_display_name END AS sender_display_name,
  m.sent_at,
  m.type,
  CASE WHEN anon.hide THEN replace(mr.body, m.bridge_channel_name, anon.placeholder)
       ELSE mr.body END AS text_body,
  -- Structured formatting runs (CCB-S3-025), suppressed to NULL whenever either
  -- redaction could alter the text, so the runs can never carry a redacted name
  -- to the public.
  CASE
    WHEN m.is_bot AND r.pattern IS NOT NULL THEN NULL
    WHEN anon.hide THEN NULL
    WHEN jsonb_typeof(m.raw_json -> 'chatItem' -> 'formattedText') = 'array' THEN (
      SELECT jsonb_agg(
               jsonb_build_object('f', e.value -> 'format' ->> 'type', 't', e.value ->> 'text')
               ORDER BY e.ord
             )
      FROM jsonb_array_elements(m.raw_json -> 'chatItem' -> 'formattedText')
        WITH ORDINALITY AS e(value, ord)
    )
    ELSE NULL
  END AS formatted_text,
  m.links_text,
  m.media_path,
  m.media_mime,
  m.media_size,
  m.media_derived_path,
  m.media_strip_skipped,
  m.deleted,
  m.group_deleted,
  m.moderation_state,
  m.media_error,
  m.captured_at,
  m.is_bot,
  m.bot_category,
  m.member_category,
  m.reply_to_id,
  m.video_provider,
  m.video_id,
  m.video_start,
  m.video_title,
  m.bot_lang,
  CASE WHEN anon.hide THEN replace(m.search_body, m.bridge_channel_name, anon.placeholder)
       ELSE m.search_body END AS search_body,
  CASE WHEN anon.hide THEN NULL ELSE m.search END AS search,
  -- `redacted` now means "either redaction altered this body": a mentioned member's
  -- name, or an anonymised channel's. Nothing reads this column today (it has had no
  -- consumer since migration 019 exposed it), and a future one should know it answers
  -- the general question rather than the mention-only one it used to.
  (m.text_body IS DISTINCT FROM
    CASE WHEN anon.hide THEN replace(mr.body, m.bridge_channel_name, anon.placeholder)
         ELSE mr.body END) AS redacted,
  -- THE CHANNEL ORIGIN, as the public may see it. The public id is present
  -- whether or not the channel is anonymised, because it is what both surfaces
  -- filter and group by and it discloses nothing; the NAME is present only when
  -- the operator has not asked for it to be hidden.
  pub.public_id AS bridge_channel_public_id,
  CASE WHEN anon.hide THEN NULL ELSE m.bridge_channel_name END AS bridge_channel_name,
  s.in_stream,
  m.channel_post
FROM messages m
JOIN message_publish_state s ON s.id = m.id
LEFT JOIN LATERAL (
  SELECT '(?<![[:alnum:]_])(' || string_agg(
           mm.display_pattern,
           '|'
           ORDER BY length(mm.display_pattern) DESC, mm.display_pattern
         ) || ')(?![[:alnum:]_])' AS pattern
  FROM message_mentions mm
  LEFT JOIN consent_now mc ON mc.member_id = mm.member_id
  WHERE mm.message_id = m.id
    AND mm.display_name <> ''
    AND (mm.member_id IS NULL OR mc.member_id IS NULL OR mc.revoked_at IS NOT NULL OR mc.approved_at IS NULL
         OR mc.paused_from <= m.captured_at OR EXISTS (SELECT 1 FROM consent_pauses q
                      WHERE q.member_id = mm.member_id AND m.captured_at >= q.paused_from AND m.captured_at < q.ended_at))
) r ON m.is_bot
CROSS JOIN (
  SELECT (SELECT value -> 'persona' FROM settings WHERE key = 'interaction') AS persona
) pj
-- The mention-redacted body, computed ONCE. Migration 019 repeated this
-- expression, and anonymisation would have made it three copies of the same
-- twenty lines; a third copy is a third place to forget an edit.
LEFT JOIN LATERAL (
  SELECT CASE
    WHEN m.is_bot AND r.pattern IS NOT NULL AND m.text_body IS NOT NULL
      THEN regexp_replace(
             m.text_body,
             r.pattern,
             replace(
               COALESCE(
                 pj.persona -> m.bot_lang ->> 'redactedMember',
                 pj.persona -> 'en' ->> 'redactedMember',
                 'that member'
               ),
               '\', '\\'
             ),
             'g'
           )
    ELSE m.text_body
  END AS body
) mr ON TRUE
LEFT JOIN LATERAL (
  SELECT p.public_id, p.anonymise
  FROM cinderella_bridge_channel_publication p
  WHERE p.channel_key = m.bridge_channel_key
) pub ON m.bridge_channel_key IS NOT NULL
LEFT JOIN LATERAL (
  SELECT
    COALESCE(pub.anonymise, FALSE)
      AND m.bridge_channel_name IS NOT NULL
      AND m.bridge_channel_name <> '' AS hide,
    COALESCE(
      pj.persona -> m.bot_lang ->> 'bridgeAnonymousChannel',
      pj.persona -> 'en' ->> 'bridgeAnonymousChannel',
      '(not named)'
    ) AS placeholder
) anon ON TRUE
WHERE s.published;
