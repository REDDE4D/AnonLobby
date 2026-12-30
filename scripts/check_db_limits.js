#!/usr/bin/env node
// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC


/**
 * Database Connection Limit Diagnostic Tool
 *
 * This script checks your PostgreSQL database's connection limits
 * and provides recommendations for pool configuration.
 *
 * Usage: node scripts/check_db_limits.js
 */

const { Pool } = require("pg");

async function checkDatabaseLimits() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1, // Use only 1 connection for testing
  });

  console.log("=".repeat(60));
  console.log("Database Connection Limit Diagnostic");
  console.log("=".repeat(60));
  console.log();

  try {
    const client = await pool.connect();

    try {
      // Get database version
      const versionResult = await client.query("SELECT version()");
      console.log("📊 Database Info:");
      console.log(`   ${versionResult.rows[0].version}`);
      console.log();

      // Get connection settings
      const settingsResult = await client.query(`
        SELECT 
          name,
          setting,
          unit,
          short_desc
        FROM pg_settings 
        WHERE name IN (
          'max_connections',
          'superuser_reserved_connections',
          'max_wal_senders',
          'max_replication_slots'
        )
        ORDER BY name
      `);

      console.log("🔧 Connection Settings:");
      const settings = {};
      settingsResult.rows.forEach((row) => {
        const value = parseInt(row.setting, 10);
        settings[row.name] = value;
        console.log(`   ${row.name}: ${value}${row.unit || ""}`);
        console.log(`      ${row.short_desc}`);
      });
      console.log();

      // Get current connections
      const connResult = await client.query(`
        SELECT 
          count(*) as total,
          count(*) FILTER (WHERE state = 'active') as active,
          count(*) FILTER (WHERE state = 'idle') as idle,
          count(*) FILTER (WHERE state = 'idle in transaction') as idle_in_transaction
        FROM pg_stat_activity 
        WHERE datname = current_database()
      `);

      const conn = connResult.rows[0];
      console.log("📈 Current Connections:");
      console.log(`   Total: ${conn.total}`);
      console.log(`   Active: ${conn.active}`);
      console.log(`   Idle: ${conn.idle}`);
      console.log(`   Idle in transaction: ${conn.idle_in_transaction}`);
      console.log();

      // Calculate available connections
      const maxConnections = settings.max_connections || 100;
      const reserved = settings.superuser_reserved_connections || 3;
      const availableConnections = maxConnections - reserved;

      console.log("💡 Analysis:");
      console.log(`   Max connections: ${maxConnections}`);
      console.log(`   Reserved (for superuser): ${reserved}`);
      console.log(`   Available for your app: ${availableConnections}`);
      console.log(`   Currently in use: ${conn.total}`);
      console.log(`   Free connections: ${availableConnections - conn.total}`);
      console.log();

      // Recommendations
      console.log("🎯 Recommendations:");

      if (availableConnections < 10) {
        console.log(
          `   ⚠️  WARNING: Very low connection limit (${availableConnections})`
        );
        console.log();
        console.log(
          "   Your database only supports a few concurrent connections."
        );
        console.log("   This is common with:");
        console.log(
          "   - Free tier managed databases (Neon, Supabase, Render)"
        );
        console.log("   - Development/hobby plans");
        console.log();
        console.log("   SOLUTIONS:");
        console.log(
          `   1. Reduce pool max to: ${Math.max(1, availableConnections - 2)}`
        );
        console.log("      Update src/db/index.ts:");
        console.log(`      max: ${Math.max(1, availableConnections - 2)},`);
        console.log();
        console.log("   2. Upgrade to a paid database tier with higher limits");
        console.log();
        console.log("   3. Use connection pooling (PgBouncer) if available");
        console.log();
      } else if (availableConnections < 20) {
        console.log(
          `   ⚠️  Moderate connection limit (${availableConnections})`
        );
        console.log();
        console.log("   RECOMMENDED POOL SIZE:");
        console.log(
          `   max: ${Math.max(5, Math.floor(availableConnections * 0.7))}`
        );
        console.log("   (70% of available to leave headroom)");
        console.log();
      } else {
        console.log(`   ✅ Good connection limit (${availableConnections})`);
        console.log();
        console.log("   RECOMMENDED POOL SIZE:");
        console.log(
          `   max: ${Math.min(20, Math.floor(availableConnections * 0.8))}`
        );
        console.log("   (Up to 20 or 80% of available)");
        console.log();
      }

      // Check for connection leaks
      if (conn.idle_in_transaction > 0) {
        console.log("   ⚠️  IDLE IN TRANSACTION DETECTED:");
        console.log(
          `      ${conn.idle_in_transaction} connection(s) are stuck in a transaction`
        );
        console.log(
          "      This indicates potential connection leaks or long-running transactions"
        );
        console.log();
      }

      // Check if we're near the limit
      const utilizationPct = (conn.total / availableConnections) * 100;
      if (utilizationPct > 80) {
        console.log(
          `   🔴 CRITICAL: ${utilizationPct.toFixed(1)}% of connections in use!`
        );
        console.log("      You may experience connection exhaustion soon");
        console.log();
      } else if (utilizationPct > 50) {
        console.log(
          `   🟡 CAUTION: ${utilizationPct.toFixed(1)}% of connections in use`
        );
        console.log();
      }
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("❌ Error:", error.message);
    console.log();
    console.log("TROUBLESHOOTING:");
    console.log("1. Check DATABASE_URL environment variable is set");
    console.log("2. Verify database is accessible");
    console.log("3. Check database credentials");
    process.exit(1);
  } finally {
    await pool.end();
  }

  console.log("=".repeat(60));
  console.log("✅ Diagnostic complete");
  console.log("=".repeat(60));
}

checkDatabaseLimits();
