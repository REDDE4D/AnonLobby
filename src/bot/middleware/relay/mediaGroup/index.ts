// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Media Group Module - Index
 *
 * Re-exports all public functions and types from the media group components
 * to maintain backward compatibility with existing imports.
 */

// Export buffer management
export {
  MediaGroupBuffer,
  mediaGroupBuffers,
  processingMediaGroups,
  mediaGroupLocks,
  lockTimestamps,
  LOCK_TIMEOUT_MS,
  LOCK_CLEANUP_INTERVAL_MS,
} from "./buffer";

// Export processing functions
export { handleMediaGroupItem, processMediaGroup } from "./processor";

// Export relay functions
export { relayMediaGroupToUsers } from "./relay";

// Export cleanup functions
export { clearMediaGroupState } from "./cleanup";
