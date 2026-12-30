// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * SQLite to MongoDB Migration Script
 *
 * Migrates all dashboard data from the old SQLite database to MongoDB.
 * Run with: npx tsx dashboard/scripts/migrate-sqlite-to-mongo.ts
 *
 * Prerequisites:
 *   - MongoDB running at the URI specified in DASHBOARD_MONGO_URI
 *   - Old SQLite database file exists at DASHBOARD_DB_PATH (or default location)
 *   - better-sqlite3 installed as a devDependency
 */

import Database from "better-sqlite3";
import mongoose from "mongoose";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configuration
const SQLITE_PATH =
  process.env.DASHBOARD_DB_PATH || path.join(__dirname, "../data/dashboard.db");
const user = "root";
const pass = encodeURIComponent("Seppel1995-.");
const host = "localhost:27017";
const dbName = "anonlobby-dashboard";

const MONGO_URI =
  process.env.DASHBOARD_MONGO_URI ||
  `mongodb://${user}:${pass}@${host}/${dbName}?authSource=admin`;

// ============================================================================
// Mongoose Schemas (inline to keep script self-contained)
// ============================================================================

const { Schema } = mongoose;

const BotSchema = new Schema(
  {
    _id: String,
    name: { type: String, required: true },
    apiUrl: { type: String, required: true },
    apiKey: { type: String, required: true },
    apiKeyEncrypted: { type: Boolean, default: false },
    apiKeyRotatedAt: Number,
    telegramBotUsername: String,
    lobbyName: String,
    status: { type: String, default: "unknown" },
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
    importSource: String,
    importedFromBotId: String,
    importedAt: Number,
  },
  { _id: false, collection: "bots" },
);

const AdminSchema = new Schema(
  {
    _id: Number,
    name: String,
    username: String,
    addedAt: Number,
    addedBy: Number,
  },
  { _id: false, collection: "admins" },
);

const InviteKeySchema = new Schema(
  {
    _id: String,
    createdAt: Number,
    createdBy: Number,
    usedAt: Number,
    usedByBotId: String,
    expiresAt: Number,
  },
  { _id: false, collection: "invite_keys" },
);

const AdminMfaSchema = new Schema(
  {
    _id: Number,
    totpSecretEncrypted: String,
    totpEnabled: { type: Boolean, default: false },
    recoveryCodesHash: String,
    createdAt: Number,
    updatedAt: Number,
  },
  { _id: false, collection: "admin_mfa" },
);

const SessionSchema = new Schema(
  {
    _id: String,
    telegramId: { type: Number, required: true },
    tokenHash: { type: String, required: true },
    ipAddress: String,
    userAgent: String,
    deviceName: String,
    createdAt: Number,
    lastActiveAt: Number,
    expiresAt: { type: Number, required: true },
    revokedAt: Number,
  },
  { _id: false, collection: "sessions" },
);

const NotificationSchema = new Schema(
  {
    _id: String,
    telegramId: { type: Number, required: true },
    botId: String,
    eventType: { type: String, required: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    source: { type: String, default: "system" },
    eventData: Schema.Types.Mixed,
    isRead: { type: Boolean, default: false },
    createdAt: Number,
    readAt: Number,
  },
  { _id: false, collection: "notifications" },
);

const ProvisioningJobSchema = new Schema(
  {
    _id: String,
    botId: String,
    status: { type: String, default: "pending" },
    currentStep: { type: Number, default: 0 },
    totalSteps: { type: Number, default: 11 },
    currentStepName: String,
    errorMessage: String,
    completedSteps: [Schema.Types.Mixed],
    config: { type: Schema.Types.Mixed, required: true },
    createdAt: Number,
    updatedAt: Number,
    completedAt: Number,
  },
  { _id: false, collection: "provisioning_jobs" },
);

const EnvChangeSchema = new Schema(
  {
    _id: String,
    botId: { type: String, required: true },
    changedByTelegramId: { type: Number, required: true },
    changes: { type: Schema.Types.Mixed, required: true },
    hotReloadableCount: { type: Number, default: 0 },
    restartRequiredCount: { type: Number, default: 0 },
    restartPerformed: { type: Boolean, default: false },
    createdAt: Number,
  },
  { _id: false, collection: "env_changes" },
);

const ServerScanSchema = new Schema(
  {
    _id: String,
    scanType: { type: String, required: true },
    scannedAt: Number,
    results: { type: Schema.Types.Mixed, required: true },
    scannedByTelegramId: { type: Number, required: true },
    ttlExpiresAt: Number,
  },
  { _id: false, collection: "server_scans" },
);

const MigrationJobSchema = new Schema(
  {
    _id: String,
    sourceType: { type: String, required: true },
    targetBotId: { type: String, required: true },
    status: { type: String, default: "pending" },
    currentStep: String,
    errorMessage: String,
    config: { type: Schema.Types.Mixed, required: true },
    createdAt: Number,
    updatedAt: Number,
    completedAt: Number,
  },
  { _id: false, collection: "migration_jobs" },
);

const AuditLogSchema = new Schema(
  {
    _id: String,
    event: { type: String, required: true },
    data: Schema.Types.Mixed,
    userTelegramId: Number,
    resourceType: String,
    resourceId: String,
    ipAddress: String,
    severity: { type: String, default: "info" },
    createdAt: Number,
  },
  { _id: false, collection: "audit_log" },
);

// ============================================================================
// Helper: safely parse JSON
// ============================================================================
function safeParseJson(value: any): any {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

// ============================================================================
// Migration Functions
// ============================================================================

async function migrateBots(db: Database.Database) {
  const Model = mongoose.model("Bot", BotSchema);
  const rows = db.prepare("SELECT * FROM bots").all() as any[];
  if (rows.length === 0) {
    console.log("  bots: 0 rows (empty)");
    return 0;
  }

  const docs = rows.map((r) => ({
    _id: r.id,
    name: r.name,
    apiUrl: r.api_url,
    apiKey: r.api_key,
    apiKeyEncrypted: r.api_key_encrypted === 1,
    apiKeyRotatedAt: r.api_key_rotated_at || undefined,
    telegramBotUsername: r.telegram_bot_username || undefined,
    lobbyName: r.lobby_name || undefined,
    status: r.status || "unknown",
    lastHealthCheck: r.last_health_check || undefined,
    version: r.version || undefined,
    createdAt: r.created_at,
    createdBy: r.created_by || undefined,
    updatedAt: r.updated_at,
    managed: r.managed === 1,
    installDir: r.install_dir || undefined,
    pm2BotName: r.pm2_bot_name || undefined,
    pm2WorkerName: r.pm2_worker_name || undefined,
    pgDatabase: r.pg_database || undefined,
    pgUser: r.pg_user || undefined,
    pgPasswordEncrypted: r.pg_password_encrypted || undefined,
    botTokenEncrypted: r.bot_token_encrypted || undefined,
    envConfig: r.env_config || undefined,
    healthCheckPort: r.health_check_port || undefined,
    provisionedAt: r.provisioned_at || undefined,
    importSource: r.import_source || undefined,
    importedFromBotId: r.imported_from_bot_id || undefined,
    importedAt: r.imported_at || undefined,
  }));

  await Model.insertMany(docs);
  console.log(`  bots: ${docs.length} rows migrated`);
  return docs.length;
}

async function migrateAdmins(db: Database.Database) {
  const Model = mongoose.model("Admin", AdminSchema);
  const rows = db.prepare("SELECT * FROM admins").all() as any[];
  if (rows.length === 0) {
    console.log("  admins: 0 rows (empty)");
    return 0;
  }

  const docs = rows.map((r) => ({
    _id: r.telegram_id,
    name: r.name || undefined,
    username: r.username || undefined,
    addedAt: r.added_at,
    addedBy: r.added_by || undefined,
  }));

  await Model.insertMany(docs);
  console.log(`  admins: ${docs.length} rows migrated`);
  return docs.length;
}

async function migrateInviteKeys(db: Database.Database) {
  const Model = mongoose.model("InviteKey", InviteKeySchema);
  const rows = db.prepare("SELECT * FROM invite_keys").all() as any[];
  if (rows.length === 0) {
    console.log("  invite_keys: 0 rows (empty)");
    return 0;
  }

  const docs = rows.map((r) => ({
    _id: r.key,
    createdAt: r.created_at,
    createdBy: r.created_by || undefined,
    usedAt: r.used_at || undefined,
    usedByBotId: r.used_by_bot_id || undefined,
    expiresAt: r.expires_at,
  }));

  await Model.insertMany(docs);
  console.log(`  invite_keys: ${docs.length} rows migrated`);
  return docs.length;
}

async function migrateAdminMfa(db: Database.Database) {
  const Model = mongoose.model("AdminMfa", AdminMfaSchema);
  const rows = db.prepare("SELECT * FROM admin_mfa").all() as any[];
  if (rows.length === 0) {
    console.log("  admin_mfa: 0 rows (empty)");
    return 0;
  }

  const docs = rows.map((r) => ({
    _id: r.telegram_id,
    totpSecretEncrypted: r.totp_secret_encrypted || undefined,
    totpEnabled: r.totp_enabled === 1,
    recoveryCodesHash: r.recovery_codes_hash || undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  await Model.insertMany(docs);
  console.log(`  admin_mfa: ${docs.length} rows migrated`);
  return docs.length;
}

async function migrateSessions(db: Database.Database) {
  const Model = mongoose.model("Session", SessionSchema);
  const rows = db.prepare("SELECT * FROM sessions").all() as any[];
  if (rows.length === 0) {
    console.log("  sessions: 0 rows (empty)");
    return 0;
  }

  const docs = rows.map((r) => ({
    _id: r.id,
    telegramId: r.telegram_id,
    tokenHash: r.token_hash,
    ipAddress: r.ip_address || undefined,
    userAgent: r.user_agent || undefined,
    deviceName: r.device_name || undefined,
    createdAt: r.created_at,
    lastActiveAt: r.last_active_at,
    expiresAt: r.expires_at,
    revokedAt: r.revoked_at || undefined,
  }));

  await Model.insertMany(docs);
  console.log(`  sessions: ${docs.length} rows migrated`);
  return docs.length;
}

async function migrateNotifications(db: Database.Database) {
  const Model = mongoose.model("Notification", NotificationSchema);
  const rows = db.prepare("SELECT * FROM notifications").all() as any[];
  if (rows.length === 0) {
    console.log("  notifications: 0 rows (empty)");
    return 0;
  }

  const docs = rows.map((r) => ({
    _id: r.id,
    telegramId: r.telegram_id,
    botId: r.bot_id || undefined,
    eventType: r.event_type,
    title: r.title,
    message: r.message,
    source: r.source || "system",
    eventData: safeParseJson(r.event_data),
    isRead: r.is_read === 1,
    createdAt: r.created_at,
    readAt: r.read_at || undefined,
  }));

  await Model.insertMany(docs);
  console.log(`  notifications: ${docs.length} rows migrated`);
  return docs.length;
}

async function migrateProvisioningJobs(db: Database.Database) {
  const Model = mongoose.model("ProvisioningJob", ProvisioningJobSchema);
  const rows = db.prepare("SELECT * FROM provisioning_jobs").all() as any[];
  if (rows.length === 0) {
    console.log("  provisioning_jobs: 0 rows (empty)");
    return 0;
  }

  const docs = rows.map((r) => ({
    _id: r.id,
    botId: r.bot_id || undefined,
    status: r.status || "pending",
    currentStep: r.current_step || 0,
    totalSteps: r.total_steps || 11,
    currentStepName: r.current_step_name || undefined,
    errorMessage: r.error_message || undefined,
    completedSteps: safeParseJson(r.completed_steps) || [],
    config: safeParseJson(r.config) || {},
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    completedAt: r.completed_at || undefined,
  }));

  await Model.insertMany(docs);
  console.log(`  provisioning_jobs: ${docs.length} rows migrated`);
  return docs.length;
}

async function migrateEnvChanges(db: Database.Database) {
  const Model = mongoose.model("EnvChange", EnvChangeSchema);
  const rows = db.prepare("SELECT * FROM env_changes").all() as any[];
  if (rows.length === 0) {
    console.log("  env_changes: 0 rows (empty)");
    return 0;
  }

  const docs = rows.map((r) => ({
    _id: r.id,
    botId: r.bot_id,
    changedByTelegramId: r.changed_by_telegram_id,
    changes: safeParseJson(r.changes) || {},
    hotReloadableCount: r.hot_reloadable_count || 0,
    restartRequiredCount: r.restart_required_count || 0,
    restartPerformed: r.restart_performed === 1,
    createdAt: r.created_at,
  }));

  await Model.insertMany(docs);
  console.log(`  env_changes: ${docs.length} rows migrated`);
  return docs.length;
}

async function migrateServerScans(db: Database.Database) {
  const Model = mongoose.model("ServerScan", ServerScanSchema);
  const rows = db.prepare("SELECT * FROM server_scans").all() as any[];
  if (rows.length === 0) {
    console.log("  server_scans: 0 rows (empty)");
    return 0;
  }

  const docs = rows.map((r) => ({
    _id: r.id,
    scanType: r.scan_type,
    scannedAt: r.scanned_at,
    results: safeParseJson(r.results) || [],
    scannedByTelegramId: r.scanned_by_telegram_id,
    ttlExpiresAt: r.ttl_expires_at || undefined,
  }));

  await Model.insertMany(docs);
  console.log(`  server_scans: ${docs.length} rows migrated`);
  return docs.length;
}

async function migrateMigrationJobs(db: Database.Database) {
  const Model = mongoose.model("MigrationJob", MigrationJobSchema);
  const rows = db.prepare("SELECT * FROM migration_jobs").all() as any[];
  if (rows.length === 0) {
    console.log("  migration_jobs: 0 rows (empty)");
    return 0;
  }

  const docs = rows.map((r) => ({
    _id: r.id,
    sourceType: r.source_type,
    targetBotId: r.target_bot_id,
    status: r.status || "pending",
    currentStep: r.current_step || undefined,
    errorMessage: r.error_message || undefined,
    config: safeParseJson(r.config) || {},
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    completedAt: r.completed_at || undefined,
  }));

  await Model.insertMany(docs);
  console.log(`  migration_jobs: ${docs.length} rows migrated`);
  return docs.length;
}

async function migrateAuditLog(db: Database.Database) {
  const Model = mongoose.model("AuditLog", AuditLogSchema);
  const rows = db.prepare("SELECT * FROM audit_log").all() as any[];
  if (rows.length === 0) {
    console.log("  audit_log: 0 rows (empty)");
    return 0;
  }

  const docs = rows.map((r) => ({
    _id: r.id,
    event: r.event,
    data: safeParseJson(r.data),
    userTelegramId: r.user_telegram_id || undefined,
    resourceType: r.resource_type || undefined,
    resourceId: r.resource_id || undefined,
    ipAddress: r.ip_address || undefined,
    severity: r.severity || "info",
    createdAt: r.created_at,
  }));

  // Insert in batches of 1000 for large audit logs
  const batchSize = 1000;
  for (let i = 0; i < docs.length; i += batchSize) {
    const batch = docs.slice(i, i + batchSize);
    await Model.insertMany(batch);
  }
  console.log(`  audit_log: ${docs.length} rows migrated`);
  return docs.length;
}

// ============================================================================
// Main
// ============================================================================

async function main() {
  console.log("=== SQLite to MongoDB Migration ===");
  console.log(`SQLite: ${SQLITE_PATH}`);
  console.log(`MongoDB: ${MONGO_URI}`);
  console.log("");

  // Check SQLite file exists
  const fs = await import("fs");
  if (!fs.existsSync(SQLITE_PATH)) {
    console.error(`ERROR: SQLite database not found at ${SQLITE_PATH}`);
    console.error("Set DASHBOARD_DB_PATH to the correct path.");
    process.exit(1);
  }

  // Open SQLite
  const db = new Database(SQLITE_PATH, { readonly: true });
  console.log("SQLite database opened.");

  // Connect to MongoDB
  await mongoose.connect(MONGO_URI);
  console.log("MongoDB connected.");
  console.log("");

  // Check if MongoDB already has data
  const collections = await mongoose.connection.db!.listCollections().toArray();
  const existingCollections = collections.map((c) => c.name);
  if (existingCollections.length > 0) {
    console.log(
      `WARNING: MongoDB already has collections: ${existingCollections.join(", ")}`,
    );
    console.log(
      "This script will add to existing data. If you want a clean migration,",
    );
    console.log("drop the database first: db.dropDatabase() in mongosh");
    console.log("");

    // Ask for confirmation via stdin
    const readline = await import("readline");
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const answer = await new Promise<string>((resolve) => {
      rl.question("Continue anyway? (y/N): ", resolve);
    });
    rl.close();

    if (answer.toLowerCase() !== "y") {
      console.log("Aborted.");
      process.exit(0);
    }
    console.log("");
  }

  console.log("Migrating tables...");
  let totalMigrated = 0;

  // Migrate each table in dependency order
  totalMigrated += await migrateBots(db);
  totalMigrated += await migrateAdmins(db);
  totalMigrated += await migrateInviteKeys(db);
  totalMigrated += await migrateAdminMfa(db);
  totalMigrated += await migrateSessions(db);
  totalMigrated += await migrateNotifications(db);
  totalMigrated += await migrateProvisioningJobs(db);
  totalMigrated += await migrateEnvChanges(db);
  totalMigrated += await migrateServerScans(db);
  totalMigrated += await migrateMigrationJobs(db);
  totalMigrated += await migrateAuditLog(db);

  console.log("");
  console.log(`=== Migration Complete ===`);
  console.log(`Total records migrated: ${totalMigrated}`);

  // Verify counts
  console.log("");
  console.log("Verification (SQLite vs MongoDB):");
  const tables = [
    { sqlite: "bots", mongo: "bots" },
    { sqlite: "admins", mongo: "admins" },
    { sqlite: "invite_keys", mongo: "invite_keys" },
    { sqlite: "admin_mfa", mongo: "admin_mfa" },
    { sqlite: "sessions", mongo: "sessions" },
    { sqlite: "notifications", mongo: "notifications" },
    { sqlite: "provisioning_jobs", mongo: "provisioning_jobs" },
    { sqlite: "env_changes", mongo: "env_changes" },
    { sqlite: "server_scans", mongo: "server_scans" },
    { sqlite: "migration_jobs", mongo: "migration_jobs" },
    { sqlite: "audit_log", mongo: "audit_log" },
  ];

  let allMatch = true;
  for (const { sqlite, mongo } of tables) {
    const sqliteCount = (
      db.prepare(`SELECT COUNT(*) as count FROM ${sqlite}`).get() as any
    ).count;
    const mongoCount = await mongoose.connection
      .db!.collection(mongo)
      .countDocuments();
    const match = sqliteCount === mongoCount ? "OK" : "MISMATCH";
    if (sqliteCount !== mongoCount) allMatch = false;
    console.log(
      `  ${sqlite}: SQLite=${sqliteCount}, MongoDB=${mongoCount} [${match}]`,
    );
  }

  console.log("");
  if (allMatch) {
    console.log("All counts match! Migration successful.");
  } else {
    console.log("WARNING: Some counts do not match. Check the data.");
  }

  // Cleanup
  db.close();
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
