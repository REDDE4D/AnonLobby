// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard MongoDB Connection
 * Uses Mongoose for MongoDB access
 */

import mongoose from 'mongoose';
import { config } from '../config.js';
import { BotCreationRequestModel } from './models.js';

/**
 * Redact credentials from a MongoDB connection URI so it is safe to log.
 * Returns just the host (and db) with any user:password userinfo stripped.
 * Falls back to a generic label if the URI can't be parsed.
 */
function redactMongoUri(uri: string): string {
  try {
    const parsed = new URL(uri);
    const db = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    return `${parsed.protocol}//${parsed.host}${db}`;
  } catch {
    return '<unparseable mongo uri>';
  }
}

/**
 * Connect to MongoDB
 */
export async function connectDatabase(): Promise<void> {
  await mongoose.connect(config.mongoUri);
  console.log(`[Dashboard DB] Connected to MongoDB at ${redactMongoUri(config.mongoUri)}`);
  await repairIndexes();
}

/**
 * One-shot index repair on startup.
 *
 * The bot_creation_requests collection had a non-sparse unique index on
 * provisioningJobId from earlier dev/test runs. That index treats every
 * missing value as null, so the second replace-token / newbot insert fails
 * with E11000. Drop it on startup so syncIndexes() can rebuild it as a
 * partial unique index (see models.ts).
 */
async function repairIndexes(): Promise<void> {
  try {
    const indexes = await BotCreationRequestModel.collection.indexes();
    const bad = indexes.find(
      (idx: any) =>
        idx.name === 'provisioningJobId_1'
        && idx.unique === true
        && !idx.partialFilterExpression,
    );
    if (bad) {
      console.log('[Dashboard DB] Dropping legacy unique index bot_creation_requests.provisioningJobId_1');
      await BotCreationRequestModel.collection.dropIndex('provisioningJobId_1');
    }

    // syncIndexes drops any out-of-sync indexes and creates the ones the
    // schema declares. Safe to run on every connect — it's a no-op when the
    // indexes already match.
    await BotCreationRequestModel.syncIndexes();
  } catch (err) {
    console.warn('[Dashboard DB] Index repair failed (non-fatal):', err);
  }
}

/**
 * Close the MongoDB connection
 */
export async function closeDatabase(): Promise<void> {
  await mongoose.disconnect();
  console.log('[Dashboard DB] MongoDB connection closed');
}

export default { connectDatabase, closeDatabase };
