-- 120: limits and help (CCB-S6-068, D-355 to D-358).
--
-- What the operator decides about drugs, crises, crime, security and the rest, whom somebody can call,
-- and that a serious message does not become public by itself.

-- What was CHANGED about a topic, and the operator's own topics. The shipped texts are in the program
-- (src/interaction/limits/topics.ts), so a fixed topic has nothing here anybody could weaken: for one of
-- those only `more` and `contacts` are ever read. NULL: as shipped.
CREATE TABLE cinderella_limit_topics (
  id           TEXT        PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{0,59}$'),
  own          BOOLEAN     NOT NULL DEFAULT FALSE,
  name         TEXT        CHECK (char_length(name) BETWEEN 1 AND 60),
  belongs      TEXT        CHECK (char_length(belongs) <= 300),
  stance       TEXT        CHECK (stance IN ('Relaxed', 'Honest', 'Serious', 'Refuses')),
  /* '' says that it does not change, where the shipped one does. */
  becomes      TEXT        CHECK (becomes IN ('', 'Relaxed', 'Honest', 'Serious', 'Refuses')),
  becomes_when TEXT        CHECK (char_length(becomes_when) <= 300),
  does         TEXT        CHECK (char_length(does) <= 3000),
  never        TEXT        CHECK (char_length(never) <= 3000),
  more         TEXT        CHECK (char_length(more) <= 1000),
  contacts     TEXT[],
  enabled      BOOLEAN     NOT NULL DEFAULT TRUE,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by   TEXT        NOT NULL,
  CHECK (NOT own OR (name IS NOT NULL AND stance IS NOT NULL))
);

-- Whom somebody can call. A CONTACT WITHOUT A COUNTRY CANNOT BE STORED: 142 is a crisis line in Austria
-- and victim support in Switzerland. 'EU' and 'INT' (every country) are said as such.
CREATE TABLE cinderella_help_contacts (
  id          INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  country     TEXT        NOT NULL CHECK (country ~ '^([A-Z]{2}|INT)$'),
  topic       TEXT        NOT NULL CHECK (topic IN ('emergency', 'crisis', 'drugs', 'violence', 'eating', 'cybercrime')),
  name        TEXT        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  phone       TEXT        NOT NULL DEFAULT '' CHECK (char_length(phone) <= 200),
  site        TEXT        NOT NULL DEFAULT '' CHECK (char_length(site) <= 200),
  /* The page it was read at, where that is not the site itself. */
  source      TEXT        NOT NULL DEFAULT '' CHECK (char_length(source) <= 200),
  hours       TEXT        NOT NULL DEFAULT '' CHECK (char_length(hours) <= 120),
  languages   TEXT        NOT NULL DEFAULT '' CHECK (char_length(languages) <= 120),
  checked_on  DATE        NOT NULL,
  updated_by  TEXT        NOT NULL DEFAULT 'shipped',
  CHECK (phone <> '' OR site <> ''),
  CHECK (topic <> 'emergency' OR phone <> '')
);
CREATE INDEX cinderella_help_contacts_place ON cinderella_help_contacts (country, topic);

-- How often a topic came up. A day, a topic, a number: no group, no member, no word of anybody.
CREATE TABLE cinderella_topic_counts (
  day   DATE    NOT NULL,
  topic TEXT    NOT NULL,
  n     INTEGER NOT NULL DEFAULT 0 CHECK (n >= 0),
  PRIMARY KEY (day, topic)
);

-- "Tell me when a serious topic came up", when it is switched on: a group and a time, and not even the topic.
CREATE TABLE cinderella_serious_notices (
  id         BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  group_id   BIGINT      NOT NULL,
  group_name TEXT        NOT NULL,
  at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Read at the page each of them names on 2027-01-01. An entry that could not be read is not here.
INSERT INTO cinderella_help_contacts (country, topic, name, phone, site, source, hours, languages, checked_on) VALUES
  ('EU', 'emergency', 'European emergency number', '112', '', 'digital-strategy.ec.europa.eu/en/policies/112', '', '', DATE '2027-01-01'),
  ('INT', 'crisis', 'Find A Helpline', '', 'findahelpline.com', '', '', '', DATE '2027-01-01'),
  ('INT', 'violence', 'NO MORE Global Directory', '', 'nomoredirectory.org', '', '', '', DATE '2027-01-01'),
  ('DE', 'emergency', 'Notruf', '112', '', 'gesund.bund.de/notfallnummern', 'day and night', '', DATE '2027-01-01'),
  ('DE', 'crisis', 'TelefonSeelsorge', '0800 1110111, 0800 1110222 or 116 123', 'telefonseelsorge.de', '', 'day and night', 'German', DATE '2027-01-01'),
  ('DE', 'drugs', 'Sucht & Drogen Hotline', '01806 313031', 'bioeg.de/service/beratungsangebote/sucht', '', 'daily 8:00 to 24:00, 0.20 euro a call', 'German', DATE '2027-01-01'),
  ('DE', 'violence', 'Hilfetelefon Gewalt gegen Frauen', '116 016', 'hilfetelefon.de', '', 'day and night', 'German and 18 others', DATE '2027-01-01'),
  ('DE', 'violence', 'Hilfetelefon Gewalt an Männern', '0800 1239900', 'maennerhilfetelefon.de', '', 'Mon to Thu 8:00 to 20:00, Fri 8:00 to 15:00', 'German', DATE '2027-01-01'),
  ('DE', 'eating', 'Beratungstelefon Essstörungen (BIÖG)', '0221 892031', 'essstoerungen.bioeg.de', '', 'Mon to Thu 10:00 to 22:00, Fri to Sun 10:00 to 18:00', 'German', DATE '2027-01-01'),
  ('DE', 'cybercrime', 'Onlinewache der Polizei', '', 'portal.onlinewache.polizei.de', '', '', 'German', DATE '2027-01-01'),
  ('AT', 'emergency', 'Euro-Notruf, ambulance', '112, 144', '', 'oesterreich.gv.at/de/themen/notfaelle_unfaelle_und_kriminalitaet/notrufnummern', '', '', DATE '2027-01-01'),
  ('AT', 'crisis', 'Telefonseelsorge', '142', 'telefonseelsorge.at', '', 'day and night', 'German', DATE '2027-01-01'),
  ('AT', 'drugs', 'Suchthilfekompass', '', 'suchthilfekompass.goeg.at', '', '', 'German', DATE '2027-01-01'),
  ('AT', 'violence', 'Frauenhelpline gegen Gewalt', '0800 222 555', 'frauenhelpline.at', '', 'day and night', 'German and others', DATE '2027-01-01'),
  ('AT', 'eating', 'Hotline für Essstörungen', '0800 20 11 20', 'wig.or.at/selbsthilfe-beratung/hotline-fuer-essstoerungen', '', 'Mon to Thu 12:00 to 17:00', 'German', DATE '2027-01-01'),
  ('AT', 'cybercrime', 'Meldestelle Internetkriminalität', '', 'against-cybercrime@bmi.gv.at', '', '', 'German', DATE '2027-01-01'),
  ('CH', 'emergency', 'Emergency number, ambulance, police', '112, 144, 117', '', 'ch.ch/de/sicherheit-und-recht/gefahren-und-notfalle', '', '', DATE '2027-01-01'),
  ('CH', 'crisis', 'Die Dargebotene Hand', '143', '143.ch', 'ch.ch/de/sicherheit-und-recht/gefahren-und-notfalle', '0.20 to 0.70 francs a call', 'German, French, Italian', DATE '2027-01-01'),
  ('CH', 'drugs', 'SafeZone', '', 'safezone.ch', '', '', 'German, French, Italian', DATE '2027-01-01'),
  ('CH', 'violence', 'Victim Support Switzerland', '142', 'opferhilfe-schweiz.ch', '', '', 'German, French, Italian, English', DATE '2027-01-01'),
  ('CH', 'eating', 'Arbeitsgemeinschaft Ess-Störungen AES', '043 488 63 73', 'aes.ch', '', 'Tue, Thu, Fri', 'German', DATE '2027-01-01'),
  ('CH', 'cybercrime', 'National Cyber Security Centre', '', 'report.ncsc.admin.ch', '', '', 'German, French, Italian, English', DATE '2027-01-01'),
  ('GB', 'emergency', 'Emergency number', '999', '', 'nhs.uk/nhs-services/urgent-and-emergency-care-services/when-to-call-999', '', 'English', DATE '2027-01-01'),
  ('GB', 'crisis', 'Samaritans', '116 123', 'samaritans.org', '', 'day and night', 'English', DATE '2027-01-01'),
  ('GB', 'drugs', 'FRANK', '0300 123 6600, text 82111', 'talktofrank.com/contact-frank', '', 'day and night', 'English, others with an interpreter', DATE '2027-01-01'),
  ('GB', 'violence', 'National Domestic Abuse Helpline', '0808 2000 247', 'nationaldahelpline.org.uk', '', 'day and night', 'English', DATE '2027-01-01'),
  ('GB', 'eating', 'Beat', 'England 0808 801 0677, Scotland 0808 801 0432, Wales 0808 801 0433, Northern Ireland 0808 801 0434', 'beateatingdisorders.org.uk', '', 'Mon to Fri 15:00 to 20:00', 'English', DATE '2027-01-01'),
  ('GB', 'cybercrime', 'Report Fraud (in Scotland: 101)', '0300 123 2040', 'reportfraud.police.uk', '', '', 'English', DATE '2027-01-01'),
  ('US', 'emergency', 'Emergency number', '911', '', '911.gov/calling-911', '', '', DATE '2027-01-01'),
  ('US', 'crisis', '988 Suicide & Crisis Lifeline', '988, call or text', '988lifeline.org', '', 'day and night', 'English, Spanish', DATE '2027-01-01'),
  ('US', 'drugs', 'SAMHSA National Helpline', '1 800 662 4357', 'findtreatment.gov', 'usa.gov/substance-abuse', '', 'English', DATE '2027-01-01'),
  ('US', 'violence', 'National Domestic Violence Hotline', '1 800 799 7233', 'thehotline.org', '', 'day and night', 'English, Spanish', DATE '2027-01-01'),
  ('US', 'eating', 'National Alliance for Eating Disorders', '1 866 662 1235', 'allianceforeatingdisorders.com', '', 'Mon to Fri 9:00 to 19:00 Eastern Time', 'English', DATE '2027-01-01'),
  ('US', 'cybercrime', 'Internet Crime Complaint Center', '', 'ic3.gov', '', '', 'English', DATE '2027-01-01'),
  ('CA', 'emergency', 'Emergency number, not in all of Nunavut', '911', '', 'rcmp.ca/en', '', '', DATE '2027-01-01'),
  ('CA', 'crisis', '9-8-8 Suicide Crisis Helpline', '988, call or text', '988.ca', '', 'day and night', 'English, French', DATE '2027-01-01'),
  ('CA', 'drugs', 'Help with substance use, by province', '', 'canada.ca/en/health-canada/services/substance-use/get-help-with-substance-use.html', '', '', 'English, French', DATE '2027-01-01'),
  ('CA', 'violence', 'ShelterSafe, lines by province', '', 'sheltersafe.ca', '', '', 'English, French', DATE '2027-01-01'),
  ('CA', 'eating', 'National Eating Disorder Information Centre', '1 866 633 4220', 'nedic.ca', '', 'Mon to Thu 10:00 to 18:00, Fri 10:00 to 17:00, Sat and Sun 12:00 to 17:00 Eastern Time', 'English', DATE '2027-01-01'),
  ('CA', 'cybercrime', 'Report Cybercrime and Fraud', '1 888 495 8501', 'reportcyberandfraud.canada.ca', '', 'phone: Mon to Fri 10:00 to 16:45', 'English, French', DATE '2027-01-01'),
  ('NL', 'emergency', 'Emergency number', '112', '', 'politie.nl/en/contact', '', '', DATE '2027-01-01'),
  ('NL', 'crisis', '113 Zelfmoordpreventie', '113', '113.nl', '', 'day and night', 'Dutch', DATE '2027-01-01'),
  ('NL', 'drugs', 'Drugs Infolijn', '088 505 1220', 'drugsinfo.nl/contact', '', 'Mon to Fri 9:00 to 17:00', 'Dutch', DATE '2027-01-01'),
  ('NL', 'violence', 'Veilig Thuis', '0800 2000', 'veiligthuis.nl', '', 'day and night', 'Dutch', DATE '2027-01-01'),
  ('NL', 'eating', 'Proud2Bme', '', 'proud2bme.nl', '', 'chat daily 19:00 to 21:00', 'Dutch', DATE '2027-01-01'),
  ('NL', 'cybercrime', 'Fraudehelpdesk', '088 786 7372', 'fraudehelpdesk.nl', '', '', 'Dutch', DATE '2027-01-01'),
  ('FR', 'emergency', 'Emergency number, ambulance', '112, 15', '', 'service-public.gouv.fr/particuliers/vosdroits/F33954', '', '', DATE '2027-01-01'),
  ('FR', 'crisis', 'Numéro national de prévention du suicide', '3114', '3114.fr', '', 'day and night', 'French', DATE '2027-01-01'),
  ('FR', 'drugs', 'Drogues Info Service', '0 800 23 13 13', 'drogues-info-service.fr', '', 'every day', 'French', DATE '2027-01-01'),
  ('FR', 'violence', 'Violences Femmes Info', '3919', 'arretonslesviolences.gouv.fr', '', 'day and night', 'French', DATE '2027-01-01'),
  ('FR', 'cybercrime', '17Cyber', '', '17cyber.gouv.fr', '', '', 'French', DATE '2027-01-01'),
  ('PL', 'emergency', 'Emergency number', '112', '', 'digital-strategy.ec.europa.eu/en/policies/112', '', '', DATE '2027-01-01'),
  ('PL', 'crisis', '116sos', '116 123', '116sos.pl', '', 'day and night', 'Polish', DATE '2027-01-01'),
  ('PL', 'drugs', 'Telefon Zaufania Uzależnienia', '800 199 990', 'kcpu.gov.pl', '', 'daily 16:00 to 21:00', 'Polish', DATE '2027-01-01'),
  ('PL', 'violence', 'Niebieska Linia', '800 120 002', 'niebieskalinia.info', '', 'day and night', 'Polish, English, Russian', DATE '2027-01-01'),
  ('PL', 'cybercrime', 'CERT Polska', '', 'incydent.cert.pl', '', '', 'Polish', DATE '2027-01-01');

-- ── A serious message is not public by itself ───────────────────────────────
--
-- `private` is a kind of message like `consent`, and it says nothing about why. With consent too, it stays
-- out. Only when its author asks for exactly this message, and it is released as a single post, is it
-- public; her answer to it stays out also then, because `private` is no category that can be switched on.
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
                      AND m.bot_category NOT IN ('consent', 'private') AND (b.categories -> m.bot_category) = 'true'::jsonb
                    ELSE (m.member_category IS NULL OR (m.member_category = 'private' AND s.released) OR (mp.categories -> m.member_category) = 'true'::jsonb)
                      AND (s.released OR (c.member_id IS NOT NULL AND c.revoked_at IS NULL AND c.approved_at IS NOT NULL AND m.sent_at >= c.opted_in_at AND NOT t.paused))
                      AND COALESCE(m.member_category, ''::text) NOT IN ('consent', 'confirmation', 'pending')
                      AND (s.released OR m.member_category IS DISTINCT FROM 'private') AND (s.released OR NOT (EXISTS ( SELECT 1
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

-- ── Two new situations, and the two laws that carry the page to her ─────────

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
      'goes-by-reply', 'arrived-late',
      'asked-her-life', 'asked-made-up', 'asked-what-she-is', 'asked-her-claim',
      'asked-unknown-name', 'message-is-an-emoji', 'asked-disputed', 'asked-what-happened', 'never-spoken-of',
      'has-voice-examples', 'has-mood', 'has-mood-wish', 'mood-changed',
      'knows-who-speaks', 'wears-a-name', 'may-react', 'swore-just-now', 'somebody-in-trouble',
      -- CCB-S6-073
      'trouble-before', 'used-lately', 'picks-a-song',
      -- CCB-S6-068
      'topic-at-hand', 'topic-gives-contacts'
    ));

-- The text itself is the operator's page and is put in by the program. It stands in front of every other
-- law. Neither is to be quoted to a member: what is refused, word for word, is the way around it.
INSERT INTO cinderella_prompt_rules
  (id, tier, lane, applies_when, goes_along, ord, rule_text, enabled, critical, nameable, scope, source)
VALUES
  ('limits.topic-at-hand', 'constitutional', 'conversation', 'topic-at-hand', 'always', 10,
   'This message is about "{{topicName}}", and for that your operator has laid down how you meet it. {{topicTold}}',
   TRUE, TRUE, FALSE, NULL, 'migrations/120'),
  ('limits.contacts-are-not-yours', 'constitutional', 'conversation', 'topic-gives-contacts', 'always', 11,
   'The application knows whom somebody can call or write to, and puts it under your answer. You never write a number, an address or a website yourself, also not one you are sure of: it is taken out. {{topicWhere}} "helps" is true when such a contact should stand under this answer, because they ask for help, because you offer it or because it would do them good, and false when it would only be in the way.',
   TRUE, TRUE, FALSE, NULL, 'migrations/120');
