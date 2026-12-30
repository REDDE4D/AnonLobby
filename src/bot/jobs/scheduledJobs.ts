// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Scheduled Jobs
 * Cron jobs for scheduled announcements, invitation expiry, and topic renewal
 */

import cron from "node-cron";
import { settingsManager } from "../../utils/settingsManager";
import { logger } from "../../utils/logger";
import {
  logScheduledJob,
  logCriticalError,
} from "../../utils/auditLog";
import { jobMutex } from "./jobMutex";

export function setupScheduledContentJobs(): void {
  // Invitation expiry: expire overdue invitation codes (run every hour at minute 30)
  let invitationExpiryRunning = false;
  cron.schedule("30 * * * *", async () => {
    if (invitationExpiryRunning) {
      logger.warn("⚠️ Invitation Expiry job already running, skipping");
      return;
    }

    invitationExpiryRunning = true;
    try {
      const { expireOverdueInvitations } = await import("../services/invitationService");
      const expiredCount = await expireOverdueInvitations();
      if (expiredCount > 0) {
        logger.info(`Expired ${expiredCount} overdue invitation(s)`);
      }
    } catch (error) {
      logger.error("Error in invitation expiry job", { error });
    } finally {
      invitationExpiryRunning = false;
    }
  });

  // Scheduled announcements: check for due announcements every minute
  cron.schedule("* * * * *", async () => {
    if (!jobMutex.tryAcquire("Scheduled Announcement")) return;

    try {
      const {
        getDueAnnouncements,
        markAnnouncementSent,
        markAnnouncementFailed,
      } = await import("../services/scheduledAnnouncementService");
      const { enqueueAdminOpsJob } = await import("../../queue");

      const dueAnnouncements = await getDueAnnouncements();

      if (dueAnnouncements.length === 0) return;

      for (const ann of dueAnnouncements) {
        try {
          const result = await enqueueAdminOpsJob({
            adminUserId: ann.created_by_user_id ?? 0,
            adminChatId: ann.created_by_telegram_id ?? 0,
            adminAlias: ann.created_by_alias ?? "Scheduled",
            operation: "announce",
            data: { announcement: ann.message },
            createdAt: Date.now(),
          });

          if (result.success) {
            await markAnnouncementSent(ann.id, result.jobId!);
            logger.info(
              `📢 Scheduled announcement ${ann.id} enqueued (job: ${result.jobId})`
            );
          } else {
            await markAnnouncementFailed(
              ann.id,
              result.error || "Failed to enqueue"
            );
          }
        } catch (error) {
          const errorMsg =
            error instanceof Error ? error.message : String(error);
          await markAnnouncementFailed(ann.id, errorMsg);
          logger.error(`Failed to process scheduled announcement ${ann.id}`, {
            error,
          });
        }
      }

      await logScheduledJob(
        "📢 Scheduled Announcements (Every Minute)",
        "completed",
        `Enqueued ${dueAnnouncements.length} scheduled announcement(s)`
      );
    } catch (error) {
      logger.error("Error in scheduled announcement job", { error });
    } finally {
      jobMutex.release("Scheduled Announcement");
    }
  });

  // Topic Linkage Renewal — Every hour (fills gaps for users who missed sync on approval/topic creation)
  cron.schedule("0 * * * *", async () => {
    if (!settingsManager.getTopicsEnabled()) return;
    if (!jobMutex.tryAcquire("Topic Linkage Renewal")) return;

    try {
      logger.info("Starting scheduled topic linkage renewal");

      const { enqueueAdminOpsJob } = await import("../../queue");

      await enqueueAdminOpsJob({
        adminUserId: 0,
        adminChatId: 0,
        adminAlias: "SYSTEM",
        operation: "renewTopicLinkages",
        createdAt: Date.now(),
      });

      logger.info("Topic linkage renewal job enqueued successfully");
    } catch (error) {
      logger.error("Failed to enqueue topic linkage renewal job", { error });
      await logCriticalError("Topic Linkage Renewal failed to enqueue", {
        error: error instanceof Error ? error.message : String(error),
      }).catch(() => {});
    } finally {
      jobMutex.release("Topic Linkage Renewal");
    }
  });
}
