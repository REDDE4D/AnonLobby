import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getVouchers,
  getVoucherStats,
  generateVouchers,
  revokeVoucher,
  type VoucherStats,
} from '../api/voucherClient';
import { getSettings, updateSetting } from '../api/client';
import GenerateVoucherModal from '../components/vouchers/GenerateVoucherModal';

type StatusFilter = 'all' | 'unused' | 'redeemed' | 'revoked' | 'expired';

const STATUS_COLORS: Record<string, string> = {
  unused: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400',
  redeemed: 'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-400',
  revoked: 'bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-400',
  expired: 'bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-400',
};

const MEDIA_TYPE_LABELS: Record<string, string> = {
  photo: 'Photos',
  video: 'Videos',
  document: 'Documents',
  audio: 'Audio',
  voice: 'Voice',
  animation: 'GIFs',
  sticker: 'Stickers',
  video_note: 'Video Notes',
};

export default function VouchersPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [revokeConfirm, setRevokeConfirm] = useState<number | null>(null);
  const limit = 20;

  // Queries
  const statsQuery = useQuery({
    queryKey: ['voucher-stats'],
    queryFn: getVoucherStats,
  });

  const vouchersQuery = useQuery({
    queryKey: ['vouchers', statusFilter, page],
    queryFn: () =>
      getVouchers({
        status: statusFilter === 'all' ? undefined : statusFilter,
        page,
        limit,
      }),
  });

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: getSettings,
  });

  // Mutations
  const revokeMutation = useMutation({
    mutationFn: (id: number) => revokeVoucher(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vouchers'] });
      queryClient.invalidateQueries({ queryKey: ['voucher-stats'] });
      setRevokeConfirm(null);
    },
  });

  const updateSettingMutation = useMutation({
    mutationFn: ({ key, value }: { key: string; value: any }) =>
      updateSetting(key, value),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
  });

  // Extract archive settings
  const archiveSettings = useMemo(() => {
    if (!settingsQuery.data?.settings?.archive) return null;
    const settings = settingsQuery.data.settings.archive;
    const map: Record<string, { key: string; value: any }> = {};
    for (const s of settings) {
      map[s.key] = s;
    }
    return map;
  }, [settingsQuery.data]);

  const paymentsEnabled = archiveSettings?.archive_payments_enabled?.value === true ||
    archiveSettings?.archive_payments_enabled?.value === 'true';
  const vouchersEnabled = archiveSettings?.archive_vouchers_enabled?.value === true ||
    archiveSettings?.archive_vouchers_enabled?.value === 'true';

  const pricingRates: Record<string, { stars: number; perFiles: number }> = useMemo(() => {
    const raw = archiveSettings?.archive_pricing_rates?.value;
    if (raw && typeof raw === 'object') return raw;
    if (typeof raw === 'string') {
      try { return JSON.parse(raw); } catch { /* fallback */ }
    }
    return {
      photo: { stars: 1, perFiles: 10 },
      video: { stars: 1, perFiles: 5 },
      document: { stars: 1, perFiles: 10 },
      audio: { stars: 1, perFiles: 10 },
      voice: { stars: 1, perFiles: 20 },
      animation: { stars: 1, perFiles: 10 },
      sticker: { stars: 1, perFiles: 20 },
      video_note: { stars: 1, perFiles: 20 },
    };
  }, [archiveSettings]);

  const handleToggleSetting = (key: string, currentValue: boolean) => {
    updateSettingMutation.mutate({ key, value: !currentValue });
  };

  const handlePricingChange = (type: string, field: 'stars' | 'perFiles', value: number) => {
    const updated = { ...pricingRates, [type]: { ...pricingRates[type], [field]: value } };
    updateSettingMutation.mutate({ key: 'archive_pricing_rates', value: updated });
  };

  const handleGenerate = async (params: { count: number; expiresInDays?: number; notes?: string }) => {
    const result = await generateVouchers(params);
    queryClient.invalidateQueries({ queryKey: ['vouchers'] });
    queryClient.invalidateQueries({ queryKey: ['voucher-stats'] });
    return result.vouchers;
  };

  const stats: VoucherStats = statsQuery.data || { unused: 0, redeemed: 0, revoked: 0, expired: 0 };
  const totalPages = vouchersQuery.data ? Math.ceil(vouchersQuery.data.total / limit) : 1;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
            Vouchers
          </h1>
          <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">
            Manage archive vouchers and pricing settings
          </p>
        </div>
        <button
          onClick={() => setShowGenerateModal(true)}
          className="px-4 py-2.5 bg-blue-500 text-white rounded-xl text-sm font-medium hover:bg-blue-600 transition-colors shadow-lg shadow-blue-500/25"
        >
          Generate Vouchers
        </button>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Unused" value={stats.unused} color="emerald" />
        <StatCard label="Redeemed" value={stats.redeemed} color="blue" />
        <StatCard label="Revoked" value={stats.revoked} color="red" />
        <StatCard label="Expired" value={stats.expired} color="gray" />
      </div>

      {/* Archive Settings */}
      {archiveSettings && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm">
          <div className="p-5 border-b border-gray-100 dark:border-white/[0.06]">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">
              Archive Settings
            </h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
              Control archive payments and voucher system
            </p>
          </div>
          <div className="p-5 space-y-5">
            {/* Toggles */}
            <div className="flex flex-col sm:flex-row gap-4">
              <ToggleCard
                label="Archive Payments"
                description="Enable the star-based archive payment system"
                enabled={paymentsEnabled}
                onToggle={() => handleToggleSetting('archive_payments_enabled', paymentsEnabled)}
                loading={updateSettingMutation.isPending}
              />
              <ToggleCard
                label="Voucher Redemption"
                description="Allow users to redeem vouchers for free archive access"
                enabled={vouchersEnabled}
                onToggle={() => handleToggleSetting('archive_vouchers_enabled', vouchersEnabled)}
                loading={updateSettingMutation.isPending}
              />
            </div>

            {/* Pricing Table */}
            <div>
              <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">
                Pricing Rates
              </h3>
              <div className="bg-gray-50 dark:bg-white/[0.03] rounded-xl border border-gray-100 dark:border-white/[0.06] overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-100 dark:border-white/[0.06]">
                      <th className="text-left py-2.5 px-4 text-gray-500 dark:text-gray-400 font-medium">Type</th>
                      <th className="text-left py-2.5 px-4 text-gray-500 dark:text-gray-400 font-medium">Stars</th>
                      <th className="text-left py-2.5 px-4 text-gray-500 dark:text-gray-400 font-medium">Per Files</th>
                      <th className="text-left py-2.5 px-4 text-gray-500 dark:text-gray-400 font-medium">Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(pricingRates).map(([type, rate]) => (
                      <tr key={type} className="border-b border-gray-50 dark:border-white/[0.03] last:border-0">
                        <td className="py-2 px-4 text-gray-900 dark:text-white font-medium">
                          {MEDIA_TYPE_LABELS[type] || type}
                        </td>
                        <td className="py-2 px-4">
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={rate.stars}
                            onChange={(e) => handlePricingChange(type, 'stars', Math.max(1, parseInt(e.target.value) || 1))}
                            className="w-16 px-2 py-1 bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-lg text-sm text-gray-900 dark:text-white text-center focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                          />
                        </td>
                        <td className="py-2 px-4">
                          <input
                            type="number"
                            min={1}
                            max={1000}
                            value={rate.perFiles}
                            onChange={(e) => handlePricingChange(type, 'perFiles', Math.max(1, parseInt(e.target.value) || 1))}
                            className="w-20 px-2 py-1 bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-lg text-sm text-gray-900 dark:text-white text-center focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                          />
                        </td>
                        <td className="py-2 px-4 text-gray-500 dark:text-gray-400">
                          {rate.stars} star{rate.stars !== 1 ? 's' : ''} / {rate.perFiles} files
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Voucher List */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm">
        {/* Filter Bar */}
        <div className="p-4 border-b border-gray-100 dark:border-white/[0.06] flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
          <div className="flex gap-1.5 flex-wrap">
            {(['all', 'unused', 'redeemed', 'revoked', 'expired'] as StatusFilter[]).map((status) => (
              <button
                key={status}
                onClick={() => { setStatusFilter(status); setPage(1); }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  statusFilter === status
                    ? 'bg-blue-500 text-white shadow-sm'
                    : 'bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-white/10'
                }`}
              >
                {status.charAt(0).toUpperCase() + status.slice(1)}
                {status !== 'all' && stats[status] !== undefined && (
                  <span className="ml-1 opacity-75">({stats[status]})</span>
                )}
              </button>
            ))}
          </div>
          <p className="text-xs text-gray-400 dark:text-gray-500">
            {vouchersQuery.data?.total ?? 0} voucher{(vouchersQuery.data?.total ?? 0) !== 1 ? 's' : ''}
          </p>
        </div>

        {/* Table */}
        {vouchersQuery.isLoading ? (
          <div className="flex items-center justify-center h-48">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500" />
          </div>
        ) : !vouchersQuery.data?.vouchers.length ? (
          <div className="flex flex-col items-center justify-center h-48 text-gray-400 dark:text-gray-500">
            <svg className="w-10 h-10 mb-2 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 11.25v8.25a1.5 1.5 0 01-1.5 1.5H5.25a1.5 1.5 0 01-1.5-1.5v-8.25M12 4.875A2.625 2.625 0 109.375 7.5H12m0-2.625V7.5m0-2.625A2.625 2.625 0 1114.625 7.5H12m0 0V21m-8.625-9.75h18c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125h-18c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
            </svg>
            <p className="text-sm">No vouchers found</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100 dark:border-white/[0.06]">
                  <th className="text-left py-3 px-4 text-gray-500 dark:text-gray-400 font-medium">Code</th>
                  <th className="text-left py-3 px-4 text-gray-500 dark:text-gray-400 font-medium">Status</th>
                  <th className="text-left py-3 px-4 text-gray-500 dark:text-gray-400 font-medium hidden md:table-cell">Creator</th>
                  <th className="text-left py-3 px-4 text-gray-500 dark:text-gray-400 font-medium hidden lg:table-cell">Created</th>
                  <th className="text-left py-3 px-4 text-gray-500 dark:text-gray-400 font-medium hidden lg:table-cell">Expires</th>
                  <th className="text-left py-3 px-4 text-gray-500 dark:text-gray-400 font-medium hidden md:table-cell">Redeemed By</th>
                  <th className="text-right py-3 px-4 text-gray-500 dark:text-gray-400 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {vouchersQuery.data.vouchers.map((v) => (
                  <tr
                    key={v.id}
                    className="border-b border-gray-50 dark:border-white/[0.03] last:border-0 hover:bg-gray-50/50 dark:hover:bg-white/[0.02] transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <span className="font-mono text-xs bg-gray-100 dark:bg-white/5 px-2 py-1 rounded-md text-gray-900 dark:text-white">
                        {v.code}
                      </span>
                    </td>
                    <td className="py-2.5 px-4">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium ${STATUS_COLORS[v.status]}`}>
                        {v.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-gray-600 dark:text-gray-400 hidden md:table-cell">
                      {v.creatorAlias || `User #${v.createdByUserId}`}
                    </td>
                    <td className="py-2.5 px-4 text-gray-500 dark:text-gray-400 hidden lg:table-cell">
                      {formatDate(v.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 text-gray-500 dark:text-gray-400 hidden lg:table-cell">
                      {v.expiresAt ? formatDate(v.expiresAt) : 'Never'}
                    </td>
                    <td className="py-2.5 px-4 text-gray-600 dark:text-gray-400 hidden md:table-cell">
                      {v.redeemerAlias || (v.redeemedByUserId ? `User #${v.redeemedByUserId}` : '—')}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {v.status === 'unused' && (
                        revokeConfirm === v.id ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => revokeMutation.mutate(v.id)}
                              disabled={revokeMutation.isPending}
                              className="px-2 py-1 text-xs bg-red-500 text-white rounded-md hover:bg-red-600 transition-colors disabled:opacity-50"
                            >
                              Confirm
                            </button>
                            <button
                              onClick={() => setRevokeConfirm(null)}
                              className="px-2 py-1 text-xs bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-400 rounded-md hover:bg-gray-200 dark:hover:bg-white/15 transition-colors"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setRevokeConfirm(v.id)}
                            className="px-2 py-1 text-xs text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-md transition-colors"
                          >
                            Revoke
                          </button>
                        )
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
          <div className="p-4 border-t border-gray-100 dark:border-white/[0.06] flex items-center justify-between">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="px-3 py-1.5 text-sm bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 rounded-lg hover:bg-gray-200 dark:hover:bg-white/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Previous
            </button>
            <span className="text-sm text-gray-500 dark:text-gray-400">
              Page {page} of {totalPages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              className="px-3 py-1.5 text-sm bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 rounded-lg hover:bg-gray-200 dark:hover:bg-white/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        )}
      </div>

      {/* Generate Modal */}
      {showGenerateModal && (
        <GenerateVoucherModal
          onClose={() => setShowGenerateModal(false)}
          onGenerate={handleGenerate}
        />
      )}
    </div>
  );
}

// ============================================================
// Sub-components
// ============================================================

function StatCard({ label, value, color }: { label: string; value: number; color: string }) {
  const colorMap: Record<string, string> = {
    emerald: 'text-emerald-600 dark:text-emerald-400',
    blue: 'text-blue-600 dark:text-blue-400',
    red: 'text-red-600 dark:text-red-400',
    gray: 'text-gray-600 dark:text-gray-400',
  };

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-4">
      <p className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">{label}</p>
      <p className={`text-2xl font-bold mt-1 ${colorMap[color] || 'text-gray-900 dark:text-white'}`}>
        {value.toLocaleString()}
      </p>
    </div>
  );
}

function ToggleCard({
  label,
  description,
  enabled,
  onToggle,
  loading,
}: {
  label: string;
  description: string;
  enabled: boolean;
  onToggle: () => void;
  loading: boolean;
}) {
  return (
    <div className="flex-1 flex items-center justify-between bg-gray-50 dark:bg-white/[0.03] rounded-xl px-4 py-3 border border-gray-100 dark:border-white/[0.06]">
      <div>
        <p className="text-sm font-medium text-gray-900 dark:text-white">{label}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{description}</p>
      </div>
      <button
        onClick={onToggle}
        disabled={loading}
        className={`relative w-11 h-6 rounded-full transition-colors duration-200 ${
          enabled ? 'bg-blue-500' : 'bg-gray-300 dark:bg-white/20'
        } ${loading ? 'opacity-50' : ''}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow-sm transition-transform duration-200 ${
            enabled ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
