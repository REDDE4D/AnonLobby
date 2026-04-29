"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getChainRootForMessage = getChainRootForMessage;
exports.getChainParticipants = getChainParticipants;
exports.__resetChainCachesForTests = __resetChainCachesForTests;
exports.__stopChainCachesForTests = __stopChainCachesForTests;
const db_1 = require("../../db");
const lruCache_1 = require("../../utils/lruCache");
/**
 * In-process cache for chain root lookups.
 * Keyed by the message id we are resolving (i.e. the parent of the current reply).
 * 60s TTL — chain roots never change after insert, so TTL is just a memory cap.
 */
const chainRootCache = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 60 * 1000,
});
chainRootCache.startAutoCleanup(30 * 1000);
/**
 * In-process cache for participant lists.
 * Keyed by chain_root_id. 30s TTL — short enough that new participants
 * appear quickly, long enough to absorb bursts of replies in one chain.
 */
const participantCache = new lruCache_1.LRUCache({
    maxSize: 500,
    ttlMs: 30 * 1000,
});
participantCache.startAutoCleanup(30 * 1000);
/**
 * Given the database id of the message a reply is targeting, return the
 * chain root id (the first message of the conversation chain).
 *
 * - If the parent message has chain_root_id set, returns it.
 * - If the parent has no chain_root_id, the parent IS the root — returns parent.id.
 * - If the parent does not exist (deleted, etc.), returns null.
 */
async function getChainRootForMessage(parentMessageId) {
    const cached = chainRootCache.get(parentMessageId);
    if (cached !== undefined)
        return cached;
    const row = await (0, db_1.queryOne)(`SELECT id, chain_root_id FROM messages WHERE id = $1`, [parentMessageId]);
    const result = row ? (row.chain_root_id ?? row.id) : null;
    chainRootCache.set(parentMessageId, result);
    return result;
}
/**
 * Return up to 6 distinct user ids who have most recently sent a message
 * in the chain rooted at chainRootId, excluding excludeUserId.
 */
async function getChainParticipants(chainRootId, excludeUserId) {
    const cached = participantCache.get(chainRootId);
    if (cached) {
        return new Set(cached.filter((id) => id !== excludeUserId));
    }
    const rows = await (0, db_1.queryMany)(`SELECT sender_user_id
     FROM (
       SELECT DISTINCT ON (sender_user_id) sender_user_id, id
       FROM messages
       WHERE chain_root_id = $1 OR id = $1
       ORDER BY sender_user_id, id DESC
     ) t
     ORDER BY id DESC
     LIMIT 6`, [chainRootId]);
    const ids = rows.map((r) => r.sender_user_id);
    participantCache.set(chainRootId, ids);
    return new Set(ids.filter((id) => id !== excludeUserId));
}
/**
 * Test-only helper — clears both caches between tests.
 * Not exported from the package barrel; only consumed by jest specs.
 */
function __resetChainCachesForTests() {
    chainRootCache.clear();
    participantCache.clear();
}
/**
 * Test-only helper — stops the auto-cleanup intervals so Jest can exit cleanly.
 * Call once in an `afterAll` hook.
 */
function __stopChainCachesForTests() {
    chainRootCache.stopAutoCleanup();
    participantCache.stopAutoCleanup();
}
