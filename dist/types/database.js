"use strict";
/**
 * Database entity type definitions
 * These interfaces match the PostgreSQL schema defined in db/migrations/
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PERMISSION_GROUPS = void 0;
/**
 * Permission groups for dashboard UI organization
 */
exports.PERMISSION_GROUPS = {
    basic: {
        label: "Basic Privileges",
        permissions: [
            "view_help",
            "view_stats",
            "view_rules",
            "flag_content",
            "block_users",
            "use_reactions",
            "view_leaderboard",
        ],
    },
    moderation: {
        label: "Moderation Actions",
        permissions: [
            "warn_users",
            "kick_users",
            "ban_users",
            "mute_users",
            "unmute_users",
            "unban_users",
            "delete_messages",
            "view_moderation_history",
        ],
    },
    user_management: {
        label: "User Management",
        permissions: [
            "view_members",
            "view_user_info",
            "approve_users",
            "reject_users",
            "promote_users",
            "whitelist_users",
            "purge_users",
            "check_blocked_users",
        ],
    },
    content: {
        label: "Content Management",
        permissions: [
            "manage_rules",
            "manage_announcements",
            "manage_blocked_media",
            "manage_rejection_reasons",
            "manage_welcome_message",
            "manage_polls",
            "manage_topics",
        ],
    },
    flags: {
        label: "Flags",
        permissions: [
            "view_flags",
            "resolve_flags",
        ],
    },
    system: {
        label: "System Administration",
        permissions: [
            "manage_settings",
            "system_control",
            "maintenance_mode",
            "view_system_stats",
            "manage_roles",
            "manage_dashboard",
            "view_audit_log",
        ],
    },
};
