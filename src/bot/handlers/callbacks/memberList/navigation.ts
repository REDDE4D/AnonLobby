// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Member List Navigation Actions
 * Handles pagination, tab switching, and letter jumping
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import {
  safeAnswerCallback,
  safeEditMessageText,
} from "../shared/helpers";
import { createMemberListKeyboard } from "../../../../utils/telegram";
import {
  getLetterGroupsForCallbacks,
  getMemberCountsForCallbacks,
  getMembersByTabForCallbacks,
} from "./helpers";

export const memberListNavigation = new Composer<BotContext>();

/**
 * Handle back to members callback
 */
memberListNavigation.callbackQuery(/^back_to_members:(.+):(\d+)$/, async (ctx) => {
  const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
  const page = parseInt(ctx.match[2]);

  try {
    // Get counts for all tabs
    const counts = await getMemberCountsForCallbacks();

    // Get members for current tab
    const users = await getMembersByTabForCallbacks(currentTab);

    const totalPages = Math.ceil(users.length / 10);

    const keyboard = createMemberListKeyboard(
      users,
      page,
      totalPages,
      currentTab
    );

    // Create tab buttons
    const tabButtons = [
      { text: `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`, callback_data: `members_tab:active:0` },
      { text: `${currentTab === "inactive" ? "●" : "○"} Inactive (${counts.inactive})`, callback_data: `members_tab:inactive:0` },
      { text: `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`, callback_data: `members_tab:banned:0` },
    ];

    // Create letter range buttons (all in one row since we have at most 5)
    const letterGroups = getLetterGroupsForCallbacks(users);
    const letterButtons =
      letterGroups.length > 0
        ? [
            letterGroups.map((lg) => ({
              text: lg.label,
              callback_data: `jump_to_letter:${currentTab}:${lg.page}`,
            })),
          ]
        : [];

    // Tab label for header
    const tabLabel = currentTab.charAt(0).toUpperCase() + currentTab.slice(1);

    // Add all buttons together
    const allButtons = [
      tabButtons,
      ...letterButtons,
      ...keyboard.inline_keyboard,
      [{ text: "🔍 Search Members", callback_data: "search_members" }],
    ];

    await safeEditMessageText(
      ctx,
      `👥 <b>Lobby Members - ${tabLabel}</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `Total: <b>${users.length}</b> members (sorted A-Z)\n\n` +
        `Quick jump by letter or click an alias:`,
      {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: allButtons,
        },
      }
    );
    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error in back_to_members callback", { error });
    await safeAnswerCallback(ctx, "Error returning to members list");
  }
});

/**
 * Handle member list pagination
 */
memberListNavigation.callbackQuery(/^members:(.+):(\d+)$/, async (ctx) => {
  const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
  const page = parseInt(ctx.match[2]);

  try {
    // Get counts for all tabs
    const counts = await getMemberCountsForCallbacks();

    // Get members for current tab
    const users = await getMembersByTabForCallbacks(currentTab);
    const totalPages = Math.ceil(users.length / 10);

    const keyboard = createMemberListKeyboard(
      users,
      page,
      totalPages,
      currentTab
    );

    // Create tab buttons
    const tabButtons = [
      { text: `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`, callback_data: `members_tab:active:0` },
      { text: `${currentTab === "inactive" ? "●" : "○"} Inactive (${counts.inactive})`, callback_data: `members_tab:inactive:0` },
      { text: `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`, callback_data: `members_tab:banned:0` },
    ];

    // Create letter range buttons (all in one row since we have at most 5)
    const letterGroups = getLetterGroupsForCallbacks(users);
    const letterButtons =
      letterGroups.length > 0
        ? [
            letterGroups.map((lg) => ({
              text: lg.label,
              callback_data: `jump_to_letter:${currentTab}:${lg.page}`,
            })),
          ]
        : [];

    // Add all buttons together
    const allButtons = [
      tabButtons,
      ...letterButtons,
      ...keyboard.inline_keyboard,
      [{ text: "🔍 Search Members", callback_data: "search_members" }],
    ];

    await ctx.editMessageReplyMarkup({
      reply_markup: { inline_keyboard: allButtons },
    });
    await safeAnswerCallback(ctx, `Page ${page + 1}/${totalPages}`);
  } catch (error) {
    logger.error("Error in members pagination", { error });
    await safeAnswerCallback(ctx, "Error loading page");
  }
});

/**
 * Handle jump to letter callback
 */
memberListNavigation.callbackQuery(/^jump_to_letter:(.+):(\d+)$/, async (ctx) => {
  const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
  const page = parseInt(ctx.match[2]);

  try {
    // Get counts for all tabs
    const counts = await getMemberCountsForCallbacks();

    // Get members for current tab
    const users = await getMembersByTabForCallbacks(currentTab);
    const totalPages = Math.ceil(users.length / 10);

    const keyboard = createMemberListKeyboard(
      users,
      page,
      totalPages,
      currentTab
    );

    // Create tab buttons
    const tabButtons = [
      { text: `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`, callback_data: `members_tab:active:0` },
      { text: `${currentTab === "inactive" ? "●" : "○"} Inactive (${counts.inactive})`, callback_data: `members_tab:inactive:0` },
      { text: `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`, callback_data: `members_tab:banned:0` },
    ];

    // Create letter range buttons (all in one row since we have at most 5)
    const letterGroups = getLetterGroupsForCallbacks(users);
    const letterButtons =
      letterGroups.length > 0
        ? [
            letterGroups.map((lg) => ({
              text: lg.label,
              callback_data: `jump_to_letter:${currentTab}:${lg.page}`,
            })),
          ]
        : [];

    // Add all buttons together
    const allButtons = [
      tabButtons,
      ...letterButtons,
      ...keyboard.inline_keyboard,
      [{ text: "🔍 Search Members", callback_data: "search_members" }],
    ];

    await ctx.editMessageReplyMarkup({
      reply_markup: { inline_keyboard: allButtons },
    });
    await safeAnswerCallback(ctx, `Jumped to page ${page + 1}`);
  } catch (error) {
    logger.error("Error in jump_to_letter callback", { error });
    await safeAnswerCallback(ctx, "Error jumping to letter");
  }
});

/**
 * Handle tab switching in members list
 */
memberListNavigation.callbackQuery(
  /^members_tab:(active|inactive|banned):(\d+)$/,
  async (ctx) => {
    const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
    const page = parseInt(ctx.match[2]);

    try {
      // Get counts for all tabs
      const counts = await getMemberCountsForCallbacks();

      // Get members for current tab
      const users = await getMembersByTabForCallbacks(currentTab);

      const totalPages = Math.ceil(users.length / 10);

      if (users.length === 0) {
        await safeAnswerCallback(ctx, "No members in this category");
        return;
      }

      const keyboard = createMemberListKeyboard(
        users,
        page,
        totalPages,
        currentTab
      );

      // Create tab buttons
      const tabButtons = [
        { text: `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`, callback_data: `members_tab:active:0` },
        { text: `${currentTab === "inactive" ? "●" : "○"} Inactive (${counts.inactive})`, callback_data: `members_tab:inactive:0` },
        { text: `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`, callback_data: `members_tab:banned:0` },
      ];

      // Create letter range buttons (all in one row since we have at most 5)
      const letterGroups = getLetterGroupsForCallbacks(users);
      const letterButtons =
        letterGroups.length > 0
          ? [
              letterGroups.map((lg) => ({
                text: lg.label,
                callback_data: `jump_to_letter:${currentTab}:${lg.page}`,
              })),
            ]
          : [];

      // Tab label for header
      const tabLabel = currentTab.charAt(0).toUpperCase() + currentTab.slice(1);

      // Add all buttons together
      const allButtons = [
        tabButtons,
        ...letterButtons,
        ...keyboard.inline_keyboard,
        [{ text: "🔍 Search Members", callback_data: "search_members" }],
      ];

      await safeEditMessageText(
        ctx,
        `👥 <b>Lobby Members - ${tabLabel}</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
          `Total: <b>${users.length}</b> members (sorted A-Z)\n\n` +
          `Quick jump by letter or click an alias:`,
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: allButtons,
          },
        }
      );
      await safeAnswerCallback(ctx, `Switched to ${tabLabel}`);
    } catch (error) {
      logger.error("Error in members_tab callback", { error });
      await safeAnswerCallback(ctx, "Error switching tabs");
    }
  }
);
