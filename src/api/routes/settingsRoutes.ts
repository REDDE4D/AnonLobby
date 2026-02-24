/**
 * Settings Routes
 * Manage bot settings
 */

import { Router, Request, Response } from "express";
import { logger } from "../../utils/logger";
import { requireAuthOrApiKey } from "../middleware/authMiddleware";
import { requireAdmin } from "../middleware/roleMiddleware";
import {
  getSettingsGroupedByCategory,
  getSetting,
  updateSetting,
  parseSettingValue,
} from "../../bot/services/settingsService";
import { settingsManager } from "../../utils/settingsManager";

const router = Router();

// All routes require authentication (session or API key)
router.use(requireAuthOrApiKey);

/**
 * GET /api/settings
 * Get all settings grouped by category
 */
router.get("/", requireAdmin, async (_req: Request, res: Response) => {
  try {
    const grouped = await getSettingsGroupedByCategory();

    // Transform to a cleaner format
    const result: Record<string, any[]> = {};

    for (const [category, settings] of Object.entries(grouped)) {
      result[category] = settings.map((s) => ({
        key: s.key,
        value: parseSettingValue(s),
        type: s.type,
        description: s.description,
        minValue: s.min_value,
        maxValue: s.max_value,
        updatedAt: s.updated_at,
      }));
    }

    res.json({ settings: result });
  } catch (error) {
    logger.error("[API] Error getting settings", { error });
    res.status(500).json({ error: "Failed to get settings" });
  }
});

/**
 * GET /api/settings/:key
 * Get a single setting
 */
router.get("/:key", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { key } = req.params;

    const setting = await getSetting(key);
    if (!setting) {
      res.status(404).json({ error: "Setting not found" });
      return;
    }

    res.json({
      key: setting.key,
      value: parseSettingValue(setting),
      type: setting.type,
      description: setting.description,
      category: setting.category,
      minValue: setting.min_value,
      maxValue: setting.max_value,
      updatedAt: setting.updated_at,
    });
  } catch (error) {
    logger.error("[API] Error getting setting", { error });
    res.status(500).json({ error: "Failed to get setting" });
  }
});

/**
 * PUT /api/settings/:key
 * Update a single setting
 */
router.put("/:key", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { key } = req.params;
    const { value } = req.body;

    if (value === undefined) {
      res.status(400).json({ error: "Value is required" });
      return;
    }

    // Get admin's telegram ID for audit
    // When using dashboard API key auth, req.user might be undefined if user lookup failed
    // In that case, use 0 as a fallback (indicates dashboard API key auth without user context)
    const adminTelegramId = req.user?.telegram_id ?? 0;

    const updated = await updateSetting(key, value, adminTelegramId);

    // Refresh settings manager cache
    await settingsManager.refresh();

    logger.info("[API] Setting updated", {
      key,
      value,
      updatedBy: adminTelegramId || "dashboard-api-key",
    });

    res.json({
      success: true,
      key: updated.key,
      value: parseSettingValue(updated),
    });
  } catch (error) {
    logger.error("[API] Error updating setting", { error });
    const errorMessage = error instanceof Error ? error.message : "Failed to update setting";
    res.status(400).json({ error: errorMessage });
  }
});

/**
 * POST /api/settings/refresh
 * Force refresh the settings cache
 */
router.post("/refresh", requireAdmin, async (_req: Request, res: Response) => {
  try {
    await settingsManager.refresh();
    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error refreshing settings", { error });
    res.status(500).json({ error: "Failed to refresh settings" });
  }
});

export default router;
