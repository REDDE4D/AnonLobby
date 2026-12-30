// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Queue Discovery Module
 *
 * Automatically discovers all BullMQ queues in Redis by scanning for queue keys.
 * This allows the standalone Bull Board to monitor all queues across all bot instances
 * without requiring manual configuration.
 */

import Redis from "ioredis";
import { logger } from "../utils/logger";

/**
 * Represents a discovered queue with its full name and parsed components
 */
export interface DiscoveredQueue {
  /**
   * Full queue name as stored in Redis (e.g., "bot1-relay")
   */
  fullName: string;

  /**
   * Optional prefix used for multi-instance isolation (e.g., "bot1")
   */
  prefix?: string;

  /**
   * Base queue name without prefix (e.g., "relay", "media-group-relay", "admin-ops", "approval-ops")
   */
  baseName: string;
}

/**
 * Known BullMQ queue types - these are the suffixes that BullMQ uses for its internal keys
 * Reference: https://docs.bullmq.io/guide/architecture
 */
const BULLMQ_KEY_TYPES = [
  "wait",
  "waiting",
  "active",
  "completed",
  "failed",
  "delayed",
  "paused",
  "priority",
  "meta",
  "events",
  "stalled",
  "limiter",
  "marker",
] as const;

/**
 * Valid base queue names used in the system
 */
const VALID_QUEUE_NAMES = ["relay", "media-group-relay", "admin-ops", "approval-ops", "perceptual-hash"] as const;

/**
 * Parses a Redis key to extract queue name
 *
 * BullMQ keys follow the pattern: bull:{queue-name}:{key-type} or {queue-name}:{key-type}
 * Examples:
 *   - "bull:relay:waiting" -> "relay"
 *   - "bull:nut-relay:active" -> "nut-relay"
 *   - "bull:nut-media-group-relay:completed" -> "nut-media-group-relay"
 *   - "relay:waiting" -> "relay" (legacy format)
 *
 * @param key - Redis key to parse
 * @returns Discovered queue object or null if not a valid BullMQ queue key
 */
export function parseQueueName(key: string): DiscoveredQueue | null {
  // BullMQ keys are in format: bull:{queue-name}:{something} or {queue-name}:{key-type}
  const parts = key.split(":");

  if (parts.length < 2) {
    return null; // Not a valid BullMQ key
  }

  let possibleQueueName: string;
  let keyType: string | undefined;

  // Check if key starts with "bull:" prefix
  if (parts[0] === "bull" && parts.length >= 2) {
    // Format: bull:{queue-name}:{something}
    possibleQueueName = parts[1];
    keyType = parts[2];
  } else {
    // Legacy format: {queue-name}:{key-type}
    possibleQueueName = parts[0];
    keyType = parts[1];
  }

  // For bull: prefixed keys, we don't strictly need to verify the key type
  // since we're discovering queues from actual Bull queue keys
  // But for legacy format, we should verify
  if (parts[0] !== "bull" && keyType && !BULLMQ_KEY_TYPES.includes(keyType as any)) {
    return null;
  }

  // Try to parse prefix and base name
  // Pattern: {prefix}-{base-name} or just {base-name}
  // Check if this matches any valid queue name pattern
  let prefix: string | undefined;
  let baseName: string;

  // Try to find a matching base name by checking all possible combinations
  // For example, "bot1-media-group-relay" should match "media-group-relay"
  for (const validName of VALID_QUEUE_NAMES) {
    if (possibleQueueName === validName) {
      // No prefix, just base name
      baseName = validName;
      prefix = undefined;
      break;
    } else if (possibleQueueName.endsWith(`-${validName}`)) {
      // Has prefix
      baseName = validName;
      prefix = possibleQueueName.substring(0, possibleQueueName.length - validName.length - 1);
      break;
    }
  }

  // If we couldn't match a valid queue name, this might not be one of our queues
  if (!baseName!) {
    return null;
  }

  return {
    fullName: possibleQueueName,
    prefix,
    baseName,
  };
}

/**
 * Discovers all BullMQ queues in Redis by scanning for queue keys
 *
 * @param redisClient - Connected Redis client
 * @param pattern - Pattern to match queue names (default: "*" for all)
 * @returns Promise resolving to array of discovered queues
 */
export async function discoverQueues(
  redisClient: Redis,
  pattern: string = "*"
): Promise<DiscoveredQueue[]> {
  const discoveredQueues = new Map<string, DiscoveredQueue>();

  try {
    logger.info(`[QUEUE_DISCOVERY] Scanning Redis for queues matching pattern: ${pattern}`);

    // Use SCAN to iterate through all keys matching pattern
    // Format: bull:{pattern}:* to find all BullMQ keys for queues matching pattern
    // BullMQ stores keys with "bull:" prefix
    const scanPattern = pattern === "*" ? "bull:*:*" : `bull:${pattern}:*`;
    const stream = redisClient.scanStream({
      match: scanPattern,
      count: 100, // Number of keys to scan per iteration
    });

    let scannedKeys = 0;
    let validKeys = 0;

    // Process keys as they're discovered
    for await (const keys of stream) {
      for (const key of keys) {
        scannedKeys++;

        const parsed = parseQueueName(key);
        if (parsed && !discoveredQueues.has(parsed.fullName)) {
          discoveredQueues.set(parsed.fullName, parsed);
          validKeys++;
          logger.debug(
            `[QUEUE_DISCOVERY] Found queue: ${parsed.fullName} (base: ${parsed.baseName}${
              parsed.prefix ? `, prefix: ${parsed.prefix}` : ""
            })`
          );
        }
      }
    }

    const queues = Array.from(discoveredQueues.values());

    logger.info(
      `[QUEUE_DISCOVERY] Discovery complete: Found ${queues.length} unique queues (scanned ${scannedKeys} keys, ${validKeys} valid BullMQ keys)`
    );

    // Log summary by base name
    const queuesByType = queues.reduce(
      (acc, q) => {
        acc[q.baseName] = (acc[q.baseName] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );
    logger.info(`[QUEUE_DISCOVERY] Queues by type:`, queuesByType);

    return queues;
  } catch (error) {
    logger.error(
      `[QUEUE_DISCOVERY] Failed to discover queues: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { error }
    );
    throw error;
  }
}

/**
 * Validates that a queue name is valid and supported
 *
 * @param baseName - Base queue name to validate
 * @returns True if valid, false otherwise
 */
export function isValidQueueName(baseName: string): boolean {
  return VALID_QUEUE_NAMES.includes(baseName as any);
}
