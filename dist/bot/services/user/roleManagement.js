"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.setUserRole = setUserRole;
exports.setUserRoleById = setUserRoleById;
exports.setWhitelist = setWhitelist;
const db_1 = require("../../../db");
const roleService_1 = require("../roleService");
/**
 * Set user role by role name (legacy enum string)
 * Dual-writes both `role` (legacy ENUM) and `role_id` (new FK) for backward compatibility.
 * When promoting to a role with hierarchy_level >= 50 (mod level), also sets is_approved = TRUE
 * (mods/admins must be able to receive all messages to moderate them)
 */
async function setUserRole(userId, role) {
    // Look up the corresponding role_id from the cache
    const roleObj = roleService_1.roleCache.getByName(role);
    const roleId = roleObj?.id;
    // Auto-approve if hierarchy_level >= 50 (mod level or above)
    const shouldApprove = roleObj ? roleObj.hierarchy_level >= 50 : (role === "mod" || role === "admin");
    const user = await (0, db_1.queryOne)(`UPDATE users
     SET role = $1,
         role_id = COALESCE($4, role_id),
         is_approved = CASE WHEN $2 = TRUE THEN TRUE ELSE is_approved END
     WHERE id = $3
     RETURNING *`, [role, shouldApprove, userId, roleId ?? null]);
    if (!user) {
        throw new Error("User not found");
    }
    return user;
}
/**
 * Set user role by role_id (new custom roles system)
 * Dual-writes both `role_id` (new FK) and `role` (legacy ENUM) for backward compatibility.
 * The legacy `role` column is set by mapping the role name to the closest ENUM value.
 * When the role has hierarchy_level >= 50, also sets is_approved = TRUE.
 *
 * @param userId - Database ID of the user
 * @param roleId - ID of the role from the roles table
 * @returns Updated User object
 */
async function setUserRoleById(userId, roleId) {
    // Look up the role from cache to get the name for dual-write
    const roleObj = roleService_1.roleCache.getById(roleId);
    if (!roleObj) {
        throw new Error(`Role with id ${roleId} not found`);
    }
    // Map role name to legacy ENUM value for backward compatibility
    // If the role name matches a known ENUM value, use it; otherwise default to 'user'
    const legacyEnumValues = ["user", "mod", "admin"];
    const legacyRole = legacyEnumValues.includes(roleObj.name)
        ? roleObj.name
        : "user";
    // Auto-approve if hierarchy_level >= 50 (mod level or above)
    const shouldApprove = roleObj.hierarchy_level >= 50;
    const user = await (0, db_1.queryOne)(`UPDATE users
     SET role_id = $1,
         role = $2,
         is_approved = CASE WHEN $3 = TRUE THEN TRUE ELSE is_approved END
     WHERE id = $4
     RETURNING *`, [roleId, legacyRole, shouldApprove, userId]);
    if (!user) {
        throw new Error("User not found");
    }
    return user;
}
/**
 * Set whitelist status
 * When whitelisting, also sets is_approved = TRUE (whitelisted users are implicitly approved)
 * When removing from whitelist, preserves existing is_approved state
 */
async function setWhitelist(userId, isWhitelisted) {
    const user = await (0, db_1.queryOne)(`UPDATE users
     SET is_whitelisted = $1,
         is_approved = CASE WHEN $1 = TRUE THEN TRUE ELSE is_approved END
     WHERE id = $2
     RETURNING *`, [isWhitelisted, userId]);
    if (!user) {
        throw new Error("User not found");
    }
    return user;
}
