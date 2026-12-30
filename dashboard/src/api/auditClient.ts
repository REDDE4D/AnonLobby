// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Audit Log API Client
 * Handles communication with the dashboard server for audit log operations
 */

import axios from 'axios';

const api = axios.create({
  baseURL: '/api/audit-logs',
  withCredentials: true,
});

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

/**
 * Query audit logs with filters and pagination
 */
export async function queryAuditLogs(
  filters: AuditLogFilters,
  page: number = 1,
  pageSize: number = 50
): Promise<AuditLogQueryResult> {
  const params: Record<string, string> = {
    page: String(page),
    pageSize: String(pageSize),
  };

  if (filters.eventTypes && filters.eventTypes.length > 0) {
    params.eventTypes = filters.eventTypes.join(',');
  }
  if (filters.userTelegramIds && filters.userTelegramIds.length > 0) {
    params.userTelegramIds = filters.userTelegramIds.join(',');
  }
  if (filters.resourceTypes && filters.resourceTypes.length > 0) {
    params.resourceTypes = filters.resourceTypes.join(',');
  }
  if (filters.resourceIds && filters.resourceIds.length > 0) {
    params.resourceIds = filters.resourceIds.join(',');
  }
  if (filters.severities && filters.severities.length > 0) {
    params.severities = filters.severities.join(',');
  }
  if (filters.startDate) {
    params.startDate = String(filters.startDate);
  }
  if (filters.endDate) {
    params.endDate = String(filters.endDate);
  }
  if (filters.search) {
    params.search = filters.search;
  }

  const response = await api.get('/', { params });
  return response.data;
}

/**
 * Get audit log statistics
 */
export async function getAuditLogStatistics(
  startDate?: number,
  endDate?: number
): Promise<AuditLogStatistics> {
  const params: Record<string, string> = {};

  if (startDate) {
    params.startDate = String(startDate);
  }
  if (endDate) {
    params.endDate = String(endDate);
  }

  const response = await api.get('/statistics', { params });
  return response.data;
}

/**
 * Export audit logs (triggers download)
 */
export async function exportAuditLogs(
  filters: AuditLogFilters,
  format: 'json' | 'csv' = 'json'
): Promise<void> {
  const params: Record<string, string> = { format };

  if (filters.eventTypes && filters.eventTypes.length > 0) {
    params.eventTypes = filters.eventTypes.join(',');
  }
  if (filters.startDate) {
    params.startDate = String(filters.startDate);
  }
  if (filters.endDate) {
    params.endDate = String(filters.endDate);
  }
  if (filters.resourceTypes && filters.resourceTypes.length > 0) {
    params.resourceTypes = filters.resourceTypes.join(',');
  }
  if (filters.severities && filters.severities.length > 0) {
    params.severities = filters.severities.join(',');
  }

  const response = await api.get('/export', {
    params,
    responseType: 'blob',
  });

  // Trigger download
  const blob = new Blob([response.data], {
    type: format === 'csv' ? 'text/csv' : 'application/json',
  });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `audit-logs-${Date.now()}.${format}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
}

export default {
  queryAuditLogs,
  getAuditLogStatistics,
  exportAuditLogs,
};
