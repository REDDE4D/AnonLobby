import { Composer, Markup } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { LRUCache } from "../../../utils/lruCache";
import { query, queryMany } from "../../../db";
import { auditAdminAction } from "../../../utils/auditLog";
import { escapeHtml } from "../../../utils/telegram";
import { safeAnswerCallback, safeEditMessageText } from "./shared/helpers";
import { batchArchiveUsers } from "../../services/userArchiveService";
import { User } from "../../../types/database";

export const checkBlockedCallbacks = new Composer<BotContext>();

// Storage for check blocked results
interface CheckBlockedResult {
  name: string;
  username: string | null;
  telegramId: number;
  alias: string | null;
  status: "blocked" | "deleted" | "deactivated" | "unreachable";
}

const checkBlockedCache = new LRUCache<string, CheckBlockedResult[]>({
  maxSize: 100,
  ttlMs: 30 * 60 * 1000, // 30 minutes
});

checkBlockedCache.startAutoCleanup();

// Generate unique scan ID
function generateScanId(adminTelegramId: number): string {
  return `${adminTelegramId}_${Date.now()}`;
}

/**
 * Store check blocked results in cache
 * Returns a scan ID that can be used to retrieve the results
 */
export async function storeCheckBlockedResults(
  adminTelegramId: number,
  results: CheckBlockedResult[]
): Promise<string> {
  const scanId = generateScanId(adminTelegramId);
  checkBlockedCache.set(scanId, results);
  return scanId;
}

/**
 * Get check blocked results from cache
 */
function getCheckBlockedResults(
  scanId: string
): CheckBlockedResult[] | undefined {
  return checkBlockedCache.get(scanId);
}

/**
 * Handle delete blocked users callback
 */
checkBlockedCallbacks.action(/^delete_blocked:([^:]+):(.+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const scanId = ctx.match[1];
  const category = ctx.match[2] as
    | "blocked"
    | "deleted"
    | "deactivated"
    | "unreachable"
    | "all";

  const results = getCheckBlockedResults(scanId);

  if (!results) {
    await safeAnswerCallback(
      ctx,
      "❌ Scan results expired. Please run /checkblocked again.",
      true
    );
    return;
  }

  // Filter results based on category
  let usersToDelete: CheckBlockedResult[];
  let categoryName: string;

  if (category === "all") {
    usersToDelete = results;
    categoryName = "All Inaccessible";
  } else {
    usersToDelete = results.filter((u) => u.status === category);
    categoryName = category.charAt(0).toUpperCase() + category.slice(1);
  }

  if (usersToDelete.length === 0) {
    await safeAnswerCallback(ctx, "❌ No users in this category", true);
    return;
  }

  // Show confirmation dialog
  let confirmMessage = `⚠️ <b>Confirm Deletion</b>\n\n`;
  confirmMessage += `You are about to delete <b>${
    usersToDelete.length
  }</b> ${categoryName.toLowerCase()} user(s) from the database.\n\n`;
  confirmMessage += `<b>Users to be deleted:</b>\n`;

  // Show first 10 users
  const displayLimit = 10;
  for (let i = 0; i < Math.min(usersToDelete.length, displayLimit); i++) {
    const u = usersToDelete[i];
    const aliasStr = u.alias ? `${escapeHtml(u.alias)} - ` : "";
    confirmMessage += `• ${aliasStr}${escapeHtml(u.name)} (ID: ${
      u.telegramId
    })\n`;
  }

  if (usersToDelete.length > displayLimit) {
    confirmMessage += `<i>...and ${
      usersToDelete.length - displayLimit
    } more</i>\n`;
  }

  confirmMessage += `\n⚠️ <b>This action cannot be undone!</b>`;

  await safeEditMessageText(ctx, confirmMessage, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [
        Markup.button.callback(
          "✅ Yes, Delete",
          `delete_blocked_confirm:${scanId}:${category}`
        ),
        Markup.button.callback("❌ Cancel", "delete_blocked_cancel"),
      ],
    ]).reply_markup,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Confirm deletion
 */
checkBlockedCallbacks.action(
  /^delete_blocked_confirm:([^:]+):(.+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;

    if (user.role !== "admin") {
      await safeAnswerCallback(ctx, "❌ Admin only");
      return;
    }

    const scanId = ctx.match[1];
    const category = ctx.match[2] as
      | "blocked"
      | "deleted"
      | "deactivated"
      | "unreachable"
      | "all";

    const results = getCheckBlockedResults(scanId);

    if (!results) {
      await safeAnswerCallback(
        ctx,
        "❌ Scan results expired. Please run /checkblocked again.",
        true
      );
      return;
    }

    // Filter results based on category
    let usersToDelete: CheckBlockedResult[];
    let categoryName: string;

    if (category === "all") {
      usersToDelete = results;
      categoryName = "All Inaccessible";
    } else {
      usersToDelete = results.filter((u) => u.status === category);
      categoryName = category.charAt(0).toUpperCase() + category.slice(1);
    }

    if (usersToDelete.length === 0) {
      await safeAnswerCallback(ctx, "❌ No users in this category", true);
      return;
    }

    try {
      // Show progress message
      await safeEditMessageText(
        ctx,
        `🗑️ <b>Deleting ${usersToDelete.length} user(s)...</b>\n\n` +
          `Please wait...`,
        { parse_mode: "HTML" }
      );

      // Delete users from database
      const telegramIds = usersToDelete.map((u) => u.telegramId);

      // First, fetch all users to be deleted for archiving
      const usersToDeleteFromDb = await queryMany<User>(
        `SELECT * FROM users WHERE telegram_id = ANY($1)`,
        [telegramIds]
      );

      // Batch archive users before deletion
      const archivedCount = await batchArchiveUsers(
        usersToDeleteFromDb.map((u) => u.id),
        'admin_manual',
        user.id
      );

      logger.info(`Archived ${archivedCount}/${usersToDeleteFromDb.length} users before deletion`);

      // Delete in batches to avoid query size limits
      const batchSize = 50;
      let deletedCount = 0;

      for (let i = 0; i < telegramIds.length; i += batchSize) {
        const batch = telegramIds.slice(i, i + batchSize);
        const placeholders = batch.map((_, idx) => `$${idx + 1}`).join(",");

        const result = await query(
          `DELETE FROM users WHERE telegram_id IN (${placeholders})`,
          batch
        );

        deletedCount += result.rowCount || 0;
      }

      // Audit log the action
      await auditAdminAction(
        user.alias!,
        `Deleted ${categoryName} Users`,
        `Removed ${deletedCount} user(s) from database`
      );

      // Clear the cache entry
      checkBlockedCache.delete(scanId);

      // Show success message
      let successMessage = `✅ <b>Deletion Complete</b>\n\n`;
      successMessage += `Successfully deleted <b>${deletedCount}</b> ${categoryName.toLowerCase()} user(s) from the database.\n\n`;

      if (deletedCount < usersToDelete.length) {
        successMessage += `⚠️ Note: ${
          usersToDelete.length - deletedCount
        } user(s) were already removed or could not be deleted.\n\n`;
      }

      successMessage += `<b>Deleted users:</b>\n`;

      // Show first 10 deleted users
      const displayLimit = 10;
      for (let i = 0; i < Math.min(usersToDelete.length, displayLimit); i++) {
        const u = usersToDelete[i];
        const aliasStr = u.alias ? `${escapeHtml(u.alias)} - ` : "";
        successMessage += `• ${aliasStr}${escapeHtml(u.name)}\n`;
      }

      if (usersToDelete.length > displayLimit) {
        successMessage += `<i>...and ${
          usersToDelete.length - displayLimit
        } more</i>`;
      }

      await safeEditMessageText(ctx, successMessage, {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:users"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      });

      await safeAnswerCallback(
        ctx,
        `✅ Deleted ${deletedCount} user(s)`,
        false
      );

      logger.info(
        `Admin ${user.alias} deleted ${deletedCount} ${category} users`
      );
    } catch (error) {
      logger.error("Failed to delete blocked users", {
        error,
        category,
        count: usersToDelete.length,
      });

      await safeEditMessageText(
        ctx,
        `❌ <b>Deletion Failed</b>\n\n` +
          `An error occurred while deleting users. Check the logs for details.\n\n` +
          `Error: ${
            error instanceof Error ? escapeHtml(error.message) : "Unknown error"
          }`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [
              Markup.button.callback("⬅️ Back", "admin_action:users"),
              Markup.button.callback("❌ Close", "admin_action:close"),
            ],
          ]).reply_markup,
        }
      );

      await safeAnswerCallback(
        ctx,
        `❌ Failed: ${
          error instanceof Error ? error.message : "Unknown error"
        }`,
        true
      );
    }
  }
);

/**
 * Cancel deletion
 */
checkBlockedCallbacks.action("delete_blocked_cancel", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    `❌ <b>Deletion Cancelled</b>\n\n` + `No users were deleted.`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:users"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx, "Cancelled");
});
