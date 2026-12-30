// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Rate Limiting Service
 *
 * This module provides comprehensive rate limiting functionality:
 * - Telegram API rate limiting with message queuing
 * - User-level spam detection and throttling
 * - Rate-limited wrapper functions for all Telegram send operations
 */

// Re-export Telegram API rate limiting and queue management
export {
  queueMessage,
  getQueueStats,
  clearQueue,
  MessagePriority,
} from "./telegramRateLimit";

// Re-export rate-limited sender functions
export {
  sendMessageRateLimited,
  sendPhotoRateLimited,
  sendVideoRateLimited,
  sendDocumentRateLimited,
  sendAudioRateLimited,
  sendVoiceRateLimited,
  sendAnimationRateLimited,
  sendStickerRateLimited,
  sendMediaGroupRateLimited,
  editMessageTextRateLimited,
} from "./rateLimitedSenders";

// Re-export user rate limiting functions
export {
  checkUserRateLimit,
  resetUserRateLimit,
  getUserRateLimitStats,
  checkCommandRateLimit,
  getAllAutoBlockedUsers,
  unblockUser,
} from "./userRateLimit";
