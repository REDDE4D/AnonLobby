// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { queryOne } from "../../../db";
import { User, UserRole } from "../../../types/database";
import { roleCache } from "../roleService";
import { invalidateRecipientCache } from "./recipientFilter";

/**
 * Set user role by role name (legacy enum string)
 * Dual-writes both `role` (legacy ENUM) and `role_id` (new FK) for backward compatibility.
 * When promoting to a role with hierarchy_level >= 50 (mod level), also sets is_approved = TRUE
 * (mods/admins must be able to receive all messages to moderate them)
 */
export async function setUserRole(
  userId: number,
  role: UserRole
): Promise<User> {
  // Look up the corresponding role_id from the cache
  const roleObj = roleCache.getByName(role);
  const roleId = roleObj?.id;

  // Auto-approve if hierarchy_level >= 50 (mod level or above)
  const shouldApprove = roleObj ? roleObj.hierarchy_level >= 50 : (role === "mod" || role === "admin");

  const user = await queryOne<User>(
    `UPDATE users
     SET role = $1,
         role_id = COALESCE($4, role_id),
         is_approved = CASE WHEN $2 = TRUE THEN TRUE ELSE is_approved END
     WHERE id = $3
     RETURNING *`,
    [role, shouldApprove, userId, roleId ?? null]
  );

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
export async function setUserRoleById(
  userId: number,
  roleId: number
): Promise<User> {
  // Look up the role from cache to get the name for dual-write
  const roleObj = roleCache.getById(roleId);
  if (!roleObj) {
    throw new Error(`Role with id ${roleId} not found`);
  }

  // Map role name to legacy ENUM value for backward compatibility
  // If the role name matches a known ENUM value, use it; otherwise default to 'user'
  const legacyEnumValues: UserRole[] = ["user", "mod", "admin"];
  const legacyRole: UserRole = legacyEnumValues.includes(roleObj.name as UserRole)
    ? (roleObj.name as UserRole)
    : "user";

  // Auto-approve if hierarchy_level >= 50 (mod level or above)
  const shouldApprove = roleObj.hierarchy_level >= 50;

  const user = await queryOne<User>(
    `UPDATE users
     SET role_id = $1,
         role = $2,
         is_approved = CASE WHEN $3 = TRUE THEN TRUE ELSE is_approved END
     WHERE id = $4
     RETURNING *`,
    [roleId, legacyRole, shouldApprove, userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  // Role changes affect admin-only topic eligibility, relay priority, and the
  // protect_content_exempt flag cached in recipient rows.
  invalidateRecipientCache();
  return user;
}

/**
 * Set whitelist status
 * When whitelisting, also sets is_approved = TRUE (whitelisted users are implicitly approved)
 * When removing from whitelist, preserves existing is_approved state
 */
export async function setWhitelist(
  userId: number,
  isWhitelisted: boolean
): Promise<User> {
  const user = await queryOne<User>(
    `UPDATE users
     SET is_whitelisted = $1,
         is_approved = CASE WHEN $1 = TRUE THEN TRUE ELSE is_approved END
     WHERE id = $2
     RETURNING *`,
    [isWhitelisted, userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  // Whitelist status affects admin-only / allow_whitelisted topic eligibility.
  invalidateRecipientCache();
  return user;
}
