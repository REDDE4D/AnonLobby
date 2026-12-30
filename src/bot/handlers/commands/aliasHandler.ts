// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../middleware/auth";
import { setUserAlias, validateAlias, isAliasTaken, invalidateRecipientCache } from "../../services/user";
import { getRankEmoji } from "../../services/rankService";
import { config } from "../../../utils/config";
import { settingsManager } from "../../../utils/settingsManager";
import { logger } from "../../../utils/logger";
import { LRUCache } from "../../../utils/lruCache";
import { escapeHtml } from "../../../utils/telegram";
import { isInFederation, checkAliasAvailability } from "../../services/federationService";

export const aliasHandler = new Composer<BotContext>();

// Track users in alias input mode
// Using LRUCache with 30-minute TTL to prevent memory leaks for abandoned setups
const aliasInputMode = new LRUCache<number, boolean>({
  maxSize: 1000,
  ttlMs: 30 * 60 * 1000, // 30 minutes
});

// Start automatic cleanup
aliasInputMode.startAutoCleanup();

/**
 * Export function to get the alias input mode cache
 * This allows other modules to set users into alias input mode
 */
export function getAliasInputMode(): LRUCache<number, boolean> {
  return aliasInputMode;
}

/**
 * Handle alias input from users
 */
aliasHandler.on("message:text", async (ctx, next) => {
  const user = ctx.dbUser!;

  // Check if user is in alias input mode
  if (!aliasInputMode.has(user.telegram_id)) {
    return next();
  }

  const text = ctx.message.text;

  // Skip if it's a command
  if (text.startsWith("/")) {
    return next();
  }

  // Validate alias
  const validation = validateAlias(text);
  if (!validation.valid) {
    await ctx.reply(`❌ ${validation.error}\n\nPlease try another alias:`);
    return;
  }

  // Check if alias is taken locally
  const taken = await isAliasTaken(text, user.id);
  if (taken) {
    await ctx.reply(
      `❌ The alias "${text}" is already taken.\n\nPlease choose a different alias:`
    );
    return;
  }

  // Check alias across federation (if in a federation)
  if (isInFederation()) {
    const federationCheck = await checkAliasAvailability(text, user.telegram_id);
    if (!federationCheck.available) {
      await ctx.reply(
        `❌ The alias "${text}" is already taken in the lobby network.\n\nPlease choose a different alias:`
      );
      return;
    }
  }

  // Set alias
  try {
    // Check if user already had an alias (changing vs first-time setting)
    const isChangingAlias = user.alias !== null;

    const approvalConfig = settingsManager.getApprovalConfiguration();
    const isInitialAdmin = String(user.telegram_id) === config.initialAdminTelegramId;
    const autoApprove = !approvalConfig.enabled || (isInitialAdmin && !user.needs_reapproval);
    await setUserAlias(user.id, text, autoApprove);
    aliasInputMode.delete(user.telegram_id);

    const rankEmoji = getRankEmoji(user.reputation);

    // Different messages for first-time vs changing alias
    if (isChangingAlias) {
      // User is changing their existing alias
      await ctx.reply(
        `✅ <b>Alias Changed!</b>\n\n` +
          `Your new alias: ${rankEmoji} ${escapeHtml(text)}\n\n` +
          `Your alias has been successfully updated. Everyone in the lobby will now see your new alias.`,
        { parse_mode: "HTML" }
      );
      logger.info(`User ${user.telegram_id} changed alias`);
    } else {
      // User is setting alias for the first time. Invite slot was already
      // reserved at click time (startCommand.ts /start invite_<code>) and
      // is confirmed later, when the user meets the initial media quota.
      // Just clear the in-memory session hint — the persistent reservation
      // in invitation_uses is the source of truth.
      const { clearInviteSession } = await import(
        "../../services/invitationService"
      );
      clearInviteSession(user.telegram_id);

      // Check if instant mode is enabled
      if (!autoApprove && approvalConfig.mode === "instant") {
        // Instant mode - trigger approval immediately
        const initialReq = settingsManager.getInitialMediaRequirement();
        const mediaNote = initialReq > 0
          ? `\n📸 Send ${initialReq} media items to complete your initial requirement.`
          : "";
        await ctx.reply(
          `✅ <b>Alias Set!</b>\n\n` +
            `Your alias: ${rankEmoji} ${escapeHtml(text)}\n\n` +
            `⚡ <b>Instant Approval Mode</b>\n` +
            `Your profile has been submitted for admin approval. You'll be notified once approved!${mediaNote}\n\n` +
            `Type /help for more information while you wait.`,
          { parse_mode: "HTML" }
        );

        logger.info(
          `User ${user.telegram_id} set alias - triggering instant approval`
        );

        // Update user object with new alias
        user.alias = text;

        // Set initial window for media submission (instant mode still tracks initial media)
        if (initialReq > 0) {
          const { query: dbQuery } = await import("../../../db");
          const initialWindowMinutes = settingsManager.getInitialMediaWindowMinutes();
          await dbQuery(
            `UPDATE users SET initial_window_expires_at = NOW() + INTERVAL '${initialWindowMinutes} minutes' WHERE id = $1`,
            [user.id]
          );
        }

        // Trigger approval request
        const { sendApprovalRequest } = await import(
          "../../middleware/relay/approvalFlow"
        );
        await sendApprovalRequest(ctx, user, []);
      } else {
        // Normal mode messages based on approval configuration
        let nextSteps = "";

        if (autoApprove) {
          invalidateRecipientCache();
          const reason = approvalConfig.enabled ? "initial admin" : "approval disabled";
          logger.info(`Auto-approved user ${user.telegram_id} (${reason})`);

          // Sync lobby topics for the newly approved user (if topics enabled)
          try {
            const { settingsManager: sm } = await import("../../../utils/settingsManager");
            if (sm.getTopicsEnabled()) {
              const topicService = await import("../../services/topicService");
              const { roleCache } = await import("../../services/roleService");
              const userRole = user.role_id ? roleCache.getById(user.role_id) : null;
              const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;
              await topicService.syncAllTopicsForUser(ctx.api, user.telegram_id, user.id, isStaff, user.is_whitelisted);
              logger.info(`Synced lobby topics for auto-approved user ${user.id}`);
            }
          } catch (topicError) {
            logger.error("Failed to sync topics for auto-approved user", {
              userId: user.id,
              error: topicError instanceof Error ? topicError.message : topicError,
            });
          }

          nextSteps = isInitialAdmin && !user.needs_reapproval
            ? "Open /setup to choose the approval mode, quotas, and other lobby settings."
            : "🎉 You can now start chatting in the lobby!\n\nSend any message to chat with other members.";
        } else if (approvalConfig.mode === "text") {
          nextSteps =
            `📝 Next, you need to submit a text introduction.\n\n` +
            `Use /intro to write your introduction (${approvalConfig.textMinLength}-${approvalConfig.textMaxLength} characters).`;
        } else if (approvalConfig.mode === "hybrid") {
          nextSteps =
            `📋 Next, you need to complete:\n` +
            `• 📸 Send ${settingsManager.getInitialMediaRequirement()} media items\n` +
            `• ✍️ Submit a text introduction (/intro)\n\n` +
            `${approvalConfig.hybridRequireBoth ? "Both are required" : "Complete either one"} to trigger approval.`;
        } else {
          // Media mode (default)
          nextSteps =
            `📸 Send ${settingsManager.getInitialMediaRequirement()} media items within the next ${settingsManager.getInitialMediaWindowMinutes()} minutes to fully join the lobby.\n\n` +
            `Media can be: Photos 🖼️, Videos 🎥, Documents 📄, Audio 🎵, Voice 🎤, Animations 🎞️`;
        }

        await ctx.reply(
          `✅ <b>Alias Set!</b>\n\n` +
            `Your alias: ${rankEmoji} ${escapeHtml(text)}\n\n` +
            `<b>Next Steps:</b>\n` +
            `${nextSteps}\n\n` +
            `Type /help for more information!`,
          {
            parse_mode: "HTML",
            reply_markup: isInitialAdmin && !user.needs_reapproval
              ? new InlineKeyboard().text("Set up the lobby", "lobby_setup:open")
              : undefined,
          }
        );

        logger.info(`User ${user.telegram_id} set alias`);
      }
    }
  } catch (error) {
    logger.error("Error setting alias", { error, userId: user.id });
    await ctx.reply("❌ An error occurred. Please try again.");
  }
});
