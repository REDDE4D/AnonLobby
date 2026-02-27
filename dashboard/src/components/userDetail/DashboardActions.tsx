import { useState } from 'react';
import type { AccountStatus } from '../../types';
import type { UseMutationResult } from '@tanstack/react-query';
import { checkUserStatus } from '../../api/client';

interface DashboardActionsProps {
  userId: number;
  resetQuotaMutation: UseMutationResult<unknown, Error, void>;
  onShowMessageModal: () => void;
}

export default function DashboardActions({
  userId,
  resetQuotaMutation,
  onShowMessageModal,
}: DashboardActionsProps) {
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
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Dashboard Actions</h2>
      <div className="space-y-3">
        {/* Send Message */}
        <button
          onClick={onShowMessageModal}
          className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
        >
          <div className="w-8 h-8 bg-green-500/10 rounded-lg flex items-center justify-center">
            <svg className="w-4 h-4 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
            </svg>
          </div>
          <span className="text-[15px] font-medium text-gray-900 dark:text-white">Send Message</span>
        </button>

        {/* Check Account Status */}
        <button
          onClick={handleCheckStatus}
          disabled={checkingStatus}
          className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
        >
          <div className="w-8 h-8 bg-indigo-500/10 rounded-lg flex items-center justify-center">
            {checkingStatus ? (
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-indigo-600" />
            ) : (
              <svg className="w-4 h-4 text-indigo-600 dark:text-indigo-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            )}
          </div>
          <span className="text-[15px] font-medium text-gray-900 dark:text-white">
            {checkingStatus ? 'Checking...' : 'Check Account Status'}
          </span>
        </button>

        {/* Account Status Result */}
        {accountStatus && (
          <div className={`p-3 rounded-xl text-[13px] font-medium ${
            accountStatus.status === 'active'
              ? 'bg-green-50 dark:bg-green-500/10 text-green-700 dark:text-green-400'
              : accountStatus.status === 'blocked'
              ? 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400'
              : accountStatus.status === 'deactivated'
              ? 'bg-gray-100 dark:bg-white/[0.08] text-gray-600 dark:text-gray-400'
              : 'bg-yellow-50 dark:bg-yellow-500/10 text-yellow-700 dark:text-yellow-400'
          }`}>
            {accountStatus.message}
          </div>
        )}

        {/* Reset Quota */}
        <button
          onClick={() => resetQuotaMutation.mutate()}
          disabled={resetQuotaMutation.isPending}
          className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
        >
          <div className="w-8 h-8 bg-purple-500/10 rounded-lg flex items-center justify-center">
            <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </div>
          <span className="text-[15px] font-medium text-gray-900 dark:text-white">
            {resetQuotaMutation.isPending ? 'Resetting...' : 'Reset Weekly Quota'}
          </span>
        </button>
        {resetQuotaMutation.isSuccess && (
          <p className="text-[12px] text-green-600 dark:text-green-400 text-center">Quota reset successfully</p>
        )}
      </div>
    </div>
  );
}
