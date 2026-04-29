"use strict";
/**
 * Introduction Service
 *
 * Manages user text introductions submitted during approval process.
 * Used in text and hybrid approval modes.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.saveUserIntroduction = saveUserIntroduction;
exports.getUserIntroduction = getUserIntroduction;
exports.deleteUserIntroduction = deleteUserIntroduction;
exports.validateIntroductionText = validateIntroductionText;
exports.hasUserSubmittedIntroduction = hasUserSubmittedIntroduction;
const db_1 = require("../../db");
const logger_1 = require("../../utils/logger");
/**
 * Save or update user introduction text
 * Uses UPSERT to handle both new submissions and updates
 *
 * @param userId - Database user ID
 * @param introText - Introduction text content
 * @returns Saved introduction record
 */
async function saveUserIntroduction(userId, introText) {
    const trimmedText = introText.trim();
    const charCount = trimmedText.length;
    try {
        const intro = await (0, db_1.queryOne)(`INSERT INTO user_introductions (user_id, introduction_text, character_count)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE
       SET introduction_text = $2,
           character_count = $3,
           submitted_at = NOW()
       RETURNING *`, [userId, trimmedText, charCount]);
        if (!intro) {
            throw new Error("Failed to save introduction - no record returned");
        }
        // Update user flag to indicate they've submitted an introduction
        await (0, db_1.query)(`UPDATE users
       SET has_submitted_intro = true,
           intro_submitted_at = NOW()
       WHERE id = $1`, [userId]);
        logger_1.logger.info(`User ${userId} saved introduction`, {
            userId,
            charCount,
        });
        return intro;
    }
    catch (error) {
        logger_1.logger.error("Error saving user introduction", {
            userId,
            charCount,
            error,
        });
        throw error;
    }
}
/**
 * Get user introduction by user ID
 *
 * @param userId - Database user ID
 * @returns Introduction record or null if not found
 */
async function getUserIntroduction(userId) {
    try {
        const intro = await (0, db_1.queryOne)(`SELECT * FROM user_introductions WHERE user_id = $1`, [userId]);
        return intro;
    }
    catch (error) {
        logger_1.logger.error("Error fetching user introduction", { userId, error });
        throw error;
    }
}
/**
 * Delete user introduction
 * Useful for cleanup or allowing users to resubmit
 *
 * @param userId - Database user ID
 * @returns true if deleted, false if not found
 */
async function deleteUserIntroduction(userId) {
    try {
        const result = await (0, db_1.query)(`DELETE FROM user_introductions WHERE user_id = $1`, [userId]);
        const deleted = !!(result.rowCount && result.rowCount > 0);
        if (deleted) {
            // Clear user flag
            await (0, db_1.query)(`UPDATE users
         SET has_submitted_intro = false,
             intro_submitted_at = NULL
         WHERE id = $1`, [userId]);
            logger_1.logger.info(`Deleted introduction for user ${userId}`);
        }
        return deleted;
    }
    catch (error) {
        logger_1.logger.error("Error deleting user introduction", { userId, error });
        throw error;
    }
}
/**
 * Validate introduction text length against configured limits
 *
 * @param text - Introduction text to validate
 * @param minLength - Minimum required length
 * @param maxLength - Maximum allowed length
 * @returns Validation result with error message if invalid
 */
function validateIntroductionText(text, minLength, maxLength) {
    const trimmedText = text.trim();
    const length = trimmedText.length;
    if (length === 0) {
        return {
            valid: false,
            error: "Introduction cannot be empty",
        };
    }
    if (length < minLength) {
        return {
            valid: false,
            error: `Introduction must be at least ${minLength} characters (you provided ${length})`,
        };
    }
    if (length > maxLength) {
        return {
            valid: false,
            error: `Introduction must be no more than ${maxLength} characters (you provided ${length})`,
        };
    }
    return { valid: true };
}
/**
 * Check if user has submitted an introduction
 * Quick check without fetching full text
 *
 * @param userId - Database user ID
 * @returns true if user has submitted introduction
 */
async function hasUserSubmittedIntroduction(userId) {
    try {
        const result = await (0, db_1.queryOne)(`SELECT EXISTS(SELECT 1 FROM user_introductions WHERE user_id = $1) as exists`, [userId]);
        return result?.exists || false;
    }
    catch (error) {
        logger_1.logger.error("Error checking introduction existence", { userId, error });
        return false;
    }
}
