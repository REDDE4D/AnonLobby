// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getPurchases,
  getPurchaseStats,
  refundPurchase,
  cancelPurchase,
  type PurchaseStats,
  type Purchase,
} from '../api/purchaseClient';
import { PageHeader } from '../components/ui';

type StatusFilter = 'all' | 'completed' | 'refunded' | 'pending' | 'delivering' | 'failed' | 'cancelled';

const STATUS_COLORS: Record<string, string> = {
  completed: 'bg-emerald-500/15 text-emerald-400',
  refunded: 'bg-amber-500/15 text-amber-400',
  pending: 'bg-blue-100 text-blue-700 bg-blue-500/15 text-blue-400',
  delivering: 'bg-indigo-500/15 text-indigo-400',
  failed: 'bg-red-100 text-red-700 bg-red-500/15 text-red-400',
  cancelled: 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] bg-white/10 text-slate-400',
};

const TYPE_LABELS: Record<string, string> = {
  full: 'Full Archive',
  incremental: 'Incremental',
  category: 'Category',
};

const CATEGORY_LABELS: Record<string, string> = {
  photo: 'Photos',
  video: 'Videos',
  document: 'Documents',
  audio: 'Audio',
  voice: 'Voice',
  animation: 'GIFs',
  sticker: 'Stickers',
  video_note: 'Video Notes',
};

export default function PurchasesPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('completed');
  const [page, setPage] = useState(1);
  const [refundConfirm, setRefundConfirm] = useState<number | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);
  const limit = 20;

  // Queries
  const statsQuery = useQuery({
    queryKey: ['purchase-stats'],
    queryFn: getPurchaseStats,
  });

  const purchasesQuery = useQuery({
    queryKey: ['purchases', statusFilter, page],
    queryFn: () =>
      getPurchases({
        status: statusFilter === 'all' ? undefined : statusFilter,
        page,
        limit,
      }),
  });

  // Mutations
  const refundMutation = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason?: string }) =>
      refundPurchase(id, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['purchases'] });
      queryClient.invalidateQueries({ queryKey: ['purchase-stats'] });
      setRefundConfirm(null);
      setRefundReason('');
      setRefundError(null);
    },
    onError: (error: any) => {
      const message = error.response?.data?.error || error.message || 'Refund failed';
      setRefundError(message);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: number) => cancelPurchase(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['purchases'] });
      queryClient.invalidateQueries({ queryKey: ['purchase-stats'] });
    },
  });

  const handleRefund = (id: number) => {
    setRefundError(null);
    refundMutation.mutate({ id, reason: refundReason || undefined });
  };

  const stats: PurchaseStats = statsQuery.data || {
    completed: 0, refunded: 0, pending: 0, failed: 0, delivering: 0, cancelled: 0,
    totalStarsEarned: 0, totalStarsRefunded: 0,
  };
  const totalPages = purchasesQuery.data ? Math.ceil(purchasesQuery.data.total / limit) : 1;

  const canRefund = (p: Purchase) =>
    (p.deliveryStatus === 'completed' || p.deliveryStatus === 'delivering') && !p.voucherId && !!p.telegramPaymentChargeId;

  const canCancel = (p: Purchase) => p.deliveryStatus === 'pending';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchases"
        description="View archive purchases and manage refunds"
        accentColor="var(--color-section-content)"
      />

      {/* Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Completed" value={stats.completed} color="emerald" />
        <StatCard label="Refunded" value={stats.refunded} color="amber" />
        <StatCard label="Stars Earned" value={stats.totalStarsEarned} color="blue" suffix=" XTR" />
        <StatCard label="Stars Refunded" value={stats.totalStarsRefunded} color="red" suffix=" XTR" />
      </div>

      {/* Purchase List */}
      <div className="glass-panel rounded-2xl">
        {/* Filter Bar */}
        <div className="p-4 border-b border-white/[0.06] flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
          <div className="flex gap-1.5 flex-wrap">
            {(['all', 'completed', 'refunded', 'pending', 'delivering', 'failed', 'cancelled'] as StatusFilter[]).map((status) => (
              <button
                key={status}
                onClick={() => { setStatusFilter(status); setPage(1); }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  statusFilter === status
                    ? 'bg-blue-500 text-white shadow-[var(--shadow-sm)]'
                    : 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)]'
                }`}
              >
                {status.charAt(0).toUpperCase() + status.slice(1)}
                {status !== 'all' && stats[status as keyof PurchaseStats] !== undefined && (
                  <span className="ml-1 opacity-75">({stats[status as keyof PurchaseStats]})</span>
                )}
              </button>
            ))}
          </div>
          <p className="text-xs text-[var(--color-text-tertiary)]">
            {purchasesQuery.data?.total ?? 0} purchase{(purchasesQuery.data?.total ?? 0) !== 1 ? 's' : ''}
          </p>
        </div>

        {/* Table */}
        {purchasesQuery.isLoading ? (
          <div className="flex items-center justify-center h-48">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500" />
          </div>
        ) : !purchasesQuery.data?.purchases.length ? (
          <div className="flex flex-col items-center justify-center h-48 text-[var(--color-text-tertiary)]">
            <svg className="w-10 h-10 mb-2 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 3h1.386c.51 0 .955.343 1.087.835l.383 1.437M7.5 14.25a3 3 0 00-3 3h15.75m-12.75-3h11.218c1.121-2.3 2.1-4.684 2.924-7.138a60.114 60.114 0 00-16.536-1.84M7.5 14.25L5.106 5.272M6 20.25a.75.75 0 11-1.5 0 .75.75 0 011.5 0zm12.75 0a.75.75 0 11-1.5 0 .75.75 0 011.5 0z" />
            </svg>
            <p className="text-sm">No purchases found</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium">ID</th>
                  <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium">User</th>
                  <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium">Type</th>
                  <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium">Stars</th>
                  <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium">Status</th>
                  <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium hidden lg:table-cell">Date</th>
                  <th className="text-right py-3 px-4 text-[var(--color-text-secondary)] font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {purchasesQuery.data.purchases.map((p) => (
                  <tr
                    key={p.id}
                    className="border-b border-[var(--color-border-default)] border-white/[0.03] last:border-0 hover:bg-[var(--color-surface-secondary)]/50 transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <span className="font-mono text-xs text-[var(--color-text-secondary)]">#{p.id}</span>
                    </td>
                    <td className="py-2.5 px-4 text-[var(--color-text-primary)]">
                      {p.buyerAlias || `User #${p.userId}`}
                    </td>
                    <td className="py-2.5 px-4 text-[var(--color-text-secondary)]">
                      {TYPE_LABELS[p.purchaseType] || p.purchaseType}
                      {p.purchaseType === 'category' && p.purchasedCategory && (
                        <span className="ml-1 text-[var(--color-text-tertiary)]">
                          ({CATEGORY_LABELS[p.purchasedCategory] || p.purchasedCategory})
                        </span>
                      )}
                      {p.voucherId && (
                        <span className="ml-1.5 text-xs bg-purple-500/15 text-purple-400 px-1.5 py-0.5 rounded">
                          Voucher
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-[var(--color-text-primary)] font-medium">
                      {p.totalStars > 0 ? `${p.totalStars} XTR` : 'Free'}
                    </td>
                    <td className="py-2.5 px-4">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium ${STATUS_COLORS[p.deliveryStatus] || 'bg-gray-100 text-gray-600'}`}>
                        {p.deliveryStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[var(--color-text-secondary)] hidden lg:table-cell">
                      {formatDate(p.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {canRefund(p) && (
                        refundConfirm === p.id ? (
                          <div className="flex flex-col items-end gap-1.5">
                            <input
                              type="text"
                              value={refundReason}
                              onChange={(e) => setRefundReason(e.target.value)}
                              placeholder="Reason (optional)"
                              className="w-44 px-2 py-1 text-xs bg-[var(--color-surface-secondary)] border border-white/[0.06] rounded-md text-[var(--color-text-primary)] placeholder:text-[var(--color-text-tertiary)]"
                            />
                            {refundError && (
                              <p className="text-xs text-red-500 max-w-[200px] text-right">{refundError}</p>
                            )}
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => handleRefund(p.id)}
                                disabled={refundMutation.isPending}
                                className="px-2 py-1 text-xs bg-red-500 text-white rounded-md hover:bg-red-600 transition-colors disabled:opacity-50"
                              >
                                {refundMutation.isPending ? 'Refunding...' : 'Confirm Refund'}
                              </button>
                              <button
                                onClick={() => { setRefundConfirm(null); setRefundReason(''); setRefundError(null); }}
                                className="px-2 py-1 text-xs bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] rounded-md hover:bg-[var(--color-surface-tertiary)] transition-colors"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            onClick={() => { setRefundConfirm(p.id); setRefundError(null); }}
                            className="px-2 py-1 text-xs text-amber-400 hover:bg-amber-500/10 rounded-md transition-colors"
                          >
                            Refund
                          </button>
                        )
                      )}
                      {canCancel(p) && (
                        <button
                          onClick={() => cancelMutation.mutate(p.id)}
                          disabled={cancelMutation.isPending}
                          className="px-2 py-1 text-xs text-red-500 hover:bg-red-500/10 rounded-md transition-colors disabled:opacity-50"
                        >
                          {cancelMutation.isPending ? 'Cancelling...' : 'Cancel'}
                        </button>
                      )}
                      {p.deliveryStatus === 'refunded' && (
                        <span className="text-xs text-[var(--color-text-tertiary)]" title={p.refundReason || undefined}>
                          Refunded {p.refundedAt ? formatDate(p.refundedAt) : ''}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="p-4 border-t border-white/[0.06] flex items-center justify-between">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="px-3 py-1.5 text-sm bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] rounded-lg hover:bg-[var(--color-surface-tertiary)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Previous
            </button>
            <span className="text-sm text-[var(--color-text-secondary)]">
              Page {page} of {totalPages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              className="px-3 py-1.5 text-sm bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] rounded-lg hover:bg-[var(--color-surface-tertiary)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// Sub-components
// ============================================================

function StatCard({ label, value, color, suffix }: { label: string; value: number; color: string; suffix?: string }) {
  const colorMap: Record<string, string> = {
    emerald: 'text-emerald-400',
    blue: 'text-blue-400',
    amber: 'text-amber-400',
    red: 'text-red-400',
  };

  return (
    <div className="glass-panel rounded-2xl p-4">
      <p className="text-xs font-medium text-[var(--color-text-secondary)] uppercase tracking-wider">{label}</p>
      <p className={`text-2xl font-bold mt-1 ${colorMap[color] || 'text-[var(--color-text-primary)]'}`}>
        {value.toLocaleString()}{suffix || ''}
      </p>
    </div>
  );
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
