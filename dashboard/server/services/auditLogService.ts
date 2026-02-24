/**
 * Audit Log Service
 * Comprehensive audit logging for admin actions, security events, and system operations
 */

import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from '../db/index.js';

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
export function logAuditEvent(params: {
  event: string;
  data?: Record<string, any>;
  userTelegramId?: number;
  resourceType?: string;
  resourceId?: string;
  ipAddress?: string;
  severity?: 'info' | 'warning' | 'critical';
}): void {
  const db = getDatabase();
  const id = uuidv4();
  const created_at = Math.floor(Date.now() / 1000);

  try {
    db.prepare(
      `INSERT INTO audit_log (id, event, data, user_telegram_id, resource_type, resource_id, ip_address, severity, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.event,
      params.data ? JSON.stringify(params.data) : null,
      params.userTelegramId ?? null,
      params.resourceType ?? null,
      params.resourceId ?? null,
      params.ipAddress ?? null,
      params.severity ?? 'info',
      created_at
    );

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
 * Query audit logs with filters and pagination
 */
export function queryAuditLogs(
  filters: AuditLogFilters,
  page: number = 1,
  pageSize: number = 50
): AuditLogQueryResult {
  const db = getDatabase();
  const offset = (page - 1) * pageSize;

  // Build WHERE clause
  const whereClauses: string[] = [];
  const params: any[] = [];

  if (filters.eventTypes && filters.eventTypes.length > 0) {
    whereClauses.push(`event IN (${filters.eventTypes.map(() => '?').join(',')})`);
    params.push(...filters.eventTypes);
  }

  if (filters.userTelegramIds && filters.userTelegramIds.length > 0) {
    whereClauses.push(`user_telegram_id IN (${filters.userTelegramIds.map(() => '?').join(',')})`);
    params.push(...filters.userTelegramIds);
  }

  if (filters.resourceTypes && filters.resourceTypes.length > 0) {
    whereClauses.push(`resource_type IN (${filters.resourceTypes.map(() => '?').join(',')})`);
    params.push(...filters.resourceTypes);
  }

  if (filters.resourceIds && filters.resourceIds.length > 0) {
    whereClauses.push(`resource_id IN (${filters.resourceIds.map(() => '?').join(',')})`);
    params.push(...filters.resourceIds);
  }

  if (filters.severities && filters.severities.length > 0) {
    whereClauses.push(`severity IN (${filters.severities.map(() => '?').join(',')})`);
    params.push(...filters.severities);
  }

  if (filters.startDate) {
    whereClauses.push('created_at >= ?');
    params.push(filters.startDate);
  }

  if (filters.endDate) {
    whereClauses.push('created_at <= ?');
    params.push(filters.endDate);
  }

  if (filters.search) {
    whereClauses.push('(event LIKE ? OR data LIKE ?)');
    const searchPattern = `%${filters.search}%`;
    params.push(searchPattern, searchPattern);
  }

  const whereClause = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  // Count total
  const countQuery = `SELECT COUNT(*) as count FROM audit_log ${whereClause}`;
  const { count: total } = db.prepare(countQuery).get(...params) as { count: number };

  // Fetch entries
  const query = `
    SELECT * FROM audit_log
    ${whereClause}
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `;
  const entries = db.prepare(query).all(...params, pageSize, offset) as AuditLogEntry[];

  // Parse JSON data fields
  entries.forEach(entry => {
    if (entry.data && typeof entry.data === 'string') {
      try {
        entry.data = JSON.parse(entry.data);
      } catch (e) {
        // Leave as string if parse fails
      }
    }
  });

  return {
    entries,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}

/**
 * Get event type statistics
 */
export function getEventStatistics(filters: AuditLogFilters = {}): Record<string, number> {
  const db = getDatabase();
  const whereClauses: string[] = [];
  const params: any[] = [];

  if (filters.startDate) {
    whereClauses.push('created_at >= ?');
    params.push(filters.startDate);
  }

  if (filters.endDate) {
    whereClauses.push('created_at <= ?');
    params.push(filters.endDate);
  }

  if (filters.userTelegramIds && filters.userTelegramIds.length > 0) {
    whereClauses.push(`user_telegram_id IN (${filters.userTelegramIds.map(() => '?').join(',')})`);
    params.push(...filters.userTelegramIds);
  }

  const whereClause = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  const query = `
    SELECT event, COUNT(*) as count
    FROM audit_log
    ${whereClause}
    GROUP BY event
    ORDER BY count DESC
  `;

  const results = db.prepare(query).all(...params) as Array<{ event: string; count: number }>;

  return results.reduce((acc, row) => {
    acc[row.event] = row.count;
    return acc;
  }, {} as Record<string, number>);
}

/**
 * Get severity statistics
 */
export function getSeverityStatistics(filters: AuditLogFilters = {}): Record<string, number> {
  const db = getDatabase();
  const whereClauses: string[] = [];
  const params: any[] = [];

  if (filters.startDate) {
    whereClauses.push('created_at >= ?');
    params.push(filters.startDate);
  }

  if (filters.endDate) {
    whereClauses.push('created_at <= ?');
    params.push(filters.endDate);
  }

  const whereClause = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  const query = `
    SELECT severity, COUNT(*) as count
    FROM audit_log
    ${whereClause}
    GROUP BY severity
  `;

  const results = db.prepare(query).all(...params) as Array<{ severity: string; count: number }>;

  return results.reduce((acc, row) => {
    acc[row.severity] = row.count;
    return acc;
  }, {} as Record<string, number>);
}

/**
 * Export audit logs to JSON (no pagination limit)
 */
export function exportAuditLogs(filters: AuditLogFilters): AuditLogEntry[] {
  // No pagination limit for export - fetch all matching entries
  const result = queryAuditLogs(filters, 1, 10000);
  return result.entries;
}

export default {
  logAuditEvent,
  queryAuditLogs,
  getEventStatistics,
  getSeverityStatistics,
  exportAuditLogs,
};
