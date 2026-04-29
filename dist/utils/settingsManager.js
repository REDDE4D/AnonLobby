"use strict";
/**
 * Settings Manager with in-memory cache
 * Provides fast access to bot settings with automatic refresh capability
 * Settings are loaded from database and cached for performance
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.settingsManager = void 0;
const settingsService_1 = require("../bot/services/settingsService");
const logger_1 = require("./logger");
const config_1 = require("./config");
const roleService_1 = require("../bot/services/roleService");
class SettingsManager {
    cache = new Map();
    lastRefresh = null;
    refreshInterval = null;
    isInitializing = false; // Guard against concurrent initialization
    /**
     * Initialize the settings cache by loading all settings from database
     * Protected against concurrent calls with isInitializing flag
     */
    async initialize() {
        // Prevent concurrent initialization
        if (this.isInitializing) {
            logger_1.logger.warn("[SettingsManager] Already initializing, skipping duplicate call");
            return;
        }
        // Check if already initialized
        if (this.cache.size > 0) {
            logger_1.logger.warn("[SettingsManager] Already initialized, skipping duplicate call");
            return;
        }
        this.isInitializing = true;
        try {
            await this.refresh();
            logger_1.logger.info("[SettingsManager] Initialized successfully");
        }
        catch (error) {
            logger_1.logger.error("[SettingsManager] Failed to initialize:", error);
            // Fall back to env vars if database fails
            logger_1.logger.warn("[SettingsManager] Falling back to environment variable defaults");
            this.loadDefaults();
        }
        finally {
            this.isInitializing = false;
        }
    }
    /**
     * Refresh settings cache from database
     * Maximum 1000 settings to prevent memory exhaustion from corrupted database
     */
    async refresh() {
        try {
            // Store old banned words for comparison
            const oldBannedWords = this.cache.get('alias_banned_words');
            const settings = await (0, settingsService_1.getAllSettings)();
            // Safety check: limit to 1000 settings to prevent memory exhaustion
            const MAX_SETTINGS = 1000;
            if (settings.length > MAX_SETTINGS) {
                logger_1.logger.error(`[SettingsManager] Database returned ${settings.length} settings (max ${MAX_SETTINGS}). This may indicate database corruption.`, {
                    settingsCount: settings.length,
                    maxAllowed: MAX_SETTINGS,
                });
                throw new Error(`Too many settings in database (${settings.length} > ${MAX_SETTINGS})`);
            }
            // Clear existing cache
            this.cache.clear();
            // Populate cache with parsed values (with safety limit)
            let parsedCount = 0;
            for (const setting of settings.slice(0, MAX_SETTINGS)) {
                this.cache.set(setting.key, (0, settingsService_1.parseSettingValue)(setting));
                parsedCount++;
            }
            // Clear alias validation pattern cache if banned words changed
            const newBannedWords = this.cache.get('alias_banned_words');
            if (JSON.stringify(oldBannedWords) !== JSON.stringify(newBannedWords)) {
                try {
                    const { clearBannedWordPatternsCache } = require('../bot/services/user/aliasManagement');
                    clearBannedWordPatternsCache();
                    logger_1.logger.info('[SettingsManager] Cleared banned word patterns cache due to settings change');
                }
                catch (error) {
                    logger_1.logger.warn('[SettingsManager] Failed to clear banned word patterns cache:', error);
                }
            }
            this.lastRefresh = new Date();
            logger_1.logger.info(`[SettingsManager] Refreshed ${parsedCount} settings from database`);
        }
        catch (error) {
            logger_1.logger.error("[SettingsManager] Failed to refresh settings:", error);
            throw error;
        }
    }
    /**
     * Start auto-refresh interval
     * Protected against multiple calls - clears existing interval first
     * @param intervalMs Refresh interval in milliseconds (default: 5 minutes)
     */
    startAutoRefresh(intervalMs = 5 * 60 * 1000) {
        // Prevent duplicate intervals by clearing existing one
        if (this.refreshInterval) {
            logger_1.logger.warn("[SettingsManager] Clearing old auto-refresh interval");
            clearInterval(this.refreshInterval);
            this.refreshInterval = null; // Ensure it's null before creating new one
        }
        this.refreshInterval = setInterval(async () => {
            try {
                await this.refresh();
            }
            catch (error) {
                logger_1.logger.error("[SettingsManager] Auto-refresh failed, using cached values:", error);
            }
        }, intervalMs);
        logger_1.logger.info(`[SettingsManager] Started auto-refresh every ${intervalMs / 1000}s`);
    }
    /**
     * Stop auto-refresh interval
     */
    stopAutoRefresh() {
        if (this.refreshInterval) {
            clearInterval(this.refreshInterval);
            this.refreshInterval = null;
            logger_1.logger.info("[SettingsManager] Stopped auto-refresh");
        }
    }
    /**
     * Load default values from environment variables
     * Used as fallback when database is unavailable
     */
    loadDefaults() {
        // Quotas
        this.cache.set("quota_enforcement_enabled", true);
        this.cache.set("weekly_media_requirement", 25);
        this.cache.set("initial_media_requirement", 5);
        this.cache.set("initial_media_window_minutes", 30);
        // Approval
        this.cache.set("approval_enabled", true);
        this.cache.set("approval_mode", "media");
        this.cache.set("approval_text_min_length", 50);
        this.cache.set("approval_text_max_length", 500);
        this.cache.set("approval_hybrid_require_both", true);
        this.cache.set("registration_open", true);
        this.cache.set("registration_allowed_ids", []);
        this.cache.set("max_lobby_size", 500);
        // Moderation
        this.cache.set("auto_ban_warning_threshold", 3);
        this.cache.set("auto_ban_duration_hours", 24);
        this.cache.set("mute_durations", ["5m", "2h", "1d", "1w", "permanent"]);
        // Relay
        this.cache.set("relay_batch_size", 200);
        this.cache.set("relay_batch_delay_ms", 0);
        this.cache.set("parallel_batches", 8);
        this.cache.set("max_media_group_size", 10);
        this.cache.set("duplicate_detection_enabled", true);
        this.cache.set("duplicate_detection_window_minutes", 30);
        this.cache.set("duplicate_detection_window_days", 7);
        this.cache.set("spam_detection_enabled", true);
        this.cache.set("spam_reject_threshold", 70);
        this.cache.set("spam_warn_threshold", 40);
        this.cache.set("max_repeated_chars", 15);
        this.cache.set("max_repeated_chars_percent", 0.6);
        this.cache.set("username_blocking_enabled", true);
        this.cache.set("protect_content", false);
        this.cache.set("protect_content_exempt_admins", true);
        this.cache.set("protect_content_exempt_mods", true);
        this.cache.set("protect_content_exempt_whitelisted", true);
        // Aliases
        this.cache.set("alias_min_length", 3);
        this.cache.set("alias_max_length", 24);
        this.cache.set("alias_change_cooldown_days", 7);
        this.cache.set("alias_banned_words", [
            "admin",
            "mod",
            "moderator",
            "system",
            "bot",
            "owner",
            "staff",
        ]);
        this.cache.set("alias_similarity_threshold", 3);
        // Rate limits
        this.cache.set("user_rate_limit_per_minute", 50);
        this.cache.set("members_list_page_size", 10);
        this.cache.set("flags_display_limit", 10);
        // Queue and auto-block rate limits
        this.cache.set("queue_job_limit_per_minute", 50);
        this.cache.set("user_rate_auto_block_violations", 3);
        this.cache.set("user_rate_auto_block_duration_hours", 1);
        // Command-specific rate limits
        this.cache.set("command_rate_flag_per_minute", 5);
        this.cache.set("command_rate_block_per_minute", 10);
        this.cache.set("command_rate_user_per_minute", 20);
        // Invite system
        this.cache.set("invite_only_enabled", false);
        this.cache.set("invite_link_expiry_hours", 168);
        this.cache.set("max_pending_invites", 3);
        this.cache.set("invite_strike_threshold", 3);
        // System
        this.cache.set("maintenance_mode", false);
        this.cache.set("cache_default_max_size", 50000);
        this.cache.set("cache_small_max_size", 10000);
        this.cache.set("log_level", config_1.config.nodeEnv === "development" ? "debug" : "info");
        logger_1.logger.info("[SettingsManager] Loaded default values");
    }
    /**
     * Get a setting value by key
     * Returns undefined if not found (caller should provide fallback)
     */
    get(key) {
        return this.cache.get(key);
    }
    /**
     * Get a setting value or fallback if not found
     */
    getOrDefault(key, defaultValue) {
        const value = this.cache.get(key);
        return value !== undefined ? value : defaultValue;
    }
    // ==================== Typed Getters for Common Settings ====================
    // These provide type-safe access to settings
    // Quota Settings
    getQuotaEnforcementEnabled() {
        return this.getOrDefault("quota_enforcement_enabled", true);
    }
    getWeeklyMediaRequirement() {
        return this.getOrDefault("weekly_media_requirement", 25);
    }
    getInitialMediaRequirement() {
        return this.getOrDefault("initial_media_requirement", 5);
    }
    getInitialMediaWindowMinutes() {
        return this.getOrDefault("initial_media_window_minutes", 30);
    }
    // Moderation Settings
    getAutoBanWarningThreshold() {
        return this.getOrDefault("auto_ban_warning_threshold", 3);
    }
    getAutoBanDurationHours() {
        return this.getOrDefault("auto_ban_duration_hours", 24);
    }
    getMuteDurations() {
        return this.getOrDefault("mute_durations", [
            "5m",
            "2h",
            "1d",
            "1w",
            "permanent",
        ]);
    }
    // Relay Settings
    getRelayBatchSize() {
        return this.getOrDefault("relay_batch_size", 200);
    }
    getRelayBatchDelayMs() {
        return this.getOrDefault("relay_batch_delay_ms", 0);
    }
    getParallelBatches() {
        return this.getOrDefault("parallel_batches", 8);
    }
    getMaxMediaGroupSize() {
        return this.getOrDefault("max_media_group_size", 10);
    }
    getDuplicateDetectionEnabled() {
        return this.getOrDefault("duplicate_detection_enabled", true);
    }
    getDuplicateDetectionWindowMinutes() {
        return this.getOrDefault("duplicate_detection_window_minutes", 30);
    }
    getDuplicateDetectionWindowDays() {
        return this.getOrDefault("duplicate_detection_window_days", 7);
    }
    getSpamDetectionEnabled() {
        return this.getOrDefault("spam_detection_enabled", true);
    }
    getSpamRejectThreshold() {
        return this.getOrDefault("spam_reject_threshold", 70);
    }
    getSpamWarnThreshold() {
        return this.getOrDefault("spam_warn_threshold", 40);
    }
    getMaxRepeatedChars() {
        return this.getOrDefault("max_repeated_chars", 15);
    }
    getMaxRepeatedCharsPercent() {
        return this.getOrDefault("max_repeated_chars_percent", 0.6);
    }
    getUsernameBlockingEnabled() {
        return this.getOrDefault("username_blocking_enabled", true);
    }
    // Content Protection Settings
    getProtectContent() {
        return this.getOrDefault("protect_content", false);
    }
    getProtectContentExemptAdmins() {
        return this.getOrDefault("protect_content_exempt_admins", true);
    }
    getProtectContentExemptMods() {
        return this.getOrDefault("protect_content_exempt_mods", true);
    }
    getProtectContentExemptWhitelisted() {
        return this.getOrDefault("protect_content_exempt_whitelisted", true);
    }
    /**
     * Determine if protect_content should be applied for a specific recipient.
     * Returns true if the message should be protected (non-forwardable).
     *
     * Supports both the new role_id-based lookup (preferred) and the legacy
     * role string for backward compatibility during the transition period.
     *
     * @param recipientRole - Legacy role string ('admin', 'mod', 'user')
     * @param recipientWhitelisted - Whether the recipient is whitelisted
     * @param roleId - The recipient's role_id (FK to roles table). When provided,
     *                 the role's protect_content_exempt flag takes precedence.
     */
    shouldProtectContent(recipientRole, recipientWhitelisted, roleId) {
        if (!this.getProtectContent())
            return false;
        // New path: use role_id to check protect_content_exempt on the Role object
        if (roleId !== undefined) {
            const role = roleService_1.roleCache.getById(roleId);
            if (role?.protect_content_exempt) {
                // For system roles (admin/mod), also verify the corresponding global
                // exemption setting is enabled. This allows admins to disable exemptions
                // for entire role classes via bot settings, overriding the role-level flag.
                if (role.is_system && role.name === 'admin' && !this.getProtectContentExemptAdmins()) {
                    // Admin exemption disabled globally - don't exempt
                }
                else if (role.is_system && role.name === 'mod' && !this.getProtectContentExemptMods()) {
                    // Mod exemption disabled globally - don't exempt
                }
                else {
                    return false; // Exempt
                }
            }
        }
        else {
            // Legacy path: fall back to role string when role_id is not provided
            if (recipientRole === "admin" && this.getProtectContentExemptAdmins())
                return false;
            if (recipientRole === "mod" && this.getProtectContentExemptMods())
                return false;
        }
        if (recipientWhitelisted && this.getProtectContentExemptWhitelisted())
            return false;
        return true;
    }
    // Alias Settings
    getAliasMinLength() {
        return this.getOrDefault("alias_min_length", 3);
    }
    getAliasMaxLength() {
        return this.getOrDefault("alias_max_length", 24);
    }
    getAliasChangeCooldownDays() {
        return this.getOrDefault("alias_change_cooldown_days", 7);
    }
    getAliasBannedWords() {
        return this.getOrDefault("alias_banned_words", [
            "admin",
            "mod",
            "moderator",
            "system",
            "bot",
            "owner",
            "staff",
        ]);
    }
    getAliasSimilarityThreshold() {
        return this.getOrDefault("alias_similarity_threshold", 3);
    }
    // Rate Limit Settings
    getUserRateLimitPerMinute() {
        return this.getOrDefault("user_rate_limit_per_minute", 50);
    }
    getMembersListPageSize() {
        return this.getOrDefault("members_list_page_size", 10);
    }
    getFlagsDisplayLimit() {
        return this.getOrDefault("flags_display_limit", 10);
    }
    // Queue and Auto-Block Rate Limit Settings
    getQueueJobLimitPerMinute() {
        return this.getOrDefault("queue_job_limit_per_minute", 50);
    }
    getUserRateAutoBlockViolations() {
        return this.getOrDefault("user_rate_auto_block_violations", 3);
    }
    getUserRateAutoBlockDurationHours() {
        return this.getOrDefault("user_rate_auto_block_duration_hours", 1);
    }
    // Command-Specific Rate Limit Settings
    getCommandRateFlagPerMinute() {
        return this.getOrDefault("command_rate_flag_per_minute", 5);
    }
    getCommandRateBlockPerMinute() {
        return this.getOrDefault("command_rate_block_per_minute", 10);
    }
    getCommandRateUserPerMinute() {
        return this.getOrDefault("command_rate_user_per_minute", 20);
    }
    // System Settings
    getMaintenanceMode() {
        return this.getOrDefault("maintenance_mode", false);
    }
    getCacheDefaultMaxSize() {
        return this.getOrDefault("cache_default_max_size", 50000);
    }
    getCacheSmallMaxSize() {
        return this.getOrDefault("cache_small_max_size", 10000);
    }
    getLogLevel() {
        return this.getOrDefault("log_level", config_1.config.nodeEnv === "development" ? "debug" : "info");
    }
    getMessagesRestricted() {
        return this.getOrDefault("messages_restricted", false);
    }
    getMediaRestricted() {
        return this.getOrDefault("media_restricted", false);
    }
    getStickersRestricted() {
        return this.getOrDefault("stickers_restricted", false);
    }
    getGifsRestricted() {
        return this.getOrDefault("gifs_restricted", false);
    }
    getPhotosRestricted() {
        return this.getOrDefault("photos_restricted", false);
    }
    getVideosRestricted() {
        return this.getOrDefault("videos_restricted", false);
    }
    getAudioRestricted() {
        return this.getOrDefault("audio_restricted", false);
    }
    getVoiceRestricted() {
        return this.getOrDefault("voice_restricted", false);
    }
    getVideoNotesRestricted() {
        return this.getOrDefault("video_notes_restricted", false);
    }
    getDocumentsRestricted() {
        return this.getOrDefault("documents_restricted", false);
    }
    /**
     * Check if a specific media type is restricted.
     * Master switch (media_restricted) overrides all individual toggles.
     * Text messages are handled separately (messages_restricted) and not covered here.
     */
    isMediaTypeRestricted(messageType) {
        // Text is handled by messages_restricted, not here
        if (messageType === "text")
            return false;
        // Master switch overrides everything
        if (this.getMediaRestricted())
            return true;
        // Check individual type toggles
        switch (messageType) {
            case "photo": return this.getPhotosRestricted();
            case "video": return this.getVideosRestricted();
            case "audio": return this.getAudioRestricted();
            case "voice": return this.getVoiceRestricted();
            case "video_note": return this.getVideoNotesRestricted();
            case "document": return this.getDocumentsRestricted();
            case "sticker": return this.getStickersRestricted();
            case "animation": return this.getGifsRestricted();
            default: return false;
        }
    }
    // Rating Settings
    getMediaRatingsEnabled() {
        return this.getOrDefault("media_ratings_enabled", false);
    }
    // Maintenance Mode Settings
    getMaintenanceReason() {
        return this.getOrDefault("maintenance_reason", "System maintenance");
    }
    getMaintenanceEndTime() {
        const value = this.get("maintenance_end_time");
        if (!value || value === "null" || value === null) {
            return null;
        }
        const date = new Date(value);
        return isNaN(date.getTime()) ? null : date;
    }
    getMaintenanceMessageIds() {
        return this.getOrDefault("maintenance_message_ids", []);
    }
    getRatingLikeReputationPoints() {
        return this.getOrDefault("rating_like_reputation_points", 1);
    }
    getRatingDislikeReputationPoints() {
        return this.getOrDefault("rating_dislike_reputation_points", -1);
    }
    getDeletedMessageImageFileId() {
        return this.getOrDefault("deleted_message_image_file_id", null);
    }
    // Dashboard Connection Settings
    getDashboardUrl() {
        const value = this.get("dashboard_url");
        return value === "null" || value === null ? null : value;
    }
    getDashboardApiKey() {
        const value = this.get("dashboard_api_key");
        return value === "null" || value === null ? null : value;
    }
    getDashboardBotId() {
        const value = this.get("dashboard_bot_id");
        return value === "null" || value === null ? null : value;
    }
    /**
     * Check if the bot is connected to a dashboard
     */
    isDashboardConnected() {
        return this.getDashboardUrl() !== null && this.getDashboardApiKey() !== null;
    }
    // Approval Settings
    getApprovalEnabled() {
        return this.getOrDefault("approval_enabled", true);
    }
    getApprovalMode() {
        const value = this.get("approval_mode");
        const validModes = ["media", "text", "instant", "hybrid"];
        if (value && !validModes.includes(value)) {
            logger_1.logger.warn(`Invalid approval_mode in cache: '${value}', using default 'media'`);
            return "media";
        }
        return (value ?? "media");
    }
    getApprovalTextMinLength() {
        return this.getOrDefault("approval_text_min_length", 50);
    }
    getApprovalTextMaxLength() {
        return this.getOrDefault("approval_text_max_length", 500);
    }
    getApprovalHybridRequireBoth() {
        return this.getOrDefault("approval_hybrid_require_both", true);
    }
    getRegistrationOpen() {
        return this.getOrDefault("registration_open", true);
    }
    getRegistrationAllowedIds() {
        return this.getOrDefault("registration_allowed_ids", []);
    }
    getMaxLobbySize() {
        return this.getOrDefault("max_lobby_size", 500);
    }
    /**
     * Check if a Telegram ID is allowed to register when registration is closed
     */
    isRegistrationAllowed(telegramId) {
        if (this.getRegistrationOpen()) {
            return true;
        }
        const allowedIds = this.getRegistrationAllowedIds();
        // Convert to Number for comparison - telegram_id may come from database as string (BIGINT)
        const numericId = Number(telegramId);
        return allowedIds.includes(numericId);
    }
    /**
     * Get complete approval configuration as a single object
     * Convenience method for services that need all approval settings
     */
    getApprovalConfiguration() {
        return {
            enabled: this.getApprovalEnabled(),
            mode: this.getApprovalMode(),
            mediaRequirement: this.getInitialMediaRequirement(),
            mediaWindowMinutes: this.getInitialMediaWindowMinutes(),
            textMinLength: this.getApprovalTextMinLength(),
            textMaxLength: this.getApprovalTextMaxLength(),
            hybridRequireBoth: this.getApprovalHybridRequireBoth(),
        };
    }
    // ==================== Cooldown Settings ====================
    /**
     * Get cooldown minutes for quota failure rejoins
     * Default: 10080 (7 days)
     */
    getQuotaFailureCooldownMinutes() {
        return this.getOrDefault("quota_failure_cooldown_minutes", 10080);
    }
    /**
     * Get cooldown minutes for rejection rejoins
     * Default: 0 (can reapply immediately after acknowledgment)
     */
    getRejectionCooldownMinutes() {
        return this.getOrDefault("rejection_cooldown_minutes", 0);
    }
    // ==================== Invite System Settings ====================
    /**
     * Whether invite-only mode is enabled
     * When enabled, new users must have a valid invite link to join
     */
    getInviteOnlyEnabled() {
        return this.getOrDefault("invite_only_enabled", false);
    }
    /**
     * Number of hours before an approved invite link expires
     * Default: 168 (7 days)
     */
    getInviteLinkExpiryHours() {
        return this.getOrDefault("invite_link_expiry_hours", 168);
    }
    /**
     * Maximum number of pending/approved (unused) invitations a user can have
     * Default: 3
     */
    getMaxPendingInvites() {
        return this.getOrDefault("max_pending_invites", 3);
    }
    /**
     * Number of strikes before a user permanently loses invite privileges
     * Default: 3
     */
    getInviteStrikeThreshold() {
        return this.getOrDefault("invite_strike_threshold", 3);
    }
    // ==================== Topics Settings ====================
    /**
     * Whether native Telegram forum topics are enabled in bot private chats
     */
    getTopicsEnabled() {
        return this.getOrDefault("topics_enabled", false);
    }
    /**
     * Where to route approval notifications: admin_group, private_topics, both, or none
     */
    getTopicsApprovalRouting() {
        return this.getOrDefault("topics_approval_routing", "admin_group");
    }
    /**
     * Where to route flag notifications: admin_group, private_topics, both, or none
     */
    getTopicsFlagRouting() {
        return this.getOrDefault("topics_flag_routing", "admin_group");
    }
    /**
     * Where to route audit log entries: admin_group, private_topics, both, or none
     */
    getTopicsAuditRouting() {
        return this.getOrDefault("topics_audit_routing", "admin_group");
    }
    /**
     * Where to route bot log entries: admin_group, private_topics, both, or none
     */
    getTopicsBotlogRouting() {
        return this.getOrDefault("topics_botlog_routing", "admin_group");
    }
    /**
     * Default lobby topic ID for initial media relay.
     * When set, newly approved users' initial media is relayed to this topic.
     * When null, auto-detects the first non-admin, non-closed topic.
     */
    getDefaultRelayTopicId() {
        const value = this.getOrDefault("default_relay_topic_id", null);
        return value && typeof value === "number" ? value : null;
    }
    // ==================== Debug/Admin Methods ====================
    /**
     * Get all cached settings (for admin display)
     */
    getAllCached() {
        return new Map(this.cache);
    }
    /**
     * Get cache statistics
     */
    getStats() {
        return {
            cachedSettings: this.cache.size,
            lastRefresh: this.lastRefresh,
            isAutoRefreshing: this.refreshInterval !== null,
        };
    }
}
// Export singleton instance
exports.settingsManager = new SettingsManager();
// Export class for testing
exports.default = exports.settingsManager;
