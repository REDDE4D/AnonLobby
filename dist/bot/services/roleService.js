"use strict";
/**
 * Role Service - Custom Roles System
 *
 * Central module for role operations with an in-memory cache (RoleCache).
 * Provides permission checking, hierarchy enforcement, and role CRUD.
 *
 * Pattern follows settingsManager.ts: loads all roles on startup,
 * auto-refreshes periodically, invalidates on CRUD operations.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.roleCache = void 0;
exports.hasPermission = hasPermission;
exports.hasAnyPermission = hasAnyPermission;
exports.hasAllPermissions = hasAllPermissions;
exports.canModerate = canModerate;
exports.getHierarchyLevel = getHierarchyLevel;
exports.getUserRole = getUserRole;
exports.getAllRoles = getAllRoles;
exports.getRoleById = getRoleById;
exports.getRoleByName = getRoleByName;
exports.createRole = createRole;
exports.updateRole = updateRole;
exports.deleteRole = deleteRole;
exports.getRoleUserCounts = getRoleUserCounts;
const db_1 = require("../../db");
const logger_1 = require("../../utils/logger");
// ---------------------------------------------------------------------------
// RoleCache singleton
// ---------------------------------------------------------------------------
class RoleCache {
    rolesById = new Map();
    rolesByName = new Map();
    refreshInterval = null;
    isInitializing = false;
    /** Initialize cache by loading all roles from DB */
    async initialize() {
        if (this.isInitializing) {
            logger_1.logger.warn("[RoleCache] Already initializing, skipping");
            return;
        }
        if (this.rolesById.size > 0) {
            logger_1.logger.warn("[RoleCache] Already initialized, skipping");
            return;
        }
        this.isInitializing = true;
        try {
            await this.refresh();
            logger_1.logger.info(`[RoleCache] Initialized with ${this.rolesById.size} roles`);
        }
        catch (error) {
            logger_1.logger.error("[RoleCache] Failed to initialize:", error);
        }
        finally {
            this.isInitializing = false;
        }
    }
    /** Reload all roles from DB */
    async refresh() {
        const roles = await (0, db_1.queryMany)("SELECT * FROM roles ORDER BY hierarchy_level ASC", []);
        this.rolesById.clear();
        this.rolesByName.clear();
        for (const role of roles) {
            // Parse JSONB permissions if returned as string
            if (typeof role.permissions === "string") {
                role.permissions = JSON.parse(role.permissions);
            }
            this.rolesById.set(role.id, role);
            this.rolesByName.set(role.name, role);
        }
    }
    /** Invalidate cache (triggers immediate refresh) */
    async invalidate() {
        await this.refresh();
        logger_1.logger.debug("[RoleCache] Cache invalidated and refreshed");
    }
    /** Start periodic auto-refresh */
    startAutoRefresh(intervalMs = 5 * 60 * 1000) {
        if (this.refreshInterval) {
            clearInterval(this.refreshInterval);
        }
        this.refreshInterval = setInterval(async () => {
            try {
                await this.refresh();
                logger_1.logger.debug("[RoleCache] Auto-refreshed");
            }
            catch (error) {
                logger_1.logger.error("[RoleCache] Auto-refresh failed:", error);
            }
        }, intervalMs);
    }
    /** Stop auto-refresh */
    stopAutoRefresh() {
        if (this.refreshInterval) {
            clearInterval(this.refreshInterval);
            this.refreshInterval = null;
        }
    }
    getById(id) {
        return this.rolesById.get(id);
    }
    getByName(name) {
        return this.rolesByName.get(name);
    }
    getAll() {
        return Array.from(this.rolesById.values());
    }
    /**
     * Check if a role has a specific permission flag
     */
    hasPermission(roleId, permission) {
        const role = this.rolesById.get(roleId);
        if (!role)
            return false;
        return role.permissions[permission] === true;
    }
    /**
     * Check if a role has any of the given permissions
     */
    hasAnyPermission(roleId, permissions) {
        const role = this.rolesById.get(roleId);
        if (!role)
            return false;
        return permissions.some((p) => role.permissions[p] === true);
    }
    /**
     * Check if moderator's role can moderate target's role
     * A role can moderate another if its hierarchy_level is strictly higher
     */
    canModerate(moderatorRoleId, targetRoleId) {
        const moderatorRole = this.rolesById.get(moderatorRoleId);
        const targetRole = this.rolesById.get(targetRoleId);
        if (!moderatorRole || !targetRole)
            return false;
        return moderatorRole.hierarchy_level > targetRole.hierarchy_level;
    }
}
exports.roleCache = new RoleCache();
// ---------------------------------------------------------------------------
// Permission checking helpers (operate on User objects)
// ---------------------------------------------------------------------------
/**
 * Check if a user has a specific permission
 */
function hasPermission(user, permission) {
    return exports.roleCache.hasPermission(user.role_id, permission);
}
/**
 * Check if a user has any of the specified permissions
 */
function hasAnyPermission(user, permissions) {
    return exports.roleCache.hasAnyPermission(user.role_id, permissions);
}
/**
 * Check if a user has all of the specified permissions
 */
function hasAllPermissions(user, permissions) {
    const role = exports.roleCache.getById(user.role_id);
    if (!role)
        return false;
    return permissions.every((p) => role.permissions[p] === true);
}
/**
 * Check if moderator can moderate target (hierarchy check)
 */
function canModerate(moderator, target) {
    return exports.roleCache.canModerate(moderator.role_id, target.role_id);
}
/**
 * Get the hierarchy level for a user's role
 */
function getHierarchyLevel(user) {
    const role = exports.roleCache.getById(user.role_id);
    return role?.hierarchy_level ?? 0;
}
/**
 * Get the role object for a user
 */
function getUserRole(user) {
    return exports.roleCache.getById(user.role_id);
}
async function getAllRoles() {
    const roles = await (0, db_1.queryMany)("SELECT * FROM roles ORDER BY hierarchy_level ASC", []);
    for (const role of roles) {
        if (typeof role.permissions === "string") {
            role.permissions = JSON.parse(role.permissions);
        }
    }
    return roles;
}
async function getRoleById(id) {
    const role = await (0, db_1.queryOne)("SELECT * FROM roles WHERE id = $1", [id]);
    if (role && typeof role.permissions === "string") {
        role.permissions = JSON.parse(role.permissions);
    }
    return role;
}
async function getRoleByName(name) {
    const role = await (0, db_1.queryOne)("SELECT * FROM roles WHERE name = $1", [
        name,
    ]);
    if (role && typeof role.permissions === "string") {
        role.permissions = JSON.parse(role.permissions);
    }
    return role;
}
async function createRole(data) {
    const role = await (0, db_1.queryOne)(`INSERT INTO roles (name, display_tag, hierarchy_level, relay_priority, color, emoji,
       permissions, protect_content_exempt, can_post_links, can_post_usernames,
       bypass_maintenance, bypass_content_restrictions, bypass_weekly_quota,
       bypass_initial_quota, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING *`, [
        data.name,
        data.display_tag ?? null,
        data.hierarchy_level ?? 0,
        data.relay_priority ?? 100,
        data.color ?? null,
        data.emoji ?? null,
        JSON.stringify(data.permissions ?? {}),
        data.protect_content_exempt ?? false,
        data.can_post_links ?? false,
        data.can_post_usernames ?? false,
        data.bypass_maintenance ?? false,
        data.bypass_content_restrictions ?? false,
        data.bypass_weekly_quota ?? false,
        data.bypass_initial_quota ?? false,
        data.created_by ?? null,
    ]);
    if (!role)
        throw new Error("Failed to create role");
    if (typeof role.permissions === "string") {
        role.permissions = JSON.parse(role.permissions);
    }
    await exports.roleCache.invalidate();
    return role;
}
async function updateRole(id, data) {
    // Build dynamic SET clause from provided fields
    const setClauses = [];
    const values = [];
    let paramIndex = 1;
    const fields = [
        ["name", "name", (v) => v],
        ["display_tag", "display_tag", (v) => v],
        ["hierarchy_level", "hierarchy_level", (v) => v],
        ["relay_priority", "relay_priority", (v) => v],
        ["color", "color", (v) => v],
        ["emoji", "emoji", (v) => v],
        ["permissions", "permissions", (v) => JSON.stringify(v)],
        ["protect_content_exempt", "protect_content_exempt", (v) => v],
        ["can_post_links", "can_post_links", (v) => v],
        ["can_post_usernames", "can_post_usernames", (v) => v],
        ["bypass_maintenance", "bypass_maintenance", (v) => v],
        ["bypass_content_restrictions", "bypass_content_restrictions", (v) => v],
        ["bypass_weekly_quota", "bypass_weekly_quota", (v) => v],
        ["bypass_initial_quota", "bypass_initial_quota", (v) => v],
    ];
    for (const [key, column, transform] of fields) {
        if (data[key] !== undefined) {
            const castSuffix = key === "permissions" ? "::jsonb" : "";
            setClauses.push(`${column} = $${paramIndex}${castSuffix}`);
            values.push(transform(data[key]));
            paramIndex++;
        }
    }
    if (setClauses.length === 0) {
        const existing = await getRoleById(id);
        if (!existing)
            throw new Error("Role not found");
        return existing;
    }
    setClauses.push(`updated_at = NOW()`);
    values.push(id);
    const role = await (0, db_1.queryOne)(`UPDATE roles SET ${setClauses.join(", ")} WHERE id = $${paramIndex} RETURNING *`, values);
    if (!role)
        throw new Error("Role not found");
    if (typeof role.permissions === "string") {
        role.permissions = JSON.parse(role.permissions);
    }
    await exports.roleCache.invalidate();
    return role;
}
async function deleteRole(id) {
    const role = await getRoleById(id);
    if (!role)
        throw new Error("Role not found");
    if (role.is_system)
        throw new Error("Cannot delete system roles");
    // Get the default 'user' role to reassign users
    const userRole = exports.roleCache.getByName("user");
    if (!userRole)
        throw new Error("Default 'user' role not found");
    // Reassign all users with this role to 'user'
    await (0, db_1.query)(`UPDATE users SET role_id = $1, role = 'user' WHERE role_id = $2`, [userRole.id, id]);
    await (0, db_1.query)("DELETE FROM roles WHERE id = $1", [id]);
    await exports.roleCache.invalidate();
    logger_1.logger.info(`[RoleService] Deleted role '${role.name}' (id=${id}), reassigned users to 'user'`);
}
/**
 * Get user counts per role
 */
async function getRoleUserCounts() {
    const rows = await (0, db_1.queryMany)("SELECT role_id, COUNT(*)::int as count FROM users WHERE is_archived = FALSE GROUP BY role_id", []);
    const counts = {};
    for (const row of rows) {
        counts[row.role_id] = row.count;
    }
    return counts;
}
