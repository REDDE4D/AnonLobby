// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Cleanup script for duplicate pending approvals
 * Run this BEFORE migration 022 to remove duplicate pending approvals
 */

require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

async function cleanupDuplicates() {
  const client = await pool.connect();

  try {
    // First, check for duplicates
    const checkResult = await client.query(`
      SELECT user_id, COUNT(*) as count
      FROM pending_approvals
      WHERE status = 'pending'
      GROUP BY user_id
      HAVING COUNT(*) > 1
    `);

    if (checkResult.rows.length === 0) {
      console.log('✅ No duplicate pending approvals found!');
      return;
    }

    console.log(`⚠️  Found ${checkResult.rows.length} users with duplicate pending approvals:`);
    checkResult.rows.forEach(row => {
      console.log(`   User ${row.user_id}: ${row.count} pending approvals`);
    });

    // Delete duplicates, keeping only the oldest one (first created)
    const deleteResult = await client.query(`
      DELETE FROM pending_approvals
      WHERE id IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (
            PARTITION BY user_id, status
            ORDER BY created_at
          ) as rn
          FROM pending_approvals
          WHERE status = 'pending'
        ) t
        WHERE rn > 1
      )
      RETURNING id, user_id
    `);

    console.log(`✅ Deleted ${deleteResult.rowCount} duplicate approval(s)`);
    if (deleteResult.rows.length > 0) {
      console.log('   Deleted approvals:');
      deleteResult.rows.forEach(row => {
        console.log(`   - Approval ID ${row.id} for user ${row.user_id}`);
      });
    }

  } catch (error) {
    console.error('❌ Error cleaning up duplicates:', error);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

cleanupDuplicates().catch(err => {
  console.error('Failed:', err);
  process.exit(1);
});
