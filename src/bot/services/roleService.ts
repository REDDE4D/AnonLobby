// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Role Service - Custom Roles System
 *
 * Central module for role operations with an in-memory cache (RoleCache).
 * Provides permission checking, hierarchy enforcement, and role CRUD.
 *
 * Pattern follows settingsManager.ts: loads all roles on startup,
 * auto-refreshes periodically, invalidates on CRUD operations.
 */

import { query, queryOne, queryMany } from "../../db";
import { Role, PermissionFlag, User } from "../../types/database";
import { logger } from "../../utils/logger";

// ---------------------------------------------------------------------------
// RoleCache singleton
// ---------------------------------------------------------------------------

class RoleCache {
  private rolesById: Map<number, Role> = new Map();
  private rolesByName: Map<string, Role> = new Map();
  private refreshInterval: NodeJS.Timeout | null = null;
  private isInitializing = false;

  /** Initialize cache by loading all roles from DB */
  async initialize(): Promise<void> {
    if (this.isInitializing) {
      logger.warn("[RoleCache] Already initializing, skipping");
      return;
    }
    if (this.rolesById.size > 0) {
      logger.warn("[RoleCache] Already initialized, skipping");
      return;
    }
    this.isInitializing = true;
    try {
      await this.refresh();
      logger.info(
        `[RoleCache] Initialized with ${this.rolesById.size} roles`
      );
    } catch (error) {
      logger.error("[RoleCache] Failed to initialize:", error);
    } finally {
      this.isInitializing = false;
    }
  }

  /** Reload all roles from DB */
  async refresh(): Promise<void> {
    const roles = await queryMany<Role>("SELECT * FROM roles ORDER BY hierarchy_level ASC", []);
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
  async invalidate(): Promise<void> {
    await this.refresh();
    logger.debug("[RoleCache] Cache invalidated and refreshed");
  }

  /** Start periodic auto-refresh */
  startAutoRefresh(intervalMs: number = 5 * 60 * 1000): void {
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
    }
    this.refreshInterval = setInterval(async () => {
      try {
        await this.refresh();
        logger.debug("[RoleCache] Auto-refreshed");
      } catch (error) {
        logger.error("[RoleCache] Auto-refresh failed:", error);
      }
    }, intervalMs);
  }

  /** Stop auto-refresh */
  stopAutoRefresh(): void {
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
      this.refreshInterval = null;
    }
  }

  getById(id: number): Role | undefined {
    return this.rolesById.get(id);
  }

  getByName(name: string): Role | undefined {
    return this.rolesByName.get(name);
  }

  getAll(): Role[] {
    return Array.from(this.rolesById.values());
  }

  /**
   * Check if a role has a specific permission flag
   */
  hasPermission(roleId: number, permission: PermissionFlag): boolean {
    const role = this.rolesById.get(roleId);
    if (!role) return false;
    return role.permissions[permission] === true;
  }

  /**
   * Check if a role has any of the given permissions
   */
  hasAnyPermission(roleId: number, permissions: PermissionFlag[]): boolean {
    const role = this.rolesById.get(roleId);
    if (!role) return false;
    return permissions.some((p) => role.permissions[p] === true);
  }

  /**
   * Check if moderator's role can moderate target's role
   * A role can moderate another if its hierarchy_level is strictly higher
   */
  canModerate(moderatorRoleId: number, targetRoleId: number): boolean {
    const moderatorRole = this.rolesById.get(moderatorRoleId);
    const targetRole = this.rolesById.get(targetRoleId);
    if (!moderatorRole || !targetRole) return false;
    return moderatorRole.hierarchy_level > targetRole.hierarchy_level;
  }
}

export const roleCache = new RoleCache();

// ---------------------------------------------------------------------------
// Permission checking helpers (operate on User objects)
// ---------------------------------------------------------------------------

/**
 * Check if a user has a specific permission
 */
export function hasPermission(user: User, permission: PermissionFlag): boolean {
  return roleCache.hasPermission(user.role_id, permission);
}

/**
 * Check if a user has any of the specified permissions
 */
export function hasAnyPermission(
  user: User,
  permissions: PermissionFlag[]
): boolean {
  return roleCache.hasAnyPermission(user.role_id, permissions);
}

/**
 * Check if a user has all of the specified permissions
 */
export function hasAllPermissions(
  user: User,
  permissions: PermissionFlag[]
): boolean {
  const role = roleCache.getById(user.role_id);
  if (!role) return false;
  return permissions.every((p) => role.permissions[p] === true);
}

/**
 * Check if moderator can moderate target (hierarchy check)
 */
export function canModerate(moderator: User, target: User): boolean {
  return roleCache.canModerate(moderator.role_id, target.role_id);
}

/**
 * Get the hierarchy level for a user's role
 */
export function getHierarchyLevel(user: User): number {
  const role = roleCache.getById(user.role_id);
  return role?.hierarchy_level ?? 0;
}

/**
 * Get the role object for a user
 */
export function getUserRole(user: User): Role | undefined {
  return roleCache.getById(user.role_id);
}

// ---------------------------------------------------------------------------
// Role CRUD
// ---------------------------------------------------------------------------

export interface CreateRoleInput {
  name: string;
  display_tag?: string | null;
  hierarchy_level?: number;
  relay_priority?: number;
  color?: string | null;
  emoji?: string | null;
  permissions?: Record<string, boolean>;
  protect_content_exempt?: boolean;
  can_post_links?: boolean;
  can_post_usernames?: boolean;
  bypass_maintenance?: boolean;
  bypass_content_restrictions?: boolean;
  bypass_weekly_quota?: boolean;
  bypass_initial_quota?: boolean;
  created_by?: number | null;
}

export type UpdateRoleInput = Partial<Omit<CreateRoleInput, "created_by">>;

export async function getAllRoles(): Promise<Role[]> {
  const roles = await queryMany<Role>(
    "SELECT * FROM roles ORDER BY hierarchy_level ASC",
    []
  );
  for (const role of roles) {
    if (typeof role.permissions === "string") {
      role.permissions = JSON.parse(role.permissions);
    }
  }
  return roles;
}

export async function getRoleById(id: number): Promise<Role | null> {
  const role = await queryOne<Role>("SELECT * FROM roles WHERE id = $1", [id]);
  if (role && typeof role.permissions === "string") {
    role.permissions = JSON.parse(role.permissions);
  }
  return role;
}

export async function getRoleByName(name: string): Promise<Role | null> {
  const role = await queryOne<Role>("SELECT * FROM roles WHERE name = $1", [
    name,
  ]);
  if (role && typeof role.permissions === "string") {
    role.permissions = JSON.parse(role.permissions);
  }
  return role;
}

export async function createRole(data: CreateRoleInput): Promise<Role> {
  const role = await queryOne<Role>(
    `INSERT INTO roles (name, display_tag, hierarchy_level, relay_priority, color, emoji,
       permissions, protect_content_exempt, can_post_links, can_post_usernames,
       bypass_maintenance, bypass_content_restrictions, bypass_weekly_quota,
       bypass_initial_quota, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING *`,
    [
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
    ]
  );
  if (!role) throw new Error("Failed to create role");
  if (typeof role.permissions === "string") {
    role.permissions = JSON.parse(role.permissions);
  }
  await roleCache.invalidate();
  return role;
}

export async function updateRole(
  id: number,
  data: UpdateRoleInput
): Promise<Role> {
  // Build dynamic SET clause from provided fields
  const setClauses: string[] = [];
  const values: any[] = [];
  let paramIndex = 1;

  const fields: [keyof UpdateRoleInput, string, (v: any) => any][] = [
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
    if (!existing) throw new Error("Role not found");
    return existing;
  }

  setClauses.push(`updated_at = NOW()`);
  values.push(id);

  const role = await queryOne<Role>(
    `UPDATE roles SET ${setClauses.join(", ")} WHERE id = $${paramIndex} RETURNING *`,
    values
  );

  if (!role) throw new Error("Role not found");
  if (typeof role.permissions === "string") {
    role.permissions = JSON.parse(role.permissions);
  }
  await roleCache.invalidate();
  return role;
}

export async function deleteRole(id: number): Promise<void> {
  const role = await getRoleById(id);
  if (!role) throw new Error("Role not found");
  if (role.is_system) throw new Error("Cannot delete system roles");

  // Get the default 'user' role to reassign users
  const userRole = roleCache.getByName("user");
  if (!userRole) throw new Error("Default 'user' role not found");

  // Reassign all users with this role to 'user'
  await query(
    `UPDATE users SET role_id = $1, role = 'user' WHERE role_id = $2`,
    [userRole.id, id]
  );

  await query("DELETE FROM roles WHERE id = $1", [id]);
  await roleCache.invalidate();

  logger.info(`[RoleService] Deleted role '${role.name}' (id=${id}), reassigned users to 'user'`);
}

/**
 * Get user counts per role
 */
export async function getRoleUserCounts(): Promise<Record<number, number>> {
  const rows = await queryMany<{ role_id: number; count: number }>(
    "SELECT role_id, COUNT(*)::int as count FROM users WHERE is_archived = FALSE GROUP BY role_id",
    []
  );
  const counts: Record<number, number> = {};
  for (const row of rows) {
    counts[row.role_id] = row.count;
  }
  return counts;
}
