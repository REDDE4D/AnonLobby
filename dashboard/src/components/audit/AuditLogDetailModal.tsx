// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Audit Log Detail Modal
 * Displays full details of an audit log entry
 */

import type { AuditLogEntry } from '../../types/audit';

interface AuditLogDetailModalProps {
 isOpen: boolean;
 entry: AuditLogEntry | null;
 onClose: () => void;
}

const SEVERITY_COLORS = {
 info: 'blue',
 warning: 'yellow',
 critical: 'red',
};

export function AuditLogDetailModal({ isOpen, entry, onClose }: AuditLogDetailModalProps) {
 if (!isOpen || !entry) return null;

 const severityColor = SEVERITY_COLORS[entry.severity || 'info'];

 return (
 <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
 <div className="glass-panel rounded-2xl shadow-[var(--shadow-xl)] w-full max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
 {/* Header */}
 <div className="px-6 py-4 border-b border-[var(--color-border-default)]">
 <div className="flex items-center justify-between">
 <h2 className="text-[20px] font-semibold text-[var(--color-text-primary)]">
 Audit Log Details
 </h2>
 <button
 onClick={onClose}
 className="text-[var(--color-text-tertiary)] hover:text-[var(--color-text-secondary)] hover:text-slate-300"
 >
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 </div>
 </div>

 {/* Content */}
 <div className="flex-1 overflow-y-auto p-6">
 <div className="space-y-4">
 {/* Event and Severity */}
 <div>
 <label className="block text-[11px] font-medium text-[var(--color-text-secondary)] uppercase mb-1">
 Event
 </label>
 <div className="flex items-center gap-2">
 <span className="text-[14px] font-medium text-[var(--color-text-primary)]">
 {entry.event}
 </span>
 <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-${severityColor}-500/10 bg-${severityColor}-500/15 text-${severityColor}-600  border border-${severityColor}-500/20`}>
 {entry.severity || 'info'}
 </span>
 </div>
 </div>

 {/* Timestamp */}
 <div>
 <label className="block text-[11px] font-medium text-[var(--color-text-secondary)] uppercase mb-1">
 Timestamp
 </label>
 <div className="text-[14px] text-[var(--color-text-primary)]">
 {new Date(entry.created_at * 1000).toLocaleString()}
 </div>
 </div>

 {/* User */}
 {entry.user_telegram_id && (
 <div>
 <label className="block text-[11px] font-medium text-[var(--color-text-secondary)] uppercase mb-1">
 User
 </label>
 <div className="text-[14px] text-[var(--color-text-primary)]">
 Telegram ID: {entry.user_telegram_id}
 </div>
 </div>
 )}

 {/* Resource */}
 {entry.resource_type && (
 <div>
 <label className="block text-[11px] font-medium text-[var(--color-text-secondary)] uppercase mb-1">
 Resource
 </label>
 <div className="text-[14px] text-[var(--color-text-primary)]">
 {entry.resource_type}
 {entry.resource_id && `: ${entry.resource_id}`}
 </div>
 </div>
 )}

 {/* IP Address */}
 {entry.ip_address && (
 <div>
 <label className="block text-[11px] font-medium text-[var(--color-text-secondary)] uppercase mb-1">
 IP Address
 </label>
 <div className="text-[14px] text-[var(--color-text-primary)] font-mono">
 {entry.ip_address}
 </div>
 </div>
 )}

 {/* Event ID */}
 <div>
 <label className="block text-[11px] font-medium text-[var(--color-text-secondary)] uppercase mb-1">
 Event ID
 </label>
 <div className="text-[12px] text-[var(--color-text-secondary)] font-mono">
 {entry.id}
 </div>
 </div>

 {/* Data */}
 {entry.data && Object.keys(entry.data).length > 0 && (
 <div>
 <label className="block text-[11px] font-medium text-[var(--color-text-secondary)] uppercase mb-2">
 Additional Data
 </label>
 <pre className="bg-[var(--color-surface-secondary)] rounded-lg p-4 text-[12px] text-[var(--color-text-primary)] overflow-x-auto">
 {JSON.stringify(entry.data, null, 2)}
 </pre>
 </div>
 )}
 </div>
 </div>

 {/* Footer */}
 <div className="px-6 py-4 bg-[var(--color-surface-secondary)] border-t border-[var(--color-border-default)]">
 <button
 onClick={onClose}
 className="w-full px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-[14px] font-medium rounded-xl transition-colors"
 >
 Close
 </button>
 </div>
 </div>
 </div>
 );
}

export default AuditLogDetailModal;
