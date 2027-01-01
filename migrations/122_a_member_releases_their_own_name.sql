-- 122: a member proposes their own name for the list of public names (CCB-S6-074 point 4, D-362).
--
-- The member proposes, the operator confirms with a meaning, and nothing opens before that. Only the sender
-- of a message can propose, and only the name they carry. They take it back with one word.

CREATE TABLE cinderella_public_name_proposals (
  id             INTEGER     GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bot_profile_id BIGINT      NOT NULL,
  group_id       BIGINT      NOT NULL,
  group_name     TEXT        NOT NULL DEFAULT '',
  member_id      TEXT        NOT NULL,
  /* What they were called when they proposed it. Empty once it was declined or taken back. */
  name           TEXT        NOT NULL DEFAULT '' CHECK (char_length(name) <= 60),
  /* What they say they are known for. The operator decides what stands on the list. */
  meaning        TEXT        NOT NULL CHECK (char_length(meaning) BETWEEN 3 AND 60),
  state          TEXT        NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'confirmed', 'declined', 'withdrawn')),
  proposed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at     TIMESTAMPTZ,
  /* The entry it became, and the meaning they were told with it. */
  entry_id       INTEGER     REFERENCES cinderella_public_names(id) ON DELETE SET NULL,
  entry_meaning  TEXT,
  CHECK ((state = 'waiting') = (decided_at IS NULL)),
  CHECK (state IN ('waiting', 'confirmed') OR name = '')
);
-- One open proposal for each member.
CREATE UNIQUE INDEX cinderella_public_name_proposals_open ON cinderella_public_name_proposals (group_id, member_id) WHERE state = 'waiting';
CREATE INDEX cinderella_public_name_proposals_member ON cinderella_public_name_proposals (member_id);

-- The member who released the name took it back: the entry does not hold any more, whatever else is true.
ALTER TABLE cinderella_public_names ADD COLUMN taken_back_at TIMESTAMPTZ;

-- 'member': they proposed it themselves.
ALTER TABLE cinderella_public_name_carriers DROP CONSTRAINT cinderella_public_name_carriers_told_how_check;
ALTER TABLE cinderella_public_name_carriers ADD CONSTRAINT cinderella_public_name_carriers_told_how_check CHECK (told_how IN ('her', 'operator', 'member'));
