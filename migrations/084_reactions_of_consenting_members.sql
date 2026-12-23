-- Only the reactions of members who opted in are counted (CCB-S6-013, D-278).
--
-- A reaction is none of the things a member had said yes to, so it has its own time: set only
-- when a member says yes to a question that names reactions, and only reactions given from
-- then on are stored.
ALTER TABLE consent ADD COLUMN reactions_consented_at TIMESTAMPTZ;

-- The totals of 083 came from members nobody had asked. They are dropped, not converted.
DROP TABLE message_reactions;

-- One row per counted reaction, so that withdrawing can take exactly that member's out again.
-- A row exists only for a member whose consent names reactions.
CREATE TABLE message_reactions (
  message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  member_id  TEXT   NOT NULL,
  reaction   TEXT   NOT NULL CHECK (reaction IN ('👍','👎','😀','😂','😢','❤','🚀','✅')),
  PRIMARY KEY (message_id, member_id, reaction)
);
CREATE INDEX message_reactions_member ON message_reactions (member_id);

-- What every page reads: numbers, and only while the consent behind each still stands.
CREATE VIEW message_reaction_totals AS
SELECT r.message_id, r.reaction, count(*)::int AS total
  FROM message_reactions r
  JOIN consent c ON c.member_id = r.member_id
   AND c.revoked_at IS NULL AND c.reactions_consented_at IS NOT NULL
 GROUP BY r.message_id, r.reaction;
