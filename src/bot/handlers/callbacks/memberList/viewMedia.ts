// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Member List View Media Actions
 * Handles viewing approval media from member list
 */

import { Composer } from "grammy";
import {
  Message,
  InputMediaPhoto,
  InputMediaVideo,
  InputMediaDocument,
} from "grammy/types";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { delay } from "../../../../utils/time";
import { safeAnswerCallback, approvalMediaMessages } from "../shared/helpers";
import { getUserById } from "../../../services/user";
import { getPendingApproval } from "../../../services/approvalService";
import { getFileDataForMessage } from "../../../services/mediaService";
import { escapeHtml } from "../../../../utils/telegram";
import {
  MEDIA_GROUP_BATCH_DELAY_MS,
  INDIVIDUAL_MEDIA_DELAY_MS,
} from "./helpers";

export const memberListViewMedia = new Composer<BotContext>();

/**
 * Handle view media callback
 */
memberListViewMedia.callbackQuery(/^viewmedia:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1]);
  const approvalId = parseInt(ctx.match[2]);

  logger.debug(
    `View media callback triggered: userId=${userId}, approvalId=${approvalId}`
  );

  try {
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    const messageIds = JSON.parse(approval.message_ids) as number[];
    logger.debug(`Fetching ${messageIds.length} messages for viewing`);

    await safeAnswerCallback(
      ctx,
      `📱 Viewing ${messageIds.length} media items from ${user.alias}`
    );

    // Get the actual messages from the database
    const { getMessagesByIds } = await import("../../../services/mediaService");
    const messages = await getMessagesByIds(messageIds);

    if (messages.length === 0) {
      await ctx.api.sendMessage(
        ctx.chat!.id,
        `❌ <b>No Media Found</b>\n\n` +
          `Could not retrieve media for user ${user.alias}.\n` +
          `User ID: ${user.id}`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Send header message
    const sendOptions: { parse_mode: "HTML"; message_thread_id?: number } = {
      parse_mode: "HTML",
    };
    const message = ctx.callbackQuery?.message;
    const threadId =
      message && "message_thread_id" in message
        ? (message as Message.CommonMessage).message_thread_id
        : undefined;
    if (threadId) {
      sendOptions.message_thread_id = threadId;
    }

    const headerMsg = await ctx.api.sendMessage(
      ctx.chat!.id,
      `📱 <b>Initial Media from ${escapeHtml(user.alias!)}</b>\n\n` +
        `👤 User ID: ${user.id}\n` +
        `📊 Total items: ${messages.length}\n` +
        `📅 Submitted: ${new Date(
          messages[0].created_at
        ).toLocaleString()}\n\n` +
        `⬇️ <i>Media files below:</i>`,
      sendOptions
    );

    // Track message IDs for cleanup and failures
    const sentMessageIds: number[] = [headerMsg.message_id];
    let failedMediaCount = 0;
    const failedMediaTypes: string[] = [];

    // Group messages that can be sent as media groups
    const mediaGroupTypes = ["photo", "video", "document"];
    const groupableMessages = messages.filter((m) =>
      mediaGroupTypes.includes(m.type)
    );
    const otherMessages = messages.filter(
      (m) => !mediaGroupTypes.includes(m.type)
    );

    // Send groupable media in batches of 10 (Telegram's limit)
    for (let i = 0; i < groupableMessages.length; i += 10) {
      const batch = groupableMessages.slice(i, i + 10);

      if (batch.length === 0) continue;

      try {
        // Build media group
        const mediaGroup: (
          | InputMediaPhoto
          | InputMediaVideo
          | InputMediaDocument
        )[] = [];
        for (let j = 0; j < batch.length; j++) {
          const message = batch[j];

          const fileData = await getFileDataForMessage(message);
          if (!fileData) {
            logger.warn(`Message ${message.id} has no file data`);
            continue;
          }

          const fileId = fileData.file_id;
          if (!fileId) {
            logger.warn(`Message ${message.id} has no file_id in file_data`);
            continue;
          }

          // Add caption to first item only
          const caption =
            j === 0 && message.caption ? message.caption : undefined;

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
          const mediaOptions: { message_thread_id?: number } = {};
          if (threadId) {
            mediaOptions.message_thread_id = threadId;
          }

          const sentMessages = await ctx.api.sendMediaGroup(
            ctx.chat!.id,
            mediaGroup as any,
            mediaOptions
          );

          // Track all sent message IDs
          sentMessageIds.push(...sentMessages.map((m) => m.message_id));
          logger.debug(`Sent media group of ${mediaGroup.length} items`);

          // Add delay between batches to prevent rate limiting
          await delay(MEDIA_GROUP_BATCH_DELAY_MS);
        }
      } catch (error) {
        logger.error(`Failed to send media group batch`, {
          error: error instanceof Error ? error.message : error,
          batchSize: batch.length,
        });
        // Track failed media items
        failedMediaCount += batch.length;
        batch.forEach((m) => {
          if (!failedMediaTypes.includes(m.type)) {
            failedMediaTypes.push(m.type);
          }
        });
      }
    }

    // Send non-groupable media individually (audio, voice, animation, video_note)
    for (const message of otherMessages) {
      const fileData = await getFileDataForMessage(message);
      if (!fileData) {
        logger.warn(`Message ${message.id} has no file data`);
        continue;
      }

      const fileId = fileData.file_id;
      if (!fileId) {
        logger.warn(`Message ${message.id} has no file_id in file_data`);
        continue;
      }

      try {
        const caption = message.caption || undefined;
        const mediaOptions: { caption?: string; message_thread_id?: number } = {
          caption,
        };
        if (threadId) {
          mediaOptions.message_thread_id = threadId;
        }

        let sentMsg;
        switch (message.type) {
          case "audio":
            sentMsg = await ctx.api.sendAudio(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "voice":
            sentMsg = await ctx.api.sendVoice(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "animation":
            sentMsg = await ctx.api.sendAnimation(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "video_note":
            sentMsg = await ctx.api.sendVideoNote(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "sticker":
            sentMsg = await ctx.api.sendSticker(
              ctx.chat!.id,
              fileId,
              threadId ? { message_thread_id: threadId } : {}
            );
            break;
          default:
            logger.warn(`Unknown message type: ${message.type}`);
        }

        if (sentMsg) {
          sentMessageIds.push(sentMsg.message_id);
          logger.debug(`Sent ${message.type} file for message ${message.id}`);

          // Add delay between individual media items to prevent rate limiting
          await delay(INDIVIDUAL_MEDIA_DELAY_MS);
        }
      } catch (error) {
        logger.error(`Failed to send media file for message ${message.id}`, {
          error: error instanceof Error ? error.message : error,
          messageType: message.type,
        });
        // Track failed media items
        failedMediaCount++;
        if (!failedMediaTypes.includes(message.type)) {
          failedMediaTypes.push(message.type);
        }
      }
    }

    // Store message IDs for cleanup after decision (append to existing if viewed multiple times)
    const existingMessages = approvalMediaMessages.get(approvalId) || [];
    const allMessageIds = [...existingMessages, ...sentMessageIds];
    approvalMediaMessages.set(approvalId, allMessageIds);

    logger.info(
      `[VIEW MEDIA] Stored ${sentMessageIds.length} message IDs in cache for approval ${approvalId}. ` +
        `Total cached: ${allMessageIds.length} (${existingMessages.length} existing + ${sentMessageIds.length} new). ` +
        `Message IDs: [${sentMessageIds.join(", ")}]`
    );

    // Always save to topic_messages table for cleanup fallback
    const { getAdminGroupChatId, getApprovalTopicId } = await import("../../../../utils/dynamicSettings");
    const adminGroupChatId = getAdminGroupChatId();
    if (adminGroupChatId) {
      // Use thread ID if available, otherwise use 0 (no topic)
      const approvalTopicIdStr = getApprovalTopicId();
      const topicId = approvalTopicIdStr ? parseInt(approvalTopicIdStr, 10) : (threadId ? threadId : 0);

      // Save to database even when topicId is 0 (no topic configured)
      // The approval_id is what matters for cleanup, not the topicId
      const { saveTopicMessage } = await import("../../../../db/index");
      let savedCount = 0;
      let failedCount = 0;
      for (const messageId of sentMessageIds) {
        try {
          await saveTopicMessage(
            messageId,
            parseInt(adminGroupChatId, 10),
            topicId,
            "approval",
            { approvalId }
          );
          savedCount++;
        } catch (error) {
          failedCount++;
          logger.error(`[VIEW MEDIA] Failed to save topic message ${messageId}`, {
            error,
            approvalId,
          });
        }
      }
      logger.info(
        `[VIEW MEDIA] Saved ${savedCount} preview messages to topic_messages table with approval_id=${approvalId}, topic_id=${topicId} (${failedCount} failed)`
      );
    }

    logger.info(
      `[VIEW MEDIA] ✅ Displayed ${messages.length} media files for approval ${approvalId} (${sentMessageIds.length} messages sent, ${failedMediaCount} failed)`
    );

    // Send summary message if there were failures
    if (failedMediaCount > 0) {
      const summaryOptions: { parse_mode: "HTML"; message_thread_id?: number } =
        {
          parse_mode: "HTML",
        };
      if (threadId) {
        summaryOptions.message_thread_id = threadId;
      }

      await ctx.api.sendMessage(
        ctx.chat!.id,
        `⚠️ <b>Media Display Summary</b>\n\n` +
          `✅ Successfully sent: ${messages.length - failedMediaCount}/${
            messages.length
          } media items\n` +
          `❌ Failed to send: ${failedMediaCount} media items\n\n` +
          `Failed types: ${failedMediaTypes.join(", ")}\n\n` +
          `<i>Failed media may have been deleted or corrupted. Check logs for details.</i>`,
        summaryOptions
      );
    }
  } catch (error) {
    logger.error("Error in viewmedia callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
    });
    await safeAnswerCallback(ctx, "❌ Error viewing media");
  }
});
