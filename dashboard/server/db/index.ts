/**
 * Dashboard SQLite Database Connection
 * Uses better-sqlite3 for synchronous, performant SQLite access
 */

import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from '../config.js';

// ES module equivalent of __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let db: Database.Database | null = null;

/**
 * Initialize the SQLite database
 * Creates the database file and runs schema if not exists
 */
export function initializeDatabase(): Database.Database {
  if (db) return db;

  // Ensure data directory exists
  const dbDir = path.dirname(config.dbPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  // Open database connection
  db = new Database(config.dbPath);

  // Enable WAL mode for better concurrent access
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  // Run schema - look in server/db directory relative to project root
  // (dist-server/db -> dist-server -> project root -> server/db)
  const schemaPath = path.join(__dirname, '../../server/db/schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf-8');
  db.exec(schema);

  // Add managed bot columns to bots table (migration for existing databases)
  migrateBotsTable(db);

  // Enhance audit_log table with additional columns (migration for existing databases)
  migrateAuditLogTable(db);

  console.log(`[Dashboard DB] Initialized SQLite database at ${config.dbPath}`);

  return db;
}

/**
 * Get the database instance
 */
export function getDatabase(): Database.Database {
  if (!db) {
    return initializeDatabase();
  }
  return db;
}

/**
 * Close the database connection
 */
export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
    console.log('[Dashboard DB] Database connection closed');
  }
}

/**
 * Add managed bot columns to the bots table if they don't exist yet.
 * Uses PRAGMA table_info to check existing columns before adding.
 */
function migrateBotsTable(database: Database.Database): void {
  const columns = database.pragma('table_info(bots)') as Array<{ name: string }>;
  const existingColumns = new Set(columns.map(c => c.name));

  const newColumns: Array<{ name: string; definition: string }> = [
    { name: 'managed', definition: 'INTEGER DEFAULT 0' },
    { name: 'install_dir', definition: 'TEXT' },
    { name: 'pg_database', definition: 'TEXT' },
    { name: 'pg_user', definition: 'TEXT' },
    { name: 'pg_password_encrypted', definition: 'TEXT' },
    { name: 'bot_token_encrypted', definition: 'TEXT' },
    { name: 'pm2_bot_name', definition: 'TEXT' },
    { name: 'pm2_worker_name', definition: 'TEXT' },
    { name: 'env_config', definition: 'TEXT' },
    { name: 'health_check_port', definition: 'INTEGER' },
    { name: 'provisioned_at', definition: 'INTEGER' },
    // Import tracking columns
    { name: 'import_source', definition: 'TEXT' },
    { name: 'imported_from_bot_id', definition: 'TEXT' },
    { name: 'imported_at', definition: 'INTEGER' },
  ];

  for (const col of newColumns) {
    if (!existingColumns.has(col.name)) {
      database.exec(`ALTER TABLE bots ADD COLUMN ${col.name} ${col.definition}`);
      console.log(`[Dashboard DB] Added column bots.${col.name}`);
    }
  }
}

/**
 * Enhance audit_log table with additional columns for comprehensive tracking.
 * Uses PRAGMA table_info to check existing columns before adding.
 */
function migrateAuditLogTable(database: Database.Database): void {
  const columns = database.pragma('table_info(audit_log)') as Array<{ name: string }>;
  const existingColumns = new Set(columns.map(c => c.name));

  const newColumns: Array<{ name: string; definition: string }> = [
    { name: 'user_telegram_id', definition: 'INTEGER' },
    { name: 'resource_type', definition: 'TEXT' },
    { name: 'resource_id', definition: 'TEXT' },
    { name: 'ip_address', definition: 'TEXT' },
    { name: 'severity', definition: "TEXT CHECK(severity IN ('info', 'warning', 'critical')) DEFAULT 'info'" },
  ];

  for (const col of newColumns) {
    if (!existingColumns.has(col.name)) {
      database.exec(`ALTER TABLE audit_log ADD COLUMN ${col.name} ${col.definition}`);
      console.log(`[Dashboard DB] Added column audit_log.${col.name}`);
    }
  }

  // Add indexes if they don't exist
  const indexes = [
    'CREATE INDEX IF NOT EXISTS idx_audit_log_user_id ON audit_log(user_telegram_id)',
    'CREATE INDEX IF NOT EXISTS idx_audit_log_resource ON audit_log(resource_type, resource_id)',
    'CREATE INDEX IF NOT EXISTS idx_audit_log_severity ON audit_log(severity)',
  ];

  for (const indexSql of indexes) {
    database.exec(indexSql);
  }

  console.log('[Dashboard DB] Audit log table migration completed');
}

export default { initializeDatabase, getDatabase, closeDatabase };
