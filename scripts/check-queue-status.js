#!/usr/bin/env node
// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Check Queue Status Script
 *
 * Shows current queue status including stalled, waiting, and active jobs
 */

require('dotenv').config();
const { Queue } = require('bullmq');

async function checkQueueStatus() {
  const connection = {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
    db: parseInt(process.env.REDIS_DB || '1'),
    password: process.env.REDIS_PASSWORD || undefined,
  };

  const relayQueue = new Queue('relay', { connection });
  const mediaGroupQueue = new Queue('media-group-relay', { connection });

  try {
    console.log('📊 Queue Status Report\n');

    // Relay Queue
    console.log('━━━ Relay Queue ━━━');
    const relayCounts = await relayQueue.getJobCounts();
    console.log(`  Waiting: ${relayCounts.waiting}`);
    console.log(`  Active: ${relayCounts.active}`);
    console.log(`  Completed: ${relayCounts.completed}`);
    console.log(`  Failed: ${relayCounts.failed}`);
    console.log(`  Delayed: ${relayCounts.delayed}`);
    console.log(`  Paused: ${relayCounts.paused}`);

    // Media Group Queue
    console.log('\n━━━ Media Group Queue ━━━');
    const mediaGroupCounts = await mediaGroupQueue.getJobCounts();
    console.log(`  Waiting: ${mediaGroupCounts.waiting}`);
    console.log(`  Active: ${mediaGroupCounts.active}`);
    console.log(`  Completed: ${mediaGroupCounts.completed}`);
    console.log(`  Failed: ${mediaGroupCounts.failed}`);
    console.log(`  Delayed: ${mediaGroupCounts.delayed}`);
    console.log(`  Paused: ${mediaGroupCounts.paused}`);

    // Check for stalled jobs
    console.log('\n━━━ Stalled Jobs Check ━━━');
    const stalledRelay = await relayQueue.getJobs(['failed']);
    const stalledMedia = await mediaGroupQueue.getJobs(['failed']);

    console.log(`  Relay queue failed jobs: ${stalledRelay.length}`);
    console.log(`  Media group queue failed jobs: ${stalledMedia.length}`);

    if (stalledRelay.length > 0) {
      console.log('\n  Recent relay failures:');
      stalledRelay.slice(0, 5).forEach((job) => {
        console.log(`    - Job ${job.id}: ${job.failedReason}`);
      });
    }

    if (stalledMedia.length > 0) {
      console.log('\n  Recent media group failures:');
      stalledMedia.slice(0, 5).forEach((job) => {
        console.log(`    - Job ${job.id}: ${job.failedReason}`);
      });
    }

    console.log('\n✅ Queue check complete\n');
  } catch (error) {
    console.error('❌ Error checking queues:', error);
    process.exit(1);
  } finally {
    await relayQueue.close();
    await mediaGroupQueue.close();
  }
}

checkQueueStatus().then(() => {
  process.exit(0);
}).catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
