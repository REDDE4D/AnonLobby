/**
 * Notification Service
 * Manages persistent notifications stored in SQLite
 */

import crypto from 'crypto';
import { getDatabase } from '../db/index.js';

export interface NotificationRow {
  id: string;
  telegram_id: number;
  bot_id: string | null;
  event_type: string;
  title: string;
  message: string;
  source: string;
  event_data: string | null;
  is_read: number;
  created_at: number;
  read_at: number | null;
}

export interface NotificationResponse {
  id: string;
  telegramId: number;
  botId: string | null;
  eventType: string;
  title: string;
  message: string;
  source: string;
  eventData: unknown | null;
  isRead: boolean;
  createdAt: number;
  readAt: number | null;
}

function rowToResponse(row: NotificationRow): NotificationResponse {
  return {
    id: row.id,
    telegramId: row.telegram_id,
    botId: row.bot_id,
    eventType: row.event_type,
    title: row.title,
    message: row.message,
    source: row.source,
    eventData: row.event_data ? JSON.parse(row.event_data) : null,
    isRead: row.is_read === 1,
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

/**
 * Create a new notification
 */
export function createNotification(data: {
  telegramId: number;
  botId?: string;
  eventType: string;
  title: string;
  message: string;
  source: string;
  eventData?: unknown;
}): NotificationResponse {
  const db = getDatabase();
  const id = crypto.randomUUID();

  const stmt = db.prepare(`
    INSERT INTO notifications (id, telegram_id, bot_id, event_type, title, message, source, event_data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    id,
    data.telegramId,
    data.botId || null,
    data.eventType,
    data.title,
    data.message,
    data.source,
    data.eventData ? JSON.stringify(data.eventData) : null,
  );

  const row = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) as NotificationRow;
  return rowToResponse(row);
}

/**
 * Get notifications for a user, optionally filtered by bot and read status
 */
export function getNotifications(params: {
  telegramId: number;
  botId?: string;
  unreadOnly?: boolean;
  page?: number;
  limit?: number;
}): { notifications: NotificationResponse[]; total: number; unreadCount: number } {
  const db = getDatabase();
  const { telegramId, botId, unreadOnly = false, page = 1, limit = 20 } = params;
  const offset = (page - 1) * limit;

  const conditions = ['telegram_id = ?'];
  const countParams: unknown[] = [telegramId];

  if (botId) {
    conditions.push('bot_id = ?');
    countParams.push(botId);
  }

  if (unreadOnly) {
    conditions.push('is_read = 0');
  }

  const where = conditions.join(' AND ');

  const total = (db.prepare(`SELECT COUNT(*) as count FROM notifications WHERE ${where}`).get(...countParams) as { count: number }).count;

  const unreadCount = (db.prepare(
    `SELECT COUNT(*) as count FROM notifications WHERE telegram_id = ? ${botId ? 'AND bot_id = ?' : ''} AND is_read = 0`
  ).get(...(botId ? [telegramId, botId] : [telegramId])) as { count: number }).count;

  const rows = db.prepare(
    `SELECT * FROM notifications WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`
  ).all(...countParams, limit, offset) as NotificationRow[];

  return {
    notifications: rows.map(rowToResponse),
    total,
    unreadCount,
  };
}

/**
 * Get unread notification count for a user
 */
export function getUnreadCount(telegramId: number, botId?: string): number {
  const db = getDatabase();

  if (botId) {
    const row = db.prepare(
      'SELECT COUNT(*) as count FROM notifications WHERE telegram_id = ? AND bot_id = ? AND is_read = 0'
    ).get(telegramId, botId) as { count: number };
    return row.count;
  }

  const row = db.prepare(
    'SELECT COUNT(*) as count FROM notifications WHERE telegram_id = ? AND is_read = 0'
  ).get(telegramId) as { count: number };
  return row.count;
}

/**
 * Mark a notification as read
 */
export function markAsRead(id: string, telegramId: number): boolean {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);

  const result = db.prepare(
    'UPDATE notifications SET is_read = 1, read_at = ? WHERE id = ? AND telegram_id = ?'
  ).run(now, id, telegramId);

  return result.changes > 0;
}

/**
 * Mark all notifications as read for a user
 */
export function markAllAsRead(telegramId: number, botId?: string): number {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);

  if (botId) {
    const result = db.prepare(
      'UPDATE notifications SET is_read = 1, read_at = ? WHERE telegram_id = ? AND bot_id = ? AND is_read = 0'
    ).run(now, telegramId, botId);
    return result.changes;
  }

  const result = db.prepare(
    'UPDATE notifications SET is_read = 1, read_at = ? WHERE telegram_id = ? AND is_read = 0'
  ).run(now, telegramId);
  return result.changes;
}

/**
 * Delete a notification
 */
export function deleteNotification(id: string, telegramId: number): boolean {
  const db = getDatabase();
  const result = db.prepare(
    'DELETE FROM notifications WHERE id = ? AND telegram_id = ?'
  ).run(id, telegramId);
  return result.changes > 0;
}

/**
 * Clean up old notifications (older than given days)
 */
export function cleanupOldNotifications(daysOld: number = 30): number {
  const db = getDatabase();
  const cutoff = Math.floor(Date.now() / 1000) - (daysOld * 86400);

  const result = db.prepare(
    'DELETE FROM notifications WHERE created_at < ?'
  ).run(cutoff);

  return result.changes;
}
