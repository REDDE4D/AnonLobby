// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Vote Service
 * Handles poll vote tracking and aggregation for custom poll system
 */

import { query, queryOne, queryMany, queryCount } from "../../db";
import { logger } from "../../utils/logger";

export interface PollVote {
  id: number;
  poll_id: number;
  user_id: number;
  telegram_id: number;
  selected_options: number[];
  voted_at: Date;
  updated_at: Date;
}

export interface VoteCounts {
  [optionIndex: number]: number;
}

export interface PollResults {
  poll_id: number;
  question: string;
  options: string[];
  total_votes: number;
  unique_voters: number;
  vote_counts: VoteCounts;
  percentages: { [optionIndex: number]: number };
  is_closed: boolean;
  user_votes?: { [userId: number]: number[] }; // Only for non-anonymous polls
}

/**
 * Record or update a user's vote on a poll
 */
export async function recordVote(
  pollId: number,
  userId: number,
  telegramId: number,
  selectedOptions: number[]
): Promise<void> {
  try {
    // Upsert vote (create or update)
    await query(
      `INSERT INTO poll_votes (poll_id, user_id, telegram_id, selected_options, voted_at, updated_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW())
       ON CONFLICT (poll_id, user_id)
       DO UPDATE SET
         selected_options = EXCLUDED.selected_options,
         updated_at = NOW()`,
      [pollId, userId, telegramId, JSON.stringify(selectedOptions)]
    );

    // Update poll vote counts
    await updatePollVoteCounts(pollId);

    logger.info("Vote recorded", {
      pollId,
      userId,
      telegramId,
      selectedOptions,
    });
  } catch (error) {
    logger.error("Error recording vote", { error, pollId, userId });
    throw error;
  }
}

/**
 * Get a user's vote on a specific poll
 */
export async function getUserVote(
  pollId: number,
  userId: number
): Promise<PollVote | null> {
  try {
    const result = await queryOne<PollVote>(
      `SELECT id, poll_id, user_id, telegram_id, selected_options, voted_at, updated_at
       FROM poll_votes
       WHERE poll_id = $1 AND user_id = $2`,
      [pollId, userId]
    );

    if (!result) {
      return null;
    }

    // Parse JSONB selected_options
    return {
      ...result,
      selected_options: result.selected_options as unknown as number[],
    };
  } catch (error) {
    logger.error("Error getting user vote", { error, pollId, userId });
    return null;
  }
}

/**
 * Check if a user has voted on a poll
 */
export async function hasUserVoted(
  pollId: number,
  userId: number
): Promise<boolean> {
  try {
    const result = await queryOne<{ exists: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM poll_votes WHERE poll_id = $1 AND user_id = $2) as exists`,
      [pollId, userId]
    );

    return result?.exists ?? false;
  } catch (error) {
    logger.error("Error checking if user voted", { error, pollId, userId });
    return false;
  }
}

/**
 * Get all votes for a poll
 */
export async function getVotesByPoll(pollId: number): Promise<PollVote[]> {
  try {
    const results = await queryMany<PollVote>(
      `SELECT id, poll_id, user_id, telegram_id, selected_options, voted_at, updated_at
       FROM poll_votes
       WHERE poll_id = $1
       ORDER BY voted_at ASC`,
      [pollId]
    );

    return results.map((vote) => ({
      ...vote,
      selected_options: vote.selected_options as unknown as number[],
    }));
  } catch (error) {
    logger.error("Error getting votes by poll", { error, pollId });
    return [];
  }
}

/**
 * Get vote counts for each option in a poll
 */
export async function getVoteCounts(pollId: number): Promise<VoteCounts> {
  try {
    const votes = await getVotesByPoll(pollId);
    const counts: VoteCounts = {};

    // Count votes for each option
    votes.forEach((vote) => {
      vote.selected_options.forEach((optionIndex) => {
        counts[optionIndex] = (counts[optionIndex] || 0) + 1;
      });
    });

    return counts;
  } catch (error) {
    logger.error("Error getting vote counts", { error, pollId });
    return {};
  }
}

/**
 * Get complete poll results with vote counts and percentages
 */
export async function getPollResults(
  pollId: number,
  includeUserVotes: boolean = false
): Promise<PollResults | null> {
  try {
    // Get poll data
    const poll = await queryOne<any>(
      `SELECT id, question, options, total_votes, unique_voters, is_closed, is_anonymous
       FROM polls
       WHERE id = $1`,
      [pollId]
    );

    if (!poll) {
      return null;
    }

    const options = poll.options as unknown as string[];
    const voteCounts = await getVoteCounts(pollId);

    // Calculate percentages
    const percentages: { [optionIndex: number]: number } = {};
    const totalVotes = poll.total_votes || 0;

    options.forEach((_, index) => {
      const count = voteCounts[index] || 0;
      percentages[index] = totalVotes > 0 ? (count / totalVotes) * 100 : 0;
    });

    const results: PollResults = {
      poll_id: poll.id,
      question: poll.question,
      options,
      total_votes: totalVotes,
      unique_voters: poll.unique_voters || 0,
      vote_counts: voteCounts,
      percentages,
      is_closed: poll.is_closed,
    };

    // Include user votes only for non-anonymous polls
    if (includeUserVotes && !poll.is_anonymous) {
      const votes = await getVotesByPoll(pollId);
      const userVotes: { [userId: number]: number[] } = {};

      votes.forEach((vote) => {
        userVotes[vote.user_id] = vote.selected_options;
      });

      results.user_votes = userVotes;
    }

    return results;
  } catch (error) {
    logger.error("Error getting poll results", { error, pollId });
    return null;
  }
}

/**
 * Remove a user's vote from a poll
 */
export async function removeVote(
  pollId: number,
  userId: number
): Promise<void> {
  try {
    await query(
      `DELETE FROM poll_votes WHERE poll_id = $1 AND user_id = $2`,
      [pollId, userId]
    );

    // Update poll vote counts
    await updatePollVoteCounts(pollId);

    logger.info("Vote removed", { pollId, userId });
  } catch (error) {
    logger.error("Error removing vote", { error, pollId, userId });
    throw error;
  }
}

/**
 * Update aggregate vote counts for a poll
 * Called after each vote/unvote operation
 */
async function updatePollVoteCounts(pollId: number): Promise<void> {
  try {
    // Count unique voters
    const uniqueVoters = await queryCount(
      `SELECT COUNT(DISTINCT user_id) as count
       FROM poll_votes
       WHERE poll_id = $1`,
      [pollId]
    );

    // Count total votes (sum of all selected options)
    const totalVotesResult = await queryOne<{ sum: string }>(
      `SELECT COALESCE(SUM(jsonb_array_length(selected_options)), 0) as sum
       FROM poll_votes
       WHERE poll_id = $1`,
      [pollId]
    );

    const totalVotes = parseInt(totalVotesResult?.sum || "0", 10);

    // Update polls table
    await query(
      `UPDATE polls
       SET total_votes = $1, unique_voters = $2
       WHERE id = $3`,
      [totalVotes, uniqueVoters, pollId]
    );
  } catch (error) {
    logger.error("Error updating poll vote counts", { error, pollId });
    throw error;
  }
}

/**
 * Get recent voters for a poll (for admin monitoring)
 */
export async function getRecentVoters(
  pollId: number,
  limit: number = 10
): Promise<Array<{ alias: string; voted_at: Date }>> {
  try {
    const results = await queryMany<{ alias: string; voted_at: Date }>(
      `SELECT u.alias, pv.voted_at
       FROM poll_votes pv
       JOIN users u ON u.id = pv.user_id
       WHERE pv.poll_id = $1
       ORDER BY pv.voted_at DESC
       LIMIT $2`,
      [pollId, limit]
    );

    return results;
  } catch (error) {
    logger.error("Error getting recent voters", { error, pollId });
    return [];
  }
}
