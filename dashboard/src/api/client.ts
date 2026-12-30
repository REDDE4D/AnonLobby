// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
  checkAdmin,
  sendOtp,
  verifyOtpCode,
  registerAccount,
  loginWithCredentials,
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
  getWebAuthnCredentials,
  getWebAuthnRegistrationOptions,
  verifyWebAuthnRegistration,
  getWebAuthnAuthOptions,
  verifyWebAuthnAuth,
} from './authApi';
export type { SessionInfo, AuthUser, AdminBot, MfaMethods, MfaStatus, WebAuthnCredentialInfo } from './authApi';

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
  requireReapproval,
  replaceUserTelegramId,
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
  bulkRestoreArchivedUsers,
  getArchiveIntegrity,
  resolveArchiveConflict,
  resolveAllArchiveConflicts,
  permanentDeleteUser,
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
  BulkRestoreResult,
} from './userApi';

// Moderation
export {
  getApprovals,
  approveUser,
  rejectUser,
  blockApprovalUser,
  deleteApproval,
  bulkApprovalAction,
  getApprovalMedia,
  getApprovalDownloadUrl,
  downloadApprovalsBulk,
  getRejectionReasons,
  createRejectionReason,
  updateRejectionReason,
  toggleRejectionReason,
  deleteRejectionReason,
  getRejectionReasonStats,
  getUnmappedCustomReasons,
  mapCustomReasonToPreset,
  mapCustomReasonsToPresetBulk,
  copyRejectionReasonsToBot,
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
  getModerationCases,
  getModerationCase,
} from './moderationApi';
export type {
  RejectionReason,
  RejectionReasonStat,
  SimilaritySuggestion,
  UnmappedCustomReason,
  BlockedMediaEntry,
  ModerationCase,
  ModerationCaseDetail,
  CaseEvidence,
  CasesResponse,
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
  getPhashStatusDistribution,
} from './statsApi';
export type {
  RetentionAnalytics,
  ModerationAnalytics,
  ApprovalAnalytics,
  MessageAnalytics,
  BlockAnalytics,
  PhashStatusDistribution,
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

// Cross-bot announcements
export {
  sendBulkAnnouncement,
} from './crossBotApi';
export type {
  BulkAnnouncementResult,
  BulkAnnouncementResponse,
  BulkAnnouncementEvent,
} from './crossBotApi';

// Cross-bot user search
export {
  searchCrossBotUsers,
} from './crossBotApi';
export type {
  CrossBotUser,
  CrossBotUserSearchResponse,
} from './crossBotApi';

// Cross-bot user management
export {
  copyUserToBot,
  permanentDeleteUserCrossBot,
} from './crossBotApi';
export type {
  CopyUserRequest,
  CopyUserResponse,
  PermanentDeleteRequest,
  PermanentDeleteResult,
  PermanentDeleteResponse,
} from './crossBotApi';

// Rules
export {
  getRules,
  createRule,
  updateRule,
  toggleRule,
  deleteRuleApi,
  reorderRules,
  copyRulesToBot,
} from './rulesApi';
export type { Rule, CopyRulesResult } from './rulesApi';

// Disputes (cross-user dedupe)
export {
  getDisputes,
  getDisputeCount,
  confirmDispute,
  whitelistDispute,
  dismissDispute,
} from './disputesApi';
export type { Dispute } from './disputesApi';
