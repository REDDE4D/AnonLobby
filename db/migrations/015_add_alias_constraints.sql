-- Add constraints to alias column to prevent special characters
-- This prevents SQL injection and command injection via aliases
-- Related to CODE_QUALITY_ANALYSIS.md Issue #9

-- Add constraint to prevent special characters in aliases
-- Disallows: colon (:), angle brackets (<>), quotes ("'), newlines, tabs
ALTER TABLE users ADD CONSTRAINT alias_no_special_chars
CHECK (alias IS NULL OR alias !~ '[:<>&"''\n\r\t]');

-- Add comment explaining the constraint
COMMENT ON CONSTRAINT alias_no_special_chars ON users IS 'Prevents special characters that could be used for injection attacks or break callback data parsing. Disallows: : < > & " '' newline tab carriage-return';
