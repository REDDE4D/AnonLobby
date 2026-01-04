import { query, queryOne, queryMany } from "../../db";
import { MessageType } from "../../types/database";
import { logger } from "../../utils/logger";

/**
 * Payment service - handles archive purchase pricing and tracking
 */

// Pricing rates per category (stars per N files, rounded up)
export const ARCHIVE_PRICING_RATES = {
  photo: { stars: 1, perFiles: 10 },
  video: { stars: 1, perFiles: 5 }, // Premium rate for videos
  document: { stars: 1, perFiles: 10 },
  audio: { stars: 1, perFiles: 10 },
  voice: { stars: 1, perFiles: 20 },
  animation: { stars: 1, perFiles: 10 }, // GIFs
  sticker: { stars: 1, perFiles: 20 },
  video_note: { stars: 1, perFiles: 20 },
} as const;

/**
 * Calculate archive purchase price based on file counts
 *
 * @param fileCounts - Record of media types to counts (from getArchiveFileCounts)
 * @returns Price breakdown and total stars
 */
export function calculateArchivePrice(fileCounts: Record<string, number>): {
  breakdown: Record<string, number>;
  total: number;
} {
  const breakdown: Record<string, number> = {};
  let total = 0;

  for (const [type, count] of Object.entries(fileCounts)) {
    if (count === 0) continue;

    const rate = ARCHIVE_PRICING_RATES[type as keyof typeof ARCHIVE_PRICING_RATES];
    if (!rate) continue;

    // Calculate price: ceil(count / perFiles) * stars
    const price = Math.ceil(count / rate.perFiles) * rate.stars;
    breakdown[type] = price;
    total += price;
  }

  return { breakdown, total };
}

/**
 * Get user's last completed archive purchase
 *
 * @param userId - User ID
 * @returns Purchase record or null if no purchases
 */
export async function getLastArchivePurchase(userId: number): Promise<any | null> {
  try {
    return await queryOne(
      `SELECT * FROM archive_purchases
       WHERE user_id = $1
         AND delivery_status = 'completed'
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId]
    );
  } catch (error) {
    logger.error("Error getting last archive purchase", { error, userId });
    throw error;
  }
}

/**
 * Get file counts for files created after a cutoff timestamp
 * Used for incremental purchases
 *
 * @param cutoffTimestamp - Only count files created after this timestamp
 * @returns Record of media types to counts (same format as getArchiveFileCounts)
 */
export async function getArchiveFileCountsSince(
  cutoffTimestamp: Date
): Promise<Record<string, number>> {
  try {
    const result = await queryMany<{ type: MessageType; count: string }>(
      `SELECT
        m.type,
        COUNT(*) as count
      FROM messages m
      JOIN files f ON m.file_id = f.id
      WHERE m.file_id IS NOT NULL
        AND m.type != 'text'
        AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
        AND m.created_at > $1
      GROUP BY m.type
      ORDER BY m.type ASC`,
      [cutoffTimestamp]
    );

    const counts: Record<string, number> = {};
    for (const row of result) {
      counts[row.type] = parseInt(row.count, 10);
    }

    return counts;
  } catch (error) {
    logger.error("Error getting archive file counts since timestamp", {
      error,
      cutoffTimestamp,
    });
    throw error;
  }
}

/**
 * Create archive purchase record
 *
 * @param params - Purchase parameters
 * @returns Created purchase record
 */
export async function createArchivePurchase(params: {
  userId: number;
  purchaseType: "full" | "incremental" | "category";
  priceBreakdown: Record<string, number>;
  totalStars: number;
  fileCounts: Record<string, number>;
  cutoffTimestamp?: Date;
  invoicePayload: string;
  purchasedCategory?: string;
}): Promise<any> {
  try {
    return await queryOne(
      `INSERT INTO archive_purchases (
        user_id,
        purchase_type,
        price_breakdown,
        total_stars,
        file_counts,
        cutoff_timestamp,
        invoice_payload,
        telegram_payment_charge_id,
        purchased_category
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, '', $8)
      RETURNING *`,
      [
        params.userId,
        params.purchaseType,
        JSON.stringify(params.priceBreakdown),
        params.totalStars,
        JSON.stringify(params.fileCounts),
        params.cutoffTimestamp || null,
        params.invoicePayload,
        params.purchasedCategory || null,
      ]
    );
  } catch (error) {
    logger.error("Error creating archive purchase", { error, params });
    throw error;
  }
}

/**
 * Mark purchase as completed and update user's last purchase timestamp
 *
 * @param purchaseId - Purchase record ID
 * @param telegramPaymentChargeId - Telegram payment charge ID
 * @returns Updated purchase record
 */
export async function completePurchase(
  purchaseId: number,
  telegramPaymentChargeId: string
): Promise<any> {
  try {
    // Update purchase record
    const purchase = await queryOne(
      `UPDATE archive_purchases
       SET delivery_status = 'completed',
           delivered_at = NOW(),
           telegram_payment_charge_id = $2
       WHERE id = $1
       RETURNING *`,
      [purchaseId, telegramPaymentChargeId]
    );

    if (!purchase) {
      logger.error("Purchase not found for completion", { purchaseId });
      return null;
    }

    // Update user's last purchase timestamp
    await query(
      `UPDATE users
       SET last_archive_purchase_at = NOW()
       WHERE id = $1`,
      [purchase.user_id]
    );

    logger.info("Purchase completed successfully", {
      purchaseId,
      userId: purchase.user_id,
      purchaseType: purchase.purchase_type,
    });

    return purchase;
  } catch (error) {
    logger.error("Error completing purchase", {
      error,
      purchaseId,
      telegramPaymentChargeId,
    });
    throw error;
  }
}

/**
 * Get purchase record by invoice payload
 *
 * @param invoicePayload - Invoice payload string
 * @returns Purchase record or null
 */
export async function getPurchaseByInvoicePayload(
  invoicePayload: string
): Promise<any | null> {
  try {
    return await queryOne(
      `SELECT * FROM archive_purchases WHERE invoice_payload = $1`,
      [invoicePayload]
    );
  } catch (error) {
    logger.error("Error getting purchase by invoice payload", {
      error,
      invoicePayload,
    });
    throw error;
  }
}

/**
 * Update purchase delivery status
 *
 * @param purchaseId - Purchase record ID
 * @param status - New delivery status
 * @param error - Optional error message if status is 'failed'
 * @returns Updated purchase record
 */
export async function updatePurchaseStatus(
  purchaseId: number,
  status: "pending" | "delivering" | "completed" | "failed",
  error?: string
): Promise<any> {
  try {
    return await queryOne(
      `UPDATE archive_purchases
       SET delivery_status = $2,
           delivery_error = $3
       WHERE id = $1
       RETURNING *`,
      [purchaseId, status, error || null]
    );
  } catch (error) {
    logger.error("Error updating purchase status", {
      error,
      purchaseId,
      status,
    });
    throw error;
  }
}
