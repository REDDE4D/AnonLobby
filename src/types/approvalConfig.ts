// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Approval Configuration Types
 *
 * Defines types for the configurable approval system that supports
 * multiple trigger modes (media, text, instant, hybrid).
 */

/**
 * Approval trigger modes
 * - media: Require media submission (photos/videos)
 * - text: Require text introduction
 * - instant: Send approval request immediately after /start
 * - hybrid: Combine media and text requirements
 */
export type ApprovalMode = "media" | "text" | "instant" | "hybrid";

/**
 * Complete approval system configuration
 */
export interface ApprovalConfiguration {
  /** Whether approval system is enabled */
  enabled: boolean;

  /** Current approval trigger mode */
  mode: ApprovalMode;

  /** Number of media items required (for media/hybrid modes) */
  mediaRequirement: number;

  /** Time window in minutes for initial media submission (for media/hybrid modes) */
  mediaWindowMinutes: number;

  /** Minimum character length for text introductions (for text/hybrid modes) */
  textMinLength: number;

  /** Maximum character length for text introductions (for text/hybrid modes) */
  textMaxLength: number;

  /** In hybrid mode: true = require both media AND text, false = require either */
  hybridRequireBoth: boolean;
}

/**
 * Status of approval requirements for a user
 */
export interface ApprovalRequirementStatus {
  /** Whether user has met media requirement */
  mediaRequirementMet: boolean;

  /** Whether user has submitted valid text introduction */
  textRequirementMet: boolean;

  /** Whether approval should be triggered based on current mode */
  shouldTriggerApproval: boolean;

  /** Current approval mode */
  mode: ApprovalMode;
}

/**
 * User introduction data
 */
export interface UserIntroduction {
  id: number;
  user_id: number;
  introduction_text: string;
  submitted_at: Date;
  character_count: number;
}

/**
 * Telegram account information
 */
export interface TelegramAccountInfo {
  /** Telegram username (without @) */
  username?: string;

  /** Whether user has Telegram Premium */
  isPremium?: boolean;

  /** User's language code (e.g., 'en', 'de') */
  languageCode?: string;

  /** Approximate account age in days */
  accountAgeDays?: number;
}

/**
 * Parameters for creating enhanced approval record
 */
export interface CreateApprovalEnhancedParams {
  userId: number;
  messageIds: number[];
  approvalMode: ApprovalMode;
  introductionText?: string;
  telegramAccountAgeDays?: number;
  telegramUsername?: string;
  telegramIsPremium?: boolean;
  telegramLanguageCode?: string;
}
