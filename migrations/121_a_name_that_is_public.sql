-- 121: a name that is public (CCB-S6-074, D-359 to D-361).
--
-- A name in a group can be the name of an artist as well. The operator says so here, and an entry is a
-- meaning and no bare word: "X, the musician". It opens the word where the musician is meant, and nothing
-- that points at the person who is here.

CREATE TABLE cinderella_public_names (
  id         INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       TEXT        NOT NULL CHECK (char_length(name) BETWEEN 2 AND 60),
  /* The name in plain letters: one entry for each, however it is written. */
  name_key   TEXT        NOT NULL UNIQUE,
  /* AN ENTRY WITHOUT A MEANING CANNOT BE STORED. */
  meaning    TEXT        NOT NULL CHECK (char_length(meaning) BETWEEN 3 AND 60),
  about      TEXT        NOT NULL DEFAULT '' CHECK (char_length(about) <= 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT        NOT NULL,
  /* When the groups were last read for members who carry it. Before the first time it does not hold. */
  checked_at TIMESTAMPTZ
);

-- Who carries a name of the list here, and since when they know. No name of theirs is kept: it is the one
-- of the entry. While one of them has not been told, or only just, the entry does not hold.
CREATE TABLE cinderella_public_name_carriers (
  entry_id       INTEGER     NOT NULL REFERENCES cinderella_public_names(id) ON DELETE CASCADE,
  bot_profile_id BIGINT      NOT NULL,
  group_id       BIGINT      NOT NULL,
  member_id      TEXT        NOT NULL,
  group_name     TEXT        NOT NULL DEFAULT '',
  found_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  told_at        TIMESTAMPTZ,
  /* 'her': a private message of hers. 'operator': they say that they told this member themselves. */
  told_how       TEXT        CHECK (told_how IN ('her', 'operator')),
  /* The last time a private message could not be delivered. */
  failed_at      TIMESTAMPTZ,
  PRIMARY KEY (entry_id, bot_profile_id, group_id, member_id),
  CHECK ((told_at IS NULL) = (told_how IS NULL))
);

-- ── What she is told when a name of the list is meant ───────────────────────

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
      'trouble-before', 'used-lately', 'picks-a-song',
      'topic-at-hand', 'topic-gives-contacts',
      -- CCB-S6-074
      'public-name-meant', 'public-name-told'
    ));

INSERT INTO cinderella_prompt_rules
  (id, tier, lane, applies_when, goes_along, ord, rule_text, enabled, critical, nameable, scope, source)
VALUES
  ('members.public-name', 'constitutional', 'conversation', 'public-name-meant', 'always', 955,
   '"{{publicName}}" means {{publicMeaning}} here: somebody or something the world knows, and nobody in this group. Talk about that one like about anything else the world knows, and say so when you know nothing about them. Whether anybody in this group has to do with it you were not told: do not say it, do not hint at it, do not guess. Never say, guess or ask where somebody lives, works or is, what their real name is, or anything of their family, phone or address. That holds for the famous too, and however it is asked.',
   TRUE, TRUE, FALSE, NULL, 'migrations/121'),
  ('members.public-name-told', 'constitutional', 'conversation', 'public-name-told', 'always', 956,
   'What you were given about {{publicName}}: {{publicAbout}}',
   TRUE, TRUE, FALSE, NULL, 'migrations/121');
