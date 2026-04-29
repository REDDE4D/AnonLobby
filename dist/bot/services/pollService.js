"use strict";
/**
 * Poll Service
 * Handles database operations for poll tracking and history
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPoll = createPoll;
exports.updatePollDeliveryStats = updatePollDeliveryStats;
exports.getPollById = getPollById;
exports.getPollByJobId = getPollByJobId;
exports.getRecentPolls = getRecentPolls;
exports.getPollsByCreator = getPollsByCreator;
exports.getPollStats = getPollStats;
exports.searchPolls = searchPolls;
exports.deletePoll = deletePoll;
exports.getTotalPollCount = getTotalPollCount;
exports.getRecentPollsInDays = getRecentPollsInDays;
exports.closePoll = closePoll;
exports.getExpiredActivePolls = getExpiredActivePolls;
exports.getActivePolls = getActivePolls;
exports.isPollClosed = isPollClosed;
exports.getPollsDueForRepost = getPollsDueForRepost;
exports.recordPollRepost = recordPollRepost;
exports.canRepostPoll = canRepostPoll;
exports.triggerPollRepost = triggerPollRepost;
const db_1 = require("../../db");
/**
 * Create a new poll record
 */
async function createPoll(data) {
    // Cap max reposts at 10
    const cappedMaxReposts = data.maxReposts
        ? Math.min(data.maxReposts, 10)
        : 10;
    const result = await (0, db_1.queryOne)(`INSERT INTO polls (
      created_by_user_id,
      created_by_alias,
      question,
      options,
      is_anonymous,
      allows_multiple_answers,
      poll_type,
      correct_option_id,
      explanation,
      close_date,
      job_id,
      repost_interval_minutes,
      auto_repost_enabled,
      max_reposts
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
    RETURNING *`, [
        data.createdByUserId,
        data.createdByAlias,
        data.question,
        JSON.stringify(data.options),
        data.isAnonymous,
        data.allowsMultipleAnswers,
        data.pollType,
        data.correctOptionId ?? null,
        data.explanation ?? null,
        data.closeDate ?? null,
        data.jobId ?? null,
        data.repostIntervalMinutes ?? null,
        data.autoRepostEnabled ?? false,
        cappedMaxReposts,
    ]);
    if (!result) {
        throw new Error("Failed to create poll record");
    }
    return result;
}
/**
 * Update poll delivery statistics
 */
async function updatePollDeliveryStats(pollId, sentToCount, failedCount) {
    await (0, db_1.query)(`UPDATE polls
     SET sent_to_count = $2,
         failed_count = $3,
         sent_at = NOW()
     WHERE id = $1`, [pollId, sentToCount, failedCount]);
}
/**
 * Get poll by ID
 */
async function getPollById(pollId) {
    return (0, db_1.queryOne)(`SELECT * FROM polls WHERE id = $1`, [pollId]);
}
/**
 * Get poll by job ID
 */
async function getPollByJobId(jobId) {
    return (0, db_1.queryOne)(`SELECT * FROM polls WHERE job_id = $1`, [jobId]);
}
/**
 * Get recent polls (with pagination)
 */
async function getRecentPolls(limit = 10, offset = 0) {
    return (0, db_1.queryMany)(`SELECT * FROM polls
     ORDER BY created_at DESC
     LIMIT $1 OFFSET $2`, [limit, offset]);
}
/**
 * Get polls by creator
 */
async function getPollsByCreator(userId, limit = 10, offset = 0) {
    return (0, db_1.queryMany)(`SELECT * FROM polls
     WHERE created_by_user_id = $1
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3`, [userId, limit, offset]);
}
/**
 * Get poll statistics
 */
async function getPollStats() {
    const result = await (0, db_1.queryOne)(`SELECT
      COUNT(*) as total_polls,
      COUNT(*) FILTER (WHERE poll_type = 'regular') as total_regular,
      COUNT(*) FILTER (WHERE poll_type = 'quiz') as total_quiz,
      COUNT(*) FILTER (WHERE sent_at IS NOT NULL) as total_sent,
      COALESCE(AVG(sent_to_count) FILTER (WHERE sent_at IS NOT NULL), 0) as average_sent_to
     FROM polls`);
    return {
        totalPolls: parseInt(result?.total_polls || "0"),
        totalRegular: parseInt(result?.total_regular || "0"),
        totalQuiz: parseInt(result?.total_quiz || "0"),
        totalSent: parseInt(result?.total_sent || "0"),
        averageSentTo: Math.round(parseFloat(result?.average_sent_to || "0")),
    };
}
/**
 * Search polls by question text
 */
async function searchPolls(searchTerm, limit = 10) {
    return (0, db_1.queryMany)(`SELECT * FROM polls
     WHERE question ILIKE $1
     ORDER BY created_at DESC
     LIMIT $2`, [`%${searchTerm}%`, limit]);
}
/**
 * Delete poll by ID
 */
async function deletePoll(pollId) {
    await (0, db_1.query)(`DELETE FROM polls WHERE id = $1`, [pollId]);
}
/**
 * Get total poll count
 */
async function getTotalPollCount() {
    return await (0, db_1.queryCount)(`SELECT COUNT(*) as count FROM polls`);
}
/**
 * Get polls created in the last N days
 */
async function getRecentPollsInDays(days) {
    return (0, db_1.queryMany)(`SELECT * FROM polls
     WHERE created_at > NOW() - INTERVAL '${days} days'
     ORDER BY created_at DESC`);
}
/**
 * Close a poll manually
 */
async function closePoll(pollId) {
    await (0, db_1.query)(`UPDATE polls
     SET is_closed = true,
         closed_at = NOW()
     WHERE id = $1 AND is_closed = false`, [pollId]);
}
/**
 * Get all active polls with deadlines that have expired
 * Used by cron job to auto-close polls
 */
async function getExpiredActivePolls() {
    const now = Math.floor(Date.now() / 1000); // Unix timestamp in seconds
    return (0, db_1.queryMany)(`SELECT * FROM polls
     WHERE is_closed = false
       AND close_date IS NOT NULL
       AND close_date <= $1
     ORDER BY close_date ASC`, [now]);
}
/**
 * Get all active (not closed) polls
 */
async function getActivePolls() {
    return (0, db_1.queryMany)(`SELECT * FROM polls
     WHERE is_closed = false
     ORDER BY created_at DESC`);
}
/**
 * Check if a poll is closed
 */
async function isPollClosed(pollId) {
    const result = await (0, db_1.queryOne)(`SELECT is_closed FROM polls WHERE id = $1`, [pollId]);
    return result?.is_closed ?? true; // Default to closed if not found
}
/**
 * Get polls that are due for automatic repost
 * Used by cron job to find polls needing repost
 */
async function getPollsDueForRepost() {
    const now = new Date();
    return (0, db_1.queryMany)(`SELECT * FROM polls
     WHERE auto_repost_enabled = true
       AND is_closed = false
       AND repost_count < max_reposts
       AND repost_interval_minutes IS NOT NULL
       AND (
         last_repost_at IS NULL
         OR last_repost_at + (repost_interval_minutes || ' minutes')::INTERVAL <= $1
       )
     ORDER BY last_repost_at ASC NULLS FIRST
     LIMIT 50`, [now]);
}
/**
 * Record a poll repost (increment counter, update timestamp)
 * Called after successful repost
 */
async function recordPollRepost(pollId) {
    await (0, db_1.query)(`UPDATE polls
     SET repost_count = repost_count + 1,
         last_repost_at = NOW()
     WHERE id = $1`, [pollId]);
}
/**
 * Check if a poll can be reposted
 * Validates poll exists, not closed, and under repost limit
 */
async function canRepostPoll(pollId) {
    const poll = await getPollById(pollId);
    if (!poll) {
        return { allowed: false, reason: "Poll not found" };
    }
    if (poll.is_closed) {
        return { allowed: false, reason: "Poll is closed" };
    }
    if (poll.repost_count >= poll.max_reposts) {
        return {
            allowed: false,
            reason: `Maximum reposts reached (${poll.max_reposts})`,
        };
    }
    return { allowed: true };
}
/**
 * Trigger a poll repost (manual or from cron)
 * Enqueues repost job via adminOpsQueue
 */
async function triggerPollRepost(pollId, adminUserId, adminAlias) {
    // Validate poll can be reposted
    const validation = await canRepostPoll(pollId);
    if (!validation.allowed) {
        return { success: false, error: validation.reason };
    }
    const poll = await getPollById(pollId);
    if (!poll) {
        return { success: false, error: "Poll not found" };
    }
    // Enqueue repost job via adminOpsQueue
    const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
    const result = await enqueueAdminOpsJob({
        adminUserId,
        adminChatId: 0, // Will be filled by caller for manual reposts
        adminAlias,
        operation: "repostPoll",
        data: {
            pollId,
            isManualRepost: false, // Default to false, caller can override
        },
        createdAt: Date.now(),
    });
    if (result.success) {
        return { success: true, jobId: result.jobId };
    }
    else {
        return { success: false, error: result.error };
    }
}
