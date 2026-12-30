#!/usr/bin/env node
// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Clear Stalled Jobs Script
 *
 * Clears all stalled/failed jobs from BullMQ queues.
 * Run this after fixing worker issues to clean up stuck jobs.
 *
 * Usage: node scripts/clear-stalled-jobs.js
 */

require('dotenv').config();
const { Queue } = require('bullmq');

async function clearStalledJobs() {
  console.log('🔧 Clearing stalled jobs from queues...\n');

  const connection = {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
    db: parseInt(process.env.REDIS_DB || '1'),
  };

  const relayQueue = new Queue('relay', { connection });
  const mediaGroupQueue = new Queue('media-group-relay', { connection });

  try {
    // Clean failed and stalled jobs
    console.log('📋 Relay Queue:');
    const relayCounts = await relayQueue.getJobCounts();
    console.log(`  Waiting: ${relayCounts.waiting}`);
    console.log(`  Active: ${relayCounts.active}`);
    console.log(`  Failed: ${relayCounts.failed}`);
    console.log(`  Completed: ${relayCounts.completed}`);

    console.log('\n📋 Media Group Queue:');
    const mediaGroupCounts = await mediaGroupQueue.getJobCounts();
    console.log(`  Waiting: ${mediaGroupCounts.waiting}`);
    console.log(`  Active: ${mediaGroupCounts.active}`);
    console.log(`  Failed: ${mediaGroupCounts.failed}`);
    console.log(`  Completed: ${mediaGroupCounts.completed}`);

    // Clean up
    console.log('\n🧹 Cleaning up...');

    // Clean failed jobs older than 1 hour
    await relayQueue.clean(3600 * 1000, 0, 'failed');
    await mediaGroupQueue.clean(3600 * 1000, 0, 'failed');
    console.log('  ✓ Removed failed jobs older than 1 hour');

    // Clean completed jobs older than 1 hour
    await relayQueue.clean(3600 * 1000, 0, 'completed');
    await mediaGroupQueue.clean(3600 * 1000, 0, 'completed');
    console.log('  ✓ Removed completed jobs older than 1 hour');

    // Check for stalled jobs
    const stalledRelay = await relayQueue.getJobs(['stalled']);
    const stalledMedia = await mediaGroupQueue.getJobs(['stalled']);

    if (stalledRelay.length > 0 || stalledMedia.length > 0) {
      console.log(`\n⚠️  Found ${stalledRelay.length + stalledMedia.length} stalled jobs`);

      // Move stalled jobs to failed
      for (const job of stalledRelay) {
        await job.moveToFailed({ message: 'Job stalled - cleared by admin' }, true);
      }
      for (const job of stalledMedia) {
        await job.moveToFailed({ message: 'Job stalled - cleared by admin' }, true);
      }

      console.log('  ✓ Moved stalled jobs to failed');

      // Clean the failed jobs we just created
      await relayQueue.clean(0, 0, 'failed');
      await mediaGroupQueue.clean(0, 0, 'failed');
      console.log('  ✓ Removed stalled jobs');
    }

    console.log('\n✅ Queue cleanup complete!\n');

    // Show final counts
    const finalRelayCounts = await relayQueue.getJobCounts();
    const finalMediaGroupCounts = await mediaGroupQueue.getJobCounts();

    console.log('📊 Final Queue Status:');
    console.log(`  Relay Queue: ${finalRelayCounts.waiting} waiting, ${finalRelayCounts.active} active`);
    console.log(`  Media Group Queue: ${finalMediaGroupCounts.waiting} waiting, ${finalMediaGroupCounts.active} active`);

  } catch (error) {
    console.error('❌ Error cleaning jobs:', error);
    process.exit(1);
  } finally {
    await relayQueue.close();
    await mediaGroupQueue.close();
  }
}

clearStalledJobs().then(() => {
  console.log('\n✨ Done!');
  process.exit(0);
}).catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
