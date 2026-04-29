"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateVoucherCode = generateVoucherCode;
exports.createVouchers = createVouchers;
exports.validateVoucherById = validateVoucherById;
exports.validateVoucher = validateVoucher;
exports.redeemVoucher = redeemVoucher;
exports.listVouchers = listVouchers;
exports.revokeVoucher = revokeVoucher;
exports.getVoucherByCode = getVoucherByCode;
exports.getVoucherRedemptionHistory = getVoucherRedemptionHistory;
exports.expireOldVouchers = expireOldVouchers;
exports.countVouchers = countVouchers;
exports.getVoucherById = getVoucherById;
exports.getVoucherStats = getVoucherStats;
const db_1 = require("../../db");
const transactions_1 = require("../../db/transactions");
const logger_1 = require("../../utils/logger");
const crypto = __importStar(require("crypto"));
/**
 * Voucher Service - Handles voucher code generation, validation, and redemption
 */
// Character set for voucher codes (excludes ambiguous chars: 0/O, 1/I/l)
const VOUCHER_CHARSET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const VOUCHER_LENGTH = 12;
const VOUCHER_FORMAT_REGEX = /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i;
/**
 * Generate random voucher code
 * Format: XXXX-XXXX-XXXX (12 alphanumeric chars, grouped for readability)
 * Uses crypto.randomBytes for cryptographically secure generation
 */
function generateVoucherCode() {
    let code = "";
    // Generate 12 random characters
    for (let i = 0; i < VOUCHER_LENGTH; i++) {
        const randomByte = crypto.randomBytes(1)[0];
        const charIndex = randomByte % VOUCHER_CHARSET.length;
        code += VOUCHER_CHARSET[charIndex];
    }
    // Format as XXXX-XXXX-XXXX
    return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}`;
}
/**
 * Create one or more vouchers
 * @param createdByUserId - Admin user ID creating the voucher
 * @param count - Number of vouchers to generate (default: 1)
 * @param expiresInDays - Days until expiration (null = never expires)
 * @param notes - Optional admin notes
 * @returns Array of created voucher records
 */
async function createVouchers(params) {
    const { createdByUserId, count = 1, expiresInDays, notes, } = params;
    try {
        const vouchers = [];
        const codes = [];
        // Calculate expiration date if specified
        let expiresAt = null;
        if (expiresInDays !== undefined && expiresInDays > 0) {
            expiresAt = new Date();
            expiresAt.setDate(expiresAt.getDate() + expiresInDays);
        }
        // Generate unique codes
        const maxRetries = count * 10; // Safety limit
        let retries = 0;
        while (codes.length < count && retries < maxRetries) {
            const code = generateVoucherCode();
            // Check if code already exists (extremely unlikely but handle gracefully)
            const existing = await (0, db_1.queryOne)("SELECT id FROM archive_vouchers WHERE LOWER(code) = LOWER($1)", [code]);
            if (!existing) {
                codes.push(code);
            }
            else {
                logger_1.logger.warn("Voucher code collision detected, regenerating", { code });
                retries++;
            }
        }
        if (codes.length < count) {
            throw new Error(`Failed to generate ${count} unique voucher codes after ${maxRetries} attempts`);
        }
        // Insert all vouchers in a single transaction
        await (0, transactions_1.transaction)(async (client) => {
            for (const code of codes) {
                const voucher = await client.query(`INSERT INTO archive_vouchers (
            code,
            created_by_user_id,
            expires_at,
            notes
          ) VALUES ($1, $2, $3, $4)
          RETURNING *`, [code, createdByUserId, expiresAt, notes]);
                vouchers.push(voucher.rows[0]);
            }
        });
        logger_1.logger.info("Vouchers created successfully", {
            count: vouchers.length,
            createdBy: createdByUserId,
            expiresInDays,
        });
        return vouchers;
    }
    catch (error) {
        logger_1.logger.error("Error creating vouchers", { error, params });
        throw error;
    }
}
/**
 * Validate voucher by ID for redemption
 * Checks: exists, not expired, not redeemed, not revoked
 * @returns { valid: boolean, voucher?: VoucherRecord, error?: string }
 */
async function validateVoucherById(voucherId) {
    try {
        // Fetch voucher by ID
        const voucher = await (0, db_1.queryOne)("SELECT * FROM archive_vouchers WHERE id = $1", [voucherId]);
        if (!voucher) {
            return {
                valid: false,
                error: "Voucher not found",
            };
        }
        // Check status
        if (voucher.status === "redeemed") {
            return {
                valid: false,
                error: "This voucher has already been redeemed",
            };
        }
        if (voucher.status === "revoked") {
            return {
                valid: false,
                error: "This voucher has been revoked",
            };
        }
        if (voucher.status === "expired") {
            return {
                valid: false,
                error: "This voucher has expired",
            };
        }
        // Check expiration (real-time check)
        if (voucher.expires_at) {
            const now = new Date();
            const expiresAt = new Date(voucher.expires_at);
            if (now > expiresAt) {
                return {
                    valid: false,
                    error: "This voucher has expired",
                };
            }
        }
        // Valid voucher
        return {
            valid: true,
            voucher,
        };
    }
    catch (error) {
        logger_1.logger.error("Error validating voucher by ID", { error, voucherId });
        return {
            valid: false,
            error: "An error occurred while validating the voucher",
        };
    }
}
/**
 * Validate voucher for redemption
 * Checks: exists, case-insensitive match, not expired, not redeemed, not revoked
 * @returns { valid: boolean, voucher?: VoucherRecord, error?: string }
 */
async function validateVoucher(code) {
    try {
        // Normalize code (trim and uppercase)
        const normalizedCode = code.trim().toUpperCase();
        // Debug logging
        logger_1.logger.debug("Validating voucher code", {
            original: code,
            normalized: normalizedCode,
            length: normalizedCode.length,
            charCodes: Array.from(normalizedCode).map(c => c.charCodeAt(0)),
        });
        // Basic format validation
        if (!VOUCHER_FORMAT_REGEX.test(normalizedCode)) {
            logger_1.logger.warn("Voucher code format validation failed", {
                code: normalizedCode,
                regex: VOUCHER_FORMAT_REGEX.toString(),
            });
            return {
                valid: false,
                error: "Invalid voucher code format. Expected format: XXXX-XXXX-XXXX",
            };
        }
        // Fetch voucher (case-insensitive)
        const voucher = await (0, db_1.queryOne)("SELECT * FROM archive_vouchers WHERE LOWER(code) = LOWER($1)", [normalizedCode]);
        if (!voucher) {
            return {
                valid: false,
                error: "Voucher code not found",
            };
        }
        // Check status
        if (voucher.status === "redeemed") {
            return {
                valid: false,
                error: "This voucher has already been redeemed",
            };
        }
        if (voucher.status === "revoked") {
            return {
                valid: false,
                error: "This voucher has been revoked",
            };
        }
        if (voucher.status === "expired") {
            return {
                valid: false,
                error: "This voucher has expired",
            };
        }
        // Check expiration (real-time check)
        if (voucher.expires_at) {
            const now = new Date();
            const expiresAt = new Date(voucher.expires_at);
            if (now > expiresAt) {
                return {
                    valid: false,
                    error: "This voucher has expired",
                };
            }
        }
        // Valid voucher
        return {
            valid: true,
            voucher,
        };
    }
    catch (error) {
        logger_1.logger.error("Error validating voucher", { error, code });
        return {
            valid: false,
            error: "Failed to validate voucher code. Please try again.",
        };
    }
}
/**
 * Redeem voucher for a purchase
 * Atomically updates voucher status and links to purchase
 * @returns Updated voucher record or null if redemption failed
 */
async function redeemVoucher(voucherId, userId, purchaseId) {
    try {
        let redeemedVoucher = null;
        await (0, transactions_1.transaction)(async (client) => {
            // Lock voucher row and re-validate (prevent race conditions)
            const voucher = await client.query(`SELECT * FROM archive_vouchers
         WHERE id = $1 AND status = 'unused'
         FOR UPDATE`, [voucherId]);
            if (!voucher.rows.length) {
                throw new Error("Voucher is no longer available for redemption");
            }
            const voucherData = voucher.rows[0];
            // Re-check expiration
            if (voucherData.expires_at) {
                const now = new Date();
                const expiresAt = new Date(voucherData.expires_at);
                if (now > expiresAt) {
                    throw new Error("Voucher has expired");
                }
            }
            // Update voucher status
            const updated = await client.query(`UPDATE archive_vouchers
         SET status = 'redeemed',
             redeemed_by_user_id = $2,
             redeemed_at = NOW(),
             purchase_id = $3
         WHERE id = $1
         RETURNING *`, [voucherId, userId, purchaseId]);
            redeemedVoucher = updated.rows[0];
        });
        logger_1.logger.info("Voucher redeemed successfully", {
            voucherId,
            userId,
            purchaseId,
        });
        return redeemedVoucher;
    }
    catch (error) {
        logger_1.logger.error("Error redeeming voucher", { error, voucherId, userId, purchaseId });
        return null;
    }
}
/**
 * List vouchers with optional filters
 * @param filters - Optional status, createdBy, redeemedBy filters
 * @param limit - Max results (default: 50)
 * @param offset - Pagination offset (default: 0)
 */
async function listVouchers(filters) {
    try {
        const { status, createdBy, redeemedBy, limit = 50, offset = 0, } = filters || {};
        let sql = `
      SELECT v.*,
        creator.alias as creator_alias,
        redeemer.alias as redeemer_alias
      FROM archive_vouchers v
      LEFT JOIN users creator ON v.created_by_user_id = creator.id
      LEFT JOIN users redeemer ON v.redeemed_by_user_id = redeemer.id
      WHERE 1=1
    `;
        const params = [];
        if (status) {
            params.push(status);
            sql += ` AND v.status = $${params.length}`;
        }
        if (createdBy) {
            params.push(createdBy);
            sql += ` AND v.created_by_user_id = $${params.length}`;
        }
        if (redeemedBy) {
            params.push(redeemedBy);
            sql += ` AND v.redeemed_by_user_id = $${params.length}`;
        }
        sql += ` ORDER BY v.created_at DESC`;
        params.push(limit);
        sql += ` LIMIT $${params.length}`;
        params.push(offset);
        sql += ` OFFSET $${params.length}`;
        return await (0, db_1.queryMany)(sql, params);
    }
    catch (error) {
        logger_1.logger.error("Error listing vouchers", { error, filters });
        throw error;
    }
}
/**
 * Revoke an unused voucher
 * @returns true if revoked, false if already used/revoked
 */
async function revokeVoucher(voucherId) {
    try {
        const result = await (0, db_1.queryOne)(`UPDATE archive_vouchers
       SET status = 'revoked'
       WHERE id = $1 AND status = 'unused'
       RETURNING *`, [voucherId]);
        if (!result) {
            logger_1.logger.warn("Cannot revoke voucher - not unused", { voucherId });
            return false;
        }
        logger_1.logger.info("Voucher revoked successfully", { voucherId });
        return true;
    }
    catch (error) {
        logger_1.logger.error("Error revoking voucher", { error, voucherId });
        throw error;
    }
}
/**
 * Get voucher by code
 * @param code - Voucher code (case-insensitive)
 * @returns Voucher record or null
 */
async function getVoucherByCode(code) {
    try {
        return await (0, db_1.queryOne)(`SELECT v.*,
         creator.alias as creator_alias,
         redeemer.alias as redeemer_alias
       FROM archive_vouchers v
       LEFT JOIN users creator ON v.created_by_user_id = creator.id
       LEFT JOIN users redeemer ON v.redeemed_by_user_id = redeemer.id
       WHERE LOWER(v.code) = LOWER($1)`, [code.trim()]);
    }
    catch (error) {
        logger_1.logger.error("Error getting voucher by code", { error, code });
        throw error;
    }
}
/**
 * Get voucher redemption history
 * Returns all redeemed vouchers with user and purchase info
 */
async function getVoucherRedemptionHistory(limit = 20) {
    try {
        return await (0, db_1.queryMany)(`SELECT v.*,
         creator.alias as creator_alias,
         redeemer.alias as redeemer_alias,
         p.purchase_type,
         p.file_counts,
         p.delivery_status
       FROM archive_vouchers v
       LEFT JOIN users creator ON v.created_by_user_id = creator.id
       LEFT JOIN users redeemer ON v.redeemed_by_user_id = redeemer.id
       LEFT JOIN archive_purchases p ON v.purchase_id = p.id
       WHERE v.status = 'redeemed'
       ORDER BY v.redeemed_at DESC
       LIMIT $1`, [limit]);
    }
    catch (error) {
        logger_1.logger.error("Error getting voucher redemption history", { error, limit });
        throw error;
    }
}
/**
 * Expire old vouchers (scheduled job helper)
 * Updates status of expired unused vouchers
 * @returns Number of vouchers expired
 */
async function expireOldVouchers() {
    try {
        const result = await (0, db_1.query)(`UPDATE archive_vouchers
       SET status = 'expired'
       WHERE status = 'unused'
         AND expires_at IS NOT NULL
         AND expires_at < NOW()`);
        const expiredCount = result.rowCount || 0;
        if (expiredCount > 0) {
            logger_1.logger.info("Expired old vouchers", { count: expiredCount });
        }
        return expiredCount;
    }
    catch (error) {
        logger_1.logger.error("Error expiring old vouchers", { error });
        throw error;
    }
}
/**
 * Count vouchers by status
 * @returns Record of status -> count
 */
/**
 * Count vouchers matching the given filters (for pagination)
 */
async function countVouchers(filters) {
    try {
        const { status, createdBy, redeemedBy } = filters || {};
        let sql = `SELECT COUNT(*)::text as count FROM archive_vouchers v WHERE 1=1`;
        const params = [];
        if (status) {
            params.push(status);
            sql += ` AND v.status = $${params.length}`;
        }
        if (createdBy) {
            params.push(createdBy);
            sql += ` AND v.created_by_user_id = $${params.length}`;
        }
        if (redeemedBy) {
            params.push(redeemedBy);
            sql += ` AND v.redeemed_by_user_id = $${params.length}`;
        }
        const result = await (0, db_1.queryOne)(sql, params);
        return parseInt(result?.count || "0", 10);
    }
    catch (error) {
        logger_1.logger.error("Error counting vouchers", { error, filters });
        throw error;
    }
}
/**
 * Get a voucher by ID with creator/redeemer info
 */
async function getVoucherById(voucherId) {
    try {
        return await (0, db_1.queryOne)(`SELECT v.*,
        creator.alias as creator_alias,
        redeemer.alias as redeemer_alias
      FROM archive_vouchers v
      LEFT JOIN users creator ON v.created_by_user_id = creator.id
      LEFT JOIN users redeemer ON v.redeemed_by_user_id = redeemer.id
      WHERE v.id = $1`, [voucherId]);
    }
    catch (error) {
        logger_1.logger.error("Error getting voucher by ID", { error, voucherId });
        throw error;
    }
}
async function getVoucherStats() {
    try {
        const results = await (0, db_1.queryMany)(`SELECT status, COUNT(*)::text as count
       FROM archive_vouchers
       GROUP BY status`);
        const stats = {};
        for (const row of results) {
            stats[row.status] = parseInt(row.count, 10);
        }
        return stats;
    }
    catch (error) {
        logger_1.logger.error("Error getting voucher stats", { error });
        throw error;
    }
}
