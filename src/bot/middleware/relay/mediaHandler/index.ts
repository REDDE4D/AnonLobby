// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Media Handler Module
 *
 * Re-exports all media handling functions for backward compatibility
 */

// Export types
export type { RelayResult } from "./singleMessageRelay";

// Export single message relay functions
export {
  relaySingleMessageToRecipient,
  relaySingleMediaGroupMessage,
} from "./singleMessageRelay";

// Export media group relay functions
export { relayMediaGroupToRecipient } from "./mediaGroupRelay";

// Export sender relay functions
export { relaySenderSingleMessage } from "./senderRelay";

// Export confirmation tracking functions
export { sendBatchedMediaConfirmation } from "./confirmationTracker";

// Export media type handlers (for internal use)
export {
  sendTextToRecipient,
  sendPhotoToRecipient,
  sendVideoToRecipient,
  sendDocumentToRecipient,
  sendAudioToRecipient,
  sendVoiceToRecipient,
  sendAnimationToRecipient,
  sendStickerToRecipient,
} from "./mediaTypeHandlers";
