// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { queryOne, queryMany } from "../../db";
import { transaction } from "../../db/transactions";
import { getOrCreateFile } from "./fileService";

export type DisputeStatus =
  | "open"
  | "confirmed_duplicate"
  | "whitelisted"
  | "dismissed";

export interface Dispute {
  id: number;
  disputer_user_id: number;
  original_sender_user_id: number;
  previous_message_id: number;
  previous_file_id: number | null;
  new_file_id: number | null;
  tier: 1 | 2;
  status: DisputeStatus;
  created_at: Date;
  resolved_at: Date | null;
  resolved_by_user_id: number | null;
  resolution_note: string | null;
  admin_notification_message_id: number | null;
  admin_notification_chat_id: string | null;
}

export async function createDisputeInline(params: {
  disputerUserId: number;
  previousMessageId: number;
  newFileId: number;
  previousFileId: number;
  tier: 1 | 2;
}): Promise<Dispute> {
  const prev = await queryOne<{ sender_user_id: number }>(
    `SELECT sender_user_id FROM messages WHERE id = $1 LIMIT 1`,
    [params.previousMessageId]
  );
  if (!prev) throw new Error("previous message no longer exists");

  // ON CONFLICT idiom: no-op UPDATE so RETURNING * yields the existing row when a
  // user double-taps the dispute button. Callers must not assume the returned row
  // is freshly-created — the admin-notification call site (Task 7) guards with
  // `admin_notification_message_id IS NULL` to avoid double-pinging mods.
  const row = await queryOne<Dispute>(
    `INSERT INTO dedupe_disputes
       (disputer_user_id, original_sender_user_id, previous_message_id,
        previous_file_id, new_file_id, tier, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'open')
     ON CONFLICT (disputer_user_id, previous_message_id)
       DO UPDATE SET previous_message_id = EXCLUDED.previous_message_id
     RETURNING *`,
    [
      params.disputerUserId,
      prev.sender_user_id,
      params.previousMessageId,
      params.previousFileId,
      params.newFileId,
      params.tier,
    ]
  );
  if (!row) throw new Error("Failed to create dispute (no row returned)");
  return row;
}

interface CandidateRow {
  id: number;
  telegram_file_id: string;
  telegram_file_unique_id: string;
  mime_type: string | null;
  media_type: string;
  sender_user_id: number;
  previous_message_id: number;
  previous_file_id: number | null;
  tier: 1 | 2;
  expires_at: Date;
}

export async function createDisputeFromCandidate(
  candidateId: number,
  disputerUserId: number
): Promise<Dispute> {
  const cand = await queryOne<CandidateRow>(
    `SELECT * FROM dispute_candidates WHERE id = $1`,
    [candidateId]
  );
  if (!cand) throw new Error("dispute candidate not found");
  if (cand.expires_at.getTime() < Date.now()) {
    throw new Error("dispute candidate has expired");
  }
  if (cand.sender_user_id !== disputerUserId) {
    throw new Error("dispute candidate sender mismatch (unauthorized)");
  }

  const prev = await queryOne<{ sender_user_id: number }>(
    `SELECT sender_user_id FROM messages WHERE id = $1 LIMIT 1`,
    [cand.previous_message_id]
  );
  if (!prev) throw new Error("previous message no longer exists");

  const file = await getOrCreateFile({
    file_id: cand.telegram_file_id,
    file_unique_id: cand.telegram_file_unique_id,
    mime_type: cand.mime_type || undefined,
  });
  const newFileId = file?.id ?? null;

  const row = await transaction(async (client) => {
    const insertRes = await client.query<Dispute>(
      `INSERT INTO dedupe_disputes
         (disputer_user_id, original_sender_user_id, previous_message_id,
          previous_file_id, new_file_id, tier, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'open')
       ON CONFLICT (disputer_user_id, previous_message_id)
         DO UPDATE SET new_file_id = COALESCE(dedupe_disputes.new_file_id, EXCLUDED.new_file_id)
       RETURNING *`,
      [
        disputerUserId,
        prev.sender_user_id,
        cand.previous_message_id,
        cand.previous_file_id,
        newFileId,
        cand.tier,
      ]
    );
    await client.query(`DELETE FROM dispute_candidates WHERE id = $1`, [candidateId]);
    return insertRes.rows[0];
  });
  if (!row) throw new Error("Failed to create dispute from candidate");
  return row;
}

async function setResolution(
  disputeId: number,
  status: DisputeStatus,
  modUserId: number,
  note?: string
): Promise<Dispute> {
  const row = await queryOne<Dispute>(
    `UPDATE dedupe_disputes
        SET status = $1, resolved_by_user_id = $2, resolution_note = $3, resolved_at = NOW()
      WHERE id = $4 AND status = 'open'
      RETURNING *`,
    [status, modUserId, note ?? null, disputeId]
  );
  if (!row) throw new Error("dispute not found or already resolved");
  return row;
}

export async function confirmDuplicate(
  disputeId: number,
  modUserId: number,
  note?: string
): Promise<Dispute> {
  return setResolution(disputeId, "confirmed_duplicate", modUserId, note);
}

export async function whitelistDispute(
  disputeId: number,
  modUserId: number,
  note?: string
): Promise<Dispute> {
  return transaction(async (client) => {
    const selectRes = await client.query<Dispute>(
      `SELECT * FROM dedupe_disputes WHERE id = $1 LIMIT 1`,
      [disputeId]
    );
    const dispute = selectRes.rows[0];
    if (!dispute) throw new Error("dispute not found");
    if (!dispute.new_file_id || !dispute.previous_file_id) {
      throw new Error("dispute is missing one or both file IDs — cannot whitelist");
    }

    // Inline addWhitelistPair logic so it participates in the transaction.
    // Mirrors dedupeWhitelistService.addWhitelistPair (canonical ordering + ON CONFLICT DO NOTHING).
    const [lo, hi] =
      dispute.new_file_id < dispute.previous_file_id
        ? [dispute.new_file_id, dispute.previous_file_id]
        : [dispute.previous_file_id, dispute.new_file_id];
    if (lo === hi) throw new Error("Cannot whitelist a file against itself (same file)");
    await client.query(
      `INSERT INTO dedupe_whitelist (file_id_a, file_id_b, whitelisted_by_user_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (file_id_a, file_id_b) DO NOTHING`,
      [lo, hi, modUserId]
    );

    // Inline setResolution UPDATE so both writes are in the same transaction.
    const updRes = await client.query<Dispute>(
      `UPDATE dedupe_disputes
          SET status = 'whitelisted', resolved_by_user_id = $1, resolution_note = $2, resolved_at = NOW()
        WHERE id = $3 AND status = 'open'
        RETURNING *`,
      [modUserId, note ?? null, disputeId]
    );
    const row = updRes.rows[0];
    if (!row) throw new Error("dispute not found or already resolved");
    return row;
  });
}

export async function dismissDispute(
  disputeId: number,
  modUserId: number,
  note?: string
): Promise<Dispute> {
  return setResolution(disputeId, "dismissed", modUserId, note);
}

export interface DisputeListItem extends Dispute {
  disputer_alias: string | null;
  original_sender_alias: string | null;
  disputer_reputation: number | null;
  original_sender_reputation: number | null;
  disputer_joined_at: Date | null;
  original_sender_joined_at: Date | null;
  previous_message_type: string | null;
  previous_message_caption: string | null;
  previous_message_created_at: Date | null;
  previous_telegram_file_id: string | null;
  previous_mime_type: string | null;
  previous_file_size: number | null;
  new_telegram_file_id: string | null;
  new_mime_type: string | null;
  new_file_size: number | null;
}

export async function listOpenDisputes(opts: {
  limit: number;
  offset: number;
}): Promise<DisputeListItem[]> {
  return queryMany<DisputeListItem>(
    `SELECT d.*,
            u_disp.alias AS disputer_alias,
            u_disp.reputation AS disputer_reputation,
            COALESCE(u_disp.joined_at, u_disp.created_at) AS disputer_joined_at,
            u_orig.alias AS original_sender_alias,
            u_orig.reputation AS original_sender_reputation,
            COALESCE(u_orig.joined_at, u_orig.created_at) AS original_sender_joined_at,
            m.type AS previous_message_type,
            m.caption AS previous_message_caption,
            m.created_at AS previous_message_created_at,
            f_prev.file_id AS previous_telegram_file_id,
            f_prev.mime_type AS previous_mime_type,
            f_prev.file_size AS previous_file_size,
            f_new.file_id AS new_telegram_file_id,
            f_new.mime_type AS new_mime_type,
            f_new.file_size AS new_file_size
       FROM dedupe_disputes d
       LEFT JOIN users u_disp ON d.disputer_user_id = u_disp.id
       LEFT JOIN users u_orig ON d.original_sender_user_id = u_orig.id
       LEFT JOIN messages m ON d.previous_message_id = m.id
       LEFT JOIN files f_prev ON d.previous_file_id = f_prev.id
       LEFT JOIN files f_new ON d.new_file_id = f_new.id
      WHERE d.status = 'open'
      ORDER BY d.created_at DESC
      LIMIT $1 OFFSET $2`,
    [opts.limit, opts.offset]
  );
}

export async function getOpenDisputeCount(): Promise<number> {
  const row = await queryOne<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM dedupe_disputes WHERE status = 'open'`
  );
  return row ? parseInt(row.count, 10) : 0;
}

export async function createDisputeCandidate(params: {
  telegramFileId: string;
  telegramFileUniqueId: string;
  mimeType: string | null;
  mediaType: string;
  senderUserId: number;
  previousMessageId: number;
  previousFileId: number | null;
  tier: 1 | 2;
}): Promise<number> {
  const expiresAt = new Date(Date.now() + 24 * 3600 * 1000);
  const row = await queryOne<{ id: number }>(
    `INSERT INTO dispute_candidates
       (telegram_file_id, telegram_file_unique_id, mime_type, media_type,
        sender_user_id, previous_message_id, previous_file_id, tier, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      params.telegramFileId,
      params.telegramFileUniqueId,
      params.mimeType,
      params.mediaType,
      params.senderUserId,
      params.previousMessageId,
      params.previousFileId,
      params.tier,
      expiresAt,
    ]
  );
  if (!row) throw new Error("Failed to create dispute candidate");
  return row.id;
}

export async function sweepExpiredCandidates(): Promise<number> {
  const row = await queryOne<{ count: string }>(
    `WITH deleted AS (
       DELETE FROM dispute_candidates WHERE expires_at < NOW() RETURNING id
     ) SELECT COUNT(*)::text AS count FROM deleted`
  );
  return row ? parseInt(row.count, 10) : 0;
}
