import { Composer } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { auditApprovalAction } from "../../../../utils/auditLog";
import { escapeHtml } from "../../../../utils/telegram";
import { logger } from "../../../../utils/logger";
import {
  updateApprovalStatus,
} from "../../../services/approvalService";
import { getUserById } from "../../../services/user";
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
bulkOperations.action(/^remove_approval:(\d+)$/, async (ctx) => {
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
      await ctx.answerCbQuery();

      // Refresh the list
      const { getAllPendingApprovals } = await import(
        "../../../services/approvalService"
      );
      const { Markup } = await import("telegraf");
      const { escapeHtml } = await import("../../../../utils/telegram");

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
bulkOperations.action("remove_all_approvals", async (ctx) => {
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
bulkOperations.action("approve_all_approvals", async (ctx) => {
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
          "approved"
        );
        if (!updatedApproval) {
          // Already processed
          logger.warn(
            `Approval ${approval.id} was already processed (race condition)`
          );
          processed++;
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
        (async () => {
          try {
            // Send welcome message with rules
            await sendApprovalWelcomeMessage(
              ctx.telegram,
              approvalUser.telegram_id
            );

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
        processed++;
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
