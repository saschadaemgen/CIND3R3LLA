-- Nothing goes public before the operator approved it (CCB-S6-023, D-284).
--
-- Publication has three keys: the group allows an archive, the author asked, and the operator
-- approved. The third is enforced HERE, where publication is decided for every reader at once:
-- a consent without approval publishes nothing, and one single post publishes only while its
-- request is approved. approved_at has no default, so a row written without saying so is not
-- public.

ALTER TABLE consent ADD COLUMN approved_at TIMESTAMPTZ;
ALTER TABLE consent ADD COLUMN approved_by TEXT;

-- Everybody publishing today stays approved and is asked nothing. A revoked consent is marked
-- too, so that a member who hid their words can still bring them back.
INSERT INTO audit_log (actor, action, target, details)
SELECT 'migration', 'publication.approved-before-approval', member_id,
       jsonb_build_object('optedInAt', opted_in_at, 'note', 'consent existed before approval was introduced')
  FROM consent;
UPDATE consent SET approved_at = now(), approved_by = 'before-approval';

-- Per group. No row means approval is needed.
CREATE TABLE group_publication_settings (
  group_id       BIGINT  PRIMARY KEY,
  needs_approval BOOLEAN NOT NULL DEFAULT TRUE
);

-- What a member asked for and what was decided. 'asking' is a conversation still going on,
-- which the operator does not see. Nothing outside this table creates one for a member.
CREATE TABLE publication_requests (
  id                BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind              TEXT        NOT NULL CHECK (kind IN ('standing','single')),
  state             TEXT        NOT NULL CHECK (state IN ('asking','pending','approved','refused','withdrawn')),
  member_id         TEXT        NOT NULL,
  group_id          BIGINT      NOT NULL,
  group_member_id   BIGINT,
  contact_id        BIGINT,
  bot_profile_id    BIGINT,
  display_name      TEXT        NOT NULL,
  message_id        BIGINT      REFERENCES messages(id) ON DELETE CASCADE,
  step              TEXT        CHECK (step IN ('which','confirm','agree')),
  channel           TEXT        NOT NULL DEFAULT 'group' CHECK (channel IN ('group','direct')),
  with_name         BOOLEAN     NOT NULL DEFAULT TRUE,
  with_picture      BOOLEAN     NOT NULL DEFAULT FALSE,
  with_reactions    BOOLEAN     NOT NULL DEFAULT FALSE,
  picture           TEXT,
  source            TEXT        NOT NULL DEFAULT 'natural' CHECK (source IN ('slash','natural')),
  lang              TEXT        NOT NULL DEFAULT 'en',
  requested_at      TIMESTAMPTZ NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at        TIMESTAMPTZ,
  decided_by        TEXT,
  reason            TEXT,
  member_notified_at   TIMESTAMPTZ,
  operator_notified_at TIMESTAMPTZ,
  CHECK (kind = 'single' OR message_id IS NULL),
  CHECK (kind <> 'single' OR state NOT IN ('pending','approved') OR message_id IS NOT NULL),
  CHECK (state = 'asking' OR step IS NULL)
);
CREATE UNIQUE INDEX publication_requests_one_standing
  ON publication_requests (member_id) WHERE kind = 'standing' AND state = 'pending';
CREATE UNIQUE INDEX publication_requests_one_per_post
  ON publication_requests (member_id, message_id) WHERE kind = 'single' AND state IN ('pending','approved');
CREATE INDEX publication_requests_open ON publication_requests (state, requested_at);
CREATE INDEX publication_requests_message ON publication_requests (message_id) WHERE message_id IS NOT NULL;

-- Reaction totals follow the same rule.
CREATE OR REPLACE VIEW message_reaction_totals AS
SELECT r.message_id, r.reaction, count(*)::int AS total
  FROM message_reactions r
  JOIN consent c ON c.member_id = r.member_id
   AND c.revoked_at IS NULL AND c.approved_at IS NOT NULL AND c.reactions_consented_at IS NOT NULL
 GROUP BY r.message_id, r.reaction;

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
                     LEFT JOIN consent mc ON mc.member_id = mm.member_id
                  WHERE mm.message_id = m.id AND (mm.member_id IS NULL OR mc.member_id IS NULL OR mc.revoked_at IS NOT NULL OR mc.approved_at IS NULL))))) AND
                CASE
                    WHEN m.is_bot AND m.bot_category = 'bridge'::text THEN m.bridge_channel_key IS NOT NULL AND (EXISTS ( SELECT 1
                       FROM cinderella_bridge_channel_publication p
                      WHERE p.channel_key = m.bridge_channel_key AND p.publish))
                    WHEN m.is_bot THEN b.publish_bot AND m.bot_category IS NOT NULL
                      AND m.bot_category <> 'consent'::text AND (b.categories -> m.bot_category) = 'true'::jsonb
                    ELSE (m.member_category IS NULL OR (mp.categories -> m.member_category) = 'true'::jsonb)
                      AND (s.released OR (c.member_id IS NOT NULL AND c.revoked_at IS NULL AND c.approved_at IS NOT NULL AND m.sent_at >= c.opted_in_at))
                      AND COALESCE(m.member_category, ''::text) NOT IN ('consent', 'confirmation', 'pending') AND (s.released OR NOT (EXISTS ( SELECT 1
                       FROM consent_gaps g
                      WHERE g.member_id = m.sender_member_id AND m.sent_at >= g.gap_start AND m.sent_at < g.gap_end)))
                END AS self_published,
            s.released,
            (c.member_id IS NOT NULL AND c.revoked_at IS NULL AND c.approved_at IS NOT NULL AND m.sent_at >= c.opted_in_at
              AND NOT (EXISTS ( SELECT 1 FROM consent_gaps g
                                 WHERE g.member_id = m.sender_member_id AND m.sent_at >= g.gap_start AND m.sent_at < g.gap_end))) AS standing,
            NOT m.is_bot OR m.bot_category IS DISTINCT FROM 'bridge'::text OR (b.categories -> 'bridge'::text) = 'true'::jsonb AS in_stream
           FROM messages m
             LEFT JOIN consent c ON c.member_id = m.sender_member_id
             CROSS JOIN bot_publish_settings b
             CROSS JOIN member_publish_settings mp
             CROSS JOIN LATERAL (
               -- One post released once: the author asked for it and the operator said yes.
               SELECT NOT m.is_bot AND EXISTS (
                        SELECT 1 FROM publication_requests q
                         WHERE q.message_id = m.id AND q.kind = 'single' AND q.state = 'approved'
                           AND q.member_id = m.sender_member_id) AS released
             ) s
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
       THEN 'A member' ELSE m.sender_display_name END AS sender_display_name,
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
  s.in_stream
FROM messages m
JOIN message_publish_state s ON s.id = m.id
LEFT JOIN LATERAL (
  SELECT '(?<![[:alnum:]_])(' || string_agg(
           mm.display_pattern,
           '|'
           ORDER BY length(mm.display_pattern) DESC, mm.display_pattern
         ) || ')(?![[:alnum:]_])' AS pattern
  FROM message_mentions mm
  LEFT JOIN consent mc ON mc.member_id = mm.member_id
  WHERE mm.message_id = m.id
    AND mm.display_name <> ''
    AND (mm.member_id IS NULL OR mc.member_id IS NULL OR mc.revoked_at IS NOT NULL OR mc.approved_at IS NULL)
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

-- A released post that is edited afterwards is not the post that was approved: it goes back to
-- the operator. Retention clearing content is not an edit.
CREATE OR REPLACE FUNCTION reapprove_edited_release() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.text_body IS DISTINCT FROM OLD.text_body AND NEW.content_swept_at IS NULL THEN
    UPDATE publication_requests
       SET state = 'pending', decided_at = NULL, decided_by = NULL,
           member_notified_at = NULL, operator_notified_at = NULL, updated_at = now()
     WHERE message_id = NEW.id AND kind = 'single' AND state = 'approved';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER messages_edit_reapproves
  AFTER UPDATE OF text_body ON messages
  FOR EACH ROW EXECUTE FUNCTION reapprove_edited_release();
