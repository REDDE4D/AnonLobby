// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { XMarkIcon, ShieldCheckIcon, ExclamationTriangleIcon, NoSymbolIcon } from './icons';

// --- Reject Modal ---

interface RejectModalProps {
 showRejectModal: number;
 rejectReason: string;
 setRejectReason: (value: string) => void;
 selectedReasonId: number | null;
 setSelectedReasonId: (value: number | null) => void;
 rejectionReasonsLoading: boolean;
 rejectionReasonsData: { reasons: Array<{ id: number; text: string }> } | undefined;
 onClose: () => void;
 onRejectNoReason: () => void;
 onRejectWithReason: () => void;
 isPending: boolean;
}

export function RejectModal({
 rejectReason,
 setRejectReason,
 selectedReasonId,
 setSelectedReasonId,
 rejectionReasonsLoading,
 rejectionReasonsData,
 onClose,
 onRejectNoReason,
 onRejectWithReason,
 isPending,
}: RejectModalProps) {
 return (
 <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-[var(--shadow-xl)] max-w-md w-full mx-4 p-4 md:p-6">
 <div className="flex items-center gap-3 mb-5">
 <div className="w-10 h-10 rounded-full bg-red-500/15 flex items-center justify-center text-red-400">
 <XMarkIcon />
 </div>
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
 Reject User
 </h3>
 </div>
 <div className="space-y-4">
 {/* Preset Rejection Reasons */}
 {rejectionReasonsLoading ? (
 <div className="flex items-center justify-center py-4">
 <div className="animate-spin rounded-full h-6 w-6 border-2 border-blue-600 border-t-transparent"></div>
 </div>
 ) : (rejectionReasonsData?.reasons?.length ?? 0) > 0 ? (
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 Select a reason
 </label>
 <div className="flex flex-wrap gap-2">
 {rejectionReasonsData?.reasons.map((reason) => (
 <button
 key={reason.id}
 onClick={() => {
 setSelectedReasonId(reason.id);
 setRejectReason(''); // Clear custom reason when preset is selected
 }}
 className={`px-3 py-2 text-[13px] font-medium rounded-xl border transition-colors ${
 selectedReasonId === reason.id
 ? 'bg-red-500/15 border-red-300 text-red-400'
 : 'bg-[var(--color-surface-secondary)] border-[var(--color-border-default)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-tertiary)]'
 }`}
 >
 {reason.text}
 </button>
 ))}
 </div>
 </div>
 ) : null}

 {/* Custom Reason */}
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 {(rejectionReasonsData?.reasons?.length ?? 0) > 0 ? 'Or enter custom reason' : 'Reason (optional)'}
 </label>
 <textarea
 value={rejectReason}
 onChange={(e) => {
 setRejectReason(e.target.value);
 if (e.target.value) {
 setSelectedReasonId(null); // Clear preset selection when custom text is entered
 }
 }}
 className="w-full px-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] placeholder-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
 rows={3}
 placeholder="Provide a custom reason for rejection..."
 />
 </div>

 <div className="flex gap-3 justify-end pt-2">
 <button
 onClick={onClose}
 className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={onRejectNoReason}
 disabled={isPending}
 className="px-4 py-2.5 text-[14px] font-medium bg-[var(--color-surface-tertiary)] text-[var(--color-text-primary)] rounded-xl hover:bg-[var(--color-border-strong)] disabled:opacity-50 transition-colors"
 >
 No Reason
 </button>
 <button
 onClick={onRejectWithReason}
 disabled={isPending || (!selectedReasonId && !rejectReason)}
 className="px-4 py-2.5 text-[14px] font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors"
 >
 Reject User
 </button>
 </div>
 </div>
 </div>
 </div>
 );
}

// --- Resolve Modal ---

interface ResolveModalProps {
 resolution: string;
 setResolution: (value: string) => void;
 onClose: () => void;
 onResolve: () => void;
 isPending: boolean;
}

export function ResolveModal({
 resolution,
 setResolution,
 onClose,
 onResolve,
 isPending,
}: ResolveModalProps) {
 return (
 <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-[var(--shadow-xl)] max-w-md w-full mx-4 p-4 md:p-6">
 <div className="flex items-center gap-3 mb-5">
 <div className="w-10 h-10 rounded-full bg-green-500/15 flex items-center justify-center text-green-400">
 <ShieldCheckIcon />
 </div>
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
 Resolve Flag
 </h3>
 </div>
 <div className="space-y-4">
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 Resolution note
 </label>
 <textarea
 value={resolution}
 onChange={(e) => setResolution(e.target.value)}
 className="w-full px-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] placeholder-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
 rows={3}
 placeholder="Describe how the issue was resolved..."
 />
 </div>
 <div className="flex gap-3 justify-end pt-2">
 <button
 onClick={onClose}
 className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={onResolve}
 disabled={isPending}
 className="px-4 py-2.5 text-[14px] font-medium bg-green-600 text-white rounded-xl hover:bg-green-700 disabled:opacity-50 transition-colors"
 >
 Resolve Flag
 </button>
 </div>
 </div>
 </div>
 </div>
 );
}

// --- Warn Modal ---

interface WarnModalProps {
 warnReason: string;
 setWarnReason: (value: string) => void;
 rejectionReasonsLoading?: boolean;
 rejectionReasonsData?: { reasons: Array<{ id: number; text: string }> };
 onClose: () => void;
 onWarn: () => void;
 isPending: boolean;
}

export function WarnModal({
 warnReason,
 setWarnReason,
 rejectionReasonsLoading,
 rejectionReasonsData,
 onClose,
 onWarn,
 isPending,
}: WarnModalProps) {
 const reasons = rejectionReasonsData?.reasons ?? [];
 return (
 <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-[var(--shadow-xl)] max-w-md w-full mx-4 p-4 md:p-6">
 <div className="flex items-center gap-3 mb-5">
 <div className="w-10 h-10 rounded-full bg-orange-500/15 flex items-center justify-center text-orange-400">
 <ExclamationTriangleIcon />
 </div>
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
 Issue Warning
 </h3>
 </div>
 <div className="space-y-4">
 <p className="text-[14px] text-[var(--color-text-secondary)]">
 This will issue a warning to the flagged user. After 3 warnings, the user will be automatically banned.
 </p>
 {/* Preset Reasons */}
 {rejectionReasonsLoading ? (
 <div className="flex items-center justify-center py-3">
 <div className="animate-spin rounded-full h-5 w-5 border-2 border-orange-600 border-t-transparent"></div>
 </div>
 ) : reasons.length > 0 ? (
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 Quick select
 </label>
 <div className="flex flex-wrap gap-2">
 {reasons.map((reason) => (
 <button
 key={reason.id}
 onClick={() => setWarnReason(reason.text)}
 className={`px-3 py-2 text-[13px] font-medium rounded-xl border transition-colors ${
 warnReason === reason.text
 ? 'bg-orange-500/15 border-orange-300 text-orange-400'
 : 'bg-[var(--color-surface-secondary)] border-[var(--color-border-default)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-tertiary)]'
 }`}
 >
 {reason.text}
 </button>
 ))}
 </div>
 </div>
 ) : null}
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 {reasons.length > 0 ? 'Or enter custom reason' : 'Warning reason'}
 </label>
 <textarea
 value={warnReason}
 onChange={(e) => setWarnReason(e.target.value)}
 className="w-full px-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] placeholder-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-orange-500/40"
 rows={3}
 placeholder="Content flagged as inappropriate"
 />
 </div>
 <div className="flex gap-3 justify-end pt-2">
 <button
 onClick={onClose}
 className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={onWarn}
 disabled={isPending}
 className="px-4 py-2.5 text-[14px] font-medium bg-orange-600 text-white rounded-xl hover:bg-orange-700 disabled:opacity-50 transition-colors"
 >
 Issue Warning
 </button>
 </div>
 </div>
 </div>
 </div>
 );
}

// --- Ban Modal (from flag) ---

interface BanModalProps {
 banReason: string;
 setBanReason: (value: string) => void;
 rejectionReasonsLoading?: boolean;
 rejectionReasonsData?: { reasons: Array<{ id: number; text: string }> };
 onClose: () => void;
 onBan: () => void;
 isPending: boolean;
}

export function BanModal({
 banReason,
 setBanReason,
 rejectionReasonsLoading,
 rejectionReasonsData,
 onClose,
 onBan,
 isPending,
}: BanModalProps) {
 const reasons = rejectionReasonsData?.reasons ?? [];
 return (
 <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-[var(--shadow-xl)] max-w-md w-full mx-4 p-4 md:p-6">
 <div className="flex items-center gap-3 mb-5">
 <div className="w-10 h-10 rounded-full bg-red-500/15 flex items-center justify-center text-red-400">
 <NoSymbolIcon />
 </div>
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
 Ban User
 </h3>
 </div>
 <div className="space-y-4">
 <p className="text-[14px] text-[var(--color-text-secondary)]">
 This will permanently ban the flagged user from the lobby. This action cannot be easily undone.
 </p>
 {/* Preset Reasons */}
 {rejectionReasonsLoading ? (
 <div className="flex items-center justify-center py-3">
 <div className="animate-spin rounded-full h-5 w-5 border-2 border-red-600 border-t-transparent"></div>
 </div>
 ) : reasons.length > 0 ? (
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 Quick select
 </label>
 <div className="flex flex-wrap gap-2">
 {reasons.map((reason) => (
 <button
 key={reason.id}
 onClick={() => setBanReason(reason.text)}
 className={`px-3 py-2 text-[13px] font-medium rounded-xl border transition-colors ${
 banReason === reason.text
 ? 'bg-red-500/15 border-red-300 text-red-400'
 : 'bg-[var(--color-surface-secondary)] border-[var(--color-border-default)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-tertiary)]'
 }`}
 >
 {reason.text}
 </button>
 ))}
 </div>
 </div>
 ) : null}
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 {reasons.length > 0 ? 'Or enter custom reason' : 'Ban reason'}
 </label>
 <textarea
 value={banReason}
 onChange={(e) => setBanReason(e.target.value)}
 className="w-full px-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] placeholder-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-red-500/40"
 rows={3}
 placeholder="Content flagged as inappropriate - banned"
 />
 </div>
 <div className="flex gap-3 justify-end pt-2">
 <button
 onClick={onClose}
 className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={onBan}
 disabled={isPending}
 className="px-4 py-2.5 text-[14px] font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors"
 >
 Ban User
 </button>
 </div>
 </div>
 </div>
 </div>
 );
}

// --- Block Approval Modal ---

interface BlockApprovalModalProps {
 blockReason: string;
 setBlockReason: (value: string) => void;
 onClose: () => void;
 onBlock: () => void;
 isPending: boolean;
}

export function BlockApprovalModal({
 blockReason,
 setBlockReason,
 onClose,
 onBlock,
 isPending,
}: BlockApprovalModalProps) {
 return (
 <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-[var(--shadow-xl)] max-w-md w-full mx-4 p-4 md:p-6">
 <div className="flex items-center gap-3 mb-5">
 <div className="w-10 h-10 rounded-full bg-red-500/15 flex items-center justify-center text-red-400">
 <NoSymbolIcon />
 </div>
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
 Block User
 </h3>
 </div>
 <div className="space-y-4">
 <p className="text-[14px] text-[var(--color-text-secondary)]">
 This will reject the application and permanently ban the user. This action cannot be easily undone.
 </p>
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 Block reason <span className="text-red-500">*</span>
 </label>
 <textarea
 value={blockReason}
 onChange={(e) => setBlockReason(e.target.value)}
 className="w-full px-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] placeholder-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-red-500/40"
 rows={3}
 placeholder="Reason for blocking this user..."
 />
 </div>
 <div className="flex gap-3 justify-end pt-2">
 <button
 onClick={onClose}
 className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={onBlock}
 disabled={isPending || !blockReason.trim()}
 className="px-4 py-2.5 text-[14px] font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors"
 >
 Block User
 </button>
 </div>
 </div>
 </div>
 </div>
 );
}

// --- Quick Ban Modal ---

interface QuickBanModalProps {
 identifier: string;
 setIdentifier: (value: string) => void;
 reason: string;
 setReason: (value: string) => void;
 duration: string;
 setDuration: (value: string) => void;
 error: string;
 success: string;
 onClose: () => void;
 onBan: () => void;
 isPending: boolean;
}

export function QuickBanModal({
 identifier,
 setIdentifier,
 reason,
 setReason,
 duration,
 setDuration,
 error,
 success,
 onClose,
 onBan,
 isPending,
}: QuickBanModalProps) {
 return (
 <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-[var(--shadow-xl)] max-w-md w-full mx-4 p-4 md:p-6">
 <div className="flex items-center gap-3 mb-5">
 <div className="w-10 h-10 rounded-full bg-red-500/15 flex items-center justify-center text-red-400">
 <NoSymbolIcon />
 </div>
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
 Ban User
 </h3>
 </div>
 <div className="space-y-4">
 <p className="text-[14px] text-[var(--color-text-secondary)]">
 Ban an existing user by alias, @username, or Telegram ID.
 </p>
 {error && (
 <div className="px-4 py-3 bg-red-500/10 border border-red-200 border-red-500/20 rounded-xl text-[14px] text-red-400">
 {error}
 </div>
 )}
 {success && (
 <div className="px-4 py-3 bg-green-500/10 border border-green-500/20 rounded-xl text-[14px] text-green-400">
 {success}
 </div>
 )}
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 User identifier
 </label>
 <input
 type="text"
 value={identifier}
 onChange={(e) => setIdentifier(e.target.value)}
 className="w-full px-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] placeholder-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-red-500/40"
 placeholder="alias, @username, or Telegram ID"
 />
 </div>
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 Reason
 </label>
 <textarea
 value={reason}
 onChange={(e) => setReason(e.target.value)}
 className="w-full px-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] placeholder-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-red-500/40"
 rows={2}
 placeholder="Ban reason"
 />
 </div>
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 Duration (hours, 0 or empty = permanent)
 </label>
 <input
 type="number"
 value={duration}
 onChange={(e) => setDuration(e.target.value)}
 className="w-full px-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] placeholder-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-red-500/40"
 placeholder="0"
 min="0"
 />
 </div>
 <div className="flex gap-3 justify-end pt-2">
 <button
 onClick={onClose}
 className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Close
 </button>
 <button
 onClick={onBan}
 disabled={isPending}
 className="px-4 py-2.5 text-[14px] font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors"
 >
 {isPending ? 'Banning...' : 'Ban User'}
 </button>
 </div>
 </div>
 </div>
 </div>
 );
}

// --- Preban Modal ---

interface PrebanModalProps {
 telegramId: string;
 setTelegramId: (value: string) => void;
 reason: string;
 setReason: (value: string) => void;
 error: string;
 success: string;
 onClose: () => void;
 onPreban: () => void;
 isPending: boolean;
}

export function PrebanModal({
 telegramId,
 setTelegramId,
 reason,
 setReason,
 error,
 success,
 onClose,
 onPreban,
 isPending,
}: PrebanModalProps) {
 return (
 <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-[var(--shadow-xl)] max-w-md w-full mx-4 p-4 md:p-6">
 <div className="flex items-center gap-3 mb-5">
 <div className="w-10 h-10 rounded-full bg-amber-500/15 flex items-center justify-center text-amber-400">
 <ShieldCheckIcon />
 </div>
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
 Preban User
 </h3>
 </div>
 <div className="space-y-4">
 <p className="text-[14px] text-[var(--color-text-secondary)]">
 Preemptively ban a Telegram ID before they join the lobby. The ban will be enforced when they try to start the bot.
 </p>
 {error && (
 <div className="px-4 py-3 bg-red-500/10 border border-red-200 border-red-500/20 rounded-xl text-[14px] text-red-400">
 {error}
 </div>
 )}
 {success && (
 <div className="px-4 py-3 bg-green-500/10 border border-green-500/20 rounded-xl text-[14px] text-green-400">
 {success}
 </div>
 )}
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 Telegram ID
 </label>
 <input
 type="number"
 value={telegramId}
 onChange={(e) => setTelegramId(e.target.value)}
 className="w-full px-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] placeholder-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-amber-500/40"
 placeholder="123456789"
 />
 </div>
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 Reason
 </label>
 <textarea
 value={reason}
 onChange={(e) => setReason(e.target.value)}
 className="w-full px-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] placeholder-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-amber-500/40"
 rows={2}
 placeholder="Preemptive ban reason"
 />
 </div>
 <div className="flex gap-3 justify-end pt-2">
 <button
 onClick={onClose}
 className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Close
 </button>
 <button
 onClick={onPreban}
 disabled={isPending}
 className="px-4 py-2.5 text-[14px] font-medium bg-amber-600 text-white rounded-xl hover:bg-amber-700 disabled:opacity-50 transition-colors"
 >
 {isPending ? 'Prebanning...' : 'Preban User'}
 </button>
 </div>
 </div>
 </div>
 </div>
 );
}
