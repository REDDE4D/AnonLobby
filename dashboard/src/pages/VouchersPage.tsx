// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
import { PageHeader } from '../components/ui';

type StatusFilter = 'all' | 'unused' | 'redeemed' | 'revoked' | 'expired';

const STATUS_COLORS: Record<string, string> = {
 unused: 'bg-emerald-500/15 text-emerald-400',
 redeemed: 'bg-blue-100 text-blue-700 bg-blue-500/15 text-blue-400',
 revoked: 'bg-red-100 text-red-700 bg-red-500/15 text-red-400',
 expired: 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] bg-white/10 text-slate-400',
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
 <PageHeader
 title="Vouchers"
 description="Manage archive vouchers and pricing settings"
 accentColor="var(--color-section-content)"
 actions={
 <button
 onClick={() => setShowGenerateModal(true)}
 className="px-4 py-2.5 bg-blue-500 text-white rounded-xl text-sm font-medium hover:bg-blue-600 transition-colors shadow-[var(--shadow-lg)] shadow-blue-500/25"
 >
 Generate Vouchers
 </button>
 }
 />

 {/* Stats Cards */}
 <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
 <StatCard label="Unused" value={stats.unused} color="emerald" />
 <StatCard label="Redeemed" value={stats.redeemed} color="blue" />
 <StatCard label="Revoked" value={stats.revoked} color="red" />
 <StatCard label="Expired" value={stats.expired} color="gray" />
 </div>

 {/* Archive Settings */}
 {archiveSettings && (
 <div className="glass-panel rounded-2xl">
 <div className="p-5 border-b border-white/[0.06]">
 <h2 className="text-base font-semibold text-[var(--color-text-primary)]">
 Archive Settings
 </h2>
 <p className="text-sm text-[var(--color-text-secondary)] mt-0.5">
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
 <h3 className="text-sm font-medium text-[var(--color-text-primary)] mb-3">
 Pricing Rates
 </h3>
 <div className="bg-white/[0.02] rounded-xl border border-white/[0.06] overflow-hidden">
 <table className="w-full text-sm">
 <thead>
 <tr className="border-b border-white/[0.06]">
 <th className="text-left py-2.5 px-4 text-[var(--color-text-secondary)] font-medium">Type</th>
 <th className="text-left py-2.5 px-4 text-[var(--color-text-secondary)] font-medium">Stars</th>
 <th className="text-left py-2.5 px-4 text-[var(--color-text-secondary)] font-medium">Per Files</th>
 <th className="text-left py-2.5 px-4 text-[var(--color-text-secondary)] font-medium">Rate</th>
 </tr>
 </thead>
 <tbody>
 {Object.entries(pricingRates).map(([type, rate]) => (
 <tr key={type} className="border-b border-[var(--color-border-default)] border-white/[0.03] last:border-0">
 <td className="py-2 px-4 text-[var(--color-text-primary)] font-medium">
 {MEDIA_TYPE_LABELS[type] || type}
 </td>
 <td className="py-2 px-4">
 <input
 type="number"
 min={1}
 max={100}
 value={rate.stars}
 onChange={(e) => handlePricingChange(type, 'stars', Math.max(1, parseInt(e.target.value) || 1))}
 className="w-16 px-2 py-1 bg-white/[0.04] border border-white/[0.06] rounded-lg text-sm text-[var(--color-text-primary)] text-center focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 />
 </td>
 <td className="py-2 px-4">
 <input
 type="number"
 min={1}
 max={1000}
 value={rate.perFiles}
 onChange={(e) => handlePricingChange(type, 'perFiles', Math.max(1, parseInt(e.target.value) || 1))}
 className="w-20 px-2 py-1 bg-white/[0.04] border border-white/[0.06] rounded-lg text-sm text-[var(--color-text-primary)] text-center focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 />
 </td>
 <td className="py-2 px-4 text-[var(--color-text-secondary)]">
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
 <div className="glass-panel rounded-2xl">
 {/* Filter Bar */}
 <div className="p-4 border-b border-white/[0.06] flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
 <div className="flex gap-1.5 flex-wrap">
 {(['all', 'unused', 'redeemed', 'revoked', 'expired'] as StatusFilter[]).map((status) => (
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
 {status !== 'all' && stats[status] !== undefined && (
 <span className="ml-1 opacity-75">({stats[status]})</span>
 )}
 </button>
 ))}
 </div>
 <p className="text-xs text-[var(--color-text-tertiary)]">
 {vouchersQuery.data?.total ?? 0} voucher{(vouchersQuery.data?.total ?? 0) !== 1 ? 's' : ''}
 </p>
 </div>

 {/* Table */}
 {vouchersQuery.isLoading ? (
 <div className="flex items-center justify-center h-48">
 <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500" />
 </div>
 ) : !vouchersQuery.data?.vouchers.length ? (
 <div className="flex flex-col items-center justify-center h-48 text-[var(--color-text-tertiary)]">
 <svg className="w-10 h-10 mb-2 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M21 11.25v8.25a1.5 1.5 0 01-1.5 1.5H5.25a1.5 1.5 0 01-1.5-1.5v-8.25M12 4.875A2.625 2.625 0 109.375 7.5H12m0-2.625V7.5m0-2.625A2.625 2.625 0 1114.625 7.5H12m0 0V21m-8.625-9.75h18c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125h-18c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
 </svg>
 <p className="text-sm">No vouchers found</p>
 </div>
 ) : (
 <div className="overflow-x-auto">
 <table className="w-full text-sm">
 <thead>
 <tr className="border-b border-white/[0.06]">
 <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium">Code</th>
 <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium">Status</th>
 <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium hidden md:table-cell">Creator</th>
 <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium hidden lg:table-cell">Created</th>
 <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium hidden lg:table-cell">Expires</th>
 <th className="text-left py-3 px-4 text-[var(--color-text-secondary)] font-medium hidden md:table-cell">Redeemed By</th>
 <th className="text-right py-3 px-4 text-[var(--color-text-secondary)] font-medium">Actions</th>
 </tr>
 </thead>
 <tbody>
 {vouchersQuery.data.vouchers.map((v) => (
 <tr
 key={v.id}
 className="border-b border-[var(--color-border-default)] border-white/[0.03] last:border-0 hover:bg-[var(--color-surface-secondary)]/50 transition-colors"
 >
 <td className="py-2.5 px-4">
 <span className="font-mono text-xs bg-[var(--color-surface-tertiary)] px-2 py-1 rounded-md text-[var(--color-text-primary)]">
 {v.code}
 </span>
 </td>
 <td className="py-2.5 px-4">
 <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium ${STATUS_COLORS[v.status]}`}>
 {v.status}
 </span>
 </td>
 <td className="py-2.5 px-4 text-[var(--color-text-secondary)] hidden md:table-cell">
 {v.creatorAlias || `User #${v.createdByUserId}`}
 </td>
 <td className="py-2.5 px-4 text-[var(--color-text-secondary)] hidden lg:table-cell">
 {formatDate(v.createdAt)}
 </td>
 <td className="py-2.5 px-4 text-[var(--color-text-secondary)] hidden lg:table-cell">
 {v.expiresAt ? formatDate(v.expiresAt) : 'Never'}
 </td>
 <td className="py-2.5 px-4 text-[var(--color-text-secondary)] hidden md:table-cell">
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
 className="px-2 py-1 text-xs bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] rounded-md hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Cancel
 </button>
 </div>
 ) : (
 <button
 onClick={() => setRevokeConfirm(v.id)}
 className="px-2 py-1 text-xs text-red-500 hover:bg-red-500/10 rounded-md transition-colors"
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
 emerald: 'text-emerald-400',
 blue: 'text-blue-400',
 red: 'text-red-400',
 gray: 'text-[var(--color-text-secondary)]',
 };

 return (
 <div className="glass-panel rounded-2xl p-4">
 <p className="text-xs font-medium text-[var(--color-text-secondary)] uppercase tracking-wider">{label}</p>
 <p className={`text-2xl font-bold mt-1 ${colorMap[color] || 'text-[var(--color-text-primary)]'}`}>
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
 <div className="flex-1 flex items-center justify-between bg-white/[0.02] rounded-xl px-4 py-3 border border-white/[0.06]">
 <div>
 <p className="text-sm font-medium text-[var(--color-text-primary)]">{label}</p>
 <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">{description}</p>
 </div>
 <button
 onClick={onToggle}
 disabled={loading}
 className={`relative w-11 h-6 rounded-full transition-colors duration-200 ${
 enabled ? 'bg-blue-500' : 'bg-[var(--color-surface-tertiary)]'
 } ${loading ? 'opacity-50' : ''}`}
 >
 <span
 className={`absolute top-0.5 left-0.5 w-5 h-5 bg-[var(--color-surface-primary)] rounded-full shadow-[var(--shadow-sm)] transition-transform duration-200 ${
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
