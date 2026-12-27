-- A stream chooses its channels like its groups (CCB-S6-038, D-299).
--
-- What the archive held of a channel was her ANNOUNCEMENTS: one row for every time a post was
-- repeated in a group, several posts in one row when a digest was sent. A stream that lists
-- channel posts needs the post itself, once. So a post that was carried into a group gets one
-- row of its own, `channel_post`, beside the announcements, which stay as they are.
--
-- `channel_post_ref` is the post's shared message id, the same for every bot and after a rejoin.
-- Together with the channel key it makes a second row for one post impossible. An announcement
-- carries the ref of the post it leads with, so that a reaction to it reaches the post.

ALTER TABLE messages
  ADD COLUMN channel_post     BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN channel_post_ref TEXT;

ALTER TABLE messages ADD CONSTRAINT messages_channel_post_check
  CHECK (NOT channel_post OR (bridge_channel_key IS NOT NULL AND channel_post_ref IS NOT NULL));
ALTER TABLE messages ADD CONSTRAINT messages_channel_post_ref_check
  CHECK (channel_post_ref IS NULL OR bridge_channel_key IS NOT NULL);

CREATE UNIQUE INDEX messages_channel_post_once
  ON messages (bridge_channel_key, channel_post_ref) WHERE channel_post;

UPDATE messages m SET channel_post_ref = f.ref
  FROM (SELECT DISTINCT ON (message_id) message_id, origin ->> 'sharedMsgId' AS ref
          FROM cinderella_bridge_forwards
         WHERE kind = 'featured' AND message_id IS NOT NULL
         ORDER BY message_id, sent_at) f
 WHERE f.message_id = m.id AND f.ref IS NOT NULL AND m.bridge_channel_key IS NOT NULL;

-- The post's own formatting as the core parsed it, and the row it became. No foreign key: a row
-- that was removed from the archive is not made again.
ALTER TABLE cinderella_bridge_posts
  ADD COLUMN formatted          JSONB,
  ADD COLUMN archive_message_id BIGINT;

-- The three views as they stood, with `channel_post` added. A post never has `in_stream`:
-- a stream without a ticked channel shows what it showed before.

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
            -- A channel post itself is shown only by a stream that ticked its channel.
            NOT m.channel_post AND (NOT m.is_bot OR m.bot_category IS DISTINCT FROM 'bridge'::text OR (b.categories -> 'bridge'::text) = 'true'::jsonb) AS in_stream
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

CREATE OR REPLACE VIEW published_message_index AS
SELECT m.id,
       m.group_id,
       m.group_msg_id,
       m.sent_at,
       m.type,
       m.media_path,
       m.is_bot,
       m.member_category,
       s.in_stream,
       pub.public_id AS bridge_channel_public_id,
       CASE
           WHEN COALESCE(pub.anonymise, false)
                AND m.bridge_channel_name IS NOT NULL
                AND m.bridge_channel_name <> ''::text
           THEN NULL::text
           ELSE m.bridge_channel_name
       END AS bridge_channel_name,
       CASE
           WHEN COALESCE(pub.anonymise, false)
                AND m.bridge_channel_name IS NOT NULL
                AND m.bridge_channel_name <> ''::text
           THEN NULL::tsvector
           ELSE m.search
       END AS search,
       m.channel_post
  FROM messages m
  JOIN message_publish_state s ON s.id = m.id
  LEFT JOIN LATERAL ( SELECT p.public_id, p.anonymise
                        FROM cinderella_bridge_channel_publication p
                       WHERE p.channel_key = m.bridge_channel_key ) pub
         ON m.bridge_channel_key IS NOT NULL
 WHERE s.published;
