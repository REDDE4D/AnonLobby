// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Database entity type definitions
 * These interfaces match the PostgreSQL schema defined in db/migrations/
 */

/** @deprecated Use role_id + Role.permissions instead. Kept for backward compatibility during transition. */
export type UserRole = "user" | "mod" | "admin";

/**
 * Permission flag names for the custom roles system (migration 085)
 * Each flag controls access to a specific feature or action
 */
export type PermissionFlag =
  // Basic user permissions
  | "view_help"
  | "view_stats"
  | "view_rules"
  | "flag_content"
  | "block_users"
  | "use_reactions"
  | "view_leaderboard"
  // Moderation permissions
  | "warn_users"
  | "kick_users"
  | "ban_users"
  | "mute_users"
  | "unmute_users"
  | "unban_users"
  | "view_members"
  | "view_flags"
  | "resolve_flags"
  | "delete_messages"
  | "view_moderation_history"
  | "approve_users"
  | "reject_users"
  | "view_user_info"
  // Admin permissions
  | "promote_users"
  | "whitelist_users"
  | "manage_settings"
  | "manage_rules"
  | "manage_announcements"
  | "manage_blocked_media"
  | "manage_rejection_reasons"
  | "system_control"
  | "maintenance_mode"
  | "view_system_stats"
  | "manage_welcome_message"
  | "manage_polls"
  | "manage_roles"
  | "purge_users"
  | "check_blocked_users"
  | "manage_dashboard"
  | "view_audit_log"
  | "manage_topics";

/**
 * Permission groups for dashboard UI organization
 */
export const PERMISSION_GROUPS: Record<
  string,
  { label: string; permissions: PermissionFlag[] }
> = {
  basic: {
    label: "Basic Privileges",
    permissions: [
      "view_help",
      "view_stats",
      "view_rules",
      "flag_content",
      "block_users",
      "use_reactions",
      "view_leaderboard",
    ],
  },
  moderation: {
    label: "Moderation Actions",
    permissions: [
      "warn_users",
      "kick_users",
      "ban_users",
      "mute_users",
      "unmute_users",
      "unban_users",
      "delete_messages",
      "view_moderation_history",
    ],
  },
  user_management: {
    label: "User Management",
    permissions: [
      "view_members",
      "view_user_info",
      "approve_users",
      "reject_users",
      "promote_users",
      "whitelist_users",
      "purge_users",
      "check_blocked_users",
    ],
  },
  content: {
    label: "Content Management",
    permissions: [
      "manage_rules",
      "manage_announcements",
      "manage_blocked_media",
      "manage_rejection_reasons",
      "manage_welcome_message",
      "manage_polls",
      "manage_topics",
    ],
  },
  flags: {
    label: "Flags",
    permissions: [
      "view_flags",
      "resolve_flags",
    ],
  },
  system: {
    label: "System Administration",
    permissions: [
      "manage_settings",
      "system_control",
      "maintenance_mode",
      "view_system_stats",
      "manage_roles",
      "manage_dashboard",
      "view_audit_log",
    ],
  },
};

/**
 * Role entity from the roles table (migration 085)
 */
export interface Role {
  id: number;
  name: string;
  display_tag: string | null;
  hierarchy_level: number;
  relay_priority: number;
  is_system: boolean;
  color: string | null;
  emoji: string | null;
  permissions: Record<string, boolean>;
  protect_content_exempt: boolean;
  can_post_links: boolean;
  can_post_usernames: boolean;
  bypass_maintenance: boolean;
  bypass_content_restrictions: boolean;
  bypass_weekly_quota: boolean;
  bypass_initial_quota: boolean;
  created_at: Date;
  updated_at: Date;
  created_by: number | null;
}

export type MessageType =
  | "text"
  | "photo"
  | "video"
  | "document"
  | "audio"
  | "voice"
  | "animation"
  | "sticker"
  | "video_note";

export type FlagStatus = "open" | "reviewing" | "resolved" | "dismissed";

export interface User {
  id: number;
  telegram_id: number;
  alias: string | null;
  created_at: Date;
  joined_at: Date | null;
  last_active_at: Date;
  /** @deprecated Use role_id instead. Kept for backward compatibility during transition. */
  role: UserRole;
  role_id: number; // FK to roles table (migration 086)
  is_banned: boolean;
  ban_reason: string | null;
  banned_until?: Date | null; // Optional: only exists after migration 019
  is_whitelisted: boolean;
  reputation: number;
  initial_media_count: number;
  initial_window_expires_at: Date | null;
  weekly_media_count: number;
  weekly_period_start: Date | null;
  alias_changed_at?: Date | null; // Optional: only exists after migration 004
  last_media_at?: Date | null; // Optional: only exists after migration 006
  first_name?: string | null; // Optional: only exists after migration 007
  last_name?: string | null; // Optional: only exists after migration 007
  username?: string | null; // Optional: only exists after migration 007
  language_code?: string | null; // Optional: only exists after migration 007
  has_submitted_intro?: boolean; // Optional: only exists after migration 034
  intro_submitted_at?: Date | null; // Optional: only exists after migration 034
  needs_reapproval?: boolean; // Optional: only exists after migration 051
  is_approved?: boolean; // Optional: only exists after migration 079 (approval status flag)
  last_archive_purchase_at?: Date | null; // Optional: only exists after migration 048
  profile_bio?: string | null; // Optional: only exists after migration 062 (rank perks)
  custom_reactions?: string[] | null; // Optional: only exists after migration 062 (rank perks)
  pinned_messages_used_this_week?: number; // Optional: only exists after migration 062 (rank perks)
  pinned_messages_reset_at?: Date | null; // Optional: only exists after migration 062 (rank perks)
  invited_by_user_id?: number | null; // Optional: only exists after migration 087 (invite system)
  invite_banned?: boolean; // Optional: only exists after migration 087 (invite system)
  is_archived: boolean; // Soft-delete flag: exists after migration 102
  archived_at?: Date | null; // When the user was archived: exists after migration 102
  archived_reason?: string | null; // Reason for archival: exists after migration 102
  federation_transferred_to?: string | null; // Bot username user was transferred to: exists after migration 119
  hub_verified_at?: Date | null; // Optional: only exists after migration 129 (hub group gating)
}

export interface Message {
  id: number;
  sender_user_id: number;
  original_message_id: number;
  media_group_id: string | null;
  type: MessageType;
  caption: string | null;
  created_at: Date;
  reply_to_message_id: number | null;
  replied_to_alias: string | null;
  file_data: FileData | null;
  file_id?: number | null; // Optional: only exists after migration 046
  is_deleted?: boolean; // Optional: only exists after migration 008
  deleted_at?: Date | null; // Optional: only exists after migration 008
  deleted_by_user_id?: number | null; // Optional: only exists after migration 008
  topic_id?: number | null; // Optional: lobby topic ID (migration 097)
  chain_root_id?: number | null; // Optional: root message ID for reply chains (migration 124)
}

export interface FileData {
  file_id?: string;
  file_unique_id?: string;
  file_size?: number;
  width?: number;
  height?: number;
  duration?: number;
  length?: number; // For video_note
  thumb?: {
    file_id: string;
    file_unique_id: string;
    width: number;
    height: number;
    file_size?: number;
  };
  thumbnail?: {
    file_id: string;
    file_unique_id: string;
    width: number;
    height: number;
    file_size?: number;
  };
  mime_type?: string;
  file_name?: string;
}

export interface File {
  id: number;
  file_id: string;
  file_unique_id: string;
  file_size: number | null;
  mime_type: string | null;
  file_name: string | null;
  width: number | null;
  height: number | null;
  duration: number | null;
  length: number | null;
  thumbnail: any | null;
  first_seen_at: Date;
  last_seen_at: Date;
  usage_count: number;
}

export interface Block {
  id: number;
  blocker_user_id: number;
  blocked_user_id: number;
  created_at: Date;
}

export interface Warning {
  id: number;
  user_id: number;
  issued_by_user_id: number | null;
  reason: string;
  created_at: Date;
  is_deleted: boolean;
}

export interface PendingWarning {
  id: number;
  warning_id: number;
  user_id: number;
  status: 'pending' | 'accepted' | 'rejected';
  responded_at: Date | null;
  unblock_at: Date | null;
  created_at: Date;
}

export interface PendingQuotaWarning {
  id: number;
  user_id: number;
  weekly_period_start: Date;
  status: 'pending' | 'acknowledged';
  acknowledged_at: Date | null;
  notification_message_id: number | null;
  created_at: Date;
}

export interface Ban {
  id: number;
  user_id: number;
  issued_by_user_id: number | null;
  reason: string;
  created_at: Date;
  is_deleted: boolean;
}

export interface Kick {
  id: number;
  user_id: number;
  issued_by_user_id: number | null;
  reason: string;
  created_at: Date;
  is_deleted: boolean;
}

export interface Mute {
  id: number;
  user_id: number;
  issued_by_user_id: number | null;
  reason: string;
  duration_minutes: number;
  muted_until: Date;
  created_at: Date;
  is_active: boolean;
}

export interface Flag {
  id: number;
  flagged_by_user_id: number;
  message_id: number;
  reason: string | null;
  created_at: Date;
  status: FlagStatus;
}

export interface ModerationEvidence {
  id: number;
  warning_id: number | null;
  ban_id: number | null;
  flag_id: number | null;
  message_id: number | null;
  message_type: string | null;
  caption: string | null;
  file_id: number | null;
  file_data: FileData | null;
  created_at: Date;
}

export type ApprovalStatus = "pending" | "approved" | "rejected";

export interface PendingApproval {
  id: number;
  user_id: number;
  message_ids: string; // JSON array of message IDs
  created_at: Date;
  status: ApprovalStatus;
  updated_at?: Date | null; // Optional: only exists after migration 014
  notification_message_id?: number | null; // Optional: only exists after migration 025
  introduction_text?: string | null; // Optional: text introduction (migration 033)
  telegram_account_age_days?: number | null; // Optional: account age (migration 033)
  telegram_username?: string | null; // Optional: Telegram username (migration 033)
  telegram_is_premium?: boolean; // Optional: Premium status (migration 033)
  telegram_language_code?: string | null; // Optional: Language code (migration 033)
  approval_mode?: string; // Optional: approval mode (migration 033)
}

export interface LobbyRule {
  id: number;
  rule_number: number;
  icon: string;
  title: string;
  description: string;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface RejectionReason {
  id: number;
  reason_text: string;
  is_active: boolean;
  display_order: number;
  created_at: Date;
  created_by: number | null;
  updated_at: Date;
}

export interface RejectionReasonUsage {
  id: number;
  reason_id: number | null;
  reason_text: string;
  used_by: number | null;
  used_at: Date;
  approval_id: number | null;
  user_id: number | null;
  is_custom: boolean;
}

export type TopicType = "bot_log" | "approval" | "audit" | "flag";

export interface TopicMessage {
  id: number;
  message_id: number;
  chat_id: number;
  topic_id: number;
  topic_type: TopicType;
  created_at: Date;
}

export interface RelayedMessage {
  id: number;
  message_id: number;
  recipient_user_id: number;
  telegram_message_id: number;
  created_at: Date;
}

export interface MessageReaction {
  id: number;
  message_id: number;
  user_id: number;
  reaction_emoji: string;
  created_at: Date;
}

export interface WelcomeMessage {
  id: number;
  message: string;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

export type SettingCategory =
  | "quotas"
  | "moderation"
  | "relay"
  | "aliases"
  | "rate_limits"
  | "approval"
  | "system"
  | "archive"
  | "groups"
  | "topics"
  | "cache"
  | "queue"
  | "lifecycle"
  | "dashboard"
  | "hub"
  | "appeals";

export type SettingType = "number" | "string" | "boolean" | "json";

export interface BotSetting {
  key: string;
  value: any; // JSONB can hold any JSON value
  category: SettingCategory;
  type: SettingType;
  description: string;
  min_value: number | null;
  max_value: number | null;
  updated_at: Date;
  updated_by: number | null;
  // Added in migration 127 (Phase 1 env-to-DB move)
  requires_restart?: boolean;
  is_secret?: boolean;
  scope?: "bot" | "federation";
}

/**
 * User follower relationship (added in migration 062)
 * Unlocks at Platinum rank - allows users to follow others
 */
export interface UserFollower {
  id: number;
  follower_user_id: number;
  followed_user_id: number;
  created_at: Date;
}

/**
 * Pinned message in the lobby (added in migration 062)
 * Unlocks at Silver rank with weekly limits based on rank tier
 */
export interface PinnedMessage {
  id: number;
  message_id: number;
  pinned_by_user_id: number;
  pinned_at: Date;
  expires_at: Date;
}

// === Invite System (migration 087) ===

export type InvitationStatus =
  | "pending_review"
  | "approved"
  | "rejected"
  | "used"
  | "expired"
  | "cancelled";

export interface Invitation {
  id: number;
  recommender_user_id: number;
  reason: string | null;
  invite_code: string;
  status: InvitationStatus;
  reviewed_by_user_id: number | null;
  reviewed_at: Date | null;
  used_by_user_id: number | null;
  used_at: Date | null;
  admin_notification_message_id: number | null;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
  max_uses: number;
  uses_count: number;
}

export interface InvitationUse {
  id: number;
  invitation_id: number;
  used_by_user_id: number;
  used_at: Date;
}

export interface InvitationStrike {
  id: number;
  inviter_user_id: number;
  invited_user_id: number;
  warning_id: number;
  invitation_id: number;
  created_at: Date;
}

export type ScheduledAnnouncementStatus = "pending" | "sent" | "canceled" | "failed";

export interface ScheduledAnnouncement {
  id: number;
  message: string;
  scheduled_at: Date;
  status: ScheduledAnnouncementStatus;
  created_by_user_id: number | null;
  created_by_alias: string | null;
  created_by_telegram_id: number | null;
  created_at: Date;
  sent_at: Date | null;
  canceled_at: Date | null;
  job_id: string | null;
  error_message: string | null;
}

// === Lobby Topics (migration 097) ===

/**
 * Admin-managed logical topic in the lobby
 * Each topic maps to native Telegram forum topics in users' private chats
 */
export interface LobbyTopic {
  id: number;
  name: string;
  icon_color: number | null;
  icon_custom_emoji_id: string | null;
  is_admin_only: boolean;
  allow_whitelisted: boolean;
  is_closed: boolean;
  is_pinned: boolean;
  display_order: number;
  notification_type: string | null;
  created_by: number | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * Per-user mapping of lobby topic to Telegram message_thread_id
 * Each user's chat has unique thread IDs for the same logical topic
 */
export interface UserTopicThread {
  id: number;
  user_id: number;
  lobby_topic_id: number;
  telegram_thread_id: number;
  created_at: Date;
}

/**
 * User topic block (mute/unsubscribe from a specific topic)
 */
export interface UserTopicBlock {
  id: number;
  user_id: number;
  lobby_topic_id: number;
  created_at: Date;
}

export type TopicNotificationRouting = "admin_group" | "private_topics" | "both" | "none";
