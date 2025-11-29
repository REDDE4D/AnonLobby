import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { auditApprovalAction } from "../../../utils/auditLog";
import { escapeHtml } from "../../../utils/telegram";
import { logger } from "../../../utils/logger";
import {
  getPendingApproval,
  updateApprovalStatus,
} from "../../services/approvalService";
import { getUserById } from "../../services/user";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasAdminPermission,
  approvalMediaMessages,
} from "./shared/helpers";
import { getTimeAgo } from "./shared/utilities";
import {
  relayInitialMediaToLobby,
  sendApprovalWelcomeMessage,
} from "./shared/mediaRelay";

export const approvalCallbacks = new Composer<BotContext>();

async function cleanupApprovalMedia(
  ctx: BotContext,
  approvalId: number,
  chatId: number
): Promise<void> {
  const messageIds = approvalMediaMessages.get(approvalId);
  if (!messageIds || messageIds.length === 0) {
    logger.debug(`No media messages to cleanup for approval ${approvalId}`);
    return;
  }

  logger.debug(
    `Cleaning up ${messageIds.length} media messages for approval ${approvalId}`
  );

  // Delete all media messages
  for (const messageId of messageIds) {
    try {
      await ctx.telegram.deleteMessage(chatId, messageId);
    } catch (error) {
      // Ignore errors (message might already be deleted or too old)
      logger.debug(
        `Could not delete message ${messageId}: ${
          error instanceof Error ? error.message : error
        }`
      );
    }
  }

  // Remove from tracking
  approvalMediaMessages.delete(approvalId);
  logger.info(
    `Cleaned up ${messageIds.length} media messages for approval ${approvalId}`
  );
}

/**
 * Handle approve user callback
 * Format: approve:approvalId
 */
approvalCallbacks.action(/^approve:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  // Authorization check: only admins can approve users
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: admin access required");
    logger.warn("Unauthorized approval attempt", {
      userId: user.id,
      role: user.role,
      approvalId,
    });
    return;
  }

  logger.debug(
    `Approve callback triggered: approvalId=${approvalId}, user=${ctx.from?.id}`
  );

  try {
    // Get approval record
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      logger.warn(`Approval ${approvalId} not found`);
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    if (approval.status !== "pending") {
      logger.warn(`Approval ${approvalId} already ${approval.status}`);
      await safeAnswerCallback(ctx, `Already ${approval.status}`);
      return;
    }

    // Get user
    const user = await getUserById(approval.user_id);
    if (!user) {
      logger.warn(
        `User ${approval.user_id} not found for approval ${approvalId}`
      );
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    logger.info(`Processing approval for user ${user.id} (${user.alias})`);

    // Update approval status with optimistic locking (race condition protection)
    const updatedApproval = await updateApprovalStatus(approvalId, "approved");
    if (!updatedApproval) {
      // Approval was already processed by another admin (race condition)
      logger.warn(
        `Approval ${approvalId} was already processed (race condition detected)`
      );
      await safeAnswerCallback(ctx, "⚠️ Already processed by another admin");
      return;
    }
    logger.debug(`Updated approval ${approvalId} status to approved`);

    // Log audit
    const adminAlias =
      ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`;
    await auditApprovalAction(
      adminAlias,
      user.id,
      "approved",
      user.alias || undefined,
      user.telegram_id
    );

    // Update the message IMMEDIATELY (before relaying media)
    try {
      logger.debug(
        `Editing approval message, chat=${ctx.chat?.id}, message=${ctx.callbackQuery?.message?.message_id}`
      );

      await safeEditMessageText(
        ctx,
        `✅ <b>Approved</b>\n\n` +
          `👤 User: ${escapeHtml(user.alias || "Not set")}\n` +
          `🆔 User ID: ${user.id}\n` +
          `📱 Telegram ID: ${user.telegram_id}\n\n` +
          `Approved by: @${ctx.from?.username || ctx.from?.id}\n\n` +
          `<i>Relaying initial media to lobby...</i>`,
        { parse_mode: "HTML" }
      );
      logger.debug(`Successfully edited approval message`);
    } catch (e) {
      logger.error("Failed to edit approval message", {
        error: e instanceof Error ? e.message : e,
        errorType: e instanceof Error ? e.constructor.name : typeof e,
        chatId: ctx.chat?.id,
        messageId: ctx.callbackQuery?.message?.message_id,
      });
    }

    // Answer callback IMMEDIATELY
    await safeAnswerCallback(ctx, "✅ User approved");
    logger.info(
      `✅ User ${user.id} (${user.alias}) approved by ${
        ctx.from?.username || ctx.from?.id
      }`
    );

    // Cleanup media messages
    if (ctx.chat?.id) {
      await cleanupApprovalMedia(ctx, approvalId, ctx.chat.id);
    }

    // Notify user and relay media ASYNCHRONOUSLY (don't block the callback response)
    // This allows the next approval to be processed immediately
    (async () => {
      try {
        // Send welcome message with rules
        await sendApprovalWelcomeMessage(ctx.telegram, user.telegram_id);

        // Relay user's initial media to the lobby
        const { getMessagesByIds } = await import(
          "../../services/mediaService"
        );
        const { getRecipientsForRelay } = await import("../../services/user");
        const { getRankEmoji } = await import("../../services/rankService");

        const messageIds = JSON.parse(approval.message_ids) as number[];
        const messages = await getMessagesByIds(messageIds);

        if (messages.length > 0) {
          const recipients = await getRecipientsForRelay(user.id);
          const rankEmoji = getRankEmoji(user.reputation);

          await relayInitialMediaToLobby(
            ctx.telegram,
            messages,
            user,
            recipients,
            rankEmoji
          );
        }
      } catch (error) {
        logger.error("Failed to relay initial media for approved user", {
          userId: user.id,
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
    logger.error("Error in approve callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
      approvalId,
    });
    await safeAnswerCallback(ctx, "❌ Error approving user");
  }
});

/**
 * Handle reject user callback
 * Format: reject:approvalId
 */
approvalCallbacks.action(/^reject:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  // Authorization check: only admins can reject users
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: admin access required");
    logger.warn("Unauthorized rejection attempt", {
      userId: user.id,
      role: user.role,
      approvalId,
    });
    return;
  }

  logger.debug(
    `Reject callback triggered: approvalId=${approvalId}, user=${ctx.from?.id}`
  );

  try {
    // Get approval record
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      logger.warn(`Approval ${approvalId} not found`);
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    if (approval.status !== "pending") {
      logger.warn(`Approval ${approvalId} already ${approval.status}`);
      await safeAnswerCallback(ctx, `Already ${approval.status}`);
      return;
    }

    // Get user
    const user = await getUserById(approval.user_id);
    if (!user) {
      logger.warn(
        `User ${approval.user_id} not found for approval ${approvalId}`
      );
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    logger.info(`Processing rejection for user ${user.id} (${user.alias})`);

    // Update approval status with optimistic locking (race condition protection)
    const updatedApproval = await updateApprovalStatus(approvalId, "rejected");
    if (!updatedApproval) {
      // Approval was already processed by another admin (race condition)
      logger.warn(
        `Approval ${approvalId} was already processed (race condition detected)`
      );
      await safeAnswerCallback(ctx, "⚠️ Already processed by another admin");
      return;
    }
    logger.debug(`Updated approval ${approvalId} status to rejected`);

    // Log audit
    const adminAlias =
      ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`;
    await auditApprovalAction(
      adminAlias,
      user.id,
      "rejected",
      user.alias || undefined,
      user.telegram_id
    );

    // Notify user before deletion
    try {
      await ctx.telegram.sendMessage(
        user.telegram_id,
        `❌ <b>Application Rejected</b>\n\n` +
          `Your initial media submissions were rejected.\n` +
          `You can rejoin and try again by sending /start.`,
        { parse_mode: "HTML" }
      );
      logger.debug(`Notified user ${user.id} of rejection`);
    } catch (e) {
      logger.error("Failed to notify rejected user", {
        userId: user.id,
        error: e instanceof Error ? e.message : e,
      });
    }

    // Delete user from database
    const { deleteUser } = await import("../../services/user");
    try {
      await deleteUser(user.id);
      logger.info(`Deleted rejected user ${user.alias} (ID: ${user.id})`);
    } catch (e) {
      logger.error("Failed to delete rejected user", {
        userId: user.id,
        error: e instanceof Error ? e.message : e,
      });
    }

    // Update the message
    try {
      logger.debug(
        `Editing rejection message, chat=${ctx.chat?.id}, message=${ctx.callbackQuery?.message?.message_id}`
      );

      await safeEditMessageText(
        ctx,
        `❌ <b>Rejected</b>\n\n` +
          `👤 User: ${escapeHtml(user.alias || "Not set")}\n` +
          `🆔 User ID: ${user.id}\n` +
          `📱 Telegram ID: ${user.telegram_id}\n\n` +
          `Rejected by: @${ctx.from?.username || ctx.from?.id}`,
        { parse_mode: "HTML" }
      );
      logger.debug(`Successfully edited rejection message`);
    } catch (e) {
      logger.error("Failed to edit rejection message", {
        error: e instanceof Error ? e.message : e,
        errorType: e instanceof Error ? e.constructor.name : typeof e,
        chatId: ctx.chat?.id,
        messageId: ctx.callbackQuery?.message?.message_id,
      });
    }

    // Cleanup media messages
    if (ctx.chat?.id) {
      await cleanupApprovalMedia(ctx, approvalId, ctx.chat.id);
    }

    await safeAnswerCallback(ctx, "❌ User rejected");
    logger.info(
      `❌ User ${user.id} (${user.alias}) rejected by ${
        ctx.from?.username || ctx.from?.id
      }`
    );
  } catch (error) {
    logger.error("Error in reject callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
      approvalId,
    });
    await safeAnswerCallback(ctx, "❌ Error rejecting user");
  }
});

/**
 * Handle remove single approval callback
 * Format: remove_approval:approvalId
 */
approvalCallbacks.action(/^remove_approval:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  // Authorization check: only admins can remove approvals
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: admin access required");
    logger.warn("Unauthorized removal attempt", {
      userId: user.id,
      role: user.role,
      approvalId,
    });
    return;
  }

  try {
    const { deletePendingApproval, getPendingApproval } = await import(
      "../../services/approvalService"
    );
    const { getUserById } = await import("../../services/user");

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
      await ctx.answerCbQuery();

      // Refresh the list
      const { getAllPendingApprovals } = await import(
        "../../services/approvalService"
      );
      const { Markup } = await import("telegraf");
      const { escapeHtml } = await import("../../../utils/telegram");

      const pendingApprovals = await getAllPendingApprovals();

      if (pendingApprovals.length === 0) {
        const { Markup } = await import("telegraf");
        await safeEditMessageText(
          ctx,
          "✅ No pending approval requests found.",
          {
            parse_mode: "HTML",
            reply_markup: Markup.inlineKeyboard([
              [
                Markup.button.callback("⬅️ Back", "admin_action:pending"),
                Markup.button.callback("❌ Close", "admin_action:close"),
              ],
            ]).reply_markup,
          }
        );
        return;
      }

      let message = `📋 <b>Pending Approval Requests</b>\n\n`;
      message += `Found ${pendingApprovals.length} pending approval${
        pendingApprovals.length > 1 ? "s" : ""
      }:\n\n`;

      const buttons = [];

      for (const approval of pendingApprovals) {
        const aUser = await getUserById(approval.user_id);
        const aUserAlias = aUser?.alias || `User #${approval.user_id}`;
        const messageIds = JSON.parse(approval.message_ids);
        const timeAgo = getTimeAgo(approval.created_at);

        message += `• ${escapeHtml(aUserAlias)} - ${
          messageIds.length
        } media (${timeAgo})\n`;

        buttons.push([
          Markup.button.callback(
            `🗑️ Remove ${aUserAlias}`,
            `remove_approval:${approval.id}`
          ),
        ]);
      }

      buttons.push([
        Markup.button.callback("✅ Accept All", "approve_all_approvals"),
        Markup.button.callback("🗑️ Remove All", "remove_all_approvals"),
      ]);

      buttons.push([
        Markup.button.callback("⭅️ Back", "admin_action:pending"),
        Markup.button.callback("❌ Close", "admin_action:close"),
      ]);

      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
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
approvalCallbacks.action("remove_all_approvals", async (ctx) => {
  const user = ctx.dbUser!;

  // Authorization check: only admins can remove all approvals
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: admin access required");
    logger.warn("Unauthorized remove all attempt", {
      userId: user.id,
      role: user.role,
    });
    return;
  }

  try {
    const { getAllPendingApprovals, deletePendingApproval } = await import(
      "../../services/approvalService"
    );

    const pendingApprovals = await getAllPendingApprovals();

    if (pendingApprovals.length === 0) {
      await safeAnswerCallback(ctx, "✅ No pending approvals to remove");
      const { Markup } = await import("telegraf");
      await safeEditMessageText(ctx, "✅ No pending approval requests found.", {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:pending"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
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

    const { Markup } = await import("telegraf");
    await safeEditMessageText(
      ctx,
      `✅ <b>All Pending Approvals Removed</b>\n\n` +
        `${deletedCount} approval request${
          deletedCount > 1 ? "s" : ""
        } removed by @${ctx.from?.username || ctx.from?.id}`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:pending"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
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
approvalCallbacks.action("approve_all_approvals", async (ctx) => {
  const user = ctx.dbUser!;

  // Authorization check: only admins can approve all approvals
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: admin access required");
    logger.warn("Unauthorized approve all attempt", {
      userId: user.id,
      role: user.role,
    });
    return;
  }

  try {
    const { getAllPendingApprovals } = await import(
      "../../services/approvalService"
    );

    const pendingApprovals = await getAllPendingApprovals();

    if (pendingApprovals.length === 0) {
      await safeAnswerCallback(ctx, "✅ No pending approvals to accept");
      const { Markup } = await import("telegraf");
      await safeEditMessageText(ctx, "✅ No pending approval requests found.", {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:pending"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      });
      return;
    }

    // Update message to show progress
    const { Markup } = await import("telegraf");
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
    const failedUsers: string[] = [];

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
          continue;
        }

        // Update approval status with optimistic locking
        const updatedApproval = await updateApprovalStatus(
          approval.id,
          "approved"
        );
        if (!updatedApproval) {
          // Already processed
          logger.warn(
            `Approval ${approval.id} was already processed (race condition)`
          );
          continue;
        }

        // Log audit
        await auditApprovalAction(
          user.alias!,
          approvalUser.id,
          "approved",
          approvalUser.alias || undefined,
          approvalUser.telegram_id
        );

        approvedCount++;

        // Notify user and relay media asynchronously (don't block)
        (async () => {
          try {
            // Send welcome message with rules
            await sendApprovalWelcomeMessage(
              ctx.telegram,
              approvalUser.telegram_id
            );

            // Relay user's initial media to the lobby
            const { getMessagesByIds } = await import(
              "../../services/mediaService"
            );
            const { getRecipientsForRelay } = await import(
              "../../services/user"
            );
            const { getRankEmoji } = await import("../../services/rankService");

            const messageIds = JSON.parse(approval.message_ids) as number[];
            const messages = await getMessagesByIds(messageIds);

            if (messages.length > 0) {
              const recipients = await getRecipientsForRelay(approvalUser.id);
              const rankEmoji = getRankEmoji(approvalUser.reputation);

              await relayInitialMediaToLobby(
                ctx.telegram,
                messages,
                approvalUser,
                recipients,
                rankEmoji
              );
            }
          } catch (error) {
            logger.error("Failed to relay initial media for approved user", {
              userId: approvalUser.id,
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
        const approvalUser = await getUserById(approval.user_id);
        failedUsers.push(
          approvalUser?.alias || `User #${approval.user_id}`
        );
      }
    }

    logger.info(
      `Bulk approve completed: ${approvedCount} approved, ${failedCount} failed by ${user.alias}`
    );

    // Build success message
    let message = `✅ <b>Bulk Approval Complete</b>\n\n`;
    message += `✅ Approved: ${approvedCount} user${
      approvedCount !== 1 ? "s" : ""
    }\n`;
    if (failedCount > 0) {
      message += `❌ Failed: ${failedCount} user${failedCount !== 1 ? "s" : ""}\n\n`;
      if (failedUsers.length > 0) {
        message += `<b>Failed users:</b>\n`;
        failedUsers.forEach((userAlias) => {
          message += `• ${escapeHtml(userAlias)}\n`;
        });
      }
    }
    message += `\nApproved by: @${ctx.from?.username || ctx.from?.id}`;

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:pending"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    });
  } catch (error) {
    logger.error("Error in approve all callback", { error });
    await safeAnswerCallback(ctx, "❌ Error approving users");

    const { Markup } = await import("telegraf");
    await safeEditMessageText(
      ctx,
      `❌ <b>Bulk Approval Failed</b>\n\n` +
        `An error occurred while approving users.\n\n` +
        `Error: ${error instanceof Error ? error.message : "Unknown error"}`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:pending"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
  }
});

