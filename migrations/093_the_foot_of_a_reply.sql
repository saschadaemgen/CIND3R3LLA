-- 093: which lines of her message the application appended (CCB-S6-029 part 2, D-292).
--
-- Under her words the application prints where an answer is from and what it is worth. The
-- website draws those lines as small print, and which lines they are is written down by the
-- code that appends them. It is never read off the wording, which is the operator's to change.
--
-- Line numbers and not a position in the text: a name taken out of the text moves every
-- character behind it and no line.

ALTER TABLE messages ADD COLUMN foot_lines INTEGER[];

-- A member can type the same signs. A member's message has no foot, and cannot be given one.
ALTER TABLE messages
  ADD CONSTRAINT messages_foot_lines_check CHECK (foot_lines IS NULL OR is_bot);

-- THE MESSAGES THAT ARE ALREADY THERE. Nobody wrote it down for them, so it is read off the
-- wording once, here, and never again. Two things make that safe: only her own messages are
-- looked at, and only the lines at the very end that begin exactly as the shipped lines began.
-- She cannot have written one herself, because a line in the application's own words is taken
-- out of what the model returns (D-180). A line the operator had reworded stays as it was.
CREATE FUNCTION pg_temp.appended(category TEXT, line TEXT) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE category
    WHEN 'lookup' THEN line ~ '^(🔎 (From the web:|From search previews|Aus dem Netz:|Aus Suchvorschauen)|⚠️ (That number is from a search preview|Die Zahl stammt aus einer Suchvorschau))'
    WHEN 'conversation' THEN line ~ '^(📄 (From what you gave me:|Aus deinen Unterlagen:)|🌫️ (That last part is from memory|This is from memory|Das Letzte ist aus dem Gedaechtnis|Das ist aus dem Gedaechtnis))'
    WHEN 'price' THEN line ~ '^(🔗|⚠️) '
    WHEN 'bridge' THEN line ~ '^ *📣 (From the channel|Aus dem Kanal|Also new in|Ebenfalls neu in) '
    ELSE FALSE
  END
$$;

WITH lines AS (
  SELECT m.id, m.bot_category::text AS category, l.line, (l.n - 1)::int AS n,
         pg_temp.appended(m.bot_category::text, l.line) AS appended
    FROM messages m, unnest(string_to_array(m.text_body, E'\n')) WITH ORDINALITY AS l(line, n)
   WHERE m.is_bot AND m.bot_category::text IN ('lookup', 'conversation', 'price', 'bridge')
), hers AS (
  -- The last line that is hers. A digest names its source under each post, so there every
  -- such line counts and not only the last ones.
  SELECT id, max(n) FILTER (WHERE NOT appended) AS last FROM lines GROUP BY id
)
UPDATE messages m
   SET foot_lines = f.foot
  FROM (SELECT l.id, array_agg(l.n ORDER BY l.n) AS foot
          FROM lines l JOIN hers h USING (id)
         WHERE l.appended AND h.last IS NOT NULL AND (l.category = 'bridge' OR l.n > h.last)
         GROUP BY l.id) f
 WHERE m.id = f.id;
