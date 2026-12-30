// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { BotContext } from "../middleware/auth";
import { logger } from "../../utils/logger";
import { queryMany } from "../../db";
import { getFileDataForMessage } from "./mediaService";
import { delay } from "../../utils/time";
import {
  InputMediaPhoto,
  InputMediaVideo,
  InputMediaDocument,
} from "grammy/types";

/**
 * Archive Delivery Service - Shared logic for delivering archive files
 * Used by both payment flow and voucher redemption flow
 */

// Timing constants (same as original implementation)
const MEDIA_GROUP_BATCH_DELAY_MS = 500;
const INDIVIDUAL_MEDIA_DELAY_MS = 300;

/**
 * Get archive messages with optional timestamp and category filters
 *
 * @param timestampFilter - Only include messages created after this timestamp (for incremental purchases)
 * @param categoryFilter - Only include messages of this type (for category purchases)
 * @returns Array of message records
 */
export async function getArchiveMessagesForPurchase(
  timestampFilter?: Date,
  categoryFilter?: string
): Promise<any[]> {
  let sql = `
    SELECT m.*
    FROM messages m
    JOIN files f ON m.file_id = f.id
    WHERE m.file_id IS NOT NULL
      AND m.type != 'text'
      AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
  `;

  const params: any[] = [];

  if (timestampFilter) {
    params.push(timestampFilter);
    sql += ` AND m.created_at > $${params.length}`;
  }

  if (categoryFilter) {
    params.push(categoryFilter);
    sql += ` AND m.type = $${params.length}`;
  }

  sql += ` ORDER BY m.created_at DESC`;

  return queryMany<any>(sql, params);
}

/**
 * Deliver archive files to user
 *
 * Sends files in batches with rate limiting:
 * - Groupable media (photo/video/document): batches of 10 with 500ms delays
 * - Non-groupable media (audio/voice/animation/video_note/sticker): individual with 300ms delays
 *
 * @param ctx - Telegraf context
 * @param messages - Array of message records to deliver
 * @returns Object with success and failed counts
 */
export async function deliverArchiveFiles(
  ctx: BotContext,
  messages: any[]
): Promise<{ successCount: number; failedCount: number }> {
  let successCount = 0;
  let failedCount = 0;

  // Group messages by type
  const mediaGroupTypes = ["photo", "video", "document"];
  const groupableMessages = messages.filter((m) =>
    mediaGroupTypes.includes(m.type)
  );
  const otherMessages = messages.filter(
    (m) => !mediaGroupTypes.includes(m.type)
  );

  // Send groupable media in batches of 10
  for (let i = 0; i < groupableMessages.length; i += 10) {
    const batch = groupableMessages.slice(i, i + 10);

    try {
      const mediaGroup: (
        | InputMediaPhoto
        | InputMediaVideo
        | InputMediaDocument
      )[] = [];

      for (const message of batch) {
        const fileData = await getFileDataForMessage(message);
        if (!fileData || !fileData.file_id) {
          failedCount++;
          continue;
        }

        const fileId = fileData.file_id;
        const caption = message.caption || undefined;

        if (message.type === "photo") {
          mediaGroup.push({
            type: "photo" as const,
            media: fileId,
            caption,
            parse_mode: "HTML" as const,
          });
        } else if (message.type === "video") {
          mediaGroup.push({
            type: "video" as const,
            media: fileId,
            caption,
            parse_mode: "HTML" as const,
          });
        } else if (message.type === "document") {
          mediaGroup.push({
            type: "document" as const,
            media: fileId,
            caption,
            parse_mode: "HTML" as const,
          });
        }
      }

      if (mediaGroup.length > 0) {
        await ctx.api.sendMediaGroup(ctx.chat!.id, mediaGroup as any);
        successCount += mediaGroup.length;
        await delay(MEDIA_GROUP_BATCH_DELAY_MS);
      }
    } catch (error) {
      logger.error("Failed to send media group batch", { error });
      failedCount += batch.length;
    }
  }

  // Send non-groupable media individually
  for (const message of otherMessages) {
    const fileData = await getFileDataForMessage(message);
    if (!fileData || !fileData.file_id) {
      failedCount++;
      continue;
    }

    const fileId = fileData.file_id;

    try {
      const caption = message.caption || undefined;
      const mediaOptions: { caption?: string } = { caption };

      switch (message.type) {
        case "audio":
          await ctx.api.sendAudio(ctx.chat!.id, fileId, mediaOptions);
          break;
        case "voice":
          await ctx.api.sendVoice(ctx.chat!.id, fileId, mediaOptions);
          break;
        case "animation":
          await ctx.api.sendAnimation(ctx.chat!.id, fileId, mediaOptions);
          break;
        case "video_note":
          await ctx.api.sendVideoNote(ctx.chat!.id, fileId, {});
          break;
        case "sticker":
          await ctx.api.sendSticker(ctx.chat!.id, fileId, {});
          break;
      }

      successCount++;
      await delay(INDIVIDUAL_MEDIA_DELAY_MS);
    } catch (error) {
      logger.error(`Failed to send ${message.type} file`, { error });
      failedCount++;
    }
  }

  return { successCount, failedCount };
}
