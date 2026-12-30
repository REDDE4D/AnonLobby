// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Role-Based Access Control Middleware
 * Provides role checking middleware for protected routes
 */

import { Request, Response, NextFunction } from "express";
import { roleCache, hasPermission, hasAnyPermission } from "../../bot/services/roleService";

/**
 * Require moderator role (mod or admin)
 * Bypassed when dashboard API key auth is used (req.dashboardApiKeyAuth = true)
 */
export function requireMod(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  // Bypass role check for dashboard API key auth
  if ((req as any).dashboardApiKeyAuth) {
    next();
    return;
  }

  if (!req.user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  if (!hasAnyPermission(req.user, ["warn_users", "kick_users", "ban_users", "mute_users", "manage_settings"])) {
    res.status(403).json({ error: "Access denied - moderator role required" });
    return;
  }

  next();
}

/**
 * Require admin role only
 * Bypassed when dashboard API key auth is used (req.dashboardApiKeyAuth = true)
 */
export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  // Bypass role check for dashboard API key auth
  if ((req as any).dashboardApiKeyAuth) {
    next();
    return;
  }

  if (!req.user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  if (!hasPermission(req.user, "manage_settings")) {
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
export function canModerateUser(
  requesterRole: string | number,
  targetRole: string | number
): boolean {
  // If numeric role_ids are passed, use roleCache directly
  if (typeof requesterRole === "number" && typeof targetRole === "number") {
    return roleCache.canModerate(requesterRole, targetRole);
  }

  // Legacy string path - look up roles by name
  const reqRole = typeof requesterRole === "string"
    ? roleCache.getByName(requesterRole)
    : roleCache.getById(requesterRole);
  const tgtRole = typeof targetRole === "string"
    ? roleCache.getByName(targetRole)
    : roleCache.getById(targetRole);

  if (!reqRole || !tgtRole) return false;
  return reqRole.hierarchy_level > tgtRole.hierarchy_level;
}

/**
 * Middleware factory to check if user can moderate the target
 * Used for moderation actions that require the target user ID in params
 */
export function requireCanModerate(
  getTargetUser: (req: Request) => Promise<{ role: string; role_id: number } | null>
) {
  return async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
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
    } catch (error) {
      res.status(500).json({ error: "Error checking moderation permissions" });
    }
  };
}
