/**
 * Settings Manager with in-memory cache
 * Provides fast access to bot settings with automatic refresh capability
 * Settings are loaded from database and cached for performance
 */

import {
  getAllSettings,
  parseSettingValue,
} from "../bot/services/settingsService";
import { logger } from "./logger";
import { config } from "./config";

class SettingsManager {
  private cache: Map<string, any> = new Map();
  private lastRefresh: Date | null = null;
  private refreshInterval: NodeJS.Timeout | null = null;
  private isInitializing: boolean = false; // Guard against concurrent initialization

  /**
   * Initialize the settings cache by loading all settings from database
   * Protected against concurrent calls with isInitializing flag
   */
  async initialize(): Promise<void> {
    // Prevent concurrent initialization
    if (this.isInitializing) {
      logger.warn("[SettingsManager] Already initializing, skipping duplicate call");
      return;
    }

    // Check if already initialized
    if (this.cache.size > 0) {
      logger.warn("[SettingsManager] Already initialized, skipping duplicate call");
      return;
    }

    this.isInitializing = true;

    try {
      await this.refresh();
      logger.info("[SettingsManager] Initialized successfully");
    } catch (error) {
      logger.error("[SettingsManager] Failed to initialize:", error);
      // Fall back to env vars if database fails
      logger.warn(
        "[SettingsManager] Falling back to environment variable defaults"
      );
      this.loadDefaults();
    } finally {
      this.isInitializing = false;
    }
  }

  /**
   * Refresh settings cache from database
   * Maximum 1000 settings to prevent memory exhaustion from corrupted database
   */
  async refresh(): Promise<void> {
    try {
      // Store old banned words for comparison
      const oldBannedWords = this.cache.get('alias_banned_words');

      const settings = await getAllSettings();

      // Safety check: limit to 1000 settings to prevent memory exhaustion
      const MAX_SETTINGS = 1000;
      if (settings.length > MAX_SETTINGS) {
        logger.error(
          `[SettingsManager] Database returned ${settings.length} settings (max ${MAX_SETTINGS}). This may indicate database corruption.`,
          {
            settingsCount: settings.length,
            maxAllowed: MAX_SETTINGS,
          }
        );
        throw new Error(
          `Too many settings in database (${settings.length} > ${MAX_SETTINGS})`
        );
      }

      // Clear existing cache
      this.cache.clear();

      // Populate cache with parsed values (with safety limit)
      let parsedCount = 0;
      for (const setting of settings.slice(0, MAX_SETTINGS)) {
        this.cache.set(setting.key, parseSettingValue(setting));
        parsedCount++;
      }

      // Clear alias validation pattern cache if banned words changed
      const newBannedWords = this.cache.get('alias_banned_words');
      if (JSON.stringify(oldBannedWords) !== JSON.stringify(newBannedWords)) {
        try {
          const { clearBannedWordPatternsCache } = require('../bot/services/user/aliasManagement');
          clearBannedWordPatternsCache();
          logger.info('[SettingsManager] Cleared banned word patterns cache due to settings change');
        } catch (error) {
          logger.warn('[SettingsManager] Failed to clear banned word patterns cache:', error);
        }
      }

      this.lastRefresh = new Date();
      logger.info(
        `[SettingsManager] Refreshed ${parsedCount} settings from database`
      );
    } catch (error) {
      logger.error("[SettingsManager] Failed to refresh settings:", error);
      throw error;
    }
  }

  /**
   * Start auto-refresh interval
   * Protected against multiple calls - clears existing interval first
   * @param intervalMs Refresh interval in milliseconds (default: 5 minutes)
   */
  startAutoRefresh(intervalMs: number = 5 * 60 * 1000): void {
    // Prevent duplicate intervals by clearing existing one
    if (this.refreshInterval) {
      logger.warn("[SettingsManager] Clearing old auto-refresh interval");
      clearInterval(this.refreshInterval);
      this.refreshInterval = null; // Ensure it's null before creating new one
    }

    this.refreshInterval = setInterval(async () => {
      try {
        await this.refresh();
      } catch (error) {
        logger.error(
          "[SettingsManager] Auto-refresh failed, using cached values:",
          error
        );
      }
    }, intervalMs);

    logger.info(
      `[SettingsManager] Started auto-refresh every ${intervalMs / 1000}s`
    );
  }

  /**
   * Stop auto-refresh interval
   */
  stopAutoRefresh(): void {
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
      this.refreshInterval = null;
      logger.info("[SettingsManager] Stopped auto-refresh");
    }
  }

  /**
   * Load default values from environment variables
   * Used as fallback when database is unavailable
   */
  private loadDefaults(): void {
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

    // System
    this.cache.set("maintenance_mode", config.maintenanceMode || false);
    this.cache.set(
      "cache_default_max_size",
      config.cacheDefaultMaxSize || 50000
    );
    this.cache.set("cache_small_max_size", config.cacheSmallMaxSize || 10000);
    this.cache.set(
      "log_level",
      config.nodeEnv === "development" ? "debug" : "info"
    );

    logger.info("[SettingsManager] Loaded default values");
  }

  /**
   * Get a setting value by key
   * Returns undefined if not found (caller should provide fallback)
   */
  get(key: string): any {
    return this.cache.get(key);
  }

  /**
   * Get a setting value or fallback if not found
   */
  getOrDefault<T>(key: string, defaultValue: T): T {
    const value = this.cache.get(key);
    return value !== undefined ? value : defaultValue;
  }

  // ==================== Typed Getters for Common Settings ====================
  // These provide type-safe access to settings

  // Quota Settings
  getQuotaEnforcementEnabled(): boolean {
    return this.getOrDefault("quota_enforcement_enabled", true);
  }

  getWeeklyMediaRequirement(): number {
    return this.getOrDefault("weekly_media_requirement", 25);
  }

  getInitialMediaRequirement(): number {
    return this.getOrDefault("initial_media_requirement", 5);
  }

  getInitialMediaWindowMinutes(): number {
    return this.getOrDefault("initial_media_window_minutes", 30);
  }

  // Moderation Settings
  getAutoBanWarningThreshold(): number {
    return this.getOrDefault("auto_ban_warning_threshold", 3);
  }

  getAutoBanDurationHours(): number {
    return this.getOrDefault("auto_ban_duration_hours", 24);
  }

  getMuteDurations(): string[] {
    return this.getOrDefault("mute_durations", [
      "5m",
      "2h",
      "1d",
      "1w",
      "permanent",
    ]);
  }

  // Relay Settings
  getRelayBatchSize(): number {
    return this.getOrDefault("relay_batch_size", 200);
  }

  getRelayBatchDelayMs(): number {
    return this.getOrDefault("relay_batch_delay_ms", 0);
  }

  getParallelBatches(): number {
    return this.getOrDefault("parallel_batches", 8);
  }

  getMaxMediaGroupSize(): number {
    return this.getOrDefault("max_media_group_size", 10);
  }

  getDuplicateDetectionEnabled(): boolean {
    return this.getOrDefault("duplicate_detection_enabled", true);
  }

  getDuplicateDetectionWindowMinutes(): number {
    return this.getOrDefault("duplicate_detection_window_minutes", 30);
  }

  getDuplicateDetectionWindowDays(): number {
    return this.getOrDefault("duplicate_detection_window_days", 7);
  }

  getSpamDetectionEnabled(): boolean {
    return this.getOrDefault("spam_detection_enabled", true);
  }

  getSpamRejectThreshold(): number {
    return this.getOrDefault("spam_reject_threshold", 70);
  }

  getSpamWarnThreshold(): number {
    return this.getOrDefault("spam_warn_threshold", 40);
  }

  getMaxRepeatedChars(): number {
    return this.getOrDefault("max_repeated_chars", 15);
  }

  getMaxRepeatedCharsPercent(): number {
    return this.getOrDefault("max_repeated_chars_percent", 0.6);
  }

  getUsernameBlockingEnabled(): boolean {
    return this.getOrDefault("username_blocking_enabled", true);
  }

  // Alias Settings
  getAliasMinLength(): number {
    return this.getOrDefault("alias_min_length", 3);
  }

  getAliasMaxLength(): number {
    return this.getOrDefault("alias_max_length", 24);
  }

  getAliasChangeCooldownDays(): number {
    return this.getOrDefault("alias_change_cooldown_days", 7);
  }

  getAliasBannedWords(): string[] {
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

  getAliasSimilarityThreshold(): number {
    return this.getOrDefault("alias_similarity_threshold", 3);
  }

  // Rate Limit Settings
  getUserRateLimitPerMinute(): number {
    return this.getOrDefault("user_rate_limit_per_minute", 50);
  }

  getMembersListPageSize(): number {
    return this.getOrDefault("members_list_page_size", 10);
  }

  getFlagsDisplayLimit(): number {
    return this.getOrDefault("flags_display_limit", 10);
  }

  // Queue and Auto-Block Rate Limit Settings
  getQueueJobLimitPerMinute(): number {
    return this.getOrDefault("queue_job_limit_per_minute", 50);
  }

  getUserRateAutoBlockViolations(): number {
    return this.getOrDefault("user_rate_auto_block_violations", 3);
  }

  getUserRateAutoBlockDurationHours(): number {
    return this.getOrDefault("user_rate_auto_block_duration_hours", 1);
  }

  // Command-Specific Rate Limit Settings
  getCommandRateFlagPerMinute(): number {
    return this.getOrDefault("command_rate_flag_per_minute", 5);
  }

  getCommandRateBlockPerMinute(): number {
    return this.getOrDefault("command_rate_block_per_minute", 10);
  }

  getCommandRateUserPerMinute(): number {
    return this.getOrDefault("command_rate_user_per_minute", 20);
  }

  // System Settings
  getMaintenanceMode(): boolean {
    return this.getOrDefault("maintenance_mode", false);
  }

  getCacheDefaultMaxSize(): number {
    return this.getOrDefault("cache_default_max_size", 50000);
  }

  getCacheSmallMaxSize(): number {
    return this.getOrDefault("cache_small_max_size", 10000);
  }

  getLogLevel(): string {
    return this.getOrDefault(
      "log_level",
      config.nodeEnv === "development" ? "debug" : "info"
    );
  }

  getMessagesRestricted(): boolean {
    return this.getOrDefault("messages_restricted", false);
  }

  getMediaRestricted(): boolean {
    return this.getOrDefault("media_restricted", false);
  }

  // Rating Settings
  getMediaRatingsEnabled(): boolean {
    return this.getOrDefault("media_ratings_enabled", false);
  }

  // Maintenance Mode Settings
  getMaintenanceReason(): string {
    return this.getOrDefault("maintenance_reason", "System maintenance");
  }

  getMaintenanceEndTime(): Date | null {
    const value = this.get("maintenance_end_time");
    if (!value || value === "null" || value === null) {
      return null;
    }
    const date = new Date(value);
    return isNaN(date.getTime()) ? null : date;
  }

  getMaintenanceMessageIds(): Array<{ userId: number; messageId: number }> {
    return this.getOrDefault("maintenance_message_ids", []);
  }

  getRatingLikeReputationPoints(): number {
    return this.getOrDefault("rating_like_reputation_points", 1);
  }

  getRatingDislikeReputationPoints(): number {
    return this.getOrDefault("rating_dislike_reputation_points", -1);
  }

  getDeletedMessageImageFileId(): string | null {
    return this.getOrDefault("deleted_message_image_file_id", null);
  }

  // Approval Settings
  getApprovalEnabled(): boolean {
    return this.getOrDefault("approval_enabled", true);
  }

  getApprovalMode(): "media" | "text" | "instant" | "hybrid" {
    return this.getOrDefault("approval_mode", "media") as
      | "media"
      | "text"
      | "instant"
      | "hybrid";
  }

  getApprovalTextMinLength(): number {
    return this.getOrDefault("approval_text_min_length", 50);
  }

  getApprovalTextMaxLength(): number {
    return this.getOrDefault("approval_text_max_length", 500);
  }

  getApprovalHybridRequireBoth(): boolean {
    return this.getOrDefault("approval_hybrid_require_both", true);
  }

  /**
   * Get complete approval configuration as a single object
   * Convenience method for services that need all approval settings
   */
  getApprovalConfiguration(): {
    enabled: boolean;
    mode: "media" | "text" | "instant" | "hybrid";
    mediaRequirement: number;
    mediaWindowMinutes: number;
    textMinLength: number;
    textMaxLength: number;
    hybridRequireBoth: boolean;
  } {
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

  // ==================== Debug/Admin Methods ====================

  /**
   * Get all cached settings (for admin display)
   */
  getAllCached(): Map<string, any> {
    return new Map(this.cache);
  }

  /**
   * Get cache statistics
   */
  getStats(): {
    cachedSettings: number;
    lastRefresh: Date | null;
    isAutoRefreshing: boolean;
  } {
    return {
      cachedSettings: this.cache.size,
      lastRefresh: this.lastRefresh,
      isAutoRefreshing: this.refreshInterval !== null,
    };
  }
}

// Export singleton instance
export const settingsManager = new SettingsManager();

// Export class for testing
export default settingsManager;
