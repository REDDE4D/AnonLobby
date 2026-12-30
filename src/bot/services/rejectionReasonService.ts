// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { query, queryOne, queryMany } from "../../db";
import { transaction } from "../../db/transactions";
import { RejectionReason } from "../../types/database";
import { logger } from "../../utils/logger";

/**
 * Get all active rejection reasons ordered by display_order
 */
export async function getActiveRejectionReasons(): Promise<RejectionReason[]> {
  return queryMany<RejectionReason>(
    `SELECT * FROM rejection_reasons
     WHERE is_active = true
     ORDER BY display_order ASC`
  );
}

/**
 * Get all rejection reasons (including inactive)
 */
export async function getAllRejectionReasons(): Promise<RejectionReason[]> {
  return queryMany<RejectionReason>(
    `SELECT * FROM rejection_reasons
     ORDER BY display_order ASC`
  );
}

/**
 * Get rejection reason by ID
 */
export async function getRejectionReasonById(
  id: number
): Promise<RejectionReason | null> {
  return queryOne<RejectionReason>(
    "SELECT * FROM rejection_reasons WHERE id = $1",
    [id]
  );
}

/**
 * Get count of active rejection reasons
 */
export async function getActiveReasonCount(): Promise<number> {
  const result = await queryOne<{ count: string }>(
    "SELECT COUNT(*) as count FROM rejection_reasons WHERE is_active = true"
  );
  return parseInt(result?.count || "0", 10);
}

/**
 * Create a new rejection reason
 * Returns null if active limit (10) is exceeded
 */
export async function createRejectionReason(
  reasonText: string,
  createdBy: number
): Promise<RejectionReason | null> {
  // Validate reason text length
  if (reasonText.length < 3 || reasonText.length > 200) {
    logger.warn("Invalid rejection reason text length", {
      length: reasonText.length,
    });
    return null;
  }

  // Check active count limit
  const activeCount = await getActiveReasonCount();
  if (activeCount >= 10) {
    logger.warn("Cannot create rejection reason: active limit reached", {
      activeCount,
    });
    return null;
  }

  try {
    // Get next display order
    const maxOrderResult = await queryOne<{ max: number | null }>(
      "SELECT MAX(display_order) as max FROM rejection_reasons"
    );
    const nextOrder = (maxOrderResult?.max || 0) + 1;

    const reason = await queryOne<RejectionReason>(
      `INSERT INTO rejection_reasons (reason_text, display_order, created_by, is_active)
       VALUES ($1, $2, $3, true)
       RETURNING *`,
      [reasonText, nextOrder, createdBy]
    );

    if (!reason) {
      logger.error("Failed to create rejection reason: database returned null");
      return null;
    }

    logger.info("Created rejection reason", {
      id: reason.id,
      reasonText,
      createdBy,
    });
    return reason;
  } catch (error) {
    logger.error("Error creating rejection reason", {
      error: error instanceof Error ? error.message : error,
      reasonText,
    });
    return null;
  }
}

/**
 * Update a rejection reason's text
 */
export async function updateRejectionReason(
  id: number,
  reasonText: string
): Promise<RejectionReason | null> {
  // Validate reason text length
  if (reasonText.length < 3 || reasonText.length > 200) {
    logger.warn("Invalid rejection reason text length", {
      length: reasonText.length,
    });
    return null;
  }

  try {
    const reason = await queryOne<RejectionReason>(
      `UPDATE rejection_reasons
       SET reason_text = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [reasonText, id]
    );

    if (!reason) {
      logger.warn("Rejection reason not found for update", { id });
      return null;
    }

    logger.info("Updated rejection reason", { id, reasonText });
    return reason;
  } catch (error) {
    logger.error("Error updating rejection reason", {
      error: error instanceof Error ? error.message : error,
      id,
    });
    return null;
  }
}

/**
 * Toggle rejection reason active status
 * Returns null if toggling to active would exceed limit
 */
export async function toggleRejectionReasonStatus(
  id: number
): Promise<RejectionReason | null> {
  try {
    // Get current reason
    const currentReason = await getRejectionReasonById(id);
    if (!currentReason) {
      logger.warn("Rejection reason not found for toggle", { id });
      return null;
    }

    // If activating, check limit
    if (!currentReason.is_active) {
      const activeCount = await getActiveReasonCount();
      if (activeCount >= 10) {
        logger.warn("Cannot activate rejection reason: active limit reached", {
          activeCount,
          id,
        });
        return null;
      }
    }

    const reason = await queryOne<RejectionReason>(
      `UPDATE rejection_reasons
       SET is_active = NOT is_active, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id]
    );

    if (!reason) {
      logger.error("Failed to toggle rejection reason status");
      return null;
    }

    logger.info("Toggled rejection reason status", {
      id,
      newStatus: reason.is_active,
    });
    return reason;
  } catch (error) {
    logger.error("Error toggling rejection reason status", {
      error: error instanceof Error ? error.message : error,
      id,
    });
    return null;
  }
}

/**
 * Delete a rejection reason
 * Returns false if reason has been used
 */
export async function deleteRejectionReason(id: number): Promise<boolean> {
  try {
    // Check if reason has been used
    const usageCount = await queryOne<{ count: string }>(
      "SELECT COUNT(*) as count FROM rejection_reason_usage WHERE reason_id = $1",
      [id]
    );
    const count = parseInt(usageCount?.count || "0", 10);

    if (count > 0) {
      logger.warn("Cannot delete rejection reason: has been used", {
        id,
        usageCount: count,
      });
      return false;
    }

    const result = await query("DELETE FROM rejection_reasons WHERE id = $1", [
      id,
    ]);

    const deleted = (result.rowCount || 0) > 0;
    if (deleted) {
      logger.info("Deleted rejection reason", { id });
    } else {
      logger.warn("Rejection reason not found for deletion", { id });
    }

    return deleted;
  } catch (error) {
    logger.error("Error deleting rejection reason", {
      error: error instanceof Error ? error.message : error,
      id,
    });
    return false;
  }
}

/**
 * Reorder rejection reasons
 */
export async function reorderRejectionReasons(
  orderedIds: number[]
): Promise<void> {
  try {
    for (let i = 0; i < orderedIds.length; i++) {
      await query(
        `UPDATE rejection_reasons
         SET display_order = $1, updated_at = NOW()
         WHERE id = $2`,
        [i + 1, orderedIds[i]]
      );
    }
    logger.info("Reordered rejection reasons", { count: orderedIds.length });
  } catch (error) {
    logger.error("Error reordering rejection reasons", {
      error: error instanceof Error ? error.message : error,
    });
  }
}

/**
 * Track rejection reason usage
 */
export async function trackRejectionReasonUsage(
  reasonId: number | null,
  reasonText: string,
  usedBy: number,
  approvalId: number | null,
  userId: number | null,
  isCustom: boolean
): Promise<void> {
  try {
    await query(
      `INSERT INTO rejection_reason_usage
       (reason_id, reason_text, used_by, approval_id, user_id, is_custom)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [reasonId, reasonText, usedBy, approvalId, userId, isCustom]
    );

    logger.debug("Tracked rejection reason usage", {
      reasonId,
      isCustom,
      usedBy,
    });
  } catch (error) {
    // Non-fatal error - log but don't throw
    logger.error("Error tracking rejection reason usage", {
      error: error instanceof Error ? error.message : error,
      reasonId,
      isCustom,
    });
  }
}

/**
 * Get rejection reason statistics
 */
export interface RejectionReasonStats {
  id: number | null;
  reason_text: string;
  usage_count: number;
  percentage: number;
  is_custom: boolean;
}

export async function getRejectionReasonStats(): Promise<
  RejectionReasonStats[]
> {
  try {
    const results = await queryMany<{
      reason_id: number | null;
      reason_text: string;
      usage_count: string;
      is_custom: boolean;
    }>(
      `SELECT
        reason_id,
        reason_text,
        COUNT(*) as usage_count,
        is_custom
       FROM rejection_reason_usage
       GROUP BY reason_id, reason_text, is_custom
       ORDER BY usage_count DESC, reason_text ASC`
    );

    // Calculate total for percentages
    const total = results.reduce(
      (sum, r) => sum + parseInt(r.usage_count, 10),
      0
    );

    return results.map((r) => {
      const count = parseInt(r.usage_count, 10);
      return {
        id: r.reason_id,
        reason_text: r.reason_text,
        usage_count: count,
        percentage: total > 0 ? (count / total) * 100 : 0,
        is_custom: r.is_custom,
      };
    });
  } catch (error) {
    logger.error("Error getting rejection reason stats", {
      error: error instanceof Error ? error.message : error,
    });
    return [];
  }
}

/**
 * Get recent rejection history
 */
export interface RejectionHistory {
  id: number;
  reason_text: string;
  used_by: number | null;
  used_at: Date;
  approval_id: number | null;
  user_id: number | null;
  is_custom: boolean;
  admin_alias: string | null;
  admin_username: string | null;
}

export async function getRecentRejectionHistory(
  limit: number = 20
): Promise<RejectionHistory[]> {
  try {
    return queryMany<RejectionHistory>(
      `SELECT
        rru.id,
        rru.reason_text,
        rru.used_by,
        rru.used_at,
        rru.approval_id,
        rru.user_id,
        rru.is_custom,
        u.alias as admin_alias,
        u.username as admin_username
       FROM rejection_reason_usage rru
       LEFT JOIN users u ON rru.used_by = u.telegram_id
       ORDER BY rru.used_at DESC
       LIMIT $1`,
      [limit]
    );
  } catch (error) {
    logger.error("Error getting recent rejection history", {
      error: error instanceof Error ? error.message : error,
    });
    return [];
  }
}

// ============================================================
// Custom Reason Mapping
// ============================================================

/**
 * Compute bigrams (character pairs) from a string
 */
function getBigrams(str: string): Set<string> {
  const bigrams = new Set<string>();
  for (let i = 0; i < str.length - 1; i++) {
    bigrams.add(str.substring(i, i + 2));
  }
  return bigrams;
}

/**
 * Compute Sorensen-Dice coefficient between two strings (0.0 – 1.0)
 */
function diceCoefficient(a: string, b: string): number {
  if (a === b) return 1.0;
  if (a.length < 2 || b.length < 2) return 0.0;

  const bigramsA = getBigrams(a);
  const bigramsB = getBigrams(b);

  let intersection = 0;
  for (const bigram of bigramsA) {
    if (bigramsB.has(bigram)) intersection++;
  }

  return (2 * intersection) / (bigramsA.size + bigramsB.size);
}

export interface SimilaritySuggestion {
  presetId: number;
  presetText: string;
  score: number;
}

/**
 * Compute similarity suggestions for a custom reason against preset reasons.
 * Returns top 5 matches with score > 0.1, sorted by descending score.
 */
export function computeSimilaritySuggestions(
  customText: string,
  presetReasons: Array<{ id: number; reason_text: string }>
): SimilaritySuggestion[] {
  return presetReasons
    .map((preset) => ({
      presetId: preset.id,
      presetText: preset.reason_text,
      score: diceCoefficient(
        customText.toLowerCase(),
        preset.reason_text.toLowerCase()
      ),
    }))
    .filter((s) => s.score > 0.1)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

export interface UnmappedCustomReason {
  reason_text: string;
  usage_count: number;
  first_used_at: Date;
  last_used_at: Date;
}

/**
 * Get all unmapped custom rejection reasons, grouped by text.
 */
export async function getUnmappedCustomReasons(): Promise<
  UnmappedCustomReason[]
> {
  try {
    return queryMany<UnmappedCustomReason>(
      `SELECT
        reason_text,
        COUNT(*)::int as usage_count,
        MIN(used_at) as first_used_at,
        MAX(used_at) as last_used_at
       FROM rejection_reason_usage
       WHERE is_custom = true AND reason_id IS NULL
       GROUP BY reason_text
       ORDER BY COUNT(*) DESC, reason_text ASC`
    );
  } catch (error) {
    logger.error("Error getting unmapped custom reasons", {
      error: error instanceof Error ? error.message : error,
    });
    return [];
  }
}

/**
 * Map all usage records with a given custom text to a preset reason.
 * Updates reason_id, reason_text (to preset text), and is_custom = false.
 * Returns the number of records updated.
 */
export async function mapCustomReasonToPreset(
  customText: string,
  presetReasonId: number
): Promise<number> {
  return mapMultipleCustomReasonsToPreset([customText], presetReasonId);
}

/**
 * Map multiple custom reason texts to a single preset reason in one transaction.
 * Returns the total number of records updated.
 */
export async function mapMultipleCustomReasonsToPreset(
  customTexts: string[],
  presetReasonId: number
): Promise<number> {
  if (customTexts.length === 0) return 0;

  return transaction(async (client) => {
    // Verify the preset reason exists
    const presetResult = await client.query(
      "SELECT id, reason_text FROM rejection_reasons WHERE id = $1",
      [presetReasonId]
    );

    if (presetResult.rows.length === 0) {
      throw new Error("Preset reason not found");
    }

    const presetText = presetResult.rows[0].reason_text;

    // Update all matching usage records for any of the custom texts
    const result = await client.query(
      `UPDATE rejection_reason_usage
       SET reason_id = $1, is_custom = false, reason_text = $2
       WHERE reason_text = ANY($3) AND is_custom = true AND reason_id IS NULL`,
      [presetReasonId, presetText, customTexts]
    );

    logger.info("Mapped custom rejection reasons to preset", {
      customTexts,
      presetReasonId,
      presetText,
      recordsUpdated: result.rowCount,
    });

    return result.rowCount || 0;
  });
}
