"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getActiveMembersForList = getActiveMembersForList;
exports.getActiveMembersPage = getActiveMembersPage;
exports.getActiveMembersCount = getActiveMembersCount;
exports.getInactiveMembersForList = getInactiveMembersForList;
exports.getBannedMembers = getBannedMembers;
exports.getTotalBannedCount = getTotalBannedCount;
const db_1 = require("../../../db");
/**
 * Canonical "active members" WHERE clause — kept in one place so every list of
 * active members (member list, whitelist picker, promote picker) stays in sync.
 *
 * Requires the query to alias `users` as `u` and LEFT JOIN pending_approvals
 * twice as `pa_pending` and `pa_rejected`.
 */
const ACTIVE_MEMBERS_FROM = `FROM users u
     LEFT JOIN pending_approvals pa_pending ON (pa_pending.user_id = u.id AND pa_pending.status = 'pending')
     LEFT JOIN pending_approvals pa_rejected ON (pa_rejected.user_id = u.id AND pa_rejected.status = 'rejected')
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND u.is_archived = FALSE
       AND pa_pending.id IS NULL
       AND pa_rejected.id IS NULL
       AND u.is_approved = TRUE`;
/**
 * Get active members for member list (users who can receive messages)
 * These are users who are fully onboarded (is_approved = TRUE), not banned, and not awaiting approval
 */
async function getActiveMembersForList() {
    return (0, db_1.queryMany)(`SELECT u.* ${ACTIVE_MEMBERS_FROM}
     ORDER BY u.alias ASC`);
}
/**
 * Paginated slice of active members, for admin pickers that need limit/offset.
 * Uses the same definition of "active" as getActiveMembersForList() so the
 * /members list and admin pickers stay in sync.
 */
async function getActiveMembersPage(limit, offset) {
    return (0, db_1.queryMany)(`SELECT u.id, u.alias, u.role, u.role_id, u.reputation
     ${ACTIVE_MEMBERS_FROM}
     ORDER BY u.alias ASC
     LIMIT $1 OFFSET $2`, [limit, offset]);
}
/**
 * Total count of active members, matching getActiveMembersPage/getActiveMembersForList.
 */
async function getActiveMembersCount() {
    const result = await (0, db_1.queryOne)(`SELECT COUNT(*) as count ${ACTIVE_MEMBERS_FROM}`);
    return parseInt(result?.count || "0", 10);
}
/**
 * Get inactive members for member list (users who are not yet approved or have pending/rejected approval)
 * Includes users with pending/rejected approval or who haven't been approved yet (excluding banned)
 */
async function getInactiveMembersForList() {
    return (0, db_1.queryMany)(`SELECT DISTINCT u.* FROM users u
     LEFT JOIN pending_approvals pa_pending ON (pa_pending.user_id = u.id AND pa_pending.status = 'pending')
     LEFT JOIN pending_approvals pa_rejected ON (pa_rejected.user_id = u.id AND pa_rejected.status = 'rejected')
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND u.is_archived = FALSE
       AND (
         pa_pending.id IS NOT NULL
         OR pa_rejected.id IS NOT NULL
         OR u.is_approved = FALSE
       )
     ORDER BY u.alias ASC`);
}
/**
 * Get banned members for member list
 * Includes both active banned users and archived banned users (since bans trigger archival)
 * Excludes prebanned users (id = 0) who have no real user profile
 */
async function getBannedMembers() {
    return (0, db_1.queryMany)(`SELECT id, alias, role::text, is_whitelisted FROM users
     WHERE is_banned = TRUE AND is_archived = FALSE AND alias IS NOT NULL
     UNION ALL
     SELECT id, alias, role, is_whitelisted FROM archived_users
     WHERE is_banned = TRUE AND alias IS NOT NULL AND id != 0
     ORDER BY alias ASC`);
}
/**
 * Get total banned count including archived users
 * Archived users are removed from the users table but their ban status is preserved
 */
async function getTotalBannedCount() {
    const result = await (0, db_1.queryOne)(`SELECT
       (SELECT COUNT(*) FROM users WHERE is_banned = TRUE AND is_archived = FALSE) +
       (SELECT COUNT(*) FROM archived_users WHERE is_banned = TRUE)
     AS count`);
    return parseInt(result?.count || "0");
}
