// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

export interface User {
  id: number;
  telegramId: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  alias: string;
  role: string;
  roleId?: number;
  roleName?: string;
  roleDisplayTag?: string | null;
  roleColor?: string | null;
  roleEmoji?: string | null;
  roleHierarchyLevel?: number;
  reputation: number;
  isBanned: boolean;
  banReason?: string;
  bannedUntil?: string;
  isWhitelisted: boolean;
  weeklyMediaCount: number;
  lastActiveAt?: string;
  lastMediaAt?: string;
  joinedAt?: string;
  createdAt?: string;
  // Additional profile fields
  profileBio?: string | null;
  customReactions?: string[] | null;
  languageCode?: string | null;
  isPremium?: boolean | null;
  isApproved?: boolean | null;
  needsReapproval?: boolean;
  hasSubmittedIntro?: boolean;
  introSubmittedAt?: string | null;
  aliasChangedAt?: string | null;
  weeklyPeriodStart?: string | null;
  initialMediaCount?: number;
  initialWindowExpiresAt?: string | null;
  pinnedMessagesUsedThisWeek?: number;
  lastArchivePurchaseAt?: string | null;
  /** Federation transfer marker — set when user has been transferred to another bot */
  federationTransferredTo?: number | string | null;
  archivedAt?: string | null;
  archivedReason?: string | null;
  stats?: UserStats;
  extendedStats?: ExtendedStats;
  activeMute?: {
    id: number;
    reason: string;
    mutedUntil: string;
  };
}

export interface UserStats {
  totalMessages: number;
  totalMedia: number;
  mediaByType: Record<string, number>;
  weeklyMediaRequired: number;
  warningsCount: number;
  rankName: string;
  rankEmoji: string;
}

export interface ExtendedStats {
  followersCount: number;
  followingCount: number;
  pollsCreated: number;
  pollVotesCast: number;
  likesGiven: number;
  dislikesGiven: number;
  likesReceived: number;
  dislikesReceived: number;
  reactionsGiven: number;
  pinnedMessagesCount: number;
  archivePurchases: number;
  kicksCount: number;
  bansCount: number;
  mutesCount: number;
}

export interface TelegramInfo {
  bio: string | null;
  isPremium: boolean;
  hasPrivateForwards: boolean;
  profilePhotoUrl: string | null;
}

export interface UserIntroduction {
  text: string;
  submittedAt: string;
  characterCount: number;
}

export interface UserRemoval {
  id: number;
  reason: string;
  reasonText: string | null;
  removedAt: string;
  canReapplyAt: string | null;
  userAlias: string | null;
  removedByAdminAlias: string | null;
  acknowledgedAt: string | null;
}

export interface UserArchiveRecord {
  archiveId: number;
  alias: string | null;
  role: string;
  reputation: number;
  deletionReason: string;
  archivedAt: string;
  restoredAt: string | null;
  joinedAt: string | null;
  lastActiveAt: string | null;
}

export interface UserNote {
  id: number;
  content: string;
  createdAt: string;
  updatedAt: string;
  authorUserId: number;
  authorAlias: string;
  authorRole: string;
}

export interface AccountStatus {
  status: 'active' | 'blocked' | 'deactivated' | 'forbidden' | 'not_found' | 'unknown';
  message: string;
}

export interface SessionUser {
  id?: number;
  telegramId: string | number;
  firstName?: string;
  lastName?: string;
  username?: string;
  alias?: string;
  role?: 'mod' | 'admin';
  reputation?: number;
  isWhitelisted?: boolean;
  photoUrl?: string;
  isAdmin?: boolean; // For dashboard-level admin
}

export interface Approval {
  id: number;
  userId: number;
  status: 'pending' | 'approved' | 'rejected';
  approvalMode?: string;
  introductionText?: string;
  messageIds: number[];
  createdAt: string;
  user?: {
    alias: string;
    username?: string;
    firstName?: string;
    lastName?: string;
    telegramId: string;
  };
}

export interface Flag {
  id: number;
  reporterUserId: number;
  reporterAlias: string;
  flaggedUserId: number;
  flaggedAlias: string;
  messageId?: number;
  reason: string;
  status: 'open' | 'resolved' | 'dismissed';
  createdAt: string;
  resolvedAt?: string;
}

export interface ModerationAction {
  type: 'warning' | 'kick' | 'ban' | 'mute' | 'approved' | 'rejected' | 'archived' | 'restored';
  id: number;
  uniqueId: string;
  userId: number;
  userAlias: string;
  reason: string;
  createdAt: string;
  issuedByUserId?: number | null;
  issuedByAlias?: string | null;
  moderatorId?: number;
  moderatorAlias?: string;
}

export interface StatsOverview {
  users: {
    total: number;
    active: number;
    banned: number;
    pending: number;
  };
  pendingApprovals: number;
  openFlags: number;
  media: {
    today: number;
    thisWeek: number;
  };
}

export interface LeaderboardEntry {
  rank: number;
  userId: number;
  alias: string;
  rankEmoji: string;
  rankName: string;
  score: number;
  role?: string;
  isWhitelisted?: boolean;
}

export interface Setting {
  key: string;
  value: any;
  type: 'string' | 'number' | 'boolean' | 'json';
  description: string;
  category?: string;
  minValue?: number;
  maxValue?: number;
  updatedAt?: string;
  is_secret?: boolean;
  is_masked?: boolean;
  requires_restart?: boolean;
  scope?: 'bot' | 'federation';
}

export interface SystemHealth {
  status: 'healthy' | 'degraded' | 'unhealthy';
  components: {
    database: {
      status: 'ok' | 'error';
      pool?: {
        totalCount: number;
        idleCount: number;
        waitingCount: number;
      };
    };
    telegram: {
      status: 'ok' | 'error' | 'unknown';
    };
    redis: {
      status: 'ok' | 'error' | 'unknown';
      enabled: boolean;
    };
  };
  uptime: number;
  memory: {
    rss: number;
    heapTotal: number;
    heapUsed: number;
    external: number;
  };
}

export interface QueueStatEntry {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed?: number;
}

export interface QueueStats {
  enabled: boolean;
  queues?: {
    relay?: QueueStatEntry;
    mediaGroup?: QueueStatEntry;
    adminOps?: QueueStatEntry;
    approvalOps?: QueueStatEntry;
    ratingUpdate?: QueueStatEntry;
    backupInvite?: QueueStatEntry;
  };
}

export interface BotStats {
  memory: {
    heapUsed: number;
    heapTotal: number;
    rss: number;
    external: number;
  };
  bans: {
    total: number;
    byReason: Array<{
      reason: string;
      count: number;
      percentage: number;
    }>;
  };
  rejections: {
    total: number;
    byReason: Array<{
      reasonText: string;
      count: number;
      percentage: number;
      isCustom: boolean;
    }>;
  };
  telegramAccounts: {
    latestCheck?: {
      checkDate: string;
      blockedCount: number;
      deactivatedCount: number;
      totalChecked: number;
      totalActiveUsers: number;
    };
    last7Days: {
      blockedCount: number;
      deactivatedCount: number;
    };
  };
  collectedAt: string;
}

// Check Blocked types
export interface CheckBlockedResult {
  name: string;
  username: string | null;
  telegramId: number;
  alias: string | null;
  userId: number;
  status: 'blocked' | 'deleted' | 'deactivated' | 'unreachable';
}

export interface CheckBlockedResponse {
  results: CheckBlockedResult[];
  summary: {
    totalScanned: number;
    blocked: number;
    deleted: number;
    deactivated: number;
    unreachable: number;
    total: number;
  };
}

export interface CheckBlockedProgress {
  scanned: number;
  total: number;
  found: number;
  elapsedMs: number;
}

export interface RecheckResult {
  telegramId: number;
  status: 'blocked' | 'deleted' | 'deactivated' | 'unreachable' | 'accessible';
}

export interface BulkActionResponse {
  success: boolean;
  archived: number;
  deleted: number;
}

// Role types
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
  created_at: string;
  updated_at: string;
  created_by: number | null;
  userCount?: number;
}

export interface PermissionGroup {
  label: string;
  permissions: string[];
}

// Media types for approval preview
export type MediaType = 'photo' | 'video' | 'document' | 'audio' | 'voice' | 'animation' | 'sticker' | 'video_note';

export interface MediaItem {
  id: number;
  type: MediaType;
  caption?: string;
  fileId: string;
  fileUniqueId?: string;
  width?: number;
  height?: number;
  duration?: number;
  fileSize?: number;
  mimeType?: string;
  fileName?: string;
  thumbnail?: {
    file_id: string;
    file_unique_id: string;
    width: number;
    height: number;
    file_size?: number;
  };
  createdAt: string;
  /** When set, media must be proxied through this bot (transferred approval media) */
  sourceBotId?: string;
}
