// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");

// Write directly to stderr so output is unbuffered and visible in real-time
function log(msg) {
  process.stderr.write(msg + "\n");
}

async function runMigrations() {
  log("Connecting to database...");
  const connectStart = Date.now();

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 5000,
    max: 1,
  });

  try {
    // Test connection explicitly so we can log success/failure separately from migrations
    const client = await pool.connect();
    log(`Connected in ${Date.now() - connectStart}ms`);

    // Set statement timeout per-session (not as pool param, which PgBouncer rejects)
    await client.query("SET statement_timeout = '120s'");
    log("Set statement_timeout = 120s");
    client.release();

    log("Starting database migrations...");
    const totalStart = Date.now();

    const migrationsDir = path.join(__dirname, "..", "db", "migrations");
    const files = fs.readdirSync(migrationsDir).sort();
    const sqlFiles = files.filter((f) => f.endsWith(".sql"));
    log(`Found ${sqlFiles.length} migration files`);

    for (let i = 0; i < sqlFiles.length; i++) {
      const file = sqlFiles[i];
      log(`[${i + 1}/${sqlFiles.length}] Running: ${file}`);
      const filePath = path.join(migrationsDir, file);
      const sql = fs.readFileSync(filePath, "utf8");

      // Heartbeat timer: log every 15s while a migration is running
      let elapsed = 0;
      const heartbeat = setInterval(() => {
        elapsed += 15;
        log(`  ... still running ${file} (${elapsed}s elapsed)`);
      }, 15000);

      const start = Date.now();
      try {
        await pool.query(sql);
      } finally {
        clearInterval(heartbeat);
      }
      const ms = Date.now() - start;

      if (ms > 1000) {
        log(`✓ Completed: ${file} (${(ms / 1000).toFixed(1)}s) ⚠ SLOW`);
      } else {
        log(`✓ Completed: ${file} (${ms}ms)`);
      }
    }

    const totalElapsed = ((Date.now() - totalStart) / 1000).toFixed(1);
    log(`All ${sqlFiles.length} migrations completed in ${totalElapsed}s`);
  } catch (error) {
    log(`Migration failed: ${error.message}`);
    console.error(error);
    process.exit(1);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

runMigrations();
