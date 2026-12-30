// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Queue module barrel.
 *
 * Public interface for enqueueing jobs and managing BullMQ queues, used by the
 * main bot. Split into queues.ts (instances), enqueue.ts (producers), and
 * management.ts (stats/lifecycle). Re-exported here so existing
 * `from "../queue"` / `from "./queue"` imports keep working unchanged.
 */
export * from "./queues";
export * from "./enqueue";
export * from "./management";
