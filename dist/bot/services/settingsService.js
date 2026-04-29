"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSetting = getSetting;
exports.getSettingsByCategory = getSettingsByCategory;
exports.getAllSettings = getAllSettings;
exports.updateSetting = updateSetting;
exports.updateMultipleSettings = updateMultipleSettings;
exports.resetSetting = resetSetting;
exports.getSettingsGroupedByCategory = getSettingsGroupedByCategory;
exports.parseSettingValue = parseSettingValue;
exports.formatSettingValueForDisplay = formatSettingValueForDisplay;
const db_1 = require("../../db");
const logger_1 = require("../../utils/logger");
const auditLog_1 = require("../../utils/auditLog");
const settingsSchemas_1 = require("./settingsSchemas");
/**
 * Get a single setting by key
 */
async function getSetting(key) {
    return (0, db_1.queryOne)("SELECT * FROM bot_settings WHERE key = $1", [
        key,
    ]);
}
/**
 * Get all settings in a category
 */
async function getSettingsByCategory(category) {
    return (0, db_1.queryMany)("SELECT * FROM bot_settings WHERE category = $1 ORDER BY key ASC", [category]);
}
/**
 * Get all settings
 */
async function getAllSettings() {
    return (0, db_1.queryMany)("SELECT * FROM bot_settings ORDER BY category, key ASC");
}
/**
 * Update a setting value
 * @param key - Setting key
 * @param value - New value (will be converted to JSONB)
 * @param adminTelegramId - Telegram ID of admin making the change
 * @returns Updated setting
 */
async function updateSetting(key, value, adminTelegramId) {
    // Get the setting first to validate constraints
    const setting = await getSetting(key);
    if (!setting) {
        throw new Error(`Setting '${key}' not found`);
    }
    // Validate numeric constraints
    if (setting.type === "number") {
        const numValue = parseFloat(value);
        if (isNaN(numValue)) {
            throw new Error(`Value must be a number for setting '${key}'`);
        }
        if (setting.min_value !== null && numValue < setting.min_value) {
            throw new Error(`Value must be at least ${setting.min_value} for setting '${key}'`);
        }
        if (setting.max_value !== null && numValue > setting.max_value) {
            throw new Error(`Value must be at most ${setting.max_value} for setting '${key}'`);
        }
    }
    // Validate boolean type
    if (setting.type === "boolean") {
        if (typeof value !== "boolean" && value !== "true" && value !== "false") {
            throw new Error(`Value must be true or false for setting '${key}'`);
        }
    }
    // Validate log_level setting
    if (key === "log_level") {
        const validLevels = ["error", "warn", "info", "debug"];
        if (!validLevels.includes(value)) {
            throw new Error(`Invalid log level '${value}'. Valid levels: ${validLevels.join(", ")}`);
        }
    }
    // Validate approval_mode setting
    if (key === "approval_mode") {
        const validModes = ["media", "text", "instant", "hybrid"];
        if (!validModes.includes(value)) {
            throw new Error(`Invalid approval mode '${value}'. Valid modes: ${validModes.join(", ")}`);
        }
    }
    // Convert value to JSONB-compatible format
    let jsonbValue;
    if (setting.type === "json") {
        // For JSON type, validate it's valid JSON and matches schema
        try {
            let parsedValue;
            if (typeof value === "string") {
                parsedValue = JSON.parse(value);
                jsonbValue = value;
            }
            else {
                parsedValue = value;
                jsonbValue = JSON.stringify(value);
            }
            // Validate against schema (throws error with descriptive message if invalid)
            (0, settingsSchemas_1.validateJsonSetting)(key, parsedValue);
        }
        catch (error) {
            if (error instanceof Error) {
                throw new Error(`Invalid value for setting '${key}': ${error.message}`);
            }
            throw new Error(`Invalid JSON value for setting '${key}'`);
        }
    }
    else {
        // For other types, wrap in quotes for JSONB
        jsonbValue = JSON.stringify(value);
    }
    const updated = await (0, db_1.queryOne)(`UPDATE bot_settings
     SET value = $1::jsonb, updated_by = $2
     WHERE key = $3
     RETURNING *`, [jsonbValue, adminTelegramId, key]);
    if (!updated) {
        throw new Error(`Failed to update setting '${key}'`);
    }
    logger_1.logger.info(`Setting '${key}' updated to ${jsonbValue} by ${adminTelegramId}`);
    // Refresh the in-memory settings cache immediately so the new value
    // takes effect without waiting for the next auto-refresh cycle
    // (dynamic import to avoid circular dependency with settingsManager)
    try {
        const { settingsManager } = await Promise.resolve().then(() => __importStar(require("../../utils/settingsManager")));
        await settingsManager.refresh();
    }
    catch (refreshErr) {
        logger_1.logger.warn("[SETTINGS] Failed to refresh settingsManager cache after update", {
            error: refreshErr.message,
        });
    }
    // Apply log level changes immediately
    if (key === "log_level") {
        const { setLogLevel } = await Promise.resolve().then(() => __importStar(require("../../utils/logger")));
        setLogLevel(value);
    }
    // Log audit event for duplicate detection toggle
    if (key === "duplicate_detection_enabled") {
        const isEnabled = parseSettingValue(updated) === true;
        if (!isEnabled) {
            await (0, auditLog_1.auditSystemEvent)("Duplicate Media Detection Disabled", `Admin has disabled duplicate media detection. Users can now send the same media multiple times.`);
        }
        else {
            await (0, auditLog_1.auditSystemEvent)("Duplicate Media Detection Enabled", `Admin has enabled duplicate media detection.`);
        }
    }
    // Log audit event for spam detection toggle
    if (key === "spam_detection_enabled") {
        const isEnabled = parseSettingValue(updated) === true;
        const action = isEnabled ? "enabled" : "disabled";
        await (0, auditLog_1.auditSystemEvent)(`🛡️ Spam detection ${action}`, `An admin has ${action} spam detection for user messages.`);
    }
    // Log audit event for invite-only mode toggle
    if (key === "invite_only_enabled") {
        const isEnabled = parseSettingValue(updated) === true;
        await (0, auditLog_1.auditSystemEvent)(`🔒 Invite-Only Mode ${isEnabled ? "Enabled" : "Disabled"}`, isEnabled
            ? "New users now require an invite link from an existing member to join."
            : "New users can join without an invite link.");
    }
    // Log audit event for approval mode changes
    if (key === "approval_mode") {
        const modeLabels = {
            media: "📸 Media Submission",
            text: "✍️ Text Introduction",
            instant: "⚡ Instant Approval",
            hybrid: "🔀 Hybrid (Media + Text)",
        };
        const modeLabel = modeLabels[value] || value;
        await (0, auditLog_1.auditSystemEvent)("✅ Approval Mode Changed", `Approval mode has been changed to: ${modeLabel}`);
    }
    // Handle retroactive cooldown updates for removal settings
    if (key === "quota_failure_cooldown_minutes") {
        const { updateCooldownsByReason } = await Promise.resolve().then(() => __importStar(require("./removalService")));
        const newCooldown = parseSettingValue(updated);
        const updatedCount = await updateCooldownsByReason(["quota_weekly", "quota_initial"], newCooldown);
        if (updatedCount > 0) {
            await (0, auditLog_1.auditSystemEvent)("⏱️ Quota Cooldown Updated Retroactively", `Updated cooldown for ${updatedCount} existing quota failure removal${updatedCount !== 1 ? "s" : ""} to ${newCooldown === 0 ? "no cooldown" : `${newCooldown} minutes`}.`);
        }
    }
    if (key === "rejection_cooldown_minutes") {
        const { updateCooldownsByReason } = await Promise.resolve().then(() => __importStar(require("./removalService")));
        const newCooldown = parseSettingValue(updated);
        const updatedCount = await updateCooldownsByReason(["rejected"], newCooldown);
        if (updatedCount > 0) {
            await (0, auditLog_1.auditSystemEvent)("⏱️ Rejection Cooldown Updated Retroactively", `Updated cooldown for ${updatedCount} existing rejection${updatedCount !== 1 ? "s" : ""} to ${newCooldown === 0 ? "no cooldown" : `${newCooldown} minutes`}.`);
        }
    }
    // When topics_enabled is toggled ON, seed notification topics and queue a full sync
    if (key === "topics_enabled") {
        const isEnabled = parseSettingValue(updated) === true;
        if (isEnabled) {
            try {
                // Auto-create standard notification topics (Flags, Approvals, Audit Log)
                const { seedNotificationTopics } = await Promise.resolve().then(() => __importStar(require("./topicService")));
                const seeded = await seedNotificationTopics();
                if (seeded.length > 0) {
                    logger_1.logger.info(`[SETTINGS] Auto-seeded ${seeded.length} notification topics: ${seeded.map(t => t.name).join(", ")}`);
                }
                const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
                await enqueueAdminOpsJob({
                    adminUserId: 0, // System-initiated
                    adminChatId: 0,
                    adminAlias: "System",
                    operation: "syncTopics",
                    createdAt: Date.now(),
                });
                await (0, auditLog_1.auditSystemEvent)("📂 Topics Enabled", `Queued full topic sync for all users.${seeded.length > 0 ? ` Auto-created topics: ${seeded.map(t => t.name).join(", ")}` : ""}`);
            }
            catch (topicError) {
                logger_1.logger.error("Failed to queue topic sync after topics_enabled toggle", {
                    error: topicError,
                });
            }
        }
        else {
            await (0, auditLog_1.auditSystemEvent)("📂 Topics Disabled", "Relay will no longer use topic-scoped message threads.");
        }
    }
    return updated;
}
/**
 * Batch update multiple settings (for admin menu mass updates)
 */
async function updateMultipleSettings(updates, adminTelegramId) {
    const results = [];
    for (const update of updates) {
        try {
            const result = await updateSetting(update.key, update.value, adminTelegramId);
            results.push(result);
        }
        catch (error) {
            logger_1.logger.error(`Failed to update setting ${update.key}:`, error);
            throw error; // Re-throw to rollback transaction if in one
        }
    }
    return results;
}
/**
 * Reset a setting to its default value
 * This requires the default to be defined in the migration seed data
 */
async function resetSetting() {
    // Get original value from migration (this is a simplified version)
    // In a real implementation, you might store defaults separately
    throw new Error("Reset not implemented - manually set to default value");
}
/**
 * Get settings grouped by category for admin menu display
 */
async function getSettingsGroupedByCategory() {
    const allSettings = await getAllSettings();
    const grouped = {};
    for (const setting of allSettings) {
        if (!grouped[setting.category]) {
            grouped[setting.category] = [];
        }
        grouped[setting.category].push(setting);
    }
    return grouped;
}
/**
 * Parse a setting value based on its type
 * JSONB values come back as objects, need to extract the actual value
 */
function parseSettingValue(setting) {
    if (setting.type === "number") {
        return parseFloat(setting.value);
    }
    else if (setting.type === "boolean") {
        return setting.value === true || setting.value === "true";
    }
    else if (setting.type === "json") {
        // For JSON type, the value is already parsed
        return setting.value;
    }
    else {
        // String type
        return String(setting.value);
    }
}
/**
 * Format setting value for display in admin menu
 */
function formatSettingValueForDisplay(setting) {
    const value = parseSettingValue(setting);
    if (setting.type === "json") {
        return JSON.stringify(value, null, 2);
    }
    else if (setting.type === "boolean") {
        return value ? "✅ Enabled" : "❌ Disabled";
    }
    else {
        return String(value);
    }
}
