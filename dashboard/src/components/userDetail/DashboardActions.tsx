// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import type { AccountStatus } from '../../types';
import type { UseMutationResult } from '@tanstack/react-query';
import { checkUserStatus } from '../../api/client';

interface DashboardActionsProps {
 userId: number;
 isApproved?: boolean;
 isMultiBot: boolean;
 resetQuotaMutation: UseMutationResult<unknown, Error, void>;
 requireReapprovalMutation: UseMutationResult<unknown, Error, void>;
 onShowMessageModal: () => void;
 onShowReplaceTelegramIdModal: () => void;
 onShowCopyModal: () => void;
 onShowPermanentDeleteModal: () => void;
}

export default function DashboardActions({
 userId,
 isApproved,
 isMultiBot,
 resetQuotaMutation,
 requireReapprovalMutation,
 onShowMessageModal,
 onShowReplaceTelegramIdModal,
 onShowCopyModal,
 onShowPermanentDeleteModal,
}: DashboardActionsProps) {
 const [showReapprovalConfirm, setShowReapprovalConfirm] = useState(false);
 const [accountStatus, setAccountStatus] = useState<AccountStatus | null>(null);
 const [checkingStatus, setCheckingStatus] = useState(false);

 const handleCheckStatus = async () => {
 setCheckingStatus(true);
 try {
 const status = await checkUserStatus(userId);
 setAccountStatus(status);
 } catch {
 setAccountStatus({ status: 'unknown', message: 'Failed to check status' });
 } finally {
 setCheckingStatus(false);
 }
 };

 return (
 <div className="glass-panel rounded-xl p-5">
 <h2 className="text-[14px] font-semibold mb-4 text-white uppercase tracking-wide">Dashboard Actions</h2>
 <div className="space-y-2">
 {/* Send Message */}
 <button
 onClick={onShowMessageModal}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-emerald-500/10 hover:border-emerald-500/20 transition-all group"
 >
 <div className="w-7 h-7 bg-emerald-500/10 rounded-md flex items-center justify-center">
 <svg className="w-3.5 h-3.5 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
 </svg>
 </div>
 <span className="text-[13px] font-medium text-slate-300 group-hover:text-emerald-300 transition-colors">Send Message</span>
 </button>

 {/* Check Account Status */}
 <button
 onClick={handleCheckStatus}
 disabled={checkingStatus}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-indigo-500/10 hover:border-indigo-500/20 transition-all group"
 >
 <div className="w-7 h-7 bg-indigo-500/10 rounded-md flex items-center justify-center">
 {checkingStatus ? (
 <div className="animate-spin rounded-full h-3.5 w-3.5 border-b-2 border-indigo-400" />
 ) : (
 <svg className="w-3.5 h-3.5 text-indigo-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
 )}
 </div>
 <span className="text-[13px] font-medium text-slate-300 group-hover:text-indigo-300 transition-colors">
 {checkingStatus ? 'Checking...' : 'Check Account Status'}
 </span>
 </button>

 {/* Account Status Result */}
 {accountStatus && (
 <div className={`px-3 py-2.5 rounded-lg text-[12px] font-medium border ${
 accountStatus.status === 'active'
 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
 : accountStatus.status === 'blocked'
 ? 'bg-red-500/10 border-red-500/20 text-red-400'
 : accountStatus.status === 'deactivated'
 ? 'bg-white/[0.04] border-white/[0.08] text-slate-400'
 : 'bg-orange-500/10 border-orange-500/20 text-orange-400'
 }`}>
 {accountStatus.message}
 </div>
 )}

 {/* Reset Quota */}
 <button
 onClick={() => resetQuotaMutation.mutate()}
 disabled={resetQuotaMutation.isPending}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-violet-500/10 hover:border-violet-500/20 transition-all group"
 >
 <div className="w-7 h-7 bg-violet-500/10 rounded-md flex items-center justify-center">
 <svg className="w-3.5 h-3.5 text-violet-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
 </svg>
 </div>
 <span className="text-[13px] font-medium text-slate-300 group-hover:text-violet-300 transition-colors">
 {resetQuotaMutation.isPending ? 'Resetting...' : 'Reset Weekly Quota'}
 </span>
 </button>
 {resetQuotaMutation.isSuccess && (
 <p className="text-[11px] text-emerald-400 text-center">Quota reset successfully</p>
 )}

 {/* Replace Telegram ID */}
 <button
 onClick={onShowReplaceTelegramIdModal}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-amber-500/10 hover:border-amber-500/20 transition-all group"
 >
 <div className="w-7 h-7 bg-amber-500/10 rounded-md flex items-center justify-center">
 <svg className="w-3.5 h-3.5 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
 </svg>
 </div>
 <span className="text-[13px] font-medium text-slate-300 group-hover:text-amber-300 transition-colors">Replace Telegram ID</span>
 </button>

 {/* Copy to Bot */}
 {isMultiBot && (
 <button
 onClick={onShowCopyModal}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-blue-500/10 hover:border-blue-500/20 transition-all group"
 >
 <div className="w-7 h-7 bg-blue-500/10 rounded-md flex items-center justify-center">
 <svg className="w-3.5 h-3.5 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" />
 </svg>
 </div>
 <span className="text-[13px] font-medium text-slate-300 group-hover:text-blue-300 transition-colors">Copy to Bot</span>
 </button>
 )}

 {/* Require Reapproval */}
 {isApproved && (
 <>
 {!showReapprovalConfirm ? (
 <button
 onClick={() => setShowReapprovalConfirm(true)}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-orange-500/10 hover:border-orange-500/20 transition-all group"
 >
 <div className="w-7 h-7 bg-orange-500/10 rounded-md flex items-center justify-center">
 <svg className="w-3.5 h-3.5 text-orange-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
 </svg>
 </div>
 <span className="text-[13px] font-medium text-orange-400 group-hover:text-orange-300 transition-colors">Require Reapproval</span>
 </button>
 ) : (
 <div className="p-3 bg-orange-500/10 rounded-lg border border-orange-500/20">
 <p className="text-[12px] text-orange-300 mb-3">
 This will remove the user from the lobby. They will need to go through the approval process again.
 </p>
 <div className="flex gap-2">
 <button
 onClick={() => {
   requireReapprovalMutation.mutate(undefined, {
     onSuccess: () => setShowReapprovalConfirm(false),
   });
 }}
 disabled={requireReapprovalMutation.isPending}
 className="flex-1 px-3 py-1.5 bg-orange-500 text-white text-[12px] font-medium rounded-lg hover:bg-orange-600 disabled:opacity-50 transition-all"
 >
 {requireReapprovalMutation.isPending ? 'Processing...' : 'Confirm'}
 </button>
 <button
 onClick={() => setShowReapprovalConfirm(false)}
 className="flex-1 px-3 py-1.5 border border-white/[0.08] text-slate-400 text-[12px] font-medium rounded-lg hover:bg-white/[0.05] transition-all"
 >
 Cancel
 </button>
 </div>
 </div>
 )}
 {requireReapprovalMutation.isSuccess && !showReapprovalConfirm && (
 <p className="text-[11px] text-orange-400 text-center">User now requires reapproval</p>
 )}
 {requireReapprovalMutation.isError && (
 <p className="text-[11px] text-red-400 text-center">
 {(requireReapprovalMutation.error as any)?.response?.data?.error || 'Failed to set reapproval'}
 </p>
 )}
 </>
 )}

 {/* Danger Zone - Permanent Delete */}
 <div className="mt-4 pt-4 border-t border-red-500/10">
 <button
 onClick={onShowPermanentDeleteModal}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-red-500/5 border border-red-500/15 rounded-lg hover:bg-red-500/10 hover:border-red-500/30 transition-all group"
 >
 <div className="w-7 h-7 bg-red-500/10 rounded-md flex items-center justify-center">
 <svg className="w-3.5 h-3.5 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
 </svg>
 </div>
 <span className="text-[13px] font-medium text-red-400 group-hover:text-red-300 transition-colors">Permanently Delete</span>
 </button>
 </div>
 </div>
 </div>
 );
}
