/**
 * Audit Log Table
 * Displays audit log entries with sorting and pagination
 */

import type { AuditLogEntry } from '../../types/audit';

interface AuditLogTableProps {
  entries: AuditLogEntry[];
  loading: boolean;
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (page: number) => void;
  onRowClick: (entry: AuditLogEntry) => void;
}

const SEVERITY_COLORS = {
  info: { bg: 'bg-blue-500/10 dark:bg-blue-500/20', text: 'text-blue-600 dark:text-blue-400', border: 'border-blue-500/20' },
  warning: { bg: 'bg-yellow-500/10 dark:bg-yellow-500/20', text: 'text-yellow-600 dark:text-yellow-400', border: 'border-yellow-500/20' },
  critical: { bg: 'bg-red-500/10 dark:bg-red-500/20', text: 'text-red-600 dark:text-red-400', border: 'border-red-500/20' },
};

function formatRelativeTime(timestamp: number): string {
  const now = Math.floor(Date.now() / 1000);
  const diff = now - timestamp;

  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(timestamp * 1000).toLocaleDateString();
}

export function AuditLogTable({
  entries,
  loading,
  page,
  totalPages,
  total,
  onPageChange,
  onRowClick,
}: AuditLogTableProps) {
  if (loading) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] p-12 text-center">
        <div className="inline-block w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
        <p className="mt-4 text-[14px] text-gray-500 dark:text-gray-400">Loading audit logs...</p>
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] p-12 text-center">
        <div className="w-16 h-16 mx-auto mb-4 bg-gray-100 dark:bg-white/5 rounded-full flex items-center justify-center">
          <svg className="w-8 h-8 text-gray-400 dark:text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
        </div>
        <h3 className="text-[16px] font-semibold text-gray-900 dark:text-white mb-1">
          No audit logs found
        </h3>
        <p className="text-[14px] text-gray-500 dark:text-gray-400">
          Try adjusting your filters or date range
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] overflow-hidden">
      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-gray-50 dark:bg-white/5 border-b border-gray-200 dark:border-white/10">
            <tr>
              <th className="px-2 sm:px-4 py-3 text-left text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                Severity
              </th>
              <th className="px-2 sm:px-4 py-3 text-left text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                Event
              </th>
              <th className="px-2 sm:px-4 py-3 text-left text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                Resource
              </th>
              <th className="px-2 sm:px-4 py-3 text-left text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                User
              </th>
              <th className="px-2 sm:px-4 py-3 text-left text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                Time
              </th>
              <th className="px-2 sm:px-4 py-3 text-right text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-white/10">
            {entries.map((entry) => {
              const severity = entry.severity || 'info';
              const colors = SEVERITY_COLORS[severity];

              return (
                <tr
                  key={entry.id}
                  className="hover:bg-gray-50 dark:hover:bg-white/5 transition-colors"
                >
                  {/* Severity */}
                  <td className="px-2 sm:px-4 py-3">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium ${colors.bg} ${colors.text} border ${colors.border}`}>
                      {severity}
                    </span>
                  </td>

                  {/* Event */}
                  <td className="px-2 sm:px-4 py-3">
                    <div className="text-[13px] font-medium text-gray-900 dark:text-white font-mono">
                      {entry.event}
                    </div>
                  </td>

                  {/* Resource */}
                  <td className="px-2 sm:px-4 py-3">
                    {entry.resource_type ? (
                      <div className="text-[13px] text-gray-700 dark:text-gray-300">
                        <span className="font-medium">{entry.resource_type}</span>
                        {entry.resource_id && (
                          <span className="text-gray-500 dark:text-gray-400">
                            : {entry.resource_id.substring(0, 8)}...
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-[13px] text-gray-400 dark:text-gray-500">—</span>
                    )}
                  </td>

                  {/* User */}
                  <td className="px-2 sm:px-4 py-3">
                    {entry.user_telegram_id ? (
                      <div className="text-[13px] text-gray-700 dark:text-gray-300">
                        {entry.user_telegram_id}
                      </div>
                    ) : (
                      <span className="text-[13px] text-gray-400 dark:text-gray-500">System</span>
                    )}
                  </td>

                  {/* Time */}
                  <td className="px-2 sm:px-4 py-3">
                    <div className="text-[13px] text-gray-700 dark:text-gray-300">
                      <span title={new Date(entry.created_at * 1000).toLocaleString()}>
                        {formatRelativeTime(entry.created_at)}
                      </span>
                    </div>
                  </td>

                  {/* Actions */}
                  <td className="px-2 sm:px-4 py-3 text-right">
                    <button
                      onClick={() => onRowClick(entry)}
                      className="text-[13px] font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                    >
                      Details
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="px-4 py-3 bg-gray-50 dark:bg-white/5 border-t border-gray-200 dark:border-white/10">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-[13px] text-gray-600 dark:text-gray-400">
            Showing <span className="font-medium">{(page - 1) * 50 + 1}</span> to{' '}
            <span className="font-medium">{Math.min(page * 50, total)}</span> of{' '}
            <span className="font-medium">{total}</span> entries
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onPageChange(page - 1)}
              disabled={page === 1}
              className="px-3 py-1.5 text-[13px] font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Previous
            </button>
            <div className="flex items-center gap-1">
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                let pageNum: number;
                if (totalPages <= 5) {
                  pageNum = i + 1;
                } else if (page <= 3) {
                  pageNum = i + 1;
                } else if (page >= totalPages - 2) {
                  pageNum = totalPages - 4 + i;
                } else {
                  pageNum = page - 2 + i;
                }

                return (
                  <button
                    key={pageNum}
                    onClick={() => onPageChange(pageNum)}
                    className={`px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors ${
                      page === pageNum
                        ? 'bg-blue-600 text-white'
                        : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10'
                    }`}
                  >
                    {pageNum}
                  </button>
                );
              })}
            </div>
            <button
              onClick={() => onPageChange(page + 1)}
              disabled={page === totalPages}
              className="px-3 py-1.5 text-[13px] font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default AuditLogTable;
