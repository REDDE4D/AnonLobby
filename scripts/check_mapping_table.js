// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Check relayed_messages table size and statistics
 * Shows total count, old messages count, and table size
 *
 * Usage: node scripts/check_mapping_table.js
 */

require('dotenv').config();
const { Pool } = require('pg');

async function checkMappingTable() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    console.log('📊 Checking relayed_messages table...\n');

    // Get comprehensive statistics
    const result = await pool.query(`
      SELECT
        COUNT(*) as total_mappings,
        COUNT(*) FILTER (WHERE created_at < NOW() - INTERVAL '48 hours') as old_mappings,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '48 hours') as recent_mappings,
        MIN(created_at) as oldest_mapping,
        MAX(created_at) as newest_mapping,
        pg_size_pretty(pg_total_relation_size('relayed_messages')) as total_size,
        pg_size_pretty(pg_relation_size('relayed_messages')) as table_size,
        pg_size_pretty(pg_indexes_size('relayed_messages')) as indexes_size
      FROM relayed_messages
    `);

    const stats = result.rows[0];

    console.log('Table Statistics:');
    console.log('─────────────────────────────────────────────');
    console.log(`Total mappings:     ${parseInt(stats.total_mappings).toLocaleString()}`);
    console.log(`Recent (<48h):      ${parseInt(stats.recent_mappings).toLocaleString()}`);
    console.log(`Old (>48h):         ${parseInt(stats.old_mappings).toLocaleString()}`);
    console.log('─────────────────────────────────────────────');
    console.log(`Oldest mapping:     ${stats.oldest_mapping || 'N/A'}`);
    console.log(`Newest mapping:     ${stats.newest_mapping || 'N/A'}`);
    console.log('─────────────────────────────────────────────');
    console.log(`Total size:         ${stats.total_size}`);
    console.log(`Table size:         ${stats.table_size}`);
    console.log(`Indexes size:       ${stats.indexes_size}`);
    console.log('─────────────────────────────────────────────');

    const oldPercent = ((parseInt(stats.old_mappings) / parseInt(stats.total_mappings)) * 100).toFixed(1);
    console.log(`\n💡 ${oldPercent}% of mappings are old (>48 hours) and can be cleaned up`);

    if (parseInt(stats.old_mappings) > 0) {
      console.log(`\n🧹 Run 'node scripts/cleanup_old_mappings.js' to clean up old mappings`);
    } else {
      console.log(`\n✅ No old mappings to clean up!`);
    }
  } catch (error) {
    console.error('❌ Error:', error.message);
    throw error;
  } finally {
    await pool.end();
  }
}

checkMappingTable()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
