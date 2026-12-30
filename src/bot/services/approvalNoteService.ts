// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { queryOne, queryMany } from "../../db";

export interface ApprovalNote {
  id: number;
  approval_id: number;
  admin_id: number | null;
  admin_alias?: string | null;
  note: string;
  created_at: Date;
}

export async function addApprovalNote(
  approvalId: number,
  adminId: number | null,
  note: string
): Promise<ApprovalNote> {
  const row = await queryOne<ApprovalNote>(
    `INSERT INTO approval_review_notes (approval_id, admin_id, note)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [approvalId, adminId, note]
  );
  if (!row) throw new Error(`Failed to insert approval note for approval ${approvalId}`);
  return row;
}

export async function getApprovalNotes(approvalId: number): Promise<ApprovalNote[]> {
  return queryMany<ApprovalNote>(
    `SELECT n.*, u.alias AS admin_alias
       FROM approval_review_notes n
       LEFT JOIN users u ON u.id = n.admin_id
      WHERE n.approval_id = $1
      ORDER BY n.created_at DESC`,
    [approvalId]
  );
}
