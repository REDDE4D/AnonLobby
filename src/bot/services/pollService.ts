// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Poll Service
 * Handles database operations for poll tracking and history
 */

import { query, queryOne, queryMany, queryCount } from "../../db";

/**
 * Poll record from database
 */
export interface Poll {
  id: number;
  created_by_user_id: number;
  created_by_alias: string;
  question: string;
  options: string[]; // JSONB stored as array
  is_anonymous: boolean;
  allows_multiple_answers: boolean;
  poll_type: "regular" | "quiz";
  correct_option_id?: number;
  explanation?: string;
  close_date?: number; // Unix timestamp
  sent_to_count: number;
  failed_count: number;
  total_votes: number;
  unique_voters: number;
  is_closed: boolean;
  closed_at?: Date;
  created_at: Date;
  sent_at?: Date;
  job_id?: string;
  // Reposting fields
  repost_interval_minutes?: number;
  last_repost_at?: Date;
  repost_count: number;
  max_reposts: number;
  auto_repost_enabled: boolean;
}

/**
 * Create a new poll record
 */
export async function createPoll(data: {
  createdByUserId: number;
  createdByAlias: string;
  question: string;
  options: string[];
  isAnonymous: boolean;
  allowsMultipleAnswers: boolean;
  pollType: "regular" | "quiz";
  correctOptionId?: number;
  explanation?: string;
  closeDate?: number;
  jobId?: string;
  // Reposting parameters
  repostIntervalMinutes?: number;
  autoRepostEnabled?: boolean;
  maxReposts?: number;
}): Promise<Poll> {
  // Cap max reposts at 10
  const cappedMaxReposts = data.maxReposts
    ? Math.min(data.maxReposts, 10)
    : 10;
  const result = await queryOne<Poll>(
    `INSERT INTO polls (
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
    RETURNING *`,
    [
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
    ]
  );

  if (!result) {
    throw new Error("Failed to create poll record");
  }

  return result;
}

/**
 * Update poll delivery statistics
 */
export async function updatePollDeliveryStats(
  pollId: number,
  sentToCount: number,
  failedCount: number
): Promise<void> {
  await query(
    `UPDATE polls
     SET sent_to_count = $2,
         failed_count = $3,
         sent_at = NOW()
     WHERE id = $1`,
    [pollId, sentToCount, failedCount]
  );
}

/**
 * Get poll by ID
 */
export async function getPollById(pollId: number): Promise<Poll | null> {
  return queryOne<Poll>(
    `SELECT * FROM polls WHERE id = $1`,
    [pollId]
  );
}

/**
 * Get poll by job ID
 */
export async function getPollByJobId(jobId: string): Promise<Poll | null> {
  return queryOne<Poll>(
    `SELECT * FROM polls WHERE job_id = $1`,
    [jobId]
  );
}

/**
 * Get recent polls (with pagination)
 */
export async function getRecentPolls(
  limit: number = 10,
  offset: number = 0
): Promise<Poll[]> {
  return queryMany<Poll>(
    `SELECT * FROM polls
     ORDER BY created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
}

/**
 * Get polls by creator
 */
export async function getPollsByCreator(
  userId: number,
  limit: number = 10,
  offset: number = 0
): Promise<Poll[]> {
  return queryMany<Poll>(
    `SELECT * FROM polls
     WHERE created_by_user_id = $1
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );
}

/**
 * Get poll statistics
 */
export async function getPollStats(): Promise<{
  totalPolls: number;
  totalRegular: number;
  totalQuiz: number;
  totalSent: number;
  averageSentTo: number;
}> {
  const result = await queryOne<any>(
    `SELECT
      COUNT(*) as total_polls,
      COUNT(*) FILTER (WHERE poll_type = 'regular') as total_regular,
      COUNT(*) FILTER (WHERE poll_type = 'quiz') as total_quiz,
      COUNT(*) FILTER (WHERE sent_at IS NOT NULL) as total_sent,
      COALESCE(AVG(sent_to_count) FILTER (WHERE sent_at IS NOT NULL), 0) as average_sent_to
     FROM polls`
  );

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
export async function searchPolls(
  searchTerm: string,
  limit: number = 10
): Promise<Poll[]> {
  return queryMany<Poll>(
    `SELECT * FROM polls
     WHERE question ILIKE $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [`%${searchTerm}%`, limit]
  );
}

/**
 * Delete poll by ID
 */
export async function deletePoll(pollId: number): Promise<void> {
  await query(`DELETE FROM polls WHERE id = $1`, [pollId]);
}

/**
 * Get total poll count
 */
export async function getTotalPollCount(): Promise<number> {
  return await queryCount(`SELECT COUNT(*) as count FROM polls`);
}

/**
 * Get polls created in the last N days
 */
export async function getRecentPollsInDays(days: number): Promise<Poll[]> {
  return queryMany<Poll>(
    `SELECT * FROM polls
     WHERE created_at > NOW() - INTERVAL '${days} days'
     ORDER BY created_at DESC`
  );
}

/**
 * Close a poll manually
 */
export async function closePoll(pollId: number): Promise<void> {
  await query(
    `UPDATE polls
     SET is_closed = true,
         closed_at = NOW()
     WHERE id = $1 AND is_closed = false`,
    [pollId]
  );
}

/**
 * Get all active polls with deadlines that have expired
 * Used by cron job to auto-close polls
 */
export async function getExpiredActivePolls(): Promise<Poll[]> {
  const now = Math.floor(Date.now() / 1000); // Unix timestamp in seconds

  return queryMany<Poll>(
    `SELECT * FROM polls
     WHERE is_closed = false
       AND close_date IS NOT NULL
       AND close_date <= $1
     ORDER BY close_date ASC`,
    [now]
  );
}

/**
 * Get all active (not closed) polls
 */
export async function getActivePolls(): Promise<Poll[]> {
  return queryMany<Poll>(
    `SELECT * FROM polls
     WHERE is_closed = false
     ORDER BY created_at DESC`
  );
}

/**
 * Check if a poll is closed
 */
export async function isPollClosed(pollId: number): Promise<boolean> {
  const result = await queryOne<{ is_closed: boolean }>(
    `SELECT is_closed FROM polls WHERE id = $1`,
    [pollId]
  );

  return result?.is_closed ?? true; // Default to closed if not found
}

/**
 * Get polls that are due for automatic repost
 * Used by cron job to find polls needing repost
 */
export async function getPollsDueForRepost(): Promise<Poll[]> {
  const now = new Date();

  return queryMany<Poll>(
    `SELECT * FROM polls
     WHERE auto_repost_enabled = true
       AND is_closed = false
       AND repost_count < max_reposts
       AND repost_interval_minutes IS NOT NULL
       AND (
         last_repost_at IS NULL
         OR last_repost_at + (repost_interval_minutes || ' minutes')::INTERVAL <= $1
       )
     ORDER BY last_repost_at ASC NULLS FIRST
     LIMIT 50`,
    [now]
  );
}

/**
 * Record a poll repost (increment counter, update timestamp)
 * Called after successful repost
 */
export async function recordPollRepost(pollId: number): Promise<void> {
  await query(
    `UPDATE polls
     SET repost_count = repost_count + 1,
         last_repost_at = NOW()
     WHERE id = $1`,
    [pollId]
  );
}

/**
 * Check if a poll can be reposted
 * Validates poll exists, not closed, and under repost limit
 */
export async function canRepostPoll(
  pollId: number
): Promise<{ allowed: boolean; reason?: string }> {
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
export async function triggerPollRepost(
  pollId: number,
  adminUserId: number,
  adminAlias: string
): Promise<{ success: boolean; error?: string; jobId?: string }> {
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
  const { enqueueAdminOpsJob } = await import("../../queue");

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
  } else {
    return { success: false, error: result.error };
  }
}
