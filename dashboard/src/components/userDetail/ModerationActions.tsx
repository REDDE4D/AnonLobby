import type { User } from '../../types';
import type { UseMutationResult } from '@tanstack/react-query';

interface ModerationActionsProps {
  user: User;
  unbanMutation: UseMutationResult<unknown, Error, void>;
  unmuteMutation: UseMutationResult<unknown, Error, void>;
  onShowWarnModal: () => void;
  onShowMuteModal: () => void;
  onShowBanModal: () => void;
}

export default function ModerationActions({
  user,
  unbanMutation,
  unmuteMutation,
  onShowWarnModal,
  onShowMuteModal,
  onShowBanModal,
}: ModerationActionsProps) {
  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Actions</h2>
      <div className="space-y-3">
        {user.isBanned ? (
          <button
            onClick={() => unbanMutation.mutate()}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-green-500 text-white rounded-xl hover:bg-green-600 transition-colors text-[15px] font-medium"
            disabled={unbanMutation.isPending}
          >
            <div className="w-8 h-8 bg-green-500/10 rounded-lg flex items-center justify-center">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            Unban User
          </button>
        ) : (
          <>
            <button
              onClick={onShowWarnModal}
              className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
            >
              <div className="w-8 h-8 bg-orange-500/10 rounded-lg flex items-center justify-center">
                <svg className="w-4 h-4 text-orange-600 dark:text-orange-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <span className="text-[15px] font-medium text-gray-900 dark:text-white">Warn</span>
            </button>
            {user.activeMute ? (
              <button
                onClick={() => unmuteMutation.mutate()}
                className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
                disabled={unmuteMutation.isPending}
              >
                <div className="w-8 h-8 bg-blue-500/10 rounded-lg flex items-center justify-center">
                  <svg className="w-4 h-4 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                  </svg>
                </div>
                <span className="text-[15px] font-medium text-gray-900 dark:text-white">Unmute</span>
              </button>
            ) : (
              <button
                onClick={onShowMuteModal}
                className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
              >
                <div className="w-8 h-8 bg-blue-500/10 rounded-lg flex items-center justify-center">
                  <svg className="w-4 h-4 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
                  </svg>
                </div>
                <span className="text-[15px] font-medium text-gray-900 dark:text-white">Mute</span>
              </button>
            )}
            <button
              onClick={onShowBanModal}
              className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl hover:bg-gray-100 dark:hover:bg-white/[0.08] transition-colors"
            >
              <div className="w-8 h-8 bg-red-500/10 rounded-lg flex items-center justify-center">
                <svg className="w-4 h-4 text-red-600 dark:text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
                </svg>
              </div>
              <span className="text-[15px] font-medium text-gray-900 dark:text-white">Ban</span>
            </button>
          </>
        )}
      </div>
      {user.activeMute && (
        <div className="mt-5 p-4 bg-blue-500/10 rounded-xl">
          <p className="text-[14px] text-blue-600 dark:text-blue-400 font-medium">
            Muted until: {new Date(user.activeMute.mutedUntil).toLocaleString()}
          </p>
          <p className="text-[13px] text-blue-500 dark:text-blue-400/80 mt-1">{user.activeMute.reason}</p>
        </div>
      )}
    </div>
  );
}
