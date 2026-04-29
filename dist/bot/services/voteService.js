"use strict";
/**
 * Vote Service
 * Handles poll vote tracking and aggregation for custom poll system
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.recordVote = recordVote;
exports.getUserVote = getUserVote;
exports.hasUserVoted = hasUserVoted;
exports.getVotesByPoll = getVotesByPoll;
exports.getVoteCounts = getVoteCounts;
exports.getPollResults = getPollResults;
exports.removeVote = removeVote;
exports.getRecentVoters = getRecentVoters;
const db_1 = require("../../db");
const logger_1 = require("../../utils/logger");
/**
 * Record or update a user's vote on a poll
 */
async function recordVote(pollId, userId, telegramId, selectedOptions) {
    try {
        // Upsert vote (create or update)
        await (0, db_1.query)(`INSERT INTO poll_votes (poll_id, user_id, telegram_id, selected_options, voted_at, updated_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW())
       ON CONFLICT (poll_id, user_id)
       DO UPDATE SET
         selected_options = EXCLUDED.selected_options,
         updated_at = NOW()`, [pollId, userId, telegramId, JSON.stringify(selectedOptions)]);
        // Update poll vote counts
        await updatePollVoteCounts(pollId);
        logger_1.logger.info("Vote recorded", {
            pollId,
            userId,
            telegramId,
            selectedOptions,
        });
    }
    catch (error) {
        logger_1.logger.error("Error recording vote", { error, pollId, userId });
        throw error;
    }
}
/**
 * Get a user's vote on a specific poll
 */
async function getUserVote(pollId, userId) {
    try {
        const result = await (0, db_1.queryOne)(`SELECT id, poll_id, user_id, telegram_id, selected_options, voted_at, updated_at
       FROM poll_votes
       WHERE poll_id = $1 AND user_id = $2`, [pollId, userId]);
        if (!result) {
            return null;
        }
        // Parse JSONB selected_options
        return {
            ...result,
            selected_options: result.selected_options,
        };
    }
    catch (error) {
        logger_1.logger.error("Error getting user vote", { error, pollId, userId });
        return null;
    }
}
/**
 * Check if a user has voted on a poll
 */
async function hasUserVoted(pollId, userId) {
    try {
        const result = await (0, db_1.queryOne)(`SELECT EXISTS(SELECT 1 FROM poll_votes WHERE poll_id = $1 AND user_id = $2) as exists`, [pollId, userId]);
        return result?.exists ?? false;
    }
    catch (error) {
        logger_1.logger.error("Error checking if user voted", { error, pollId, userId });
        return false;
    }
}
/**
 * Get all votes for a poll
 */
async function getVotesByPoll(pollId) {
    try {
        const results = await (0, db_1.queryMany)(`SELECT id, poll_id, user_id, telegram_id, selected_options, voted_at, updated_at
       FROM poll_votes
       WHERE poll_id = $1
       ORDER BY voted_at ASC`, [pollId]);
        return results.map((vote) => ({
            ...vote,
            selected_options: vote.selected_options,
        }));
    }
    catch (error) {
        logger_1.logger.error("Error getting votes by poll", { error, pollId });
        return [];
    }
}
/**
 * Get vote counts for each option in a poll
 */
async function getVoteCounts(pollId) {
    try {
        const votes = await getVotesByPoll(pollId);
        const counts = {};
        // Count votes for each option
        votes.forEach((vote) => {
            vote.selected_options.forEach((optionIndex) => {
                counts[optionIndex] = (counts[optionIndex] || 0) + 1;
            });
        });
        return counts;
    }
    catch (error) {
        logger_1.logger.error("Error getting vote counts", { error, pollId });
        return {};
    }
}
/**
 * Get complete poll results with vote counts and percentages
 */
async function getPollResults(pollId, includeUserVotes = false) {
    try {
        // Get poll data
        const poll = await (0, db_1.queryOne)(`SELECT id, question, options, total_votes, unique_voters, is_closed, is_anonymous
       FROM polls
       WHERE id = $1`, [pollId]);
        if (!poll) {
            return null;
        }
        const options = poll.options;
        const voteCounts = await getVoteCounts(pollId);
        // Calculate percentages
        const percentages = {};
        const totalVotes = poll.total_votes || 0;
        options.forEach((_, index) => {
            const count = voteCounts[index] || 0;
            percentages[index] = totalVotes > 0 ? (count / totalVotes) * 100 : 0;
        });
        const results = {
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
            const userVotes = {};
            votes.forEach((vote) => {
                userVotes[vote.user_id] = vote.selected_options;
            });
            results.user_votes = userVotes;
        }
        return results;
    }
    catch (error) {
        logger_1.logger.error("Error getting poll results", { error, pollId });
        return null;
    }
}
/**
 * Remove a user's vote from a poll
 */
async function removeVote(pollId, userId) {
    try {
        await (0, db_1.query)(`DELETE FROM poll_votes WHERE poll_id = $1 AND user_id = $2`, [pollId, userId]);
        // Update poll vote counts
        await updatePollVoteCounts(pollId);
        logger_1.logger.info("Vote removed", { pollId, userId });
    }
    catch (error) {
        logger_1.logger.error("Error removing vote", { error, pollId, userId });
        throw error;
    }
}
/**
 * Update aggregate vote counts for a poll
 * Called after each vote/unvote operation
 */
async function updatePollVoteCounts(pollId) {
    try {
        // Count unique voters
        const uniqueVoters = await (0, db_1.queryCount)(`SELECT COUNT(DISTINCT user_id) as count
       FROM poll_votes
       WHERE poll_id = $1`, [pollId]);
        // Count total votes (sum of all selected options)
        const totalVotesResult = await (0, db_1.queryOne)(`SELECT COALESCE(SUM(jsonb_array_length(selected_options)), 0) as sum
       FROM poll_votes
       WHERE poll_id = $1`, [pollId]);
        const totalVotes = parseInt(totalVotesResult?.sum || "0", 10);
        // Update polls table
        await (0, db_1.query)(`UPDATE polls
       SET total_votes = $1, unique_voters = $2
       WHERE id = $3`, [totalVotes, uniqueVoters, pollId]);
    }
    catch (error) {
        logger_1.logger.error("Error updating poll vote counts", { error, pollId });
        throw error;
    }
}
/**
 * Get recent voters for a poll (for admin monitoring)
 */
async function getRecentVoters(pollId, limit = 10) {
    try {
        const results = await (0, db_1.queryMany)(`SELECT u.alias, pv.voted_at
       FROM poll_votes pv
       JOIN users u ON u.id = pv.user_id
       WHERE pv.poll_id = $1
       ORDER BY pv.voted_at DESC
       LIMIT $2`, [pollId, limit]);
        return results;
    }
    catch (error) {
        logger_1.logger.error("Error getting recent voters", { error, pollId });
        return [];
    }
}
