"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateTextContent = validateTextContent;
exports.validateMediaContent = validateMediaContent;
exports.validateMessage = validateMessage;
exports.updateValidationConfig = updateValidationConfig;
exports.getValidationConfig = getValidationConfig;
const settingsManager_1 = require("../../utils/settingsManager");
/**
 * Spam detection scoring weights
 * Each indicator contributes points toward spam score (0-100)
 */
const SPAM_WEIGHTS = {
    OBVIOUS_SPAM_PATTERN: 80,
    COMMERCIAL_PATTERN: 50,
    URGENCY_PATTERN: 30,
    EXCESSIVE_CAPS: 40,
    EXCESSIVE_PUNCTUATION: 30,
    PHONE_NUMBER: 50,
    CRYPTO_ADDRESS: 60,
    SUSPICIOUS_LINK_TEXT: 40,
    EXCESSIVE_EMOJI: 35,
    EXCESSIVE_REPEATED_CHARS: 40,
    REPEATED_WORDS: 30,
};
/**
 * Configuration for content validation
 */
const VALIDATION_CONFIG = {
    // Maximum text length (Telegram's limit is 4096, we use a stricter limit)
    maxTextLength: 4000,
    // Maximum caption length for media
    maxCaptionLength: 1000,
    // Allowlist for false-positive phrases (case-insensitive partial match)
    allowlistPhrases: [
        "telegram translate",
        "download telegram",
        "visit telegram",
        "click to translate",
        "free feature",
        "free telegram",
    ],
    // Spam patterns organized by severity
    spamPatterns: {
        // Obvious spam (80 points)
        obvious: [
            /\b(earn|make)\s*\$?\d+\s*(per|a)\s*(day|week|month|hour)\b/i,
            /\b(work from home|home based job|passive income)\b/i,
            /\b(double your (money|income|investment))\b/i,
            /\b(guaranteed (profit|money|income|returns?))\b/i,
            /\b(no risk|risk free|100% safe)\b/i,
            /\b(limited (slots?|spots?|time|offer))\b.*\b(act now|hurry|don't miss)\b/i,
        ],
        // Commercial patterns (50 points)
        commercial: [
            /\b(buy|purchase|order).{0,50}\b(now|today|here).{0,50}\b(discount|sale|offer|deal)\b/i,
            /\b(cheap|best price|lowest price).{0,30}\b(click|visit|check|see)\b/i,
            /\b(limited time).{0,30}\b(offer|deal|discount|sale)\b/i,
        ],
        // Urgency patterns (30 points)
        urgency: [
            /\b(act now|hurry up|don't wait|limited time|expires soon|last chance)\b/i,
            /\b(only \d+ (left|remaining|spots?|available))\b/i,
        ],
        // Suspicious link text (40 points)
        suspiciousLinkText: [
            /\b(click here|visit now|check this out|see here).{0,30}\b(amazing|incredible|unbelievable)\b/i,
        ],
    },
    // Allowed file types for media (empty means all allowed)
    allowedFileTypes: [],
    // Maximum file size in bytes - loaded lazily to avoid circular dependency
    // Access via getMaxFileSize() function
    maxFileSize: undefined,
};
/**
 * Get logger instance (lazy loaded to avoid circular dependency)
 * @returns Logger instance
 */
function getLogger() {
    const { logger } = require("../../utils/logger");
    return logger;
}
/**
 * Get the maximum file size from config (lazy loaded to avoid circular dependency)
 * @returns Maximum file size in bytes
 */
function getMaxFileSize() {
    // Lazy load config to avoid circular dependency
    // Default to 2GB if not set (Telegram's Bot API limit)
    if (VALIDATION_CONFIG.maxFileSize === undefined) {
        const { config } = require("../../utils/config");
        VALIDATION_CONFIG.maxFileSize = config.maxFileSize;
    }
    return VALIDATION_CONFIG.maxFileSize;
}
/**
 * Calculate spam score for text content
 * Returns a score from 0-100 where higher = more likely spam
 *
 * @param text - The text to analyze
 * @returns Object containing spam score, indicators, and details
 */
function calculateSpamScore(text) {
    let score = 0;
    const indicators = [];
    const details = [];
    // Timeout protection to prevent ReDoS attacks
    const startTime = Date.now();
    const REGEX_TIMEOUT_MS = 100; // 100ms timeout for all regex operations
    const addPoints = (indicator, points) => {
        score += points;
        indicators.push(indicator);
        details.push({ indicator, points });
    };
    const checkTimeout = () => {
        if (Date.now() - startTime > REGEX_TIMEOUT_MS) {
            getLogger().warn("Spam detection timed out", { textLength: text.length });
            return true;
        }
        return false;
    };
    const lowerText = text.toLowerCase();
    // Check allowlist first (bypass if matched)
    for (const phrase of VALIDATION_CONFIG.allowlistPhrases) {
        if (lowerText.includes(phrase.toLowerCase())) {
            return { score: 0, indicators: ["ALLOWLISTED"], details: [] };
        }
    }
    // Check obvious spam patterns
    for (const pattern of VALIDATION_CONFIG.spamPatterns.obvious) {
        if (checkTimeout()) {
            return { score: 80, indicators: ["TIMEOUT_REJECT"], details: [{ indicator: "TIMEOUT", points: 80 }] };
        }
        if (pattern.test(text)) {
            addPoints("OBVIOUS_SPAM_PATTERN", SPAM_WEIGHTS.OBVIOUS_SPAM_PATTERN);
            break;
        }
    }
    // Check commercial patterns
    for (const pattern of VALIDATION_CONFIG.spamPatterns.commercial) {
        if (checkTimeout()) {
            return { score: 80, indicators: ["TIMEOUT_REJECT"], details: [{ indicator: "TIMEOUT", points: 80 }] };
        }
        if (pattern.test(text)) {
            addPoints("COMMERCIAL_PATTERN", SPAM_WEIGHTS.COMMERCIAL_PATTERN);
            break;
        }
    }
    // Check urgency patterns
    for (const pattern of VALIDATION_CONFIG.spamPatterns.urgency) {
        if (checkTimeout()) {
            return { score: 80, indicators: ["TIMEOUT_REJECT"], details: [{ indicator: "TIMEOUT", points: 80 }] };
        }
        if (pattern.test(text)) {
            addPoints("URGENCY_PATTERN", SPAM_WEIGHTS.URGENCY_PATTERN);
            break;
        }
    }
    // Check suspicious link text
    for (const pattern of VALIDATION_CONFIG.spamPatterns.suspiciousLinkText) {
        if (checkTimeout()) {
            return { score: 80, indicators: ["TIMEOUT_REJECT"], details: [{ indicator: "TIMEOUT", points: 80 }] };
        }
        if (pattern.test(text)) {
            addPoints("SUSPICIOUS_LINK_TEXT", SPAM_WEIGHTS.SUSPICIOUS_LINK_TEXT);
            break;
        }
    }
    // Excessive uppercase (>80% caps, min 20 letters)
    const letters = text.replace(/[^a-zA-Z]/g, "");
    if (letters.length >= 20) {
        const upperCount = (text.match(/[A-Z]/g) || []).length;
        const capsPercent = upperCount / letters.length;
        if (capsPercent > 0.8) {
            addPoints("EXCESSIVE_CAPS", SPAM_WEIGHTS.EXCESSIVE_CAPS);
        }
    }
    // Excessive punctuation (5+ ! or ?)
    const exclamationCount = (text.match(/!/g) || []).length;
    const questionCount = (text.match(/\?/g) || []).length;
    if (exclamationCount >= 5 || questionCount >= 5) {
        addPoints("EXCESSIVE_PUNCTUATION", SPAM_WEIGHTS.EXCESSIVE_PUNCTUATION);
    }
    // Phone numbers (exclude emergency context)
    // Fixed ReDoS vulnerability by using atomic grouping pattern
    if (checkTimeout()) {
        return { score: 80, indicators: ["TIMEOUT_REJECT"], details: [{ indicator: "TIMEOUT", points: 80 }] };
    }
    const phonePattern = /(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}/g;
    const phoneMatches = text.match(phonePattern);
    if (phoneMatches && phoneMatches.length > 0) {
        const hasEmergencyKeywords = /\b(emergency|police|ambulance|fire|help|911|112)\b/i.test(text);
        if (!hasEmergencyKeywords) {
            addPoints("PHONE_NUMBER", SPAM_WEIGHTS.PHONE_NUMBER);
        }
    }
    // Crypto addresses (BTC, ETH)
    if (checkTimeout()) {
        return { score: 80, indicators: ["TIMEOUT_REJECT"], details: [{ indicator: "TIMEOUT", points: 80 }] };
    }
    const cryptoPattern = /\b(bc1|0x)[a-zA-Z0-9]{26,42}\b/i;
    if (cryptoPattern.test(text)) {
        addPoints("CRYPTO_ADDRESS", SPAM_WEIGHTS.CRYPTO_ADDRESS);
    }
    // Excessive emoji (>30% of message)
    if (checkTimeout()) {
        return { score: 80, indicators: ["TIMEOUT_REJECT"], details: [{ indicator: "TIMEOUT", points: 80 }] };
    }
    const emojiPattern = /[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]/gu;
    const emojiCount = (text.match(emojiPattern) || []).length;
    const emojiPercent = text.length > 0 ? emojiCount / text.length : 0;
    if (emojiPercent > 0.3 && text.length >= 20) {
        addPoints("EXCESSIVE_EMOJI", SPAM_WEIGHTS.EXCESSIVE_EMOJI);
    }
    // Excessive repeated characters (>15 chars by default, configurable)
    if (checkTimeout()) {
        return { score: 80, indicators: ["TIMEOUT_REJECT"], details: [{ indicator: "TIMEOUT", points: 80 }] };
    }
    const maxRepeatedChars = settingsManager_1.settingsManager.getMaxRepeatedChars();
    const longRepeats = text.match(new RegExp(`(.)\\1{${maxRepeatedChars},}`));
    if (longRepeats) {
        addPoints("EXCESSIVE_REPEATED_CHARS", SPAM_WEIGHTS.EXCESSIVE_REPEATED_CHARS);
    }
    // Repeated words (same word 4+ times in a row)
    // Fixed ReDoS vulnerability by limiting word length to 20 characters
    if (checkTimeout()) {
        return { score: 80, indicators: ["TIMEOUT_REJECT"], details: [{ indicator: "TIMEOUT", points: 80 }] };
    }
    const repeatedWords = /\b(\w{1,20})(?:\s+\1){3,}\b/i;
    if (repeatedWords.test(text)) {
        addPoints("REPEATED_WORDS", SPAM_WEIGHTS.REPEATED_WORDS);
    }
    // Cap score at 100
    score = Math.min(score, 100);
    return { score, indicators, details };
}
/**
 * Format indicator name for user-friendly display
 *
 * @param indicator - The indicator key
 * @returns User-friendly indicator name
 */
function formatIndicatorName(indicator) {
    const names = {
        OBVIOUS_SPAM_PATTERN: "Spam phrase detected",
        COMMERCIAL_PATTERN: "Commercial advertising",
        URGENCY_PATTERN: "Pressure/urgency tactics",
        SUSPICIOUS_LINK_TEXT: "Suspicious link language",
        EXCESSIVE_CAPS: "Excessive uppercase",
        EXCESSIVE_PUNCTUATION: "Excessive punctuation",
        PHONE_NUMBER: "Phone number detected",
        CRYPTO_ADDRESS: "Cryptocurrency address",
        EXCESSIVE_EMOJI: "Excessive emoji usage",
        EXCESSIVE_REPEATED_CHARS: "Excessive repeated characters",
        REPEATED_WORDS: "Repeated words",
        TIMEOUT: "Content analysis timeout (potential security risk)",
    };
    return names[indicator] || indicator;
}
/**
 * Validate text content for spam and inappropriate content
 *
 * @param text - The text to validate
 * @param isCaption - Whether this is a caption (different length limit)
 * @returns ValidationResult indicating if content is valid
 */
function validateTextContent(text, isCaption = false) {
    const maxLength = isCaption
        ? VALIDATION_CONFIG.maxCaptionLength
        : VALIDATION_CONFIG.maxTextLength;
    // Check text length
    if (text.length > maxLength) {
        return {
            isValid: false,
            reason: `Text exceeds maximum length of ${maxLength} characters`,
            severity: "warning",
        };
    }
    // Get spam settings from settings manager
    const maxRepeatedChars = settingsManager_1.settingsManager.getMaxRepeatedChars();
    const maxRepeatedCharsPercent = settingsManager_1.settingsManager.getMaxRepeatedCharsPercent();
    // Check for excessive repeated characters
    const repeatedCharMatch = text.match(/(.)\1+/g);
    if (repeatedCharMatch) {
        const maxRepeated = Math.max(...repeatedCharMatch.map((m) => m.length));
        if (maxRepeated > maxRepeatedChars) {
            return {
                isValid: false,
                reason: `Message contains excessive repeated characters (${maxRepeated} characters repeated). ` +
                    `Please use normal text formatting.`,
                severity: "warning",
            };
        }
        // Check percentage of repeated characters
        // Only count the extra repetitions (subtract 1 from each match length)
        // Example: "ooo" has 3 chars but only 2 are repetitions (first 'o' is original)
        const repeatedCharsTotal = repeatedCharMatch.reduce((sum, m) => sum + (m.length - 1), 0);
        const repeatedPercent = repeatedCharsTotal / text.length;
        if (repeatedPercent > maxRepeatedCharsPercent) {
            return {
                isValid: false,
                reason: `Message contains too many repeated characters (${Math.round(repeatedPercent * 100)}% of message). ` + `Please use normal text formatting.`,
                severity: "warning",
            };
        }
    }
    // Check if spam detection is enabled via settings
    if (settingsManager_1.settingsManager.getSpamDetectionEnabled()) {
        const spamAnalysis = calculateSpamScore(text);
        const rejectThreshold = settingsManager_1.settingsManager.getSpamRejectThreshold();
        const warnThreshold = settingsManager_1.settingsManager.getSpamWarnThreshold();
        if (spamAnalysis.score >= rejectThreshold) {
            getLogger().warn("Message rejected as spam", {
                score: spamAnalysis.score,
                indicators: spamAnalysis.indicators,
                textPreview: text.substring(0, 100),
            });
            return {
                isValid: false,
                reason: `⚠️ <b>Spam Detection</b>\n\n` +
                    `Your message was flagged as potential spam (score: ${spamAnalysis.score}/100).\n\n` +
                    `<b>Detected indicators:</b>\n` +
                    spamAnalysis.details
                        .slice(0, 3)
                        .map((d) => `• ${formatIndicatorName(d.indicator)}`)
                        .join("\n") +
                    (spamAnalysis.details.length > 3
                        ? `\n• ... and ${spamAnalysis.details.length - 3} more`
                        : "") +
                    `\n\n<i>If you believe this is a mistake, please contact an admin.</i>`,
                severity: "error",
            };
        }
        else if (spamAnalysis.score >= warnThreshold) {
            getLogger().info("Message flagged as suspicious but allowed", {
                score: spamAnalysis.score,
                indicators: spamAnalysis.indicators,
                textPreview: text.substring(0, 100),
            });
        }
    }
    return { isValid: true };
}
/**
 * Validate media content (file type and size)
 *
 * @param message - The Telegram message containing media
 * @returns ValidationResult indicating if media is valid
 */
function validateMediaContent(message) {
    // Extract file info from different media types
    let fileSize;
    let mimeType;
    if ("photo" in message && message.photo) {
        // Photos are arrays of different sizes, check the largest
        const largestPhoto = message.photo[message.photo.length - 1];
        fileSize = largestPhoto?.file_size;
        mimeType = "image/jpeg"; // Telegram photos are always JPEG
    }
    else if ("video" in message && message.video) {
        fileSize = message.video.file_size;
        mimeType = message.video.mime_type;
    }
    else if ("document" in message && message.document) {
        fileSize = message.document.file_size;
        mimeType = message.document.mime_type;
    }
    else if ("audio" in message && message.audio) {
        fileSize = message.audio.file_size;
        mimeType = message.audio.mime_type;
    }
    else if ("voice" in message && message.voice) {
        fileSize = message.voice.file_size;
        mimeType = message.voice.mime_type;
    }
    else if ("video_note" in message && message.video_note) {
        fileSize = message.video_note.file_size;
        mimeType = "video/mp4"; // Video notes are always MP4
    }
    else if ("sticker" in message && message.sticker) {
        fileSize = message.sticker.file_size;
        // Stickers can be WebP or TGS (animated)
        mimeType = message.sticker.is_animated
            ? "application/x-tgsticker"
            : "image/webp";
    }
    else if ("animation" in message && message.animation) {
        fileSize = message.animation.file_size;
        mimeType = message.animation.mime_type;
    }
    // Check file size
    const maxFileSize = getMaxFileSize();
    if (fileSize && fileSize > maxFileSize) {
        return {
            isValid: false,
            reason: `File size exceeds maximum of ${maxFileSize / 1024 / 1024}MB`,
            severity: "warning",
        };
    }
    // Check file type if restrictions are configured
    if (mimeType &&
        VALIDATION_CONFIG.allowedFileTypes.length > 0 &&
        !VALIDATION_CONFIG.allowedFileTypes.includes(mimeType)) {
        return {
            isValid: false,
            reason: `File type ${mimeType} is not allowed`,
            severity: "warning",
        };
    }
    return { isValid: true };
}
/**
 * Validate a Telegram message for content policy violations
 *
 * Checks both text content and media content if present.
 *
 * @param message - The Telegram message to validate
 * @returns ValidationResult indicating if message is valid
 */
function validateMessage(message) {
    // Validate text content if present
    if ("text" in message && message.text) {
        const textValidation = validateTextContent(message.text, false);
        if (!textValidation.isValid) {
            return textValidation;
        }
    }
    // Validate caption if present
    if ("caption" in message && message.caption) {
        const captionValidation = validateTextContent(message.caption, true);
        if (!captionValidation.isValid) {
            return captionValidation;
        }
    }
    // Validate media content if present
    const hasMedia = "photo" in message ||
        "video" in message ||
        "document" in message ||
        "audio" in message ||
        "voice" in message ||
        "video_note" in message ||
        "sticker" in message ||
        "animation" in message;
    if (hasMedia) {
        const mediaValidation = validateMediaContent(message);
        if (!mediaValidation.isValid) {
            return mediaValidation;
        }
    }
    return { isValid: true };
}
/**
 * Update validation configuration at runtime
 *
 * @param config - Partial configuration to update
 */
function updateValidationConfig(config) {
    Object.assign(VALIDATION_CONFIG, config);
    getLogger().info("Content validation configuration updated", { config });
}
/**
 * Get current validation configuration
 *
 * @returns Current validation configuration
 */
function getValidationConfig() {
    return { ...VALIDATION_CONFIG };
}
