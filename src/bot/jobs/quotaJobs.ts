// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Quota Jobs
 * Cron jobs for quota enforcement, weekly resets, and quota warnings
 */

import cron from "node-cron";
import { settingsManager } from "../../utils/settingsManager";
import { logger } from "../../utils/logger";
import {
  logScheduledJob,
  logQuotaEnforcement,
  logCriticalError,
} from "../../utils/auditLog";
import { delay } from "../../utils/time";
import {
  getUsersFailingWeeklyQuota,
  getUsersFailingInitialQuota,
  needsWeeklyReset,
  hasMetWeeklyQuota,
} from "../services/quotaService";
import { deleteUserWithReason } from "../services/user";
import { archiveUser } from "../services/userArchiveService";
import { createUserRemoval } from "../services/removalService";
import { User } from "../../types/database";
import type { Bot } from "grammy";
import type { BotContext } from "../middleware/auth";
import { jobMutex } from "./jobMutex";

const QUOTA_ENFORCEMENT_DELAY_MS = 100;

export function setupQuotaJobs(getBotInstance: () => Bot<BotContext> | null): void {
  // Run hourly - Remove inactive users who failed quota
  cron.schedule("0 * * * *", async () => {
    if (!settingsManager.getQuotaEnforcementEnabled()) {
      logger.info("⏭️ Quota enforcement is disabled, skipping user removal");
      await logScheduledJob(
        "🧹 Remove Inactive Users (Hourly Activity Check)",
        "completed",
        "Quota enforcement is disabled - no users removed"
      );
      return;
    }

    if (!jobMutex.tryAcquire("Remove Inactive Users")) return;
    const startTime = jobMutex.getStartTime("Remove Inactive Users");

    logger.info("Running Remove Inactive Users job (hourly activity check)");
    await logScheduledJob("🧹 Remove Inactive Users (Hourly Activity Check)", "started");

    try {
      const cooldownMinutes = settingsManager.getQuotaFailureCooldownMinutes();

      // Check weekly quota failures
      const weeklyFailures = await getUsersFailingWeeklyQuota();
      const failedWeeklyDeletes: typeof weeklyFailures = [];

      for (const user of weeklyFailures) {
        try {
          await createUserRemoval(
            user.telegram_id,
            'quota_weekly',
            'Failed to meet weekly media quota',
            user.alias,
            user.id,
            cooldownMinutes
          );
          await deleteUserWithReason(user.id, 'quota_weekly');
          logger.info(`Deleted user ${user.alias} for failing weekly quota (cooldown: ${cooldownMinutes} minutes)`);
          await delay(QUOTA_ENFORCEMENT_DELAY_MS);
        } catch (error) {
          logger.error(`Error deleting user ${user.id}`, { error });
          failedWeeklyDeletes.push(user);
          await logCriticalError(
            `Failed to delete user ${user.alias} (ID: ${user.id}) for weekly quota failure`,
            { error: error instanceof Error ? error.message : String(error) }
          ).catch(() => {});
        }
      }

      // Retry failed deletions once after a delay
      if (failedWeeklyDeletes.length > 0) {
        logger.warn(`Retrying ${failedWeeklyDeletes.length} failed weekly quota deletions after delay`);
        await delay(5000);

        for (const user of failedWeeklyDeletes) {
          try {
            await deleteUserWithReason(user.id, 'quota_weekly');
            logger.info(`[RETRY] Successfully deleted user ${user.alias} for failing weekly quota`);
            await delay(QUOTA_ENFORCEMENT_DELAY_MS);
          } catch (error) {
            logger.error(`[RETRY] Still failed to delete user ${user.id} after retry`, { error });
          }
        }
      }

      // Check initial quota failures
      const initialFailures = await getUsersFailingInitialQuota();
      const failedInitialDeletes: typeof initialFailures = [];

      for (const user of initialFailures) {
        try {
          await createUserRemoval(
            user.telegram_id,
            'quota_initial',
            'Failed to meet initial media quota during onboarding',
            user.alias,
            user.id,
            cooldownMinutes
          );
          await deleteUserWithReason(user.id, 'quota_initial');
          logger.info(`Deleted user ${user.alias} for failing initial quota (cooldown: ${cooldownMinutes} minutes)`);
          await delay(QUOTA_ENFORCEMENT_DELAY_MS);
        } catch (error) {
          logger.error(`Error deleting user ${user.id}`, { error });
          failedInitialDeletes.push(user);
          await logCriticalError(
            `Failed to delete user ${user.alias} (ID: ${user.id}) for initial quota failure`,
            { error: error instanceof Error ? error.message : String(error) }
          ).catch(() => {});
        }
      }

      // Retry failed deletions once after a delay
      if (failedInitialDeletes.length > 0) {
        logger.warn(`Retrying ${failedInitialDeletes.length} failed initial quota deletions after delay`);
        await delay(5000);

        for (const user of failedInitialDeletes) {
          try {
            await deleteUserWithReason(user.id, 'quota_initial');
            logger.info(`[RETRY] Successfully deleted user ${user.alias} for failing initial quota`);
            await delay(QUOTA_ENFORCEMENT_DELAY_MS);
          } catch (error) {
            logger.error(`[RETRY] Still failed to delete user ${user.id} after retry`, { error });
          }
        }
      }

      // Remove incomplete users (null alias AND null joined_at)
      const { query, queryMany } = await import("../../db");

      const incompleteUsers = await queryMany<User>(
        `SELECT * FROM users WHERE alias IS NULL AND joined_at IS NULL AND is_archived = FALSE`
      );

      for (const user of incompleteUsers) {
        await archiveUser(user.id, 'incomplete');
      }

      const incompleteResult = await query(
        `UPDATE users SET is_archived = TRUE, archived_at = NOW(), archived_reason = 'incomplete'
         WHERE alias IS NULL
         AND joined_at IS NULL
         AND is_archived = FALSE
         RETURNING id, telegram_id`
      );
      const incompleteDeleted = incompleteResult.rowCount || 0;

      if (incompleteDeleted > 0) {
        logger.info(`Archived ${incompleteDeleted} incomplete users who never started approval flow`);
      }

      const totalDeleted = weeklyFailures.length + initialFailures.length + incompleteDeleted;
      logger.info(
        `Quota enforcement complete. Weekly failures: ${weeklyFailures.length}, Initial failures: ${initialFailures.length}, Incomplete users: ${incompleteDeleted}`
      );
      await logScheduledJob(
        "🧹 Remove Inactive Users (Hourly Activity Check)",
        "completed",
        `Removed ${totalDeleted} inactive users: ${weeklyFailures.length} didn't meet weekly activity, ${initialFailures.length} didn't complete onboarding, ${incompleteDeleted} never started`
      );
      await logQuotaEnforcement(totalDeleted, weeklyFailures, initialFailures, incompleteDeleted);
    } catch (error) {
      logger.error("Error in quota enforcement job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🧹 Remove Inactive Users (Hourly Activity Check)", "failed", errorMsg);
      await logCriticalError(`Quota enforcement job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      jobMutex.release("Remove Inactive Users");
      logger.info(`Remove Inactive Users job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Reset weekly quotas for users who need it (run every hour)
  cron.schedule("0 * * * *", async () => {
    if (!jobMutex.tryAcquire("Weekly Activity Reset")) return;
    const startTime = jobMutex.getStartTime("Weekly Activity Reset");

    logger.info("Running Weekly Activity Reset check (hourly)");

    try {
      const { queryMany, query } = await import("../../db");
      // Only the columns the JS predicates (needsWeeklyReset / hasMetWeeklyQuota
      // → getWeeklyQuotaForUser) actually read — avoids SELECT * over all users.
      const users = await queryMany<User>(
        `SELECT id, alias, weekly_period_start, weekly_media_count, reputation,
                is_whitelisted, role_id
         FROM users
         WHERE weekly_period_start IS NOT NULL AND is_archived = FALSE`
      );

      // The reset requirement is rank-based (computed in JS), so decide
      // eligibility here, then apply all resets in one batched UPDATE rather
      // than one indexed UPDATE + 50ms sleep per user (which serialized the
      // job to ~50s for 1000 users).
      const idsToReset: number[] = [];
      let skippedForQuota = 0;
      for (const user of users) {
        if (!needsWeeklyReset(user)) continue;
        if (!hasMetWeeklyQuota(user)) {
          skippedForQuota++;
          logger.debug(`Skipping quota reset for user ${user.alias} (${user.id}) - hasn't met quota (${user.weekly_media_count} media)`);
          continue;
        }
        idsToReset.push(user.id);
      }

      let resetCount = 0;
      if (idsToReset.length > 0) {
        const result = await query(
          `UPDATE users
           SET weekly_media_count = 0, weekly_period_start = NOW()
           WHERE id = ANY($1)`,
          [idsToReset]
        );
        resetCount = result.rowCount ?? idsToReset.length;
      }

      if (skippedForQuota > 0) {
        logger.info(`Skipped quota reset for ${skippedForQuota} users who haven't met their weekly requirement (pending enforcement)`);
      }

      if (resetCount > 0) {
        logger.info(`Reset weekly quota for ${resetCount} users`);
        await logScheduledJob(
          "🔄 Renew Weekly Activity Requirements (Hourly Check)",
          "completed",
          `Renewed activity period for ${resetCount} users (resets their 7-day activity counter)`
        );
      }
    } catch (error) {
      logger.error("Error in weekly quota reset job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🔄 Renew Weekly Activity Requirements (Hourly Check)", "failed", errorMsg);
      await logCriticalError(`Weekly quota reset job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      jobMutex.release("Weekly Activity Reset");
      logger.info(`Weekly Activity Reset job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Send 12-hour quota warnings to users approaching deadline (run every 30 minutes)
  cron.schedule("15,45 * * * *", async () => {
    if (!settingsManager.getQuotaEnforcementEnabled()) return;
    if (!jobMutex.tryAcquire("Quota Warning")) return;
    const startTime = jobMutex.getStartTime("Quota Warning");

    logger.info("Running Quota Warning check (every 30 minutes)");

    try {
      const {
        getUsersApproachingQuotaDeadline,
        createPendingQuotaWarning,
        getWeeklyQuotaForUser,
        updateQuotaWarningMessageId,
      } = await import("../services/quotaService");
      const { invalidateRecipientCache } = await import(
        "../services/user/recipientFilter"
      );
      const { sendMessageRateLimited } = await import("../services/rateLimit");
      const { InlineKeyboard } = await import("grammy");

      const botInstance = getBotInstance();
      if (!botInstance) {
        logger.warn("Bot instance not set, skipping quota warning job");
        return;
      }

      const approachingUsers = await getUsersApproachingQuotaDeadline();

      if (approachingUsers.length === 0) {
        logger.debug("No users approaching quota deadline");
        return;
      }

      let warnedCount = 0;

      for (const user of approachingUsers) {
        try {
          const requiredQuota = getWeeklyQuotaForUser(user);
          const remaining = requiredQuota - user.weekly_media_count;
          const periodEnd = new Date(
            new Date(user.weekly_period_start!).getTime() +
              7 * 24 * 60 * 60 * 1000
          );

          const pendingWarning = await createPendingQuotaWarning(
            user.id,
            user.weekly_period_start!
          );

          if (pendingWarning.notification_message_id) {
            continue;
          }

          const sentMessage = await sendMessageRateLimited(
            botInstance.api,
            user.telegram_id,
            `⚠️ <b>Quota Warning - Action Required</b>\n\n` +
              `Your weekly media quota deadline is approaching!\n\n` +
              `📊 <b>Progress:</b> ${user.weekly_media_count}/${requiredQuota}\n` +
              `📉 <b>Still needed:</b> ${remaining} more media\n` +
              `⏰ <b>Deadline:</b> ${periodEnd.toLocaleString()}\n\n` +
              `<b>You will be removed from the lobby if you do not meet your quota.</b>\n\n` +
              `⚠️ <b>You cannot send or receive messages until you acknowledge this warning.</b>\n\n` +
              `After acknowledging, send photos or videos to the lobby to meet your requirement.`,
            {
              parse_mode: "HTML",
              reply_markup: new InlineKeyboard()
                .text(
                  "✅ I Understand",
                  `quota_warning_ack:${pendingWarning.id}`
                ),
            }
          );

          if (
            sentMessage &&
            typeof sentMessage === "object" &&
            "message_id" in sentMessage
          ) {
            await updateQuotaWarningMessageId(
              pendingWarning.id,
              (sentMessage as any).message_id
            );
          }

          warnedCount++;
          await delay(100);
        } catch (error) {
          logger.error(`Failed to send quota warning to user ${user.id}`, {
            error,
          });
        }
      }

      if (warnedCount > 0) {
        invalidateRecipientCache();
        logger.info(`Sent ${warnedCount} quota deadline warnings`);

        await logScheduledJob(
          "⚠️ Quota Deadline Warnings (Every 30 Minutes)",
          "completed",
          `Warned ${warnedCount} user${warnedCount !== 1 ? "s" : ""} approaching quota deadline`
        );
      }
    } catch (error) {
      logger.error("Error in quota warning job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob(
        "⚠️ Quota Deadline Warnings (Every 30 Minutes)",
        "failed",
        errorMsg
      );
      await logCriticalError(`Quota warning job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      jobMutex.release("Quota Warning");
      logger.info(
        `Quota Warning job completed in ${Date.now() - startTime}ms`
      );
    }
  });
}
