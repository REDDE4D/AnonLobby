/**
 * Database entity type definitions
 * These interfaces match the PostgreSQL schema defined in db/migrations/
 */

export type UserRole = "user" | "mod" | "admin";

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
  role: UserRole;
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
  last_archive_purchase_at?: Date | null; // Optional: only exists after migration 048
  profile_bio?: string | null; // Optional: only exists after migration 062 (rank perks)
  custom_reactions?: string[] | null; // Optional: only exists after migration 062 (rank perks)
  pinned_messages_used_this_week?: number; // Optional: only exists after migration 062 (rank perks)
  pinned_messages_reset_at?: Date | null; // Optional: only exists after migration 062 (rank perks)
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
  | "system";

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
}

export type TicketStatus = "open" | "assigned" | "resolved" | "closed";
export type TicketCategory =
  | "bug_report"
  | "question"
  | "ban_appeal"
  | "report_user"
  | "feature_request"
  | "technical_issue"
  | "other";

export interface SupportTicket {
  id: number;
  ticket_number: number;
  user_id: number;
  category: TicketCategory;
  status: TicketStatus;
  subject: string | null;
  initial_message: string | null;
  topic_id: number | null;
  topic_message_id: number | null;
  assigned_to_user_id: number | null;
  assigned_at: Date | null;
  created_at: Date;
  updated_at: Date;
  resolved_at: Date | null;
  closed_at: Date | null;
  closed_by_user_id: number | null;
  last_message_at: Date;
  message_count: number;
}

export interface TicketMessage {
  id: number;
  ticket_id: number;
  sender_user_id: number;
  sender_telegram_id: number;
  message_text: string | null;
  message_type: string;
  user_telegram_message_id: number | null;
  admin_telegram_message_id: number | null;
  created_at: Date;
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
