// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Notification Routes
 * CRUD endpoints for persistent dashboard notifications
 */

import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import {
  createNotification,
  getNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  deleteNotification,
} from '../services/notificationService.js';

const router = Router();

// All routes require authentication
router.use(requireAuth);

/**
 * GET /api/notifications
 * List notifications for the current user
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const botId = req.query.botId as string | undefined;
    const unreadOnly = req.query.unreadOnly === 'true';
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);

    const result = await getNotifications({
      telegramId,
      botId,
      unreadOnly,
      page,
      limit,
    });

    res.json(result);
  } catch (error) {
    console.error('[Notifications] Error fetching:', error);
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

/**
 * GET /api/notifications/unread-count
 * Get unread notification count
 */
router.get('/unread-count', async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const botId = req.query.botId as string | undefined;

    const count = await getUnreadCount(telegramId, botId);
    res.json({ count });
  } catch (error) {
    console.error('[Notifications] Error getting unread count:', error);
    res.status(500).json({ error: 'Failed to get unread count' });
  }
});

// State-changing routes need CSRF protection
router.use(csrfProtection);

/**
 * POST /api/notifications
 * Store a new notification
 */
router.post('/', async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const { botId, eventType, title, message, source, eventData, link } = req.body;

    if (!eventType || !title || !message) {
      res.status(400).json({ error: 'eventType, title, and message are required' });
      return;
    }

    const notification = await createNotification({
      telegramId,
      botId,
      eventType,
      title,
      message,
      source: source || 'system',
      eventData,
      link,
    });

    res.status(201).json(notification);
  } catch (error) {
    console.error('[Notifications] Error creating:', error);
    res.status(500).json({ error: 'Failed to create notification' });
  }
});

/**
 * POST /api/notifications/mark-all-read
 * Mark all notifications as read
 * NOTE: Must be registered BEFORE /:id routes to prevent Express matching issues
 */
router.post('/mark-all-read', async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const botId = req.body.botId as string | undefined;

    const count = await markAllAsRead(telegramId, botId);
    res.json({ success: true, count });
  } catch (error) {
    console.error('[Notifications] Error marking all as read:', error);
    res.status(500).json({ error: 'Failed to mark notifications as read' });
  }
});

/**
 * PATCH /api/notifications/:id/read
 * Mark a notification as read
 */
router.patch('/:id/read', async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const { id } = req.params;

    const success = await markAsRead(id, telegramId);
    if (!success) {
      res.status(404).json({ error: 'Notification not found' });
      return;
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Notifications] Error marking as read:', error);
    res.status(500).json({ error: 'Failed to mark notification as read' });
  }
});

/**
 * DELETE /api/notifications/:id
 * Delete a notification
 */
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const { id } = req.params;

    const success = await deleteNotification(id, telegramId);
    if (!success) {
      res.status(404).json({ error: 'Notification not found' });
      return;
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Notifications] Error deleting:', error);
    res.status(500).json({ error: 'Failed to delete notification' });
  }
});

export default router;
