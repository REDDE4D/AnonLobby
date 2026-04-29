import { queryOne, queryMany } from "../../db";
import { BotSetting, SettingCategory } from "../../types/database";
import { logger } from "../../utils/logger";
import { auditSystemEvent } from "../../utils/auditLog";
import { validateJsonSetting } from "./settingsSchemas";

/**
 * Get a single setting by key
 */
export async function getSetting(key: string): Promise<BotSetting | null> {
  return queryOne<BotSetting>("SELECT * FROM bot_settings WHERE key = $1", [
    key,
  ]);
}

/**
 * Get all settings in a category
 */
export async function getSettingsByCategory(
  category: SettingCategory
): Promise<BotSetting[]> {
  return queryMany<BotSetting>(
    "SELECT * FROM bot_settings WHERE category = $1 ORDER BY key ASC",
    [category]
  );
}

/**
 * Get all settings
 */
export async function getAllSettings(): Promise<BotSetting[]> {
  return queryMany<BotSetting>(
    "SELECT * FROM bot_settings ORDER BY category, key ASC"
  );
}

/**
 * Update a setting value
 * @param key - Setting key
 * @param value - New value (will be converted to JSONB)
 * @param adminTelegramId - Telegram ID of admin making the change
 * @returns Updated setting
 */
export async function updateSetting(
  key: string,
  value: any,
  adminTelegramId: number
): Promise<BotSetting> {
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
      throw new Error(
        `Value must be at least ${setting.min_value} for setting '${key}'`
      );
    }

    if (setting.max_value !== null && numValue > setting.max_value) {
      throw new Error(
        `Value must be at most ${setting.max_value} for setting '${key}'`
      );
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
      throw new Error(
        `Invalid log level '${value}'. Valid levels: ${validLevels.join(", ")}`
      );
    }
  }

  // Validate approval_mode setting
  if (key === "approval_mode") {
    const validModes = ["media", "text", "instant", "hybrid"];
    if (!validModes.includes(value)) {
      throw new Error(
        `Invalid approval mode '${value}'. Valid modes: ${validModes.join(", ")}`
      );
    }
  }

  // Convert value to JSONB-compatible format
  let jsonbValue: string;
  if (setting.type === "json") {
    // For JSON type, validate it's valid JSON and matches schema
    try {
      let parsedValue: any;
      if (typeof value === "string") {
        parsedValue = JSON.parse(value);
        jsonbValue = value;
      } else {
        parsedValue = value;
        jsonbValue = JSON.stringify(value);
      }

      // Validate against schema (throws error with descriptive message if invalid)
      validateJsonSetting(key, parsedValue);
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(`Invalid value for setting '${key}': ${error.message}`);
      }
      throw new Error(`Invalid JSON value for setting '${key}'`);
    }
  } else {
    // For other types, wrap in quotes for JSONB
    jsonbValue = JSON.stringify(value);
  }

  const updated = await queryOne<BotSetting>(
    `UPDATE bot_settings
     SET value = $1::jsonb, updated_by = $2
     WHERE key = $3
     RETURNING *`,
    [jsonbValue, adminTelegramId, key]
  );

  if (!updated) {
    throw new Error(`Failed to update setting '${key}'`);
  }

  logger.info(
    `Setting '${key}' updated to ${jsonbValue} by ${adminTelegramId}`
  );

  // Refresh the in-memory settings cache immediately so the new value
  // takes effect without waiting for the next auto-refresh cycle
  // (dynamic import to avoid circular dependency with settingsManager)
  try {
    const { settingsManager } = await import("../../utils/settingsManager");
    await settingsManager.refresh();
  } catch (refreshErr) {
    logger.warn("[SETTINGS] Failed to refresh settingsManager cache after update", {
      error: (refreshErr as Error).message,
    });
  }

  // Apply log level changes immediately
  if (key === "log_level") {
    const { setLogLevel } = await import("../../utils/logger");
    setLogLevel(value);
  }

  // Log audit event for duplicate detection toggle
  if (key === "duplicate_detection_enabled") {
    const isEnabled = parseSettingValue(updated) === true;
    if (!isEnabled) {
      await auditSystemEvent(
        "Duplicate Media Detection Disabled",
        `Admin has disabled duplicate media detection. Users can now send the same media multiple times.`
      );
    } else {
      await auditSystemEvent(
        "Duplicate Media Detection Enabled",
        `Admin has enabled duplicate media detection.`
      );
    }
  }

  // Log audit event for spam detection toggle
  if (key === "spam_detection_enabled") {
    const isEnabled = parseSettingValue(updated) === true;
    const action = isEnabled ? "enabled" : "disabled";
    await auditSystemEvent(
      `🛡️ Spam detection ${action}`,
      `An admin has ${action} spam detection for user messages.`
    );
  }

  // Log audit event for invite-only mode toggle
  if (key === "invite_only_enabled") {
    const isEnabled = parseSettingValue(updated) === true;
    await auditSystemEvent(
      `🔒 Invite-Only Mode ${isEnabled ? "Enabled" : "Disabled"}`,
      isEnabled
        ? "New users now require an invite link from an existing member to join."
        : "New users can join without an invite link."
    );
  }

  // Log audit event for approval mode changes
  if (key === "approval_mode") {
    const modeLabels: Record<string, string> = {
      media: "📸 Media Submission",
      text: "✍️ Text Introduction",
      instant: "⚡ Instant Approval",
      hybrid: "🔀 Hybrid (Media + Text)",
    };
    const modeLabel = modeLabels[value] || value;
    await auditSystemEvent(
      "✅ Approval Mode Changed",
      `Approval mode has been changed to: ${modeLabel}`
    );
  }

  // Handle retroactive cooldown updates for removal settings
  if (key === "quota_failure_cooldown_minutes") {
    const { updateCooldownsByReason } = await import("./removalService");
    const newCooldown = parseSettingValue(updated) as number;
    const updatedCount = await updateCooldownsByReason(
      ["quota_weekly", "quota_initial"],
      newCooldown
    );
    if (updatedCount > 0) {
      await auditSystemEvent(
        "⏱️ Quota Cooldown Updated Retroactively",
        `Updated cooldown for ${updatedCount} existing quota failure removal${updatedCount !== 1 ? "s" : ""} to ${newCooldown === 0 ? "no cooldown" : `${newCooldown} minutes`}.`
      );
    }
  }

  if (key === "rejection_cooldown_minutes") {
    const { updateCooldownsByReason } = await import("./removalService");
    const newCooldown = parseSettingValue(updated) as number;
    const updatedCount = await updateCooldownsByReason(["rejected"], newCooldown);
    if (updatedCount > 0) {
      await auditSystemEvent(
        "⏱️ Rejection Cooldown Updated Retroactively",
        `Updated cooldown for ${updatedCount} existing rejection${updatedCount !== 1 ? "s" : ""} to ${newCooldown === 0 ? "no cooldown" : `${newCooldown} minutes`}.`
      );
    }
  }

  // When topics_enabled is toggled ON, seed notification topics and queue a full sync
  if (key === "topics_enabled") {
    const isEnabled = parseSettingValue(updated) === true;
    if (isEnabled) {
      try {
        // Auto-create standard notification topics (Flags, Approvals, Audit Log)
        const { seedNotificationTopics } = await import("./topicService");
        const seeded = await seedNotificationTopics();
        if (seeded.length > 0) {
          logger.info(`[SETTINGS] Auto-seeded ${seeded.length} notification topics: ${seeded.map(t => t.name).join(", ")}`);
        }

        const { enqueueAdminOpsJob } = await import("../../queue");
        await enqueueAdminOpsJob({
          adminUserId: 0, // System-initiated
          adminChatId: 0,
          adminAlias: "System",
          operation: "syncTopics",
          createdAt: Date.now(),
        });
        await auditSystemEvent(
          "📂 Topics Enabled",
          `Queued full topic sync for all users.${seeded.length > 0 ? ` Auto-created topics: ${seeded.map(t => t.name).join(", ")}` : ""}`
        );
      } catch (topicError) {
        logger.error("Failed to queue topic sync after topics_enabled toggle", {
          error: topicError,
        });
      }
    } else {
      await auditSystemEvent(
        "📂 Topics Disabled",
        "Relay will no longer use topic-scoped message threads."
      );
    }
  }

  return updated;
}

/**
 * Batch update multiple settings (for admin menu mass updates)
 */
export async function updateMultipleSettings(
  updates: Array<{ key: string; value: any }>,
  adminTelegramId: number
): Promise<BotSetting[]> {
  const results: BotSetting[] = [];

  for (const update of updates) {
    try {
      const result = await updateSetting(
        update.key,
        update.value,
        adminTelegramId
      );
      results.push(result);
    } catch (error) {
      logger.error(`Failed to update setting ${update.key}:`, error);
      throw error; // Re-throw to rollback transaction if in one
    }
  }

  return results;
}

/**
 * Reset a setting to its default value
 * This requires the default to be defined in the migration seed data
 */
export async function resetSetting(): Promise<BotSetting> {
  // Get original value from migration (this is a simplified version)
  // In a real implementation, you might store defaults separately
  throw new Error("Reset not implemented - manually set to default value");
}

/**
 * Get settings grouped by category for admin menu display
 */
export async function getSettingsGroupedByCategory(): Promise<
  Record<SettingCategory, BotSetting[]>
> {
  const allSettings = await getAllSettings();

  const grouped: Record<string, BotSetting[]> = {};

  for (const setting of allSettings) {
    if (!grouped[setting.category]) {
      grouped[setting.category] = [];
    }
    grouped[setting.category].push(setting);
  }

  return grouped as Record<SettingCategory, BotSetting[]>;
}

/**
 * Parse a setting value based on its type
 * JSONB values come back as objects, need to extract the actual value
 */
export function parseSettingValue(setting: BotSetting): any {
  if (setting.type === "number") {
    return parseFloat(setting.value);
  } else if (setting.type === "boolean") {
    return setting.value === true || setting.value === "true";
  } else if (setting.type === "json") {
    // For JSON type, the value is already parsed
    return setting.value;
  } else {
    // String type
    return String(setting.value);
  }
}

/**
 * Format setting value for display in admin menu
 */
export function formatSettingValueForDisplay(setting: BotSetting): string {
  const value = parseSettingValue(setting);

  if (setting.type === "json") {
    return JSON.stringify(value, null, 2);
  } else if (setting.type === "boolean") {
    return value ? "✅ Enabled" : "❌ Disabled";
  } else {
    return String(value);
  }
}
