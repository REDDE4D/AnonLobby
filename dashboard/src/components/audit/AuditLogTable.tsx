// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
 info: { bg: 'bg-blue-500/15', text: 'text-blue-400', border: 'border-blue-500/20' },
 warning: { bg: 'bg-yellow-500/10 bg-yellow-500/15', text: 'text-yellow-400', border: 'border-yellow-500/20' },
 critical: { bg: 'bg-red-500/10 bg-red-500/15', text: 'text-red-400', border: 'border-red-500/20' },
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
 <div className="glass-panel rounded-2xl p-12 text-center">
 <div className="inline-block w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
 <p className="mt-4 text-[14px] text-[var(--color-text-secondary)]">Loading audit logs...</p>
 </div>
 );
 }

 if (entries.length === 0) {
 return (
 <div className="glass-panel rounded-2xl p-12 text-center">
 <div className="w-16 h-16 mx-auto mb-4 bg-[var(--color-surface-tertiary)] rounded-full flex items-center justify-center">
 <svg className="w-8 h-8 text-[var(--color-text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
 </svg>
 </div>
 <h3 className="text-[16px] font-semibold text-[var(--color-text-primary)] mb-1">
 No audit logs found
 </h3>
 <p className="text-[14px] text-[var(--color-text-secondary)]">
 Try adjusting your filters or date range
 </p>
 </div>
 );
 }

 return (
 <div className="glass-panel rounded-2xl overflow-hidden">
 {/* Table */}
 <div className="overflow-x-auto">
 <table className="w-full">
 <thead className="bg-[var(--color-surface-secondary)] border-b border-[var(--color-border-default)]">
 <tr>
 <th className="px-2 sm:px-4 py-3 text-left text-[11px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider">
 Severity
 </th>
 <th className="px-2 sm:px-4 py-3 text-left text-[11px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider">
 Event
 </th>
 <th className="px-2 sm:px-4 py-3 text-left text-[11px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider">
 Resource
 </th>
 <th className="px-2 sm:px-4 py-3 text-left text-[11px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider">
 User
 </th>
 <th className="px-2 sm:px-4 py-3 text-left text-[11px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider">
 Time
 </th>
 <th className="px-2 sm:px-4 py-3 text-right text-[11px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider">
 Actions
 </th>
 </tr>
 </thead>
 <tbody className="divide-y divide-white/[0.06]hite/10">
 {entries.map((entry) => {
 const severity = entry.severity || 'info';
 const colors = SEVERITY_COLORS[severity];

 return (
 <tr
 key={entry.id}
 className="hover:bg-[var(--color-surface-secondary)] transition-colors"
 >
 {/* Severity */}
 <td className="px-2 sm:px-4 py-3">
 <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium ${colors.bg} ${colors.text} border ${colors.border}`}>
 {severity}
 </span>
 </td>

 {/* Event */}
 <td className="px-2 sm:px-4 py-3">
 <div className="text-[13px] font-medium text-[var(--color-text-primary)] font-mono">
 {entry.event}
 </div>
 </td>

 {/* Resource */}
 <td className="px-2 sm:px-4 py-3">
 {entry.resource_type ? (
 <div className="text-[13px] text-[var(--color-text-primary)]">
 <span className="font-medium">{entry.resource_type}</span>
 {entry.resource_id && (
 <span className="text-[var(--color-text-secondary)]">
 : {entry.resource_id.substring(0, 8)}...
 </span>
 )}
 </div>
 ) : (
 <span className="text-[13px] text-[var(--color-text-tertiary)]">—</span>
 )}
 </td>

 {/* User */}
 <td className="px-2 sm:px-4 py-3">
 {entry.user_telegram_id ? (
 <div className="text-[13px] text-[var(--color-text-primary)]">
 {entry.user_telegram_id}
 </div>
 ) : (
 <span className="text-[13px] text-[var(--color-text-tertiary)]">System</span>
 )}
 </td>

 {/* Time */}
 <td className="px-2 sm:px-4 py-3">
 <div className="text-[13px] text-[var(--color-text-primary)]">
 <span title={new Date(entry.created_at * 1000).toLocaleString()}>
 {formatRelativeTime(entry.created_at)}
 </span>
 </div>
 </td>

 {/* Actions */}
 <td className="px-2 sm:px-4 py-3 text-right">
 <button
 onClick={() => onRowClick(entry)}
 className="text-[13px] font-medium text-blue-400 hover:text-blue-700 hover:text-blue-400"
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
 <div className="px-4 py-3 bg-[var(--color-surface-secondary)] border-t border-[var(--color-border-default)]">
 <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
 <div className="text-[13px] text-[var(--color-text-secondary)]">
 Showing <span className="font-medium">{(page - 1) * 50 + 1}</span> to{' '}
 <span className="font-medium">{Math.min(page * 50, total)}</span> of{' '}
 <span className="font-medium">{total}</span> entries
 </div>
 <div className="flex items-center gap-2">
 <button
 onClick={() => onPageChange(page - 1)}
 disabled={page === 1}
 className="px-3 py-1.5 text-[13px] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-tertiary)] rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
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
 : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-tertiary)]'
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
 className="px-3 py-1.5 text-[13px] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-tertiary)] rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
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
