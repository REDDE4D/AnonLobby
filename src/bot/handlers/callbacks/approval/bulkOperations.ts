// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { auditApprovalAction } from "../../../../utils/auditLog";
import { escapeHtml } from "../../../../utils/telegram";
import { logger } from "../../../../utils/logger";
import {
  updateApprovalStatus,
  approveUserWithCapacityCheck,
} from "../../../services/approvalService";
import { getUserById, getActiveUserCount } from "../../../services/user";
import { settingsManager } from "../../../../utils/settingsManager";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
} from "../shared/helpers";
import { getTimeAgo } from "../shared/utilities";
import {
  relayInitialMediaToLobby,
  sendApprovalWelcomeMessage,
} from "../shared/mediaRelay";

export const bulkOperations = new Composer<BotContext>();

/**
 * Handle remove single approval callback
 * Format: remove_approval:approvalId
 */
bulkOperations.callbackQuery(/^remove_approval:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  // Authorization check: mods and admins can remove approvals
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized removal attempt", {
      userId: user.id,
      role: user.role,
      approvalId,
    });
    return;
  }

  try {
    const { deletePendingApproval, getPendingApproval } = await import(
      "../../../services/approvalService"
    );
    const { getUserById } = await import("../../../services/user");

    // Get approval before deleting
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    const approvalUser = await getUserById(approval.user_id);
    const userAlias = approvalUser?.alias || `User #${approval.user_id}`;

    // Delete the approval
    const deleted = await deletePendingApproval(approvalId);
    if (deleted) {
      await safeAnswerCallback(ctx, `✅ Removed approval for ${userAlias}`);
      logger.info(`Approval ${approvalId} removed by ${user.alias}`);

      // Update the message to remove the deleted approval from the list
      await ctx.answerCallbackQuery();

      // Refresh the list
      const { getAllPendingApprovals } = await import(
        "../../../services/approvalService"
      );
      const { InlineKeyboard } = await import("grammy");
      const { escapeHtml } = await import("../../../../utils/telegram");

      const pendingApprovals = await getAllPendingApprovals();

      if (pendingApprovals.length === 0) {
        await safeEditMessageText(
          ctx,
          "✅ No pending approval requests found.",
          {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard()
              .text("⬅️ Back", "admin_action:pending")
              .text("❌ Close", "admin_action:close"),
          }
        );
        return;
      }

      let message = `📋 <b>Pending Approval Requests</b>\n\n`;
      message += `Found ${pendingApprovals.length} pending approval${
        pendingApprovals.length > 1 ? "s" : ""
      }:\n\n`;

      const keyboard = new InlineKeyboard();

      for (const approval of pendingApprovals) {
        const aUser = await getUserById(approval.user_id);
        const aUserAlias = aUser?.alias || `User #${approval.user_id}`;
        const messageIds = JSON.parse(approval.message_ids);
        const timeAgo = getTimeAgo(approval.created_at);

        message += `• ${escapeHtml(aUserAlias)} - ${
          messageIds.length
        } media (${timeAgo})\n`;

        keyboard
          .text(`🗑️ Remove ${aUserAlias}`, `remove_approval:${approval.id}`)
          .row();
      }

      keyboard
        .text("✅ Accept All", "approve_all_approvals")
        .text("🗑️ Remove All", "remove_all_approvals")
        .row()
        .text("⭅️ Back", "admin_action:pending")
        .text("❌ Close", "admin_action:close");

      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
      });
    } else {
      await safeAnswerCallback(ctx, "❌ Failed to remove approval");
    }
  } catch (error) {
    logger.error("Error removing approval", { error, approvalId });
    await safeAnswerCallback(ctx, "❌ Error removing approval");
  }
});

/**
 * Handle remove all approvals callback
 */
bulkOperations.callbackQuery("remove_all_approvals", async (ctx) => {
  const user = ctx.dbUser!;

  // Authorization check: mods and admins can remove all approvals
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized remove all attempt", {
      userId: user.id,
      role: user.role,
    });
    return;
  }

  try {
    const { getAllPendingApprovals, deletePendingApproval } = await import(
      "../../../services/approvalService"
    );

    const pendingApprovals = await getAllPendingApprovals();

    if (pendingApprovals.length === 0) {
      await safeAnswerCallback(ctx, "✅ No pending approvals to remove");
      const { InlineKeyboard: IK1 } = await import("grammy");
      await safeEditMessageText(ctx, "✅ No pending approval requests found.", {
        parse_mode: "HTML",
        reply_markup: new IK1()
          .text("⬅️ Back", "admin_action:pending")
          .text("❌ Close", "admin_action:close"),
      });
      return;
    }

    let deletedCount = 0;
    for (const approval of pendingApprovals) {
      const deleted = await deletePendingApproval(approval.id);
      if (deleted) {
        deletedCount++;
      }
    }

    await safeAnswerCallback(
      ctx,
      `✅ Removed ${deletedCount} approval${deletedCount > 1 ? "s" : ""}`
    );
    logger.info(
      `All ${deletedCount} pending approvals removed by ${user.alias}`
    );

    const { InlineKeyboard: IK2 } = await import("grammy");
    await safeEditMessageText(
      ctx,
      `✅ <b>All Pending Approvals Removed</b>\n\n` +
        `${deletedCount} approval request${
          deletedCount > 1 ? "s" : ""
        } removed by @${ctx.from?.username || ctx.from?.id}`,
      {
        parse_mode: "HTML",
        reply_markup: new IK2()
          .text("⬅️ Back", "admin_action:pending")
          .text("❌ Close", "admin_action:close"),
      }
    );
  } catch (error) {
    logger.error("Error removing all approvals", { error });
    await safeAnswerCallback(ctx, "❌ Error removing approvals");
  }
});

/**
 * Handle approve all approvals callback
 */
bulkOperations.callbackQuery("approve_all_approvals", async (ctx) => {
  const user = ctx.dbUser!;

  // Authorization check: mods and admins can approve all approvals
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized approve all attempt", {
      userId: user.id,
      role: user.role,
    });
    return;
  }

  try {
    const { getAllPendingApprovals } = await import(
      "../../../services/approvalService"
    );

    const pendingApprovals = await getAllPendingApprovals();

    if (pendingApprovals.length === 0) {
      await safeAnswerCallback(ctx, "✅ No pending approvals to accept");
      const { InlineKeyboard: IK3 } = await import("grammy");
      await safeEditMessageText(ctx, "✅ No pending approval requests found.", {
        parse_mode: "HTML",
        reply_markup: new IK3()
          .text("⬅️ Back", "admin_action:pending")
          .text("❌ Close", "admin_action:close"),
      });
      return;
    }

    // Check lobby capacity
    const activeCount = await getActiveUserCount();
    const maxLobbySize = settingsManager.getMaxLobbySize();

    // 0 means unlimited
    if (maxLobbySize > 0 && activeCount >= maxLobbySize) {
      await safeAnswerCallback(ctx, `❌ Lobby is full (${activeCount}/${maxLobbySize})`);
      const { InlineKeyboard: IK4 } = await import("grammy");
      await safeEditMessageText(
        ctx,
        `⚠️ <b>Cannot Approve Users</b>\n\n` +
          `Lobby is full (${activeCount}/${maxLobbySize} users).\n` +
          `Cannot approve new members until space is available.\n\n` +
          `<b>${pendingApprovals.length}</b> approval${pendingApprovals.length > 1 ? "s" : ""} remain pending.`,
        {
          parse_mode: "HTML",
          reply_markup: new IK4()
            .text("⬅️ Back", "admin_action:pending")
            .text("❌ Close", "admin_action:close"),
        }
      );
      return;
    }

    // Update message to show progress
    const { InlineKeyboard: IK5 } = await import("grammy");
    await safeEditMessageText(
      ctx,
      `⏳ <b>Approving All Users...</b>\n\n` +
        `Processing ${pendingApprovals.length} approval${
          pendingApprovals.length > 1 ? "s" : ""
        }...\n\n` +
        `<i>This may take a moment.</i>`,
      { parse_mode: "HTML" }
    );

    await safeAnswerCallback(ctx, "⏳ Processing...");

    let approvedCount = 0;
    let failedCount = 0;
    let skippedForCapacity = 0;
    const failedUsers: string[] = [];
    const totalCount = pendingApprovals.length;
    let processed = 0;

    // Helper function to create progress bar
    const createProgressBar = (current: number, total: number, length: number = 20): string => {
      const percentage = (current / total) * 100;
      const filled = Math.round((percentage / 100) * length);
      const empty = length - filled;
      return "█".repeat(filled) + "░".repeat(empty) + ` ${Math.round(percentage)}%`;
    };

    // Process each approval
    for (const approval of pendingApprovals) {
      try {
        // Use the same logic as the individual approve callback
        const approvalUser = await getUserById(approval.user_id);
        if (!approvalUser) {
          logger.warn(
            `User ${approval.user_id} not found for approval ${approval.id}`
          );
          failedCount++;
          failedUsers.push(`User #${approval.user_id}`);
          processed++;
          continue;
        }

        // Update approval status with optimistic locking
        const updatedApproval = await updateApprovalStatus(
          approval.id,
          "approved",
          user.id
        );
        if (!updatedApproval) {
          // Already processed
          logger.warn(
            `Approval ${approval.id} was already processed (race condition)`
          );
          processed++;
          continue;
        }

        // Atomically check capacity AND set is_approved flag
        // This prevents race conditions where concurrent approvals exceed capacity
        const approvalResult = await approveUserWithCapacityCheck(approval.user_id);

        if (!approvalResult.success) {
          if (approvalResult.reason === "capacity_full") {
            // Capacity full - revert approval status back to pending
            const { query } = await import("../../../../db");
            await query(
              `UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`,
              [approval.id]
            );
            // Skip remaining approvals due to capacity
            skippedForCapacity = totalCount - processed;
            logger.info(
              `Bulk approve stopped at capacity: ${approvedCount} approved, ${skippedForCapacity} skipped`
            );
            break;
          }
          // already_approved - verify it's actually true
          logger.debug(`User ${approval.user_id} reported as already approved - verifying`);
        }

        // CRITICAL: Re-fetch user and verify is_approved = TRUE
        // This catches cases where the approval silently failed
        const verifiedUser = await getUserById(approval.user_id);
        if (!verifiedUser?.is_approved) {
          logger.error(
            `[BULK-APPROVAL] CRITICAL: User ${approval.user_id} does not have is_approved=TRUE after approval! ` +
            `approvalResult.success=${approvalResult.success}, reason=${approvalResult.reason}`
          );

          // Revert the approval status
          const { query } = await import("../../../../db");
          await query(
            `UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`,
            [approval.id]
          );

          failedCount++;
          failedUsers.push(approvalUser.alias || `User #${approval.user_id}`);
          processed++;
          continue;
        }

        // Log audit - use verifiedUser which has the updated is_approved state
        await auditApprovalAction(
          user.alias!,
          verifiedUser.id,
          "approved",
          verifiedUser.alias || undefined,
          verifiedUser.telegram_id
        );

        approvedCount++;
        processed++;

        // Update progress every 10 approvals
        if (processed % 10 === 0 || processed === totalCount) {
          await safeEditMessageText(
            ctx,
            `⏳ <b>Approving All Users...</b>\n\n` +
              `Progress: ${processed}/${totalCount} (${Math.round(
                (processed / totalCount) * 100
              )}%)\n` +
              `${createProgressBar(processed, totalCount, 20)}\n\n` +
              `✅ Approved: ${approvedCount}\n` +
              `❌ Failed: ${failedCount}`,
            { parse_mode: "HTML" }
          ).catch(() => {}); // Ignore edit failures
        }

        // Notify user and relay media asynchronously (don't block)
        // Use verifiedUser which has confirmed is_approved = TRUE
        const approvedUser = verifiedUser;
        (async () => {
          try {
            // Send welcome message with rules
            await sendApprovalWelcomeMessage(
              ctx.api,
              approvedUser.telegram_id
            );

            // Sync lobby topics for the newly approved user (if topics enabled)
            const { settingsManager: sm } = await import("../../../../utils/settingsManager");
            if (sm.getTopicsEnabled()) {
              try {
                const topicService = await import("../../../services/topicService");
                const { roleCache } = await import("../../../services/roleService");
                const userRole = approvedUser.role_id ? roleCache.getById(approvedUser.role_id) : null;
                const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;
                await topicService.syncAllTopicsForUser(ctx.api, approvedUser.telegram_id, approvedUser.id, isStaff, approvedUser.is_whitelisted ?? false);
                logger.info(`Synced lobby topics for bulk-approved user ${approvedUser.id}`);
              } catch (topicError) {
                logger.error("Failed to sync topics for bulk-approved user", {
                  userId: approvedUser.id,
                  error: topicError instanceof Error ? topicError.message : topicError,
                });
              }
            }

            // Relay user's initial media to the lobby
            const { getMessagesByIds } = await import(
              "../../../services/mediaService"
            );
            const { getRecipientsForRelay } = await import(
              "../../../services/user"
            );
            const { getRankEmoji } = await import("../../../services/rankService");

            const messageIds = JSON.parse(approval.message_ids) as number[];
            const messages = await getMessagesByIds(messageIds);

            if (messages.length > 0) {
              const recipients = await getRecipientsForRelay(approvedUser.id);
              const rankEmoji = getRankEmoji(approvedUser.reputation);

              // Determine default topic for initial media relay
              let defaultTopicId: number | null = null;
              const { settingsManager } = await import("../../../../utils/settingsManager");
              if (settingsManager.getTopicsEnabled()) {
                defaultTopicId = settingsManager.getDefaultRelayTopicId();
                if (!defaultTopicId) {
                  const topicService = await import("../../../services/topicService");
                  const topics = await topicService.getAllTopics();
                  const defaultTopic = topics.find((t) => !t.is_admin_only && !t.is_closed);
                  defaultTopicId = defaultTopic?.id ?? null;
                }
              }

              await relayInitialMediaToLobby(
                ctx.api,
                messages,
                approvedUser,
                recipients,
                rankEmoji,
                defaultTopicId
              );
            }
          } catch (error) {
            logger.error("Failed to relay initial media for approved user", {
              userId: approvedUser.id,
              error: error instanceof Error ? error.message : error,
            });
          }
        })().catch((error) => {
          logger.error("Uncaught error in async media relay", {
            error: error instanceof Error ? error.message : error,
            stack: error instanceof Error ? error.stack : undefined,
          });
        });
      } catch (error) {
        logger.error("Error approving user in bulk approve", {
          error: error instanceof Error ? error.message : error,
          approvalId: approval.id,
        });
        failedCount++;
        processed++;
        const approvalUser = await getUserById(approval.user_id);
        failedUsers.push(
          approvalUser?.alias || `User #${approval.user_id}`
        );
      }
    }

    logger.info(
      `Bulk approve completed: ${approvedCount} approved, ${failedCount} failed, ${skippedForCapacity} skipped (capacity) by ${user.alias}`
    );

    // Invalidate recipient cache so newly approved users can participate in relay immediately
    if (approvedCount > 0) {
      const { invalidateRecipientCache } = await import("../../../services/user");
      invalidateRecipientCache();
      logger.debug(`Invalidated recipient cache after bulk approving ${approvedCount} users`);
    }

    // Build success message
    let message = `✅ <b>Bulk Approval Complete</b>\n\n`;
    message += `✅ Approved: ${approvedCount} user${
      approvedCount !== 1 ? "s" : ""
    }\n`;
    if (failedCount > 0) {
      message += `❌ Failed: ${failedCount} user${failedCount !== 1 ? "s" : ""}\n`;
      if (failedUsers.length > 0) {
        message += `<b>Failed users:</b>\n`;
        failedUsers.forEach((userAlias) => {
          message += `• ${escapeHtml(userAlias)}\n`;
        });
      }
    }
    if (skippedForCapacity > 0) {
      message += `\n⚠️ <b>Skipped: ${skippedForCapacity}</b> (lobby at capacity)\n`;
      message += `<i>These approvals remain pending.</i>\n`;
    }
    message += `\nApproved by: @${ctx.from?.username || ctx.from?.id}`;

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: new IK5()
        .text("⬅️ Back", "admin_action:pending")
        .text("❌ Close", "admin_action:close"),
    });
  } catch (error) {
    logger.error("Error in approve all callback", { error });
    await safeAnswerCallback(ctx, "❌ Error approving users");

    const { InlineKeyboard: IK6 } = await import("grammy");
    await safeEditMessageText(
      ctx,
      `❌ <b>Bulk Approval Failed</b>\n\n` +
        `An error occurred while approving users.\n\n` +
        `Error: ${error instanceof Error ? error.message : "Unknown error"}`,
      {
        parse_mode: "HTML",
        reply_markup: new IK6()
          .text("⬅️ Back", "admin_action:pending")
          .text("❌ Close", "admin_action:close"),
      }
    );
  }
});
