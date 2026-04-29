"use strict";
/**
 * Admin Group Send Guards
 *
 * Utility functions that null-check config.adminGroupChatId
 * before sending messages. Used across the codebase to support topics-only mode
 * where admin group chat ID is optional.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendToAdminGroup = sendToAdminGroup;
exports.deleteFromAdminGroup = deleteFromAdminGroup;
exports.isAdminGroupConfigured = isAdminGroupConfigured;
exports.getAdminGroupChatIdNum = getAdminGroupChatIdNum;
const config_1 = require("./config");
const federationService_1 = require("../bot/services/federationService");
/**
 * Send a message to the admin group, if configured.
 * Returns the sent message, or null if no admin group is configured.
 */
async function sendToAdminGroup(api, message, options) {
    // Use federation's shared admin group if the bot doesn't have its own
    const federation = (0, federationService_1.getCachedFederationInfo)();
    const chatId = config_1.config.adminGroupChatId
        || (federation?.settings.sharedAdminGroup ? federation.adminGroupChatId : null);
    if (!chatId)
        return null;
    // Prefix with lobby name when in a federation with shared admin group
    const prefixedMessage = federation?.settings.sharedAdminGroup
        ? `[${config_1.config.lobbyName}] ${message}`
        : message;
    return api.sendMessage(chatId, prefixedMessage, options);
}
/**
 * Delete a message from the admin group, if configured.
 * Returns true if deleted, false if admin group is not configured.
 */
async function deleteFromAdminGroup(api, messageId) {
    const chatId = getAdminGroupChatId();
    if (!chatId)
        return false;
    await api.deleteMessage(chatId, messageId);
    return true;
}
/**
 * Check if admin group is configured (own or federation shared).
 */
function isAdminGroupConfigured() {
    return !!getAdminGroupChatId();
}
/**
 * Get admin group chat ID as a number, or null if not configured.
 */
function getAdminGroupChatIdNum() {
    const chatId = getAdminGroupChatId();
    if (!chatId)
        return null;
    return parseInt(chatId, 10);
}
/**
 * Get the effective admin group chat ID — own config or federation shared.
 */
function getAdminGroupChatId() {
    if (config_1.config.adminGroupChatId)
        return config_1.config.adminGroupChatId;
    const federation = (0, federationService_1.getCachedFederationInfo)();
    if (federation?.settings.sharedAdminGroup && federation.adminGroupChatId) {
        return federation.adminGroupChatId;
    }
    return null;
}
