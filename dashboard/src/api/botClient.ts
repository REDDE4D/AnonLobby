// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot API Client
 * Handles communication with the dashboard server for bot management
 */

import axios from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';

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

const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add CSRF token to state-changing requests
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const method = config.method?.toUpperCase();
  if (method && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrfToken = getCsrfTokenFromCookie();
    if (csrfToken) {
      config.headers['X-CSRF-Token'] = csrfToken;
    }
  }
  return config;
});

// Handle CSRF errors
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error.response?.status === 403 && error.response?.data?.code === 'CSRF_MISSING') {
      // Fetch new CSRF token and retry
      await axios.get('/api/csrf-token', { withCredentials: true });
      return api.request(error.config);
    }
    return Promise.reject(error);
  }
);

export interface Bot {
  id: string;
  name: string;
  apiUrl: string;
  telegramBotUsername?: string;
  lobbyName?: string;
  status: 'connected' | 'disconnected' | 'error' | 'unknown';
  lastHealthCheck?: number;
  version?: string;
  createdAt: number;
  updatedAt?: number;
  managed?: boolean;
  healthCheckPort?: number;
  deactivated?: boolean;
}

export interface BotListResponse {
  bots: Bot[];
  counts: {
    connected: number;
    disconnected: number;
    error: number;
    unknown: number;
  };
}

export interface CreateBotInput {
  name: string;
  apiUrl: string;
  apiKey: string;
}

export interface TestConnectionResult {
  success: boolean;
  status?: Bot['status'];
  info?: {
    version?: string;
    botUsername?: string;
    lobbyName?: string;
  };
  error?: string;
}

// Get all registered bots
export async function getBots(): Promise<BotListResponse> {
  const { data } = await api.get('/bots');
  return data;
}

// Get a single bot by ID
export async function getBot(id: string): Promise<Bot> {
  const { data } = await api.get(`/bots/${id}`);
  return data;
}

// Register a new bot
export async function createBot(input: CreateBotInput): Promise<Bot> {
  const { data } = await api.post('/bots', input);
  return data;
}

// Update a bot
export async function updateBot(id: string, input: Partial<CreateBotInput>): Promise<Bot> {
  const { data } = await api.put(`/bots/${id}`, input);
  return data;
}

// Delete a bot
export async function deleteBot(id: string): Promise<void> {
  await api.delete(`/bots/${id}`);
}

// Test connection to a bot
export async function testBotConnection(id: string): Promise<TestConnectionResult> {
  const { data } = await api.post(`/bots/${id}/test`);
  return data;
}

// Test connection to a new bot URL
export async function testNewBotConnection(apiUrl: string, apiKey: string): Promise<TestConnectionResult> {
  const { data } = await api.post('/bots/test-connection', { apiUrl, apiKey });
  return data;
}

// Invite key types and functions
export interface InviteKeyResponse {
  key: string;
  expiresAt: number;
  expiresIn: number;
}

export interface GenerateInviteKeyInput {
  expiresInHours?: number;
}

// Generate a new invite key
export async function generateInviteKey(input?: GenerateInviteKeyInput): Promise<InviteKeyResponse> {
  const { data } = await api.post('/bots/invite-key', input || {});
  return data;
}

// Get all invite keys
export async function getInviteKeys(): Promise<{ keys: Array<{
  keyPrefix: string;
  createdAt: number;
  createdBy?: number;
  expiresAt: number;
  used: boolean;
  usedAt?: number;
  usedByBotId?: string;
}> }> {
  const { data } = await api.get('/bots/invite-keys');
  return data;
}

// Delete an invite key
export async function deleteInviteKey(key: string): Promise<void> {
  await api.delete(`/bots/invite-key/${key}`);
}

// Bot Stats types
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

// Get stats for a specific bot
export async function getBotStats(id: string): Promise<BotStats> {
  const { data } = await api.get(`/bots/${id}/stats`);
  return data;
}

// Force refresh stats for a specific bot
export async function refreshBotStats(id: string): Promise<BotStats> {
  const { data } = await api.post(`/bots/${id}/stats/refresh`);
  return data;
}

// API key rotation
export async function rotateApiKey(id: string): Promise<{
  success: boolean;
  newApiKey: string;
  rotatedAt: number;
  warning: string;
}> {
  const { data } = await api.post(`/bots/${id}/rotate-key`);
  return data;
}

// Cross-bot aggregated stats
export interface CrossBotStatsResponse {
  perBot: Array<{
    botId: string;
    botName: string;
    lobbyName: string | undefined;
    status: string;
    stats: {
      users: { total: number; active: number; banned: number };
      media: { today: number; thisWeek: number };
    } | null;
    error?: string;
  }>;
  totals: {
    totalUsers: number;
    activeUsers: number;
    bannedUsers: number;
    mediaToday: number;
    mediaThisWeek: number;
  };
  botsConnected: number;
  botsTotal: number;
}

export async function getCrossBotStats(): Promise<CrossBotStatsResponse> {
  const { data } = await api.get('/cross-bot-stats');
  return data;
}

// ==================== Provisioning API ====================

export interface TokenValidationResult {
  valid: boolean;
  botInfo?: {
    id: number;
    username: string;
    first_name: string;
  };
  error?: string;
}

export interface ChatValidationResult {
  valid: boolean;
  chatTitle?: string;
  chatType?: string;
  error?: string;
}

export interface NameSuggestions {
  dbName: string;
  dbUser: string;
  queuePrefix: string;
  installDir: string;
  healthCheckPort: number;
}

export interface ProvisioningConfig {
  botToken: string;
  lobbyName: string;
  botUsername: string;
  adminGroupChatId?: string;
  backupGroupChatId?: string;
  approvalTopicId?: string;
  auditLogTopicId?: string;
  botLogTopicId?: string;
  flagTopicId?: string;
  dbName: string;
  dbUser: string;
  dbPassword: string;
  redisHost: string;
  redisPort: number;
  redisPassword?: string;
  redisDb: number;
  queuePrefix: string;
  initialAdminTelegramId?: string;
  weeklyMediaRequirement?: number;
  initialMediaRequirement?: number;
  initialMediaWindowMinutes?: number;
  maintenanceMode?: boolean;
  healthCheckPort: number;
  // Topics mode settings
  topicsEnabled?: boolean;
  topicsApprovalRouting?: 'admin_group' | 'private_topics' | 'both' | 'none';
  topicsFlagRouting?: 'admin_group' | 'private_topics' | 'both' | 'none';
  topicsAuditRouting?: 'admin_group' | 'private_topics' | 'both' | 'none';
  // Federation
  federationId?: string;
  templateBotId?: string;
  settingsCategories?: string[];
}

export interface ProvisioningJob {
  id: string;
  botId: string | null;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'rolling_back';
  currentStep: number;
  totalSteps: number;
  currentStepName: string | null;
  errorMessage: string | null;
  completedSteps: string[];
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export async function validateBotToken(botToken: string): Promise<TokenValidationResult> {
  const { data } = await api.post('/provisioning/validate-token', { botToken });
  return data;
}

export async function validateChatId(botToken: string, chatId: string): Promise<ChatValidationResult> {
  const { data } = await api.post('/provisioning/validate-chat', { botToken, chatId });
  return data;
}

export async function provisioningValidateAdminGroup(botToken: string, chatId: string): Promise<any> {
  const { data } = await api.post('/provisioning/validate-admin-group', { botToken, chatId });
  return data;
}

export async function provisioningCreateTopics(botToken: string, chatId: string, topicsToCreate: string[]): Promise<any> {
  const { data } = await api.post('/provisioning/create-topics', { botToken, chatId, topicsToCreate });
  return data;
}

export async function suggestNames(lobbyName: string): Promise<NameSuggestions> {
  const { data } = await api.post('/provisioning/suggest-names', { lobbyName });
  return data;
}

export async function deployBot(config: ProvisioningConfig): Promise<{ jobId: string; botId: string }> {
  const { data } = await api.post('/provisioning/deploy', config);
  return data;
}

export async function getProvisioningJob(jobId: string): Promise<ProvisioningJob> {
  const { data } = await api.get(`/provisioning/jobs/${jobId}`);
  return data;
}

// ==================== Lifecycle API ====================

export interface ProcessInfo {
  bot: {
    name: string;
    pid: number;
    status: string;
    memory: number;
    cpu: number;
    uptime: number;
    restarts: number;
  } | null;
  workers: Array<{
    name: string;
    pid: number;
    status: string;
    memory: number;
    cpu: number;
    uptime: number;
    restarts: number;
  }>;
}

export async function startManagedBot(id: string): Promise<void> {
  await api.post(`/bots/${id}/start`);
}

export async function stopManagedBot(id: string): Promise<void> {
  await api.post(`/bots/${id}/stop`);
}

export async function restartManagedBot(id: string): Promise<void> {
  await api.post(`/bots/${id}/restart`);
}

export async function deactivateManagedBot(id: string): Promise<void> {
  await api.post(`/bots/${id}/deactivate`);
}

export async function activateManagedBot(id: string): Promise<void> {
  await api.post(`/bots/${id}/activate`);
}

export async function getBotProcesses(id: string): Promise<ProcessInfo> {
  const { data } = await api.get(`/bots/${id}/processes`);
  return data;
}

export async function getBotLogsApi(id: string, type: string = 'bot-out', lines: number = 200): Promise<string> {
  const { data } = await api.get(`/bots/${id}/logs`, { params: { type, lines } });
  return data.logs;
}

export async function getBotEnvConfigApi(id: string): Promise<Record<string, string>> {
  const { data } = await api.get(`/bots/${id}/env-config`);
  return data.config;
}

export async function updateBotEnvConfigApi(id: string, updates: Record<string, string>): Promise<void> {
  await api.put(`/bots/${id}/env-config`, { updates });
}

export async function runBotMigrationsApi(id: string): Promise<string> {
  const { data } = await api.post(`/bots/${id}/run-migrations`);
  return data.output;
}

export async function fullDeleteBot(id: string, options: { dropDatabase?: boolean; removeFiles?: boolean }): Promise<void> {
  await api.delete(`/bots/${id}/full-delete`, { data: options });
}

// ==================== Database Migration API ====================

export interface DbMigrationConfig {
  newSuperuserUrl: string;
  newDbName?: string;
  newDbUser?: string;
  newDbPassword: string;
  createNewDatabase: boolean;
}

export interface DbMigrationJob {
  id: string;
  botId: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  currentStep: string | null;
  totalSteps: number;
  currentStepNumber: number;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export interface DbConnectionTestResult {
  success: boolean;
  error?: string;
  version?: string;
}

export interface LocalDbInfo {
  available: boolean;
  host: string;
  port: string;
}

export async function getLocalDbInfo(botId: string): Promise<LocalDbInfo> {
  const { data } = await api.get(`/bots/${botId}/local-db-info`);
  return data;
}

export async function startLocalDbMigration(botId: string, config: { newDbName?: string; newDbUser?: string; newDbPassword: string }): Promise<{ jobId: string }> {
  const { data } = await api.post(`/bots/${botId}/migrate-database-local`, config);
  return data;
}

export async function testDbConnection(botId: string, connectionUrl: string): Promise<DbConnectionTestResult> {
  const { data } = await api.post(`/bots/${botId}/test-db-connection`, { connectionUrl });
  return data;
}

export async function startDbMigration(botId: string, config: DbMigrationConfig): Promise<{ jobId: string }> {
  const { data } = await api.post(`/bots/${botId}/migrate-database`, config);
  return data;
}

export async function getDbMigrationJob(botId: string, jobId: string): Promise<DbMigrationJob> {
  const { data } = await api.get(`/bots/${botId}/migrate-database/${jobId}`);
  return data;
}

// === Invitations ===

export interface DashboardInvitation {
  id: number;
  recommender_user_id: number;
  recommender_alias: string | null;
  recommender_reputation: number | null;
  reason: string | null;
  invite_code: string;
  status: 'pending_review' | 'approved' | 'rejected' | 'used' | 'expired' | 'cancelled';
  used_by_user_id: number | null;
  used_by_alias: string | null;
  used_at: string | null;
  expires_at: string;
  created_at: string;
  reviewed_by_user_id: number | null;
  reviewed_at: string | null;
  max_uses: number;
  uses_count: number;
}

export interface InvitationsListResponse {
  invitations: DashboardInvitation[];
  total: number;
  page: number;
  limit: number;
}

export interface InvitationStats {
  byStatus: Record<string, number>;
  strikesTotal: number;
  topInviters: Array<{ id: number; alias: string; used_count: number }>;
}

export async function listInvitations(
  botId: string,
  params: { status?: string; recommender_id?: number; page?: number; limit?: number } = {}
): Promise<InvitationsListResponse> {
  const { data } = await api.get(`/bots/${botId}/invitations`, { params });
  return data;
}

export async function getInvitationStats(botId: string): Promise<InvitationStats> {
  const { data } = await api.get(`/bots/${botId}/invitations/stats`);
  return data;
}

export async function createDirectInvitation(
  botId: string,
  body: { reason?: string; expiry_hours?: number; max_uses?: number }
): Promise<{ invitation: DashboardInvitation; link: string }> {
  const { data } = await api.post(`/bots/${botId}/invitations`, body);
  return data;
}

export async function approveInvitation(
  botId: string,
  invitationId: number
): Promise<{ approved: boolean; invitation: DashboardInvitation; link: string; recommenderNotified: boolean; notifyError?: string }> {
  const { data } = await api.post(`/bots/${botId}/invitations/${invitationId}/approve`);
  return data;
}

export async function rejectInvitation(
  botId: string,
  invitationId: number
): Promise<{ rejected: boolean; invitation: DashboardInvitation }> {
  const { data } = await api.post(`/bots/${botId}/invitations/${invitationId}/reject`);
  return data;
}

export async function revokeInvitation(
  botId: string,
  invitationId: number
): Promise<{ revoked: boolean; invitation: DashboardInvitation }> {
  const { data } = await api.post(`/bots/${botId}/invitations/${invitationId}/revoke`);
  return data;
}

export async function getUserStrikes(
  botId: string,
  userId: number
): Promise<{ strikes: any[] }> {
  const { data } = await api.get(`/bots/${botId}/invitations/strikes/${userId}`);
  return data;
}

export async function resetUserStrikes(
  botId: string,
  userId: number
): Promise<{ deleted: number }> {
  const { data } = await api.post(`/bots/${botId}/invitations/strikes/${userId}/reset`);
  return data;
}

export default api;
