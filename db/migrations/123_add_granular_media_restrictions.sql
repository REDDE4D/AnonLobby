-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add granular media restriction settings
-- Description: Adds per-type toggles for photos, videos, audio, voice, video notes, and documents
-- Date: 2026-04-22

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('photos_restricted', 'false', 'system', 'boolean', 'Block photos except from privileged users', null, null),
  ('videos_restricted', 'false', 'system', 'boolean', 'Block videos except from privileged users', null, null),
  ('audio_restricted', 'false', 'system', 'boolean', 'Block audio/music except from privileged users', null, null),
  ('voice_restricted', 'false', 'system', 'boolean', 'Block voice messages except from privileged users', null, null),
  ('video_notes_restricted', 'false', 'system', 'boolean', 'Block video notes except from privileged users', null, null),
  ('documents_restricted', 'false', 'system', 'boolean', 'Block documents/files except from privileged users', null, null)
ON CONFLICT (key) DO NOTHING;
