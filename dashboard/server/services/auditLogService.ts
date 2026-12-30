// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Audit Log Service
 * Comprehensive audit logging for admin actions, security events, and system operations
 */

import { v4 as uuidv4 } from 'uuid';
import { AuditLogModel } from '../db/models.js';

export interface AuditLogEntry {
  id: string;
  event: string;
  data?: Record<string, any>;
  user_telegram_id?: number;
  resource_type?: string;
  resource_id?: string;
  ip_address?: string;
  severity?: 'info' | 'warning' | 'critical';
  created_at: number;
}

export interface AuditLogFilters {
  eventTypes?: string[];
  userTelegramIds?: number[];
  resourceTypes?: string[];
  resourceIds?: string[];
  severities?: string[];
  startDate?: number; // Unix timestamp
  endDate?: number;
  search?: string; // Search in event name or data JSON
}

export interface AuditLogQueryResult {
  entries: AuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/**
 * Log an audit event
 */
export async function logAuditEvent(params: {
  event: string;
  data?: Record<string, any>;
  userTelegramId?: number;
  resourceType?: string;
  resourceId?: string;
  ipAddress?: string;
  severity?: 'info' | 'warning' | 'critical';
}): Promise<void> {
  const id = uuidv4();
  const createdAt = Math.floor(Date.now() / 1000);

  try {
    await AuditLogModel.create({
      _id: id,
      event: params.event,
      data: params.data || undefined,
      userTelegramId: params.userTelegramId ?? undefined,
      resourceType: params.resourceType ?? undefined,
      resourceId: params.resourceId ?? undefined,
      ipAddress: params.ipAddress ?? undefined,
      severity: params.severity ?? 'info',
      createdAt,
    });

    console.log(`[AuditLog] ${params.severity || 'info'}: ${params.event}`, {
      user: params.userTelegramId,
      resource: params.resourceType ? `${params.resourceType}:${params.resourceId}` : undefined,
    });
  } catch (error) {
    console.error('[AuditLog] Failed to log audit event:', error);
    // Don't throw - audit logging should not break the application
  }
}

/**
 * Build MongoDB filter from AuditLogFilters
 */
function buildFilter(filters: AuditLogFilters): Record<string, any> {
  const filter: Record<string, any> = {};

  if (filters.eventTypes && filters.eventTypes.length > 0) {
    filter.event = { $in: filters.eventTypes };
  }

  if (filters.userTelegramIds && filters.userTelegramIds.length > 0) {
    filter.userTelegramId = { $in: filters.userTelegramIds };
  }

  if (filters.resourceTypes && filters.resourceTypes.length > 0) {
    filter.resourceType = { $in: filters.resourceTypes };
  }

  if (filters.resourceIds && filters.resourceIds.length > 0) {
    filter.resourceId = { $in: filters.resourceIds };
  }

  if (filters.severities && filters.severities.length > 0) {
    filter.severity = { $in: filters.severities };
  }

  if (filters.startDate || filters.endDate) {
    filter.createdAt = {};
    if (filters.startDate) filter.createdAt.$gte = filters.startDate;
    if (filters.endDate) filter.createdAt.$lte = filters.endDate;
  }

  if (filters.search) {
    filter.$or = [
      { event: { $regex: filters.search, $options: 'i' } },
    ];
  }

  return filter;
}

/**
 * Convert MongoDB doc to AuditLogEntry (preserves old interface for routes)
 */
function docToEntry(doc: any): AuditLogEntry {
  return {
    id: doc._id,
    event: doc.event,
    data: doc.data || undefined,
    user_telegram_id: doc.userTelegramId || undefined,
    resource_type: doc.resourceType || undefined,
    resource_id: doc.resourceId || undefined,
    ip_address: doc.ipAddress || undefined,
    severity: doc.severity || 'info',
    created_at: doc.createdAt,
  };
}

/**
 * Query audit logs with filters and pagination
 */
export async function queryAuditLogs(
  filters: AuditLogFilters,
  page: number = 1,
  pageSize: number = 50
): Promise<AuditLogQueryResult> {
  const offset = (page - 1) * pageSize;
  const filter = buildFilter(filters);

  const [total, docs] = await Promise.all([
    AuditLogModel.countDocuments(filter),
    AuditLogModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(offset)
      .limit(pageSize)
      .lean(),
  ]);

  return {
    entries: docs.map(docToEntry),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}

/**
 * Get event type statistics
 */
export async function getEventStatistics(filters: AuditLogFilters = {}): Promise<Record<string, number>> {
  const matchStage: Record<string, any> = {};

  if (filters.startDate || filters.endDate) {
    matchStage.createdAt = {};
    if (filters.startDate) matchStage.createdAt.$gte = filters.startDate;
    if (filters.endDate) matchStage.createdAt.$lte = filters.endDate;
  }

  if (filters.userTelegramIds && filters.userTelegramIds.length > 0) {
    matchStage.userTelegramId = { $in: filters.userTelegramIds };
  }

  const pipeline: any[] = [];
  if (Object.keys(matchStage).length > 0) {
    pipeline.push({ $match: matchStage });
  }
  pipeline.push(
    { $group: { _id: '$event', count: { $sum: 1 } } },
    { $sort: { count: -1 } }
  );

  const results = await AuditLogModel.aggregate(pipeline);

  return results.reduce((acc: Record<string, number>, row: any) => {
    acc[row._id] = row.count;
    return acc;
  }, {});
}

/**
 * Get severity statistics
 */
export async function getSeverityStatistics(filters: AuditLogFilters = {}): Promise<Record<string, number>> {
  const matchStage: Record<string, any> = {};

  if (filters.startDate || filters.endDate) {
    matchStage.createdAt = {};
    if (filters.startDate) matchStage.createdAt.$gte = filters.startDate;
    if (filters.endDate) matchStage.createdAt.$lte = filters.endDate;
  }

  const pipeline: any[] = [];
  if (Object.keys(matchStage).length > 0) {
    pipeline.push({ $match: matchStage });
  }
  pipeline.push({ $group: { _id: '$severity', count: { $sum: 1 } } });

  const results = await AuditLogModel.aggregate(pipeline);

  return results.reduce((acc: Record<string, number>, row: any) => {
    acc[row._id] = row.count;
    return acc;
  }, {});
}

/**
 * Export audit logs to JSON (no pagination limit)
 */
export async function exportAuditLogs(filters: AuditLogFilters): Promise<AuditLogEntry[]> {
  // No pagination limit for export - fetch all matching entries
  const result = await queryAuditLogs(filters, 1, 10000);
  return result.entries;
}

export default {
  logAuditEvent,
  queryAuditLogs,
  getEventStatistics,
  getSeverityStatistics,
  exportAuditLogs,
};
