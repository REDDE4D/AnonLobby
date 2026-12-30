// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dedupe Admin Service
 *
 * Provides the "clean slate" wipe used when the lobby switches to a new bot
 * token. Deletes all duplicate-detection memory (tier 0/1 exact-match via
 * files.file_unique_id, tier 2 perceptual hashes via files.phash/frame_hashes)
 * plus the cross-user dispute surface, in a single transaction.
 *
 * Intentionally does NOT touch `blocked_media` (admin content blocklist) or
 * the `messages` table. Deleting `files` relies on the
 * `messages.file_id ... ON DELETE SET NULL` FK to preserve message history
 * while severing the dedup JOIN.
 *
 * MUST use DELETE (not TRUNCATE) on `files`: TRUNCATE ignores ON DELETE SET NULL.
 */
import { transaction } from "../../db/transactions";
import { logger } from "../../utils/logger";

export interface ClearDedupeResult {
  files: number;
  disputes: number;
  candidates: number;
  whitelist: number;
}

export async function clearDedupeData(): Promise<ClearDedupeResult> {
  return transaction<ClearDedupeResult>(async (client) => {
    // Order respects FKs: dispute tables reference files + messages; delete
    // them before files. dedupe_whitelist also cascades from the files delete,
    // but we delete it explicitly so the returned count is accurate.
    const candidates = await client.query("DELETE FROM dispute_candidates");
    const disputes = await client.query("DELETE FROM dedupe_disputes");
    const whitelist = await client.query("DELETE FROM dedupe_whitelist");
    const files = await client.query("DELETE FROM files");

    const result: ClearDedupeResult = {
      files: files.rowCount ?? 0,
      disputes: disputes.rowCount ?? 0,
      candidates: candidates.rowCount ?? 0,
      whitelist: whitelist.rowCount ?? 0,
    };

    logger.warn("[dedupeAdmin] Cleared duplicate-detection data", result);
    return result;
    // Larger timeout than the default: `DELETE FROM files` may touch a large
    // table (and fires the messages.file_id SET NULL cascade). On timeout the
    // whole wipe rolls back atomically — no partial clean slate — but raise
    // DB_TRANSACTION_TIMEOUT_MS further if a very large dataset still trips it.
  }, 120000);
}
