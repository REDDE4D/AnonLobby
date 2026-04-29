"use strict";
/**
 * Federation Service (Bot-Side)
 *
 * Communicates with the dashboard's federation API to handle:
 * - User assignment (auto-balance across federated bots)
 * - Alias uniqueness checks (global across federation)
 * - Ban sync notifications
 * - Federation info caching
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.refreshFederationInfo = refreshFederationInfo;
exports.getFederationInfo = getFederationInfo;
exports.getCachedFederationInfo = getCachedFederationInfo;
exports.isInFederation = isInFederation;
exports.startFederationRefresh = startFederationRefresh;
exports.stopFederationRefresh = stopFederationRefresh;
exports.isKnownUser = isKnownUser;
exports.addKnownUser = addKnownUser;
exports.removeKnownUser = removeKnownUser;
exports.checkUserAssignment = checkUserAssignment;
exports.verifyUserBelongsHere = verifyUserBelongsHere;
exports.checkAliasAvailability = checkAliasAvailability;
exports.notifyRoleSync = notifyRoleSync;
exports.forwardAnnouncementToPeers = forwardAnnouncementToPeers;
exports.findAvailableFederationBot = findAvailableFederationBot;
exports.notifyBanSync = notifyBanSync;
const logger_1 = require("../../utils/logger");
const settingsManager_1 = require("../../utils/settingsManager");
// ── Constants ──────────────────────────────────────────────────────────────
const FEDERATION_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const REQUEST_TIMEOUT_MS = 5000;
// ── Module State ───────────────────────────────────────────────────────────
let cachedFederationInfo = undefined; // undefined = never fetched
let lastFederationFetch = 0;
let refreshInterval = null;
// Redis-like known users set (in-memory for simplicity — only used to skip
// dashboard calls for users we already know about)
const knownUserIds = new Set();
// ── Helpers ────────────────────────────────────────────────────────────────
function hasDashboardConfig() {
    return (settingsManager_1.settingsManager.getDashboardUrl() !== null &&
        settingsManager_1.settingsManager.getDashboardApiKey() !== null &&
        settingsManager_1.settingsManager.getDashboardBotId() !== null);
}
function dashboardHeaders() {
    return {
        "Content-Type": "application/json",
        "X-Bot-API-Key": settingsManager_1.settingsManager.getDashboardApiKey(),
        "X-Bot-Id": settingsManager_1.settingsManager.getDashboardBotId(),
    };
}
async function fetchWithTimeout(url, options, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    }
    finally {
        clearTimeout(timeout);
    }
}
// ── Federation Info Cache ──────────────────────────────────────────────────
/**
 * Fetch and cache federation info for this bot.
 * Returns null if the bot is not in a federation.
 */
async function refreshFederationInfo() {
    if (!hasDashboardConfig()) {
        cachedFederationInfo = null;
        return null;
    }
    try {
        const botId = settingsManager_1.settingsManager.getDashboardBotId();
        const dashboardUrl = settingsManager_1.settingsManager.getDashboardUrl();
        const url = new URL(`/api/federation/by-bot/${botId}`, dashboardUrl);
        const response = await fetchWithTimeout(url.toString(), {
            method: "GET",
            headers: dashboardHeaders(),
        });
        if (!response.ok) {
            logger_1.logger.warn("[Federation] Dashboard returned non-OK for federation info", {
                status: response.status,
            });
            return cachedFederationInfo ?? null;
        }
        const data = await response.json();
        cachedFederationInfo = data;
        lastFederationFetch = Date.now();
        if (cachedFederationInfo) {
            logger_1.logger.info("[Federation] Federation info cached", {
                name: cachedFederationInfo.name,
                botCount: cachedFederationInfo.botIds.length,
            });
        }
        return cachedFederationInfo;
    }
    catch (error) {
        logger_1.logger.error("[Federation] Failed to fetch federation info", { error });
        return cachedFederationInfo ?? null;
    }
}
/**
 * Get cached federation info. Refreshes if stale.
 */
async function getFederationInfo() {
    if (cachedFederationInfo === undefined || Date.now() - lastFederationFetch > FEDERATION_CACHE_TTL) {
        return refreshFederationInfo();
    }
    return cachedFederationInfo;
}
/**
 * Get cached federation info synchronously (may be stale or null).
 */
function getCachedFederationInfo() {
    return cachedFederationInfo ?? null;
}
/**
 * Check if this bot is part of a federation.
 */
function isInFederation() {
    return cachedFederationInfo != null;
}
/**
 * Start auto-refresh of federation info.
 */
function startFederationRefresh(intervalMs = FEDERATION_CACHE_TTL) {
    if (refreshInterval)
        return;
    refreshInterval = setInterval(() => {
        refreshFederationInfo().catch((err) => logger_1.logger.error("[Federation] Auto-refresh failed", { error: err }));
    }, intervalMs);
}
/**
 * Stop auto-refresh.
 */
function stopFederationRefresh() {
    if (refreshInterval) {
        clearInterval(refreshInterval);
        refreshInterval = null;
    }
}
// ── User Assignment ────────────────────────────────────────────────────────
/**
 * Check if a user is already known locally (skip dashboard call).
 */
function isKnownUser(telegramId) {
    return knownUserIds.has(telegramId);
}
/**
 * Mark a user as known locally.
 */
function addKnownUser(telegramId) {
    knownUserIds.add(telegramId);
}
/**
 * Remove a user from the known set (e.g., after transfer).
 */
function removeKnownUser(telegramId) {
    knownUserIds.delete(telegramId);
}
/**
 * Check user assignment with the dashboard.
 * Returns assignment result or fails open (assigns to current bot).
 *
 * @param telegramId - The Telegram user ID to check.
 * @param needsCopy - When true, tells the dashboard that the local user
 *   record is a skeleton (no alias yet) and to attempt to copy their data
 *   from a peer bot even if the federation assignment already exists. This
 *   lets admins (and other existing federation users) skip onboarding when
 *   joining a new federated bot, instead of being treated as brand-new.
 */
async function checkUserAssignment(telegramId, needsCopy = false) {
    const federation = getCachedFederationInfo();
    if (!federation || !hasDashboardConfig()) {
        return { status: "assigned", assignedBotId: settingsManager_1.settingsManager.getDashboardBotId() || undefined };
    }
    try {
        const dashboardUrl = settingsManager_1.settingsManager.getDashboardUrl();
        const botId = settingsManager_1.settingsManager.getDashboardBotId();
        const url = new URL("/api/federation/check-user", dashboardUrl);
        const response = await fetchWithTimeout(url.toString(), {
            method: "POST",
            headers: dashboardHeaders(),
            body: JSON.stringify({
                telegramId,
                botId,
                federationId: federation._id,
                needsCopy,
            }),
        });
        if (!response.ok) {
            logger_1.logger.warn("[Federation] check-user returned non-OK", {
                status: response.status,
            });
            // Fail open — allow user to join this bot
            return { status: "assigned", assignedBotId: botId };
        }
        return (await response.json());
    }
    catch (error) {
        logger_1.logger.error("[Federation] check-user request failed", { error });
        // Fail open
        return { status: "assigned", assignedBotId: settingsManager_1.settingsManager.getDashboardBotId() || undefined };
    }
}
/**
 * Verify this user is assigned to the current bot in the federation.
 * Uses the knownUserIds fast-path; only calls the dashboard if the user
 * is not yet cached. Returns true when the user belongs here (or the bot
 * is not in a federation), false when they should be redirected elsewhere.
 *
 * On success the user is added to knownUserIds so subsequent calls are free.
 * On dashboard failure the function returns true (fail-open) but does NOT
 * cache, so the next call retries.
 */
async function verifyUserBelongsHere(telegramId) {
    if (!isInFederation())
        return true;
    if (isKnownUser(telegramId))
        return true;
    try {
        const assignment = await checkUserAssignment(telegramId);
        const myBotId = settingsManager_1.settingsManager.getDashboardBotId();
        if (assignment.status === "banned")
            return false;
        if (assignment.status === "assigned" &&
            assignment.assignedBotId &&
            assignment.assignedBotId !== myBotId) {
            return false;
        }
        // Belongs here — cache it
        addKnownUser(telegramId);
        return true;
    }
    catch {
        // Fail open but do NOT cache
        return true;
    }
}
// ── Alias Uniqueness ───────────────────────────────────────────────────────
/**
 * Check if an alias is available across the federation.
 * Fails open (returns available) if dashboard is unreachable.
 */
async function checkAliasAvailability(alias, telegramId) {
    const federation = getCachedFederationInfo();
    if (!federation || !federation.settings.globalAliases || !hasDashboardConfig()) {
        return { available: true };
    }
    try {
        const dashboardUrl = settingsManager_1.settingsManager.getDashboardUrl();
        const url = new URL("/api/federation/check-alias", dashboardUrl);
        const response = await fetchWithTimeout(url.toString(), {
            method: "POST",
            headers: dashboardHeaders(),
            body: JSON.stringify({
                alias,
                telegramId,
                federationId: federation._id,
            }),
        });
        if (!response.ok) {
            logger_1.logger.warn("[Federation] check-alias returned non-OK", {
                status: response.status,
            });
            return { available: true }; // Fail open
        }
        return (await response.json());
    }
    catch (error) {
        logger_1.logger.error("[Federation] check-alias request failed", { error });
        return { available: true }; // Fail open
    }
}
// ── Role Sync ──────────────────────────────────────────────────────────────
/**
 * Notify the dashboard that a user's role changed, so it can sync to peer bots.
 * Fire-and-forget — does not block the local role change.
 * Only syncs system roles (user, mod, admin) since custom role IDs differ per bot.
 */
function notifyRoleSync(telegramId, roleName, changedBy) {
    const federation = getCachedFederationInfo();
    if (!federation || !hasDashboardConfig()) {
        return;
    }
    // Only sync system roles that exist consistently across bots
    const syncableRoles = ["user", "mod", "admin"];
    if (!syncableRoles.includes(roleName)) {
        return;
    }
    const dashboardUrl = settingsManager_1.settingsManager.getDashboardUrl();
    const botId = settingsManager_1.settingsManager.getDashboardBotId();
    const url = new URL("/api/federation/role-sync", dashboardUrl);
    fetchWithTimeout(url.toString(), {
        method: "POST",
        headers: dashboardHeaders(),
        body: JSON.stringify({
            telegramId,
            federationId: federation._id,
            roleName,
            changedBy,
            sourceBotId: botId,
        }),
    }, 10000).catch((error) => {
        logger_1.logger.error("[Federation] role-sync notification failed", { error, telegramId });
    });
}
// ── Cross-Bot Announcements ────────────────────────────────────────────────
/**
 * Ask the dashboard to forward an announcement to every peer bot in this
 * federation. Uses the bot-facing `/api/federation/announce-peers` endpoint
 * which authenticates via `X-Bot-API-Key` (the old path hit a session-auth
 * dashboard route and always 401'd silently, so announcements never reached
 * peer bots).
 *
 * Returns the number of peer bots that successfully enqueued the job.
 */
async function forwardAnnouncementToPeers(message) {
    const federation = getCachedFederationInfo();
    if (!federation || !hasDashboardConfig()) {
        return null;
    }
    try {
        const dashboardUrl = settingsManager_1.settingsManager.getDashboardUrl();
        const url = new URL("/api/federation/announce-peers", dashboardUrl);
        const response = await fetchWithTimeout(url.toString(), {
            method: "POST",
            headers: dashboardHeaders(),
            body: JSON.stringify({
                message,
                federationId: federation._id,
            }),
        }, 20000);
        if (!response.ok) {
            const body = (await response.json().catch(() => ({})));
            logger_1.logger.error("[Federation] announce-peers returned non-OK", {
                status: response.status,
                error: body.error,
            });
            return null;
        }
        const data = (await response.json());
        const failed = data.results.filter((r) => !r.success);
        if (failed.length > 0) {
            logger_1.logger.warn("[Federation] Some peers failed to enqueue announcement", {
                failed,
            });
        }
        return { forwarded: data.forwarded, total: data.results.length };
    }
    catch (error) {
        logger_1.logger.error("[Federation] announce-peers request failed", { error });
        return null;
    }
}
// ── Capacity Redirect ─────────────────────────────────────────────────────
/**
 * Ask the dashboard to find an alternative bot with capacity in the federation.
 * Used when the current bot is full to redirect new users to a peer bot.
 * Returns the alternative bot info, or null if none available.
 */
async function findAvailableFederationBot(telegramId) {
    const federation = getCachedFederationInfo();
    if (!federation || !hasDashboardConfig()) {
        return null;
    }
    try {
        const dashboardUrl = settingsManager_1.settingsManager.getDashboardUrl();
        const botId = settingsManager_1.settingsManager.getDashboardBotId();
        const url = new URL("/api/federation/find-available-bot", dashboardUrl);
        const response = await fetchWithTimeout(url.toString(), {
            method: "POST",
            headers: dashboardHeaders(),
            body: JSON.stringify({
                telegramId,
                botId,
                federationId: federation._id,
            }),
        });
        if (!response.ok) {
            logger_1.logger.warn("[Federation] find-available-bot returned non-OK", {
                status: response.status,
            });
            return null;
        }
        const data = (await response.json());
        if (data.found && data.botId) {
            // Clear cached known-user status so the user gets a fresh federation
            // check when they /start on the new bot.
            removeKnownUser(telegramId);
            return { botId: data.botId, botUsername: data.botUsername };
        }
        return null;
    }
    catch (error) {
        logger_1.logger.error("[Federation] find-available-bot request failed", { error });
        return null;
    }
}
// ── Ban Sync ───────────────────────────────────────────────────────────────
/**
 * Notify the dashboard that a user was banned, so it can sync to peer bots.
 * Fire-and-forget — does not block the local ban.
 */
function notifyBanSync(telegramId, reason, bannedBy) {
    const federation = getCachedFederationInfo();
    if (!federation || !federation.settings.autoSyncBans || !hasDashboardConfig()) {
        return;
    }
    const dashboardUrl = settingsManager_1.settingsManager.getDashboardUrl();
    const botId = settingsManager_1.settingsManager.getDashboardBotId();
    const url = new URL("/api/federation/ban-sync", dashboardUrl);
    // Fire and forget
    fetchWithTimeout(url.toString(), {
        method: "POST",
        headers: dashboardHeaders(),
        body: JSON.stringify({
            telegramId,
            federationId: federation._id,
            reason,
            bannedBy,
            sourceBotId: botId,
        }),
    }, 10000).catch((error) => {
        logger_1.logger.error("[Federation] ban-sync notification failed", { error, telegramId });
    });
}
