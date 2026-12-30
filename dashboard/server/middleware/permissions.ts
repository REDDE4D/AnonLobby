// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Permission Middleware
 * Per-bot permission checks for dashboard routes
 * Fetches permissions from MongoDB (not JWT) since botPermissions
 * was removed from JWT to stay under cookie size limits.
 */

import { Request, Response, NextFunction } from 'express';
import { DashboardAdminModel } from '../db/models.js';

// Cache permissions per-request to avoid multiple DB lookups
const PERMS_LOADED = Symbol('permsLoaded');

/**
 * Ensure botPermissions is loaded on req.dashboardUser from the database.
 * Called internally by requirePermission / requireBotAccess.
 */
async function ensurePermissionsLoaded(req: Request): Promise<void> {
  const user = req.dashboardUser;
  if (!user || user.isSuperAdmin) return;
  if ((user as any)[PERMS_LOADED]) return;

  const admin = await DashboardAdminModel.findById(user.telegramId, { botPermissions: 1 }).lean();
  user.botPermissions = admin?.botPermissions?.map(bp => ({
    botId: bp.botId,
    permissions: bp.permissions,
  })) || [];
  (user as any)[PERMS_LOADED] = true;
}

/**
 * Extract bot ID from request (header, query, or route params)
 */
function getBotIdFromRequest(req: Request): string | null {
  return (req.headers['x-bot-id'] as string)
    || (req.query.botId as string)
    || req.params?.id
    || null;
}

/**
 * Require specific permissions for the current bot.
 * Super-admins bypass all permission checks.
 * Permissions are OR'd — user needs at least one of the listed permissions.
 */
export function requirePermission(...permissions: string[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = req.dashboardUser;
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    // Super-admins bypass all checks
    if (user.isSuperAdmin) return next();

    await ensurePermissionsLoaded(req);

    const botId = getBotIdFromRequest(req);
    if (!botId) {
      // No bot context — check if user has the permission for ANY bot
      const hasAny = user.botPermissions?.some(
        (bp) => permissions.some(p => bp.permissions.includes(p))
      );
      if (hasAny) return next();
      res.status(403).json({ error: 'No bot selected or insufficient permissions' });
      return;
    }

    const botPerms = user.botPermissions?.find((bp) => bp.botId === botId);
    if (!botPerms) {
      res.status(403).json({ error: 'You do not have access to this bot' });
      return;
    }

    const hasPermission = permissions.some(p => botPerms.permissions.includes(p));
    if (!hasPermission) {
      res.status(403).json({ error: 'Insufficient permissions for this action' });
      return;
    }

    next();
  };
}

/**
 * Require the user to have ANY permission for the specified bot.
 * Used for routes that just need bot access, not a specific permission.
 */
export function requireBotAccess() {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = req.dashboardUser;
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    if (user.isSuperAdmin) return next();

    await ensurePermissionsLoaded(req);

    const botId = getBotIdFromRequest(req);
    if (!botId) {
      res.status(400).json({ error: 'Bot ID required' });
      return;
    }

    const hasAccess = user.botPermissions?.some((bp) => bp.botId === botId);
    if (!hasAccess) {
      res.status(403).json({ error: 'You do not have access to this bot' });
      return;
    }

    next();
  };
}

/**
 * Require super-admin access
 */
export function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  const user = req.dashboardUser;
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  if (!user.isSuperAdmin) {
    res.status(403).json({ error: 'Super-admin access required' });
    return;
  }

  next();
}

/**
 * Proxy permission resolver: maps proxy API paths to required permissions.
 * Returns the permission needed based on the path and HTTP method.
 */
export function getProxyPermission(path: string, method: string): string | null {
  const isWrite = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
  const p = path.toLowerCase();

  // User routes
  if (p.startsWith('/users')) {
    return isWrite ? 'users.edit' : 'users.view';
  }

  // Moderation routes (approvals, flags, moderation actions)
  if (p.startsWith('/moderation') || p.startsWith('/approvals') || p.startsWith('/flags')) {
    return isWrite ? 'moderation.actions' : 'moderation.view';
  }

  // Settings
  if (p.startsWith('/settings')) {
    return 'settings.manage';
  }

  // Rules
  if (p.startsWith('/rules')) {
    return 'rules.manage';
  }

  // Announcements
  if (p.startsWith('/announcements')) {
    return 'announcements.manage';
  }

  // Stats
  if (p.startsWith('/stats') || p.startsWith('/leaderboard') || p.startsWith('/analytics')) {
    return isWrite ? 'stats.view' : 'stats.view';
  }

  // Roles
  if (p.startsWith('/roles')) {
    return 'roles.manage';
  }

  // Blocked media
  if (p.startsWith('/blocked-media')) {
    return 'blocked_media.manage';
  }

  // Vouchers
  if (p.startsWith('/vouchers')) {
    return 'vouchers.manage';
  }

  // Purchases (same permission group as vouchers — both are archive commerce)
  if (p.startsWith('/purchases')) {
    return 'vouchers.manage';
  }

  // Topics
  if (p.startsWith('/topics')) {
    return 'topics.manage';
  }

  // Rejection reasons
  if (p.startsWith('/rejection-reasons')) {
    return 'rejection_reasons.manage';
  }

  // System / queues / health
  if (p.startsWith('/system') || p.startsWith('/queues') || p.startsWith('/health')) {
    return 'system.manage';
  }

  // Audit logs
  if (p.startsWith('/audit')) {
    return 'audit_logs.view';
  }

  // Crosspost settings
  if (p.startsWith('/crosspost')) {
    return isWrite ? 'crosspost.manage' : 'crosspost.manage';
  }

  // Default: require dashboard.view for any unmatched GET, deny writes
  return isWrite ? null : 'dashboard.view';
}
