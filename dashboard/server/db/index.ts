/**
 * Dashboard MongoDB Connection
 * Uses Mongoose for MongoDB access
 */

import mongoose from 'mongoose';
import { config } from '../config.js';

/**
 * Connect to MongoDB
 */
export async function connectDatabase(): Promise<void> {
  await mongoose.connect(config.mongoUri);
  console.log(`[Dashboard DB] Connected to MongoDB at ${config.mongoUri}`);
}

/**
 * Close the MongoDB connection
 */
export async function closeDatabase(): Promise<void> {
  await mongoose.disconnect();
  console.log('[Dashboard DB] MongoDB connection closed');
}

export default { connectDatabase, closeDatabase };
