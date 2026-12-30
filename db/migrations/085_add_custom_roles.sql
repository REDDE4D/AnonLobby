-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Custom Roles System
-- Replaces hard-coded user_role ENUM with a flexible roles table
-- System roles (user/mod/admin) are seeded to match current behavior exactly

-- Step 1: Create the roles table
CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  display_tag TEXT,
  hierarchy_level INTEGER NOT NULL DEFAULT 0,
  relay_priority INTEGER NOT NULL DEFAULT 100,
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  color TEXT,
  emoji TEXT,
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  protect_content_exempt BOOLEAN NOT NULL DEFAULT FALSE,
  can_post_links BOOLEAN NOT NULL DEFAULT FALSE,
  can_post_usernames BOOLEAN NOT NULL DEFAULT FALSE,
  bypass_maintenance BOOLEAN NOT NULL DEFAULT FALSE,
  bypass_content_restrictions BOOLEAN NOT NULL DEFAULT FALSE,
  bypass_weekly_quota BOOLEAN NOT NULL DEFAULT FALSE,
  bypass_initial_quota BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_roles_name ON roles(name);
CREATE INDEX IF NOT EXISTS idx_roles_hierarchy ON roles(hierarchy_level);
CREATE INDEX IF NOT EXISTS idx_roles_relay_priority ON roles(relay_priority);

-- Step 2: Seed system roles matching current behavior exactly
INSERT INTO roles (name, display_tag, hierarchy_level, relay_priority, is_system, permissions, protect_content_exempt, can_post_links, can_post_usernames, bypass_maintenance, bypass_content_restrictions, bypass_weekly_quota, bypass_initial_quota)
VALUES
  ('user', NULL, 0, 100, TRUE,
   '{"view_help":true,"view_stats":true,"view_rules":true,"flag_content":true,"block_users":true,"use_reactions":true,"view_leaderboard":true}'::jsonb,
   FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE),

  ('mod', '[MOD]', 50, 20, TRUE,
   '{"view_help":true,"view_stats":true,"view_rules":true,"flag_content":true,"block_users":true,"use_reactions":true,"view_leaderboard":true,"warn_users":true,"kick_users":true,"ban_users":true,"mute_users":true,"unmute_users":true,"unban_users":true,"view_members":true,"view_flags":true,"resolve_flags":true,"delete_messages":true,"view_moderation_history":true,"approve_users":true,"reject_users":true,"view_user_info":true,"view_tickets":true,"manage_tickets":true,"whitelist_users":true,"check_blocked_users":true}'::jsonb,
   FALSE, TRUE, TRUE, TRUE, FALSE, FALSE, FALSE),

  ('admin', '[ADMIN]', 100, 10, TRUE,
   '{"view_help":true,"view_stats":true,"view_rules":true,"flag_content":true,"block_users":true,"use_reactions":true,"view_leaderboard":true,"warn_users":true,"kick_users":true,"ban_users":true,"mute_users":true,"unmute_users":true,"unban_users":true,"view_members":true,"view_flags":true,"resolve_flags":true,"delete_messages":true,"view_moderation_history":true,"approve_users":true,"reject_users":true,"view_user_info":true,"view_tickets":true,"manage_tickets":true,"promote_users":true,"whitelist_users":true,"manage_settings":true,"manage_rules":true,"manage_announcements":true,"manage_blocked_media":true,"manage_rejection_reasons":true,"system_control":true,"maintenance_mode":true,"view_system_stats":true,"manage_welcome_message":true,"manage_polls":true,"manage_roles":true,"purge_users":true,"check_blocked_users":true,"manage_dashboard":true,"view_audit_log":true}'::jsonb,
   TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE)
ON CONFLICT (name) DO NOTHING;
