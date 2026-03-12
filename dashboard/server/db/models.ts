/**
 * Mongoose Models for Dashboard
 * Defines schemas for all collections (migrated from SQLite)
 */

import mongoose, { Schema } from 'mongoose';

// ============================================================================
// Bot
// ============================================================================

export interface IBot {
  _id: string;
  name: string;
  apiUrl: string;
  apiKey: string;
  apiKeyEncrypted: boolean;
  apiKeyRotatedAt?: number;
  telegramBotUsername?: string;
  lobbyName?: string;
  status: 'connected' | 'disconnected' | 'error' | 'unknown';
  lastHealthCheck?: number;
  version?: string;
  createdAt: number;
  createdBy?: number;
  updatedAt: number;
  // Managed bot fields
  managed: boolean;
  installDir?: string;
  pm2BotName?: string;
  pm2WorkerName?: string;
  pgDatabase?: string;
  pgUser?: string;
  pgPasswordEncrypted?: string;
  botTokenEncrypted?: string;
  envConfig?: string;
  healthCheckPort?: number;
  provisionedAt?: number;
  // Import tracking
  importSource?: 'manual' | 'invite' | 'scan' | 'import' | 'conversion';
  importedFromBotId?: string;
  importedAt?: number;
}

const botSchema = new Schema<IBot>({
  _id: { type: String, required: true },
  name: { type: String, required: true },
  apiUrl: { type: String, required: true },
  apiKey: { type: String, required: true },
  apiKeyEncrypted: { type: Boolean, default: false },
  apiKeyRotatedAt: Number,
  telegramBotUsername: String,
  lobbyName: String,
  status: { type: String, enum: ['connected', 'disconnected', 'error', 'unknown'], default: 'unknown' },
  lastHealthCheck: Number,
  version: String,
  createdAt: { type: Number, required: true },
  createdBy: Number,
  updatedAt: { type: Number, required: true },
  managed: { type: Boolean, default: false },
  installDir: String,
  pm2BotName: String,
  pm2WorkerName: String,
  pgDatabase: String,
  pgUser: String,
  pgPasswordEncrypted: String,
  botTokenEncrypted: String,
  envConfig: String,
  healthCheckPort: Number,
  provisionedAt: Number,
  importSource: { type: String, enum: ['manual', 'invite', 'scan', 'import', 'conversion'] },
  importedFromBotId: String,
  importedAt: Number,
}, { _id: false, collection: 'bots' });

botSchema.index({ status: 1 });
botSchema.index({ createdAt: -1 });

export const BotModel = mongoose.model<IBot>('Bot', botSchema);

// ============================================================================
// Admin
// ============================================================================

export interface IAdmin {
  _id: number; // telegram_id
  name?: string;
  username?: string;
  addedAt: number;
  addedBy?: number;
}

const adminSchema = new Schema<IAdmin>({
  _id: { type: Number, required: true },
  name: String,
  username: String,
  addedAt: { type: Number, required: true },
  addedBy: Number,
}, { _id: false, collection: 'admins' });

export const AdminModel = mongoose.model<IAdmin>('Admin', adminSchema);

// ============================================================================
// InviteKey
// ============================================================================

export interface IInviteKey {
  _id: string; // the key itself
  createdAt: number;
  createdBy?: number;
  usedAt?: number;
  usedByBotId?: string;
  expiresAt: number;
}

const inviteKeySchema = new Schema<IInviteKey>({
  _id: { type: String, required: true },
  createdAt: { type: Number, required: true },
  createdBy: Number,
  usedAt: Number,
  usedByBotId: String,
  expiresAt: { type: Number, required: true },
}, { _id: false, collection: 'invite_keys' });

inviteKeySchema.index({ expiresAt: 1 });

export const InviteKeyModel = mongoose.model<IInviteKey>('InviteKey', inviteKeySchema);

// ============================================================================
// AdminMfa
// ============================================================================

export interface IAdminMfa {
  _id: number; // telegram_id
  totpSecretEncrypted?: string;
  totpEnabled: boolean;
  recoveryCodesHash?: string;
  createdAt: number;
  updatedAt: number;
}

const adminMfaSchema = new Schema<IAdminMfa>({
  _id: { type: Number, required: true },
  totpSecretEncrypted: String,
  totpEnabled: { type: Boolean, default: false },
  recoveryCodesHash: String,
  createdAt: { type: Number, required: true },
  updatedAt: { type: Number, required: true },
}, { _id: false, collection: 'admin_mfa' });

export const AdminMfaModel = mongoose.model<IAdminMfa>('AdminMfa', adminMfaSchema);

// ============================================================================
// Session
// ============================================================================

export interface ISession {
  _id: string;
  telegramId: number;
  tokenHash: string;
  ipAddress?: string;
  userAgent?: string;
  deviceName?: string;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  revokedAt?: number;
}

const sessionSchema = new Schema<ISession>({
  _id: { type: String, required: true },
  telegramId: { type: Number, required: true },
  tokenHash: { type: String, required: true },
  ipAddress: String,
  userAgent: String,
  deviceName: String,
  createdAt: { type: Number, required: true },
  lastActiveAt: { type: Number, required: true },
  expiresAt: { type: Number, required: true },
  revokedAt: Number,
}, { _id: false, collection: 'sessions' });

sessionSchema.index({ telegramId: 1 });
sessionSchema.index({ tokenHash: 1 });
sessionSchema.index({ expiresAt: 1 });

export const SessionModel = mongoose.model<ISession>('Session', sessionSchema);

// ============================================================================
// Notification
// ============================================================================

export interface INotification {
  _id: string;
  telegramId: number;
  botId?: string;
  eventType: string;
  title: string;
  message: string;
  source: string;
  eventData?: any;
  link?: string;
  isRead: boolean;
  createdAt: number;
  readAt?: number;
}

const notificationSchema = new Schema<INotification>({
  _id: { type: String, required: true },
  telegramId: { type: Number, required: true },
  botId: String,
  eventType: { type: String, required: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  source: { type: String, required: true, default: 'system' },
  eventData: Schema.Types.Mixed,
  link: String,
  isRead: { type: Boolean, default: false },
  createdAt: { type: Number, required: true },
  readAt: Number,
}, { _id: false, collection: 'notifications' });

notificationSchema.index({ telegramId: 1 });
notificationSchema.index({ botId: 1 });
notificationSchema.index({ telegramId: 1, botId: 1, isRead: 1 });
notificationSchema.index({ createdAt: -1 });

export const NotificationModel = mongoose.model<INotification>('Notification', notificationSchema);

// ============================================================================
// ProvisioningJob
// ============================================================================

export interface IProvisioningJob {
  _id: string;
  botId?: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'rolling_back';
  currentStep: number;
  totalSteps: number;
  currentStepName?: string;
  errorMessage?: string;
  completedSteps?: any;
  config: any;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

const provisioningJobSchema = new Schema<IProvisioningJob>({
  _id: { type: String, required: true },
  botId: String,
  status: { type: String, enum: ['pending', 'running', 'completed', 'failed', 'rolling_back'], default: 'pending' },
  currentStep: { type: Number, default: 0 },
  totalSteps: { type: Number, default: 11 },
  currentStepName: String,
  errorMessage: String,
  completedSteps: Schema.Types.Mixed,
  config: { type: Schema.Types.Mixed, required: true },
  createdAt: { type: Number, required: true },
  updatedAt: { type: Number, required: true },
  completedAt: Number,
}, { _id: false, collection: 'provisioning_jobs' });

provisioningJobSchema.index({ status: 1 });
provisioningJobSchema.index({ botId: 1 });

export const ProvisioningJobModel = mongoose.model<IProvisioningJob>('ProvisioningJob', provisioningJobSchema);

// ============================================================================
// EnvChange
// ============================================================================

export interface IEnvChange {
  _id: string;
  botId: string;
  changedByTelegramId: number;
  changes: any;
  hotReloadableCount: number;
  restartRequiredCount: number;
  restartPerformed: boolean;
  createdAt: number;
}

const envChangeSchema = new Schema<IEnvChange>({
  _id: { type: String, required: true },
  botId: { type: String, required: true },
  changedByTelegramId: { type: Number, required: true },
  changes: { type: Schema.Types.Mixed, required: true },
  hotReloadableCount: { type: Number, default: 0 },
  restartRequiredCount: { type: Number, default: 0 },
  restartPerformed: { type: Boolean, default: false },
  createdAt: { type: Number, required: true },
}, { _id: false, collection: 'env_changes' });

envChangeSchema.index({ botId: 1 });
envChangeSchema.index({ createdAt: -1 });

export const EnvChangeModel = mongoose.model<IEnvChange>('EnvChange', envChangeSchema);

// ============================================================================
// ServerScan
// ============================================================================

export interface IServerScan {
  _id: string;
  scanType: 'pm2' | 'filesystem';
  scannedAt: number;
  results: any;
  scannedByTelegramId: number;
  ttlExpiresAt?: number;
}

const serverScanSchema = new Schema<IServerScan>({
  _id: { type: String, required: true },
  scanType: { type: String, enum: ['pm2', 'filesystem'], required: true },
  scannedAt: { type: Number, required: true },
  results: { type: Schema.Types.Mixed, required: true },
  scannedByTelegramId: { type: Number, required: true },
  ttlExpiresAt: Number,
}, { _id: false, collection: 'server_scans' });

serverScanSchema.index({ ttlExpiresAt: 1 });

export const ServerScanModel = mongoose.model<IServerScan>('ServerScan', serverScanSchema);

// ============================================================================
// MigrationJob
// ============================================================================

export interface IMigrationJob {
  _id: string;
  sourceType: 'api' | 'ssh';
  targetBotId: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  currentStep?: string;
  errorMessage?: string;
  config: any;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

const migrationJobSchema = new Schema<IMigrationJob>({
  _id: { type: String, required: true },
  sourceType: { type: String, enum: ['api', 'ssh'], required: true },
  targetBotId: { type: String, required: true },
  status: { type: String, enum: ['pending', 'running', 'completed', 'failed'], default: 'pending' },
  currentStep: String,
  errorMessage: String,
  config: { type: Schema.Types.Mixed, required: true },
  createdAt: { type: Number, required: true },
  updatedAt: { type: Number, required: true },
  completedAt: Number,
}, { _id: false, collection: 'migration_jobs' });

migrationJobSchema.index({ targetBotId: 1 });
migrationJobSchema.index({ status: 1 });

export const MigrationJobModel = mongoose.model<IMigrationJob>('MigrationJob', migrationJobSchema);

// ============================================================================
// AuditLog
// ============================================================================

export interface IAuditLog {
  _id: string;
  event: string;
  data?: any;
  userTelegramId?: number;
  resourceType?: string;
  resourceId?: string;
  ipAddress?: string;
  severity: 'info' | 'warning' | 'critical';
  createdAt: number;
}

const auditLogSchema = new Schema<IAuditLog>({
  _id: { type: String, required: true },
  event: { type: String, required: true },
  data: Schema.Types.Mixed,
  userTelegramId: Number,
  resourceType: String,
  resourceId: String,
  ipAddress: String,
  severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'info' },
  createdAt: { type: Number, required: true },
}, { _id: false, collection: 'audit_log' });

auditLogSchema.index({ event: 1 });
auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ userTelegramId: 1 });
auditLogSchema.index({ resourceType: 1, resourceId: 1 });
auditLogSchema.index({ severity: 1 });

export const AuditLogModel = mongoose.model<IAuditLog>('AuditLog', auditLogSchema);
