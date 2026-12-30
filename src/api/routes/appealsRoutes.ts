// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Ban Appeals API Routes
 *
 * Phase 4 of the operator-config overhaul. Powers the dashboard
 * AppealsPage. All routes go through requireAuthOrApiKey + requireAdmin
 * (matching the rest of the API). Approve/reject converge on the same
 * appealService used by the bot's command + inline-keyboard flows.
 */

import { Router, Request, Response } from "express";
import { logger } from "../../utils/logger";
import { requireAuthOrApiKey } from "../middleware/authMiddleware";
import { requireAdmin } from "../middleware/roleMiddleware";
import * as appealService from "../../bot/services/appealService";
import { queryOne } from "../../db";
import { getDashboardBot } from "../index";

const router = Router();

router.use(requireAuthOrApiKey);

/**
 * GET /api/appeals?status=pending|decided
 */
router.get("/", requireAdmin, async (req: Request, res: Response) => {
  try {
    const status = (req.query.status as string) ?? "pending";
    if (status === "pending") {
      const rows = await appealService.listPending();
      res.json(rows);
      return;
    }
    if (status === "decided") {
      const limit = Math.min(parseInt(String(req.query.limit ?? 50), 10), 200);
      const offset = Math.max(parseInt(String(req.query.offset ?? 0), 10), 0);
      const rows = await appealService.listDecided({ limit, offset });
      res.json(rows);
      return;
    }
    res.status(400).json({ error: "invalid status" });
  } catch (error) {
    logger.error("[API] Error listing appeals", { error });
    res.status(500).json({ error: "Failed to list appeals" });
  }
});

/**
 * Best-effort DM to the appellant after a dashboard-side decision.
 * Failures (user blocked the bot, etc.) are logged but never bubbled
 * back to the admin.
 */
async function dmUserAfterDecision(userId: number, message: string): Promise<void> {
  try {
    const userRow = await queryOne<{ telegram_id: number }>(
      "SELECT telegram_id FROM users WHERE id = $1",
      [userId]
    );
    if (!userRow) return;
    const bot = getDashboardBot();
    if (!bot) {
      logger.warn("[appealsRoutes] No bot instance — cannot DM appellant");
      return;
    }
    await bot.api.sendMessage(userRow.telegram_id, message);
  } catch (err) {
    logger.warn("[appealsRoutes] Could not DM appellant after decision", {
      error: err instanceof Error ? err.message : err,
      userId,
    });
  }
}

function adminTelegramId(req: Request): number | null {
  // requireAuthOrApiKey populates req.user with the User row when a session
  // is used. For dashboard API key auth, req.user is undefined; we fall back
  // to 0 so the audit log records "API" rather than throwing.
  const tg = (req.user as any)?.telegram_id;
  if (typeof tg === "number" && Number.isFinite(tg)) return tg;
  return null;
}

/**
 * POST /api/appeals/:id/approve
 *
 * No DM sent here — appealService.approve() calls unbanUser(), which already
 * DMs the appellant. A second DM here would double-notify.
 */
export async function handleApprove(req: Request, res: Response): Promise<void> {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "invalid id" });
    return;
  }
  const adminTgId = adminTelegramId(req) ?? 0;
  try {
    const row = await appealService.approve(id, adminTgId);
    res.json(row);
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? "approve failed" });
  }
}

router.post("/:id/approve", requireAdmin, handleApprove);

/**
 * POST /api/appeals/:id/reject  body: { reason: string }
 */
export async function handleReject(req: Request, res: Response): Promise<void> {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "invalid id" });
    return;
  }
  const reason = String(req.body?.reason ?? "").trim();
  if (!reason || reason.length > 500) {
    res.status(400).json({ error: "reason required, max 500 chars" });
    return;
  }
  const adminTgId = adminTelegramId(req) ?? 0;
  try {
    const row = await appealService.reject(id, adminTgId, reason);
    await dmUserAfterDecision(
      row.user_id,
      `Your appeal was rejected: ${reason}`
    );
    res.json(row);
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? "reject failed" });
  }
}

router.post("/:id/reject", requireAdmin, handleReject);

export default router;
