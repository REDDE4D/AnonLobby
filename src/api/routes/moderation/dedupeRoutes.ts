// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dedupe Admin Routes
 * Destructive maintenance for duplicate-detection data — admin only.
 */
import { Router, Request, Response } from "express";
import { requireAdmin } from "../../middleware/roleMiddleware";
import { logger } from "../../../utils/logger";
import { clearDedupeData } from "../../../bot/services/dedupeAdminService";
import { auditAdminAction } from "../../../utils/auditLog";

const router = Router({ mergeParams: true });

/** POST /api/moderation/dedupe/clear */
export async function handleClearDedupe(req: Request, res: Response): Promise<void> {
  try {
    const cleared = await clearDedupeData();

    // Session auth attaches req.user; dashboard API-key auth has no user context.
    const alias = (req as any).user?.alias ?? "api-key (no user context)";
    await auditAdminAction(
      alias,
      "Cleared duplicate-detection data",
      `files=${cleared.files}, disputes=${cleared.disputes}, ` +
        `candidates=${cleared.candidates}, whitelist=${cleared.whitelist}`
    );

    res.json({ cleared });
  } catch (error) {
    logger.error("[API] Error clearing dedupe data", { error });
    res.status(500).json({ error: "Failed to clear dedupe data" });
  }
}

// Admin-only on top of the moderation router's requireMod.
router.post("/clear", requireAdmin, handleClearDedupe);

export default router;
