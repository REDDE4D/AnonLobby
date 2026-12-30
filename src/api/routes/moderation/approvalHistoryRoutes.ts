// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Approval History Routes
 * Read-only history of resolved approvals + Phase 2 actions.
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import {
  getApprovalHistory,
  reverseRejection,
  reverseApproval,
  getPendingApproval,
} from "../../../bot/services/approvalService";
import { addApprovalNote, getApprovalNotes } from "../../../bot/services/approvalNoteService";
import { executeBan } from "../../../bot/services/moderationService";

const router = Router({ mergeParams: true });

/**
 * GET /api/moderation/approval-history
 * Query: status=approved|rejected|all, q=<search>, limit, offset
 */
export async function handleApprovalHistory(req: Request, res: Response): Promise<void> {
  try {
    const rawStatus = String(req.query.status || "all");
    const status =
      rawStatus === "approved" || rawStatus === "rejected" ? rawStatus : "all";

    const search = typeof req.query.q === "string" ? req.query.q : undefined;

    let limit = parseInt(String(req.query.limit ?? "25"), 10);
    if (isNaN(limit) || limit <= 0) limit = 25;
    if (limit > 100) limit = 100;

    let offset = parseInt(String(req.query.offset ?? "0"), 10);
    if (isNaN(offset) || offset < 0) offset = 0;

    const { rows, total } = await getApprovalHistory({ status, search, limit, offset });
    res.json({ approvals: rows, total, limit, offset });
  } catch (error) {
    logger.error("[API] Error getting approval history", { error });
    res.status(500).json({ error: "Failed to get approval history" });
  }
}

router.get("/approval-history", handleApprovalHistory);

const GUARD_STATUS: Record<string, number> = {
  not_found: 404,
  user_not_found: 404,
  not_rejected: 409,
  not_approved: 409,
  already_active: 409,
  newer_application: 409,
  restore_failed: 500,
};

export async function handleReverseRejection(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid approval ID" }); return; }
    const result = await reverseRejection(id, req.user!.id);
    if (!result.ok) {
      res.status(GUARD_STATUS[result.error || ""] ?? 400).json({ error: result.error });
      return;
    }
    res.json({ success: true, alias: result.alias });
  } catch (error) {
    logger.error("[API] reverse-rejection failed", { error });
    res.status(500).json({ error: "Failed to reverse rejection" });
  }
}

export async function handleReverseApproval(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid approval ID" }); return; }
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const result = await reverseApproval(id, req.user!.id, reason);
    if (!result.ok) {
      res.status(GUARD_STATUS[result.error || ""] ?? 400).json({ error: result.error });
      return;
    }
    res.json({ success: true });
  } catch (error) {
    logger.error("[API] reverse-approval failed", { error });
    res.status(500).json({ error: "Failed to reverse approval" });
  }
}

export async function handleAddNote(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid approval ID" }); return; }
    const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
    if (!note) { res.status(400).json({ error: "Note text is required" }); return; }
    const created = await addApprovalNote(id, req.user?.id ?? null, note);
    res.json({ success: true, note: created });
  } catch (error) {
    logger.error("[API] add-note failed", { error });
    res.status(500).json({ error: "Failed to add note" });
  }
}

export async function handleGetNotes(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid approval ID" }); return; }
    const notes = await getApprovalNotes(id);
    res.json({ notes });
  } catch (error) {
    logger.error("[API] get-notes failed", { error });
    res.status(500).json({ error: "Failed to get notes" });
  }
}

export async function handleBanFromHistory(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid approval ID" }); return; }
    const reason = typeof req.body?.reason === "string" && req.body.reason.trim()
      ? req.body.reason.trim()
      : "Banned from approval history";
    const approval = await getPendingApproval(id);
    if (!approval) { res.status(404).json({ error: "Approval not found" }); return; }
    await executeBan(approval.user_id, reason, req.user!.id);
    res.json({ success: true });
  } catch (error) {
    logger.error("[API] ban-from-history failed", { error });
    res.status(500).json({ error: "Failed to ban user" });
  }
}

router.post("/approvals/:id/reverse-rejection", handleReverseRejection);
router.post("/approvals/:id/reverse-approval", handleReverseApproval);
router.get("/approvals/:id/notes", handleGetNotes);
router.post("/approvals/:id/notes", handleAddNote);
router.post("/approvals/:id/history-ban", handleBanFromHistory);

export default router;
