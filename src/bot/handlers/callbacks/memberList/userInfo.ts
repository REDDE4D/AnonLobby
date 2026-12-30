// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Member List User Info Actions
 * Handles viewing user information from member list
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import {
  safeAnswerCallback,
  safeEditMessageText,
} from "../shared/helpers";
import {
  getUserByAlias,
  getUserById,
} from "../../../services/user";
import { getUserInfoForMod } from "../../../services/statsService";
import { createUserInfoKeyboard } from "../../../../utils/telegram";

export const memberListUserInfo = new Composer<BotContext>();

/**
 * Handle user info callback
 */
memberListUserInfo.callbackQuery(/^userinfo:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const userInfo = await getUserInfoForMod(targetUser.id);
  if (!userInfo) {
    await safeAnswerCallback(ctx, "Error retrieving user info");
    return;
  }

  try {
    await safeEditMessageText(ctx, userInfo, {
      parse_mode: "HTML",
      reply_markup: createUserInfoKeyboard(targetUser.id, false, false, undefined, "active", targetUser.alias || undefined),
    });
    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error in userinfo callback", { error });
    await safeAnswerCallback(ctx, "Error displaying user info");
  }
});

/**
 * Handle user info callback from member list (with back button)
 */
memberListUserInfo.callbackQuery(
  /^userinfo_from_list:(\d+):(\d+):(.+)$/,
  async (ctx) => {
    const userId = parseInt(ctx.match[1]);
    const page = parseInt(ctx.match[2]);
    const currentTab = ctx.match[3] as "active" | "inactive" | "banned";

    const targetUser = await getUserById(userId);
    if (!targetUser) {
      await safeAnswerCallback(ctx, "User not found");
      return;
    }

    const userInfo = await getUserInfoForMod(targetUser.id);
    if (!userInfo) {
      await safeAnswerCallback(ctx, "Error retrieving user info");
      return;
    }

    try {
      await safeEditMessageText(ctx, userInfo, {
        parse_mode: "HTML",
        reply_markup: createUserInfoKeyboard(
          targetUser.id,
          false,
          true,
          page,
          currentTab,
          targetUser.alias || undefined
        ),
      });
      await safeAnswerCallback(ctx);
    } catch (error) {
      logger.error("Error in userinfo_from_list callback", { error });
      await safeAnswerCallback(ctx, "Error displaying user info");
    }
  }
);
