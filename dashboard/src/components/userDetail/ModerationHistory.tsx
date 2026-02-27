import type { ModerationAction } from '../../types';
import type { UseMutationResult } from '@tanstack/react-query';

interface ModerationHistoryProps {
  history: ModerationAction[] | undefined;
  removeWarningMutation: UseMutationResult<unknown, Error, { warningId: number }>;
  clearWarningsMutation: UseMutationResult<unknown, Error, void>;
}

export default function ModerationHistory({
  history,
  removeWarningMutation,
  clearWarningsMutation,
}: ModerationHistoryProps) {
  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-[17px] font-semibold text-gray-900 dark:text-white">Moderation History</h2>
        {history?.some((a) => a.type === 'warning') && (
          <button
            onClick={() => {
              if (confirm('Are you sure you want to clear all warnings for this user?')) {
                clearWarningsMutation.mutate();
              }
            }}
            disabled={clearWarningsMutation.isPending}
            className="px-3 py-1.5 text-[12px] font-medium text-orange-600 dark:text-orange-400 bg-orange-500/10 hover:bg-orange-500/20 rounded-lg transition-colors disabled:opacity-50"
          >
            {clearWarningsMutation.isPending ? 'Clearing...' : 'Clear All Warnings'}
          </button>
        )}
      </div>
      {!history?.length ? (
        <p className="text-[15px] text-gray-500 dark:text-gray-400">No moderation history</p>
      ) : (
        <div className="space-y-3">
          {history.map((action, index) => (
            <div
              key={`${action.type}-${action.id}-${index}`}
              className="flex items-start gap-4 p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl"
            >
              <span
                className={`px-2.5 py-1 text-[12px] font-medium rounded-lg ${
                  action.type === 'ban'
                    ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                    : action.type === 'warning'
                    ? 'bg-orange-500/10 text-orange-600 dark:text-orange-400'
                    : action.type === 'kick'
                    ? 'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400'
                    : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                }`}
              >
                {action.type}
              </span>
              <div className="flex-1">
                <p className="text-[15px] text-gray-900 dark:text-white">{action.reason}</p>
                <p className="text-[13px] text-gray-500 dark:text-gray-400 mt-1">
                  {new Date(action.createdAt).toLocaleString()}
                </p>
              </div>
              {action.type === 'warning' && (
                <button
                  onClick={() => {
                    if (confirm('Remove this warning?')) {
                      removeWarningMutation.mutate({ warningId: action.id });
                    }
                  }}
                  disabled={removeWarningMutation.isPending}
                  className="shrink-0 p-1.5 text-gray-400 hover:text-red-500 dark:text-gray-500 dark:hover:text-red-400 rounded-lg hover:bg-red-500/10 transition-colors disabled:opacity-50"
                  title="Remove warning"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                  </svg>
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
