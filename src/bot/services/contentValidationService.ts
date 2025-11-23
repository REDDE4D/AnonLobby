import { Message as TelegramMessage } from "telegraf/types";

/**
 * Content validation result
 */
export interface ValidationResult {
  /** Whether the content passed validation */
  isValid: boolean;
  /** Reason for rejection if invalid */
  reason?: string;
  /** Severity of the issue (for logging) */
  severity?: "warning" | "error";
}

/**
 * Configuration for content validation
 */
const VALIDATION_CONFIG = {
  // Maximum text length (Telegram's limit is 4096, we use a stricter limit)
  maxTextLength: 4000,
  // Maximum caption length for media
  maxCaptionLength: 1000,
  // Spam detection: maximum consecutive repeated characters
  maxRepeatedChars: 10,
  // Spam detection: maximum percentage of message that can be repeated chars
  maxRepeatedCharsPercent: 0.5,
  // Spam patterns (case-insensitive regex patterns)
  spamPatterns: [
    /(.)\1{20,}/i, // 20+ repeated characters
    /(buy|click|visit|download|free).*(here|now|today)/i, // Common spam phrases
  ],
  // Allowed file types for media (empty means all allowed)
  allowedFileTypes: [] as string[],
  // Maximum file size in bytes - loaded lazily to avoid circular dependency
  // Access via getMaxFileSize() function
  maxFileSize: undefined as number | undefined,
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
function getMaxFileSize(): number {
  // Lazy load config to avoid circular dependency
  // Default to 2GB if not set (Telegram's Bot API limit)
  if (VALIDATION_CONFIG.maxFileSize === undefined) {
    const { config } = require("../../utils/config");
    VALIDATION_CONFIG.maxFileSize = config.maxFileSize;
  }
  return VALIDATION_CONFIG.maxFileSize!;
}

/**
 * Validate text content for spam and inappropriate content
 *
 * @param text - The text to validate
 * @param isCaption - Whether this is a caption (different length limit)
 * @returns ValidationResult indicating if content is valid
 */
export function validateTextContent(
  text: string,
  isCaption: boolean = false
): ValidationResult {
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

  // Check for excessive repeated characters
  const repeatedCharMatch = text.match(/(.)\1+/g);
  if (repeatedCharMatch) {
    const maxRepeated = Math.max(...repeatedCharMatch.map((m) => m.length));
    if (maxRepeated > VALIDATION_CONFIG.maxRepeatedChars) {
      return {
        isValid: false,
        reason:
          "Message contains excessive repeated characters (possible spam)",
        severity: "warning",
      };
    }

    // Check percentage of repeated characters
    // Only count the extra repetitions (subtract 1 from each match length)
    // Example: "ooo" has 3 chars but only 2 are repetitions (first 'o' is original)
    const repeatedCharsTotal = repeatedCharMatch.reduce(
      (sum, m) => sum + (m.length - 1),
      0
    );
    const repeatedPercent = repeatedCharsTotal / text.length;
    if (repeatedPercent > VALIDATION_CONFIG.maxRepeatedCharsPercent) {
      return {
        isValid: false,
        reason: "Message contains too many repeated characters (possible spam)",
        severity: "warning",
      };
    }
  }

  // Check for known spam patterns
  for (const pattern of VALIDATION_CONFIG.spamPatterns) {
    if (pattern.test(text)) {
      getLogger().warn("Spam pattern detected in message", {
        pattern: pattern.toString(),
        textPreview: text.substring(0, 100),
      });
      return {
        isValid: false,
        reason: "Message contains spam-like patterns",
        severity: "warning",
      };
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
export function validateMediaContent(
  message: TelegramMessage
): ValidationResult {
  // Extract file info from different media types
  let fileSize: number | undefined;
  let mimeType: string | undefined;

  if ("photo" in message && message.photo) {
    // Photos are arrays of different sizes, check the largest
    const largestPhoto = message.photo[message.photo.length - 1];
    fileSize = largestPhoto?.file_size;
    mimeType = "image/jpeg"; // Telegram photos are always JPEG
  } else if ("video" in message && message.video) {
    fileSize = message.video.file_size;
    mimeType = message.video.mime_type;
  } else if ("document" in message && message.document) {
    fileSize = message.document.file_size;
    mimeType = message.document.mime_type;
  } else if ("audio" in message && message.audio) {
    fileSize = message.audio.file_size;
    mimeType = message.audio.mime_type;
  } else if ("voice" in message && message.voice) {
    fileSize = message.voice.file_size;
    mimeType = message.voice.mime_type;
  } else if ("video_note" in message && message.video_note) {
    fileSize = message.video_note.file_size;
    mimeType = "video/mp4"; // Video notes are always MP4
  } else if ("sticker" in message && message.sticker) {
    fileSize = message.sticker.file_size;
    // Stickers can be WebP or TGS (animated)
    mimeType = message.sticker.is_animated
      ? "application/x-tgsticker"
      : "image/webp";
  } else if ("animation" in message && message.animation) {
    fileSize = message.animation.file_size;
    mimeType = message.animation.mime_type;
  }

  // Check file size
  const maxFileSize = getMaxFileSize();
  if (fileSize && fileSize > maxFileSize) {
    return {
      isValid: false,
      reason: `File size exceeds maximum of ${
        maxFileSize / 1024 / 1024
      }MB`,
      severity: "warning",
    };
  }

  // Check file type if restrictions are configured
  if (
    mimeType &&
    VALIDATION_CONFIG.allowedFileTypes.length > 0 &&
    !VALIDATION_CONFIG.allowedFileTypes.includes(mimeType)
  ) {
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
export function validateMessage(message: TelegramMessage): ValidationResult {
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
  const hasMedia =
    "photo" in message ||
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
export function updateValidationConfig(
  config: Partial<typeof VALIDATION_CONFIG>
): void {
  Object.assign(VALIDATION_CONFIG, config);
  getLogger().info("Content validation configuration updated", { config });
}

/**
 * Get current validation configuration
 *
 * @returns Current validation configuration
 */
export function getValidationConfig(): typeof VALIDATION_CONFIG {
  return { ...VALIDATION_CONFIG };
}
