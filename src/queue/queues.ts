// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * BullMQ queue instances + job-priority helper.
 *
 * One Queue per job type; all share defaultQueueOptions except federationFanout
 * and perceptualHash, which override retry/backoff (see inline notes).
 */

import { Queue } from "bullmq";
import { QueueNames } from "./queueNames";
import { RelayJobData, MediaGroupRelayJobData, AdminOpsJobData, ApprovalOpsJobData, RatingUpdateJobData, BackupInviteJobData, MessageMappingPersistJobData, ArchiveDeliveryJobData, FederationFanoutJobData, PerceptualHashJobData } from "./jobSchemas";
import { defaultQueueOptions } from "./queueConfig";
import { roleCache } from "../bot/services/roleService";

/**
 * Calculate BullMQ job priority based on sender role and whitelist status.
 * Lower number = higher priority. Uses role's relay_priority from roleCache.
 * Falls back to hierarchy_level-based priority if relay_priority is default.
 *
 * - Higher hierarchy_level = higher priority (lower number)
 * - Whitelisted (non-staff): 3
 * - Regular user: 5
 */
export function getRelayJobPriority(roleId: number, isWhitelisted: boolean): number {
  const role = roleCache.getById(roleId);
  if (role) {
    // Use relay_priority from role definition (lower = higher priority)
    // Default relay_priority is 100, so check if it's been customized
    if (role.relay_priority !== 100) {
      return role.relay_priority;
    }
    // Fall back to hierarchy-based priority
    // hierarchy_level 100 (admin) -> priority 1
    // hierarchy_level 50 (mod) -> priority 2
    if (role.hierarchy_level >= 100) return 1;
    if (role.hierarchy_level >= 50) return 2;
  }
  if (isWhitelisted) return 3;
  return 5;
}

/**
 * BullMQ queue for single message relay jobs
 */
export const relayQueue = new Queue<RelayJobData>(
  QueueNames.RELAY,
  defaultQueueOptions
);

/**
 * BullMQ queue for media group relay jobs
 */
export const mediaGroupRelayQueue = new Queue<MediaGroupRelayJobData>(
  QueueNames.MEDIA_GROUP_RELAY,
  defaultQueueOptions
);

/**
 * BullMQ queue for admin operations
 */
export const adminOpsQueue = new Queue<AdminOpsJobData>(
  QueueNames.ADMIN_OPS,
  defaultQueueOptions
);

/**
 * BullMQ queue for approval operations
 */
export const approvalOpsQueue = new Queue<ApprovalOpsJobData>(
  QueueNames.APPROVAL_OPS,
  defaultQueueOptions
);

/**
 * BullMQ queue for rating update operations
 */
export const ratingUpdateQueue = new Queue<RatingUpdateJobData>(
  QueueNames.RATING_UPDATE,
  defaultQueueOptions
);

/**
 * BullMQ queue for backup invite operations
 */
export const backupInviteQueue = new Queue<BackupInviteJobData>(
  QueueNames.BACKUP_INVITE,
  defaultQueueOptions
);

/**
 * BullMQ queue for message mapping persistence
 * Handles write-behind persistence from Redis to PostgreSQL
 */
export const messageMappingPersistQueue = new Queue<MessageMappingPersistJobData>(
  QueueNames.MESSAGE_MAPPING_PERSIST,
  defaultQueueOptions
);

/**
 * BullMQ queue for archive delivery jobs
 * Downloads files, bundles into ZIP, and sends to user
 */
export const archiveDeliveryQueue = new Queue<ArchiveDeliveryJobData>(
  QueueNames.ARCHIVE_DELIVERY,
  defaultQueueOptions
);

/**
 * BullMQ queue for federation fanout jobs (synced-relay mode)
 * One job per (peer, message) — sends bot-to-bot via Bot API 10.0
 * Uses bounded retries with exponential backoff and a TTL drop in the processor.
 */
export const federationFanoutQueue = new Queue<FederationFanoutJobData>(
  QueueNames.FEDERATION_FANOUT,
  {
    ...defaultQueueOptions,
    // Override defaults: federation sends cross network, so allow more retries
    // with exponential backoff before giving up. Processor enforces a TTL drop.
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 2000 }, // 2s, 8s, 32s, 128s, 512s
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 500 },
    },
  }
);

/**
 * BullMQ queue for perceptual-hash compute jobs.
 * One job per newly-relayed image. Concurrency 2 (set on the worker side).
 */
export const perceptualHashQueue = new Queue<PerceptualHashJobData>(
  QueueNames.PERCEPTUAL_HASH,
  {
    ...defaultQueueOptions,
    // Override defaults: hashing is best-effort and must never block relay, so
    // give up quickly (1 retry) and prune aggressively.
    defaultJobOptions: {
      attempts: 2, // 1 retry then give up — failed hashes don't block relay.
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: { count: 500, age: 3600 },
      removeOnFail: { count: 500, age: 86400 },
    },
  }
);
