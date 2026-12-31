-- Claude answers for her, where an operator connected her to it (CCB-S6-066, D-334 to D-337).
--
-- NOTHING IN HERE HOLDS A WORD ANYBODY WROTE, and no table says who was answered. Without a key
-- nothing is ever sent, and none of these tables is written to.

/* ── What it cost ──────────────────────────────────────────────────────────── */
--
-- One row a day for each model and each kind of call. The highest possible cost is added BEFORE a call
-- and corrected after it, so a process that dies in between has counted too much and never too little.
CREATE TABLE cinderella_outside_spending (
  day           DATE    NOT NULL,
  model         TEXT    NOT NULL,
  purpose       TEXT    NOT NULL CHECK (purpose IN ('reply', 'sort', 'test')),
  calls         INTEGER NOT NULL DEFAULT 0,
  /* Millionths of a US dollar. */
  micro_usd     BIGINT  NOT NULL DEFAULT 0 CHECK (micro_usd >= 0),
  input_tokens  BIGINT  NOT NULL DEFAULT 0,
  written_tokens BIGINT NOT NULL DEFAULT 0,
  read_tokens   BIGINT  NOT NULL DEFAULT 0,
  output_tokens BIGINT  NOT NULL DEFAULT 0,
  PRIMARY KEY (day, model, purpose)
);
COMMENT ON TABLE cinderella_outside_spending IS
  'What calls to an outside model cost, by day, model and kind. No text, no member, no group (CCB-S6-066).';

/* ── Which group was told ──────────────────────────────────────────────────── */
--
-- Before the first answer the group is told once. What was said before that moment is not sent, so the
-- time is what the limit is read from. A rejoin gives the room a new number and it is told again.
CREATE TABLE cinderella_outside_notices (
  bot_profile_id BIGINT      NOT NULL REFERENCES cinderella_bot_profiles (id) ON DELETE CASCADE,
  group_id       BIGINT      NOT NULL,
  provider       TEXT        NOT NULL,
  told_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (bot_profile_id, group_id, provider)
);

/* ── Documents that stay here ──────────────────────────────────────────────── */
--
-- TRUE for every document there is and for every new one: they were given to her when nothing left this
-- machine, so letting one go is a decision somebody makes for that document.
ALTER TABLE cinderella_kb_documents ADD COLUMN local_only BOOLEAN NOT NULL DEFAULT TRUE;
COMMENT ON COLUMN cinderella_kb_documents.local_only IS
  'Its passages are never given to a model run by somebody else (CCB-S6-066, D-335).';
