-- Where a linked video plays (CCB-S6-029, D-291).
--
-- A YouTube video whose owner forbids playing it on other sites was offered with a Play that
-- could only fail. YouTube says beforehand which ones those are; this keeps what it said.
--
-- Keyed by the VIDEO and not by a message: it is a fact about the video, it is the same for
-- everybody who posts it, and it is asked only for videos that stand in a public stream. Rows
-- of videos no message carries any more are removed with the next check.
CREATE TABLE video_playability (
  provider   TEXT        NOT NULL,
  video_id   TEXT        NOT NULL,
  -- plays: YouTube lets other sites play it. blocked: its owner does not. gone: private,
  -- removed, or never there.
  state      TEXT        NOT NULL,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, video_id),
  CONSTRAINT video_playability_state_check CHECK (state IN ('plays', 'blocked', 'gone'))
);
