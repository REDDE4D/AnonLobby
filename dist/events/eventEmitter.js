"use strict";
/**
 * Event Emitter Helpers
 *
 * Convenient helper functions to emit dashboard events
 * from various parts of the application.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.telegramSource = telegramSource;
exports.dashboardSource = dashboardSource;
exports.systemSource = systemSource;
exports.emitApprovalCreated = emitApprovalCreated;
exports.emitApprovalProcessed = emitApprovalProcessed;
exports.emitFlagCreated = emitFlagCreated;
exports.emitFlagResolved = emitFlagResolved;
exports.emitFlagDismissed = emitFlagDismissed;
exports.emitUserBanned = emitUserBanned;
exports.emitUserUnbanned = emitUserUnbanned;
exports.emitUserWarned = emitUserWarned;
exports.emitUserMuted = emitUserMuted;
exports.emitUserKicked = emitUserKicked;
exports.emitSettingsChanged = emitSettingsChanged;
exports.emitUserCreated = emitUserCreated;
exports.emitUserUpdated = emitUserUpdated;
exports.emitUserDeleted = emitUserDeleted;
const eventBus_1 = require("./eventBus");
const eventTypes_1 = require("./eventTypes");
const logger_1 = require("../utils/logger");
/**
 * Create event source info for Telegram-originated events
 */
function telegramSource(userId, alias) {
    return {
        source: "telegram",
        actor: { userId, alias },
    };
}
/**
 * Create event source info for Dashboard-originated events
 */
function dashboardSource(userId, alias) {
    return {
        source: "dashboard",
        actor: { userId, alias },
    };
}
/**
 * Create event source info for system-originated events
 */
function systemSource() {
    return {
        source: "system",
    };
}
/**
 * Get the current bot ID (for multi-bot setups)
 * Uses the bot token hash as a unique identifier
 */
function getBotId() {
    // For single-bot setups, we don't need a bot ID
    // In multi-bot setups, this would be set from the bot's configuration
    return undefined;
}
/**
 * Base function to emit an event
 */
async function emitEvent(type, data, sourceInfo) {
    if (!(0, eventBus_1.isEventBusInitialized)()) {
        logger_1.logger.debug("[EventEmitter] Event bus not initialized, skipping event:", { type });
        return;
    }
    const event = {
        id: (0, eventTypes_1.generateEventId)(),
        type,
        timestamp: Date.now(),
        source: sourceInfo.source,
        actor: sourceInfo.actor,
        botId: getBotId(),
        data,
    };
    try {
        await (0, eventBus_1.publishEvent)(event);
        logger_1.logger.debug("[EventEmitter] Event emitted:", {
            eventId: event.id,
            eventType: type,
            source: sourceInfo.source,
        });
    }
    catch (error) {
        logger_1.logger.error("[EventEmitter] Failed to emit event:", {
            eventType: type,
            error: error instanceof Error ? error.message : error,
        });
    }
}
// ============================================
// Approval Events
// ============================================
/**
 * Emit an approval created event
 */
async function emitApprovalCreated(approvalId, userId, userAlias, sourceInfo) {
    await emitEvent("approval:created", { approvalId, userId, userAlias }, sourceInfo);
}
/**
 * Emit an approval processed event (approved, rejected, blocked, deleted, or failed)
 */
async function emitApprovalProcessed(action, approvalId, userId, userAlias, moderatorAlias, sourceInfo, reason) {
    const eventType = action === "approved"
        ? "approval:approved"
        : action === "blocked"
            ? "approval:blocked"
            : action === "deleted"
                ? "approval:rejected"
                : action === "failed"
                    ? "approval:failed"
                    : "approval:rejected";
    await emitEvent(eventType, { approvalId, userId, userAlias, moderatorAlias, reason }, sourceInfo);
}
// ============================================
// Flag Events
// ============================================
/**
 * Emit a flag created event
 */
async function emitFlagCreated(flagId, flaggedUserId, flaggedAlias, reporterUserId, reporterAlias, reason, sourceInfo) {
    await emitEvent("flag:created", { flagId, flaggedUserId, flaggedAlias, reporterUserId, reporterAlias, reason }, sourceInfo);
}
/**
 * Emit a flag resolved event
 */
async function emitFlagResolved(flagId, resolution, moderatorAlias, sourceInfo) {
    await emitEvent("flag:resolved", { flagId, resolution, moderatorAlias }, sourceInfo);
}
/**
 * Emit a flag dismissed event
 */
async function emitFlagDismissed(flagId, moderatorAlias, sourceInfo) {
    await emitEvent("flag:dismissed", { flagId, moderatorAlias }, sourceInfo);
}
// ============================================
// User Moderation Events
// ============================================
/**
 * Emit a user banned event
 */
async function emitUserBanned(userId, userAlias, moderatorAlias, reason, sourceInfo) {
    await emitEvent("user:banned", { userId, userAlias, moderatorAlias, reason }, sourceInfo);
}
/**
 * Emit a user unbanned event
 */
async function emitUserUnbanned(userId, userAlias, moderatorAlias, sourceInfo) {
    await emitEvent("user:unbanned", { userId, userAlias, moderatorAlias }, sourceInfo);
}
/**
 * Emit a user warned event
 */
async function emitUserWarned(userId, userAlias, moderatorAlias, reason, warningCount, sourceInfo) {
    await emitEvent("user:warned", { userId, userAlias, moderatorAlias, reason, warningCount }, sourceInfo);
}
/**
 * Emit a user muted event
 */
async function emitUserMuted(userId, userAlias, moderatorAlias, reason, duration, sourceInfo) {
    await emitEvent("user:muted", { userId, userAlias, moderatorAlias, reason, duration }, sourceInfo);
}
/**
 * Emit a user kicked event
 */
async function emitUserKicked(userId, userAlias, moderatorAlias, reason, sourceInfo) {
    await emitEvent("user:kicked", { userId, userAlias, moderatorAlias, reason }, sourceInfo);
}
// ============================================
// Settings Events
// ============================================
/**
 * Emit a settings changed event
 */
async function emitSettingsChanged(setting, newValue, oldValue, changedBy, sourceInfo) {
    await emitEvent("settings:changed", { setting, newValue, oldValue, changedBy }, sourceInfo);
}
// ============================================
// User Events
// ============================================
/**
 * Emit a user created event
 */
async function emitUserCreated(userId, userAlias, telegramId, sourceInfo) {
    await emitEvent("user:created", { userId, userAlias, telegramId }, sourceInfo);
}
/**
 * Emit a user updated event
 */
async function emitUserUpdated(userId, userAlias, sourceInfo) {
    await emitEvent("user:updated", { userId, userAlias }, sourceInfo);
}
/**
 * Emit a user deleted event
 */
async function emitUserDeleted(userId, userAlias, sourceInfo) {
    await emitEvent("user:deleted", { userId, userAlias }, sourceInfo);
}
