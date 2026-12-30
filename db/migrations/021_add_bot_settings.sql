-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add bot_settings table for dynamic configuration
-- Allows runtime changes to bot settings without restart

-- Create ENUM for setting categories
DO $$ BEGIN
    CREATE TYPE setting_category AS ENUM ('quotas', 'moderation', 'relay', 'aliases', 'rate_limits', 'system');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- Create ENUM for setting data types
DO $$ BEGIN
    CREATE TYPE setting_type AS ENUM ('number', 'string', 'boolean', 'json');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- Bot settings table
CREATE TABLE IF NOT EXISTS bot_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  category setting_category NOT NULL,
  type setting_type NOT NULL,
  description TEXT NOT NULL,
  min_value NUMERIC,
  max_value NUMERIC,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_by BIGINT REFERENCES users(telegram_id) ON DELETE SET NULL
);

-- Create indexes
CREATE INDEX IF NOT EXISTS idx_bot_settings_category ON bot_settings(category);
CREATE INDEX IF NOT EXISTS idx_bot_settings_updated_at ON bot_settings(updated_at);

-- Insert default settings (quotas category)
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('weekly_media_requirement', '25', 'quotas', 'number', 'Number of media items required per 7-day period', 0, 1000),
  ('initial_media_requirement', '5', 'quotas', 'number', 'Number of media items required during initial onboarding', 0, 100),
  ('initial_media_window_minutes', '30', 'quotas', 'number', 'Time window in minutes for initial media requirement', 5, 1440)
ON CONFLICT (key) DO NOTHING;

-- Insert default settings (moderation category)
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('auto_ban_warning_threshold', '3', 'moderation', 'number', 'Number of warnings before automatic ban', 1, 10),
  ('auto_ban_duration_hours', '24', 'moderation', 'number', 'Duration of automatic ban in hours (0 = permanent)', 0, 720),
  ('mute_durations', '["5m", "2h", "1d", "1w", "permanent"]', 'moderation', 'json', 'Available mute duration options', null, null)
ON CONFLICT (key) DO NOTHING;

-- Insert default settings (relay category)
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('relay_batch_size', '200', 'relay', 'number', 'Number of recipients per relay batch', 1, 1000),
  ('relay_batch_delay_ms', '0', 'relay', 'number', 'Delay between relay batches in milliseconds', 0, 10000),
  ('parallel_batches', '8', 'relay', 'number', 'Number of batches to process in parallel', 1, 20),
  ('max_media_group_size', '10', 'relay', 'number', 'Maximum number of items in a media group/album', 1, 10)
ON CONFLICT (key) DO NOTHING;

-- Insert default settings (aliases category)
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('alias_min_length', '3', 'aliases', 'number', 'Minimum allowed alias length', 1, 10),
  ('alias_max_length', '24', 'aliases', 'number', 'Maximum allowed alias length', 10, 100),
  ('alias_change_cooldown_days', '7', 'aliases', 'number', 'Days between allowed alias changes', 0, 365),
  ('alias_banned_words', '["admin", "mod", "moderator", "system", "bot", "owner", "staff"]', 'aliases', 'json', 'Words that cannot be used in aliases', null, null),
  ('alias_similarity_threshold', '3', 'aliases', 'number', 'Maximum edit distance for "did you mean" suggestions', 1, 10)
ON CONFLICT (key) DO NOTHING;

-- Insert default settings (rate_limits category)
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('user_rate_limit_per_minute', '50', 'rate_limits', 'number', 'Maximum messages per user per minute', 1, 200),
  ('members_list_page_size', '10', 'rate_limits', 'number', 'Number of members shown per page', 5, 50),
  ('flags_display_limit', '10', 'rate_limits', 'number', 'Maximum number of flags to display at once', 5, 100)
ON CONFLICT (key) DO NOTHING;

-- Insert default settings (system category)
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('maintenance_mode', 'false', 'system', 'boolean', 'Enable maintenance mode (blocks media processing)', null, null),
  ('cache_default_max_size', '50000', 'system', 'number', 'Default maximum cache size', 1000, 1000000),
  ('cache_small_max_size', '10000', 'system', 'number', 'Small cache maximum size', 100, 100000)
ON CONFLICT (key) DO NOTHING;

-- Create function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_bot_settings_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger for automatic timestamp updates
DROP TRIGGER IF EXISTS bot_settings_updated_at_trigger ON bot_settings;
CREATE TRIGGER bot_settings_updated_at_trigger
    BEFORE UPDATE ON bot_settings
    FOR EACH ROW
    EXECUTE FUNCTION update_bot_settings_updated_at();
