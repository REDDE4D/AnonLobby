// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Static metadata for bot settings.
 * Maps setting keys to human-readable labels, sub-groups, and editor hints.
 */

export interface SettingMeta {
  label: string;
  subGroup: string;
  description?: string;
  editorHint?: 'dropdown' | 'masked' | 'readonly' | 'tags' | 'id-list' | 'datetime' | 'wizard';
  dropdownOptions?: { value: string; label: string }[];
}

export const CATEGORY_META: Record<string, { label: string; icon: string; description: string }> = {
  quotas: {
    label: 'Quota Settings',
    icon: 'quota',
    description: 'Weekly and initial media requirements, cooldowns',
  },
  moderation: {
    label: 'Moderation',
    icon: 'moderation',
    description: 'Auto-ban thresholds, mute durations',
  },
  relay: {
    label: 'Relay & Content',
    icon: 'relay',
    description: 'Message relay, spam detection, ratings',
  },
  aliases: {
    label: 'Aliases',
    icon: 'alias',
    description: 'Alias length, cooldowns, banned words',
  },
  rate_limits: {
    label: 'Rate Limits',
    icon: 'ratelimit',
    description: 'User rate limits, auto-block, command limits',
  },
  approval: {
    label: 'Approval',
    icon: 'approval',
    description: 'Approval system, registration, lobby size',
  },
  system: {
    label: 'System',
    icon: 'system',
    description: 'Maintenance, restrictions, cache, dashboard',
  },
  hub: {
    label: 'Hub Group',
    icon: 'system',
    description: 'Required hub-group membership gate (federation-shared)',
  },
};

export const SETTING_META: Record<string, SettingMeta> = {
  // === QUOTAS ===
  quota_enforcement_enabled: {
    label: 'Quota Enforcement',
    subGroup: 'Weekly Quota',
  },
  weekly_media_requirement: {
    label: 'Weekly Media Requirement',
    subGroup: 'Weekly Quota',
  },
  duplicate_detection_window_days: {
    label: 'Duplicate Detection Window (days)',
    subGroup: 'Weekly Quota',
  },
  initial_media_requirement: {
    label: 'Initial Media Requirement',
    subGroup: 'Initial Onboarding',
  },
  initial_media_window_minutes: {
    label: 'Initial Window (minutes)',
    subGroup: 'Initial Onboarding',
  },
  quota_failure_cooldown_minutes: {
    label: 'Quota Failure Cooldown (minutes)',
    subGroup: 'Cooldowns',
  },
  rejection_cooldown_minutes: {
    label: 'Rejection Cooldown (minutes)',
    subGroup: 'Cooldowns',
  },

  // === MODERATION ===
  auto_ban_warning_threshold: {
    label: 'Warning Threshold for Auto-Ban',
    subGroup: 'Auto-Ban',
  },
  auto_ban_duration_hours: {
    label: 'Auto-Ban Duration (hours)',
    subGroup: 'Auto-Ban',
  },
  mute_durations: {
    label: 'Mute Duration Options',
    subGroup: 'Mute Settings',
    editorHint: 'tags',
  },

  // === RELAY ===
  relay_batch_size: {
    label: 'Batch Size',
    subGroup: 'Batching',
  },
  relay_batch_delay_ms: {
    label: 'Batch Delay (ms)',
    subGroup: 'Batching',
  },
  parallel_batches: {
    label: 'Parallel Batches',
    subGroup: 'Batching',
  },
  max_media_group_size: {
    label: 'Max Media Group Size',
    subGroup: 'Batching',
  },
  duplicate_detection_enabled: {
    label: 'Duplicate Detection',
    subGroup: 'Duplicate Detection',
  },
  duplicate_detection_window_minutes: {
    label: 'Detection Window (minutes)',
    subGroup: 'Duplicate Detection',
  },
  spam_detection_enabled: {
    label: 'Spam Detection',
    subGroup: 'Spam Detection',
  },
  spam_reject_threshold: {
    label: 'Reject Threshold',
    subGroup: 'Spam Detection',
  },
  spam_warn_threshold: {
    label: 'Warn Threshold',
    subGroup: 'Spam Detection',
  },
  max_repeated_chars: {
    label: 'Max Repeated Characters',
    subGroup: 'Spam Detection',
  },
  max_repeated_chars_percent: {
    label: 'Max Repeated Chars (%)',
    subGroup: 'Spam Detection',
  },
  username_blocking_enabled: {
    label: 'Block Usernames in Messages',
    subGroup: 'Content',
  },
  relay_identity_link_enabled: {
    label: 'Clickable Alias Links for Mods',
    subGroup: 'Content',
  },
  protect_content: {
    label: 'Protect Content (Disable Forwarding)',
    subGroup: 'Content Protection',
  },
  protect_content_exempt_admins: {
    label: 'Exempt Admins',
    subGroup: 'Content Protection',
  },
  protect_content_exempt_mods: {
    label: 'Exempt Mods',
    subGroup: 'Content Protection',
  },
  protect_content_exempt_whitelisted: {
    label: 'Exempt Whitelisted Users',
    subGroup: 'Content Protection',
  },
  media_ratings_enabled: {
    label: 'Media Ratings',
    subGroup: 'Ratings',
  },
  rating_like_reputation_points: {
    label: 'Like Reputation Points',
    subGroup: 'Ratings',
  },
  rating_dislike_reputation_points: {
    label: 'Dislike Reputation Points',
    subGroup: 'Ratings',
  },

  // === ALIASES ===
  alias_min_length: {
    label: 'Minimum Length',
    subGroup: 'Length',
  },
  alias_max_length: {
    label: 'Maximum Length',
    subGroup: 'Length',
  },
  alias_change_cooldown_days: {
    label: 'Change Cooldown (days)',
    subGroup: 'Behavior',
  },
  alias_banned_words: {
    label: 'Banned Words',
    subGroup: 'Behavior',
    editorHint: 'tags',
  },
  alias_similarity_threshold: {
    label: 'Similarity Threshold',
    subGroup: 'Behavior',
  },

  // === RATE_LIMITS ===
  user_rate_limit_per_minute: {
    label: 'User Rate Limit (/min)',
    subGroup: 'General',
  },
  members_list_page_size: {
    label: 'Members List Page Size',
    subGroup: 'General',
  },
  flags_display_limit: {
    label: 'Flags Display Limit',
    subGroup: 'General',
  },
  queue_job_limit_per_minute: {
    label: 'Queue Job Limit (/min)',
    subGroup: 'General',
  },
  user_rate_auto_block_violations: {
    label: 'Auto-Block After Violations',
    subGroup: 'Auto-Block',
  },
  user_rate_auto_block_duration_hours: {
    label: 'Auto-Block Duration (hours)',
    subGroup: 'Auto-Block',
  },
  command_rate_flag_per_minute: {
    label: 'Flag Command Rate (/min)',
    subGroup: 'Command Limits',
  },
  command_rate_block_per_minute: {
    label: 'Block Command Rate (/min)',
    subGroup: 'Command Limits',
  },
  command_rate_user_per_minute: {
    label: 'User Lookup Rate (/min)',
    subGroup: 'Command Limits',
  },

  // === APPROVAL ===
  approval_enabled: {
    label: 'Approval System',
    subGroup: 'General',
  },
  approval_mode: {
    label: 'Approval Mode',
    subGroup: 'General',
    editorHint: 'dropdown',
    dropdownOptions: [
      { value: 'media', label: 'Media' },
      { value: 'text', label: 'Text' },
      { value: 'instant', label: 'Instant' },
      { value: 'hybrid', label: 'Hybrid' },
    ],
  },
  approval_text_min_length: {
    label: 'Text Min Length',
    subGroup: 'Text Mode',
  },
  approval_text_max_length: {
    label: 'Text Max Length',
    subGroup: 'Text Mode',
  },
  approval_hybrid_require_both: {
    label: 'Hybrid Requires Both',
    subGroup: 'Text Mode',
  },
  registration_open: {
    label: 'Registration Open',
    subGroup: 'Registration',
  },
  registration_allowed_ids: {
    label: 'Allowed Registration IDs',
    subGroup: 'Registration',
    editorHint: 'id-list',
  },
  max_lobby_size: {
    label: 'Max Lobby Size',
    subGroup: 'Registration',
  },

  // === SYSTEM ===
  maintenance_mode: {
    label: 'Maintenance Mode',
    subGroup: 'Maintenance',
  },
  maintenance_reason: {
    label: 'Maintenance Reason',
    subGroup: 'Maintenance',
  },
  maintenance_end_time: {
    label: 'Maintenance End Time',
    subGroup: 'Maintenance',
    editorHint: 'datetime',
  },
  maintenance_message_ids: {
    label: 'Maintenance Messages',
    subGroup: 'Maintenance',
    editorHint: 'readonly',
  },
  messages_restricted: {
    label: 'Text Messages Restricted',
    subGroup: 'Content Restrictions',
  },
  media_restricted: {
    label: 'Media Restricted (Master)',
    subGroup: 'Content Restrictions',
  },
  stickers_restricted: {
    label: 'Stickers Restricted',
    subGroup: 'Content Restrictions',
  },
  gifs_restricted: {
    label: 'GIFs Restricted',
    subGroup: 'Content Restrictions',
  },
  photos_restricted: {
    label: 'Photos Restricted',
    subGroup: 'Content Restrictions',
  },
  videos_restricted: {
    label: 'Videos Restricted',
    subGroup: 'Content Restrictions',
  },
  audio_restricted: {
    label: 'Audio/Music Restricted',
    subGroup: 'Content Restrictions',
  },
  voice_restricted: {
    label: 'Voice Messages Restricted',
    subGroup: 'Content Restrictions',
  },
  video_notes_restricted: {
    label: 'Video Notes Restricted',
    subGroup: 'Content Restrictions',
  },
  documents_restricted: {
    label: 'Documents Restricted',
    subGroup: 'Content Restrictions',
  },
  cache_default_max_size: {
    label: 'Default Cache Size',
    subGroup: 'Cache',
    description: 'Default LRU cache max size.',
  },
  cache_small_max_size: {
    label: 'Small Cache Size',
    subGroup: 'Cache',
    description: 'Small LRU cache max size.',
  },
  log_level: {
    label: 'Log Level',
    subGroup: 'Logging',
    editorHint: 'dropdown',
    dropdownOptions: [
      { value: 'error', label: 'Error' },
      { value: 'warn', label: 'Warn' },
      { value: 'info', label: 'Info' },
      { value: 'debug', label: 'Debug' },
    ],
  },
  deleted_message_image_file_id: {
    label: 'Deleted Message Image',
    subGroup: 'Content Restrictions',
  },
  dashboard_url: {
    label: 'Dashboard URL',
    subGroup: 'Dashboard Connection',
  },
  dashboard_api_key: {
    label: 'Dashboard API Key',
    subGroup: 'Dashboard Connection',
    editorHint: 'masked',
  },
  dashboard_bot_id: {
    label: 'Dashboard Bot ID',
    subGroup: 'Dashboard Connection',
  },

  // === SYSTEM (Topics) ===
  topics_enabled: {
    label: 'Topics Mode',
    subGroup: 'Topics',
  },
  topics_approval_routing: {
    label: 'Approval Routing',
    subGroup: 'Topics',
    editorHint: 'dropdown',
    dropdownOptions: [
      { value: 'none', label: 'None (Dashboard Only)' },
      { value: 'admin_group', label: 'Admin Group' },
      { value: 'private_topics', label: 'Private Topics (DM)' },
      { value: 'both', label: 'Both' },
    ],
  },
  topics_flag_routing: {
    label: 'Flag Routing',
    subGroup: 'Topics',
    editorHint: 'dropdown',
    dropdownOptions: [
      { value: 'none', label: 'None (Dashboard Only)' },
      { value: 'admin_group', label: 'Admin Group' },
      { value: 'private_topics', label: 'Private Topics (DM)' },
      { value: 'both', label: 'Both' },
    ],
  },
  topics_audit_routing: {
    label: 'Audit Routing',
    subGroup: 'Topics',
    editorHint: 'dropdown',
    dropdownOptions: [
      { value: 'none', label: 'None (Dashboard Only)' },
      { value: 'admin_group', label: 'Admin Group' },
      { value: 'private_topics', label: 'Private Topics (DM)' },
      { value: 'both', label: 'Both' },
    ],
  },
  topics_botlog_routing: {
    label: 'Bot Log Routing',
    subGroup: 'Topics',
    editorHint: 'dropdown',
    dropdownOptions: [
      { value: 'none', label: 'None (Dashboard Only)' },
      { value: 'admin_group', label: 'Admin Group' },
      { value: 'private_topics', label: 'Private Topics (DM)' },
      { value: 'both', label: 'Both' },
    ],
  },
  default_relay_topic_id: {
    label: 'Default Relay Topic',
    subGroup: 'Topics',
  },

  // === GROUPS ===
  admin_group_chat_id: {
    label: 'Admin Group Chat ID',
    subGroup: 'Group IDs',
    description: 'Telegram chat ID for the admin group.',
    editorHint: 'wizard',
  },
  backup_group_chat_id: {
    label: 'Backup Group Chat ID',
    subGroup: 'Group IDs',
    description: 'Telegram chat ID for the backup (rep-reward) group.',
  },
  backup_group_reputation_threshold: {
    label: 'Backup Group Reputation Threshold',
    subGroup: 'Group IDs',
    description: 'Reputation points required to receive a backup-group invite.',
  },

  // === TOPICS ===
  approval_topic_id: {
    label: 'Approval Topic ID',
    subGroup: 'Topic IDs',
    description: 'Topic ID for new-user approvals.',
    editorHint: 'wizard',
  },
  audit_log_topic_id: {
    label: 'Audit Log Topic ID',
    subGroup: 'Topic IDs',
    description: 'Topic ID for audit log messages.',
    editorHint: 'wizard',
  },
  bot_log_topic_id: {
    label: 'Bot Log Topic ID',
    subGroup: 'Topic IDs',
    description: 'Topic ID for bot system log messages.',
    editorHint: 'wizard',
  },
  flag_topic_id: {
    label: 'Flag Topic ID',
    subGroup: 'Topic IDs',
    description: 'Topic ID for flag (report) notifications.',
    editorHint: 'wizard',
  },
  purchase_topic_id: {
    label: 'Purchase Topic ID',
    subGroup: 'Topic IDs',
    description: 'Topic ID for archive purchase / transaction log messages.',
  },
  appeals_topic_id: {
    label: 'Appeals Topic ID',
    subGroup: 'Topic IDs',
    description: 'Forum topic in the admin group where ban appeals are posted.',
  },

  // === SYSTEM (Phase 1) ===
  lobby_name: {
    label: 'Lobby Name',
    subGroup: 'Display',
    description: 'Display name for this lobby.',
  },
  telegram_api_root: {
    label: 'Telegram API Root',
    subGroup: 'Telegram API',
    description: 'Custom Telegram Bot API root (blank = api.telegram.org).',
  },
  telegram_files_root: {
    label: 'Telegram Files Root',
    subGroup: 'Telegram API',
    description: 'Custom Telegram files root (blank = api.telegram.org file).',
  },

  // === QUEUE ===
  queue_enabled: {
    label: 'Queue Enabled',
    subGroup: 'Workers',
    description: 'Enable BullMQ-based asynchronous relay processing.',
  },
  queue_worker_concurrency: {
    label: 'Worker Concurrency',
    subGroup: 'Workers',
    description: 'Concurrent jobs per relay worker.',
  },
  queue_job_timeout: {
    label: 'Job Timeout (ms)',
    subGroup: 'Workers',
    description: 'Per-job timeout in milliseconds.',
  },

  // === LIFECYCLE ===
  message_mapping_retention_days: {
    label: 'Message Mapping Retention (days)',
    subGroup: 'Retention',
    description: 'Days to keep relayed_messages records before cleanup.',
  },
  skip_pending_updates_on_restart: {
    label: 'Skip Pending Updates on Restart',
    subGroup: 'Restart',
    description: 'Drop all pending Telegram updates after restart.',
  },
  clear_queues_on_restart: {
    label: 'Clear Queues on Restart',
    subGroup: 'Restart',
    description: 'Clear all message queues on restart.',
  },

  // === DASHBOARD ===
  dashboard_enabled: {
    label: 'Dashboard Enabled',
    subGroup: 'General',
    description: 'Enable the dashboard process.',
  },

  // === HUB ===
  hub_enabled: {
    label: 'Hub Gate Enabled',
    subGroup: 'Hub Group',
    description: 'Enforce hub-group membership before users can interact with the bot.',
  },
  hub_group_chat_id: {
    label: 'Hub Group Chat ID',
    subGroup: 'Hub Group',
    description: 'Telegram chat ID of the hub group. Bot must be a member of this group.',
  },
  hub_group_name: {
    label: 'Hub Group Name',
    subGroup: 'Hub Group',
    description: 'Display name for the hub group (used in audit logs only; gate message is generic).',
  },

  // === APPEALS (Phase 4) ===
  appeal_enabled: {
    label: 'Appeals Enabled',
    subGroup: 'Appeals',
    description: 'Allow permanently-banned users to use /appeal.',
  },
  appeal_cooldown_hours: {
    label: 'Appeal Cooldown (hours)',
    subGroup: 'Appeals',
    description: 'Hours users must wait between rejected appeals.',
  },
};

/**
 * Humanize a setting key by looking up metadata or converting snake_case.
 */
export function getSettingLabel(key: string): string {
  return SETTING_META[key]?.label || key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Get the sub-group for a setting, or 'Other' if unknown.
 */
export function getSettingSubGroup(key: string): string {
  return SETTING_META[key]?.subGroup || 'Other';
}

/**
 * Get category display info, with fallback for unknown categories.
 */
export function getCategoryMeta(category: string) {
  return CATEGORY_META[category] || {
    label: category.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    icon: 'system',
    description: '',
  };
}

/**
 * Get the full settings metadata row for a key, or undefined if unknown.
 * Used by Phase 2 settings components to render label + description together.
 */
export function getSettingMeta(key: string): SettingMeta | undefined {
  return SETTING_META[key];
}
