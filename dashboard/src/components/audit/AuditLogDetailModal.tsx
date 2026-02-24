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
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-xl w-full max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 dark:border-white/10">
          <div className="flex items-center justify-between">
            <h2 className="text-[20px] font-semibold text-gray-900 dark:text-white">
              Audit Log Details
            </h2>
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-gray-500 dark:hover:text-gray-300"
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
              <label className="block text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase mb-1">
                Event
              </label>
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-medium text-gray-900 dark:text-white">
                  {entry.event}
                </span>
                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-${severityColor}-500/10 dark:bg-${severityColor}-500/20 text-${severityColor}-600 dark:text-${severityColor}-400 border border-${severityColor}-500/20`}>
                  {entry.severity || 'info'}
                </span>
              </div>
            </div>

            {/* Timestamp */}
            <div>
              <label className="block text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase mb-1">
                Timestamp
              </label>
              <div className="text-[14px] text-gray-900 dark:text-white">
                {new Date(entry.created_at * 1000).toLocaleString()}
              </div>
            </div>

            {/* User */}
            {entry.user_telegram_id && (
              <div>
                <label className="block text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase mb-1">
                  User
                </label>
                <div className="text-[14px] text-gray-900 dark:text-white">
                  Telegram ID: {entry.user_telegram_id}
                </div>
              </div>
            )}

            {/* Resource */}
            {entry.resource_type && (
              <div>
                <label className="block text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase mb-1">
                  Resource
                </label>
                <div className="text-[14px] text-gray-900 dark:text-white">
                  {entry.resource_type}
                  {entry.resource_id && `: ${entry.resource_id}`}
                </div>
              </div>
            )}

            {/* IP Address */}
            {entry.ip_address && (
              <div>
                <label className="block text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase mb-1">
                  IP Address
                </label>
                <div className="text-[14px] text-gray-900 dark:text-white font-mono">
                  {entry.ip_address}
                </div>
              </div>
            )}

            {/* Event ID */}
            <div>
              <label className="block text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase mb-1">
                Event ID
              </label>
              <div className="text-[12px] text-gray-600 dark:text-gray-400 font-mono">
                {entry.id}
              </div>
            </div>

            {/* Data */}
            {entry.data && Object.keys(entry.data).length > 0 && (
              <div>
                <label className="block text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase mb-2">
                  Additional Data
                </label>
                <pre className="bg-gray-50 dark:bg-white/5 rounded-lg p-4 text-[12px] text-gray-900 dark:text-white overflow-x-auto">
                  {JSON.stringify(entry.data, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-gray-50 dark:bg-white/5 border-t border-gray-200 dark:border-white/10">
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
