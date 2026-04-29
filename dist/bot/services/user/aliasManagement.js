"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.setUserAlias = setUserAlias;
exports.isAliasTaken = isAliasTaken;
exports.clearBannedWordPatternsCache = clearBannedWordPatternsCache;
exports.validateAlias = validateAlias;
exports.canChangeAlias = canChangeAlias;
exports.findSimilarAliases = findSimilarAliases;
const db_1 = require("../../../db");
const userCrud_1 = require("./userCrud");
const rankService_1 = require("../rankService");
/**
 * Set or update a user's alias
 *
 * When changing an existing alias, updates the alias_changed_at timestamp to track the 7-day cooldown period.
 * For first-time alias setting, only updates the alias and joined_at timestamp.
 *
 * @param userId - The database ID of the user
 * @param alias - The new alias to set (must pass validateAlias checks)
 * @returns Promise resolving to the updated User object
 * @throws {Error} If user is not found
 */
async function setUserAlias(userId, alias) {
    // First, get the current user to check if they already have an alias
    const currentUser = await (0, userCrud_1.getUserById)(userId);
    if (!currentUser) {
        throw new Error("User not found");
    }
    const isChangingAlias = currentUser.alias !== null;
    // Update alias and set alias_changed_at timestamp if changing alias
    // Note: Assumes migration 004 has been run (alias_changed_at column exists)
    // Run `npm run migrate` before starting the bot if needed
    const updateQuery = isChangingAlias
        ? `UPDATE users
       SET alias = $1,
           joined_at = COALESCE(joined_at, NOW()),
           alias_changed_at = NOW()
       WHERE id = $2
       RETURNING *`
        : `UPDATE users
       SET alias = $1,
           joined_at = COALESCE(joined_at, NOW())
       WHERE id = $2
       RETURNING *`;
    const user = await (0, db_1.queryOne)(updateQuery, [alias, userId]);
    if (!user) {
        throw new Error("User not found");
    }
    return user;
}
/**
 * Check if alias is taken
 */
async function isAliasTaken(alias, excludeUserId) {
    const result = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM users
     WHERE LOWER(alias) = LOWER($1) AND ($2::INTEGER IS NULL OR id != $2) AND is_archived = FALSE`, [alias, excludeUserId || null]);
    return parseInt(result?.count || "0") > 0;
}
/**
 * Count the actual number of visible characters in a string (grapheme clusters)
 * This properly handles emojis, which may consist of multiple UTF-16 code units
 * but should count as a single character for length validation.
 *
 * Uses the Intl.Segmenter API to count grapheme clusters, which matches
 * how PostgreSQL's LENGTH() function counts characters.
 */
function getCharacterCount(str) {
    // Use Intl.Segmenter for proper grapheme cluster counting
    // This matches PostgreSQL's LENGTH() behavior
    const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
    return Array.from(segmenter.segment(str)).length;
}
/**
 * Generate regex pattern for a banned word that catches variations
 * Handles leet-speak, case variations, and character separators
 */
function generateBannedWordPattern(word) {
    // Leet-speak substitution map
    const leetMap = {
        'a': '[a4@]',
        'e': '[e3]',
        'i': '[i1l!]',
        'o': '[o0]',
        's': '[s5$]',
        't': '[t7]',
        'g': '[g9]',
        'b': '[b8]',
    };
    // Build pattern with optional separators and leet-speak
    let pattern = '';
    for (const char of word.toLowerCase()) {
        // Use leet map if available, otherwise just the character
        const charPattern = leetMap[char] || char;
        // Add the character pattern
        pattern += charPattern;
        // Add optional separators (space, dot, underscore, hyphen, etc.)
        // But not after the last character
        if (char !== word[word.length - 1]) {
            pattern += '[\\s._\\-]*';
        }
    }
    // Case-insensitive flag
    return new RegExp(pattern, 'i');
}
/**
 * Cache for compiled regex patterns
 * Cleared when banned words list changes
 */
let bannedWordPatternsCache = null;
let bannedWordsCacheKey = null;
/**
 * Get compiled regex patterns for banned words (with caching)
 */
function getBannedWordPatterns() {
    const { settingsManager } = require('../../../utils/settingsManager');
    const bannedWords = settingsManager.getAliasBannedWords();
    // Generate cache key from banned words
    const cacheKey = bannedWords.join(',');
    // Return cached patterns if available and cache is still valid
    if (bannedWordPatternsCache && bannedWordsCacheKey === cacheKey) {
        return bannedWordPatternsCache;
    }
    // Generate new patterns
    const newPatterns = bannedWords.map((word) => generateBannedWordPattern(word));
    bannedWordPatternsCache = newPatterns;
    bannedWordsCacheKey = cacheKey;
    return newPatterns;
}
/**
 * Clear the banned word patterns cache
 * Called when settings are updated
 */
function clearBannedWordPatternsCache() {
    bannedWordPatternsCache = null;
    bannedWordsCacheKey = null;
}
/**
 * Validate alias format and security requirements
 *
 * Checks for:
 * - Length: 3-24 characters (counting actual visible characters, not UTF-16 code units)
 * - No HTML special characters (XSS prevention)
 * - No colons (used as callback data separator)
 * - No newlines/tabs (security and UX)
 * - No leading/trailing whitespace
 *
 * @param alias - The alias string to validate
 * @returns Object with valid boolean and optional error message
 */
function validateAlias(alias) {
    if (!alias) {
        return { valid: false, error: "Alias must be at least 3 characters long" };
    }
    // Count actual visible characters (grapheme clusters) instead of UTF-16 code units
    // This ensures "N🙃" is correctly counted as 2 characters, matching PostgreSQL's behavior
    const charCount = getCharacterCount(alias);
    if (charCount < 3) {
        return { valid: false, error: "Alias must be at least 3 characters long" };
    }
    if (charCount > 24) {
        return { valid: false, error: "Alias must be at most 24 characters long" };
    }
    // Check for HTML/script characters (security)
    if (/<|>|&|"|'/.test(alias)) {
        return {
            valid: false,
            error: "Alias cannot contain HTML special characters",
        };
    }
    // Disallow colons (used as separators in callback data)
    if (/:/.test(alias)) {
        return {
            valid: false,
            error: "Alias cannot contain colons",
        };
    }
    // Disallow newlines and tabs for security/UX
    if (/[\n\r\t]/.test(alias)) {
        return {
            valid: false,
            error: "Alias cannot contain line breaks or tabs",
        };
    }
    // Disallow leading/trailing whitespace
    if (alias !== alias.trim()) {
        return {
            valid: false,
            error: "Alias cannot start or end with spaces",
        };
    }
    // Require at least one alphanumeric character (no emoji-only aliases)
    if (!/[a-zA-Z0-9]/.test(alias)) {
        return {
            valid: false,
            error: "Alias must contain at least one letter or number",
        };
    }
    // Check against configurable banned words with regex patterns
    const bannedPatterns = getBannedWordPatterns();
    for (const pattern of bannedPatterns) {
        if (pattern.test(alias)) {
            return {
                valid: false,
                error: "This alias contains restricted words or patterns"
            };
        }
    }
    return { valid: true };
}
/**
 * Check if user can change alias (7-day cooldown)
 */
/**
 * Check if user can change their alias based on rank-based cooldown
 * Now uses rank-based cooldowns: 7 days for Newcomers → instant for Immortals
 */
function canChangeAlias(user) {
    if (!user.alias_changed_at) {
        // First time setting alias or old user without tracking
        return { canChange: true };
    }
    // Get rank-based cooldown in hours
    const cooldownHours = (0, rankService_1.getAliasCooldownHours)(user.reputation);
    // If cooldown is 0 (Immortal rank), always allow
    if (cooldownHours === 0) {
        return { canChange: true };
    }
    const now = new Date();
    const lastChanged = new Date(user.alias_changed_at);
    const hoursSinceChange = (now.getTime() - lastChanged.getTime()) / (1000 * 60 * 60);
    if (hoursSinceChange < cooldownHours) {
        const hoursRemaining = Math.ceil(cooldownHours - hoursSinceChange);
        // Format message based on duration
        let reason;
        if (hoursRemaining < 24) {
            reason = `You can change your alias again in ${hoursRemaining} hour${hoursRemaining !== 1 ? "s" : ""}`;
        }
        else {
            const daysRemaining = Math.ceil(hoursRemaining / 24);
            reason = `You can change your alias again in ${daysRemaining} day${daysRemaining !== 1 ? "s" : ""}`;
        }
        return {
            canChange: false,
            reason,
            hoursRemaining,
            daysRemaining: Math.ceil(hoursRemaining / 24),
        };
    }
    return { canChange: true };
}
/**
 * Calculate Levenshtein distance between two strings
 * Used for fuzzy matching of aliases
 *
 * Performance optimizations to prevent DoS:
 * - Max string length of 100 characters
 * - Early termination if length difference is too large
 */
function levenshteinDistance(a, b) {
    // Prevent DoS by limiting string length
    const MAX_LENGTH = 100;
    if (a.length > MAX_LENGTH || b.length > MAX_LENGTH) {
        return Infinity; // Return max distance for very long strings
    }
    const aLower = a.toLowerCase();
    const bLower = b.toLowerCase();
    // Early termination: if length difference is too large, distance will be large
    const lengthDiff = Math.abs(aLower.length - bLower.length);
    if (lengthDiff > 10) {
        return lengthDiff; // Return length difference as approximate distance
    }
    const matrix = [];
    for (let i = 0; i <= bLower.length; i++) {
        matrix[i] = [i];
    }
    for (let j = 0; j <= aLower.length; j++) {
        matrix[0][j] = j;
    }
    for (let i = 1; i <= bLower.length; i++) {
        for (let j = 1; j <= aLower.length; j++) {
            if (bLower.charAt(i - 1) === aLower.charAt(j - 1)) {
                matrix[i][j] = matrix[i - 1][j - 1];
            }
            else {
                matrix[i][j] = Math.min(matrix[i - 1][j - 1] + 1, // substitution
                matrix[i][j - 1] + 1, // insertion
                matrix[i - 1][j] + 1 // deletion
                );
            }
        }
    }
    return matrix[bLower.length][aLower.length];
}
/**
 * Find similar aliases based on string similarity
 * Returns up to maxResults aliases sorted by similarity
 */
async function findSimilarAliases(searchAlias, maxResults = 5) {
    // Get all users with aliases
    const users = await (0, db_1.queryMany)(`SELECT alias FROM users WHERE alias IS NOT NULL AND is_archived = FALSE`);
    if (users.length === 0) {
        return [];
    }
    // Calculate distance for each alias
    const aliasesWithDistance = users
        .map((user) => ({
        alias: user.alias,
        distance: levenshteinDistance(searchAlias, user.alias),
    }))
        .filter((item) => {
        // Only include if distance is reasonable (not too far off)
        // Max distance of 3 for short aliases, or 30% of the search term length
        const maxDistance = Math.max(3, Math.ceil(searchAlias.length * 0.3));
        return item.distance > 0 && item.distance <= maxDistance;
    })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, maxResults)
        .map((item) => item.alias);
    return aliasesWithDistance;
}
