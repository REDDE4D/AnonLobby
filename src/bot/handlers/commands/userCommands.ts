import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import { canChangeAlias } from "../../services/user";
import { getUserStats, formatStats } from "../../services/statsService";
import {
  getRankEmoji,
  getAllRanks,
  getRankPerks,
  getQuotaForRank,
} from "../../services/rankService";
import { config } from "../../../utils/config";
import { settingsManager } from "../../../utils/settingsManager";
import { logger } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";
import { getAliasInputMode } from "./aliasHandler";
import { hasAnyPermission, hasPermission } from "../../services/roleService";

export const userCommands = new Composer<BotContext>();

/**
 * /start command - onboarding flow
 */
userCommands.command("start", async (ctx) => {
  // Handle case where user wasn't created due to cooldown
  // (authMiddleware skips user creation for users on cooldown to prevent clutter)
  if (!ctx.dbUser) {
    const {
      canUserReapply,
      getUnacknowledgedRemoval,
      formatRemovalReason,
      formatCooldownMessage,
    } = await import("../../services/removalService");
    const { InlineKeyboard } = await import("grammy");

    // Check for unacknowledged removal first
    const unacknowledgedRemoval = await getUnacknowledgedRemoval(ctx.from!.id);
    if (unacknowledgedRemoval) {
      const reasonDisplay = formatRemovalReason(unacknowledgedRemoval);
      await ctx.reply(
        `⚠️ <b>Previous Removal</b>\n\n` +
          `${reasonDisplay}\n\n` +
          `Please acknowledge this before continuing.`,
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard()
            .text("✅ I understand", `ack_removal:${unacknowledgedRemoval.id}`),
        }
      );
      return;
    }

    // Check cooldown
    const reapplyStatus = await canUserReapply(ctx.from!.id);
    if (!reapplyStatus.canReapply && reapplyStatus.waitUntil) {
      const waitMessage = formatCooldownMessage(reapplyStatus.waitUntil);
      await ctx.reply(
        `⏳ <b>Cooldown Active</b>\n\n` +
          `${waitMessage}\n\n` +
          `Please try again later.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Shouldn't reach here, but handle gracefully
    await ctx.reply(
      "⚠️ Something went wrong. Please try /start again.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const user = ctx.dbUser;

  // Check for deep link parameters
  const startPayload = ctx.message!.text.split(" ")[1];

  // Handle invite deep link: /start invite_<code>
  if (startPayload && startPayload.startsWith("invite_")) {
    const inviteCode = startPayload.substring(7); // Remove "invite_" prefix

    // Validate code format
    if (!inviteCode || inviteCode.length > 32 || !/^[A-Za-z0-9_-]+$/.test(inviteCode)) {
      await ctx.reply("❌ Invalid invite link format.", { parse_mode: "HTML" });
      return;
    }

    const { getInvitationByCode, setInviteSession } = await import(
      "../../services/invitationService"
    );

    const invitation = await getInvitationByCode(inviteCode);

    if (!invitation) {
      await ctx.reply("❌ This invite link is invalid or does not exist.", {
        parse_mode: "HTML",
      });
      return;
    }

    if (invitation.status === "used") {
      await ctx.reply("❌ This invite link has already been used.", {
        parse_mode: "HTML",
      });
      return;
    }

    if (invitation.status !== "approved") {
      await ctx.reply("❌ This invite link is not valid.", {
        parse_mode: "HTML",
      });
      return;
    }

    if (new Date(invitation.expires_at) < new Date()) {
      await ctx.reply("❌ This invite link has expired.", {
        parse_mode: "HTML",
      });
      return;
    }

    // Prevent user from using their own invite code
    if (invitation.recommender_user_id === user.id) {
      await ctx.reply("❌ You cannot use your own invite link.", {
        parse_mode: "HTML",
      });
      return;
    }

    // For returning approved users, they're already in the lobby
    if (user.alias && user.is_approved) {
      await ctx.reply("ℹ️ You're already a member of the lobby!", {
        parse_mode: "HTML",
      });
      return;
    }

    // Store the invite code in session for consumption during alias setup
    setInviteSession(user.telegram_id, inviteCode);

    logger.info(`User ${user.telegram_id} initiated onboarding with invite code`, {
      inviteCode,
      invitationId: invitation.id,
    });

    // Fall through to normal /start flow (don't return)
  }

  // Handle message link deep link (e.g., /start msg_base64data)
  if (startPayload && startPayload.startsWith("msg_")) {
    // Handle message link deep link
    try {
      const encodedData = startPayload.substring(4); // Remove "msg_" prefix

      // Validate base64url format and length
      if (
        !encodedData ||
        encodedData.length > 100 ||
        !/^[A-Za-z0-9_-]+$/.test(encodedData)
      ) {
        logger.warn("Invalid deep link format", {
          encodedData,
          userId: user.id,
        });
        await ctx.reply(
          "❌ Invalid message link format. Please ask an admin for a new link.",
          { parse_mode: "HTML" }
        );
        return;
      }

      const linkData = Buffer.from(encodedData, "base64url").toString("utf-8");
      const parts = linkData.split(":");

      // Validate structure
      if (parts.length !== 2) {
        logger.warn("Invalid deep link structure", {
          linkData,
          userId: user.id,
        });
        await ctx.reply(
          "❌ Invalid message link structure. Please ask an admin for a new link.",
          { parse_mode: "HTML" }
        );
        return;
      }

      const messageId = parseInt(parts[0], 10);
      const userId = parseInt(parts[1], 10);

      // Validate parsed values
      if (isNaN(messageId) || isNaN(userId) || messageId <= 0 || userId <= 0) {
        logger.warn("Invalid deep link values", {
          messageId,
          userId: user.id,
          linkData,
        });
        await ctx.reply(
          "❌ Invalid message link data. Please ask an admin for a new link.",
          { parse_mode: "HTML" }
        );
        return;
      }

      // Verify this link is for this user
      if (userId !== user.id) {
        await ctx.reply(
          "❌ This message link is for a different user. Please ask an admin to generate a link for you.",
          { parse_mode: "HTML" }
        );
        return;
      }

      // Get the message
      const { getMessageById } = await import("../../services/mediaService");
      const message = await getMessageById(messageId);

      if (!message) {
        await ctx.reply("❌ Message not found. It may have been deleted.", {
          parse_mode: "HTML",
        });
        return;
      }

      // Get the relayed message ID for this user
      const { getRelayedMessageId } = await import(
        "../../middleware/relay/messageMapper"
      );
      const relayedMessageId = await getRelayedMessageId(messageId, user.id);

      if (!relayedMessageId) {
        await ctx.reply(
          "❌ This message was not sent to you or has been deleted.",
          { parse_mode: "HTML" }
        );
        return;
      }

      // Get sender info for the reference message
      const { getUserById } = await import("../../services/user");
      const sender = await getUserById(message.sender_user_id);
      const senderAlias = sender?.alias || "Unknown";
      const rankEmoji = getRankEmoji(sender?.reputation || 0);

      // Send a message that quotes/replies to the original message
      // This creates a clickable quote that users can tap to jump to the message
      try {
        await ctx.api.sendMessage(
          user.telegram_id,
          `🔗 <b>Here's the message you're looking for:</b>\n\n` +
            `📤 From: ${rankEmoji} ${escapeHtml(senderAlias)}\n` +
            `📅 Sent: ${new Date(message.created_at).toLocaleString()}\n\n` +
            `<i>👆 Tap the quoted message above to jump to it in your chat.</i>`,
          {
            parse_mode: "HTML",
            reply_parameters: {
              message_id: relayedMessageId,
            },
          }
        );

        logger.info(`User ${user.id} accessed message via deep link`, {
          messageId,
          relayedMessageId,
        });
      } catch (error) {
        logger.warn("Could not create quote reference for deep link", {
          error,
          messageId,
          userId: user.id,
        });

        // Fallback: send without quote
        await ctx.reply(
          `🔗 <b>Message Reference</b>\n\n` +
            `📤 From: ${rankEmoji} ${escapeHtml(senderAlias)}\n` +
            `📅 Sent: ${new Date(message.created_at).toLocaleString()}\n` +
            `📊 Type: ${message.type}\n\n` +
            `<i>Scroll up to find this message in your chat history.</i>`,
          { parse_mode: "HTML" }
        );
      }

      return;
    } catch (error) {
      logger.error("Error handling message deep link", {
        error,
        userId: user.id,
      });
      await ctx.reply(
        "❌ Invalid message link. Please ask an admin for a new link.",
        { parse_mode: "HTML" }
      );
      return;
    }
  }

  // Check for previous removal (rejection, quota failure, etc.)
  // This shows the reason and allows acknowledgment before proceeding
  const {
    getUnacknowledgedRemoval,
    canUserReapply,
    formatRemovalReason,
    formatCooldownMessage,
  } = await import("../../services/removalService");
  const { getActiveUserCount } = await import("../../services/user");
  const { InlineKeyboard } = await import("grammy");

  const unacknowledgedRemoval = await getUnacknowledgedRemoval(user.telegram_id);
  if (unacknowledgedRemoval) {
    // Show the removal reason and ask for acknowledgment
    const reasonDisplay = formatRemovalReason(unacknowledgedRemoval);
    await ctx.reply(
      `⚠️ <b>Previous Removal</b>\n\n` +
        `${reasonDisplay}\n\n` +
        `Please acknowledge this before continuing.`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("✅ I understand", `ack_removal:${unacknowledgedRemoval.id}`),
      }
    );
    return;
  }

  // Check cooldown for returning users who were previously removed
  const reapplyStatus = await canUserReapply(user.telegram_id);
  if (!reapplyStatus.canReapply && reapplyStatus.waitUntil) {
    const waitMessage = formatCooldownMessage(reapplyStatus.waitUntil);
    await ctx.reply(
      `⏳ <b>Cooldown Active</b>\n\n` +
        `${waitMessage}\n\n` +
        `Please try again later.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Check lobby capacity for new/returning users (before any approval)
  const activeCount = await getActiveUserCount();
  const maxLobbySize = settingsManager.getMaxLobbySize();
  const isNewUser = !user.alias;
  const needsCapacityCheck = isNewUser || user.needs_reapproval;

  if (needsCapacityCheck && maxLobbySize > 0 && activeCount >= maxLobbySize) {
    await ctx.reply(
      `🚫 <b>Lobby Full</b>\n\n` +
        `The lobby is currently at maximum capacity (${activeCount}/${maxLobbySize} members).\n\n` +
        `Please try again later when space becomes available.`,
      { parse_mode: "HTML" }
    );
    logger.info(`Blocked user ${user.telegram_id} from joining - lobby at capacity`, {
      activeCount,
      maxLobbySize,
    });
    return;
  }

  // Check if user needs re-approval (e.g., after being kicked)
  if (user.needs_reapproval) {
    const approvalConfig = settingsManager.getApprovalConfiguration();
    const approvalMode = approvalConfig.mode;
    const { query } = await import("../../../db");
    const { createPendingApprovalEnhanced, approveUserWithCapacityCheck } = await import(
      "../../services/approvalService"
    );

    // If approval system is disabled, auto-approve immediately
    if (!approvalConfig.enabled) {
      const { invalidateRecipientCache } = await import("../../services/user");
      await query(
        `UPDATE users SET needs_reapproval = FALSE, is_approved = TRUE, joined_at = COALESCE(joined_at, NOW()),
         weekly_period_start = NOW(), weekly_media_count = 0 WHERE id = $1`,
        [user.id]
      );
      invalidateRecipientCache();
      logger.info(`Auto-approved re-approval user ${user.telegram_id} (approval disabled)`);

      // Sync lobby topics for the re-approved user (if topics enabled)
      try {
        const { settingsManager: sm } = await import("../../../utils/settingsManager");
        if (sm.getTopicsEnabled()) {
          const topicService = await import("../../services/topicService");
          const { roleCache } = await import("../../services/roleService");
          const userRole = user.role_id ? roleCache.getById(user.role_id) : null;
          const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;
          await topicService.syncAllTopicsForUser(ctx.api, user.telegram_id, user.id, isStaff);
          logger.info(`Synced lobby topics for re-approved user ${user.id}`);
        }
      } catch (topicError) {
        logger.error("Failed to sync topics for re-approved user", {
          userId: user.id,
          error: topicError instanceof Error ? topicError.message : topicError,
        });
      }

      const rankEmoji = getRankEmoji(user.reputation);
      await ctx.reply(
        `✅ <b>Welcome back to ${config.lobbyName}</b>, ${rankEmoji} ${escapeHtml(user.alias!)}!\n\n` +
          `You have been re-approved and can now send messages to the lobby.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    if (approvalMode === "instant") {
      // Instant approval - create and auto-approve
      const pending = await createPendingApprovalEnhanced({
        userId: user.id,
        messageIds: [],
        approvalMode: "instant",
      });

      if (pending) {
        const { updateApprovalStatus } = await import(
          "../../services/approvalService"
        );
        await updateApprovalStatus(pending.id, "approved");
      }

      // Atomically check capacity AND set is_approved flag
      // This prevents race conditions where concurrent approvals exceed capacity
      const approvalResult = await approveUserWithCapacityCheck(user.id);

      if (!approvalResult.success && approvalResult.reason === "capacity_full") {
        // Revert the pending approval status - keep needs_reapproval TRUE so they can try again
        if (pending) {
          await query(
            `UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`,
            [pending.id]
          );
        }
        await ctx.reply(
          `🚫 <b>Lobby Full</b>\n\n` +
            `The lobby reached maximum capacity (${approvalResult.activeCount}/${approvalResult.maxLobbySize} members) while processing your request.\n\n` +
            `Please try again later when space becomes available.`,
          { parse_mode: "HTML" }
        );
        return;
      }

      // CRITICAL: Verify is_approved was actually set
      const { getUserById } = await import("../../services/user");
      const verifiedUser = await getUserById(user.id);
      if (!verifiedUser?.is_approved) {
        logger.error(
          `[INSTANT-APPROVAL] CRITICAL: User ${user.id} (${user.alias}) does not have is_approved=TRUE after instant approval! ` +
          `approvalResult.success=${approvalResult.success}, reason=${approvalResult.reason}`
        );

        // Keep needs_reapproval TRUE so they can retry
        if (pending) {
          await query(
            `UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`,
            [pending.id]
          );
        }

        await ctx.reply(
          `⚠️ <b>Approval Error</b>\n\n` +
            `There was an error completing your re-approval. Please try again or contact an administrator.`,
          { parse_mode: "HTML" }
        );
        return;
      }

      // needs_reapproval is cleared and weekly quota reset by approveUserWithCapacityCheck

      // Sync lobby topics for the instant-approved user (if topics enabled)
      try {
        const { settingsManager: sm } = await import("../../../utils/settingsManager");
        if (sm.getTopicsEnabled()) {
          const topicService = await import("../../services/topicService");
          const { roleCache } = await import("../../services/roleService");
          const userRole = user.role_id ? roleCache.getById(user.role_id) : null;
          const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;
          await topicService.syncAllTopicsForUser(ctx.api, user.telegram_id, user.id, isStaff);
          logger.info(`Synced lobby topics for instant-approved user ${user.id}`);
        }
      } catch (topicError) {
        logger.error("Failed to sync topics for instant-approved user", {
          userId: user.id,
          error: topicError instanceof Error ? topicError.message : topicError,
        });
      }

      const rankEmoji = getRankEmoji(user.reputation);
      await ctx.reply(
        `✅ <b>Welcome back to ${
          config.lobbyName
        }</b>, ${rankEmoji} ${escapeHtml(user.alias!)}!\n\n` +
          `You have been re-approved and can now send messages to the lobby.`,
        { parse_mode: "HTML" }
      );
    } else if (approvalMode === "media") {
      // Set initial window for media submission
      const initialWindowMinutes =
        settingsManager.getInitialMediaWindowMinutes();
      await query(
        `UPDATE users SET initial_window_expires_at = NOW() + INTERVAL '${initialWindowMinutes} minutes' WHERE id = $1`,
        [user.id]
      );

      const rankEmoji = getRankEmoji(user.reputation);
      const initialRequirement = settingsManager.getInitialMediaRequirement();
      await ctx.reply(
        `👋 <b>Welcome back</b>, ${rankEmoji} ${escapeHtml(user.alias!)}!\n\n` +
          `📸 <b>Re-Approval Required</b>\n\n` +
          `Please submit <b>${initialRequirement} media items</b> within the next <b>${initialWindowMinutes} minutes</b> to request re-approval.\n\n` +
          `Once submitted, the admins will review your request.`,
        { parse_mode: "HTML" }
      );
    } else if (approvalMode === "text") {
      const rankEmoji = getRankEmoji(user.reputation);
      await ctx.reply(
        `👋 <b>Welcome back</b>, ${rankEmoji} ${escapeHtml(user.alias!)}!\n\n` +
          `📝 <b>Re-Approval Required</b>\n\n` +
          `Please send a text introduction to request re-approval.\n\n` +
          `Tell us a bit about yourself or why you'd like to rejoin the lobby.`,
        { parse_mode: "HTML" }
      );
    } else {
      // hybrid mode
      const initialWindowMinutes =
        settingsManager.getInitialMediaWindowMinutes();
      await query(
        `UPDATE users SET initial_window_expires_at = NOW() + INTERVAL '${initialWindowMinutes} minutes' WHERE id = $1`,
        [user.id]
      );

      const rankEmoji = getRankEmoji(user.reputation);
      const initialRequirement = settingsManager.getInitialMediaRequirement();
      await ctx.reply(
        `👋 <b>Welcome back</b>, ${rankEmoji} ${escapeHtml(user.alias!)}!\n\n` +
          `📋 <b>Re-Approval Required</b>\n\n` +
          `Please submit:\n` +
          `• <b>${initialRequirement} media items</b> within <b>${initialWindowMinutes} minutes</b>\n` +
          `• <b>A text introduction</b> about yourself\n\n` +
          `Once you've submitted both, the admins will review your request.`,
        { parse_mode: "HTML" }
      );
    }

    return;
  }

  if (user.alias) {
    // User already has an alias
    const rankEmoji = getRankEmoji(user.reputation);
    await ctx.reply(
      `Welcome back to <b>${config.lobbyName}</b>, ${rankEmoji} ${escapeHtml(
        user.alias
      )}!\n\n` +
        `Send any message to chat with the lobby, or use /help for more info.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Check if registration is open for new users (or if user is on allowlist)
  if (!settingsManager.isRegistrationAllowed(user.telegram_id)) {
    await ctx.reply(
      `🚫 <b>Registration Closed</b>\n\n` +
        `New registrations are currently not being accepted.\n\n` +
        `Please check back later or contact an administrator for more information.`,
      { parse_mode: "HTML" }
    );
    logger.info(`Blocked new user registration (registration closed)`, {
      telegramId: user.telegram_id,
    });
    return;
  }

  // Check if invite-only mode is enabled and user doesn't have a valid invite
  if (settingsManager.getInviteOnlyEnabled()) {
    const { getInviteSession } = await import("../../services/invitationService");
    const pendingInviteCode = getInviteSession(user.telegram_id);

    if (!pendingInviteCode) {
      await ctx.reply(
        `🔒 <b>Invite Only</b>\n\n` +
          `${config.lobbyName} is currently invite-only.\n\n` +
          `You need a valid invite link from an existing member to join.\n\n` +
          `<i>If you have an invite link, please use it to access the lobby.</i>`,
        { parse_mode: "HTML" }
      );
      logger.info(`Blocked new user - invite-only mode active`, {
        telegramId: user.telegram_id,
      });
      return;
    }
  }

  // New user - display rules first
  const { getActiveRules, formatRulesMessage } = await import(
    "../../services/rulesService"
  );

  const rules = await getActiveRules();
  const rulesMessage = formatRulesMessage(rules);

  // Send rules
  await ctx.reply(rulesMessage, { parse_mode: "HTML" });

  // New user - ask for alias
  const aliasInputMode = getAliasInputMode();
  aliasInputMode.set(user.telegram_id, true);

  // Get approval configuration to show correct join requirements
  const approvalConfig = settingsManager.getApprovalConfiguration();

  // Build requirements message based on approval mode
  let requirementsText = "";

  if (!approvalConfig.enabled) {
    // No approval required
    requirementsText =
      `<b>Getting Started:</b>\n` +
      `1️⃣ Choose an alias (display name)\n` +
      `2️⃣ Start chatting right away!\n` +
      `3️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
  } else {
    // Approval required - show requirements based on mode
    switch (approvalConfig.mode) {
      case "media":
        requirementsText =
          `<b>Getting Started:</b>\n` +
          `1️⃣ Choose an alias (display name)\n` +
          `2️⃣ 📸 Send ${approvalConfig.mediaRequirement} media items within ${approvalConfig.mediaWindowMinutes} minutes for approval\n` +
          `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
          `4️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
        break;

      case "text":
        requirementsText =
          `<b>Getting Started:</b>\n` +
          `1️⃣ Choose an alias (display name)\n` +
          `2️⃣ ✍️ Write an introduction (${approvalConfig.textMinLength}-${approvalConfig.textMaxLength} characters) with /intro\n` +
          `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
          `4️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
        break;

      case "instant":
        requirementsText =
          `<b>Getting Started:</b>\n` +
          `1️⃣ Choose an alias (display name)\n` +
          `2️⃣ ⚡ Your approval request will be sent immediately\n` +
          `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
          `4️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
        break;

      case "hybrid":
        if (approvalConfig.hybridRequireBoth) {
          // Both required (AND logic)
          requirementsText =
            `<b>Getting Started:</b>\n` +
            `1️⃣ Choose an alias (display name)\n` +
            `2️⃣ 🔀 Complete BOTH requirements:\n` +
            `   📸 Send ${approvalConfig.mediaRequirement} media items within ${approvalConfig.mediaWindowMinutes} minutes\n` +
            `   ✍️ Write an introduction (${approvalConfig.textMinLength}-${approvalConfig.textMaxLength} chars) with /intro\n` +
            `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
            `4️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
        } else {
          // Either required (OR logic)
          requirementsText =
            `<b>Getting Started:</b>\n` +
            `1️⃣ Choose an alias (display name)\n` +
            `2️⃣ 🔀 Complete EITHER requirement:\n` +
            `   📸 Send ${approvalConfig.mediaRequirement} media items within ${approvalConfig.mediaWindowMinutes} minutes, OR\n` +
            `   ✍️ Write an introduction (${approvalConfig.textMinLength}-${approvalConfig.textMaxLength} chars) with /intro\n` +
            `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
            `4️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
        }
        break;
    }
  }

  await ctx.reply(
    `🎭 Welcome to <b>${config.lobbyName}</b>!\n\n` +
      `This is an anonymous lobby where you chat with others using an alias.\n\n` +
      requirementsText +
      `<b>Please choose your alias:</b>\n` +
      `• 3-24 characters\n` +
      `• Can include emoji and spaces\n` +
      `• Must be unique\n\n` +
      `Send your desired alias now:`,
    { parse_mode: "HTML" }
  );
});

/**
 * /help command - Interactive help menu with button navigation
 */
userCommands.command("help", async (ctx) => {
  const user = ctx.dbUser!;
  const isMod = hasAnyPermission(user, ["warn_users", "kick_users", "ban_users", "mute_users"]);
  const isAdmin = hasPermission(user, "manage_settings");

  const helpText =
    `📚 <b>${config.lobbyName} Help</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `💬 <b>HOW IT WORKS</b>\n` +
    `• Messages are relayed anonymously to all members\n` +
    `• Your alias and rank emoji are shown instead of your name\n` +
    `• Rank-based quotas and perks reward active members\n\n` +
    `<i>Select a category below to learn more:</i>`;

  const { InlineKeyboard } = await import("grammy");

  // Build keyboard using fluent builder
  const keyboard = new InlineKeyboard()
    .text("⚡ Basic", "help:basic").text("👥 Social", "help:social")
    .row()
    .text("🎫 Support", "help:support").text("🏆 Ranks", "help:ranks")
    .row()
    .text("📋 Info", "help:info").text("📦 Archive", "help:archive");

  // Add mod/admin buttons if applicable
  if (isMod || isAdmin) {
    keyboard.row();
    if (isMod) {
      keyboard.text("🔧 Mod", "help:mod");
    }
    if (isAdmin) {
      keyboard.text("⚙️ Admin", "help:admin");
    }
  }

  await ctx.reply(helpText, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });
});

/**
 * /stats command
 */
userCommands.command("stats", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  const stats = await getUserStats(user.id);
  if (!stats) {
    await ctx.reply("❌ Could not retrieve your stats.");
    return;
  }

  await ctx.reply(formatStats(stats), { parse_mode: "HTML" });
});

/**
 * /perks command - View all rank tiers and benefits
 */
userCommands.command("perks", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  const allRanks = getAllRanks();

  const lines = [
    `🏆 <b>${config.lobbyName} Rank System</b>`,
    `━━━━━━━━━━━━━━━━━━━━━━`,
    "",
    `<i>Earn reputation by sending media and unlock progressive perks!</i>`,
    "",
    `<b>📊 12 Rank Tiers:</b>`,
    "",
  ];

  // Display all ranks with their thresholds and key perks
  for (const rank of allRanks) {
    const perks = getRankPerks(rank.minReputation);
    const isCurrentRank =
      user.reputation >= rank.minReputation &&
      user.reputation <= rank.maxReputation;

    // Format reputation range
    const repRange =
      rank.maxReputation === Infinity
        ? `${rank.minReputation}+`
        : `${rank.minReputation}-${rank.maxReputation}`;

    // Highlight current rank
    const prefix = isCurrentRank ? "➤ " : "  ";
    const nameBold = isCurrentRank ? `<b>${rank.name}</b>` : rank.name;

    lines.push(`${prefix}${rank.emoji} ${nameBold} (${repRange} rep)`);

    // Show key perks for this rank
    const rankPerks = [];

    // Calculate quota for this rank (based on global setting * rank multiplier)
    const rankQuota = getQuotaForRank(rank.minReputation);
    const globalQuota = settingsManager.getWeeklyMediaRequirement();
    if (rankQuota === 0) {
      rankPerks.push("Quota exempt");
    } else if (rankQuota < globalQuota) {
      rankPerks.push(`${rankQuota} media/week`);
    }

    if (perks.archiveDiscountPercent > 0) {
      rankPerks.push(`${perks.archiveDiscountPercent}% discount`);
    }

    if (perks.badge) {
      rankPerks.push(`${perks.badge} badge`);
    }

    if (perks.aliasCooldownHours === 0) {
      rankPerks.push("Instant alias");
    } else if (perks.aliasCooldownHours < 168) {
      const days = Math.floor(perks.aliasCooldownHours / 24);
      if (days > 0) {
        rankPerks.push(`${days}d cooldown`);
      }
    }

    if (perks.maxPinsPerWeek > 0 && rank.tier >= 4) {
      rankPerks.push(`Pin ${perks.maxPinsPerWeek}/week`);
    }

    if (perks.hasFollowerSystem && rank.tier >= 6) {
      rankPerks.push("Followers");
    }

    if (perks.hasProfileCustomization && rank.tier >= 7) {
      rankPerks.push("Custom bio");
    }

    if (perks.muteImmune) {
      rankPerks.push("Mute immune");
    }

    if (rankPerks.length > 0) {
      lines.push(`    ${rankPerks.slice(0, 3).join(", ")}`);
    }

    lines.push("");
  }

  lines.push(`<b>🎁 Perk Categories:</b>`);
  lines.push(`• <b>Quota Benefits</b> - Reduced weekly requirements`);
  lines.push(`• <b>Cosmetic Perks</b> - Badges, colors, effects`);
  lines.push(`• <b>Social Features</b> - Followers, pins, blocks`);
  lines.push(`• <b>Practical Benefits</b> - Cooldowns, discounts`);
  lines.push("");
  lines.push(
    `<i>💡 Tip: Use /stats to see your current perks and progress</i>`
  );

  await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
});

/**
 * /leaderboard command - View leaderboard with filters
 */
userCommands.command("leaderboard", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  try {
    const {
      getLeaderboardWithCache,
      formatLeaderboardMessage,
      createLeaderboardKeyboard,
    } = await import("../../services/leaderboardService");

    // Default: Daily All Media, page 0
    const result = await getLeaderboardWithCache("daily", "all_media", 100);
    const message = formatLeaderboardMessage(
      result.entries,
      "daily",
      "all_media",
      0
    );
    const keyboard = createLeaderboardKeyboard(
      "daily",
      "all_media",
      0,
      result.totalUsers
    );

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
  } catch (error) {
    logger.error("Error in /leaderboard command", { error, userId: user.id });
    await ctx.reply("❌ Could not load leaderboard. Please try again later.");
  }
});

/**
 * /alias command
 */
userCommands.command("alias", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  // Check cooldown (7 days)
  // Note: alias_changed_at should never be null after migration 016,
  // but we handle it defensively by treating null as recent change
  const cooldownCheck = canChangeAlias(user);
  if (!cooldownCheck.canChange) {
    // Calculate days remaining and available date
    const lastChanged = user.alias_changed_at
      ? new Date(user.alias_changed_at)
      : new Date();
    const availableAt = new Date(
      lastChanged.getTime() + 7 * 24 * 60 * 60 * 1000
    );
    const daysRemaining = Math.ceil(
      (availableAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000)
    );

    await ctx.reply(
      `⏳ <b>Alias Change Cooldown</b>\n\n` +
        `You can only change your alias every 7 days.\n\n` +
        `<b>Current alias:</b> ${escapeHtml(user.alias)}\n` +
        `<b>Last changed:</b> ${lastChanged.toLocaleDateString()}\n` +
        `<b>Available on:</b> ${availableAt.toLocaleDateString()} (${daysRemaining} day${
          daysRemaining === 1 ? "" : "s"
        } remaining)`,
      { parse_mode: "HTML" }
    );
    return;
  }

  const aliasInputMode = getAliasInputMode();
  aliasInputMode.set(user.telegram_id, true);

  await ctx.reply(
    `🔄 <b>Change Alias</b>\n\n` +
      `Current alias: ${escapeHtml(user.alias)}\n\n` +
      `Send your new alias:\n` +
      `• 3-24 characters\n` +
      `• Can include emoji and spaces\n` +
      `• Must be unique`,
    { parse_mode: "HTML" }
  );
});

/**
 * /purchases command - View purchase history
 */
userCommands.command("purchases", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  try {
    const { queryMany } = await import("../../../db");

    // Get all purchases for this user
    const purchases = await queryMany<any>(
      `SELECT * FROM archive_purchases
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 20`,
      [user.id]
    );

    if (purchases.length === 0) {
      await ctx.reply(
        "📁 <b>Purchase History</b>\n\n" +
          "You haven't made any archive purchases yet.\n\n" +
          "Use /archive to view available files and pricing.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Build message
    let message = "📁 <b>Purchase History</b>\n\n";
    message += `Total purchases: ${purchases.length}\n\n`;

    for (const purchase of purchases.slice(0, 10)) {
      const purchaseDate = new Date(purchase.created_at);
      const fileCounts = JSON.parse(purchase.file_counts);
      const totalFiles = Object.values(fileCounts).reduce(
        (a: any, b: any) => a + b,
        0
      );

      // Status emoji
      const statusEmoji =
        purchase.delivery_status === "completed"
          ? "✅"
          : purchase.delivery_status === "failed"
          ? "❌"
          : purchase.delivery_status === "delivering"
          ? "⏳"
          : "⏸️";

      // Purchase type
      const typeLabel =
        purchase.purchase_type === "full" ? "Full Archive" : "Incremental";

      message += `${statusEmoji} <b>${typeLabel}</b>\n`;
      message += `📅 ${purchaseDate.toLocaleDateString()} ${purchaseDate.toLocaleTimeString()}\n`;
      message += `💰 ${purchase.total_stars} ⭐ | 📦 ${totalFiles} files\n`;

      if (purchase.delivery_status === "failed" && purchase.delivery_error) {
        message += `⚠️ Error: ${purchase.delivery_error}\n`;
      }

      message += `\n`;
    }

    if (purchases.length > 10) {
      message += `<i>Showing 10 of ${purchases.length} purchases</i>\n\n`;
    }

    message += `\n<i>💡 Use /archive to purchase more files</i>`;

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`User ${user.alias} viewed purchase history`, {
      userId: user.id,
      totalPurchases: purchases.length,
    });
  } catch (error) {
    logger.error("Error in /purchases command", { error, userId: user.id });
    await ctx.reply(
      "❌ An error occurred while retrieving your purchase history. Please try again later."
    );
  }
});

/**
 * /archive command - Purchase and download lobby archive (user version)
 */
userCommands.command("archive", async (ctx) => {
  const user = ctx.dbUser!;

  // Check if archive payments feature is enabled
  if (!config.archivePaymentsEnabled) {
    await ctx.reply("❌ The archive purchase feature is currently disabled.", {
      parse_mode: "HTML",
    });
    return;
  }

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  try {
    const { getArchiveFileCounts } = await import(
      "../../services/archiveService"
    );
    const {
      calculateArchivePrice,
      getLastArchivePurchase,
      getArchiveFileCountsSince,
    } = await import("../../services/paymentService");
    const { InlineKeyboard } = await import("grammy");

    // Get total file counts
    const allCounts = await getArchiveFileCounts();
    const totalFiles = Object.values(allCounts).reduce((a, b) => a + b, 0);

    if (totalFiles === 0) {
      await ctx.reply(
        "📁 <b>Archive Empty</b>\n\n" +
          "No media files have been sent to the lobby yet.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Check for previous purchase
    const lastPurchase = await getLastArchivePurchase(user.id);

    // Calculate full archive price
    const fullPrice = calculateArchivePrice(allCounts);

    // Build message
    let message = "📁 <b>Lobby Archive</b>\n\n";
    message += "<b>📊 Available Files:</b>\n\n";
    message += `📸 Photos: ${allCounts.photo || 0}\n`;
    message += `🎥 Videos: ${allCounts.video || 0}\n`;
    message += `📄 Documents: ${allCounts.document || 0}\n`;
    message += `🎵 Audio: ${allCounts.audio || 0}\n`;
    message += `🎙️ Voice: ${allCounts.voice || 0}\n`;
    message += `🎬 GIFs: ${allCounts.animation || 0}\n`;
    message += `📹 Video Notes: ${allCounts.video_note || 0}\n`;
    message += `🎨 Stickers: ${allCounts.sticker || 0}\n\n`;
    message += `━━━━━━━━━━━━━━━━━━━━\n`;
    message += `<b>Total Files:</b> ${totalFiles}\n\n`;

    // Pricing breakdown
    message += "<b>💰 Full Archive Price:</b>\n";
    for (const [type, price] of Object.entries(fullPrice.breakdown)) {
      message += `  • ${type}: ${price} ⭐\n`;
    }
    message += `\n<b>Total:</b> ${fullPrice.total} ⭐ Telegram Stars\n\n`;

    // Build keyboard
    const archiveKeyboard = new InlineKeyboard()
      .text(`💎 Buy Full Archive (${fullPrice.total} ⭐)`, `buy_archive:full`);

    // Category buttons - show each category with files
    const categoryLabels: Record<string, string> = {
      photo: "📸 Photos",
      video: "🎥 Videos",
      document: "📄 Documents",
      audio: "🎵 Audio",
      voice: "🎙️ Voice",
      animation: "🎬 GIFs",
      video_note: "📹 Video Notes",
      sticker: "🎨 Stickers",
    };

    for (const [type, count] of Object.entries(allCounts)) {
      if (count > 0) {
        const categoryPrice = calculateArchivePrice({ [type]: count });
        const label = categoryLabels[type] || type;
        archiveKeyboard.row().text(
          `${label} (${count}) - ${categoryPrice.total} ⭐`,
          `buy_archive:category:${type}`
        );
      }
    }

    // Incremental option if user has previous purchase
    if (lastPurchase) {
      const lastPurchaseDate = new Date(lastPurchase.created_at);
      const newCounts = await getArchiveFileCountsSince(lastPurchaseDate);
      const newTotal = Object.values(newCounts).reduce((a, b) => a + b, 0);

      if (newTotal > 0) {
        const incrementalPrice = calculateArchivePrice(newCounts);

        message += `\n<b>🔄 New Since Last Purchase:</b>\n`;
        message += `Last purchase: ${lastPurchaseDate.toLocaleDateString()}\n`;
        message += `New files: ${newTotal}\n`;
        message += `Price: ${incrementalPrice.total} ⭐\n\n`;

        archiveKeyboard.row().text(
          `📥 Buy Incremental (${incrementalPrice.total} ⭐)`,
          `buy_archive:incremental`
        );
      } else {
        message += `\n<i>ℹ️ No new files since your last purchase (${lastPurchaseDate.toLocaleDateString()})</i>\n\n`;
      }
    }

    // Add voucher redemption button
    archiveKeyboard.row().text("🎟️ Have a voucher code?", "voucher:enter");

    message += `\n<i>💡 One-time download. Each purchase requires a new payment.</i>`;

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: archiveKeyboard,
    });

    logger.info(`User ${user.alias} viewed archive pricing`, {
      userId: user.id,
      totalFiles,
      fullPrice: fullPrice.total,
    });
  } catch (error) {
    logger.error("Error in /archive command", { error, userId: user.id });
    await ctx.reply(
      "❌ An error occurred while retrieving archive information. Please try again later."
    );
  }
});
