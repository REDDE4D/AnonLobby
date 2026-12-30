#!/usr/bin/env node
// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Fix Bot Names - Remove Quotation Marks
 * Removes surrounding quotes from bot names and lobby names
 */

import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load environment variables
dotenv.config({ path: join(__dirname, '..', '.env') });

// Get database path from env or use default
const dbPath = process.env.DASHBOARD_DB_PATH || join(__dirname, '..', 'data', 'dashboard.db');

console.log(`📂 Database path: ${dbPath}\n`);

const db = new Database(dbPath);

console.log('🔍 Scanning for bots with quoted names...\n');

// Find all bots with names that start and end with quotes
const bots = db.prepare(`
  SELECT id, name, lobby_name
  FROM bots
  WHERE (name LIKE '"%"' OR name LIKE '''%''')
     OR (lobby_name LIKE '"%"' OR lobby_name LIKE '''%''')
`).all();

if (bots.length === 0) {
  console.log('✅ No bots found with quoted names. Nothing to fix.');
  db.close();
  process.exit(0);
}

console.log(`Found ${bots.length} bot(s) with quoted names:\n`);

const updates = [];

for (const bot of bots) {
  const oldName = bot.name;
  const oldLobbyName = bot.lobby_name;

  // Strip quotes from name
  let newName = oldName;
  if ((oldName.startsWith('"') && oldName.endsWith('"')) ||
      (oldName.startsWith("'") && oldName.endsWith("'"))) {
    newName = oldName.slice(1, -1);
  }

  // Strip quotes from lobby_name
  let newLobbyName = oldLobbyName;
  if (oldLobbyName) {
    if ((oldLobbyName.startsWith('"') && oldLobbyName.endsWith('"')) ||
        (oldLobbyName.startsWith("'") && oldLobbyName.endsWith("'"))) {
      newLobbyName = oldLobbyName.slice(1, -1);
    }
  }

  if (oldName !== newName || oldLobbyName !== newLobbyName) {
    updates.push({
      id: bot.id,
      oldName,
      newName,
      oldLobbyName,
      newLobbyName,
    });

    console.log(`  📝 ${oldName} → ${newName}`);
    if (oldLobbyName !== newLobbyName) {
      console.log(`     Lobby: ${oldLobbyName} → ${newLobbyName}`);
    }
  }
}

if (updates.length === 0) {
  console.log('\n✅ No updates needed.');
  db.close();
  process.exit(0);
}

console.log(`\n🔧 Updating ${updates.length} bot(s)...\n`);

// Perform updates in a transaction
const updateStmt = db.prepare(`
  UPDATE bots
  SET name = ?, lobby_name = ?, updated_at = ?
  WHERE id = ?
`);

const transaction = db.transaction((updates) => {
  const now = Math.floor(Date.now() / 1000);
  for (const update of updates) {
    updateStmt.run(update.newName, update.newLobbyName, now, update.id);
  }
});

try {
  transaction(updates);
  console.log('✅ Successfully updated all bot names!');
  console.log(`\n📊 Summary:`);
  console.log(`   - Bots updated: ${updates.length}`);
  console.log(`   - Quotes removed from names`);
} catch (error) {
  console.error('❌ Error updating bot names:', error.message);
  process.exit(1);
} finally {
  db.close();
}
