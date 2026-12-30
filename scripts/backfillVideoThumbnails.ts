// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Backfill Video Thumbnails Script
 *
 * This script extracts thumbnail information from the messages.file_data column
 * and updates the files.thumbnail column for videos that don't have thumbnails.
 *
 * Usage: npx tsx scripts/backfillVideoThumbnails.ts
 */

import { config } from "dotenv";
import pg from "pg";

// Load environment variables
config();

const { Pool } = pg;

// Configuration
const BATCH_SIZE = 500; // Process in larger batches since we're just doing DB operations

async function main() {
  console.log("=== Video Thumbnail Backfill Script ===\n");

  // Validate environment
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    console.error("ERROR: DATABASE_URL not set in environment");
    process.exit(1);
  }

  // Initialize database connection
  const pool = new Pool({ connectionString: databaseUrl });

  try {
    // Test database connection
    await pool.query("SELECT 1");
    console.log("Database connection successful\n");

    // Count videos without thumbnails
    const countResult = await pool.query<{ count: string }>(`
      SELECT COUNT(*) as count
      FROM files f
      WHERE f.mime_type LIKE 'video/%'
        AND f.thumbnail IS NULL
    `);
    const totalCount = parseInt(countResult.rows[0].count);

    if (totalCount === 0) {
      console.log("No videos without thumbnails found. Nothing to do!");
      return;
    }

    console.log(`Found ${totalCount} video files without thumbnails\n`);

    // First, let's check how many have file_data with thumbnails available
    const availableCount = await pool.query<{ count: string }>(`
      SELECT COUNT(DISTINCT f.id) as count
      FROM files f
      JOIN messages m ON m.file_id = f.id
      WHERE f.mime_type LIKE 'video/%'
        AND f.thumbnail IS NULL
        AND m.file_data IS NOT NULL
        AND (
          m.file_data->>'thumbnail' IS NOT NULL
          OR m.file_data->'thumbnail'->>'file_id' IS NOT NULL
          OR m.file_data->>'thumb' IS NOT NULL
          OR m.file_data->'thumb'->>'file_id' IS NOT NULL
        )
    `);
    console.log(`Found ${availableCount.rows[0].count} videos with thumbnail data available in messages\n`);

    // Update all videos at once using a single SQL query
    console.log("Updating thumbnails from file_data...\n");

    const updateResult = await pool.query(`
      WITH thumbnail_data AS (
        SELECT DISTINCT ON (f.id)
          f.id as file_id,
          COALESCE(
            m.file_data->'thumbnail',
            m.file_data->'thumb'
          ) as thumbnail
        FROM files f
        JOIN messages m ON m.file_id = f.id
        WHERE f.mime_type LIKE 'video/%'
          AND f.thumbnail IS NULL
          AND m.file_data IS NOT NULL
          AND (
            m.file_data->'thumbnail' IS NOT NULL
            OR m.file_data->'thumb' IS NOT NULL
          )
        ORDER BY f.id, m.id DESC
      )
      UPDATE files f
      SET thumbnail = td.thumbnail
      FROM thumbnail_data td
      WHERE f.id = td.file_id
        AND td.thumbnail IS NOT NULL
        AND td.thumbnail->>'file_id' IS NOT NULL
    `);

    console.log(`Updated ${updateResult.rowCount} video files with thumbnails\n`);

    // Check remaining videos without thumbnails
    const remainingResult = await pool.query<{ count: string }>(`
      SELECT COUNT(*) as count
      FROM files f
      WHERE f.mime_type LIKE 'video/%'
        AND f.thumbnail IS NULL
    `);
    const remaining = parseInt(remainingResult.rows[0].count);

    console.log("=== Summary ===");
    console.log(`Total video files without thumbnails (before): ${totalCount}`);
    console.log(`Updated with thumbnails: ${updateResult.rowCount}`);
    console.log(`Remaining without thumbnails: ${remaining}`);
    console.log(`(These likely have no file_data in messages or the original didn't have a thumbnail)`);

  } catch (error) {
    console.error("Fatal error:", error);
    process.exit(1);
  } finally {
    await pool.end();
    console.log("\nDatabase connection closed.");
  }
}

main().catch(console.error);
