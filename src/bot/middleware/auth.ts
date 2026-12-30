// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Context, MiddlewareFn } from "grammy";
import {
  getUserByTelegramId,
  createUser,
  User,
  updateTelegramInfo,
  checkAndUnbanExpiredBans,
  updateLastActive,
} from "../services/user";
import { logger } from "../../utils/logger";
import { safeSendMessage } from "../../utils/telegram";
import * as dynamicSettings from '../../utils/dynamicSettings';
import {
  getPendingModerationAction,
  getPendingRejectionAction,
} from "../handlers/callbacks/shared/utilities";
import {
  flagWarningSessionsMap,
  flagBanSessionsMap,
} from "../handlers/callbacks/shared/helpers";

/**
 * Extended context with user data
 */
export interface BotContext extends Context {
  dbUser?: User;
}

/**
 * Middleware to load or create user from database
 * Attaches user to context as ctx.dbUser
 */
export const authMiddleware: MiddlewareFn<BotContext> = async (ctx, next) => {
  if (!ctx.from) {
    return next();
  }

  try {
    // Skip user creation and removal checks for admin group interactions
    // (e.g., callback queries from approval buttons). These are admins managing
    // users, not users who need to acknowledge removals or complete onboarding.
    const chatId = ctx.chat?.id.toString();
    const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
    const isAdminGroup = adminGroupChatId && chatId === adminGroupChatId;

    let user = await getUserByTelegramId(ctx.from.id);

    // Create new user if not exists
    if (!user) {
      // If this is from the admin group, skip all user-facing checks and proceed
      if (isAdminGroup) {
        ctx.dbUser = undefined;
        return next();
      }

      // Check if this user has been preemptively banned (ban stored in archive)
      const { findActivePreban } = await import("../services/userArchiveService");
      const preban = await findActivePreban(ctx.from.id);
      if (preban) {
        const banMessage = preban.bannedUntil
          ? `❌ <b>You are temporarily banned from the lobby.</b>\n\n` +
            `Reason: ${preban.banReason || "No reason provided"}\n` +
            `Ban expires: ${new Date(preban.bannedUntil).toLocaleString()}`
          : `❌ <b>You have been permanently banned from the lobby.</b>\n\n` +
            `Reason: ${preban.banReason || "No reason provided"}`;

        await safeSendMessage(ctx, banMessage, { parse_mode: "HTML" });
        return;
      }

      // Check if returning user is on cooldown before creating entry
      // This prevents creating incomplete "clutter" entries for users who can't proceed
      const { canUserReapply } = await import("../services/removalService");
      const reapplyStatus = await canUserReapply(ctx.from.id);

      if (!reapplyStatus.canReapply) {
        // User is on cooldown or has unacknowledged removal
        // Don't create user entry
        logger.info(
          `Skipping user creation for ${ctx.from.id} - on cooldown or pending acknowledgment`
        );
        ctx.dbUser = undefined;

        // If this is a /start command, let the /start handler show the appropriate message
        const isStartCommand =
          ctx.message &&
          "text" in ctx.message &&
          ctx.message.text?.startsWith("/start");

        // Also allow ack_removal callback queries through so deleted users
        // can acknowledge their removal reason via the inline button
        const isAckRemovalCallback =
          ctx.callbackQuery &&
          "data" in ctx.callbackQuery &&
          ctx.callbackQuery.data?.startsWith("ack_removal:");

        if (isStartCommand || isAckRemovalCallback) {
          return next();
        }

        // For non-/start messages, show the removal reason directly
        // This prevents confusing "set alias first" messages for archived users
        const {
          getUnacknowledgedRemoval,
          formatRemovalReason,
          formatCooldownMessage,
        } = await import("../services/removalService");

        const unacknowledgedRemoval = await getUnacknowledgedRemoval(
          ctx.from.id
        );
        if (unacknowledgedRemoval) {
          const reasonDisplay = formatRemovalReason(unacknowledgedRemoval);
          await safeSendMessage(
            ctx,
            `⚠️ <b>Account Removed</b>\n\n` +
              `${reasonDisplay}\n\n` +
              `Please send /start to acknowledge and continue.`,
            { parse_mode: "HTML" }
          );
          return;
        }

        // Cooldown active
        if (reapplyStatus.waitUntil) {
          const waitMessage = formatCooldownMessage(reapplyStatus.waitUntil);
          await safeSendMessage(
            ctx,
            `⏳ <b>Cooldown Active</b>\n\n` +
              `${waitMessage}\n\n` +
              `Please try again later.`,
            { parse_mode: "HTML" }
          );
          return;
        }

        // Fallback - direct to /start
        await safeSendMessage(
          ctx,
          `⚠️ Please send /start to continue.`
        );
        return;
      }

      logger.info(`New user detected: ${ctx.from.id}`);
      user = await createUser(
        ctx.from.id,
        ctx.from.first_name,
        ctx.from.last_name,
        ctx.from.username,
        ctx.from.language_code
      );
    } else {
      // Update Telegram info in case it changed
      await updateTelegramInfo(
        user.id,
        ctx.from.first_name,
        ctx.from.last_name,
        ctx.from.username,
        ctx.from.language_code
      );
    }

    // Update last active
    await updateLastActive(user.id);

    // Attach to context
    ctx.dbUser = user;

    return next();
  } catch (error) {
    logger.error("Error in auth middleware", {
      error,
      userId: ctx.from?.id || "unknown",
    });

    // Don't continue execution if we couldn't load user data
    // This prevents downstream handlers from crashing on undefined ctx.dbUser
    await safeSendMessage(
      ctx,
      "⚠️ <b>Service Temporarily Unavailable</b>\n\n" +
        "We're experiencing technical difficulties. Please try again in a moment.\n\n" +
        "If this persists, please contact an administrator.",
      { parse_mode: "HTML" }
    );
    return; // Stop execution, don't call next()
  }
};

/**
 * Middleware to check if user is banned
 * Also auto-unbans users whose temporary bans have expired
 */
export const checkBannedMiddleware: MiddlewareFn<BotContext> = async (
  ctx,
  next
) => {
  if (!ctx.dbUser) {
    return next();
  }

  // /appeal bypass: only for permanently-banned users (banned_until IS NULL).
  // Lets the appeal command reach the command handler so eligibility is checked there.
  // Match `/appeal`, `/appeal@bot`, and `/appeal <reason>` — but only when the user
  // is currently perma-banned. Temp-banned and unbanned users still get the
  // standard ban / pass-through flow below.
  if (
    ctx.message &&
    "text" in ctx.message &&
    typeof ctx.message.text === "string" &&
    /^\/appeal(@\w+)?(\s|$)/i.test(ctx.message.text) &&
    ctx.dbUser.is_banned === true &&
    ctx.dbUser.banned_until == null
  ) {
    return next();
  }

  // Check and unban expired temporary bans
  try {
    const unbannedUserIds = await checkAndUnbanExpiredBans();

    // If this user was unbanned, refresh their data
    if (unbannedUserIds.includes(ctx.dbUser.id)) {
      logger.info(`User ${ctx.dbUser.id} temporary ban expired, auto-unbanned`);
      const refreshedUser = await getUserByTelegramId(ctx.dbUser.telegram_id);
      if (refreshedUser) {
        ctx.dbUser = refreshedUser;
      }

      // Notify user their ban has expired
      await safeSendMessage(
        ctx,
        `✅ <b>Ban Expired</b>\n\n` +
          `Your temporary ban has expired. Welcome back to the lobby!\n\n` +
          `Please review the rules with /rules`,
        { parse_mode: "HTML" }
      );
    }
  } catch (error) {
    logger.error("Error checking expired bans", { error });
  }

  // Check if user was transferred to another federation bot
  if (ctx.dbUser?.federation_transferred_to) {
    await safeSendMessage(
      ctx,
      `🔀 <b>Transferred</b>\n\n` +
        `You've been transferred to @${ctx.dbUser.federation_transferred_to}.\n\n` +
        `Please use that bot instead.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Check if user is still banned
  if (ctx.dbUser?.is_banned) {
    const banMessage = ctx.dbUser.banned_until
      ? `❌ <b>You are temporarily banned from the lobby.</b>\n\n` +
        `Reason: ${ctx.dbUser.ban_reason || "No reason provided"}\n` +
        `Ban expires: ${new Date(ctx.dbUser.banned_until).toLocaleString()}`
      : `❌ <b>You have been permanently banned from the lobby.</b>\n\n` +
        `Reason: ${ctx.dbUser.ban_reason || "No reason provided"}`;

    await safeSendMessage(ctx, banMessage, { parse_mode: "HTML" });
    return;
  }

  return next();
};

/**
 * Middleware to check if user has set an alias
 * Redirects to alias setup if not set
 */
export const requireAliasMiddleware: MiddlewareFn<BotContext> = async (
  ctx,
  next
) => {
  // Federated messages are relayed from a peer bot that has no local alias.
  // The federation gate (registered before this middleware) already validated
  // the sentinel and set ctx.state.federated — let these pass straight through.
  if ((ctx as any).state?.federated) {
    return next();
  }

  // Skip for /start command
  if (ctx.message && "text" in ctx.message) {
    const text = ctx.message.text;
    if (text?.startsWith("/start")) {
      return next();
    }
  }

  // Skip service messages (pinned_message, new_chat_members, etc.)
  // These are system messages that shouldn't require an alias
  if (ctx.message && isServiceMessage(ctx.message)) {
    return next();
  }

  if (!ctx.dbUser?.alias) {
    // User needs to set alias first
    await safeSendMessage(
      ctx,
      "⚠️ You need to set an alias first.\n" +
        "Please send /start to begin the onboarding process."
    );
    return;
  }

  return next();
};

/**
 * Check if a message is a service message (system message)
 * Service messages include: pinned messages, user joins/leaves, etc.
 */
function isServiceMessage(message: any): boolean {
  return !!(
    message.pinned_message ||
    message.new_chat_members ||
    message.left_chat_member ||
    message.new_chat_title ||
    message.new_chat_photo ||
    message.delete_chat_photo ||
    message.group_chat_created ||
    message.supergroup_chat_created ||
    message.channel_chat_created ||
    message.migrate_to_chat_id ||
    message.migrate_from_chat_id ||
    message.forum_topic_created ||
    message.forum_topic_edited ||
    message.forum_topic_closed ||
    message.forum_topic_reopened
  );
}

/**
 * Middleware to check if user has moderation permissions
 */
export const requireModMiddleware: MiddlewareFn<BotContext> = async (
  ctx,
  next
) => {
  if (!ctx.dbUser) {
    await safeSendMessage(ctx, "❌ Access denied.");
    return;
  }

  const { hasAnyPermission } = await import("../services/roleService");
  if (
    !hasAnyPermission(ctx.dbUser, [
      "warn_users",
      "kick_users",
      "ban_users",
      "mute_users",
    ])
  ) {
    await safeSendMessage(
      ctx,
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  return next();
};

/**
 * Middleware to check if user has admin permissions
 */
export const requireAdminMiddleware: MiddlewareFn<BotContext> = async (
  ctx,
  next
) => {
  if (!ctx.dbUser) {
    await safeSendMessage(ctx, "❌ Access denied.");
    return;
  }

  const { hasPermission } = await import("../services/roleService");
  if (!hasPermission(ctx.dbUser, "manage_settings")) {
    await safeSendMessage(ctx, "❌ This command is only available to admins.");
    return;
  }

  return next();
};

/**
 * Middleware to ensure conversation is in private chat
 * Exception: Allow callback queries from admin group for buttons
 */
export const privateOnlyMiddleware: MiddlewareFn<BotContext> = async (
  ctx,
  next
) => {
  // Ephemeral group messages are private to the bot and one recipient.
  // Never send them through moderation or relay middleware.
  const callbackMessage = ctx.callbackQuery?.message;
  if (
    ctx.message?.ephemeral_message_id !== undefined ||
    ctx.editedMessage?.ephemeral_message_id !== undefined ||
    (callbackMessage && "ephemeral_message_id" in callbackMessage)
  ) {
    return;
  }

  const chatId = ctx.chat?.id.toString();
  const adminGroupChatId = dynamicSettings.getAdminGroupChatId();

  // Allow payment-related updates (pre_checkout_query, successful_payment)
  if ("pre_checkout_query" in ctx.update) {
    logger.info("✅ Allowing pre_checkout_query update through privateOnlyMiddleware");
    return next();
  }

  // Allow callback queries from admin group (for approval buttons, etc.)
  if (ctx.callbackQuery) {
    if (
      adminGroupChatId && chatId === adminGroupChatId
    ) {
      logger.debug(`Allowing callback query from admin group: ${chatId}`);
      return next();
    }
  }

  // Allow messages from admin group forum topics
  if (
    ctx.message &&
    adminGroupChatId &&
    chatId === adminGroupChatId &&
    "message_thread_id" in ctx.message &&
    ctx.message.message_thread_id
  ) {
    logger.debug(`Allowing message from admin group forum topic: ${ctx.message.message_thread_id}`);
    return next();
  }

  // Allow text messages from admin group ONLY when there's a pending action
  if (
    ctx.message &&
    "text" in ctx.message &&
    adminGroupChatId && chatId === adminGroupChatId
  ) {
    const userId = ctx.from?.id;
    if (userId) {
      // Check if this user has pending actions that require text input
      const hasPendingModAction = getPendingModerationAction(userId);
      const hasPendingRejection = getPendingRejectionAction(userId);
      const hasFlagWarningSession = flagWarningSessionsMap.has(userId);
      const hasFlagBanSession = flagBanSessionsMap.has(userId);
      // Lazy import to avoid circular deps with handlers/textInput.
      const { hasPendingAppealRejectSession } = require("../handlers/textInput/appealRejectTextInput") as typeof import("../handlers/textInput/appealRejectTextInput");
      const hasAppealRejectSession = hasPendingAppealRejectSession(userId);

      logger.info(
        `[ADMIN TEXT CHECK] User ${userId} text in admin group - ` +
        `PendingMod: ${!!hasPendingModAction}, ` +
        `PendingReject: ${!!hasPendingRejection} (data: ${JSON.stringify(hasPendingRejection)}), ` +
        `FlagWarn: ${hasFlagWarningSession}, ` +
        `FlagBan: ${hasFlagBanSession}, ` +
        `AppealReject: ${hasAppealRejectSession}`
      );

      if (hasPendingModAction || hasPendingRejection || hasFlagWarningSession || hasFlagBanSession || hasAppealRejectSession) {
        logger.info(
          `[ALLOWED] Allowing text message from admin group for user ${userId}`
        );
        return next();
      } else {
        logger.info(
          `[BLOCKED] Blocking text message from admin group for user ${userId} - no pending action`
        );
      }
    }
  }

  // Only allow private chats for regular messages
  if (ctx.chat?.type !== "private") {
    return;
  }

  return next();
};
