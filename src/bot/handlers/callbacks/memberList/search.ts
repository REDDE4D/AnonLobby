// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Member List Search Actions
 * Handles member search functionality
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import {
  safeAnswerCallback,
  memberSearchSessions,
} from "../shared/helpers";
import { getAllUsers } from "../../../services/user";
import { createMemberListKeyboard } from "../../../../utils/telegram";

export const memberListSearch = new Composer<BotContext>();

/**
 * Handle search members button
 */
memberListSearch.callbackQuery("search_members", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Mod/Admin only");
    return;
  }

  const userId = ctx.from?.id;
  if (userId) {
    memberSearchSessions.set(userId, true);
  }

  await safeAnswerCallback(ctx, "🔍 Enter search term");
  await ctx.reply(
    `🔍 <b>Search Members</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `Send the alias, username, or Telegram ID to search.\n\n` +
      `Examples:\n` +
      `• <code>alice</code> (alias)\n` +
      `• <code>@johndoe</code> (username)\n` +
      `• <code>123456789</code> (Telegram ID)\n\n` +
      `Type /cancel to cancel.`,
    { parse_mode: "HTML" }
  );
});

/**
 * Text handler for member search input
 */
memberListSearch.on("message:text", async (ctx, next) => {
  const userId = ctx.from?.id;

  // Check for member search session first
  if (userId && memberSearchSessions.has(userId)) {
    const text = ctx.message.text;

    // Check for cancel command
    if (text === "/cancel") {
      memberSearchSessions.delete(userId);
      await ctx.reply("❌ Search cancelled.");
      return;
    }

    const searchQuery = text.toLowerCase().trim();
    // Remove @ prefix if searching by username
    const searchQueryWithoutAt = searchQuery.startsWith("@")
      ? searchQuery.slice(1)
      : searchQuery;
    // Check if search query is a number (for Telegram ID search)
    const searchQueryAsNumber = parseInt(searchQuery, 10);
    const isNumericSearch = !isNaN(searchQueryAsNumber);

    try {
      const allUsers = await getAllUsers();
      const users = allUsers
        .filter((u) => {
          // Must have an alias to be shown in search results
          if (u.alias === null) return false;

          // Search by alias (partial match, case-insensitive)
          if (u.alias.toLowerCase().includes(searchQuery)) return true;

          // Search by username (partial match, case-insensitive)
          if (
            u.username &&
            u.username.toLowerCase().includes(searchQueryWithoutAt)
          )
            return true;

          // Search by Telegram ID (exact match)
          if (isNumericSearch && u.telegram_id === searchQueryAsNumber)
            return true;

          return false;
        })
        .map((u) => ({
          id: u.id,
          alias: u.alias!,
          role: u.role,
          is_whitelisted: u.is_whitelisted,
        }));

      if (users.length === 0) {
        await ctx.reply(
          `❌ <b>No Results</b>\n\n` +
            `No members found matching "<code>${text}</code>".\n\n` +
            `Try a different search term or use /members to see all.`,
          { parse_mode: "HTML" }
        );
        memberSearchSessions.delete(userId);
        return;
      }

      const totalPages = Math.ceil(users.length / 10);
      const keyboard = createMemberListKeyboard(users, 0, totalPages);

      // Add search button
      const buttonsWithSearch = [
        ...keyboard.inline_keyboard,
        [{ text: "🔍 Search Again", callback_data: "search_members" }],
      ];

      await ctx.reply(
        `🔍 <b>Search Results</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
          `Found <b>${users.length}</b> member${
            users.length !== 1 ? "s" : ""
          } matching "<code>${text}</code>"\n\n` +
          `Click on an alias to view details:`,
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: buttonsWithSearch,
          },
        }
      );

      memberSearchSessions.delete(userId);
    } catch (error) {
      logger.error("Error in member search", { error });
      await ctx.reply("❌ An error occurred during search.");
      memberSearchSessions.delete(userId);
    }

    return; // Don't pass to next handler
  }

  // Pass to next handler if not in search session
  await next();
});
