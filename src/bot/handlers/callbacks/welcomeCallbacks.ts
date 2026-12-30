// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import {
  safeAnswerCallback,
  safeEditMessageText,
  welcomeEditSessions,
} from "./shared/helpers";

export const welcomeCallbacks = new Composer<BotContext>();

/**
 * Handle edit welcome message callback
 */
welcomeCallbacks.callbackQuery(/^edit_welcome:(\d+)$/, async (ctx) => {
  const welcomeId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getActiveWelcomeMessage } = await import(
    "../../services/welcomeService"
  );
  const welcomeMessage = await getActiveWelcomeMessage();

  if (!welcomeMessage) {
    await safeAnswerCallback(ctx, "❌ Welcome message not found");
    return;
  }

  await safeEditMessageText(
    ctx,
    `<b>Edit Welcome Message</b>\n\n` +
      `<b>Current message:</b>\n${welcomeMessage.message}\n\n` +
      `Send me the new welcome message text:`,
    { parse_mode: "HTML" }
  );

  // Set session for text input
  welcomeEditSessions.set(user.telegram_id, { id: welcomeId });

  await safeAnswerCallback(ctx);
});

/**
 * Handle add welcome message callback
 */
welcomeCallbacks.callbackQuery("add_welcome", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    `<b>Add Welcome Message</b>\n\n` + `Send me the welcome message text:`,
    { parse_mode: "HTML" }
  );

  // Set session for text input (no ID for new message)
  welcomeEditSessions.set(user.telegram_id, {});

  await safeAnswerCallback(ctx);
});

/**
 * Handle welcome message text input
 */
welcomeCallbacks.on("message:text", async (ctx, next) => {
  const user = ctx.dbUser!;

  // Check if user is in welcome edit mode
  const session = welcomeEditSessions.get(user.telegram_id);
  if (!session) {
    return next();
  }

  const text = ctx.message.text;

  // Skip if it's a command
  if (text.startsWith("/")) {
    return next();
  }

  try {
    const { updateWelcomeMessage, createWelcomeMessage } = await import(
      "../../services/welcomeService"
    );

    if (session.id) {
      // Update existing welcome message
      await updateWelcomeMessage(session.id, text);
      await ctx.reply(
        `✅ <b>Welcome Message Updated</b>\n\n` +
          `The welcome message has been successfully updated.\n\n` +
          `<b>New message:</b>\n${text}`,
        { parse_mode: "HTML" }
      );
      logger.info(`Admin ${user.id} updated welcome message ${session.id}`);
    } else {
      // Create new welcome message
      const welcomeMessage = await createWelcomeMessage(text);
      await ctx.reply(
        `✅ <b>Welcome Message Created</b>\n\n` +
          `A new welcome message has been created.\n\n` +
          `<b>Message:</b>\n${text}`,
        { parse_mode: "HTML" }
      );
      logger.info(
        `Admin ${user.id} created new welcome message ${welcomeMessage.id}`
      );
    }

    // Clean up session
    welcomeEditSessions.delete(user.telegram_id);
  } catch (error) {
    logger.error("Error saving welcome message", { error, userId: user.id });
    await ctx.reply("❌ Error saving welcome message. Please try again.");
  }
});
