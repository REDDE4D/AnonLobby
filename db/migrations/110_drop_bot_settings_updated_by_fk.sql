-- Drop foreign key on bot_settings.updated_by
-- Dashboard admins may not exist in the users table, so this FK
-- causes constraint violations when settings are updated via the dashboard.

ALTER TABLE bot_settings
  DROP CONSTRAINT IF EXISTS bot_settings_updated_by_fkey;
