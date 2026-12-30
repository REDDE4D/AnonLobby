// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { queryOne } from "../../db";

/**
 * Canonical ordering: file_id_a < file_id_b (matches DB CHECK constraint).
 */
function canonical(a: number, b: number): [number, number] {
  return a < b ? [a, b] : [b, a];
}

/**
 * Returns true if the (unordered) pair has been whitelisted as not-a-duplicate.
 */
export async function isWhitelisted(fileIdA: number, fileIdB: number): Promise<boolean> {
  if (fileIdA === fileIdB) return false;
  const [lo, hi] = canonical(fileIdA, fileIdB);
  const row = await queryOne<{ id: number }>(
    `SELECT id FROM dedupe_whitelist WHERE file_id_a = $1 AND file_id_b = $2 LIMIT 1`,
    [lo, hi]
  );
  return row !== null;
}

/**
 * Add a (unordered) pair to the whitelist. No-op on conflict.
 */
export async function addWhitelistPair(
  fileIdA: number,
  fileIdB: number,
  whitelistedByUserId: number | null
): Promise<void> {
  if (fileIdA === fileIdB) {
    throw new Error("Cannot whitelist a file against itself (same file)");
  }
  const [lo, hi] = canonical(fileIdA, fileIdB);
  await queryOne(
    `INSERT INTO dedupe_whitelist (file_id_a, file_id_b, whitelisted_by_user_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (file_id_a, file_id_b) DO NOTHING
     RETURNING id`,
    [lo, hi, whitelistedByUserId]
  );
}
