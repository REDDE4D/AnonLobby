"use strict";
/**
 * Scheduled Jobs
 * Cron jobs for scheduled announcements, invitation expiry, and topic renewal
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupScheduledContentJobs = setupScheduledContentJobs;
const node_cron_1 = __importDefault(require("node-cron"));
const settingsManager_1 = require("../../utils/settingsManager");
const logger_1 = require("../../utils/logger");
const auditLog_1 = require("../../utils/auditLog");
const jobMutex_1 = require("./jobMutex");
function setupScheduledContentJobs() {
    // Invitation expiry: expire overdue invitation codes (run every hour at minute 30)
    let invitationExpiryRunning = false;
    node_cron_1.default.schedule("30 * * * *", async () => {
        if (invitationExpiryRunning) {
            logger_1.logger.warn("⚠️ Invitation Expiry job already running, skipping");
            return;
        }
        invitationExpiryRunning = true;
        try {
            const { expireOverdueInvitations } = await Promise.resolve().then(() => __importStar(require("../services/invitationService")));
            const expiredCount = await expireOverdueInvitations();
            if (expiredCount > 0) {
                logger_1.logger.info(`Expired ${expiredCount} overdue invitation(s)`);
            }
        }
        catch (error) {
            logger_1.logger.error("Error in invitation expiry job", { error });
        }
        finally {
            invitationExpiryRunning = false;
        }
    });
    // Scheduled announcements: check for due announcements every minute
    node_cron_1.default.schedule("* * * * *", async () => {
        if (!jobMutex_1.jobMutex.tryAcquire("Scheduled Announcement"))
            return;
        try {
            const { getDueAnnouncements, markAnnouncementSent, markAnnouncementFailed, } = await Promise.resolve().then(() => __importStar(require("../services/scheduledAnnouncementService")));
            const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
            const dueAnnouncements = await getDueAnnouncements();
            if (dueAnnouncements.length === 0)
                return;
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
                        await markAnnouncementSent(ann.id, result.jobId);
                        logger_1.logger.info(`📢 Scheduled announcement ${ann.id} enqueued (job: ${result.jobId})`);
                    }
                    else {
                        await markAnnouncementFailed(ann.id, result.error || "Failed to enqueue");
                    }
                }
                catch (error) {
                    const errorMsg = error instanceof Error ? error.message : String(error);
                    await markAnnouncementFailed(ann.id, errorMsg);
                    logger_1.logger.error(`Failed to process scheduled announcement ${ann.id}`, {
                        error,
                    });
                }
            }
            await (0, auditLog_1.logScheduledJob)("📢 Scheduled Announcements (Every Minute)", "completed", `Enqueued ${dueAnnouncements.length} scheduled announcement(s)`);
        }
        catch (error) {
            logger_1.logger.error("Error in scheduled announcement job", { error });
        }
        finally {
            jobMutex_1.jobMutex.release("Scheduled Announcement");
        }
    });
    // Topic Linkage Renewal — Every hour (fills gaps for users who missed sync on approval/topic creation)
    node_cron_1.default.schedule("0 * * * *", async () => {
        if (!settingsManager_1.settingsManager.getTopicsEnabled())
            return;
        if (!jobMutex_1.jobMutex.tryAcquire("Topic Linkage Renewal"))
            return;
        try {
            logger_1.logger.info("Starting scheduled topic linkage renewal");
            const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
            await enqueueAdminOpsJob({
                adminUserId: 0,
                adminChatId: 0,
                adminAlias: "SYSTEM",
                operation: "renewTopicLinkages",
                createdAt: Date.now(),
            });
            logger_1.logger.info("Topic linkage renewal job enqueued successfully");
        }
        catch (error) {
            logger_1.logger.error("Failed to enqueue topic linkage renewal job", { error });
            await (0, auditLog_1.logCriticalError)("Topic Linkage Renewal failed to enqueue", {
                error: error instanceof Error ? error.message : String(error),
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("Topic Linkage Renewal");
        }
    });
}
