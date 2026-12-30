// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Audit Log Routes
 * API endpoints for querying, exporting, and analyzing audit logs
 */

import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import * as auditLogService from '../services/auditLogService.js';

const router = Router();

// All routes require authentication + audit_logs.view permission
router.use(requireAuth);
router.use(requirePermission('audit_logs.view'));

/**
 * GET /api/audit-logs
 * Query audit logs with filters and pagination
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 50;

    const filters: auditLogService.AuditLogFilters = {
      eventTypes: req.query.eventTypes ? (req.query.eventTypes as string).split(',') : undefined,
      userTelegramIds: req.query.userTelegramIds ? (req.query.userTelegramIds as string).split(',').map(Number) : undefined,
      resourceTypes: req.query.resourceTypes ? (req.query.resourceTypes as string).split(',') : undefined,
      resourceIds: req.query.resourceIds ? (req.query.resourceIds as string).split(',') : undefined,
      severities: req.query.severities ? (req.query.severities as string).split(',') : undefined,
      startDate: req.query.startDate ? parseInt(req.query.startDate as string) : undefined,
      endDate: req.query.endDate ? parseInt(req.query.endDate as string) : undefined,
      search: req.query.search as string,
    };

    // Non-super-admins can only see their own audit log entries
    if (!req.dashboardUser?.isSuperAdmin) {
      filters.userTelegramIds = [req.dashboardUser!.telegramId];
    }

    const result = await auditLogService.queryAuditLogs(filters, page, pageSize);
    res.json(result);
  } catch (error) {
    console.error('[AuditRoutes] Failed to query audit logs:', error);
    res.status(500).json({ error: 'Failed to query audit logs' });
  }
});

/**
 * GET /api/audit-logs/statistics
 * Get event and severity statistics
 */
router.get('/statistics', async (req: Request, res: Response) => {
  try {
    const filters: auditLogService.AuditLogFilters = {
      startDate: req.query.startDate ? parseInt(req.query.startDate as string) : undefined,
      endDate: req.query.endDate ? parseInt(req.query.endDate as string) : undefined,
      userTelegramIds: req.query.userTelegramIds ? (req.query.userTelegramIds as string).split(',').map(Number) : undefined,
    };

    // Non-super-admins can only see their own audit log entries
    if (!req.dashboardUser?.isSuperAdmin) {
      filters.userTelegramIds = [req.dashboardUser!.telegramId];
    }

    const eventStats = await auditLogService.getEventStatistics(filters);
    const severityStats = await auditLogService.getSeverityStatistics(filters);

    res.json({
      events: eventStats,
      severities: severityStats,
    });
  } catch (error) {
    console.error('[AuditRoutes] Failed to get event statistics:', error);
    res.status(500).json({ error: 'Failed to get event statistics' });
  }
});

/**
 * GET /api/audit-logs/export
 * Export audit logs (JSON or CSV format)
 */
router.get('/export', async (req: Request, res: Response) => {
  try {
    const filters: auditLogService.AuditLogFilters = {
      eventTypes: req.query.eventTypes ? (req.query.eventTypes as string).split(',') : undefined,
      startDate: req.query.startDate ? parseInt(req.query.startDate as string) : undefined,
      endDate: req.query.endDate ? parseInt(req.query.endDate as string) : undefined,
      resourceTypes: req.query.resourceTypes ? (req.query.resourceTypes as string).split(',') : undefined,
      severities: req.query.severities ? (req.query.severities as string).split(',') : undefined,
    };

    // Non-super-admins can only see their own audit log entries
    if (!req.dashboardUser?.isSuperAdmin) {
      filters.userTelegramIds = [req.dashboardUser!.telegramId];
    }

    const entries = await auditLogService.exportAuditLogs(filters);
    const format = (req.query.format as string) || 'json';

    if (format === 'csv') {
      // Escape CSV values to prevent formula injection (=, +, -, @, \t, \r)
      const escapeCsvValue = (val: any): string => {
        const str = String(val ?? '');
        if (/^[=+\-@\t\r]/.test(str)) return `'${str}`;
        // Wrap in quotes if contains comma, quote, or newline
        if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
        return str;
      };

      // Convert to CSV
      const csv = [
        ['ID', 'Event', 'User ID', 'Resource Type', 'Resource ID', 'Severity', 'Timestamp', 'IP Address', 'Data'].join(','),
        ...entries.map(e => [
          escapeCsvValue(e.id),
          escapeCsvValue(e.event),
          escapeCsvValue(e.user_telegram_id || ''),
          escapeCsvValue(e.resource_type || ''),
          escapeCsvValue(e.resource_id || ''),
          escapeCsvValue(e.severity || 'info'),
          escapeCsvValue(new Date(e.created_at * 1000).toISOString()),
          escapeCsvValue(e.ip_address || ''),
          `"${JSON.stringify(e.data || {}).replace(/"/g, '""')}"`,
        ].join(','))
      ].join('\n');

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename=audit-logs-${Date.now()}.csv`);
      res.send(csv);
    } else {
      // JSON format
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename=audit-logs-${Date.now()}.json`);
      res.json(entries);
    }
  } catch (error) {
    console.error('[AuditRoutes] Failed to export audit logs:', error);
    res.status(500).json({ error: 'Failed to export audit logs' });
  }
});

export default router;
