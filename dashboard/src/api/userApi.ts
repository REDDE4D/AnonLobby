// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * User API Client
 * User CRUD, moderation actions on users, inactive/archived users, search.
 */

import { getBotApi } from './apiBase';
import type {
  User,
  ModerationAction,
  TelegramInfo,
  UserIntroduction,
  UserRemoval,
  UserArchiveRecord,
  UserNote,
  AccountStatus,
} from '../types';

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export async function getUsers(params: {
  page?: number;
  limit?: number;
  search?: string;
  role?: string;
  excludeRoles?: string;
  status?: string;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
  joinedAfter?: string;
  joinedBefore?: string;
  reputationMin?: number;
  reputationMax?: number;
  lastActiveAfter?: string;
  federationTransferred?: boolean;
}): Promise<{
  users: User[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}> {
  const { data } = await getBotApi().get('/users', { params });
  return data;
}

export async function getUser(id: number): Promise<User> {
  const { data } = await getBotApi().get(`/users/${id}`);
  return data;
}

export async function getUserRawData(id: number): Promise<Record<string, unknown>> {
  const { data } = await getBotApi().get(`/users/${id}/raw`);
  return data;
}

export async function updateUserRawColumn(id: number, column: string, value: unknown): Promise<Record<string, unknown>> {
  const { data } = await getBotApi().patch(`/users/${id}/raw`, { column, value });
  return data;
}

export async function updateUserRole(id: number, roleId: number): Promise<void> {
  await getBotApi().patch(`/users/${id}/role`, { roleId });
}

export async function updateUserWhitelist(id: number, whitelisted: boolean): Promise<void> {
  await getBotApi().patch(`/users/${id}/whitelist`, { whitelisted });
}

export async function banUser(id: number, reason?: string, durationHours?: number): Promise<void> {
  await getBotApi().post(`/users/${id}/ban`, { reason, durationHours });
}

export async function unbanUser(id: number): Promise<void> {
  await getBotApi().post(`/users/${id}/unban`);
}

export async function warnUser(id: number, reason: string): Promise<void> {
  await getBotApi().post(`/users/${id}/warn`, { reason });
}

export async function removeWarning(userId: number, warningId: number): Promise<void> {
  await getBotApi().delete(`/users/${userId}/warnings/${warningId}`);
}

export async function clearWarnings(userId: number): Promise<void> {
  await getBotApi().delete(`/users/${userId}/warnings`);
}

export async function muteUser(id: number, reason: string, duration: string): Promise<void> {
  await getBotApi().post(`/users/${id}/mute`, { reason, duration });
}

export async function unmuteUser(id: number): Promise<void> {
  await getBotApi().post(`/users/${id}/unmute`);
}

export async function getUserHistory(id: number): Promise<{ history: ModerationAction[] }> {
  const { data } = await getBotApi().get(`/users/${id}/history`);
  return data;
}

// ---------------------------------------------------------------------------
// User Detail - Blocks, Flags, Approval History
// ---------------------------------------------------------------------------

export interface UserBlockRelationship {
  userId: number;
  alias: string;
  telegramId: string;
}

export async function getUserBlocks(id: number): Promise<{
  blocking: UserBlockRelationship[];
  blockedBy: UserBlockRelationship[];
}> {
  const { data } = await getBotApi().get(`/users/${id}/blocks`);
  return data;
}

export interface UserFlag {
  id: number;
  status: string;
  reason: string;
  resolution: string | null;
  flaggedAlias?: string;
  reporterAlias?: string;
  createdAt: string;
  resolvedAt: string | null;
}

export async function getUserFlags(id: number): Promise<{
  flagsCreated: UserFlag[];
  flagsAgainst: UserFlag[];
}> {
  const { data } = await getBotApi().get(`/users/${id}/flags`);
  return data;
}

export interface ApprovalHistoryEntry {
  id: number;
  status: string;
  introductionText: string | null;
  moderatorAlias: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function getUserApprovalHistory(id: number): Promise<{
  approvals: ApprovalHistoryEntry[];
}> {
  const { data } = await getBotApi().get(`/users/${id}/approval-history`);
  return data;
}

// ---------------------------------------------------------------------------
// User Detail - Telegram Info, Introduction, Removals, Archives, Notes, Actions
// ---------------------------------------------------------------------------

export async function getUserTelegramInfo(id: number): Promise<TelegramInfo> {
  const { data } = await getBotApi().get(`/users/${id}/telegram-info`);
  return data;
}

export async function getUserIntroduction(id: number): Promise<{ introduction: UserIntroduction | null }> {
  const { data } = await getBotApi().get(`/users/${id}/introduction`);
  return data;
}

export async function getUserRemovals(id: number): Promise<{ removals: UserRemoval[] }> {
  const { data } = await getBotApi().get(`/users/${id}/removals`);
  return data;
}

export async function getUserArchives(id: number): Promise<{ archives: UserArchiveRecord[] }> {
  const { data } = await getBotApi().get(`/users/${id}/archives`);
  return data;
}

export async function getUserNotes(id: number): Promise<{ notes: UserNote[] }> {
  const { data } = await getBotApi().get(`/users/${id}/notes`);
  return data;
}

export async function addUserNote(id: number, content: string): Promise<{ note: UserNote }> {
  const { data } = await getBotApi().post(`/users/${id}/notes`, { content });
  return data;
}

export async function deleteUserNote(userId: number, noteId: number): Promise<void> {
  await getBotApi().delete(`/users/${userId}/notes/${noteId}`);
}

export async function sendMessageToUser(id: number, message: string): Promise<void> {
  await getBotApi().post(`/users/${id}/send-message`, { message });
}

export async function checkUserStatus(id: number): Promise<AccountStatus> {
  const { data } = await getBotApi().post(`/users/${id}/check-status`);
  return data;
}

export async function resetUserQuota(id: number): Promise<void> {
  await getBotApi().post(`/users/${id}/reset-quota`);
}

export async function bulkResetQuota(ids: number[]): Promise<{ count: number }> {
  const { data } = await getBotApi().post('/users/bulk/reset-quota', { ids });
  return data;
}

export async function resetAllQuotas(): Promise<{ count: number }> {
  const { data } = await getBotApi().post('/users/reset-all-quotas');
  return data;
}

export async function requireReapproval(id: number): Promise<void> {
  await getBotApi().post(`/users/${id}/require-reapproval`);
}

export async function replaceUserTelegramId(id: number, newTelegramId: string): Promise<void> {
  await getBotApi().post(`/users/${id}/replace-telegram-id`, { newTelegramId });
}

// ---------------------------------------------------------------------------
// Inactive Users
// ---------------------------------------------------------------------------

export async function getInactiveUsers(params: {
  days?: number;
  page?: number;
  limit?: number;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
}): Promise<{
  users: User[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  summary: {
    weeklyQuota: number;
    inactiveDays: number;
  };
}> {
  const { data } = await getBotApi().get('/users/inactive', { params });
  return data;
}

export async function deleteUser(id: number): Promise<void> {
  await getBotApi().delete(`/users/${id}`);
}

export async function bulkDeleteUsers(userIds: number[]): Promise<{
  success: boolean;
  deleted: number;
  failed: number;
  failedIds: number[];
}> {
  const { data } = await getBotApi().post('/users/inactive/bulk-delete', { userIds });
  return data;
}

// ---------------------------------------------------------------------------
// Archived Users
// ---------------------------------------------------------------------------

export interface ArchivedUser {
  archiveId: number;
  originalId: number;
  telegramId: number;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  alias: string | null;
  role: string;
  roleId: number | null;
  reputation: number;
  isWhitelisted: boolean;
  deletionReason: string;
  deletedByAdminId: number | null;
  archivedAt: string;
  joinedAt: string | null;
  lastActiveAt: string | null;
  createdAt: string;
  initialMediaCount: number;
  weeklyMediaCount: number;
  lastMediaAt: string | null;
  isBanned: boolean;
  banReason: string | null;
  bannedUntil: string | null;
  hasSubmittedIntro: boolean | null;
  introSubmittedAt: string | null;
  profileBio: string | null;
  customReactions: string[] | null;
  languageCode: string | null;
  pinnedMessagesUsedThisWeek: number | null;
  aliasChangedAt: string | null;
  /** Set when this archive row corresponds to a federation transfer */
  federationTransferredTo?: number | string | null;
}

export async function getArchivedUsers(params: {
  page?: number;
  limit?: number;
  search?: string;
  reason?: string;
  federationTransferred?: boolean;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
}): Promise<{
  users: ArchivedUser[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  reasons: string[];
}> {
  const { data } = await getBotApi().get('/users/archived', { params });
  return data;
}

export async function getArchivedUser(archiveId: number): Promise<ArchivedUser> {
  const { data } = await getBotApi().get(`/users/archived/${archiveId}`);
  return data;
}

export interface MediaActivityEntry {
  date: string;
  total: number;
  [type: string]: number | string;
}

export async function getUserMediaActivity(userId: number): Promise<MediaActivityEntry[]> {
  const { data } = await getBotApi().get(`/users/${userId}/media-activity`);
  return data.activity;
}

export async function getArchivedUserMediaActivity(archiveId: number): Promise<MediaActivityEntry[]> {
  const { data } = await getBotApi().get(`/users/archived/${archiveId}/media-activity`);
  return data.activity;
}

export interface GlobalSearchResult {
  active: {
    id: number;
    telegramId: number;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    alias: string;
    role: string;
    reputation: number;
    isBanned: boolean;
    isWhitelisted: boolean;
    lastActiveAt: string | null;
    joinedAt: string | null;
  }[];
  archived: ArchivedUser[];
}

export interface UserRemovalInfo {
  id: number;
  telegramId: number;
  reason: string;
  reasonText: string | null;
  removedAt: string;
  canReapplyAt: string | null;
  userAlias: string | null;
  removedByAdminAlias: string | null;
  acknowledgedAt: string | null;
}

export async function getArchivedUserCooldown(archiveId: number): Promise<{ removal: UserRemovalInfo | null }> {
  const { data } = await getBotApi().get(`/users/archived/${archiveId}/cooldown`);
  return data;
}

export async function updateArchivedUserCooldown(archiveId: number, canReapplyAt: string | null): Promise<{ success: boolean }> {
  const { data } = await getBotApi().patch(`/users/archived/${archiveId}/cooldown`, { canReapplyAt });
  return data;
}

export async function searchAllUsers(search: string, limit?: number): Promise<GlobalSearchResult> {
  const { data } = await getBotApi().get('/users/search-all', { params: { search, limit } });
  return data;
}

export async function restoreArchivedUser(archiveId: number): Promise<{
  success: boolean;
  user: {
    id: number;
    alias: string;
    reputation: number;
  };
}> {
  const { data } = await getBotApi().post(`/users/archived/${archiveId}/restore`);
  return data;
}

export interface BulkRestoreResult {
  success: boolean;
  restoredCount: number;
  failedCount: number;
  results: Array<{
    archiveId: number;
    success: boolean;
    error?: string;
  }>;
}

export async function bulkRestoreArchivedUsers(
  archiveIds: number[],
): Promise<BulkRestoreResult> {
  const { data } = await getBotApi().post('/users/archived/bulk-restore', { archiveIds });
  return data;
}

// ---------------------------------------------------------------------------
// Archive Integrity
// ---------------------------------------------------------------------------

export interface ArchiveConflict {
  userId: number;
  telegramId: string;
  userAlias: string | null;
  userRole: string;
  userCreatedAt: string;
  userLastActiveAt: string | null;
  userIsBanned: boolean;
  archiveId: number;
  archiveAlias: string | null;
  archivedAt: string;
  deletionReason: string;
}

export async function getArchiveIntegrity(): Promise<{
  count: number;
  conflicts: ArchiveConflict[];
}> {
  const { data } = await getBotApi().get('/users/archived/integrity');
  return data;
}

export async function resolveArchiveConflict(archiveId: number): Promise<{ success: boolean }> {
  const { data } = await getBotApi().post(`/users/archived/integrity/resolve/${archiveId}`);
  return data;
}

export async function resolveAllArchiveConflicts(): Promise<{ success: boolean; resolved: number }> {
  const { data } = await getBotApi().post('/users/archived/integrity/resolve-all');
  return data;
}

export async function permanentDeleteUser(id: number): Promise<{ success: boolean; deletedTables: Record<string, number> }> {
  const { data } = await getBotApi().delete(`/users/${id}/permanent-delete`);
  return data;
}
