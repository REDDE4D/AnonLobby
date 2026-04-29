"use strict";
/**
 * Role-Based Access Control Middleware
 * Provides role checking middleware for protected routes
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireMod = requireMod;
exports.requireAdmin = requireAdmin;
exports.canModerateUser = canModerateUser;
exports.requireCanModerate = requireCanModerate;
const roleService_1 = require("../../bot/services/roleService");
/**
 * Require moderator role (mod or admin)
 * Bypassed when dashboard API key auth is used (req.dashboardApiKeyAuth = true)
 */
function requireMod(req, res, next) {
    // Bypass role check for dashboard API key auth
    if (req.dashboardApiKeyAuth) {
        next();
        return;
    }
    if (!req.user) {
        res.status(401).json({ error: "Authentication required" });
        return;
    }
    if (!(0, roleService_1.hasAnyPermission)(req.user, ["warn_users", "kick_users", "ban_users", "mute_users", "manage_settings"])) {
        res.status(403).json({ error: "Access denied - moderator role required" });
        return;
    }
    next();
}
/**
 * Require admin role only
 * Bypassed when dashboard API key auth is used (req.dashboardApiKeyAuth = true)
 */
function requireAdmin(req, res, next) {
    // Bypass role check for dashboard API key auth
    if (req.dashboardApiKeyAuth) {
        next();
        return;
    }
    if (!req.user) {
        res.status(401).json({ error: "Authentication required" });
        return;
    }
    if (!(0, roleService_1.hasPermission)(req.user, "manage_settings")) {
        res.status(403).json({ error: "Access denied - admin role required" });
        return;
    }
    next();
}
/**
 * Check if the requesting user can moderate the target user
 * Uses role hierarchy levels from the roles table.
 * Overloaded: accepts either (requesterRoleId, targetRoleId) as numbers
 * or (requesterRole, targetRole) as legacy strings for backward compatibility.
 */
function canModerateUser(requesterRole, targetRole) {
    // If numeric role_ids are passed, use roleCache directly
    if (typeof requesterRole === "number" && typeof targetRole === "number") {
        return roleService_1.roleCache.canModerate(requesterRole, targetRole);
    }
    // Legacy string path - look up roles by name
    const reqRole = typeof requesterRole === "string"
        ? roleService_1.roleCache.getByName(requesterRole)
        : roleService_1.roleCache.getById(requesterRole);
    const tgtRole = typeof targetRole === "string"
        ? roleService_1.roleCache.getByName(targetRole)
        : roleService_1.roleCache.getById(targetRole);
    if (!reqRole || !tgtRole)
        return false;
    return reqRole.hierarchy_level > tgtRole.hierarchy_level;
}
/**
 * Middleware factory to check if user can moderate the target
 * Used for moderation actions that require the target user ID in params
 */
function requireCanModerate(getTargetUser) {
    return async (req, res, next) => {
        if (!req.user) {
            res.status(401).json({ error: "Authentication required" });
            return;
        }
        try {
            const targetUser = await getTargetUser(req);
            if (!targetUser) {
                res.status(404).json({ error: "Target user not found" });
                return;
            }
            if (!canModerateUser(req.user.role_id, targetUser.role_id)) {
                res.status(403).json({
                    error: "Cannot moderate users with equal or higher role",
                });
                return;
            }
            next();
        }
        catch (error) {
            res.status(500).json({ error: "Error checking moderation permissions" });
        }
    };
}
