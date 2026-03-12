/**
 * API Client - Re-export Hub
 *
 * This file re-exports all domain-specific API modules so existing imports
 * from '../api/client' or '../../api/client' continue to work unchanged.
 *
 * Domain modules:
 *   - apiBase.ts       - Shared axios instances, CSRF, bot ID management
 *   - authApi.ts       - Authentication, MFA, session management
 *   - userApi.ts       - User CRUD, inactive/archived users, search
 *   - moderationApi.ts - Approvals, flags, rejection reasons, blocked media
 *   - statsApi.ts      - Stats overview, leaderboards, analytics
 *   - systemApi.ts     - System health, queues, check-blocked, announcements
 *   - settingsApi.ts   - Bot settings
 *   - rulesApi.ts      - Lobby rules
 */

// Base utilities
export { setBotId, getBotId, refreshCsrfToken } from './apiBase';
export { api as default } from './apiBase';

// Auth, MFA, sessions
export {
  loginWithTelegram,
  loginWithTelegramId,
  getSession,
  logout,
  verifyMfa,
  getMfaStatus,
  startMfaSetup,
  completeMfaSetup,
  disableMfa,
  regenerateMfaRecoveryCodes,
  getSessions,
  revokeSession,
  revokeAllOtherSessions,
} from './authApi';
export type { SessionInfo } from './authApi';

// Users
export {
  getUsers,
  getUser,
  getUserRawData,
  updateUserRawColumn,
  updateUserRole,
  updateUserWhitelist,
  banUser,
  unbanUser,
  warnUser,
  removeWarning,
  clearWarnings,
  muteUser,
  unmuteUser,
  getUserHistory,
  getUserBlocks,
  getUserFlags,
  getUserApprovalHistory,
  getUserTelegramInfo,
  getUserIntroduction,
  getUserRemovals,
  getUserArchives,
  getUserNotes,
  addUserNote,
  deleteUserNote,
  sendMessageToUser,
  checkUserStatus,
  resetUserQuota,
  getInactiveUsers,
  deleteUser,
  bulkDeleteUsers,
  getArchivedUsers,
  getArchivedUser,
  getUserMediaActivity,
  getArchivedUserMediaActivity,
  searchAllUsers,
  getArchivedUserCooldown,
  updateArchivedUserCooldown,
  restoreArchivedUser,
  getArchiveIntegrity,
  resolveArchiveConflict,
  resolveAllArchiveConflicts,
} from './userApi';
export type {
  UserBlockRelationship,
  UserFlag,
  ApprovalHistoryEntry,
  ArchivedUser,
  MediaActivityEntry,
  GlobalSearchResult,
  UserRemovalInfo,
  ArchiveConflict,
} from './userApi';

// Moderation
export {
  getApprovals,
  approveUser,
  rejectUser,
  getApprovalMedia,
  getRejectionReasons,
  createRejectionReason,
  updateRejectionReason,
  toggleRejectionReason,
  deleteRejectionReason,
  getRejectionReasonStats,
  getUnmappedCustomReasons,
  mapCustomReasonToPreset,
  getFlags,
  resolveFlag,
  dismissFlag,
  warnFlagUser,
  banFlagUser,
  getModerationActions,
  getModerators,
  banByIdentifier,
  prebanUser,
  getMediaProxyUrl,
  getBlockedMedia,
  blockMediaApi,
  unblockMedia,
} from './moderationApi';
export type {
  RejectionReason,
  RejectionReasonStat,
  SimilaritySuggestion,
  UnmappedCustomReason,
  BlockedMediaEntry,
} from './moderationApi';

// Stats & Analytics
export {
  getStatsOverview,
  getLeaderboard,
  getMediaStats,
  getDailyStats,
  getRetentionAnalytics,
  getModerationAnalytics,
  getApprovalAnalytics,
  getMessageAnalytics,
  getBlockAnalytics,
} from './statsApi';
export type {
  RetentionAnalytics,
  ModerationAnalytics,
  ApprovalAnalytics,
  MessageAnalytics,
  BlockAnalytics,
} from './statsApi';

// System
export {
  getSystemHealth,
  getQueueStats,
  cleanQueues,
  getSystemInfo,
  checkBlockedUsers,
  checkBlockedUsersStream,
  recheckUser,
  deleteBlockedUsers,
  archiveMigrateUsers,
  sendAnnouncement,
  scheduleAnnouncement,
  getScheduledAnnouncements,
  cancelScheduledAnnouncement,
} from './systemApi';
export type { ScheduledAnnouncement } from './systemApi';

// Settings
export {
  getSettings,
  getSetting,
  updateSetting,
  refreshSettings,
} from './settingsApi';

// Cross-bot moderation
export {
  multiBan,
  multiPreban,
} from './crossBotApi';
export type {
  MultiBanRequest,
  MultiBanResult,
  MultiBanResponse,
  MultiPrebanRequest,
  MultiPrebanResult,
  MultiPrebanResponse,
} from './crossBotApi';

// Rules
export {
  getRules,
  createRule,
  updateRule,
  toggleRule,
  deleteRuleApi,
  reorderRules,
} from './rulesApi';
export type { Rule } from './rulesApi';
