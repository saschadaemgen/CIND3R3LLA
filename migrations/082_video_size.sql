-- The shape of a video, read from the file at receipt (CCB-S6-009, D-274). The original is
-- encrypted the moment it lands, so this is the one point at which its size can be read.
ALTER TABLE messages ADD COLUMN media_width INTEGER, ADD COLUMN media_height INTEGER;
