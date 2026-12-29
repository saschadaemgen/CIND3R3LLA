-- Which message a member's message replies to, as a column (CCB-S6-058, D-321).
--
-- A conversation in the stream is put together by replies. Hers name the message they answer in
-- `reply_to_id`; a member's did so only inside `raw_json`, which is tens of kilobytes a row and
-- would have been unpacked for every post of a day on every visit.
--
-- NOT `reply_to_id`: a row with that is published only while the message it names is
-- (`message_publish_state`) and is deleted together with it. Both are right for her answers and
-- wrong for a member's own words.
--
-- Generated, so it needs no second writer: it is filled for every row there is, follows an edit,
-- and is emptied with `raw_json` by the sweep (070). It is the core's own opaque id of a message.

ALTER TABLE messages
  ADD COLUMN quoted_shared_id TEXT
  GENERATED ALWAYS AS (raw_json #>> '{chatItem,quotedItem,sharedMsgId}') STORED;

COMMENT ON COLUMN messages.quoted_shared_id IS
  'shared_msg_id of the message in the same chat this one replies to (CCB-S6-058). Never published.';
