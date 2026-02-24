import { useState, useCallback, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { Navigate } from 'react-router-dom';
import { checkBlockedUsersStream, deleteBlockedUsers, archiveMigrateUsers, recheckUser } from '../api/client';
import type { CheckBlockedResult, CheckBlockedProgress, RecheckResult } from '../types';

type StatusFilter = 'all' | 'blocked' | 'deleted' | 'deactivated' | 'unreachable';

const STATUS_CONFIG: Record<string, { emoji: string; label: string; color: string; bgColor: string }> = {
  blocked: { emoji: '🚫', label: 'Blocked', color: 'text-red-700 dark:text-red-400', bgColor: 'bg-red-100 dark:bg-red-500/20' },
  deleted: { emoji: '❌', label: 'Deleted', color: 'text-gray-700 dark:text-gray-400', bgColor: 'bg-gray-100 dark:bg-white/[0.08]' },
  deactivated: { emoji: '⚠️', label: 'Deactivated', color: 'text-amber-700 dark:text-amber-400', bgColor: 'bg-amber-100 dark:bg-amber-500/20' },
  unreachable: { emoji: '📵', label: 'Unreachable', color: 'text-purple-700 dark:text-purple-400', bgColor: 'bg-purple-100 dark:bg-purple-500/20' },
  accessible: { emoji: '✅', label: 'Accessible', color: 'text-green-700 dark:text-green-400', bgColor: 'bg-green-100 dark:bg-green-500/20' },
};

function formatEta(ms: number): string {
  if (ms < 1000) return '<1s';
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return secs > 0 ? `${minutes}m ${secs}s` : `${minutes}m`;
}

export default function CheckBlockedPage() {
  const { isAdmin } = useAuth();
  const [results, setResults] = useState<CheckBlockedResult[] | null>(null);
  const [summary, setSummary] = useState<{ totalScanned: number; blocked: number; deleted: number; deactivated: number; unreachable: number; total: number } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showMigrateConfirm, setShowMigrateConfirm] = useState(false);
  const [actionResult, setActionResult] = useState<string | null>(null);

  // Progress state
  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<CheckBlockedProgress | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  // Re-check state
  const [recheckingIds, setRecheckingIds] = useState<Set<number>>(new Set());
  const [recheckResults, setRecheckResults] = useState<Map<number, RecheckResult>>(new Map());

  const abortRef = useRef(false);

  const startScan = useCallback(async () => {
    setIsScanning(true);
    setProgress(null);
    setScanError(null);
    setResults(null);
    setSummary(null);
    setSelectedIds(new Set());
    setStatusFilter('all');
    setActionResult(null);
    setRecheckResults(new Map());
    abortRef.current = false;

    try {
      const data = await checkBlockedUsersStream((p) => {
        if (!abortRef.current) {
          setProgress(p);
        }
      });
      setResults(data.results);
      setSummary(data.summary);
    } catch (error) {
      setScanError(error instanceof Error ? error.message : 'Unknown error');
    } finally {
      setIsScanning(false);
      setProgress(null);
    }
  }, []);

  const handleRecheck = useCallback(async (telegramId: number) => {
    setRecheckingIds((prev) => new Set(prev).add(telegramId));
    try {
      const result = await recheckUser(telegramId);
      setRecheckResults((prev) => new Map(prev).set(telegramId, result));
    } catch {
      // Silently ignore recheck errors
    } finally {
      setRecheckingIds((prev) => {
        const next = new Set(prev);
        next.delete(telegramId);
        return next;
      });
    }
  }, []);

  const deleteMutation = useMutation({
    mutationFn: (telegramIds: number[]) => deleteBlockedUsers(telegramIds),
    onSuccess: (data) => {
      setActionResult(`Deleted ${data.deleted} user(s) (archived ${data.archived})`);
      setResults(null);
      setSummary(null);
      setSelectedIds(new Set());
      setShowDeleteConfirm(false);
    },
  });

  const migrateMutation = useMutation({
    mutationFn: (telegramIds: number[]) => archiveMigrateUsers(telegramIds),
    onSuccess: (data) => {
      setActionResult(`Archived ${data.archived} user(s) for migration. They will auto-restore on /start.`);
      setResults(null);
      setSummary(null);
      setSelectedIds(new Set());
      setShowMigrateConfirm(false);
    },
  });

  if (!isAdmin) {
    return <Navigate to="/" replace />;
  }

  const filteredResults = results
    ? statusFilter === 'all'
      ? results
      : results.filter((r) => r.status === statusFilter)
    : [];

  const allFilteredIds = filteredResults.map((r) => r.telegramId);
  const allSelected = filteredResults.length > 0 && filteredResults.every((r) => selectedIds.has(r.telegramId));

  const toggleSelect = (telegramId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(telegramId)) {
        next.delete(telegramId);
      } else {
        next.add(telegramId);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        allFilteredIds.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        allFilteredIds.forEach((id) => next.add(id));
        return next;
      });
    }
  };

  const selectedTelegramIds = Array.from(selectedIds);

  // Calculate ETA
  const progressPercent = progress && progress.total > 0 ? Math.round((progress.scanned / progress.total) * 100) : 0;
  const etaMs = progress && progress.scanned > 0 && progress.scanned < progress.total
    ? (progress.elapsedMs / progress.scanned) * (progress.total - progress.scanned)
    : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
            Check Blocked / Deleted Users
          </h1>
          <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">
            Scan for inaccessible users and manage them
          </p>
        </div>
        <button
          onClick={startScan}
          disabled={isScanning}
          className="px-5 py-2.5 bg-blue-600 text-white text-[14px] font-medium rounded-xl hover:bg-blue-700 disabled:opacity-50 transition-colors flex items-center gap-2"
        >
          {isScanning ? (
            <>
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
              Scanning...
            </>
          ) : (
            <>
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
              </svg>
              Start Scan
            </>
          )}
        </button>
      </div>

      {/* Action Result Banner */}
      {actionResult && (
        <div className="bg-green-50 dark:bg-green-500/10 border border-green-200 dark:border-green-500/20 rounded-xl p-4 flex items-center justify-between">
          <p className="text-[14px] text-green-800 dark:text-green-300">{actionResult}</p>
          <button
            onClick={() => setActionResult(null)}
            className="text-green-600 dark:text-green-400 hover:text-green-800 dark:hover:text-green-200"
          >
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}

      {/* Scan Error */}
      {scanError && (
        <div className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-xl p-4">
          <p className="text-[14px] text-red-800 dark:text-red-300">
            Failed to scan: {scanError}
          </p>
        </div>
      )}

      {/* Progress Bar */}
      {isScanning && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-3">
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600" />
              <span className="text-[15px] font-medium text-gray-900 dark:text-white">
                Scanning users...
              </span>
            </div>
            {progress && progress.total > 0 && (
              <span className="text-[14px] font-medium text-blue-600 dark:text-blue-400">
                {progressPercent}%
              </span>
            )}
          </div>

          {/* Progress bar */}
          <div className="w-full bg-gray-200 dark:bg-white/[0.08] rounded-full h-2.5 mb-3 overflow-hidden">
            <div
              className="bg-blue-600 h-2.5 rounded-full transition-all duration-300 ease-out"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {/* Stats row */}
          {progress && progress.total > 0 ? (
            <div className="flex items-center justify-between text-[13px] text-gray-500 dark:text-gray-400">
              <span>
                {progress.scanned.toLocaleString()} / {progress.total.toLocaleString()} users
                {progress.found > 0 && (
                  <span className="text-red-500 dark:text-red-400 ml-2">
                    ({progress.found} inaccessible found)
                  </span>
                )}
              </span>
              {etaMs > 0 && (
                <span>
                  ~{formatEta(etaMs)} remaining
                </span>
              )}
            </div>
          ) : (
            <p className="text-[13px] text-gray-500 dark:text-gray-400">
              Preparing scan...
            </p>
          )}
        </div>
      )}

      {/* Summary Cards */}
      {summary && !isScanning && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <SummaryCard label="Scanned" value={summary.totalScanned} />
          <SummaryCard label="Blocked" value={summary.blocked} color="red" />
          <SummaryCard label="Deleted" value={summary.deleted} color="gray" />
          <SummaryCard label="Deactivated" value={summary.deactivated} color="amber" />
          <SummaryCard label="Unreachable" value={summary.unreachable} color="purple" />
          <SummaryCard label="Total Inaccessible" value={summary.total} color="blue" highlight />
        </div>
      )}

      {/* Results */}
      {results && !isScanning && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm">
          {/* Toolbar */}
          <div className="p-4 border-b border-black/[0.04] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {/* Filter buttons */}
              {(['all', 'blocked', 'deleted', 'deactivated', 'unreachable'] as StatusFilter[]).map((filter) => {
                const count = filter === 'all' ? results.length : results.filter((r) => r.status === filter).length;
                if (count === 0 && filter !== 'all') return null;
                const isActive = statusFilter === filter;
                return (
                  <button
                    key={filter}
                    onClick={() => setStatusFilter(filter)}
                    className={`px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors ${
                      isActive
                        ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400'
                        : 'bg-gray-100 dark:bg-white/[0.08] text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-white/[0.12]'
                    }`}
                  >
                    {filter === 'all' ? 'All' : STATUS_CONFIG[filter]?.label} ({count})
                  </button>
                );
              })}
            </div>

            {/* Action buttons */}
            <div className="flex items-center gap-2">
              {selectedIds.size > 0 && (
                <button
                  onClick={() => setShowDeleteConfirm(true)}
                  disabled={deleteMutation.isPending}
                  className="px-3 py-1.5 text-[13px] font-medium bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400 rounded-lg hover:bg-red-200 dark:hover:bg-red-500/30 disabled:opacity-50 transition-colors"
                >
                  Delete Selected ({selectedIds.size})
                </button>
              )}
              {results.length > 0 && (
                <button
                  onClick={() => setShowMigrateConfirm(true)}
                  disabled={migrateMutation.isPending}
                  className="px-3 py-1.5 text-[13px] font-medium bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-400 rounded-lg hover:bg-indigo-200 dark:hover:bg-indigo-500/30 disabled:opacity-50 transition-colors"
                >
                  Archive All for Migration ({results.length})
                </button>
              )}
            </div>
          </div>

          {/* Table */}
          {filteredResults.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-[15px] text-gray-500 dark:text-gray-400">
                {results.length === 0 ? 'All users are accessible!' : 'No users match this filter.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-black/[0.04] dark:border-white/[0.08]">
                    <th className="px-4 py-3 text-left">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={toggleSelectAll}
                        className="rounded border-gray-300 dark:border-gray-600"
                      />
                    </th>
                    <th className="px-4 py-3 text-left text-[12px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Status</th>
                    <th className="px-4 py-3 text-left text-[12px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Alias</th>
                    <th className="px-4 py-3 text-left text-[12px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Name</th>
                    <th className="px-4 py-3 text-left text-[12px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Username</th>
                    <th className="px-4 py-3 text-left text-[12px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Telegram ID</th>
                    <th className="px-4 py-3 text-left text-[12px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Verify</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredResults.map((result) => {
                    const recheck = recheckResults.get(result.telegramId);
                    const isRechecking = recheckingIds.has(result.telegramId);
                    const displayStatus = recheck ? recheck.status : result.status;
                    const config = STATUS_CONFIG[displayStatus] || STATUS_CONFIG[result.status];
                    const statusChanged = recheck && recheck.status !== result.status;

                    return (
                      <tr
                        key={result.telegramId}
                        className={`border-b border-black/[0.02] dark:border-white/[0.04] hover:bg-gray-50 dark:hover:bg-white/[0.02] transition-colors ${statusChanged ? 'bg-yellow-50/50 dark:bg-yellow-500/5' : ''}`}
                      >
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(result.telegramId)}
                            onChange={() => toggleSelect(result.telegramId)}
                            className="rounded border-gray-300 dark:border-gray-600"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col gap-1">
                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium rounded-full ${config.bgColor} ${config.color}`}>
                              {config.emoji} {config.label}
                            </span>
                            {statusChanged && (
                              <span className="text-[11px] text-yellow-600 dark:text-yellow-400">
                                was: {STATUS_CONFIG[result.status]?.label}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[14px] font-medium text-gray-900 dark:text-white">
                          {result.alias || '—'}
                        </td>
                        <td className="px-4 py-3 text-[14px] text-gray-600 dark:text-gray-400">
                          {result.name}
                        </td>
                        <td className="px-4 py-3 text-[14px] text-gray-600 dark:text-gray-400">
                          {result.username ? `@${result.username}` : '—'}
                        </td>
                        <td className="px-4 py-3 text-[14px] font-mono text-gray-500 dark:text-gray-400">
                          {result.telegramId}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => handleRecheck(result.telegramId)}
                            disabled={isRechecking}
                            className="px-2.5 py-1 text-[12px] font-medium rounded-lg bg-gray-100 dark:bg-white/[0.08] text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-white/[0.12] disabled:opacity-50 transition-colors"
                            title="Re-check this user's status"
                          >
                            {isRechecking ? (
                              <div className="animate-spin rounded-full h-3.5 w-3.5 border-b-2 border-gray-500 mx-auto" />
                            ) : recheck ? (
                              'Re-check'
                            ) : (
                              'Check'
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* No scan yet */}
      {!results && !isScanning && !actionResult && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-12 text-center">
          <div className="text-gray-400 dark:text-gray-500 mb-4">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1} stroke="currentColor" className="w-12 h-12 mx-auto">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z" />
            </svg>
          </div>
          <h3 className="text-[17px] font-semibold text-gray-900 dark:text-white mb-2">
            No scan results yet
          </h3>
          <p className="text-[14px] text-gray-500 dark:text-gray-400 max-w-md mx-auto">
            Click "Start Scan" to check all users for blocked, deleted, or deactivated accounts.
            The scan sends a test action to each user to verify accessibility.
          </p>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteConfirm && (
        <Modal
          title="Confirm Deletion"
          onClose={() => setShowDeleteConfirm(false)}
          onConfirm={() => deleteMutation.mutate(selectedTelegramIds)}
          confirmLabel="Delete"
          confirmColor="red"
          isPending={deleteMutation.isPending}
        >
          <p className="text-[14px] text-gray-600 dark:text-gray-400">
            Are you sure you want to delete <strong>{selectedIds.size}</strong> user(s)?
            They will be archived with reason "admin_manual" before deletion.
          </p>
          <p className="text-[13px] text-amber-600 dark:text-amber-400 mt-2">
            This action cannot be undone.
          </p>
        </Modal>
      )}

      {/* Archive for Migration Confirmation Modal */}
      {showMigrateConfirm && (
        <Modal
          title="Archive for Migration"
          onClose={() => setShowMigrateConfirm(false)}
          onConfirm={() => migrateMutation.mutate(results!.map((r) => r.telegramId))}
          confirmLabel="Archive for Migration"
          confirmColor="indigo"
          isPending={migrateMutation.isPending}
        >
          <p className="text-[14px] text-gray-600 dark:text-gray-400">
            This will archive <strong>{results?.length ?? 0}</strong> inaccessible user(s) for bot migration.
          </p>
          <div className="mt-3 space-y-1.5 text-[13px] text-gray-500 dark:text-gray-400">
            <p>When users send /start on the new bot, they will be auto-restored with:</p>
            <ul className="list-disc pl-5 space-y-0.5">
              <li>Alias, reputation, and role preserved</li>
              <li>Whitelist status and bio preserved</li>
              <li>No cooldown or re-approval required</li>
              <li>Immediate chat access</li>
            </ul>
          </div>
        </Modal>
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  color,
  highlight,
}: {
  label: string;
  value: number;
  color?: 'red' | 'gray' | 'amber' | 'purple' | 'blue';
  highlight?: boolean;
}) {
  const colorMap = {
    red: 'text-red-600 dark:text-red-400',
    gray: 'text-gray-600 dark:text-gray-400',
    amber: 'text-amber-600 dark:text-amber-400',
    purple: 'text-purple-600 dark:text-purple-400',
    blue: 'text-blue-600 dark:text-blue-400',
  };

  return (
    <div className={`rounded-xl p-4 ${highlight ? 'bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/20' : 'bg-white dark:bg-[#1c1c1e] border border-black/[0.04] dark:border-white/[0.08]'} shadow-sm`}>
      <p className="text-[12px] text-gray-500 dark:text-gray-400 mb-1">{label}</p>
      <p className={`text-[22px] font-semibold ${color ? colorMap[color] : 'text-gray-900 dark:text-white'}`}>
        {value.toLocaleString()}
      </p>
    </div>
  );
}

function Modal({
  title,
  children,
  onClose,
  onConfirm,
  confirmLabel,
  confirmColor,
  isPending,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  onConfirm: () => void;
  confirmLabel: string;
  confirmColor: 'red' | 'indigo';
  isPending: boolean;
}) {
  const colorMap = {
    red: 'bg-red-600 hover:bg-red-700 focus:ring-red-500',
    indigo: 'bg-indigo-600 hover:bg-indigo-700 focus:ring-indigo-500',
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white dark:bg-[#1c1c1e] rounded-2xl shadow-xl max-w-md w-full mx-4 p-4 md:p-6">
        <h3 className="text-[17px] font-semibold text-gray-900 dark:text-white mb-3">{title}</h3>
        {children}
        <div className="flex items-center justify-end gap-3 mt-5">
          <button
            onClick={onClose}
            disabled={isPending}
            className="px-4 py-2 text-[14px] font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-white/[0.08] rounded-lg hover:bg-gray-200 dark:hover:bg-white/[0.12] disabled:opacity-50 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={isPending}
            className={`px-4 py-2 text-[14px] font-medium text-white rounded-lg disabled:opacity-50 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 ${colorMap[confirmColor]}`}
          >
            {isPending ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
