// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Duplicate Detector Module
 *
 * Handles duplicate media detection and album tracking to prevent
 * users from sending the same content multiple times.
 */

import { Message as TelegramMessage } from "grammy/types";
import { BotContext } from "../auth";
import { MessageType } from "../../../types/database";
import {
  isMediaType,
  extractFileData,
  checkDuplicateFile,
  checkCrossUserDuplicateFile,
  checkPreviouslyRejectedMedia,
  findSimilarByPerceptualHash,
  findSimilarByFrameHashes,
} from "../../services/mediaService";
import { isWhitelisted } from "../../services/dedupeWhitelistService";
import { queryOne } from "../../../db";
import { logger } from "../../../utils/logger";
import { LRUCache } from "../../../utils/lruCache";
import { AlbumTracker, RELAY_CONFIG, CACHE_CONFIG } from "./types";
import { settingsManager } from "../../../utils/settingsManager";
import { isMediaBlocked } from "../../services/blockedMediaService";

/**
 * Store for tracking album count per user (resets after 5 minutes)
 */
const userAlbumTrackers = new LRUCache<number, AlbumTracker>({
  maxSize: CACHE_CONFIG.SMALL_MAX_SIZE,
  ttlMs: CACHE_CONFIG.SHORT_TTL_MS, // 10 minutes
});

/**
 * Store for tracking which media group IDs we've already seen (to avoid counting duplicates)
 */
const processedMediaGroups = new LRUCache<string, boolean>({
  maxSize: CACHE_CONFIG.DEFAULT_MAX_SIZE,
  ttlMs: CACHE_CONFIG.SHORT_TTL_MS, // 10 minutes
});

/**
 * Interface for buffered media group messages
 */
export interface MediaGroupBuffer {
  messages: TelegramMessage[];
  timer: NodeJS.Timeout | null;
  userId: number;
  messageType: import("../../../types/database").MessageType;
  ctx?: BotContext;
  firstMessageTime?: number;
}

/**
 * Store for buffering media group messages before relaying
 * Key: media_group_id
 */
const mediaGroupBuffers = new Map<string, MediaGroupBuffer>();

// Start automatic cleanup for both caches
userAlbumTrackers.startAutoCleanup();
processedMediaGroups.startAutoCleanup();

/**
 * Get or update album tracker for a user
 */
function getAlbumTracker(userId: number): AlbumTracker {
  const now = Date.now();
  const existing = userAlbumTrackers.get(userId);

  // If tracker exists and is recent (within 5 minutes), return it
  if (
    existing &&
    now - existing.lastActivity < RELAY_CONFIG.ALBUM_COUNTER_RESET_MS
  ) {
    return existing;
  }

  // Create new tracker (count resets after 5 minutes)
  const newTracker: AlbumTracker = {
    count: 0,
    mediaGroups: new Set(),
    lastActivity: now,
  };
  userAlbumTrackers.set(userId, newTracker);
  return newTracker;
}

/**
 * Register a new album for a user and get the album number
 */
export function registerAlbum(userId: number, mediaGroupId: string): number {
  const tracker = getAlbumTracker(userId);
  tracker.lastActivity = Date.now();

  // If this media group hasn't been seen before, increment count
  if (!tracker.mediaGroups.has(mediaGroupId)) {
    tracker.mediaGroups.add(mediaGroupId);
    tracker.count++;
  }

  userAlbumTrackers.set(userId, tracker);
  return tracker.count;
}

/**
 * Check if a media group has been processed
 */
export function isMediaGroupProcessed(mediaGroupId: string): boolean {
  return processedMediaGroups.has(mediaGroupId);
}

/**
 * Mark a media group as processed
 */
export function markMediaGroupAsProcessed(mediaGroupId: string): void {
  processedMediaGroups.set(mediaGroupId, true);
}

/**
 * Check for duplicate media files
 * Returns true if duplicate detected, false otherwise
 */
export async function checkForDuplicateMedia(
  userId: number,
  msg: TelegramMessage,
  messageType: MessageType
): Promise<boolean> {
  // Check if duplicate detection is enabled
  if (!settingsManager.getDuplicateDetectionEnabled()) {
    return false; // Detection disabled, allow all media
  }

  if (!isMediaType(messageType)) {
    return false; // Not media, can't be duplicate
  }

  const fileData = extractFileData(msg);
  if (fileData && fileData.file_unique_id) {
    const windowMinutes = settingsManager.getDuplicateDetectionWindowMinutes();
    const windowDays = settingsManager.getDuplicateDetectionWindowDays();
    const duplicate = await checkDuplicateFile(
      userId,
      fileData.file_unique_id,
      windowMinutes,
      windowDays
    );
    return duplicate !== null;
  }

  return false;
}

/**
 * Check if media was previously submitted and rejected (soft-deleted).
 * Only applies during initial media collection for re-applying users.
 * Returns true if the media was previously rejected, false otherwise.
 */
export async function checkForPreviouslyRejectedMedia(
  userId: number,
  msg: TelegramMessage,
  messageType: MessageType
): Promise<boolean> {
  if (!isMediaType(messageType)) {
    return false;
  }

  const fileData = extractFileData(msg);
  if (fileData && fileData.file_unique_id) {
    const previouslyRejected = await checkPreviouslyRejectedMedia(
      userId,
      fileData.file_unique_id
    );
    return previouslyRejected !== null;
  }

  return false;
}

/**
 * Check if media is blocked globally by admin
 * Returns true if blocked, false otherwise
 */
export async function checkForBlockedMedia(
  msg: TelegramMessage,
  messageType: MessageType
): Promise<boolean> {
  if (!isMediaType(messageType)) {
    return false; // Not media, can't be blocked
  }

  const fileData = extractFileData(msg);
  if (fileData && fileData.file_unique_id) {
    const blocked = await isMediaBlocked(fileData.file_unique_id);
    return blocked !== null;
  }

  return false;
}

/**
 * Check if message was forwarded from the bot itself
 */
export function isForwardedFromBot(
  ctx: BotContext,
  msg: TelegramMessage
): boolean {
  const botId = ctx.me?.id;
  if (!botId) return false;

  // Check if message has forward information
  if ("forward_from" in msg && msg.forward_from && "id" in (msg.forward_from as any)) {
    if ((msg.forward_from as any).id === botId) {
      return true;
    }
  }

  if ("forward_from_chat" in msg && msg.forward_from_chat && "id" in (msg.forward_from_chat as any)) {
    if ((msg.forward_from_chat as any).id === botId) {
      return true;
    }
  }

  return false;
}

/**
 * Add a message to the media group buffer
 * Returns true if this is the first message (buffer was just created)
 */
export function addToMediaGroupBuffer(
  mediaGroupId: string,
  message: TelegramMessage,
  userId: number,
  messageType: MessageType,
  ctx?: BotContext
): boolean {
  const existing = mediaGroupBuffers.get(mediaGroupId);
  const timestamp = Date.now();

  if (existing) {
    existing.messages.push(message);
    // Update ctx to use the latest one
    if (ctx) {
      existing.ctx = ctx;
    }
    const firstMessageTime = existing.firstMessageTime || timestamp;
    const timeSinceFirst = timestamp - firstMessageTime;
    logger.debug(
      `[BUFFER] Added to existing buffer: mediaGroupId=${mediaGroupId}, ` +
        `messageId=${message.message_id}, bufferSize=${existing.messages.length}, ` +
        `timeSinceFirst=${timeSinceFirst}ms`
    );
    return false;
  }

  // Create new buffer - will be processed by timeout
  const newBuffer: MediaGroupBuffer = {
    messages: [message],
    timer: null, // Will be set by caller
    userId,
    messageType,
    ctx,
    firstMessageTime: timestamp,
  };
  mediaGroupBuffers.set(mediaGroupId, newBuffer);

  logger.debug(
    `[BUFFER] Created new buffer: mediaGroupId=${mediaGroupId}, ` +
      `messageId=${message.message_id}, userId=${userId}`
  );

  return true;
}

/**
 * Get buffered messages for a media group
 */
export function getMediaGroupBuffer(
  mediaGroupId: string
): MediaGroupBuffer | undefined {
  return mediaGroupBuffers.get(mediaGroupId);
}

/**
 * Clear media group buffer and cancel timer
 */
export function clearMediaGroupBuffer(mediaGroupId: string): void {
  const buffer = mediaGroupBuffers.get(mediaGroupId);
  if (buffer && buffer.timer) {
    clearTimeout(buffer.timer);
  }
  mediaGroupBuffers.delete(mediaGroupId);
}

/**
 * Set timer for media group buffer
 */
export function setMediaGroupBufferTimer(
  mediaGroupId: string,
  timer: NodeJS.Timeout
): void {
  const buffer = mediaGroupBuffers.get(mediaGroupId);
  if (buffer) {
    // Clear old timer if exists
    if (buffer.timer) {
      clearTimeout(buffer.timer);
    }
    buffer.timer = timer;
  }
}

export type CrossUserDuplicateAction =
  | "silent_block"
  | "block_no_quota"
  | "block_and_flag";

export interface DuplicateResult {
  /** 0 = self-dupe, 1 = cross-user file_unique_id, 2 = cross-user perceptual hash. */
  tier: 0 | 1 | 2;
  /** Database id of the previous message that matched (tiers 0, 1, and 2). */
  previousMessageId: number;
  /** Database id of the matched FILE (tiers 1 and 2). Used by the dispute callback. */
  previousFileId?: number;
  /** Action to take. Tier 0 is always 'silent_block' (legacy behavior). */
  action: CrossUserDuplicateAction;
}

/**
 * Optional context for tier-2 evaluation. The caller computes the new file's
 * pHash (image) or frame hashes (video) before calling.
 *
 * Phase 2 introduced the image shape; Phase 3 adds the video shape. In Phase 2
 * the relay call site does not actually pass either shape (tier 2 is async-only
 * — hashes are computed after relay, caught on the *next* sighting). The
 * parameter is reserved for future inline hashing if perf permits.
 */
export type DuplicateTier2Context =
  | { newFileId: number; newPhash: Buffer }
  | { newFileId: number; newFrameHashes: Buffer[] };

/**
 * Tiered duplicate evaluator. Returns the first tier that matches, or null
 * if no duplicate was found.
 *
 * Tier 0: per-user file_unique_id (existing behavior).
 * Tier 1: cross-user file_unique_id within configurable window.
 * Tier 2: cross-user perceptual hash (images only). Requires the caller to
 *         pass `tier2Ctx` with the precomputed hash; without it, tier 2 is
 *         skipped. In Phase 2, hashes are computed async after relay so the
 *         relay-time call site does not pass `tier2Ctx` — tier 2 only catches
 *         the *next* sighting of a near-duplicate. The parameter is reserved
 *         for future inline hashing.
 */
export async function evaluateDuplicate(
  userId: number,
  msg: TelegramMessage,
  messageType: MessageType,
  tier2Ctx?: DuplicateTier2Context
): Promise<DuplicateResult | null> {
  if (!isMediaType(messageType)) return null;

  const fileData = extractFileData(msg);
  if (!fileData || !fileData.file_unique_id) return null;

  // Tier 0: per-user (existing behavior).
  if (settingsManager.getDuplicateDetectionEnabled()) {
    const selfHit = await checkDuplicateFile(
      userId,
      fileData.file_unique_id,
      settingsManager.getDuplicateDetectionWindowMinutes(),
      settingsManager.getDuplicateDetectionWindowDays()
    );
    if (selfHit) {
      return {
        tier: 0,
        previousMessageId: (selfHit as any).id,
        action: "silent_block",
      };
    }
  }

  // Tier 1: cross-user file_unique_id.
  if (settingsManager.getCrossUserDuplicateEnabled()) {
    const crossHit = await checkCrossUserDuplicateFile(
      fileData.file_unique_id,
      settingsManager.getCrossUserDuplicateWindowDays()
    );
    if (crossHit) {
      // Don't flag the user against themselves — that's tier 0 territory.
      if ((crossHit as any).sender_user_id === userId) {
        return {
          tier: 0,
          previousMessageId: (crossHit as any).id,
          action: "silent_block",
        };
      }
      return {
        tier: 1,
        previousMessageId: (crossHit as any).id,
        // The matched message row carries its file FK (messages.file_id ->
        // files.id). Propagate it so the dispute records previous_file_id and
        // the dashboard can render the source media. Without this the source
        // pane is permanently "Media no longer available".
        previousFileId: (crossHit as any).file_id ?? undefined,
        action: settingsManager.getCrossUserDuplicateAction(),
      };
    }
  }

  // Tier 2: perceptual hash. Images and videos take different lookup paths;
  // gate is the message type + presence of tier2Ctx + setting flag.
  if (
    tier2Ctx &&
    settingsManager.getPerceptualDedupeEnabled() &&
    (messageType === "photo" ||
      messageType === "video" ||
      messageType === "animation" ||
      messageType === "video_note")
  ) {
    let similar: { id: number } | null = null;
    if (messageType === "photo" && "newPhash" in tier2Ctx) {
      similar = await findSimilarByPerceptualHash(
        tier2Ctx.newPhash,
        settingsManager.getPerceptualDedupeWindowDays(),
        settingsManager.getPerceptualDedupeHammingThresholdImages(),
        tier2Ctx.newFileId
      );
    } else if (messageType !== "photo" && "newFrameHashes" in tier2Ctx) {
      similar = await findSimilarByFrameHashes(
        tier2Ctx.newFrameHashes,
        settingsManager.getPerceptualDedupeWindowDays(),
        settingsManager.getPerceptualDedupeHammingThresholdVideos(),
        tier2Ctx.newFileId
      );
    }
    if (similar) {
      const whitelisted = await isWhitelisted(tier2Ctx.newFileId, similar.id);
      if (!whitelisted) {
        const prevMsg = await queryOne<{ id: number }>(
          `SELECT id FROM messages
           WHERE file_id = $1
             AND (is_deleted IS NULL OR is_deleted = FALSE)
           ORDER BY created_at DESC
           LIMIT 1`,
          [similar.id]
        );
        if (prevMsg) {
          return {
            tier: 2,
            previousMessageId: prevMsg.id,
            previousFileId: similar.id,
            action: settingsManager.getCrossUserDuplicateAction(),
          };
        }
      }
    }
  }

  return null;
}
