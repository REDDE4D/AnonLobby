// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Notification Service
 * Manages persistent notifications stored in MongoDB
 */

import crypto from 'crypto';
import { NotificationModel } from '../db/models.js';

export interface NotificationResponse {
  id: string;
  telegramId: number;
  botId: string | null;
  eventType: string;
  title: string;
  message: string;
  source: string;
  eventData: unknown | null;
  link: string | null;
  isRead: boolean;
  createdAt: number;
  readAt: number | null;
}

function docToResponse(doc: any): NotificationResponse {
  return {
    id: doc._id,
    telegramId: doc.telegramId,
    botId: doc.botId || null,
    eventType: doc.eventType,
    title: doc.title,
    message: doc.message,
    source: doc.source,
    eventData: doc.eventData || null,
    link: doc.link || null,
    isRead: doc.isRead || false,
    createdAt: doc.createdAt,
    readAt: doc.readAt || null,
  };
}

/**
 * Create a new notification
 */
export async function createNotification(data: {
  telegramId: number;
  botId?: string;
  eventType: string;
  title: string;
  message: string;
  source: string;
  eventData?: unknown;
  link?: string;
}): Promise<NotificationResponse> {
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);

  const doc = await NotificationModel.create({
    _id: id,
    telegramId: data.telegramId,
    botId: data.botId || undefined,
    eventType: data.eventType,
    title: data.title,
    message: data.message,
    source: data.source,
    eventData: data.eventData || undefined,
    link: data.link || undefined,
    createdAt: now,
  });

  return docToResponse(doc.toObject());
}

/**
 * Get notifications for a user, optionally filtered by bot and read status
 */
export async function getNotifications(params: {
  telegramId: number;
  botId?: string;
  unreadOnly?: boolean;
  page?: number;
  limit?: number;
}): Promise<{ notifications: NotificationResponse[]; total: number; unreadCount: number }> {
  const { telegramId, botId, unreadOnly = false, page = 1, limit = 20 } = params;
  const offset = (page - 1) * limit;

  const filter: any = { telegramId };
  if (botId) filter.botId = botId;
  if (unreadOnly) filter.isRead = false;

  const unreadFilter: any = { telegramId, isRead: false };
  if (botId) unreadFilter.botId = botId;

  const [total, unreadCount, docs] = await Promise.all([
    NotificationModel.countDocuments(filter),
    NotificationModel.countDocuments(unreadFilter),
    NotificationModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(offset)
      .limit(limit)
      .lean(),
  ]);

  return {
    notifications: docs.map(docToResponse),
    total,
    unreadCount,
  };
}

/**
 * Get unread notification count for a user
 */
export async function getUnreadCount(telegramId: number, botId?: string): Promise<number> {
  const filter: any = { telegramId, isRead: false };
  if (botId) filter.botId = botId;
  return NotificationModel.countDocuments(filter);
}

/**
 * Mark a notification as read
 */
export async function markAsRead(id: string, telegramId: number): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);

  const result = await NotificationModel.updateOne(
    { _id: id, telegramId },
    { $set: { isRead: true, readAt: now } }
  );

  return result.modifiedCount > 0;
}

/**
 * Mark all notifications as read for a user
 */
export async function markAllAsRead(telegramId: number, botId?: string): Promise<number> {
  const now = Math.floor(Date.now() / 1000);

  const filter: any = { telegramId, isRead: false };
  if (botId) filter.botId = botId;

  const result = await NotificationModel.updateMany(
    filter,
    { $set: { isRead: true, readAt: now } }
  );

  return result.modifiedCount;
}

/**
 * Delete a notification
 */
export async function deleteNotification(id: string, telegramId: number): Promise<boolean> {
  const result = await NotificationModel.deleteOne({ _id: id, telegramId });
  return result.deletedCount > 0;
}

/**
 * Clean up old notifications (older than given days)
 */
export async function cleanupOldNotifications(daysOld: number = 30): Promise<number> {
  const cutoff = Math.floor(Date.now() / 1000) - (daysOld * 86400);

  const result = await NotificationModel.deleteMany({ createdAt: { $lt: cutoff } });
  return result.deletedCount;
}
