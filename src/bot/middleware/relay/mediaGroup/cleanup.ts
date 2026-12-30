// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Media Group Cleanup Module
 *
 * Handles cleanup functions for media group state including
 * buffer clearing and processing state management.
 */

import { logger } from "../../../../utils/logger";
import { mediaGroupBuffers, processingMediaGroups } from "./buffer";

/**
 * Clear all media group processing state
 * Used for emergency recovery
 */
export function clearMediaGroupState(): void {
  processingMediaGroups.clear();
  mediaGroupBuffers.clear();
  logger.debug("[MEDIA_GROUP] Cleared all media group processing state");
}
