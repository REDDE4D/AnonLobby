/**
 * Admin Group Validation Card
 * Displays bot admin status, permissions, and forum topic detection results
 */

import type { AdminGroupValidationResult } from '../../types/telegram';
import { TOPIC_CONFIG } from '../../config/forumTopics';

interface AdminGroupValidationCardProps {
  validation: AdminGroupValidationResult;
  onCreateTopics?: () => void;
  className?: string;
}

export function AdminGroupValidationCard({
  validation,
  onCreateTopics,
  className = '',
}: AdminGroupValidationCardProps) {
  if (!validation.valid) {
    return (
      <div
        className={`bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-2xl p-4 ${className}`}
      >
        <div className="flex items-start gap-3">
          <div className="flex-shrink-0 w-5 h-5 rounded-full bg-red-500 flex items-center justify-center text-white text-xs font-bold">
            ✕
          </div>
          <div className="flex-1">
            <h3 className="text-[14px] font-semibold text-red-700 dark:text-red-400 mb-1">
              Validation Failed
            </h3>
            <p className="text-[13px] text-red-600 dark:text-red-400 mb-3">{validation.error}</p>

            {/* Troubleshooting steps */}
            <div className="bg-white/50 dark:bg-black/20 rounded-lg p-3 text-[13px] text-red-700 dark:text-red-300">
              <p className="font-medium mb-2">Troubleshooting:</p>
              <ul className="space-y-1 ml-4 list-disc">
                {validation.error?.includes('not a member') && (
                  <li>Add the bot to the admin group</li>
                )}
                {validation.error?.includes('administrator') && (
                  <li>Promote the bot to administrator in group settings</li>
                )}
                {validation.error?.includes('can_delete_messages') && (
                  <li>Enable "Delete Messages" permission for the bot</li>
                )}
                {validation.error?.includes('can_manage_topics') && (
                  <li>Enable "Manage Topics" permission for the bot (required for forum groups)</li>
                )}
              </ul>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Check if any topics are missing
  const missingTopics =
    validation.existingTopics &&
    Object.entries(validation.existingTopics)
      .filter(([_, result]) => !result.found)
      .map(([key]) => key);

  const hasMissingTopics = missingTopics && missingTopics.length > 0;

  return (
    <div
      className={`bg-white dark:bg-[#1c1c1e] border border-black/[0.04] dark:border-white/[0.08] rounded-2xl p-4 ${className}`}
    >
      {/* Success header */}
      <div className="flex items-start gap-3 mb-4">
        <div className="flex-shrink-0 w-5 h-5 rounded-full bg-green-500 flex items-center justify-center text-white text-xs font-bold">
          ✓
        </div>
        <div className="flex-1">
          <h3 className="text-[14px] font-semibold text-gray-900 dark:text-white">
            {validation.chatTitle || 'Admin Group'}
          </h3>
          <p className="text-[13px] text-gray-600 dark:text-gray-400">
            Bot has admin access with required permissions
          </p>
        </div>
      </div>

      {/* Bot permissions */}
      <div className="grid grid-cols-2 gap-2 mb-4">
        <div className="flex items-center gap-2 text-[13px]">
          <span className="text-green-600 dark:text-green-400">✓</span>
          <span className="text-gray-700 dark:text-gray-300">Admin Status</span>
        </div>
        <div className="flex items-center gap-2 text-[13px]">
          <span className="text-green-600 dark:text-green-400">✓</span>
          <span className="text-gray-700 dark:text-gray-300">Delete Messages</span>
        </div>
        {validation.isForum && validation.botPermissions?.canManageTopics && (
          <div className="flex items-center gap-2 text-[13px]">
            <span className="text-green-600 dark:text-green-400">✓</span>
            <span className="text-gray-700 dark:text-gray-300">Manage Topics</span>
          </div>
        )}
      </div>

      {/* Forum topics (if applicable) */}
      {validation.isForum && validation.existingTopics && (
        <>
          <div className="border-t border-gray-200 dark:border-white/10 pt-4 mb-4">
            <h4 className="text-[13px] font-semibold text-gray-900 dark:text-white mb-3">
              Forum Topics
            </h4>
            <div className="space-y-2">
              {Object.entries(TOPIC_CONFIG).map(([key, config]) => {
                const topicResult = validation.existingTopics![key as keyof typeof validation.existingTopics];
                const found = topicResult?.found || false;

                return (
                  <div
                    key={key}
                    className="flex items-center justify-between py-2 px-3 rounded-lg bg-gray-50 dark:bg-white/5"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-base">{config.icon}</span>
                      <div>
                        <div className="text-[13px] font-medium text-gray-900 dark:text-white">
                          {config.name}
                        </div>
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">
                          {config.description}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {found ? (
                        <>
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-green-500/10 dark:bg-green-500/20 text-green-600 dark:text-green-400 border border-green-500/20">
                            Found
                          </span>
                          {topicResult?.topicId && (
                            <span className="text-[11px] text-gray-500 dark:text-gray-400">
                              ID: {topicResult?.topicId}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-yellow-500/10 dark:bg-yellow-500/20 text-yellow-600 dark:text-yellow-400 border border-yellow-500/20">
                          Missing
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Create missing topics button */}
          {hasMissingTopics && onCreateTopics && (
            <button
              onClick={onCreateTopics}
              className="w-full px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-[14px] font-medium rounded-xl transition-colors"
            >
              Create Missing Topics ({missingTopics.length})
            </button>
          )}
        </>
      )}

      {/* Non-forum group message */}
      {!validation.isForum && (
        <div className="bg-gray-50 dark:bg-white/5 rounded-lg p-3 text-[13px] text-gray-600 dark:text-gray-400">
          ℹ️ This is not a forum group. Topic configuration is optional.
        </div>
      )}
    </div>
  );
}

export default AdminGroupValidationCard;
