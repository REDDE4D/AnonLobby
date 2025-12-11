/**
 * JSON Schema Validation for Bot Settings
 *
 * Provides validation schemas for JSON-type settings to prevent
 * malformed data from crashing the bot or causing runtime errors.
 */

export interface SettingSchema {
  type: 'number' | 'boolean' | 'string' | 'json';
  validator?: (value: any) => boolean;
  errorMessage?: string;
}

/**
 * Validation schemas for JSON-type settings
 */
export const SETTING_SCHEMAS: Record<string, SettingSchema> = {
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
    errorMessage: 'Must be an array of non-empty strings (e.g., ["admin", "mod", "moderator"])'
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
export function validateJsonSetting(key: string, value: any): boolean {
  const schema = SETTING_SCHEMAS[key];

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
