-- When a stream was last opened by somebody (CCB-S6-035, D-300).
--
-- The operator's list of streams has to say which ones are still in use, and nothing recorded it.
-- This is ONE DAY per stream and nothing else: no count, no address, no browser, no page, nothing
-- that belongs to a visitor. `visits_since` is the day from which the absence of a visit means
-- anything: for the streams there are today, the day this ran.

ALTER TABLE embed_instances
  ADD COLUMN last_visited_on DATE,
  ADD COLUMN visits_since    DATE NOT NULL DEFAULT CURRENT_DATE;
