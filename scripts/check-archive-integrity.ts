// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * check-archive-integrity.ts
 *
 * Checks and optionally fixes archived_users integrity violations:
 *   1. Users present in both `users` (is_archived=FALSE) and `archived_users`
 *   2. Users with multiple entries in `archived_users`
 *
 * Usage:
 *   npm run check:archives        # report only
 *   npm run fix:archives          # report + fix
 */

import { Pool } from "pg";
import * as dotenv from "dotenv";

dotenv.config();

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function main() {
  const fix = process.argv.includes("--fix");

  console.log("=== Archive Integrity Check ===");
  console.log(`Mode: ${fix ? "FIX" : "REPORT ONLY"}\n`);

  const client = await pool.connect();
  try {
    // --- Check 1: Users in both tables ---
    const bothTablesResult = await client.query<{
      telegram_id: string;
      user_alias: string | null;
      archive_count: string;
    }>(
      `SELECT au.telegram_id::text, u.alias as user_alias, COUNT(au.archive_id)::text as archive_count
       FROM archived_users au
       JOIN users u ON u.telegram_id = au.telegram_id AND u.is_archived = FALSE
       GROUP BY au.telegram_id, u.alias`
    );

    const bothTables = bothTablesResult.rows;
    console.log(`[Check 1] Users in both users and archived_users: ${bothTables.length}`);

    if (bothTables.length > 0) {
      for (const row of bothTables) {
        console.log(
          `  telegram_id=${row.telegram_id}, alias=${row.user_alias ?? "(none)"}, archived_entries=${row.archive_count}`
        );
      }

      if (fix) {
        console.log("  → Removing stale archived_users entries for active users...");
        const result = await client.query(
          `DELETE FROM archived_users
           WHERE telegram_id IN (
             SELECT telegram_id FROM users WHERE is_archived = FALSE
           )`
        );
        console.log(`  ✓ Deleted ${result.rowCount} stale archived_users row(s).`);

        // Log these as "restored" events in history (they were erroneously archived)
        for (const row of bothTables) {
          await client.query(
            `INSERT INTO user_archive_history (telegram_id, alias, event_type, created_at)
             VALUES ($1, $2, 'restored', NOW())
             ON CONFLICT DO NOTHING`,
            [BigInt(row.telegram_id), row.user_alias]
          );
        }
        console.log(`  ✓ Logged ${bothTables.length} cleanup event(s) to user_archive_history.`);
      }
    } else {
      console.log("  ✓ No violations found.\n");
    }

    // --- Check 2: Multiple entries in archived_users ---
    const duplicatesResult = await client.query<{
      telegram_id: string;
      entry_count: string;
      aliases: string;
    }>(
      `SELECT telegram_id::text, COUNT(*)::text as entry_count,
              STRING_AGG(COALESCE(alias, '(none)'), ', ' ORDER BY archived_at DESC) as aliases
       FROM archived_users
       GROUP BY telegram_id
       HAVING COUNT(*) > 1`
    );

    const duplicates = duplicatesResult.rows;
    console.log(`[Check 2] Users with multiple archived_users entries: ${duplicates.length}`);

    if (duplicates.length > 0) {
      for (const row of duplicates) {
        console.log(
          `  telegram_id=${row.telegram_id}, entries=${row.entry_count}, aliases=[${row.aliases}]`
        );
      }

      if (fix) {
        console.log("  → Keeping most recent entry per user, removing duplicates...");
        const result = await client.query(
          `DELETE FROM archived_users
           WHERE archive_id NOT IN (
             SELECT DISTINCT ON (telegram_id) archive_id
             FROM archived_users
             ORDER BY telegram_id, archived_at DESC
           )`
        );
        console.log(`  ✓ Deleted ${result.rowCount} duplicate archived_users row(s).`);
      }
    } else {
      console.log("  ✓ No violations found.\n");
    }

    // --- Summary ---
    const totalViolations = bothTables.length + duplicates.length;
    console.log("\n=== Summary ===");
    if (totalViolations === 0) {
      console.log("✓ All integrity checks passed. No violations found.");
    } else if (fix) {
      console.log(`✓ Fixed ${totalViolations} violation(s).`);
    } else {
      console.log(
        `✗ Found ${totalViolations} violation(s). Run with --fix to repair.`
      );
      process.exitCode = 1;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
