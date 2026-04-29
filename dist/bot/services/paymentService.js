"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_ARCHIVE_PRICING_RATES = void 0;
exports.getArchivePricingRates = getArchivePricingRates;
exports.isVouchersEnabled = isVouchersEnabled;
exports.isArchivePaymentsEnabled = isArchivePaymentsEnabled;
exports.calculateArchivePrice = calculateArchivePrice;
exports.getLastArchivePurchase = getLastArchivePurchase;
exports.getArchiveFileCountsSince = getArchiveFileCountsSince;
exports.createArchivePurchase = createArchivePurchase;
exports.completePurchase = completePurchase;
exports.getPurchaseByInvoicePayload = getPurchaseByInvoicePayload;
exports.updatePurchaseStatus = updatePurchaseStatus;
exports.createVoucherPurchase = createVoucherPurchase;
exports.listPurchases = listPurchases;
exports.countPurchases = countPurchases;
exports.getPurchaseStats = getPurchaseStats;
exports.getPurchaseById = getPurchaseById;
exports.markPurchaseRefunded = markPurchaseRefunded;
exports.cancelPurchase = cancelPurchase;
const db_1 = require("../../db");
const logger_1 = require("../../utils/logger");
const settingsManager_1 = require("../../utils/settingsManager");
const rankService_1 = require("./rankService");
/**
 * Payment service - handles archive purchase pricing and tracking
 */
// Default pricing rates per category (stars per N files, rounded up)
// These are the fallback values if the database setting is not available
exports.DEFAULT_ARCHIVE_PRICING_RATES = {
    photo: { stars: 1, perFiles: 10 },
    video: { stars: 1, perFiles: 5 },
    document: { stars: 1, perFiles: 10 },
    audio: { stars: 1, perFiles: 10 },
    voice: { stars: 1, perFiles: 20 },
    animation: { stars: 1, perFiles: 10 },
    sticker: { stars: 1, perFiles: 20 },
    video_note: { stars: 1, perFiles: 20 },
};
/**
 * Get the current archive pricing rates from settings, falling back to defaults
 */
function getArchivePricingRates() {
    try {
        const rates = settingsManager_1.settingsManager.get("archive_pricing_rates");
        if (rates && typeof rates === "object") {
            return rates;
        }
    }
    catch {
        // Fall back to defaults
    }
    return exports.DEFAULT_ARCHIVE_PRICING_RATES;
}
/**
 * Check if voucher redemption is enabled
 */
function isVouchersEnabled() {
    return settingsManager_1.settingsManager.get("archive_vouchers_enabled") === true;
}
/**
 * Check if archive payments are enabled (via settings, falling back to config)
 */
function isArchivePaymentsEnabled() {
    return settingsManager_1.settingsManager.get("archive_payments_enabled") === true;
}
/**
 * Calculate archive purchase price based on file counts
 * Now applies rank-based discounts (5% to 60% off based on user rank)
 *
 * @param fileCounts - Record of media types to counts (from getArchiveFileCounts)
 * @param reputation - User's reputation score (optional - if provided, applies rank discount)
 * @returns Price breakdown, original total, discount info, and final total
 */
function calculateArchivePrice(fileCounts, reputation) {
    const rates = getArchivePricingRates();
    const breakdown = {};
    let baseTotal = 0;
    // Calculate base price without discount
    for (const [type, count] of Object.entries(fileCounts)) {
        if (count === 0)
            continue;
        const rate = rates[type];
        if (!rate)
            continue;
        // Calculate price: ceil(count / perFiles) * stars
        const price = Math.ceil(count / rate.perFiles) * rate.stars;
        breakdown[type] = price;
        baseTotal += price;
    }
    // Apply rank-based discount if reputation provided
    let discountPercent = 0;
    let discountAmount = 0;
    let finalTotal = baseTotal;
    if (reputation !== undefined) {
        discountPercent = (0, rankService_1.getArchiveDiscountForRank)(reputation);
        if (discountPercent > 0) {
            discountAmount = Math.floor(baseTotal * (discountPercent / 100));
            finalTotal = baseTotal - discountAmount;
            // Ensure minimum price of 1 star
            if (finalTotal < 1 && baseTotal > 0) {
                finalTotal = 1;
                discountAmount = baseTotal - 1;
            }
        }
    }
    return {
        breakdown,
        baseTotal,
        discountPercent,
        discountAmount,
        total: finalTotal,
    };
}
/**
 * Get user's last completed archive purchase
 *
 * @param userId - User ID
 * @returns Purchase record or null if no purchases
 */
async function getLastArchivePurchase(userId) {
    try {
        return await (0, db_1.queryOne)(`SELECT * FROM archive_purchases
       WHERE user_id = $1
         AND delivery_status = 'completed'
       ORDER BY created_at DESC
       LIMIT 1`, [userId]);
    }
    catch (error) {
        logger_1.logger.error("Error getting last archive purchase", { error, userId });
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
async function getArchiveFileCountsSince(cutoffTimestamp) {
    try {
        const result = await (0, db_1.queryMany)(`SELECT
        m.type,
        COUNT(*) as count
      FROM messages m
      JOIN files f ON m.file_id = f.id
      WHERE m.file_id IS NOT NULL
        AND m.type != 'text'
        AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
        AND m.created_at > $1
      GROUP BY m.type
      ORDER BY m.type ASC`, [cutoffTimestamp]);
        const counts = {};
        for (const row of result) {
            counts[row.type] = parseInt(row.count, 10);
        }
        return counts;
    }
    catch (error) {
        logger_1.logger.error("Error getting archive file counts since timestamp", {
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
async function createArchivePurchase(params) {
    try {
        return await (0, db_1.queryOne)(`INSERT INTO archive_purchases (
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
      RETURNING *`, [
            params.userId,
            params.purchaseType,
            JSON.stringify(params.priceBreakdown),
            params.totalStars,
            JSON.stringify(params.fileCounts),
            params.cutoffTimestamp || null,
            params.invoicePayload,
            params.purchasedCategory || null,
        ]);
    }
    catch (error) {
        logger_1.logger.error("Error creating archive purchase", { error, params });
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
async function completePurchase(purchaseId, telegramPaymentChargeId) {
    try {
        // Update purchase record
        const purchase = await (0, db_1.queryOne)(`UPDATE archive_purchases
       SET delivery_status = 'completed',
           delivered_at = NOW(),
           telegram_payment_charge_id = $2
       WHERE id = $1
       RETURNING *`, [purchaseId, telegramPaymentChargeId]);
        if (!purchase) {
            logger_1.logger.error("Purchase not found for completion", { purchaseId });
            return null;
        }
        // Update user's last purchase timestamp
        await (0, db_1.query)(`UPDATE users
       SET last_archive_purchase_at = NOW()
       WHERE id = $1`, [purchase.user_id]);
        logger_1.logger.info("Purchase completed successfully", {
            purchaseId,
            userId: purchase.user_id,
            purchaseType: purchase.purchase_type,
        });
        return purchase;
    }
    catch (error) {
        logger_1.logger.error("Error completing purchase", {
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
async function getPurchaseByInvoicePayload(invoicePayload) {
    try {
        return await (0, db_1.queryOne)(`SELECT * FROM archive_purchases WHERE invoice_payload = $1`, [invoicePayload]);
    }
    catch (error) {
        logger_1.logger.error("Error getting purchase by invoice payload", {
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
async function updatePurchaseStatus(purchaseId, status, error) {
    try {
        return await (0, db_1.queryOne)(`UPDATE archive_purchases
       SET delivery_status = $2,
           delivery_error = $3
       WHERE id = $1
       RETURNING *`, [purchaseId, status, error || null]);
    }
    catch (error) {
        logger_1.logger.error("Error updating purchase status", {
            error,
            purchaseId,
            status,
        });
        throw error;
    }
}
/**
 * Create voucher-based archive purchase (bypasses payment)
 *
 * @param params - Purchase parameters including voucher
 * @returns Created purchase record
 */
async function createVoucherPurchase(params) {
    try {
        return await (0, db_1.queryOne)(`INSERT INTO archive_purchases (
        user_id,
        purchase_type,
        price_breakdown,
        total_stars,
        file_counts,
        cutoff_timestamp,
        invoice_payload,
        telegram_payment_charge_id,
        purchased_category,
        voucher_id,
        delivery_status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, '', $8, $9, 'delivering')
      RETURNING *`, [
            params.userId,
            params.purchaseType,
            JSON.stringify({}), // Empty price breakdown for free purchase
            0, // Zero stars for voucher purchase
            JSON.stringify(params.fileCounts),
            params.cutoffTimestamp || null,
            JSON.stringify({
                voucher: true,
                userId: params.userId,
                purchaseType: params.purchaseType,
                timestamp: Date.now(),
            }),
            params.purchasedCategory || null,
            params.voucherId,
        ]);
    }
    catch (error) {
        logger_1.logger.error("Error creating voucher purchase", { error, params });
        throw error;
    }
}
/**
 * List purchases with optional filters, joined with user data
 */
async function listPurchases(filters) {
    const conditions = [];
    const params = [];
    let paramIdx = 1;
    if (filters.status) {
        conditions.push(`ap.delivery_status = $${paramIdx++}`);
        params.push(filters.status);
    }
    if (filters.type) {
        conditions.push(`ap.purchase_type = $${paramIdx++}`);
        params.push(filters.type);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    params.push(filters.limit);
    params.push(filters.offset);
    return (0, db_1.queryMany)(`SELECT ap.*,
            u.alias AS buyer_alias,
            u.telegram_id AS buyer_telegram_id
     FROM archive_purchases ap
     LEFT JOIN users u ON ap.user_id = u.id
     ${where}
     ORDER BY ap.created_at DESC
     LIMIT $${paramIdx++} OFFSET $${paramIdx++}`, params);
}
/**
 * Count purchases matching filters (for pagination)
 */
async function countPurchases(filters) {
    const conditions = [];
    const params = [];
    let paramIdx = 1;
    if (filters.status) {
        conditions.push(`delivery_status = $${paramIdx++}`);
        params.push(filters.status);
    }
    if (filters.type) {
        conditions.push(`purchase_type = $${paramIdx++}`);
        params.push(filters.type);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    return (0, db_1.queryCount)(`SELECT COUNT(*) AS count FROM archive_purchases ${where}`, params);
}
/**
 * Get aggregate purchase statistics
 */
async function getPurchaseStats() {
    const [statusCounts, starsEarned, starsRefunded] = await Promise.all([
        (0, db_1.queryMany)(`SELECT delivery_status, COUNT(*) AS count
       FROM archive_purchases
       GROUP BY delivery_status`),
        (0, db_1.queryOne)(`SELECT COALESCE(SUM(total_stars), 0) AS total
       FROM archive_purchases
       WHERE delivery_status IN ('completed', 'delivering') AND voucher_id IS NULL`),
        (0, db_1.queryOne)(`SELECT COALESCE(SUM(total_stars), 0) AS total
       FROM archive_purchases
       WHERE delivery_status = 'refunded'`),
    ]);
    const counts = {};
    for (const row of statusCounts) {
        counts[row.delivery_status] = parseInt(row.count, 10);
    }
    return {
        completed: counts["completed"] || 0,
        refunded: counts["refunded"] || 0,
        pending: counts["pending"] || 0,
        failed: counts["failed"] || 0,
        delivering: counts["delivering"] || 0,
        cancelled: counts["cancelled"] || 0,
        totalStarsEarned: parseInt(starsEarned?.total || "0", 10),
        totalStarsRefunded: parseInt(starsRefunded?.total || "0", 10),
    };
}
/**
 * Get a single purchase by ID with joined user data
 */
async function getPurchaseById(purchaseId) {
    return (0, db_1.queryOne)(`SELECT ap.*,
            u.alias AS buyer_alias,
            u.telegram_id AS buyer_telegram_id
     FROM archive_purchases ap
     LEFT JOIN users u ON ap.user_id = u.id
     WHERE ap.id = $1`, [purchaseId]);
}
/**
 * Mark a purchase as refunded in the database
 */
async function markPurchaseRefunded(purchaseId, adminId, reason) {
    return (0, db_1.queryOne)(`UPDATE archive_purchases
     SET delivery_status = 'refunded',
         refunded_at = NOW(),
         refunded_by_admin_id = $2,
         refund_reason = $3
     WHERE id = $1
     RETURNING *`, [purchaseId, adminId, reason || null]);
}
/**
 * Cancel a pending purchase (no payment was made, just discard the record)
 */
async function cancelPurchase(purchaseId) {
    return (0, db_1.queryOne)(`UPDATE archive_purchases
     SET delivery_status = 'cancelled'
     WHERE id = $1 AND delivery_status = 'pending'
     RETURNING *`, [purchaseId]);
}
