-- Add allow_whitelisted column to lobby_topics
-- When TRUE on an admin-only topic, whitelisted users can also see/send in the topic
-- (in addition to mod+ users who always have access to admin-only topics)

ALTER TABLE lobby_topics
  ADD COLUMN IF NOT EXISTS allow_whitelisted BOOLEAN NOT NULL DEFAULT FALSE;
