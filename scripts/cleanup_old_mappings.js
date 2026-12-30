// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Batched cleanup of old message mappings
 * Deletes relayed_messages older than 48 hours in batches to avoid timeouts
 *
 * Usage: node scripts/cleanup_old_mappings.js
 */

require('dotenv').config();
const { Pool } = require('pg');

const BATCH_SIZE = 10000; // Delete 10k records at a time
const DELAY_BETWEEN_BATCHES_MS = 1000; // 1 second delay between batches

async function cleanupOldMappings() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    console.log('🧹 Starting batched cleanup of old message mappings...\n');

    // First, check how many old mappings exist
    const countResult = await pool.query(
      `SELECT COUNT(*) as total FROM relayed_messages WHERE created_at < NOW() - INTERVAL '48 hours'`
    );
    const totalOld = parseInt(countResult.rows[0].total);

    console.log(`📊 Found ${totalOld.toLocaleString()} old message mappings (>48 hours)`);

    if (totalOld === 0) {
      console.log('✅ No old mappings to clean up!');
      await pool.end();
      return;
    }

    console.log(`📦 Will delete in batches of ${BATCH_SIZE.toLocaleString()}\n`);

    let totalDeleted = 0;
    let batchNumber = 0;

    while (true) {
      batchNumber++;
      const startTime = Date.now();

      // Delete a batch using CTID for efficient batching
      const result = await pool.query(
        `DELETE FROM relayed_messages
         WHERE ctid IN (
           SELECT ctid FROM relayed_messages
           WHERE created_at < NOW() - INTERVAL '48 hours'
           LIMIT $1
         )
         RETURNING id`,
        [BATCH_SIZE]
      );

      const deletedCount = result.rowCount || 0;
      totalDeleted += deletedCount;

      const elapsed = Date.now() - startTime;
      const remaining = totalOld - totalDeleted;
      const progress = ((totalDeleted / totalOld) * 100).toFixed(1);

      console.log(
        `Batch ${batchNumber}: Deleted ${deletedCount.toLocaleString()} records in ${elapsed}ms ` +
        `(Total: ${totalDeleted.toLocaleString()}/${totalOld.toLocaleString()} - ${progress}% complete, ~${remaining.toLocaleString()} remaining)`
      );

      // If we deleted fewer than BATCH_SIZE, we're done
      if (deletedCount < BATCH_SIZE) {
        console.log('\n✅ Cleanup complete!');
        console.log(`📊 Total deleted: ${totalDeleted.toLocaleString()} message mappings`);
        break;
      }

      // Delay between batches to avoid overwhelming the database
      await new Promise(resolve => setTimeout(resolve, DELAY_BETWEEN_BATCHES_MS));
    }
  } catch (error) {
    console.error('❌ Error during cleanup:', error);
    throw error;
  } finally {
    await pool.end();
  }
}

// Run the cleanup
cleanupOldMappings()
  .then(() => {
    console.log('\n✨ Script completed successfully');
    process.exit(0);
  })
  .catch((error) => {
    console.error('\n💥 Script failed:', error);
    process.exit(1);
  });
