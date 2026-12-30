// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dispute Routes
 * Cross-user dedupe disputes — separate from generic content flags.
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import {
  listOpenDisputes,
  getOpenDisputeCount,
  confirmDuplicate,
  whitelistDispute,
  dismissDispute,
} from "../../../bot/services/disputeService";
import { editDisputeNotificationResolved } from "../../../bot/services/disputeNotificationService";
import { getDashboardBot } from "../../index";

const router = Router({ mergeParams: true });

function modUserIdFrom(req: Request): number {
  // requireAuthOrApiKey attaches the authenticated user as req.user (confirmed in flagRoutes.ts).
  return (req as any).user?.id ?? parseInt((req.query as any).modUserId as string, 10);
}

/** GET /api/moderation/disputes */
export async function handleListDisputes(req: Request, res: Response): Promise<void> {
  try {
    const limit = Math.min(parseInt((req.query.limit as string) || "50", 10) || 50, 200);
    const offset = Math.max(parseInt((req.query.offset as string) || "0", 10) || 0, 0);
    const disputes = await listOpenDisputes({ limit, offset });
    res.json({ disputes });
  } catch (error) {
    logger.error("[API] Error listing disputes", { error });
    res.status(500).json({ error: "Failed to list disputes" });
  }
}

/** GET /api/moderation/disputes/count */
export async function handleGetCount(_req: Request, res: Response): Promise<void> {
  try {
    const count = await getOpenDisputeCount();
    res.json({ count });
  } catch (error) {
    logger.error("[API] Error counting disputes", { error });
    res.status(500).json({ error: "Failed to count disputes" });
  }
}

async function resolve(
  req: Request,
  res: Response,
  fn: (id: number, modUserId: number, note?: string) => Promise<any>
): Promise<void> {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id) || id <= 0) {
    res.status(400).json({ error: "Invalid dispute id" });
    return;
  }
  try {
    const modUserId = modUserIdFrom(req);
    const dispute = await fn(id, modUserId, req.body?.note);
    try {
      const bot = getDashboardBot();
      if (bot) await editDisputeNotificationResolved(bot.api, dispute);
    } catch (err) {
      logger.warn("Edit-on-resolve notification failed", { err, id });
    }
    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Dispute resolution error", { error, id });
    res.status(500).json({ error: (error as Error).message });
  }
}

export const handleConfirm = (req: Request, res: Response) =>
  resolve(req, res, confirmDuplicate);
export const handleWhitelist = (req: Request, res: Response) =>
  resolve(req, res, whitelistDispute);
export const handleDismiss = (req: Request, res: Response) =>
  resolve(req, res, dismissDispute);

router.get("/", handleListDisputes);
router.get("/count", handleGetCount);
router.post("/:id/confirm", handleConfirm);
router.post("/:id/whitelist", handleWhitelist);
router.post("/:id/dismiss", handleDismiss);

export default router;
