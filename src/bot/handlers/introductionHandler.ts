// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Introduction Handler
 *
 * Handles user text introductions for text and hybrid approval modes.
 * Provides /intro command and captures text message submissions.
 */

import { Composer } from "grammy";
import { BotContext } from "../middleware/auth";
import { settingsManager } from "../../utils/settingsManager";
import {
  saveUserIntroduction,
  validateIntroductionText,
} from "../services/introductionService";
import { checkApprovalRequirements } from "../services/approvalRequirementService";
import { logger } from "../../utils/logger";

export const introductionHandler = new Composer<BotContext>();

// Session state for tracking if user is submitting intro
const introductionSessions = new Map<number, boolean>();

/**
 * /intro command - Prompts user to submit introduction
 */
introductionHandler.command("intro", async (ctx) => {
  const user = ctx.dbUser!;
  const config = settingsManager.getApprovalConfiguration();

  // Check if approval system uses text introductions
  if (!config.enabled) {
    await ctx.reply(
      "ℹ️ <b>Approval system is currently disabled.</b>\n\n" +
        "No introduction is needed - you can use the lobby right away!",
      { parse_mode: "HTML" }
    );
    return;
  }

  if (config.mode !== "text" && config.mode !== "hybrid") {
    await ctx.reply(
      `ℹ️ <b>Text introductions are not required</b>\n\n` +
        `The current approval mode is <b>${config.mode}</b>, which doesn't use text introductions.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Set session flag to indicate user is submitting intro
  introductionSessions.set(user.telegram_id, true);

  const message =
    `✍️ <b>Submit Your Introduction</b>\n\n` +
    `Please write a brief introduction about yourself.\n\n` +
    `<b>Requirements:</b>\n` +
    `• Minimum: ${config.textMinLength} characters\n` +
    `• Maximum: ${config.textMaxLength} characters\n\n` +
    `<i>Send your introduction as your next message.</i>`;

  await ctx.reply(message, { parse_mode: "HTML" });

  logger.info(`User ${user.id} (${user.alias}) initiated /intro command`);
});

/**
 * Text message handler - Captures introduction submissions
 */
introductionHandler.on("message:text", async (ctx, next) => {
  // Federated messages carry relayed lobby content — not introduction submissions.
  if ((ctx as any).state?.federated) return next();

  const user = ctx.dbUser!;
  const text = ctx.message.text;

  // Skip if this is a command (starts with /)
  if (text.startsWith("/")) {
    return next();
  }

  const config = settingsManager.getApprovalConfiguration();

  // Only process if approval is enabled and mode requires text
  if (!config.enabled || (config.mode !== "text" && config.mode !== "hybrid")) {
    return next();
  }

  // Check if user is in an introduction session or already has intro
  const inSession = introductionSessions.has(user.telegram_id);
  const hasIntro = user.has_submitted_intro;

  // If user has already submitted intro and not in a new session, pass through
  if (hasIntro && !inSession) {
    return next();
  }

  // If not in session and doesn't have intro, they might not know about /intro
  if (!inSession && !hasIntro) {
    // Give them a hint but don't consume the message
    await ctx.reply(
      `💡 <b>Tip:</b> You need to submit a text introduction.\n\n` +
        `Use /intro to get started.`,
      { parse_mode: "HTML" }
    );
    return next();
  }

  // User is in session - validate and save introduction
  const validation = validateIntroductionText(
    text,
    config.textMinLength,
    config.textMaxLength
  );

  if (!validation.valid) {
    await ctx.reply(
      `❌ <b>Invalid Introduction</b>\n\n` +
        `${validation.error}\n\n` +
        `Please try again with a valid introduction.`,
      { parse_mode: "HTML" }
    );
    return; // Don't call next - message consumed
  }

  try {
    // Save the introduction
    const intro = await saveUserIntroduction(user.id, text);

    // Clear session
    introductionSessions.delete(user.telegram_id);

    // Update user object
    user.has_submitted_intro = true;
    user.intro_submitted_at = intro.submitted_at;

    await ctx.reply(
      `✅ <b>Introduction Saved!</b>\n\n` +
        `Your introduction has been saved (${intro.character_count} characters).\n\n` +
        `${
          config.mode === "hybrid"
            ? `Now complete your media requirement to trigger approval.`
            : `Your submission will be reviewed by admins.`
        }`,
      { parse_mode: "HTML" }
    );

    logger.info(
      `User ${user.id} (${user.alias}) submitted introduction: ${intro.character_count} chars`
    );

    // Check if this triggers approval
    const requirements = await checkApprovalRequirements(user);

    if (requirements.shouldTriggerApproval) {
      logger.info(
        `User ${user.id} (${user.alias}) met approval requirements in ${config.mode} mode`
      );

      // Import and trigger approval flow
      const { sendApprovalRequest } = await import(
        "../middleware/relay/approvalFlow"
      );

      // For text mode, no media IDs
      await sendApprovalRequest(ctx, user, []);
    }

    // Don't call next - message was consumed as introduction
  } catch (error) {
    logger.error("Error saving introduction", {
      userId: user.id,
      error,
    });

    await ctx.reply(
      `❌ <b>Error</b>\n\n` +
        `Failed to save your introduction. Please try again later.`,
      { parse_mode: "HTML" }
    );
  }
});

/**
 * Clear stale introduction sessions on bot restart
 * Called during bot initialization
 */
export function clearIntroductionSessions(): void {
  introductionSessions.clear();
  logger.info("Cleared introduction sessions");
}
