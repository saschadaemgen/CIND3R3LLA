-- 124: what somebody is known for is a field and no title (CCB-S6-079, D-365).
--
-- "My line of work is not 'the musician'. I am a musician." The program had put an article in front of the
-- word a member wrote, and stored it, asked with it and showed it. The word is kept as it was written, and
-- where a sentence of hers needs an article she sets it. What is stored already loses its article.

-- "DJ" is a field.
ALTER TABLE cinderella_public_names DROP CONSTRAINT IF EXISTS cinderella_public_names_meaning_check;
ALTER TABLE cinderella_public_names ADD CONSTRAINT cinderella_public_names_meaning_check CHECK (char_length(meaning) BETWEEN 2 AND 60);
ALTER TABLE cinderella_public_name_proposals DROP CONSTRAINT IF EXISTS cinderella_public_name_proposals_meaning_check;
ALTER TABLE cinderella_public_name_proposals ADD CONSTRAINT cinderella_public_name_proposals_meaning_check CHECK (char_length(meaning) BETWEEN 2 AND 60);

-- The same in all three places, so that whoever proposed an entry still counts as told of this very one.
UPDATE cinderella_public_names SET meaning = regexp_replace(meaning, '^(the|an?|der|die|das|den|eine?n?)\s+', '', 'i')
 WHERE meaning ~* '^(the|an?|der|die|das|den|eine?n?)\s+\S{2}';
UPDATE cinderella_public_name_proposals SET meaning = regexp_replace(meaning, '^(the|an?|der|die|das|den|eine?n?)\s+', '', 'i')
 WHERE meaning ~* '^(the|an?|der|die|das|den|eine?n?)\s+\S{2}';
UPDATE cinderella_public_name_proposals SET entry_meaning = regexp_replace(entry_meaning, '^(the|an?|der|die|das|den|eine?n?)\s+', '', 'i')
 WHERE entry_meaning ~* '^(the|an?|der|die|das|den|eine?n?)\s+\S{2}';

-- She says "I will let you know", so the decision is told, and again where it did not arrive.
ALTER TABLE cinderella_public_name_proposals
  /* The language they spoke with her when they proposed it. */
  ADD COLUMN lang       TEXT,
  ADD COLUMN told_at    TIMESTAMPTZ,
  ADD COLUMN tell_tried TIMESTAMPTZ;
-- What was decided before this was told then.
UPDATE cinderella_public_name_proposals SET told_at = decided_at WHERE state IN ('confirmed', 'declined');
