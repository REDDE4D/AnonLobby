/**
 * Audit Logs Page
 * Comprehensive view of all audit log events with filtering, statistics, and export
 */

import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { queryAuditLogs, getAuditLogStatistics, exportAuditLogs } from '../api/auditClient';
import { AuditLogTable } from '../components/audit/AuditLogTable';
import { AuditLogFilters } from '../components/audit/AuditLogFilters';
import { AuditLogDetailModal } from '../components/audit/AuditLogDetailModal';
import StatCard from '../components/StatCard';
import type { AuditLogEntry, AuditLogFilters as Filters } from '../types/audit';

export default function AuditLogsPage() {
  const { isAdmin } = useAuth();
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(1);
  const [selectedEntry, setSelectedEntry] = useState<AuditLogEntry | null>(null);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  // Fetch audit logs
  const { data: logsData, isLoading: logsLoading } = useQuery({
    queryKey: ['audit-logs', filters, page],
    queryFn: () => queryAuditLogs(filters, page, 50),
    enabled: isAdmin,
  });

  // Fetch statistics
  const { data: stats } = useQuery({
    queryKey: ['audit-logs-statistics', filters.startDate, filters.endDate],
    queryFn: () => getAuditLogStatistics(filters.startDate, filters.endDate),
    enabled: isAdmin,
  });

  // Reset page when filters change
  useEffect(() => {
    setPage(1);
  }, [filters]);

  if (!isAdmin) {
    return <Navigate to="/" replace />;
  }

  const handleRowClick = (entry: AuditLogEntry) => {
    setSelectedEntry(entry);
    setShowDetailModal(true);
  };

  const handleExport = async (format: 'json' | 'csv') => {
    setIsExporting(true);
    try {
      await exportAuditLogs(filters, format);
    } catch (error: any) {
      alert(`Failed to export: ${error.message}`);
    } finally {
      setIsExporting(false);
    }
  };

  const handleResetFilters = () => {
    setFilters({});
  };

  // Calculate statistics
  const totalEvents = logsData?.total || 0;
  const criticalEvents = stats?.severities?.critical || 0;
  const warningEvents = stats?.severities?.warning || 0;

  // Get today's events count
  const todayStart = Math.floor(new Date().setHours(0, 0, 0, 0) / 1000);
  const todayCount = logsData?.entries?.filter(e => e.created_at >= todayStart).length || 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
            Audit Logs
          </h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            Comprehensive activity log of all admin actions and system events
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => handleExport('json')}
            disabled={isExporting}
            className="px-4 py-2 text-[14px] font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 rounded-xl transition-colors disabled:opacity-50"
          >
            {isExporting ? 'Exporting...' : 'Export JSON'}
          </button>
          <button
            onClick={() => handleExport('csv')}
            disabled={isExporting}
            className="px-4 py-2 text-[14px] font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-xl transition-colors disabled:opacity-50"
          >
            {isExporting ? 'Exporting...' : 'Export CSV'}
          </button>
        </div>
      </div>

      {/* Statistics Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard
          title="Total Events"
          value={totalEvents}
          subtitle="All time"
          icon={
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          }
        />
        <StatCard
          title="Critical Events"
          value={criticalEvents}
          subtitle="Requires attention"
          color="red"
          icon={
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          }
        />
        <StatCard
          title="Warnings"
          value={warningEvents}
          subtitle="Review recommended"
          color="orange"
          icon={
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          }
        />
        <StatCard
          title="Today"
          value={todayCount}
          subtitle="Last 24 hours"
          icon={
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          }
        />
      </div>

      {/* Main Content: Filters + Table */}
      <div className="flex flex-col md:flex-row gap-6">
        {/* Filter Sidebar */}
        <div className="w-full md:w-64 md:flex-shrink-0">
          <AuditLogFilters
            filters={filters}
            onChange={setFilters}
            onReset={handleResetFilters}
          />
        </div>

        {/* Table */}
        <div className="flex-1">
          <AuditLogTable
            entries={logsData?.entries || []}
            loading={logsLoading}
            page={page}
            totalPages={logsData?.totalPages || 1}
            total={totalEvents}
            onPageChange={setPage}
            onRowClick={handleRowClick}
          />
        </div>
      </div>

      {/* Detail Modal */}
      <AuditLogDetailModal
        isOpen={showDetailModal}
        entry={selectedEntry}
        onClose={() => setShowDetailModal(false)}
      />
    </div>
  );
}
