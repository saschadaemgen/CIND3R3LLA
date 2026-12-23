-- A member can tell whether their reactions count (CCB-S6-014, D-279).
--
-- She says it once, privately, to a member who publishes and has not confirmed reactions. This
-- is when she said it, so that "once" survives a restart. Only members who already have a
-- consent row are ever told: for anybody else nothing may be written.
ALTER TABLE consent ADD COLUMN reactions_hint_at TIMESTAMPTZ;
