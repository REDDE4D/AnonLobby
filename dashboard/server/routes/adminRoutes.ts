// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Admin Management Routes
 * CRUD endpoints for managing dashboard administrators
 */

import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireSuperAdmin } from '../middleware/permissions.js';
import { csrfProtection } from '../middleware/csrf.js';
import { DashboardAdminModel } from '../db/models.js';
import { ALL_PERMISSIONS, getPermissionsByCategory, PERMISSIONS, isValidPermission } from '../permissions.js';
import { logAuditEvent } from '../services/auditLogService.js';
import { apiRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

// All routes require authentication + super-admin
router.use(requireAuth);
router.use(requireSuperAdmin);

/**
 * GET /api/admins
 * List all dashboard admins (exclude passwordHash)
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const admins = await DashboardAdminModel.find({}, { passwordHash: 0 }).lean();
    res.json({ admins });
  } catch (error) {
    console.error('[AdminRoutes] Failed to list admins:', error);
    res.status(500).json({ error: 'Failed to list admins' });
  }
});

/**
 * POST /api/admins
 * Add a new admin by telegramId
 */
router.post('/', csrfProtection, async (req: Request, res: Response) => {
  try {
    const { telegramId, displayName, botPermissions } = req.body;

    if (!telegramId || typeof telegramId !== 'number') {
      res.status(400).json({ error: 'telegramId is required and must be a number' });
      return;
    }

    if (!displayName || typeof displayName !== 'string') {
      res.status(400).json({ error: 'displayName is required and must be a string' });
      return;
    }

    // Check if admin already exists
    const existing = await DashboardAdminModel.findById(telegramId);
    if (existing) {
      res.status(409).json({ error: 'Admin with this Telegram ID already exists' });
      return;
    }

    const now = Math.floor(Date.now() / 1000);
    const formattedPermissions = Array.isArray(botPermissions)
      ? botPermissions.map((bp: any) => ({
          botId: bp.botId,
          permissions: (bp.permissions || []).filter((p: string) => typeof p === 'string' && isValidPermission(p)),
          grantedAt: now,
          grantedBy: req.dashboardUser!.telegramId,
        }))
      : [];

    const admin = await DashboardAdminModel.create({
      _id: telegramId,
      username: `admin_${telegramId}`,
      displayName,
      passwordHash: '',
      isSuperAdmin: false,
      isActive: true,
      registeredAt: now,
      registeredBy: req.dashboardUser!.telegramId,
      botPermissions: formattedPermissions,
    });

    await logAuditEvent({
      event: 'admin.created',
      data: { telegramId, displayName },
      userTelegramId: req.dashboardUser!.telegramId,
      resourceType: 'admin',
      resourceId: String(telegramId),
      severity: 'warning',
    });

    // Return without passwordHash
    const { passwordHash, ...adminData } = admin.toObject();
    res.status(201).json({ admin: adminData });
  } catch (error) {
    console.error('[AdminRoutes] Failed to create admin:', error);
    res.status(500).json({ error: 'Failed to create admin' });
  }
});

/**
 * GET /api/admins/permissions
 * Return all available permission definitions (for UI)
 * NOTE: Must be defined BEFORE /:id to avoid route conflict
 */
router.get('/permissions', async (_req: Request, res: Response) => {
  try {
    const categories: Record<string, string> = {
      view: 'View Access',
      users: 'User Management',
      content: 'Content Management',
      admin: 'Administration',
    };
    res.json({
      permissions: PERMISSIONS,
      categories,
      allPermissionKeys: ALL_PERMISSIONS,
    });
  } catch (error) {
    console.error('[AdminRoutes] Failed to get permissions:', error);
    res.status(500).json({ error: 'Failed to get permissions' });
  }
});

/**
 * GET /api/admins/:id
 * Get single admin details
 */
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid admin ID' });
      return;
    }

    const admin = await DashboardAdminModel.findById(id, { passwordHash: 0 }).lean();
    if (!admin) {
      res.status(404).json({ error: 'Admin not found' });
      return;
    }

    res.json({ admin });
  } catch (error) {
    console.error('[AdminRoutes] Failed to get admin:', error);
    res.status(500).json({ error: 'Failed to get admin' });
  }
});

/**
 * PUT /api/admins/:id
 * Update admin (displayName, isActive)
 */
router.put('/:id', csrfProtection, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid admin ID' });
      return;
    }

    const admin = await DashboardAdminModel.findById(id);
    if (!admin) {
      res.status(404).json({ error: 'Admin not found' });
      return;
    }

    const updates: Record<string, any> = {};
    if (req.body.displayName !== undefined) {
      updates.displayName = req.body.displayName;
    }
    if (req.body.isActive !== undefined) {
      updates.isActive = req.body.isActive;
    }

    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: 'No valid fields to update' });
      return;
    }

    await DashboardAdminModel.updateOne({ _id: id }, { $set: updates });

    await logAuditEvent({
      event: 'admin.updated',
      data: { telegramId: id, updates },
      userTelegramId: req.dashboardUser!.telegramId,
      resourceType: 'admin',
      resourceId: String(id),
      severity: 'info',
    });

    const updated = await DashboardAdminModel.findById(id, { passwordHash: 0 }).lean();
    res.json({ admin: updated });
  } catch (error) {
    console.error('[AdminRoutes] Failed to update admin:', error);
    res.status(500).json({ error: 'Failed to update admin' });
  }
});

/**
 * DELETE /api/admins/:id
 * Deactivate admin (set isActive=false, don't actually delete)
 */
router.delete('/:id', csrfProtection, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid admin ID' });
      return;
    }

    const admin = await DashboardAdminModel.findById(id);
    if (!admin) {
      res.status(404).json({ error: 'Admin not found' });
      return;
    }

    // Prevent deactivating yourself
    if (id === req.dashboardUser!.telegramId) {
      res.status(400).json({ error: 'Cannot deactivate yourself' });
      return;
    }

    await DashboardAdminModel.updateOne({ _id: id }, { $set: { isActive: false } });

    await logAuditEvent({
      event: 'admin.deactivated',
      data: { telegramId: id, displayName: admin.displayName },
      userTelegramId: req.dashboardUser!.telegramId,
      resourceType: 'admin',
      resourceId: String(id),
      severity: 'warning',
    });

    res.json({ success: true, message: 'Admin deactivated' });
  } catch (error) {
    console.error('[AdminRoutes] Failed to deactivate admin:', error);
    res.status(500).json({ error: 'Failed to deactivate admin' });
  }
});

/**
 * DELETE /api/admins/:id/permanent
 * Permanently delete an admin from the dashboard (not from bots)
 */
router.delete('/:id/permanent', csrfProtection, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid admin ID' });
      return;
    }

    const admin = await DashboardAdminModel.findById(id);
    if (!admin) {
      res.status(404).json({ error: 'Admin not found' });
      return;
    }

    // Prevent deleting yourself
    if (id === req.dashboardUser!.telegramId) {
      res.status(400).json({ error: 'Cannot delete yourself' });
      return;
    }

    // Prevent deleting super admins
    if (admin.isSuperAdmin) {
      res.status(400).json({ error: 'Cannot delete a super admin' });
      return;
    }

    await DashboardAdminModel.deleteOne({ _id: id });

    await logAuditEvent({
      event: 'admin.deleted',
      data: { telegramId: id, displayName: admin.displayName },
      userTelegramId: req.dashboardUser!.telegramId,
      resourceType: 'admin',
      resourceId: String(id),
      severity: 'critical',
    });

    res.json({ success: true, message: 'Admin permanently deleted' });
  } catch (error) {
    console.error('[AdminRoutes] Failed to delete admin:', error);
    res.status(500).json({ error: 'Failed to delete admin' });
  }
});

/**
 * PUT /api/admins/:id/permissions
 * Set per-bot permissions for an admin
 */
router.put('/:id/permissions', csrfProtection, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid admin ID' });
      return;
    }

    const admin = await DashboardAdminModel.findById(id);
    if (!admin) {
      res.status(404).json({ error: 'Admin not found' });
      return;
    }

    const { botPermissions } = req.body;
    if (!Array.isArray(botPermissions)) {
      res.status(400).json({ error: 'botPermissions must be an array' });
      return;
    }

    const now = Math.floor(Date.now() / 1000);
    const formattedPermissions = botPermissions.map((bp: any) => ({
      botId: bp.botId,
      permissions: (bp.permissions || []).filter((p: string) => typeof p === 'string' && isValidPermission(p)),
      grantedAt: now,
      grantedBy: req.dashboardUser!.telegramId,
    }));

    await DashboardAdminModel.updateOne(
      { _id: id },
      { $set: { botPermissions: formattedPermissions } }
    );

    await logAuditEvent({
      event: 'admin.permissions_updated',
      data: { telegramId: id, botPermissions: formattedPermissions },
      userTelegramId: req.dashboardUser!.telegramId,
      resourceType: 'admin',
      resourceId: String(id),
      severity: 'warning',
    });

    const updated = await DashboardAdminModel.findById(id, { passwordHash: 0 }).lean();
    res.json({ admin: updated });
  } catch (error) {
    console.error('[AdminRoutes] Failed to update permissions:', error);
    res.status(500).json({ error: 'Failed to update permissions' });
  }
});

/**
 * POST /api/admins/:id/reset-password
 * Clear passwordHash (forces re-registration flow)
 */
router.post('/:id/reset-password', csrfProtection, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: 'Invalid admin ID' });
      return;
    }

    const admin = await DashboardAdminModel.findById(id);
    if (!admin) {
      res.status(404).json({ error: 'Admin not found' });
      return;
    }

    await DashboardAdminModel.updateOne({ _id: id }, { $set: { passwordHash: '' } });

    await logAuditEvent({
      event: 'admin.password_reset',
      data: { telegramId: id, displayName: admin.displayName },
      userTelegramId: req.dashboardUser!.telegramId,
      resourceType: 'admin',
      resourceId: String(id),
      severity: 'warning',
    });

    res.json({ success: true, message: 'Password reset - admin must re-register' });
  } catch (error) {
    console.error('[AdminRoutes] Failed to reset password:', error);
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

export default router;
