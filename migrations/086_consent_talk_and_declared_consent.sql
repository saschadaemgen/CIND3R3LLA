-- Consent talk is not content of the archive, and a declared consent says so (CCB-S6-015, D-280).
--
-- A request, her question, the answer and her confirmation are administration between a member
-- and her. No setting publishes them. 'pending' is a member's message she is still reading for
-- a consent answer: it is not public until she has said what it was.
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
                  WHERE mm.message_id = m.id AND (mm.member_id IS NULL OR mc.member_id IS NULL OR mc.revoked_at IS NOT NULL))))) AND
                CASE
                    WHEN m.is_bot AND m.bot_category = 'bridge'::text THEN m.bridge_channel_key IS NOT NULL AND (EXISTS ( SELECT 1
                       FROM cinderella_bridge_channel_publication p
                      WHERE p.channel_key = m.bridge_channel_key AND p.publish))
                    WHEN m.is_bot THEN b.publish_bot AND m.bot_category IS NOT NULL
                      AND m.bot_category <> 'consent'::text AND (b.categories -> m.bot_category) = 'true'::jsonb
                    ELSE c.member_id IS NOT NULL AND c.revoked_at IS NULL AND m.sent_at >= c.opted_in_at AND (m.member_category IS NULL OR (mp.categories -> m.member_category) = 'true'::jsonb)
                      AND COALESCE(m.member_category, ''::text) NOT IN ('consent', 'confirmation', 'pending') AND NOT (EXISTS ( SELECT 1
                       FROM consent_gaps g
                      WHERE g.member_id = m.sender_member_id AND m.sent_at >= g.gap_start AND m.sent_at < g.gap_end))
                END AS self_published,
            NOT m.is_bot OR m.bot_category IS DISTINCT FROM 'bridge'::text OR (b.categories -> 'bridge'::text) = 'true'::jsonb AS in_stream
           FROM messages m
             LEFT JOIN consent c ON c.member_id = m.sender_member_id
             CROSS JOIN bot_publish_settings b
             CROSS JOIN member_publish_settings mp
        )
 SELECT b.id,
    b.group_id,
    b.group_msg_id,
    b.sender_member_id,
    b.sent_at,
    b.self_published AND (b.reply_to_id IS NULL OR COALESCE(p.self_published, false)) AS published,
    b.in_stream
   FROM base b
     LEFT JOIN base p ON p.id = b.reply_to_id;

-- Where picture or reaction consent did not come from the member's own yes in the chat.
-- NULL is the ordinary case.
ALTER TABLE consent ADD COLUMN extras_declared TEXT;
