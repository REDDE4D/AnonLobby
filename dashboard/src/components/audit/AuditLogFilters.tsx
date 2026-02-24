/**
 * Audit Log Filters
 * Filter panel for audit logs with event types, severities, date range, and search
 */

import { useState } from 'react';
import type { AuditLogFilters as Filters } from '../../types/audit';

interface AuditLogFiltersProps {
  filters: Filters;
  onChange: (filters: Filters) => void;
  onReset: () => void;
}

const COMMON_EVENT_TYPES = [
  'bot_created',
  'bot_deleted',
  'bot_restarted',
  'env_variables_updated',
  'admin_login_success',
  'admin_login_failed',
  'bot_converted_to_managed',
  'bot_bulk_registered',
];

const SEVERITIES = ['info', 'warning', 'critical'];

export function AuditLogFilters({ filters, onChange, onReset }: AuditLogFiltersProps) {
  const [expanded, setExpanded] = useState(true);

  const handleEventTypeToggle = (eventType: string) => {
    const current = filters.eventTypes || [];
    const updated = current.includes(eventType)
      ? current.filter(t => t !== eventType)
      : [...current, eventType];
    onChange({ ...filters, eventTypes: updated });
  };

  const handleSeverityToggle = (severity: string) => {
    const current = filters.severities || [];
    const updated = current.includes(severity)
      ? current.filter(s => s !== severity)
      : [...current, severity];
    onChange({ ...filters, severities: updated });
  };

  const handleDateRangeChange = (range: 'today' | 'week' | 'month' | 'all') => {
    const now = Math.floor(Date.now() / 1000);
    let startDate: number | undefined;

    switch (range) {
      case 'today':
        startDate = now - 86400; // 24 hours
        break;
      case 'week':
        startDate = now - 604800; // 7 days
        break;
      case 'month':
        startDate = now - 2592000; // 30 days
        break;
      case 'all':
        startDate = undefined;
        break;
    }

    onChange({ ...filters, startDate, endDate: undefined });
  };

  const activeFiltersCount =
    (filters.eventTypes?.length || 0) +
    (filters.severities?.length || 0) +
    (filters.startDate ? 1 : 0) +
    (filters.search ? 1 : 0);

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-gray-200 dark:border-white/10">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-semibold text-gray-900 dark:text-white">
              Filters
            </h3>
            {activeFiltersCount > 0 && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-500/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                {activeFiltersCount}
              </span>
            )}
          </div>
          <button
            onClick={() => setExpanded(!expanded)}
            className="text-gray-400 hover:text-gray-500 dark:hover:text-gray-300"
          >
            <svg
              className={`w-5 h-5 transition-transform ${expanded ? 'rotate-180' : ''}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>
      </div>

      {/* Filters */}
      {expanded && (
        <div className="p-4 space-y-4">
          {/* Search */}
          <div>
            <label className="block text-[13px] font-medium text-gray-700 dark:text-gray-300 mb-2">
              Search
            </label>
            <input
              type="text"
              value={filters.search || ''}
              onChange={(e) => onChange({ ...filters, search: e.target.value || undefined })}
              placeholder="Search events or data..."
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white text-[13px] focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>

          {/* Date Range */}
          <div>
            <label className="block text-[13px] font-medium text-gray-700 dark:text-gray-300 mb-2">
              Time Range
            </label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'Today', value: 'today' as const },
                { label: 'Week', value: 'week' as const },
                { label: 'Month', value: 'month' as const },
                { label: 'All', value: 'all' as const },
              ].map(({ label, value }) => (
                <button
                  key={value}
                  onClick={() => handleDateRangeChange(value)}
                  className={`px-3 py-1.5 text-[12px] font-medium rounded-lg transition-colors ${
                    (value === 'all' && !filters.startDate) ||
                    (value === 'today' && filters.startDate && filters.startDate > Math.floor(Date.now() / 1000) - 86400) ||
                    (value === 'week' && filters.startDate && filters.startDate > Math.floor(Date.now() / 1000) - 604800 && filters.startDate <= Math.floor(Date.now() / 1000) - 86400) ||
                    (value === 'month' && filters.startDate && filters.startDate > Math.floor(Date.now() / 1000) - 2592000 && filters.startDate <= Math.floor(Date.now() / 1000) - 604800)
                      ? 'bg-blue-500/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/20'
                      : 'bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-white/10'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Severity */}
          <div>
            <label className="block text-[13px] font-medium text-gray-700 dark:text-gray-300 mb-2">
              Severity
            </label>
            <div className="space-y-1.5">
              {SEVERITIES.map((severity) => (
                <label key={severity} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={filters.severities?.includes(severity) || false}
                    onChange={() => handleSeverityToggle(severity)}
                    className="rounded border-gray-300 dark:border-white/20 text-blue-600 focus:ring-2 focus:ring-blue-500"
                  />
                  <span className="text-[13px] text-gray-700 dark:text-gray-300 capitalize">
                    {severity}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {/* Event Types */}
          <div>
            <label className="block text-[13px] font-medium text-gray-700 dark:text-gray-300 mb-2">
              Event Types
            </label>
            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {COMMON_EVENT_TYPES.map((eventType) => (
                <label key={eventType} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={filters.eventTypes?.includes(eventType) || false}
                    onChange={() => handleEventTypeToggle(eventType)}
                    className="rounded border-gray-300 dark:border-white/20 text-blue-600 focus:ring-2 focus:ring-blue-500"
                  />
                  <span className="text-[12px] text-gray-700 dark:text-gray-300 font-mono">
                    {eventType}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {/* Reset Button */}
          {activeFiltersCount > 0 && (
            <button
              onClick={onReset}
              className="w-full px-3 py-2 text-[13px] font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 rounded-lg transition-colors"
            >
              Clear Filters
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default AuditLogFilters;
