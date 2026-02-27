/**
 * Quota Manager Module
 *
 * Handles quota validation and tracking for initial media requirements
 * and approval status checks.
 */

import { BotContext } from "../auth";
import { MessageType } from "../../../types/database";
import {
  isMediaType,
  isValidInitialMediaType,
  getInitialMediaMessages,
} from "../../services/mediaService";
import {
  incrementWeeklyMediaCount,
  hasMetInitialQuota,
  incrementInitialMediaCount,
  isAwaitingApproval,
} from "../../services/quotaService";
import { updateLastMediaAt, updateLastActive } from "../../services/user";
import { checkApprovalRequirements } from "../../services/approvalRequirementService";
import { logger } from "../../../utils/logger";
import { settingsManager } from "../../../utils/settingsManager";

export interface QuotaUpdateResult {
  shouldContinue: boolean;
  shouldSendApproval: boolean;
  allInitialMediaIds?: number[];
  newCount?: number;
  rejectionReason?: string;
}

/**
 * Update user quotas based on message type
 * Returns information about whether to continue processing and if approval is needed
 */
export async function updateUserQuota(
  ctx: BotContext,
  userId: number,
  messageType: MessageType,
  currentInitialCount: number,
  mediaCount: number = 1
): Promise<QuotaUpdateResult> {
  // Update quotas if media
  if (isMediaType(messageType)) {
    // Check if user is still collecting initial media
    if (!hasMetInitialQuota(ctx.dbUser!)) {
      // Only photos and videos count towards initial media requirement
      if (!isValidInitialMediaType(messageType)) {
        logger.info(
          `User ${userId} tried to send ${messageType} during initial collection. Only photos/videos allowed.`
        );
        return {
          shouldContinue: false,
          shouldSendApproval: false,
          rejectionReason:
            `⚠️ <b>Invalid Media Type</b>\n\n` +
            `During initial submission, only <b>photos</b> and <b>videos</b> are accepted.\n\n` +
            `You sent: ${messageType}\n\n` +
            `Current progress: ${currentInitialCount}/${settingsManager.getInitialMediaRequirement()}\n\n` +
            `Please send photos or videos to complete your initial requirement.`,
        };
      }
    }

    await incrementWeeklyMediaCount(userId, mediaCount);
    await updateLastMediaAt(userId);
    await updateLastActive(userId);

    // For instant-approved users: still track initial media count without blocking relay
    // This ensures media sent after instant approval counts towards the initial requirement
    const approvalConfig = settingsManager.getApprovalConfiguration();
    if (
      ctx.dbUser!.is_approved &&
      approvalConfig.mode === "instant" &&
      isValidInitialMediaType(messageType) &&
      currentInitialCount < settingsManager.getInitialMediaRequirement()
    ) {
      const newCount = await incrementInitialMediaCount(userId, mediaCount);
      ctx.dbUser!.initial_media_count = newCount;
      logger.info(
        `Instant-approved user ${userId} initial media count: ${newCount}/${settingsManager.getInitialMediaRequirement()}`
      );
      // Don't block - continue to relay the message
    }

    logger.debug(
      `User ${userId} initial count before increment: ${currentInitialCount}`
    );

    if (!hasMetInitialQuota(ctx.dbUser!)) {
      const newCount = await incrementInitialMediaCount(userId, mediaCount);
      logger.debug(`User ${userId} initial count after increment: ${newCount}`);

      // Update user object with new count for requirement checking
      ctx.dbUser!.initial_media_count = newCount;

      // Check if user should trigger approval based on current mode
      const requirements = await checkApprovalRequirements(ctx.dbUser!);

      if (
        requirements.shouldTriggerApproval &&
        currentInitialCount < settingsManager.getInitialMediaRequirement()
      ) {
        logger.info(
          `User ${userId} met approval requirements in ${requirements.mode} mode`
        );

        // Collect media IDs only if mode involves media
        let allMessageIds: number[] = [];
        if (requirements.mode === "media" || requirements.mode === "hybrid") {
          const requiredCount = settingsManager.getInitialMediaRequirement();
          const allInitialMedia = await getInitialMediaMessages(
            userId,
            requiredCount
          );

          // Validate that we have the required number of messages
          if (allInitialMedia.length < requiredCount) {
            logger.error(
              `User ${userId} reported ${newCount} initial media but only found ${allInitialMedia.length} messages in database. ` +
                `This is a data inconsistency. Blocking approval request.`
            );
            // Don't send approval - data is inconsistent
            return {
              shouldContinue: false,
              shouldSendApproval: false,
              newCount,
            };
          }

          // Take only the required number of messages (in case user sent more)
          allMessageIds = allInitialMedia
            .slice(0, requiredCount)
            .map((msg) => msg.id);
          logger.info(
            `Collected ${allMessageIds.length} initial media IDs for approval (required: ${requiredCount}, found: ${allInitialMedia.length})`
          );
        }

        return {
          shouldContinue: false,
          shouldSendApproval: true,
          allInitialMediaIds: allMessageIds.length > 0 ? allMessageIds : undefined,
          newCount,
        };
      } else if (newCount < settingsManager.getInitialMediaRequirement()) {
        logger.debug(
          `User ${userId} still collecting initial media: ${newCount}/${settingsManager.getInitialMediaRequirement()}`
        );

        return {
          shouldContinue: false,
          shouldSendApproval: false,
          newCount,
        };
      } else {
        // Edge case: newCount >= requirement BUT currentInitialCount >= requirement
        // This should never happen in normal flow, but can occur with:
        // 1. Stale user data in ctx.dbUser
        // 2. Race conditions with concurrent media groups
        // 3. Database inconsistencies
        // CRITICAL: Block message from being relayed - user needs approval
        logger.warn(
          `User ${userId} has initial_media_count=${newCount} >= requirement, ` +
          `but currentInitialCount=${currentInitialCount} is also >= requirement. ` +
          `This indicates stale data or race condition. Blocking message from relay.`
        );

        return {
          shouldContinue: false,
          shouldSendApproval: false,
          newCount,
        };
      }
    }
  } else {
    // Non-media message (text) - update last active
    await updateLastActive(userId);
  }

  return {
    shouldContinue: true,
    shouldSendApproval: false,
  };
}

/**
 * Check if user can send text messages
 * Returns true if allowed, false if blocked
 */
export function canSendTextMessage(ctx: BotContext): boolean {
  return hasMetInitialQuota(ctx.dbUser!);
}

/**
 * Check if user is in a state where they cannot send messages
 * Returns error message if blocked, undefined if allowed
 */
export async function checkUserMessagePermission(
  userId: number
): Promise<string | undefined> {
  // Check if user is muted
  const { getUserActiveMute } = await import(
    "../../services/moderationService"
  );
  const activeMute = await getUserActiveMute(userId);
  if (activeMute) {
    const timeRemaining =
      new Date(activeMute.muted_until).getTime() - Date.now();
    const minutesRemaining = Math.ceil(timeRemaining / (60 * 1000));

    let timeDisplay: string;
    if (minutesRemaining < 60) {
      timeDisplay = `${minutesRemaining} minute${
        minutesRemaining !== 1 ? "s" : ""
      }`;
    } else if (minutesRemaining < 60 * 24) {
      const hours = Math.ceil(minutesRemaining / 60);
      timeDisplay = `${hours} hour${hours !== 1 ? "s" : ""}`;
    } else {
      const days = Math.ceil(minutesRemaining / (60 * 24));
      timeDisplay = `${days} day${days !== 1 ? "s" : ""}`;
    }

    return (
      `🔇 <b>You Are Muted</b>\n\n` +
      `Reason: ${activeMute.reason}\n` +
      `Time remaining: ${timeDisplay}\n` +
      `Expires: ${new Date(activeMute.muted_until).toLocaleString()}`
    );
  }

  // Check if user has pending warning
  // getUserPendingWarning() now uses SQL to filter expired warnings, preventing race conditions
  const { getUserPendingWarning } = await import(
    "../../services/moderationService"
  );
  const pendingWarning = await getUserPendingWarning(userId);

  if (pendingWarning) {
    if (pendingWarning.status === 'accepted' && pendingWarning.unblock_at) {
      // User accepted warning, calculate time remaining for display
      const timeRemaining = new Date(pendingWarning.unblock_at).getTime() - Date.now();
      const minutesRemaining = Math.ceil(timeRemaining / (60 * 1000));

      let timeDisplay: string;
      if (minutesRemaining < 60) {
        timeDisplay = `${minutesRemaining} minute${minutesRemaining !== 1 ? 's' : ''}`;
      } else {
        const hours = Math.ceil(minutesRemaining / 60);
        timeDisplay = `${hours} hour${hours !== 1 ? 's' : ''}`;
      }

      return (
        `⏳ <b>Warning Timeout Active</b>\n\n` +
        `You accepted a warning and are temporarily blocked.\n\n` +
        `Time remaining: ${timeDisplay}\n` +
        `You'll be able to send messages again at ${new Date(pendingWarning.unblock_at).toLocaleString()}`
      );
    } else if (pendingWarning.status === 'pending') {
      // User hasn't responded yet
      return (
        `⚠️ <b>Warning Response Required</b>\n\n` +
        `You have received a warning and must respond before sending messages.\n\n` +
        `Please check your messages and click Accept or Reject.`
      );
    }
  }

  // Check if user has pending quota warning (must acknowledge before sending)
  const { getUserPendingQuotaWarning } = await import(
    "../../services/quotaService"
  );
  const pendingQuotaWarning = await getUserPendingQuotaWarning(userId);

  if (pendingQuotaWarning) {
    return (
      `⚠️ <b>Quota Warning - Acknowledgment Required</b>\n\n` +
      `You have an unacknowledged quota warning.\n` +
      `Please check your messages and tap the Acknowledge button.\n\n` +
      `You cannot send or receive messages until you acknowledge the warning.`
    );
  }

  // Check if user needs re-approval (e.g., after being kicked)
  const { queryOne } = await import("../../../db");
  const needsReapproval = await queryOne<{ needs_reapproval: boolean }>(
    `SELECT needs_reapproval FROM users WHERE id = $1`,
    [userId]
  );

  if (needsReapproval?.needs_reapproval) {
    return (
      `⚠️ <b>Re-Approval Required</b>\n\n` +
      `You need to be re-approved to send messages.\n` +
      `Please send /start to begin the re-approval process.`
    );
  }

  // Note: Rejection check removed - now handled by is_approved flag in /start command
  // Users who were rejected get a removal record by telegram_id, shown on next /start

  // Check if user is awaiting approval
  if (await isAwaitingApproval(userId)) {
    return (
      `⏳ <b>Awaiting Approval</b>\n\n` +
      `Your submission is still pending admin review.\n` +
      `You cannot send messages until you are approved.`
    );
  }

  // Final safety gate: check is_approved flag
  // This catches edge cases where none of the above specific conditions match
  // but the user still hasn't been approved (e.g., approval disabled bug, stale data)
  const userApproved = await queryOne<{ is_approved: boolean }>(
    `SELECT is_approved FROM users WHERE id = $1`,
    [userId]
  );

  if (userApproved && !userApproved.is_approved) {
    return (
      `⚠️ <b>Account Not Yet Approved</b>\n\n` +
      `You need to complete the onboarding process before you can send messages.\n` +
      `Please send /start to begin.`
    );
  }

  return undefined;
}
