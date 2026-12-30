// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
  updateSettingsBatch,
  parseSettingValue,
} from "../../bot/services/settingsService";
import { settingsManager } from "../../utils/settingsManager";

const router = Router();

// All routes require authentication (session or API key)
router.use(requireAuthOrApiKey);

/**
 * Replace raw values with a masked placeholder for is_secret settings.
 * Adds is_masked flag so the dashboard can render a reveal-on-click affordance.
 */
function maskSecrets(rows: any[]): any[] {
  return rows.map((row) => {
    if (row.is_secret) {
      return { ...row, value: '"••••••"', is_masked: true };
    }
    return { ...row, is_masked: false };
  });
}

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
      const mapped = settings.map((s) => ({
        key: s.key,
        value: parseSettingValue(s),
        type: s.type,
        description: s.description,
        category: s.category,
        minValue: s.min_value,
        maxValue: s.max_value,
        updatedAt: s.updated_at,
        is_secret: s.is_secret ?? false,
        requires_restart: s.requires_restart ?? false,
        scope: s.scope ?? 'bot',
      }));
      result[category] = maskSecrets(mapped);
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

    const row = {
      key: setting.key,
      value: parseSettingValue(setting),
      type: setting.type,
      description: setting.description,
      category: setting.category,
      minValue: setting.min_value,
      maxValue: setting.max_value,
      updatedAt: setting.updated_at,
      is_secret: setting.is_secret ?? false,
      requires_restart: setting.requires_restart ?? false,
      scope: setting.scope ?? 'bot',
    };
    const [masked] = maskSecrets([row]);
    res.json(masked);
  } catch (error) {
    logger.error("[API] Error getting setting", { error });
    res.status(500).json({ error: "Failed to get setting" });
  }
});

/**
 * PUT /api/settings/batch
 * Update multiple settings atomically in a single transaction.
 * Body: { updates: Array<{ key: string, value: any }> }
 *
 * Must be declared BEFORE the /:key route so Express matches "batch"
 * literally rather than treating it as a setting key.
 */
/**
 * Exported handler — unit-testable without an Express app.
 */
export async function handleBatchUpdate(req: Request, res: Response): Promise<void> {
  try {
    const { updates } = req.body;

    if (!Array.isArray(updates) || updates.length === 0) {
      res.status(400).json({ error: "Body must include a non-empty 'updates' array" });
      return;
    }

    for (const u of updates) {
      if (!u || typeof u.key !== "string" || u.value === undefined) {
        res.status(400).json({ error: "Each update must include 'key' (string) and 'value'" });
        return;
      }
    }

    const adminTelegramId = req.user?.telegram_id ?? 0;

    const updated = await updateSettingsBatch(updates, adminTelegramId);

    logger.info("[API] Settings batch updated", {
      keys: updated.map((u) => u.key),
      updatedBy: adminTelegramId || "dashboard-api-key",
    });

    res.json({
      success: true,
      updated: updated.map((u) => ({
        key: u.key,
        value: parseSettingValue(u),
      })),
    });
  } catch (error) {
    logger.error("[API] Error in batch settings update", { error });
    const errorMessage = error instanceof Error ? error.message : "Failed to update settings";
    res.status(400).json({ error: errorMessage });
  }
}

router.put("/batch", requireAdmin, handleBatchUpdate);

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
