import axios from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import type {
  User,
  SessionUser,
  Approval,
  Flag,
  ModerationAction,
  StatsOverview,
  LeaderboardEntry,
  Setting,
  SystemHealth,
  QueueStats,
  MediaItem,
  CheckBlockedResponse,
  CheckBlockedProgress,
  BulkActionResponse,
  RecheckResult,
  TelegramInfo,
  UserIntroduction,
  UserRemoval,
  UserArchiveRecord,
  UserNote,
  AccountStatus,
} from '../types';

// CSRF token management
const CSRF_COOKIE_NAME = 'csrf_token';

function getCsrfTokenFromCookie(): string | null {
  const cookies = document.cookie.split(';');
  for (const cookie of cookies) {
    const [name, value] = cookie.trim().split('=');
    if (name === CSRF_COOKIE_NAME) {
      return value;
    }
  }
  return null;
}

// Dashboard server API (for auth and bot management)
const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Bot proxy API (for bot-specific requests)
const proxyApi = axios.create({
  baseURL: '/api/proxy',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add CSRF token to state-changing requests
function addCsrfInterceptor(instance: AxiosInstance): void {
  instance.interceptors.request.use((config: InternalAxiosRequestConfig) => {
    const method = config.method?.toUpperCase();
    // Only add CSRF token for state-changing methods
    if (method && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const csrfToken = getCsrfTokenFromCookie();
      if (csrfToken) {
        config.headers['X-CSRF-Token'] = csrfToken;
      }
    }
    return config;
  });
}

// Apply CSRF interceptor to both API instances
addCsrfInterceptor(api);
addCsrfInterceptor(proxyApi);

// Current bot ID for requests
// Initialize from localStorage to match BotContext's initial state
// This prevents 404 errors when API calls happen before setBotId() is called
const CURRENT_BOT_KEY = 'dashboard_current_bot';
let currentBotId: string | null = localStorage.getItem(CURRENT_BOT_KEY);

// Set the current bot ID for all requests
export function setBotId(botId: string | null) {
  currentBotId = botId;
}

// Get the current bot ID
export function getBotId(): string | null {
  return currentBotId;
}

// Helper to get current bot ID, checking localStorage as fallback
function getEffectiveBotId(): string | null {
  if (currentBotId) return currentBotId;
  // Fallback to localStorage in case module loaded before value was set
  const stored = localStorage.getItem(CURRENT_BOT_KEY);
  if (stored) {
    currentBotId = stored; // Cache it
  }
  return currentBotId;
}

// Add interceptor to include bot ID in proxy requests
proxyApi.interceptors.request.use((config) => {
  const botId = getEffectiveBotId();
  if (botId) {
    config.headers['X-Bot-Id'] = botId;
  }
  return config;
});

// Helper to get the appropriate API instance
// Uses proxy for bot-specific requests when a bot is selected
function getBotApi(): AxiosInstance {
  return getEffectiveBotId() ? proxyApi : api;
}

// Auth
export async function loginWithTelegram(authData: {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}): Promise<{ success: boolean; user: SessionUser; mfaRequired?: boolean }> {
  const { data } = await api.post('/auth/telegram', authData);
  return data;
}

export async function loginWithTelegramId(telegramId: string): Promise<{ success: boolean; user: SessionUser; mfaRequired?: boolean }> {
  const { data } = await api.post('/auth/local', { telegramId });
  return data;
}

export async function getSession(): Promise<{ authenticated: boolean; user?: SessionUser; mfaRequired?: boolean; mfaVerified?: boolean }> {
  try {
    const { data } = await api.get('/auth/session');
    return data;
  } catch {
    return { authenticated: false };
  }
}

export async function logout(): Promise<void> {
  await api.post('/auth/logout');
}

// MFA verification
export async function verifyMfa(token: string, recoveryCode?: string): Promise<{ success: boolean }> {
  const { data } = await api.post('/auth/mfa-verify', {
    token: token || undefined,
    recoveryCode: recoveryCode || undefined,
  });
  return data;
}

// MFA status
export async function getMfaStatus(): Promise<{ enabled: boolean; recoveryCodeCount: number }> {
  const { data } = await api.get('/mfa/status');
  return data;
}

// MFA setup
export async function startMfaSetup(): Promise<{ qrCode: string; manualEntry: string }> {
  const { data } = await api.post('/mfa/setup');
  return data;
}

export async function completeMfaSetup(token: string): Promise<{ success: boolean; recoveryCodes: string[] }> {
  const { data } = await api.post('/mfa/verify-setup', { token });
  return data;
}

export async function disableMfa(token: string): Promise<{ success: boolean }> {
  const { data } = await api.delete('/mfa', { data: { token } });
  return data;
}

export async function regenerateMfaRecoveryCodes(token: string): Promise<{ success: boolean; recoveryCodes: string[] }> {
  const { data } = await api.post('/mfa/regenerate-codes', { token });
  return data;
}

// Session management
export interface SessionInfo {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  deviceName: string | null;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  isCurrent: boolean;
}

export async function getSessions(): Promise<{ sessions: SessionInfo[] }> {
  const { data } = await api.get('/sessions');
  return data;
}

export async function revokeSession(sessionId: string): Promise<{ success: boolean }> {
  const { data } = await api.delete(`/sessions/${sessionId}`);
  return data;
}

export async function revokeAllOtherSessions(): Promise<{ success: boolean; revokedCount: number }> {
  const { data } = await api.post('/sessions/revoke-all');
  return data;
}

// Users
export async function getUsers(params: {
  page?: number;
  limit?: number;
  search?: string;
  role?: string;
  status?: string;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
  joinedAfter?: string;
  joinedBefore?: string;
  reputationMin?: number;
  reputationMax?: number;
  lastActiveAfter?: string;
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

export async function banByIdentifier(identifier: string, reason?: string, durationHours?: number): Promise<{ success: boolean; user?: { id: number; alias: string; telegramId: number; username?: string } }> {
  const { data } = await getBotApi().post('/moderation/ban-by-identifier', { identifier, reason, durationHours });
  return data;
}

export async function prebanUser(telegramId: number, reason: string): Promise<{ success: boolean; archiveId?: number; alias?: string }> {
  const { data } = await getBotApi().post('/moderation/preban', { telegramId, reason });
  return data;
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

// User Detail - Blocks, Flags, Approval History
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

// User Detail - Telegram Info, Introduction, Removals, Archives, Notes, Actions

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

// Inactive Users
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

// Archived Users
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
}

export async function getArchivedUsers(params: {
  page?: number;
  limit?: number;
  search?: string;
  reason?: string;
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
  [type: string]: number | string; // photo, video, text, etc.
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

// Stats
export async function getStatsOverview(): Promise<StatsOverview> {
  const { data } = await getBotApi().get('/stats/overview');
  return data;
}

export async function getLeaderboard(
  type: 'reputation' | 'daily' | 'weekly' | 'monthly',
  limit?: number
): Promise<{ entries: LeaderboardEntry[] }> {
  const { data } = await getBotApi().get('/stats/leaderboard', { params: { type, limit } });
  return data;
}

export async function getMediaStats(): Promise<{ breakdown: { type: string; count: number }[] }> {
  const { data } = await getBotApi().get('/stats/media');
  return data;
}

export async function getDailyStats(days?: number): Promise<{
  daily: { date: string; messages: number; media: number; newUsers: number }[];
}> {
  const { data } = await getBotApi().get('/stats/daily', { params: { days } });
  return data;
}

// Settings
export async function getSettings(): Promise<{ settings: Record<string, Setting[]> }> {
  const { data } = await getBotApi().get('/settings');
  return data;
}

export async function getSetting(key: string): Promise<Setting> {
  const { data } = await getBotApi().get(`/settings/${key}`);
  return data;
}

export async function updateSetting(key: string, value: any): Promise<void> {
  await getBotApi().put(`/settings/${key}`, { value });
}

export async function refreshSettings(): Promise<void> {
  await getBotApi().post('/settings/refresh');
}

// Moderation
export async function getApprovals(): Promise<{ approvals: Approval[] }> {
  const { data } = await getBotApi().get('/moderation/approvals');
  return data;
}

export async function approveUser(approvalId: number): Promise<void> {
  await getBotApi().post(`/moderation/approvals/${approvalId}/approve`);
}

export async function rejectUser(approvalId: number, reason?: string, reasonId?: number): Promise<void> {
  await getBotApi().post(`/moderation/approvals/${approvalId}/reject`, { reason, reasonId });
}

export interface RejectionReason {
  id: number;
  text: string;
  isActive?: boolean;
  displayOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export async function getRejectionReasons(all?: boolean): Promise<{ reasons: RejectionReason[] }> {
  const { data } = await getBotApi().get('/moderation/rejection-reasons', { params: all ? { all: 'true' } : {} });
  return data;
}

export async function createRejectionReason(text: string): Promise<RejectionReason> {
  const { data } = await getBotApi().post('/moderation/rejection-reasons', { text });
  return data;
}

export async function updateRejectionReason(id: number, text: string): Promise<RejectionReason> {
  const { data } = await getBotApi().put(`/moderation/rejection-reasons/${id}`, { text });
  return data;
}

export async function toggleRejectionReason(id: number): Promise<RejectionReason> {
  const { data } = await getBotApi().patch(`/moderation/rejection-reasons/${id}/toggle`);
  return data;
}

export async function deleteRejectionReason(id: number): Promise<void> {
  await getBotApi().delete(`/moderation/rejection-reasons/${id}`);
}

export interface RejectionReasonStat {
  id: number | null;
  reason_text: string;
  usage_count: number;
  percentage: number;
  is_custom: boolean;
}

export async function getRejectionReasonStats(): Promise<{ stats: RejectionReasonStat[] }> {
  const { data } = await getBotApi().get('/moderation/rejection-reasons/stats');
  return data;
}

// Custom reason mapping types and functions

export interface SimilaritySuggestion {
  presetId: number;
  presetText: string;
  score: number;
}

export interface UnmappedCustomReason {
  reasonText: string;
  usageCount: number;
  firstUsedAt: string;
  lastUsedAt: string;
  suggestions: SimilaritySuggestion[];
}

export async function getUnmappedCustomReasons(): Promise<{ unmappedReasons: UnmappedCustomReason[] }> {
  const { data } = await getBotApi().get('/moderation/rejection-reasons/unmapped-custom');
  return data;
}

export async function mapCustomReasonToPreset(
  customText: string,
  presetReasonId: number
): Promise<{ success: boolean; updatedCount: number }> {
  const { data } = await getBotApi().post('/moderation/rejection-reasons/map-custom', {
    customText,
    presetReasonId,
  });
  return data;
}

export async function getFlags(status?: string): Promise<{ flags: Flag[] }> {
  const { data } = await getBotApi().get('/moderation/flags', { params: { status } });
  return data;
}

export async function resolveFlag(flagId: number, resolution?: string): Promise<void> {
  await getBotApi().post(`/moderation/flags/${flagId}/resolve`, { resolution });
}

export async function dismissFlag(flagId: number): Promise<void> {
  await getBotApi().post(`/moderation/flags/${flagId}/dismiss`);
}

export async function warnFlagUser(flagId: number, reason: string): Promise<{
  success: boolean;
  warningId: number;
  warningCount: number;
  autoBanned: boolean;
}> {
  const { data } = await getBotApi().post(`/moderation/flags/${flagId}/warn`, { reason });
  return data;
}

export async function banFlagUser(flagId: number, reason: string): Promise<{ success: boolean }> {
  const { data } = await getBotApi().post(`/moderation/flags/${flagId}/ban`, { reason });
  return data;
}

export async function getModerationActions(params?: {
  limit?: number;
  offset?: number;
  actionType?: string;
  moderatorId?: number;
  dateFrom?: string;
  dateTo?: string;
  userSearch?: string;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
}): Promise<{ actions: ModerationAction[]; total: number; hasMore: boolean }> {
  const { data } = await getBotApi().get('/moderation/actions', { params });
  return data;
}

export async function getModerators(): Promise<{ moderators: { id: number; alias: string }[] }> {
  const { data } = await getBotApi().get('/moderation/moderators');
  return data;
}

export async function getApprovalMedia(approvalId: number): Promise<{ media: MediaItem[] }> {
  const { data } = await getBotApi().get(`/moderation/approvals/${approvalId}/media`);
  return data;
}

/**
 * Get the proxy URL for a media file
 * This allows the dashboard to display media without exposing the bot token
 * Note: Bot ID must be passed as query param since img/video tags don't send custom headers
 */
export function getMediaProxyUrl(fileId: string, thumbnail: boolean = false): string {
  const baseUrl = currentBotId ? '/api/proxy' : '/api';
  const params = new URLSearchParams();

  // Must include botId as query param for direct resource loads (img, video tags)
  // because browsers don't send custom headers for these requests
  if (currentBotId) {
    params.set('botId', currentBotId);
  }
  if (thumbnail) {
    params.set('thumbnail', 'true');
  }

  const queryString = params.toString();
  return `${baseUrl}/moderation/media/${encodeURIComponent(fileId)}${queryString ? '?' + queryString : ''}`;
}

// System
export async function getSystemHealth(): Promise<SystemHealth> {
  const { data } = await getBotApi().get('/system/health');
  return data;
}

export async function getQueueStats(): Promise<QueueStats> {
  const { data } = await getBotApi().get('/system/queues');
  return data;
}

export async function cleanQueues(type: 'completed' | 'failed' | 'all'): Promise<{ cleaned: number }> {
  const { data } = await getBotApi().post('/system/queues/clean', { type });
  return data;
}

export async function getSystemInfo(): Promise<{
  version: string;
  environment: string;
  lobbyName: string;
  uptime: number;
  nodeVersion: string;
  platform: string;
  bot?: {
    username: string;
    firstName: string;
  };
  features: {
    queueEnabled: boolean;
    dashboardEnabled: boolean;
    archivePaymentsEnabled: boolean;
  };
}> {
  const { data } = await getBotApi().get('/system/info');
  return data;
}

// Check Blocked (streaming with progress)
export async function checkBlockedUsers(): Promise<CheckBlockedResponse> {
  const { data } = await getBotApi().post('/system/check-blocked');
  return data;
}

export async function checkBlockedUsersStream(
  onProgress: (progress: CheckBlockedProgress) => void,
): Promise<CheckBlockedResponse> {
  const instance = getBotApi();
  const baseURL = instance.defaults.baseURL || '';
  const url = `${baseURL}/system/check-blocked`;

  // Build headers matching what axios interceptors would add
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const csrfToken = document.cookie
    .split(';')
    .find((c) => c.trim().startsWith('csrf_token='))
    ?.split('=')[1];
  if (csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }
  const botId = getBotId();
  if (botId) {
    headers['X-Bot-Id'] = botId;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers,
    credentials: 'include',
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${response.status}`);
  }

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: CheckBlockedResponse | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    // Parse SSE events (split by double newline)
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const part of parts) {
      const dataLine = part.split('\n').find((l) => l.startsWith('data: '));
      if (!dataLine) continue;

      const data = JSON.parse(dataLine.slice(6));
      if (data.type === 'progress') {
        onProgress(data as CheckBlockedProgress);
      } else if (data.type === 'complete') {
        finalResult = { results: data.results, summary: data.summary };
      } else if (data.type === 'error') {
        throw new Error(data.message);
      }
    }
  }

  if (!finalResult) {
    throw new Error('Scan ended without results');
  }
  return finalResult;
}

export async function recheckUser(telegramId: number): Promise<RecheckResult> {
  const { data } = await getBotApi().post('/system/check-blocked/recheck', { telegramId });
  return data;
}

export async function deleteBlockedUsers(telegramIds: number[]): Promise<BulkActionResponse> {
  const { data } = await getBotApi().post('/system/check-blocked/delete', { telegramIds });
  return data;
}

export async function archiveMigrateUsers(telegramIds: number[]): Promise<BulkActionResponse> {
  const { data } = await getBotApi().post('/system/check-blocked/archive-migrate', { telegramIds });
  return data;
}

// Announcements
export async function sendAnnouncement(message: string): Promise<{
  success: boolean;
  jobId: string;
  message: string;
}> {
  const { data } = await getBotApi().post('/system/announce', { message });
  return data;
}

// Scheduled Announcements
export interface ScheduledAnnouncement {
  id: number;
  message: string;
  scheduledAt: string;
  status: 'pending' | 'sent' | 'canceled' | 'failed';
  createdByAlias: string | null;
  createdAt: string;
  sentAt: string | null;
  canceledAt: string | null;
  jobId: string | null;
  errorMessage: string | null;
}

export async function scheduleAnnouncement(message: string, scheduledAt: string): Promise<{
  success: boolean;
  id: number;
}> {
  const { data } = await getBotApi().post('/system/announce/schedule', { message, scheduledAt });
  return data;
}

export async function getScheduledAnnouncements(status?: string): Promise<{
  announcements: ScheduledAnnouncement[];
}> {
  const { data } = await getBotApi().get('/system/announce/scheduled', { params: status ? { status } : {} });
  return data;
}

export async function cancelScheduledAnnouncement(id: number): Promise<{ success: boolean }> {
  const { data } = await getBotApi().delete(`/system/announce/scheduled/${id}`);
  return data;
}

// Analytics
export interface RetentionAnalytics {
  daily: {
    date: string;
    activeUsers: number;
    blocked: number;
    deactivated: number;
    archived: number;
    dayOverDayChange: number;
    weeklyChurnRate: number;
    monthlyChurnRate: number;
  }[];
  newUsersDaily: { date: string; count: number }[];
  totals: {
    activeUsers: number;
    bannedUsers: number;
    totalUsers: number;
  };
  churnByReason: { reason: string; count: number }[];
}

export interface ModerationAnalytics {
  counts: {
    hour24: { bans: number; warnings: number; kicks: number; mutes: number };
    days7: { bans: number; warnings: number; kicks: number; mutes: number };
    allTime: { bans: number; warnings: number; kicks: number; mutes: number };
  };
  bansByReason: { reason: string; count: number }[];
  actionsByModerator: {
    moderator: string;
    bans: number;
    warnings: number;
    kicks: number;
    mutes: number;
    total: number;
  }[];
  dailyTrend: {
    date: string;
    bans: number;
    warnings: number;
    kicks: number;
    mutes: number;
  }[];
}

export interface ApprovalAnalytics {
  funnel: {
    pending: number;
    approved: number;
    rejected: number;
    total: number;
    conversionRate: number;
  };
  rejectionReasons: { reason: string; count: number }[];
  dailyTrend: {
    date: string;
    approved: number;
    rejected: number;
    pending: number;
  }[];
}

export interface MessageAnalytics {
  dailyTrend: {
    date: string;
    messages: number;
    media: number;
  }[];
  ratings: {
    likes: number;
    dislikes: number;
    total: number;
    likeRatio: number;
  };
  peakHours: { hour: number; count: number }[];
  topRated: {
    id: number;
    type: string;
    caption: string;
    senderAlias: string;
    likes: number;
    dislikes: number;
    totalRatings: number;
  }[];
}

export interface BlockAnalytics {
  totals: {
    totalBlocks: number;
    usersWhoBlock: number;
    usersBlocked: number;
  };
  mostBlocked: { alias: string; blockCount: number }[];
  mostBlocking: { alias: string; blockCount: number }[];
  dailyTrend: { date: string; count: number }[];
}

export async function getRetentionAnalytics(days?: number): Promise<RetentionAnalytics> {
  const { data } = await getBotApi().get('/analytics/retention', { params: { days } });
  return data;
}

export async function getModerationAnalytics(): Promise<ModerationAnalytics> {
  const { data } = await getBotApi().get('/analytics/moderation');
  return data;
}

export async function getApprovalAnalytics(days?: number): Promise<ApprovalAnalytics> {
  const { data } = await getBotApi().get('/analytics/approvals', { params: { days } });
  return data;
}

export async function getMessageAnalytics(days?: number): Promise<MessageAnalytics> {
  const { data } = await getBotApi().get('/analytics/messages', { params: { days } });
  return data;
}

export async function getBlockAnalytics(): Promise<BlockAnalytics> {
  const { data } = await getBotApi().get('/analytics/blocks');
  return data;
}

// Rules
export interface Rule {
  id: number;
  ruleNumber: number;
  icon: string;
  title: string;
  description: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export async function getRules(): Promise<{ rules: Rule[] }> {
  const { data } = await getBotApi().get('/rules');
  return data;
}

export async function createRule(rule: {
  ruleNumber: number;
  icon: string;
  title: string;
  description: string;
}): Promise<Rule> {
  const { data } = await getBotApi().post('/rules', rule);
  return data;
}

export async function updateRule(id: number, rule: {
  icon: string;
  title: string;
  description: string;
}): Promise<Rule> {
  const { data } = await getBotApi().put(`/rules/${id}`, rule);
  return data;
}

export async function toggleRule(id: number): Promise<Rule> {
  const { data } = await getBotApi().patch(`/rules/${id}/toggle`);
  return data;
}

export async function deleteRuleApi(id: number): Promise<void> {
  await getBotApi().delete(`/rules/${id}`);
}

export async function reorderRules(orders: { id: number; ruleNumber: number }[]): Promise<{ rules: Rule[] }> {
  const { data } = await getBotApi().post('/rules/reorder', { orders });
  return data;
}

// Blocked Media
export interface BlockedMediaEntry {
  id: number;
  fileUniqueId: string;
  blockedByUserId: number | null;
  blockedAt: string;
  reason: string | null;
}

export async function getBlockedMedia(): Promise<{ media: BlockedMediaEntry[] }> {
  const { data } = await getBotApi().get('/moderation/blocked-media');
  return data;
}

export async function blockMediaApi(fileUniqueId: string, reason?: string): Promise<BlockedMediaEntry> {
  const { data } = await getBotApi().post('/moderation/blocked-media', { fileUniqueId, reason });
  return data;
}

export async function unblockMedia(id: number): Promise<void> {
  await getBotApi().delete(`/moderation/blocked-media/${id}`);
}

// CSRF token refresh
export async function refreshCsrfToken(): Promise<string> {
  const { data } = await api.get('/csrf-token');
  return data.csrfToken;
}

// Add response interceptor to handle CSRF errors
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    // If CSRF error, try to refresh token and retry request
    if (error.response?.status === 403 && error.response?.data?.code === 'CSRF_MISSING') {
      await refreshCsrfToken();
      // Retry the original request
      return api.request(error.config);
    }
    return Promise.reject(error);
  }
);

proxyApi.interceptors.response.use(
  (response) => response,
  async (error) => {
    // If CSRF error, try to refresh token and retry request
    if (error.response?.status === 403 && error.response?.data?.code === 'CSRF_MISSING') {
      await refreshCsrfToken();
      // Retry the original request
      return proxyApi.request(error.config);
    }

    // Retry logic for transient 403 errors on media endpoints
    // These can occur when Telegram Bot API local mode files aren't immediately available
    const isMediaEndpoint = error.config?.url?.includes('/moderation/media/');
    const retryCount = error.config?.__retryCount || 0;
    const maxRetries = 2;

    if (error.response?.status === 403 && isMediaEndpoint && retryCount < maxRetries) {
      // Exponential backoff: 500ms, 1000ms
      const delay = 500 * Math.pow(2, retryCount);
      await new Promise((resolve) => setTimeout(resolve, delay));

      // Increment retry count and retry
      error.config.__retryCount = retryCount + 1;
      return proxyApi.request(error.config);
    }

    return Promise.reject(error);
  }
);

export default api;
