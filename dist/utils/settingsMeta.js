"use strict";
/**
 * Bot-side settings metadata for sub-group navigation in Telegram menu.
 * Defines category display info, sub-group structure, and helper functions.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CATEGORY_SUB_GROUPS = exports.CATEGORY_DISPLAY = void 0;
exports.getSubGroup = getSubGroup;
exports.getSubGroupForKey = getSubGroupForKey;
exports.getSettingLabel = getSettingLabel;
/** Category display metadata (emoji + label for category headers). */
exports.CATEGORY_DISPLAY = {
    quotas: { icon: "⚙️", label: "Quota Settings" },
    moderation: { icon: "🛡️", label: "Moderation Settings" },
    relay: { icon: "📨", label: "Relay Settings" },
    aliases: { icon: "👤", label: "Alias Settings" },
    rate_limits: { icon: "⚡", label: "Rate Limit Settings" },
    approval: { icon: "✅", label: "Approval Settings" },
    system: { icon: "🔧", label: "System Settings" },
};
/**
 * Sub-group definitions per category.
 * Categories with <=5 settings have hasSubGroups: false.
 */
exports.CATEGORY_SUB_GROUPS = {
    quotas: {
        hasSubGroups: true,
        subGroups: [
            {
                slug: "weekly",
                label: "Weekly Quota",
                icon: "📅",
                keys: ["quota_enforcement_enabled", "weekly_media_requirement", "duplicate_detection_window_days"],
            },
            {
                slug: "onboarding",
                label: "Initial Onboarding",
                icon: "🚀",
                keys: ["initial_media_requirement", "initial_media_window_minutes"],
            },
            {
                slug: "cooldowns",
                label: "Cooldowns",
                icon: "⏱️",
                keys: ["quota_failure_cooldown_minutes", "rejection_cooldown_minutes"],
            },
        ],
    },
    moderation: {
        hasSubGroups: false,
        subGroups: [],
    },
    relay: {
        hasSubGroups: true,
        subGroups: [
            {
                slug: "batching",
                label: "Batching",
                icon: "📦",
                keys: ["relay_batch_size", "relay_batch_delay_ms", "parallel_batches", "max_media_group_size"],
            },
            {
                slug: "duplicates",
                label: "Duplicate Detection",
                icon: "🔍",
                keys: ["duplicate_detection_enabled", "duplicate_detection_window_minutes"],
            },
            {
                slug: "spam",
                label: "Spam Detection",
                icon: "🛡️",
                keys: ["spam_detection_enabled", "spam_reject_threshold", "spam_warn_threshold", "max_repeated_chars", "max_repeated_chars_percent"],
            },
            {
                slug: "content",
                label: "Content",
                icon: "💬",
                keys: ["username_blocking_enabled", "relay_identity_link_enabled"],
            },
            {
                slug: "protection",
                label: "Content Protection",
                icon: "🔒",
                keys: ["protect_content", "protect_content_exempt_admins", "protect_content_exempt_mods", "protect_content_exempt_whitelisted"],
            },
            {
                slug: "ratings",
                label: "Ratings",
                icon: "⭐",
                keys: ["media_ratings_enabled", "rating_like_reputation_points", "rating_dislike_reputation_points"],
            },
        ],
    },
    aliases: {
        hasSubGroups: false,
        subGroups: [],
    },
    rate_limits: {
        hasSubGroups: true,
        subGroups: [
            {
                slug: "general",
                label: "General",
                icon: "📊",
                keys: ["user_rate_limit_per_minute", "members_list_page_size", "flags_display_limit", "queue_job_limit_per_minute"],
            },
            {
                slug: "autoblock",
                label: "Auto-Block",
                icon: "🚫",
                keys: ["user_rate_auto_block_violations", "user_rate_auto_block_duration_hours"],
            },
            {
                slug: "commands",
                label: "Command Limits",
                icon: "🎯",
                keys: ["command_rate_flag_per_minute", "command_rate_block_per_minute", "command_rate_user_per_minute"],
            },
        ],
    },
    approval: {
        hasSubGroups: true,
        subGroups: [
            {
                slug: "general",
                label: "General",
                icon: "📋",
                keys: ["approval_enabled", "approval_mode"],
            },
            {
                slug: "textmode",
                label: "Text Mode",
                icon: "✍️",
                keys: ["approval_text_min_length", "approval_text_max_length", "approval_hybrid_require_both"],
            },
            {
                slug: "registration",
                label: "Registration",
                icon: "📝",
                keys: ["registration_open", "registration_allowed_ids", "max_lobby_size"],
            },
        ],
    },
    system: {
        hasSubGroups: true,
        subGroups: [
            {
                slug: "maintenance",
                label: "Maintenance",
                icon: "🔧",
                keys: ["maintenance_mode", "maintenance_reason", "maintenance_end_time", "maintenance_message_ids"],
            },
            {
                slug: "restrictions",
                label: "Content Restrictions",
                icon: "🚫",
                keys: [
                    "messages_restricted",
                    "media_restricted",
                    "photos_restricted",
                    "videos_restricted",
                    "audio_restricted",
                    "voice_restricted",
                    "video_notes_restricted",
                    "documents_restricted",
                    "stickers_restricted",
                    "gifs_restricted",
                    "deleted_message_image_file_id",
                ],
            },
            {
                slug: "cache",
                label: "Cache",
                icon: "💾",
                keys: ["cache_default_max_size", "cache_small_max_size"],
            },
            {
                slug: "logging",
                label: "Logging",
                icon: "📝",
                keys: ["log_level"],
            },
            {
                slug: "dashboard",
                label: "Dashboard Connection",
                icon: "🖥️",
                keys: ["dashboard_url", "dashboard_api_key", "dashboard_bot_id"],
            },
            {
                slug: "topics",
                label: "Topics",
                icon: "📂",
                keys: ["topics_enabled", "topics_approval_routing", "topics_flag_routing", "topics_audit_routing", "topics_botlog_routing"],
            },
        ],
    },
};
/** Get a sub-group by category and slug. */
function getSubGroup(category, slug) {
    const catMeta = exports.CATEGORY_SUB_GROUPS[category];
    if (!catMeta?.hasSubGroups)
        return undefined;
    return catMeta.subGroups.find((sg) => sg.slug === slug);
}
/** Look up which sub-group slug a setting key belongs to within a category. */
function getSubGroupForKey(category, key) {
    const catMeta = exports.CATEGORY_SUB_GROUPS[category];
    if (!catMeta?.hasSubGroups)
        return null;
    for (const sg of catMeta.subGroups) {
        if (sg.keys.includes(key))
            return sg.slug;
    }
    return null;
}
/** Get the human-readable label for a setting key (snake_case conversion). */
function getSettingLabel(key) {
    return key
        .split("_")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ");
}
