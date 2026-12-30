// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Script to replace a user's Telegram ID with a new one across all database tables.
 *
 * Usage:
 *   npx tsx scripts/replaceUserId.ts <old_telegram_id> <new_telegram_id> [--dry-run]
 *
 * The script will:
 * 1. Find the user by their old Telegram ID
 * 2. Update their telegram_id to the new value
 * 3. Update any other tables that store telegram_id directly
 *
 * Use --dry-run to preview changes without applying them.
 */

import { config } from 'dotenv';
import pg from 'pg';

// Load environment variables
config();

const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

interface UpdateStats {
  table: string;
  column: string;
  rowsAffected: number;
}

async function replaceTelegramId(
  oldTelegramId: string,
  newTelegramId: string,
  dryRun: boolean = false
): Promise<void> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Find the user by old telegram_id
    const userResult = await client.query(
      'SELECT id, telegram_id, alias, role FROM users WHERE telegram_id = $1',
      [oldTelegramId]
    );

    if (userResult.rows.length === 0) {
      throw new Error(`User with Telegram ID ${oldTelegramId} not found`);
    }

    // Check if new telegram_id is already in use
    const conflictResult = await client.query(
      'SELECT id, alias FROM users WHERE telegram_id = $1',
      [newTelegramId]
    );

    if (conflictResult.rows.length > 0) {
      throw new Error(
        `Telegram ID ${newTelegramId} is already in use by user "${conflictResult.rows[0].alias}" (ID: ${conflictResult.rows[0].id})`
      );
    }

    const user = userResult.rows[0];

    console.log('\n=== Telegram ID Replacement Script ===\n');
    console.log(`Mode: ${dryRun ? 'DRY RUN (no changes will be made)' : 'LIVE'}`);
    console.log('\nUser to update:');
    console.log(`  Internal ID: ${user.id}`);
    console.log(`  Current Telegram ID: ${user.telegram_id}`);
    console.log(`  New Telegram ID: ${newTelegramId}`);
    console.log(`  Alias: ${user.alias}`);
    console.log(`  Role: ${user.role}`);
    console.log('\n--- Processing Tables ---\n');

    const allStats: UpdateStats[] = [];

    // Tables that store telegram_id directly
    const telegramIdTables: [string, string][] = [
      ['users', 'telegram_id'],
      ['user_removals', 'telegram_id'],
    ];

    for (const [table, column] of telegramIdTables) {
      try {
        const countResult = await client.query(
          `SELECT COUNT(*) as count FROM ${table} WHERE ${column} = $1`,
          [oldTelegramId]
        );
        const rowCount = parseInt(countResult.rows[0].count);

        if (rowCount > 0) {
          if (!dryRun) {
            const updateResult = await client.query(
              `UPDATE ${table} SET ${column} = $2 WHERE ${column} = $1`,
              [oldTelegramId, newTelegramId]
            );
            allStats.push({
              table,
              column,
              rowsAffected: updateResult.rowCount ?? 0,
            });
            console.log(`${table}.${column}: ${updateResult.rowCount} row(s) updated`);
          } else {
            allStats.push({
              table,
              column,
              rowsAffected: rowCount,
            });
            console.log(`${table}.${column}: ${rowCount} row(s) would be updated`);
          }
        }
      } catch (error: any) {
        if (error.code === '42P01') {
          // undefined_table
          console.log(`${table}.${column}: table does not exist (skipped)`);
        } else {
          throw error;
        }
      }
    }

    // Summary
    console.log('\n--- Summary ---\n');
    const totalUpdated = allStats.reduce((sum, s) => sum + s.rowsAffected, 0);
    console.log(`Total rows updated: ${totalUpdated}`);
    console.log(`Tables affected: ${allStats.length}`);

    if (dryRun) {
      console.log('\n[DRY RUN] No changes were made. Run without --dry-run to apply changes.');
      await client.query('ROLLBACK');
    } else {
      await client.query('COMMIT');
      console.log('\nChanges committed successfully!');
      console.log(`\nUser "${user.alias}" now has Telegram ID: ${newTelegramId}`);
    }
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length < 2) {
    console.log(
      'Usage: npx tsx scripts/replaceUserId.ts <old_telegram_id> <new_telegram_id> [--dry-run]'
    );
    console.log('');
    console.log('Arguments:');
    console.log('  old_telegram_id  The current Telegram ID of the user');
    console.log('  new_telegram_id  The new Telegram ID to assign to the user');
    console.log('  --dry-run        Preview changes without applying them');
    console.log('');
    console.log('Example:');
    console.log('  npx tsx scripts/replaceUserId.ts 5442759489 8414241065 --dry-run');
    process.exit(1);
  }

  const oldTelegramId = args[0];
  const newTelegramId = args[1];
  const dryRun = args.includes('--dry-run');

  if (!/^\d+$/.test(oldTelegramId) || !/^\d+$/.test(newTelegramId)) {
    console.error('Error: Telegram IDs must be valid numbers');
    process.exit(1);
  }

  if (oldTelegramId === newTelegramId) {
    console.error('Error: Old and new Telegram IDs cannot be the same');
    process.exit(1);
  }

  try {
    await replaceTelegramId(oldTelegramId, newTelegramId, dryRun);
  } catch (error: any) {
    console.error('\nError:', error.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

main();
