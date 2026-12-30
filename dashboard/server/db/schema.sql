-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Dashboard SQLite Schema
-- Bot registry and admin management for multi-bot dashboard

-- Registered bots table
CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  api_url TEXT NOT NULL,
  api_key TEXT NOT NULL,
  api_key_encrypted INTEGER DEFAULT 0,
  api_key_rotated_at INTEGER,
  telegram_bot_username TEXT,
  lobby_name TEXT,
  status TEXT DEFAULT 'unknown' CHECK(status IN ('connected', 'disconnected', 'error', 'unknown')),
  last_health_check INTEGER,
  version TEXT,
  created_at INTEGER DEFAULT (strftime('%s', 'now')),
  created_by INTEGER,
  updated_at INTEGER DEFAULT (strftime('%s', 'now')),
  -- Managed bot columns (for full lifecycle control)
  managed INTEGER DEFAULT 0,
  install_dir TEXT,
  pm2_bot_name TEXT,
  pm2_worker_name TEXT,
  pg_database TEXT,
  pg_user TEXT,
  pg_password_encrypted TEXT,
  bot_token_encrypted TEXT,
  env_config TEXT,
  health_check_port INTEGER,
  provisioned_at INTEGER,
  -- Import tracking columns
  import_source TEXT CHECK(import_source IN ('manual', 'invite', 'scan', 'import', 'conversion', NULL)),
  imported_from_bot_id TEXT,
  imported_at INTEGER
);

-- Dashboard admins table
CREATE TABLE IF NOT EXISTS admins (
  telegram_id INTEGER PRIMARY KEY,
  name TEXT,
  username TEXT,
  added_at INTEGER DEFAULT (strftime('%s', 'now')),
  added_by INTEGER
);

-- Invite keys for bot self-registration
CREATE TABLE IF NOT EXISTS invite_keys (
  key TEXT PRIMARY KEY,
  created_at INTEGER DEFAULT (strftime('%s', 'now')),
  created_by INTEGER,
  used_at INTEGER,
  used_by_bot_id TEXT,
  expires_at INTEGER,
  FOREIGN KEY (used_by_bot_id) REFERENCES bots(id)
);

-- Index for quick lookups
CREATE INDEX IF NOT EXISTS idx_bots_status ON bots(status);
CREATE INDEX IF NOT EXISTS idx_bots_created_at ON bots(created_at);
CREATE INDEX IF NOT EXISTS idx_invite_keys_expires_at ON invite_keys(expires_at);

-- MFA (Multi-Factor Authentication) table
CREATE TABLE IF NOT EXISTS admin_mfa (
  telegram_id INTEGER PRIMARY KEY,
  totp_secret_encrypted TEXT,
  totp_enabled INTEGER DEFAULT 0,
  recovery_codes_hash TEXT,
  created_at INTEGER DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER DEFAULT (strftime('%s', 'now'))
);

-- Sessions table for session management
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  telegram_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  device_name TEXT,
  created_at INTEGER DEFAULT (strftime('%s', 'now')),
  last_active_at INTEGER DEFAULT (strftime('%s', 'now')),
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sessions_telegram_id ON sessions(telegram_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- Persistent notifications table
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  telegram_id INTEGER NOT NULL,
  bot_id TEXT,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'system',
  event_data TEXT,
  is_read INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT (strftime('%s', 'now')),
  read_at INTEGER,
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_notifications_telegram_id ON notifications(telegram_id);
CREATE INDEX IF NOT EXISTS idx_notifications_bot_id ON notifications(bot_id);
CREATE INDEX IF NOT EXISTS idx_notifications_is_read ON notifications(telegram_id, bot_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at);

-- Provisioning jobs table for tracking async bot deployment progress
CREATE TABLE IF NOT EXISTS provisioning_jobs (
  id TEXT PRIMARY KEY,
  bot_id TEXT,
  status TEXT DEFAULT 'pending' CHECK(status IN ('pending','running','completed','failed','rolling_back')),
  current_step INTEGER DEFAULT 0,
  total_steps INTEGER DEFAULT 11,
  current_step_name TEXT,
  error_message TEXT,
  completed_steps TEXT,
  config TEXT NOT NULL,
  created_at INTEGER DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER DEFAULT (strftime('%s', 'now')),
  completed_at INTEGER,
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_provisioning_jobs_status ON provisioning_jobs(status);
CREATE INDEX IF NOT EXISTS idx_provisioning_jobs_bot_id ON provisioning_jobs(bot_id);

-- Environment variable change audit log
CREATE TABLE IF NOT EXISTS env_changes (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  changed_by_telegram_id INTEGER NOT NULL,
  changes TEXT NOT NULL, -- JSON: { key: { old: 'val', new: 'val' } }
  hot_reloadable_count INTEGER DEFAULT 0,
  restart_required_count INTEGER DEFAULT 0,
  restart_performed INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT (strftime('%s', 'now')),
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_env_changes_bot_id ON env_changes(bot_id);
CREATE INDEX IF NOT EXISTS idx_env_changes_created_at ON env_changes(created_at);

-- Server scan results cache
CREATE TABLE IF NOT EXISTS server_scans (
  id TEXT PRIMARY KEY,
  scan_type TEXT NOT NULL CHECK(scan_type IN ('pm2', 'filesystem')),
  scanned_at INTEGER DEFAULT (strftime('%s', 'now')),
  results TEXT NOT NULL, -- JSON array
  scanned_by_telegram_id INTEGER NOT NULL,
  ttl_expires_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_server_scans_ttl ON server_scans(ttl_expires_at);

-- Migration jobs tracking (for external bot imports)
CREATE TABLE IF NOT EXISTS migration_jobs (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL CHECK(source_type IN ('api', 'ssh')),
  target_bot_id TEXT NOT NULL,
  status TEXT DEFAULT 'pending' CHECK(status IN ('pending','running','completed','failed')),
  current_step TEXT,
  error_message TEXT,
  config TEXT NOT NULL, -- JSON
  created_at INTEGER DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER DEFAULT (strftime('%s', 'now')),
  completed_at INTEGER,
  FOREIGN KEY (target_bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_migration_jobs_target_bot_id ON migration_jobs(target_bot_id);
CREATE INDEX IF NOT EXISTS idx_migration_jobs_status ON migration_jobs(status);

-- Audit log for tracking dashboard operations
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  event TEXT NOT NULL,
  data TEXT, -- JSON
  created_at INTEGER DEFAULT (strftime('%s', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_log_event ON audit_log(event);
CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at);
