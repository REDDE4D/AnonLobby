// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Poll Creation Text Input Handler
 * Handles text input when user is in poll creation mode
 */

import { Composer } from "grammy";
import { BotContext } from "../middleware/auth";
import { logger } from "../../utils/logger";
import {
  getPollCreationSession,
  setPollCreationSession,
} from "./callbacks/admin/pollCreationMenu";
import { isAdmin } from "./moderation/shared";

export const pollCreationTextHandler = new Composer<BotContext>();

/**
 * Handle text input for poll creation
 */
pollCreationTextHandler.on("message:text", async (ctx, next) => {
  // Federated messages carry relayed lobby content — not poll creation input.
  if ((ctx as any).state?.federated) return next();

  const user = ctx.dbUser!;

  // Only handle if user is admin
  if (!isAdmin(ctx)) {
    return next();
  }

  const session = getPollCreationSession(user.telegram_id);

  // No active session, pass to next handler
  if (!session || !session.awaitingInput) {
    return next();
  }

  const text = ctx.message.text;

  // Handle cancel command
  if (text === "/cancel") {
    session.awaitingInput = undefined;
    session.editingOptionIndex = undefined;
    setPollCreationSession(user.telegram_id, session);

    await ctx.reply("❌ Input cancelled. Use /createpoll to continue editing.");
    return;
  }

  // Handle clear command (for optional fields)
  if (text === "/clear") {
    if (session.awaitingInput === "explanation") {
      session.explanation = undefined;
      session.awaitingInput = undefined;
      setPollCreationSession(user.telegram_id, session);
      await ctx.reply("✅ Explanation cleared.");

      // Show updated poll menu
      const { startPollCreation } = await import("./callbacks/admin/pollCreationMenu");
      await startPollCreation(ctx);
      return;
    } else if (session.awaitingInput === "deadline") {
      session.deadlineMinutes = undefined;
      session.awaitingInput = undefined;
      setPollCreationSession(user.telegram_id, session);
      await ctx.reply("✅ Deadline cleared.");

      // Show updated poll menu
      const { startPollCreation } = await import("./callbacks/admin/pollCreationMenu");
      await startPollCreation(ctx);
      return;
    }
  }

  try {
    switch (session.awaitingInput) {
      case "question":
        await handleQuestionInput(ctx, session, text);
        break;

      case "option":
        await handleOptionInput(ctx, session, text);
        break;

      case "explanation":
        await handleExplanationInput(ctx, session, text);
        break;

      case "deadline":
        await handleDeadlineInput(ctx, session, text);
        break;

      case "repostInterval":
        await handleRepostIntervalInput(ctx, session, text);
        break;

      default:
        return next();
    }
  } catch (error) {
    logger.error("Error handling poll creation text input", { error });
    await ctx.reply("❌ An error occurred. Please try again.");
  }
});

/**
 * Handle question input
 */
async function handleQuestionInput(
  ctx: BotContext,
  session: any,
  text: string
) {
  if (text.length === 0) {
    await ctx.reply("❌ Question cannot be empty. Please try again:");
    return;
  }

  if (text.length > 300) {
    await ctx.reply(
      `❌ Question is too long (${text.length}/300 characters). Please shorten it:`
    );
    return;
  }

  session.question = text;
  session.awaitingInput = undefined;
  setPollCreationSession(ctx.dbUser!.telegram_id, session);

  await ctx.reply("✅ Question set!", { parse_mode: "HTML" });

  // Show updated poll menu
  const { startPollCreation } = await import("./callbacks/admin/pollCreationMenu");
  await startPollCreation(ctx);
}

/**
 * Handle option input
 */
async function handleOptionInput(
  ctx: BotContext,
  session: any,
  text: string
) {
  if (text.length === 0) {
    await ctx.reply("❌ Option cannot be empty. Please try again:");
    return;
  }

  if (text.length > 100) {
    await ctx.reply(
      `❌ Option is too long (${text.length}/100 characters). Please shorten it:`
    );
    return;
  }

  // Check for duplicates
  if (session.options.includes(text)) {
    await ctx.reply("❌ This option already exists. Please enter a different option:");
    return;
  }

  if (session.editingOptionIndex !== undefined) {
    // Editing existing option
    session.options[session.editingOptionIndex] = text;
    session.editingOptionIndex = undefined;
    session.awaitingInput = undefined;
    setPollCreationSession(ctx.dbUser!.telegram_id, session);

    await ctx.reply("✅ Option updated!", { parse_mode: "HTML" });
  } else {
    // Adding new option
    session.options.push(text);
    session.awaitingInput = undefined;
    setPollCreationSession(ctx.dbUser!.telegram_id, session);

    await ctx.reply(`✅ Option #${session.options.length} added!`, { parse_mode: "HTML" });
  }

  // Show updated poll menu
  const { startPollCreation } = await import("./callbacks/admin/pollCreationMenu");
  await startPollCreation(ctx);
}

/**
 * Handle explanation input
 */
async function handleExplanationInput(
  ctx: BotContext,
  session: any,
  text: string
) {
  if (text.length === 0) {
    await ctx.reply("❌ Explanation cannot be empty. Please try again or send /clear to remove it:");
    return;
  }

  if (text.length > 200) {
    await ctx.reply(
      `❌ Explanation is too long (${text.length}/200 characters). Please shorten it:`
    );
    return;
  }

  session.explanation = text;
  session.awaitingInput = undefined;
  setPollCreationSession(ctx.dbUser!.telegram_id, session);

  await ctx.reply("✅ Explanation set!", { parse_mode: "HTML" });

  // Show updated poll menu
  const { startPollCreation } = await import("./callbacks/admin/pollCreationMenu");
  await startPollCreation(ctx);
}

/**
 * Handle deadline input
 */
async function handleDeadlineInput(
  ctx: BotContext,
  session: any,
  text: string
) {
  const minutes = parseInt(text, 10);

  if (isNaN(minutes)) {
    await ctx.reply("❌ Please enter a valid number of minutes:");
    return;
  }

  if (minutes < 1) {
    await ctx.reply("❌ Deadline must be at least 1 minute. Please try again:");
    return;
  }

  if (minutes > 10080) {
    await ctx.reply(
      "❌ Deadline cannot exceed 7 days (10080 minutes). Please enter a smaller value:"
    );
    return;
  }

  session.deadlineMinutes = minutes;
  session.awaitingInput = undefined;
  setPollCreationSession(ctx.dbUser!.telegram_id, session);

  // Calculate human-readable time
  let timeDesc = "";
  if (minutes < 60) {
    timeDesc = `${minutes} minute${minutes !== 1 ? "s" : ""}`;
  } else if (minutes < 1440) {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    timeDesc = `${hours} hour${hours !== 1 ? "s" : ""}`;
    if (mins > 0) {
      timeDesc += ` ${mins} minute${mins !== 1 ? "s" : ""}`;
    }
  } else {
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    timeDesc = `${days} day${days !== 1 ? "s" : ""}`;
    if (hours > 0) {
      timeDesc += ` ${hours} hour${hours !== 1 ? "s" : ""}`;
    }
  }

  await ctx.reply(`✅ Deadline set to ${timeDesc}!`, { parse_mode: "HTML" });

  // Show updated poll menu
  const { startPollCreation } = await import("./callbacks/admin/pollCreationMenu");
  await startPollCreation(ctx);
}

/**
 * Handle repost interval input
 */
async function handleRepostIntervalInput(
  ctx: BotContext,
  session: any,
  text: string
) {
  const minutes = parseInt(text, 10);

  if (isNaN(minutes)) {
    await ctx.reply("❌ Please enter a valid number of minutes:");
    return;
  }

  if (minutes < 60) {
    await ctx.reply("❌ Repost interval must be at least 60 minutes (1 hour). Please try again:");
    return;
  }

  session.autoRepostEnabled = true;
  session.repostIntervalMinutes = minutes;
  session.awaitingInput = undefined;
  setPollCreationSession(ctx.dbUser!.telegram_id, session);

  // Calculate human-readable time
  let timeDesc = "";
  if (minutes === 60) {
    timeDesc = "1 hour";
  } else if (minutes < 1440) {
    const hours = minutes / 60;
    if (hours % 1 === 0) {
      timeDesc = `${hours} hours`;
    } else {
      timeDesc = `${minutes} minutes`;
    }
  } else {
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    timeDesc = `${days} day${days !== 1 ? "s" : ""}`;
    if (hours > 0) {
      timeDesc += ` ${hours} hour${hours !== 1 ? "s" : ""}`;
    }
  }

  await ctx.reply(`✅ Auto-repost interval set to every ${timeDesc}!`, { parse_mode: "HTML" });

  // Show updated poll menu
  const { startPollCreation } = await import("./callbacks/admin/pollCreationMenu");
  await startPollCreation(ctx);
}
