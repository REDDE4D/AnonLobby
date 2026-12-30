// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Media-group progress UI helpers: batched delete-with-logging and the
 * "processing…" progress message that's edited in place as an album buffers.
 * Extracted from processor.ts; no behavior change.
 */

import { Message as TelegramMessage } from "grammy/types";
import { Api } from "grammy";
import { logger } from "../../../../utils/logger";

/**
 * Helper to delete messages with batched error logging
 * Reduces log spam when many deletions fail
 */
export async function deleteMessagesWithBatchedLogging(
  telegram: Api,
  chatId: number,
  messages: TelegramMessage[]
): Promise<void> {
  const results = await Promise.allSettled(
    messages.map((msg) =>
      telegram.deleteMessage(chatId, msg.message_id)
    )
  );

  // Count and batch log failures instead of individual logging
  const failures = results.filter((r) => r.status === "rejected");
  if (failures.length > 0) {
    logger.warn(
      `[MEDIA_GROUP] Failed to delete ${failures.length}/${messages.length} messages`,
      {
        chatId,
        totalMessages: messages.length,
        failures: failures.length,
        // Only log first few errors to avoid spam
        sampleErrors: failures.slice(0, 3).map((r) => {
          if (r.status === "rejected") {
            return r.reason instanceof Error ? r.reason.message : String(r.reason);
          }
          return null;
        }),
      }
    );
  }
}

/**
 * Send or update progress message showing upload count
 * @returns message_id of the progress message, or undefined if failed
 */
export async function sendOrUpdateProgressMessage(
  telegram: Api,
  chatId: number,
  itemCount: number,
  existingMessageId?: number
): Promise<number | undefined> {
  const progressText = `📤 Uploading media... (${itemCount} item${
    itemCount !== 1 ? "s" : ""
  })`;

  try {
    if (existingMessageId) {
      // Edit existing message
      await telegram.editMessageText(
        chatId,
        existingMessageId,
        progressText
      );
      return existingMessageId;
    } else {
      // Send new message
      const msg = await telegram.sendMessage(chatId, progressText);
      return msg.message_id;
    }
  } catch (error) {
    const err = error as any;

    // Handle "message is not modified" error (content is identical)
    if (
      err?.description?.includes("message is not modified") ||
      err?.description?.includes("not modified")
    ) {
      return existingMessageId;
    }

    // Handle "message to edit not found" error
    if (
      err?.description?.includes("message to edit not found") ||
      err?.description?.includes("message not found")
    ) {
      logger.warn(
        `Progress message ${existingMessageId} not found, sending new one`
      );
      try {
        const msg = await telegram.sendMessage(chatId, progressText);
        return msg.message_id;
      } catch (fallbackError) {
        logger.error("Failed to send fallback progress message", {
          fallbackError,
        });
        return undefined;
      }
    }

    logger.error("Failed to update progress message", { error, existingMessageId });
    return existingMessageId;
  }
}

/**
 * Send final "PROCESSING" message with job ID
 */
export async function sendProcessingMessage(
  telegram: Api,
  chatId: number,
  itemCount: number,
  jobId?: string,
  progressMessageId?: number
): Promise<void> {
  const queueInfo = jobId ? `\nQueue: #${jobId}` : "";
  const mediaText = itemCount === 1 ? "Media" : `${itemCount} Media`;
  const finalText = `✅ ${mediaText} received - PROCESSING please wait${queueInfo}`;

  try {
    if (progressMessageId) {
      // Try to edit the existing progress message
      await telegram.editMessageText(
        chatId,
        progressMessageId,
        finalText
      );
    } else {
      // Send new message if no progress message exists
      await telegram.sendMessage(chatId, finalText);
    }
  } catch (error) {
    const err = error as any;
    // If edit fails, send a new message
    if (
      err?.description?.includes("message to edit not found") ||
      err?.description?.includes("message not found")
    ) {
      logger.warn("Progress message not found, sending new processing message");
      try {
        await telegram.sendMessage(chatId, finalText);
      } catch (fallbackError) {
        logger.error("Failed to send processing message", { fallbackError });
      }
    } else {
      logger.error("Failed to send processing message", { error });
    }
  }
}
