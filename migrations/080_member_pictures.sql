-- Faces in the stream (CCB-S6-008, D-273).
--
-- A profile picture is personal data, and the consent given so far was for words. So it has its
-- own time: set only when a member says yes to a question that names the picture. NULL for
-- everybody who published before this, which is what keeps their letter disc.
ALTER TABLE consent ADD COLUMN picture_consented_at TIMESTAMPTZ;

-- One small, re-encoded picture per consenting member. The bytes are made by the application
-- (fixed size, no metadata); `public_id` is random, so the address says nothing about who.
CREATE TABLE member_pictures (
  member_id  TEXT        PRIMARY KEY,
  public_id  TEXT        NOT NULL UNIQUE,
  picture    BYTEA       NOT NULL,
  source_sha TEXT        NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
