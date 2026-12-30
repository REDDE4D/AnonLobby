// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Mongoose Models for Dashboard
 * Defines schemas for all collections (migrated from SQLite)
 */

import mongoose, { Schema } from 'mongoose';

// ============================================================================
// Bot
// ============================================================================

export interface ICrosspostSettings {
  enabled: boolean;
  timeWindowSeconds: number;
  action: 'block_and_ban' | 'block_only' | 'alert_only';
  failMode: 'open' | 'closed';
  checkedTypes: string[];
}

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
  // Crosspost prevention
  crosspostSettings?: ICrosspostSettings;
  // Deactivation
  deactivated: boolean;
  deactivatedAt?: number;
  deactivatedBy?: number;
}

const crosspostSettingsSchema = new Schema<ICrosspostSettings>({
  enabled: { type: Boolean, default: false },
  timeWindowSeconds: { type: Number, default: 300 },
  action: { type: String, enum: ['block_and_ban', 'block_only', 'alert_only'], default: 'block_and_ban' },
  failMode: { type: String, enum: ['open', 'closed'], default: 'open' },
  checkedTypes: { type: [String], default: ['photo', 'video', 'document', 'animation'] },
}, { _id: false });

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
  crosspostSettings: { type: crosspostSettingsSchema, default: undefined },
  deactivated: { type: Boolean, default: false },
  deactivatedAt: Number,
  deactivatedBy: Number,
}, { _id: false, collection: 'bots' });

botSchema.index({ status: 1 });
botSchema.index({ createdAt: -1 });

export const BotModel = mongoose.model<IBot>('Bot', botSchema);

// ============================================================================
// DashboardAdmin (replaces old AdminModel)
// ============================================================================

export interface IBotPermission {
  botId: string;
  permissions: string[];
  grantedAt: number;
  grantedBy: number;
}

export interface IDashboardAdmin {
  _id: number; // telegram_id
  username: string;
  displayName: string;
  passwordHash: string;
  isSuperAdmin: boolean;
  isActive: boolean;
  registeredAt: number;
  registeredBy?: number;
  lastLoginAt?: number;
  botPermissions: IBotPermission[];
}

const botPermissionSchema = new Schema<IBotPermission>({
  botId: { type: String, required: true },
  permissions: { type: [String], default: [] },
  grantedAt: { type: Number, required: true },
  grantedBy: { type: Number, required: true },
}, { _id: false });

const dashboardAdminSchema = new Schema<IDashboardAdmin>({
  _id: { type: Number, required: true },
  username: { type: String, required: true },
  displayName: { type: String, required: true },
  passwordHash: { type: String, default: '' },
  isSuperAdmin: { type: Boolean, default: false },
  isActive: { type: Boolean, default: true },
  registeredAt: { type: Number, required: true },
  registeredBy: Number,
  lastLoginAt: Number,
  botPermissions: { type: [botPermissionSchema], default: [] },
}, { _id: false, collection: 'dashboard_admins' });

dashboardAdminSchema.index({ username: 1 }, { unique: true, sparse: true });
dashboardAdminSchema.index({ isActive: 1 });

export const DashboardAdminModel = mongoose.model<IDashboardAdmin>('DashboardAdmin', dashboardAdminSchema);

// Legacy AdminModel (kept for backward compat during migration)
export interface IAdmin {
  _id: number;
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
// OTP (short-lived verification codes)
// ============================================================================

export interface IOtp {
  _id: string;
  telegramId: number;
  codeHash: string;
  botId: string;
  purpose: 'registration' | 'login';
  expiresAt: number;
  attempts: number;
  usedAt?: number;
}

const otpSchema = new Schema<IOtp>({
  _id: { type: String, required: true },
  telegramId: { type: Number, required: true },
  codeHash: { type: String, required: true },
  botId: { type: String, required: true },
  purpose: { type: String, enum: ['registration', 'login'], required: true },
  expiresAt: { type: Number, required: true },
  attempts: { type: Number, default: 0 },
  usedAt: Number,
}, { _id: false, collection: 'otps' });

otpSchema.index({ telegramId: 1, purpose: 1 });
otpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const OtpModel = mongoose.model<IOtp>('Otp', otpSchema);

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
  webauthnEnabled: boolean;
  recoveryCodesHash?: string;
  createdAt: number;
  updatedAt: number;
}

const adminMfaSchema = new Schema<IAdminMfa>({
  _id: { type: Number, required: true },
  totpSecretEncrypted: String,
  totpEnabled: { type: Boolean, default: false },
  webauthnEnabled: { type: Boolean, default: false },
  recoveryCodesHash: String,
  createdAt: { type: Number, required: true },
  updatedAt: { type: Number, required: true },
}, { _id: false, collection: 'admin_mfa' });

export const AdminMfaModel = mongoose.model<IAdminMfa>('AdminMfa', adminMfaSchema);

// ============================================================================
// WebAuthn Credential
// ============================================================================

export interface IWebAuthnCredential {
  _id: string; // credential ID (base64url encoded)
  telegramId: number;
  publicKey: string; // base64url encoded public key
  counter: number; // signature counter for clone detection
  deviceType: string; // 'singleDevice' | 'multiDevice'
  backedUp: boolean; // whether credential is backed up (synced passkey)
  transports?: string[]; // ['usb', 'ble', 'nfc', 'internal', 'hybrid']
  friendlyName: string; // user-given name like "MacBook Touch ID"
  createdAt: number;
  lastUsedAt?: number;
}

const webAuthnCredentialSchema = new Schema<IWebAuthnCredential>({
  _id: { type: String, required: true },
  telegramId: { type: Number, required: true },
  publicKey: { type: String, required: true },
  counter: { type: Number, required: true, default: 0 },
  deviceType: { type: String, required: true },
  backedUp: { type: Boolean, default: false },
  transports: { type: [String], default: [] },
  friendlyName: { type: String, required: true },
  createdAt: { type: Number, required: true },
  lastUsedAt: Number,
}, { _id: false, collection: 'webauthn_credentials' });

webAuthnCredentialSchema.index({ telegramId: 1 });

export const WebAuthnCredentialModel = mongoose.model<IWebAuthnCredential>('WebAuthnCredential', webAuthnCredentialSchema);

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

// ============================================================================
// MediaRegistryEntry (crosspost prevention - ephemeral media tracking)
// ============================================================================

export interface IMediaRegistryEntry {
  file_unique_id: string;
  bot_id: string;
  sender_telegram_id: number;
  message_type: string;
  reported_at: Date;
}

const mediaRegistryEntrySchema = new Schema<IMediaRegistryEntry>({
  file_unique_id: { type: String, required: true },
  bot_id: { type: String, required: true },
  sender_telegram_id: { type: Number, required: true },
  message_type: { type: String, required: true },
  reported_at: { type: Date, required: true },
}, { _id: true, collection: 'media_registry' });

mediaRegistryEntrySchema.index({ file_unique_id: 1, bot_id: 1 }, { unique: true });
mediaRegistryEntrySchema.index({ reported_at: 1 }, { expireAfterSeconds: 3600 });
mediaRegistryEntrySchema.index({ file_unique_id: 1 });

export const MediaRegistryEntryModel = mongoose.model<IMediaRegistryEntry>('MediaRegistryEntry', mediaRegistryEntrySchema);

// ============================================================================
// CrosspostEvent (crosspost prevention - audit log)
// ============================================================================

export interface ICrosspostEvent {
  _id: string;
  file_unique_id: string;
  detected_at: Date;
  bots_involved: Array<{
    bot_id: string;
    bot_name: string;
    sender_telegram_id: number;
  }>;
  action_taken: 'block_and_ban' | 'block_only' | 'alert_only';
  enforcement_results: Array<{
    bot_id: string;
    media_blocked: boolean;
    user_banned: boolean;
    error?: string;
  }>;
}

const botsInvolvedSchema = new Schema({
  bot_id: { type: String, required: true },
  bot_name: { type: String, required: true },
  sender_telegram_id: { type: Number, required: true },
}, { _id: false });

const enforcementResultSchema = new Schema({
  bot_id: { type: String, required: true },
  media_blocked: { type: Boolean, required: true },
  user_banned: { type: Boolean, required: true },
  error: String,
}, { _id: false });

const crosspostEventSchema = new Schema<ICrosspostEvent>({
  _id: { type: String, required: true },
  file_unique_id: { type: String, required: true },
  detected_at: { type: Date, required: true },
  bots_involved: { type: [botsInvolvedSchema], default: [] },
  action_taken: { type: String, enum: ['block_and_ban', 'block_only', 'alert_only'], required: true },
  enforcement_results: { type: [enforcementResultSchema], default: [] },
}, { _id: false, collection: 'crosspost_events' });

crosspostEventSchema.index({ file_unique_id: 1 });
crosspostEventSchema.index({ detected_at: -1 });
crosspostEventSchema.index({ 'bots_involved.bot_id': 1 });

export const CrosspostEventModel = mongoose.model<ICrosspostEvent>('CrosspostEvent', crosspostEventSchema);

// ============================================================================
// FederationGroup (lobby federation - links multiple bots as one logical lobby)
// ============================================================================

export interface IFederationSettings {
  autoSyncBans: boolean;
  globalAliases: boolean;
  autoBalance: boolean;
  sharedAdminGroup: boolean;
}

export interface IFederationGroup {
  _id: string;
  name: string;
  botIds: string[];
  adminGroupChatId?: string;
  settings: IFederationSettings;
  createdAt: number;
  updatedAt: number;
}

const federationSettingsSchema = new Schema<IFederationSettings>({
  autoSyncBans: { type: Boolean, default: true },
  globalAliases: { type: Boolean, default: true },
  autoBalance: { type: Boolean, default: true },
  sharedAdminGroup: { type: Boolean, default: false },
}, { _id: false });

const federationGroupSchema = new Schema<IFederationGroup>({
  _id: { type: String, required: true },
  name: { type: String, required: true },
  botIds: { type: [String], default: [] },
  adminGroupChatId: String,
  settings: { type: federationSettingsSchema, default: () => ({}) },
  createdAt: { type: Number, required: true },
  updatedAt: { type: Number, required: true },
}, { _id: false, collection: 'federation_groups' });

federationGroupSchema.index({ botIds: 1 });
federationGroupSchema.index({ createdAt: -1 });

export const FederationGroupModel = mongoose.model<IFederationGroup>('FederationGroup', federationGroupSchema);

// ============================================================================
// FederationUserAssignment (tracks which bot a user is assigned to)
// ============================================================================

export interface IFederationUserAssignment {
  telegramId: number;
  federationId: string;
  assignedBotId: string;
  assignedAt: number;
  transferredFrom?: string;
  transferredAt?: number;
}

const federationUserAssignmentSchema = new Schema<IFederationUserAssignment>({
  telegramId: { type: Number, required: true },
  federationId: { type: String, required: true },
  assignedBotId: { type: String, required: true },
  assignedAt: { type: Number, required: true },
  transferredFrom: String,
  transferredAt: Number,
}, { collection: 'federation_user_assignments' });

federationUserAssignmentSchema.index({ telegramId: 1, federationId: 1 }, { unique: true });
federationUserAssignmentSchema.index({ federationId: 1, assignedBotId: 1 });

export const FederationUserAssignmentModel = mongoose.model<IFederationUserAssignment>('FederationUserAssignment', federationUserAssignmentSchema);

// ============================================================================
// PendingBanSync (retry failed ban syncs on next health check)
// ============================================================================

export interface IPendingBanSync {
  _id: string;
  federationId: string;
  targetBotId: string;
  telegramId: number;
  reason?: string;
  bannedBy?: string;
  createdAt: number;
  retryCount: number;
}

const pendingBanSyncSchema = new Schema<IPendingBanSync>({
  _id: { type: String, required: true },
  federationId: { type: String, required: true },
  targetBotId: { type: String, required: true },
  telegramId: { type: Number, required: true },
  reason: String,
  bannedBy: String,
  createdAt: { type: Number, required: true },
  retryCount: { type: Number, default: 0 },
}, { _id: false, collection: 'pending_ban_syncs' });

pendingBanSyncSchema.index({ federationId: 1 });
pendingBanSyncSchema.index({ targetBotId: 1 });

export const PendingBanSyncModel = mongoose.model<IPendingBanSync>('PendingBanSync', pendingBanSyncSchema);

// ============================================================================
// TelegramApiCredentials (singleton — global Telegram API id/hash for Telethon)
// ============================================================================

export interface ITelegramApiCredentials {
  _id: string; // 'global'
  apiId: number;
  apiHashEncrypted: string;
  updatedAt: number; // ms
  updatedByTelegramId: number;
}

const telegramApiCredentialsSchema = new Schema<ITelegramApiCredentials>({
  _id: { type: String, required: true },
  apiId: { type: Number, required: true },
  apiHashEncrypted: { type: String, required: true },
  updatedAt: { type: Number, required: true },
  updatedByTelegramId: { type: Number, required: true },
}, { _id: false, collection: 'telegram_api_credentials' });

export const TelegramApiCredentialsModel = mongoose.model<ITelegramApiCredentials>(
  'TelegramApiCredentials',
  telegramApiCredentialsSchema,
);

// ============================================================================
// TelegramAccount (saved Telethon user-account session — used to drive @BotFather)
// ============================================================================

export type TelegramAccountStatus = 'active' | 'frozen' | 'logged_out' | 'error';

export interface ITelegramAccount {
  _id: string; // uuid
  label: string;
  phoneNumber: string;
  telegramUserId: number;
  apiId: number;
  apiHashEncrypted: string;
  sessionEncrypted: string;
  status: TelegramAccountStatus;
  statusMessage?: string;
  botsCreatedCount: number;
  botCap: number; // Telegram limit (~20 bots per user)
  createdByTelegramId: number;
  createdAt: number; // ms
  updatedAt: number; // ms
  lastUsedAt?: number; // ms
}

const telegramAccountSchema = new Schema<ITelegramAccount>({
  _id: { type: String, required: true },
  label: { type: String, required: true },
  phoneNumber: { type: String, required: true },
  telegramUserId: { type: Number, required: true },
  apiId: { type: Number, required: true },
  apiHashEncrypted: { type: String, required: true },
  sessionEncrypted: { type: String, required: true },
  status: {
    type: String,
    enum: ['active', 'frozen', 'logged_out', 'error'],
    default: 'active',
  },
  statusMessage: String,
  botsCreatedCount: { type: Number, default: 0 },
  botCap: { type: Number, default: 20 },
  createdByTelegramId: { type: Number, required: true },
  createdAt: { type: Number, required: true },
  updatedAt: { type: Number, required: true },
  lastUsedAt: Number,
}, { _id: false, collection: 'telegram_accounts' });

telegramAccountSchema.index({ status: 1 });
telegramAccountSchema.index({ telegramUserId: 1 }, { unique: true });

export const TelegramAccountModel = mongoose.model<ITelegramAccount>(
  'TelegramAccount',
  telegramAccountSchema,
);

// ============================================================================
// BotCreationRequest (audit trail of BotFather automations)
// ============================================================================

export interface IBotCommandSpec {
  command: string;
  description: string;
}

export interface IBotCreationRequest {
  _id: string;
  provisioningJobId?: string;
  telegramAccountId: string;
  requestedBotName: string;
  requestedBotUsername: string;
  commands: IBotCommandSpec[];
  lobbyConfig?: any;
  outcome: 'pending' | 'succeeded' | 'failed';
  errorMessage?: string;
  resultingBotId?: string;
  resultingBotToken?: string; // encrypted
  createdByTelegramId: number;
  createdAt: number; // ms
}

const botCommandSpecSchema = new Schema<IBotCommandSpec>({
  command: { type: String, required: true },
  description: { type: String, required: true },
}, { _id: false });

const botCreationRequestSchema = new Schema<IBotCreationRequest>({
  _id: { type: String, required: true },
  provisioningJobId: String,
  telegramAccountId: { type: String, required: true },
  requestedBotName: { type: String, required: true },
  requestedBotUsername: { type: String, required: true },
  commands: { type: [botCommandSpecSchema], default: [] },
  lobbyConfig: Schema.Types.Mixed,
  outcome: {
    type: String,
    enum: ['pending', 'succeeded', 'failed'],
    default: 'pending',
  },
  errorMessage: String,
  resultingBotId: String,
  resultingBotToken: String,
  createdByTelegramId: { type: Number, required: true },
  createdAt: { type: Number, required: true },
}, { _id: false, collection: 'bot_creation_requests' });

botCreationRequestSchema.index({ telegramAccountId: 1 });
botCreationRequestSchema.index({ createdAt: -1 });
// Uniqueness should only apply when provisioningJobId is actually set —
// replace-token / standalone newbot calls insert without one. A non-sparse
// unique index treats every missing value as null and trips on the second
// insert; partialFilterExpression scopes the constraint to populated values.
botCreationRequestSchema.index(
  { provisioningJobId: 1 },
  {
    unique: true,
    partialFilterExpression: { provisioningJobId: { $type: 'string' } },
  },
);

export const BotCreationRequestModel = mongoose.model<IBotCreationRequest>(
  'BotCreationRequest',
  botCreationRequestSchema,
);

// ============================================================================
// BotProfile (reusable preset of bot settings — applied via @BotFather/Bot API)
// ============================================================================

export type BotPrivacyMode = 'on' | 'off' | 'unset';
export type BotJoinGroupsMode = 'enable' | 'disable' | 'unset';
export type BotInlineMode = 'enable' | 'disable' | 'unset';

export interface IBotProfile {
  _id: string;
  label: string;                    // operator-facing template name
  name?: string;                    // displayed bot name (max 64)
  description?: string;             // long description (max 512)
  aboutText?: string;               // short bio (max 120)
  commands: IBotCommandSpec[];
  privacy: BotPrivacyMode;
  joinGroups: BotJoinGroupsMode;
  inline: BotInlineMode;
  inlinePlaceholder?: string;
  // Profile picture stored on disk; path is relative to TDATA_UPLOAD_DIR's parent
  // (config.tdataUploadDir lives under data/, so we share data/ for both).
  profilePicturePath?: string;
  profilePictureUploadedAt?: number;
  // Auto-incrementing username support. Pattern must contain exactly one '*'
  // which is replaced by usernameNextNumber when the wizard suggests a name
  // (e.g. "anonlobbyV*Bot" + 5 → "anonlobbyV5Bot").
  usernamePattern?: string;
  usernameNextNumber?: number;
  createdAt: number;
  updatedAt: number;
  createdByTelegramId: number;
}

const botProfileSchema = new Schema<IBotProfile>({
  _id: { type: String, required: true },
  label: { type: String, required: true },
  name: String,
  description: String,
  aboutText: String,
  commands: { type: [botCommandSpecSchema], default: [] },
  privacy: { type: String, enum: ['on', 'off', 'unset'], default: 'unset' },
  joinGroups: { type: String, enum: ['enable', 'disable', 'unset'], default: 'unset' },
  inline: { type: String, enum: ['enable', 'disable', 'unset'], default: 'unset' },
  inlinePlaceholder: String,
  profilePicturePath: String,
  profilePictureUploadedAt: Number,
  usernamePattern: String,
  usernameNextNumber: Number,
  createdAt: { type: Number, required: true },
  updatedAt: { type: Number, required: true },
  createdByTelegramId: { type: Number, required: true },
}, { _id: false, collection: 'bot_profiles' });

botProfileSchema.index({ label: 1 });
botProfileSchema.index({ createdAt: -1 });

export const BotProfileModel = mongoose.model<IBotProfile>('BotProfile', botProfileSchema);

// ============================================================================
// DisputeMaterialization (big-file dispute preview media tracking)
// ============================================================================

export interface IDisputeMaterializationSide {
  side: 'previous' | 'new';
  botDmMessageId: number;
  tempPath: string;
  contentType: string;
  size: number;
}

export interface IDisputeMaterialization {
  _id: string;        // `${botId}:${disputeId}`
  botId: string;
  disputeId: number;
  accountId: string;
  botUserId: number;
  botUsername: string; // bot @username — used to resolve the peer for delete
  sides: IDisputeMaterializationSide[];
  createdAt: number;  // ms epoch
}

const disputeMaterializationSideSchema = new Schema<IDisputeMaterializationSide>({
  side: { type: String, enum: ['previous', 'new'], required: true },
  botDmMessageId: { type: Number, required: true },
  tempPath: { type: String, required: true },
  contentType: { type: String, required: true },
  size: { type: Number, required: true },
}, { _id: false });

const disputeMaterializationSchema = new Schema<IDisputeMaterialization>({
  _id: { type: String, required: true },
  botId: { type: String, required: true },
  disputeId: { type: Number, required: true },
  accountId: { type: String, required: true },
  botUserId: { type: Number, required: true },
  botUsername: { type: String, required: true },
  sides: { type: [disputeMaterializationSideSchema], default: [] },
  createdAt: { type: Number, required: true },
}, { _id: false, collection: 'dispute_materializations' });

disputeMaterializationSchema.index({ createdAt: 1 });

export const DisputeMaterializationModel = mongoose.model<IDisputeMaterialization>(
  'DisputeMaterialization',
  disputeMaterializationSchema,
);

// ============================ DashboardSettings ============================
// Global singleton (_id: 'global') for dashboard-wide settings that don't
// belong to any one bot or account.
export interface IDashboardSettings {
  _id: string; // 'global'
  /** Telegram account (telegram_accounts._id) to use for dispute media previews.
   *  Null/absent => auto-pick the first active account. */
  disputePreviewAccountId?: string | null;
  updatedAt: number; // ms
  updatedByTelegramId?: number;
}

const dashboardSettingsSchema = new Schema<IDashboardSettings>({
  _id: { type: String, required: true },
  disputePreviewAccountId: { type: String, default: null },
  updatedAt: { type: Number, required: true },
  updatedByTelegramId: { type: Number },
}, { _id: false, collection: 'dashboard_settings' });

export const DashboardSettingsModel = mongoose.model<IDashboardSettings>(
  'DashboardSettings',
  dashboardSettingsSchema,
);
