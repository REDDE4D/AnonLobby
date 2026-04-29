"use strict";
/**
 * JSON Schema Validation for Bot Settings
 *
 * Provides validation schemas for JSON-type settings to prevent
 * malformed data from crashing the bot or causing runtime errors.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SETTING_SCHEMAS = void 0;
exports.validateJsonSetting = validateJsonSetting;
/**
 * Validation schemas for JSON-type settings
 */
exports.SETTING_SCHEMAS = {
    'mute_durations': {
        type: 'json',
        validator: (value) => {
            // Must be an array
            if (!Array.isArray(value)) {
                return false;
            }
            // Must contain at least one duration
            if (value.length === 0) {
                return false;
            }
            // Each item must be a valid duration string or "permanent"
            return value.every(v => {
                if (typeof v !== 'string') {
                    return false;
                }
                // Valid formats: "5m", "2h", "1d", "1w", "permanent"
                return /^\d+[mhdw]$|^permanent$/.test(v);
            });
        },
        errorMessage: 'Must be a non-empty array of duration strings (e.g., ["5m", "2h", "1d", "1w", "permanent"]). Valid units: m (minutes), h (hours), d (days), w (weeks)'
    },
    'alias_banned_words': {
        type: 'json',
        validator: (value) => {
            // Must be an array
            if (!Array.isArray(value)) {
                return false;
            }
            // Each item must be a non-empty string
            return value.every(v => {
                return typeof v === 'string' && v.trim().length > 0;
            });
        },
        errorMessage: 'Enter words in one of these formats:\n• Add: +word or add word\n• Remove: -word or remove word\n• Replace: admin, mod (comma/space separated)\n• JSON: ["admin", "mod"]'
    },
    'deleted_message_image_file_id': {
        type: 'string',
        validator: (value) => {
            // Allow null (not configured)
            if (value === null || value === 'null') {
                return true;
            }
            // Must be a string
            if (typeof value !== 'string') {
                return false;
            }
            // Must not be empty
            if (value.trim().length === 0) {
                return false;
            }
            // Telegram file_ids are alphanumeric with underscores, hyphens, and some special chars
            // Relaxed pattern to accommodate various Telegram file_id formats
            return /^[A-Za-z0-9_-]+$/.test(value);
        },
        errorMessage: 'Must be a valid Telegram file_id (alphanumeric with underscores/hyphens) or null. Upload a photo to set this value.'
    }
};
/**
 * Validate a JSON setting value against its schema
 *
 * @param key - Setting key
 * @param value - Value to validate (already parsed JSON)
 * @returns true if valid, false otherwise
 * @throws Error with descriptive message if validation fails
 */
function validateJsonSetting(key, value) {
    const schema = exports.SETTING_SCHEMAS[key];
    // If no schema exists for this key, allow it (backwards compatibility)
    if (!schema) {
        return true;
    }
    // Run validator if it exists
    if (schema.validator) {
        const isValid = schema.validator(value);
        if (!isValid) {
            throw new Error(schema.errorMessage || `Invalid value for setting '${key}'`);
        }
    }
    return true;
}
