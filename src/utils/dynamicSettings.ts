// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { settingsManager } from './settingsManager';

function getString(dbKey: string, envKey: string): string | undefined {
  const fromDb = settingsManager.get(dbKey) as string | undefined;
  if (fromDb !== undefined && fromDb !== '') return fromDb;
  const fromEnv = process.env[envKey];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  return undefined;
}

function getStringWithDefault(dbKey: string, envKey: string, fallback: string): string {
  return getString(dbKey, envKey) ?? fallback;
}

function getInteger(dbKey: string, envKey: string, fallback: number): number {
  const fromDb = settingsManager.get(dbKey) as number | undefined;
  if (typeof fromDb === 'number' && Number.isFinite(fromDb)) return fromDb;
  const fromEnv = process.env[envKey];
  if (fromEnv !== undefined) {
    const parsed = parseInt(fromEnv, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function getBoolean(dbKey: string, envKey: string, fallback: boolean): boolean {
  const fromDb = settingsManager.get(dbKey) as boolean | undefined;
  if (typeof fromDb === 'boolean') return fromDb;
  const fromEnv = process.env[envKey];
  if (fromEnv === 'true') return true;
  if (fromEnv === 'false') return false;
  return fallback;
}

// === Groups ===
export function getAdminGroupChatId(): string | undefined {
  return getString('admin_group_chat_id', 'ADMIN_GROUP_CHAT_ID');
}
export function getBackupGroupChatId(): string | undefined {
  return getString('backup_group_chat_id', 'BACKUP_GROUP_CHAT_ID');
}
export function getBackupGroupReputationThreshold(): number {
  return getInteger('backup_group_reputation_threshold', 'BACKUP_GROUP_REPUTATION_THRESHOLD', 250);
}

// === Topics ===
export function getApprovalTopicId(): string | undefined {
  return getString('approval_topic_id', 'APPROVAL_TOPIC_ID');
}
export function getAuditLogTopicId(): string | undefined {
  return getString('audit_log_topic_id', 'AUDIT_LOG_TOPIC_ID');
}
export function getBotLogTopicId(): string | undefined {
  return getString('bot_log_topic_id', 'BOT_LOG_TOPIC_ID');
}
export function getFlagTopicId(): string | undefined {
  return getString('flag_topic_id', 'FLAG_TOPIC_ID');
}
export function getPurchaseTopicId(): string | undefined {
  return getString('purchase_topic_id', 'PURCHASE_TOPIC_ID');
}

// === System ===
export function getLobbyName(): string {
  return getStringWithDefault('lobby_name', 'LOBBY_NAME', 'Anonymous Lobby');
}
export function getTelegramApiRoot(): string | undefined {
  return getString('telegram_api_root', 'TELEGRAM_API_ROOT');
}
export function getTelegramFilesRoot(): string | undefined {
  return getString('telegram_files_root', 'TELEGRAM_FILES_ROOT');
}

// === Queue ===
export function getQueueEnabled(): boolean {
  return getBoolean('queue_enabled', 'QUEUE_ENABLED', true);
}
export function getQueueWorkerConcurrency(): number {
  return getInteger('queue_worker_concurrency', 'QUEUE_WORKER_CONCURRENCY', 5);
}
export function getQueueJobTimeout(): number {
  return getInteger('queue_job_timeout', 'QUEUE_JOB_TIMEOUT', 30000);
}

// === Cache ===
export function getCacheDefaultMaxSize(): number {
  return getInteger('cache_default_max_size', 'CACHE_DEFAULT_MAX_SIZE', 1000);
}
export function getCacheSmallMaxSize(): number {
  return getInteger('cache_small_max_size', 'CACHE_SMALL_MAX_SIZE', 100);
}

// === Lifecycle ===
export function getMessageMappingRetentionDays(): number {
  return getInteger('message_mapping_retention_days', 'MESSAGE_MAPPING_RETENTION_DAYS', 30);
}
export function getSkipPendingUpdatesOnRestart(): boolean {
  return getBoolean('skip_pending_updates_on_restart', 'SKIP_PENDING_UPDATES_ON_RESTART', false);
}
export function getClearQueuesOnRestart(): boolean {
  return getBoolean('clear_queues_on_restart', 'CLEAR_QUEUES_ON_RESTART', false);
}

// === Dashboard ===
export function getDashboardEnabled(): boolean {
  return process.env.DASHBOARD_ENABLED === 'true' &&
    settingsManager.get('dashboard_enabled') !== false;
}

// === Appeals (Phase 4) ===
export function getAppealEnabled(): boolean {
  return getBoolean('appeal_enabled', 'APPEAL_ENABLED', true);
}
export function getAppealCooldownHours(): number {
  return getInteger('appeal_cooldown_hours', 'APPEAL_COOLDOWN_HOURS', 24);
}
export function getAppealsTopicId(): string | undefined {
  return getString('appeals_topic_id', 'APPEALS_TOPIC_ID');
}
