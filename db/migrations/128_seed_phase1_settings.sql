-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 128_seed_phase1_settings.sql
-- Seed default rows for keys moved from env to bot_settings in Phase 1.
-- Split out from migration 127 because Postgres requires ALTER TYPE ADD VALUE
-- to be committed before the new enum values can be used in INSERTs.
--
-- Note on type values: setting_type enum (created in migration 021) only
-- defines 'number', 'string', 'boolean', 'json'. Use 'number' for integers.
--
-- Note on cache_*_max_size: these keys were seeded by migration 021 with
-- category='system'. The ON CONFLICT DO UPDATE refreshes their metadata
-- (category → 'cache', plus the new flag columns) without touching value,
-- so any production-tuned cache size is preserved.

BEGIN;

INSERT INTO bot_settings (key, value, category, type, description, requires_restart, is_secret, scope)
VALUES
  -- Groups
  ('admin_group_chat_id',                 '""'::jsonb,    'groups',    'string',  'Telegram chat ID for the admin group.',                                false, false, 'bot'),
  ('backup_group_chat_id',                '""'::jsonb,    'groups',    'string',  'Telegram chat ID for the backup (rep-reward) group.',                  false, false, 'bot'),
  ('backup_group_reputation_threshold',   '250'::jsonb,   'groups',    'number',  'Reputation points required to receive a backup-group invite.',         false, false, 'bot'),
  -- Topics
  ('approval_topic_id',                   '""'::jsonb,    'topics',    'string',  'Topic ID for new-user approvals.',                                     false, false, 'bot'),
  ('audit_log_topic_id',                  '""'::jsonb,    'topics',    'string',  'Topic ID for audit log messages.',                                     false, false, 'bot'),
  ('bot_log_topic_id',                    '""'::jsonb,    'topics',    'string',  'Topic ID for bot system log messages.',                                false, false, 'bot'),
  -- System
  ('lobby_name',                          '"Anonymous Lobby"'::jsonb, 'system', 'string', 'Display name for this lobby.',                              false, false, 'bot'),
  ('telegram_api_root',                   '""'::jsonb,    'system',    'string',  'Custom Telegram Bot API root (blank = api.telegram.org).',             true,  false, 'bot'),
  ('telegram_files_root',                 '""'::jsonb,    'system',    'string',  'Custom Telegram files root (blank = api.telegram.org file).',          true,  false, 'bot'),
  -- Queue
  ('queue_enabled',                       'true'::jsonb,  'queue',     'boolean', 'Enable BullMQ-based asynchronous relay processing.',                   true,  false, 'bot'),
  ('queue_worker_concurrency',            '5'::jsonb,     'queue',     'number',  'Concurrent jobs per relay worker.',                                    true,  false, 'bot'),
  ('queue_job_timeout',                   '30000'::jsonb, 'queue',     'number',  'Per-job timeout in milliseconds.',                                     true,  false, 'bot'),
  -- Cache (these keys may pre-exist from migration 021 with category='system'; ON CONFLICT updates metadata)
  ('cache_default_max_size',              '50000'::jsonb, 'cache',     'number',  'Default LRU cache max size.',                                          true,  false, 'bot'),
  ('cache_small_max_size',                '10000'::jsonb, 'cache',     'number',  'Small LRU cache max size.',                                            true,  false, 'bot'),
  -- Lifecycle
  ('message_mapping_retention_days',      '30'::jsonb,    'lifecycle', 'number',  'Days to keep relayed_messages records before cleanup.',                false, false, 'bot'),
  ('skip_pending_updates_on_restart',     'false'::jsonb, 'lifecycle', 'boolean', 'Drop all pending Telegram updates after restart.',                     false, false, 'bot'),
  ('clear_queues_on_restart',             'false'::jsonb, 'lifecycle', 'boolean', 'Clear all message queues on restart.',                                 false, false, 'bot'),
  -- Dashboard
  ('dashboard_enabled',                   'true'::jsonb,  'dashboard', 'boolean', 'Enable the dashboard process.',                                        true,  false, 'bot')
ON CONFLICT (key) DO UPDATE SET
  category         = EXCLUDED.category,
  type             = EXCLUDED.type,
  description      = EXCLUDED.description,
  requires_restart = EXCLUDED.requires_restart,
  is_secret        = EXCLUDED.is_secret,
  scope            = EXCLUDED.scope;
  -- intentionally NOT updating value: preserves any production-tuned setting

COMMIT;
