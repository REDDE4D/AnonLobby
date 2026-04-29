"use strict";
/**
 * Shared helpers for User Management Routes
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.EDITABLE_COLUMNS = void 0;
exports.getExtendedUserStats = getExtendedUserStats;
const db_1 = require("../../../db");
/**
 * Get extended aggregate stats for a user (run in parallel for performance)
 */
async function getExtendedUserStats(userId) {
    const countQuery = (sql, params = [userId]) => (0, db_1.queryOne)(sql, params).then((r) => parseInt(r?.count || "0"));
    const [followersCount, followingCount, pollsCreated, pollVotesCast, likesGiven, dislikesGiven, likesReceived, dislikesReceived, reactionsGiven, pinnedMessagesCount, archivePurchases, kicksCount, bansCount, mutesCount,] = await Promise.all([
        countQuery("SELECT COUNT(*) as count FROM user_followers WHERE followed_user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM user_followers WHERE follower_user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM polls WHERE created_by_user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM poll_votes WHERE user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM message_ratings WHERE user_id = $1 AND rating_type = 'like'"),
        countQuery("SELECT COUNT(*) as count FROM message_ratings WHERE user_id = $1 AND rating_type = 'dislike'"),
        countQuery(`SELECT COUNT(*) as count FROM message_ratings mr
       JOIN messages m ON m.id = mr.message_id
       WHERE m.sender_user_id = $1 AND mr.rating_type = 'like'`),
        countQuery(`SELECT COUNT(*) as count FROM message_ratings mr
       JOIN messages m ON m.id = mr.message_id
       WHERE m.sender_user_id = $1 AND mr.rating_type = 'dislike'`),
        countQuery("SELECT COUNT(*) as count FROM message_reactions WHERE user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM pinned_messages WHERE pinned_by_user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM archive_purchases WHERE user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM kicks WHERE user_id = $1 AND is_deleted = FALSE"),
        countQuery("SELECT COUNT(*) as count FROM bans WHERE user_id = $1 AND is_deleted = FALSE"),
        countQuery("SELECT COUNT(*) as count FROM mutes WHERE user_id = $1"),
    ]);
    return {
        followersCount,
        followingCount,
        pollsCreated,
        pollVotesCast,
        likesGiven,
        dislikesGiven,
        likesReceived,
        dislikesReceived,
        reactionsGiven,
        pinnedMessagesCount,
        archivePurchases,
        kicksCount,
        bansCount,
        mutesCount,
    };
}
/**
 * Set of columns that can be edited via the raw edit endpoint
 */
exports.EDITABLE_COLUMNS = new Set([
    "alias",
    "role",
    "is_banned",
    "ban_reason",
    "banned_until",
    "is_whitelisted",
    "reputation",
    "initial_media_count",
    "initial_window_expires_at",
    "weekly_media_count",
    "weekly_period_start",
    "alias_changed_at",
    "last_media_at",
    "first_name",
    "last_name",
    "username",
    "language_code",
    "has_submitted_intro",
    "intro_submitted_at",
    "needs_reapproval",
    "is_approved",
    "last_archive_purchase_at",
    "profile_bio",
    "pinned_messages_used_this_week",
    "pinned_messages_reset_at",
]);
