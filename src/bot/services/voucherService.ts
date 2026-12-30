// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { query, queryOne, queryMany } from "../../db";
import { transaction } from "../../db/transactions";
import { logger } from "../../utils/logger";
import * as crypto from "crypto";
import { PoolClient } from "pg";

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
export function generateVoucherCode(): string {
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
export async function createVouchers(params: {
  createdByUserId: number;
  count?: number;
  expiresInDays?: number;
  notes?: string;
}): Promise<any[]> {
  const {
    createdByUserId,
    count = 1,
    expiresInDays,
    notes,
  } = params;

  try {
    const vouchers: any[] = [];
    const codes: string[] = [];

    // Calculate expiration date if specified
    let expiresAt: Date | null = null;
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
      const existing = await queryOne(
        "SELECT id FROM archive_vouchers WHERE LOWER(code) = LOWER($1)",
        [code]
      );

      if (!existing) {
        codes.push(code);
      } else {
        logger.warn("Voucher code collision detected, regenerating", { code });
        retries++;
      }
    }

    if (codes.length < count) {
      throw new Error(
        `Failed to generate ${count} unique voucher codes after ${maxRetries} attempts`
      );
    }

    // Insert all vouchers in a single transaction
    await transaction(async (client: PoolClient) => {
      for (const code of codes) {
        const voucher = await client.query(
          `INSERT INTO archive_vouchers (
            code,
            created_by_user_id,
            expires_at,
            notes
          ) VALUES ($1, $2, $3, $4)
          RETURNING *`,
          [code, createdByUserId, expiresAt, notes]
        );

        vouchers.push(voucher.rows[0]);
      }
    });

    logger.info("Vouchers created successfully", {
      count: vouchers.length,
      createdBy: createdByUserId,
      expiresInDays,
    });

    return vouchers;
  } catch (error) {
    logger.error("Error creating vouchers", { error, params });
    throw error;
  }
}

/**
 * Validate voucher by ID for redemption
 * Checks: exists, not expired, not redeemed, not revoked
 * @returns { valid: boolean, voucher?: VoucherRecord, error?: string }
 */
export async function validateVoucherById(voucherId: number): Promise<{
  valid: boolean;
  voucher?: any;
  error?: string;
}> {
  try {
    // Fetch voucher by ID
    const voucher = await queryOne(
      "SELECT * FROM archive_vouchers WHERE id = $1",
      [voucherId]
    );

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
  } catch (error) {
    logger.error("Error validating voucher by ID", { error, voucherId });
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
export async function validateVoucher(code: string): Promise<{
  valid: boolean;
  voucher?: any;
  error?: string;
}> {
  try {
    // Normalize code (trim and uppercase)
    const normalizedCode = code.trim().toUpperCase();

    // Debug logging
    logger.debug("Validating voucher code", {
      original: code,
      normalized: normalizedCode,
      length: normalizedCode.length,
      charCodes: Array.from(normalizedCode).map(c => c.charCodeAt(0)),
    });

    // Basic format validation
    if (!VOUCHER_FORMAT_REGEX.test(normalizedCode)) {
      logger.warn("Voucher code format validation failed", {
        code: normalizedCode,
        regex: VOUCHER_FORMAT_REGEX.toString(),
      });
      return {
        valid: false,
        error: "Invalid voucher code format. Expected format: XXXX-XXXX-XXXX",
      };
    }

    // Fetch voucher (case-insensitive)
    const voucher = await queryOne(
      "SELECT * FROM archive_vouchers WHERE LOWER(code) = LOWER($1)",
      [normalizedCode]
    );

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
  } catch (error) {
    logger.error("Error validating voucher", { error, code });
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
export async function redeemVoucher(
  voucherId: number,
  userId: number,
  purchaseId: number
): Promise<any | null> {
  try {
    let redeemedVoucher: any = null;

    await transaction(async (client: PoolClient) => {
      // Lock voucher row and re-validate (prevent race conditions)
      const voucher = await client.query(
        `SELECT * FROM archive_vouchers
         WHERE id = $1 AND status = 'unused'
         FOR UPDATE`,
        [voucherId]
      );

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
      const updated = await client.query(
        `UPDATE archive_vouchers
         SET status = 'redeemed',
             redeemed_by_user_id = $2,
             redeemed_at = NOW(),
             purchase_id = $3
         WHERE id = $1
         RETURNING *`,
        [voucherId, userId, purchaseId]
      );

      redeemedVoucher = updated.rows[0];
    });

    logger.info("Voucher redeemed successfully", {
      voucherId,
      userId,
      purchaseId,
    });

    return redeemedVoucher;
  } catch (error) {
    logger.error("Error redeeming voucher", { error, voucherId, userId, purchaseId });
    return null;
  }
}

/**
 * List vouchers with optional filters
 * @param filters - Optional status, createdBy, redeemedBy filters
 * @param limit - Max results (default: 50)
 * @param offset - Pagination offset (default: 0)
 */
export async function listVouchers(filters?: {
  status?: "unused" | "redeemed" | "revoked" | "expired";
  createdBy?: number;
  redeemedBy?: number;
  limit?: number;
  offset?: number;
}): Promise<any[]> {
  try {
    const {
      status,
      createdBy,
      redeemedBy,
      limit = 50,
      offset = 0,
    } = filters || {};

    let sql = `
      SELECT v.*,
        creator.alias as creator_alias,
        redeemer.alias as redeemer_alias
      FROM archive_vouchers v
      LEFT JOIN users creator ON v.created_by_user_id = creator.id
      LEFT JOIN users redeemer ON v.redeemed_by_user_id = redeemer.id
      WHERE 1=1
    `;

    const params: any[] = [];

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

    return await queryMany(sql, params);
  } catch (error) {
    logger.error("Error listing vouchers", { error, filters });
    throw error;
  }
}

/**
 * Revoke an unused voucher
 * @returns true if revoked, false if already used/revoked
 */
export async function revokeVoucher(voucherId: number): Promise<boolean> {
  try {
    const result = await queryOne(
      `UPDATE archive_vouchers
       SET status = 'revoked'
       WHERE id = $1 AND status = 'unused'
       RETURNING *`,
      [voucherId]
    );

    if (!result) {
      logger.warn("Cannot revoke voucher - not unused", { voucherId });
      return false;
    }

    logger.info("Voucher revoked successfully", { voucherId });
    return true;
  } catch (error) {
    logger.error("Error revoking voucher", { error, voucherId });
    throw error;
  }
}

/**
 * Get voucher by code
 * @param code - Voucher code (case-insensitive)
 * @returns Voucher record or null
 */
export async function getVoucherByCode(code: string): Promise<any | null> {
  try {
    return await queryOne(
      `SELECT v.*,
         creator.alias as creator_alias,
         redeemer.alias as redeemer_alias
       FROM archive_vouchers v
       LEFT JOIN users creator ON v.created_by_user_id = creator.id
       LEFT JOIN users redeemer ON v.redeemed_by_user_id = redeemer.id
       WHERE LOWER(v.code) = LOWER($1)`,
      [code.trim()]
    );
  } catch (error) {
    logger.error("Error getting voucher by code", { error, code });
    throw error;
  }
}

/**
 * Get voucher redemption history
 * Returns all redeemed vouchers with user and purchase info
 */
export async function getVoucherRedemptionHistory(
  limit: number = 20
): Promise<any[]> {
  try {
    return await queryMany(
      `SELECT v.*,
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
       LIMIT $1`,
      [limit]
    );
  } catch (error) {
    logger.error("Error getting voucher redemption history", { error, limit });
    throw error;
  }
}

/**
 * Expire old vouchers (scheduled job helper)
 * Updates status of expired unused vouchers
 * @returns Number of vouchers expired
 */
export async function expireOldVouchers(): Promise<number> {
  try {
    const result = await query(
      `UPDATE archive_vouchers
       SET status = 'expired'
       WHERE status = 'unused'
         AND expires_at IS NOT NULL
         AND expires_at < NOW()`
    );

    const expiredCount = result.rowCount || 0;

    if (expiredCount > 0) {
      logger.info("Expired old vouchers", { count: expiredCount });
    }

    return expiredCount;
  } catch (error) {
    logger.error("Error expiring old vouchers", { error });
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
export async function countVouchers(filters?: {
  status?: "unused" | "redeemed" | "revoked" | "expired";
  createdBy?: number;
  redeemedBy?: number;
}): Promise<number> {
  try {
    const { status, createdBy, redeemedBy } = filters || {};

    let sql = `SELECT COUNT(*)::text as count FROM archive_vouchers v WHERE 1=1`;
    const params: any[] = [];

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

    const result = await queryOne<{ count: string }>(sql, params);
    return parseInt(result?.count || "0", 10);
  } catch (error) {
    logger.error("Error counting vouchers", { error, filters });
    throw error;
  }
}

/**
 * Get a voucher by ID with creator/redeemer info
 */
export async function getVoucherById(
  voucherId: number
): Promise<any | null> {
  try {
    return await queryOne(
      `SELECT v.*,
        creator.alias as creator_alias,
        redeemer.alias as redeemer_alias
      FROM archive_vouchers v
      LEFT JOIN users creator ON v.created_by_user_id = creator.id
      LEFT JOIN users redeemer ON v.redeemed_by_user_id = redeemer.id
      WHERE v.id = $1`,
      [voucherId]
    );
  } catch (error) {
    logger.error("Error getting voucher by ID", { error, voucherId });
    throw error;
  }
}

export async function getVoucherStats(): Promise<Record<string, number>> {
  try {
    const results = await queryMany<{ status: string; count: string }>(
      `SELECT status, COUNT(*)::text as count
       FROM archive_vouchers
       GROUP BY status`
    );

    const stats: Record<string, number> = {};
    for (const row of results) {
      stats[row.status] = parseInt(row.count, 10);
    }

    return stats;
  } catch (error) {
    logger.error("Error getting voucher stats", { error });
    throw error;
  }
}
