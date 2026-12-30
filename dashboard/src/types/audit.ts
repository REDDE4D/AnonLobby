// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Audit Log Types
 */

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
  startDate?: number;
  endDate?: number;
  search?: string;
}

export interface AuditLogQueryResult {
  entries: AuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AuditLogStatistics {
  events: Record<string, number>;
  severities: Record<string, number>;
}
