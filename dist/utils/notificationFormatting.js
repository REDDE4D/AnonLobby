"use strict";
/**
 * Unified Notification Formatting Utilities
 *
 * This module provides consistent formatting functions for all lobby notifications.
 * See NOTIFICATION_STYLE_GUIDE.md for complete specification.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.FieldEmojis = exports.ActionEmojis = exports.NotificationTypes = void 0;
exports.formatTimestamp = formatTimestamp;
exports.createSeparator = createSeparator;
exports.formatNotificationHeader = formatNotificationHeader;
exports.formatModerator = formatModerator;
exports.formatUserRef = formatUserRef;
exports.formatFooter = formatFooter;
exports.formatField = formatField;
const telegram_1 = require("./telegram");
const rankService_1 = require("../bot/services/rankService");
/**
 * Format timestamp in ISO format with UTC timezone
 * @param date - Date object or ISO string
 * @returns Formatted timestamp: "YYYY-MM-DD HH:MM:SS UTC"
 */
function formatTimestamp(date) {
    const d = typeof date === "string" ? new Date(date) : date;
    return d.toISOString().replace("T", " ").substring(0, 19) + " UTC";
}
/**
 * Create standard separator line
 * @returns Box-drawing separator (24 characters)
 */
function createSeparator() {
    return "━━━━━━━━━━━━━━━━━━━━━━";
}
/**
 * Format notification header with emoji, title, and separators
 * @param emoji - Primary emoji for notification type
 * @param title - Title text (will be bolded)
 * @returns Formatted header block
 */
function formatNotificationHeader(emoji, title) {
    return `${createSeparator()}\n${emoji} <b>${title}</b>\n${createSeparator()}`;
}
/**
 * Format moderator display with rank emoji and alias
 * @param alias - Moderator's alias
 * @param reputation - Moderator's reputation points
 * @returns Formatted moderator: "RANK_EMOJI ALIAS"
 */
function formatModerator(alias, reputation) {
    const rankEmoji = (0, rankService_1.getRankEmoji)(reputation);
    return `${rankEmoji} ${(0, telegram_1.escapeHtml)(alias)}`;
}
/**
 * Format user reference with optional code tag
 * @param alias - User's alias
 * @param includeCode - Whether to wrap in <code> tag (default: true)
 * @returns Formatted user reference
 */
function formatUserRef(alias, includeCode = true) {
    const escaped = (0, telegram_1.escapeHtml)(alias);
    return includeCode ? `<code>${escaped}</code>` : escaped;
}
/**
 * Format footer text with emoji and italic styling
 * @param emoji - Leading emoji for context
 * @param text - Footer text
 * @returns Formatted footer line
 */
function formatFooter(emoji, text) {
    return `<i>${emoji} ${text}</i>`;
}
/**
 * Format a labeled field line
 * @param emoji - Field emoji indicator
 * @param label - Field label
 * @param value - Field value (will be HTML-escaped)
 * @param valueFormat - Optional formatting: 'code', 'italic', or 'plain' (default: 'plain')
 * @returns Formatted field line
 */
function formatField(emoji, label, value, valueFormat = "plain") {
    let formattedValue;
    switch (valueFormat) {
        case "code":
            formattedValue = `<code>${(0, telegram_1.escapeHtml)(value)}</code>`;
            break;
        case "italic":
            formattedValue = `<i>${(0, telegram_1.escapeHtml)(value)}</i>`;
            break;
        default:
            formattedValue = (0, telegram_1.escapeHtml)(value);
    }
    return `${emoji} <b>${label}:</b> ${formattedValue}`;
}
/**
 * Notification Types - Standard emoji and titles
 */
exports.NotificationTypes = {
    MODERATION_ACTION: {
        emoji: "⚖️",
        title: "MODERATION ACTION",
    },
    ANNOUNCEMENT: {
        emoji: "🔔",
        title: "ANNOUNCEMENT",
    },
    FLAG: {
        emoji: "🚩",
        title: "CONTENT FLAGGED",
    },
    APPROVAL_REQUEST: {
        emoji: "🔔",
        title: "NEW APPROVAL REQUEST",
    },
    WARNING: {
        emoji: "⚠️",
        title: "WARNING RECEIVED",
    },
    BAN: {
        emoji: "🚫",
        title: "YOU HAVE BEEN BANNED",
    },
    KICK: {
        emoji: "👢",
        title: "YOU HAVE BEEN KICKED",
    },
    MUTE: {
        emoji: "🔇",
        title: "YOU HAVE BEEN MUTED",
    },
    UNMUTE: {
        emoji: "🔊",
        title: "YOU HAVE BEEN UNMUTED",
    },
    WELCOME: {
        emoji: "✅",
        title: "WELCOME TO THE LOBBY!",
    },
};
/**
 * Action Types - Emoji indicators for moderation actions
 */
exports.ActionEmojis = {
    warning: "⚠️",
    ban: "🚫",
    kick: "👢",
    mute: "🔇",
    unmute: "🔊",
};
/**
 * Field Emojis - Standard indicators for common fields
 */
exports.FieldEmojis = {
    user: "👤",
    moderator: "👮",
    announcement_from: "📣",
    message_details: "📄",
    statistics: "📊",
    alias: "✍️",
    timestamp: "🕐",
    help: "📖",
    review: "👁️",
    pinned: "📌",
    reason: "📝",
    duration: "⏱️",
    warnings: "⚠️",
};
