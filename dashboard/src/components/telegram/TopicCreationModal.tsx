/**
 * Topic Creation Modal
 * Modal for creating missing forum topics with progress tracking
 */

import { useState, useEffect } from 'react';
import { TOPIC_CONFIG } from '../../config/forumTopics';

interface TopicCreationModalProps {
  isOpen: boolean;
  missingTopics: string[];
  onClose: () => void;
  onCreateTopics: (topicKeys: string[]) => Promise<Record<string, number>>;
}

export function TopicCreationModal({
  isOpen,
  missingTopics,
  onClose,
  onCreateTopics,
}: TopicCreationModalProps) {
  const [selectedTopics, setSelectedTopics] = useState<Set<string>>(new Set());
  const [isCreating, setIsCreating] = useState(false);
  const [createdTopics, setCreatedTopics] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);

  // Initialize with all missing topics selected
  useEffect(() => {
    if (isOpen) {
      setSelectedTopics(new Set(missingTopics));
      setCreatedTopics({});
      setError(null);
    }
  }, [isOpen, missingTopics]);

  if (!isOpen) return null;

  const toggleTopic = (topicKey: string) => {
    const newSelected = new Set(selectedTopics);
    if (newSelected.has(topicKey)) {
      newSelected.delete(topicKey);
    } else {
      newSelected.add(topicKey);
    }
    setSelectedTopics(newSelected);
  };

  const handleCreate = async () => {
    if (selectedTopics.size === 0) {
      setError('Please select at least one topic to create');
      return;
    }

    setIsCreating(true);
    setError(null);

    try {
      const topicsToCreate = Array.from(selectedTopics);
      const result = await onCreateTopics(topicsToCreate);
      setCreatedTopics(result);

      // Auto-close after 2 seconds on success
      setTimeout(() => {
        onClose();
      }, 2000);
    } catch (err: any) {
      setError(err.message || 'Failed to create topics');
      setIsCreating(false);
    }
  };

  const allCreated = Object.keys(createdTopics).length === selectedTopics.size && selectedTopics.size > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 dark:border-white/10">
          <h2 className="text-[20px] font-semibold text-gray-900 dark:text-white">
            Create Forum Topics
          </h2>
          <p className="text-[14px] text-gray-600 dark:text-gray-400 mt-1">
            Select topics to create in your admin group
          </p>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {/* Info box */}
          <div className="mb-6 p-4 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 rounded-xl">
            <p className="text-[13px] text-blue-700 dark:text-blue-400">
              <strong>Note:</strong> These topics will be created in your Telegram admin group and assigned
              unique topic IDs. The IDs will be automatically saved to your bot's environment configuration.
            </p>
          </div>

          {/* Topic list */}
          <div className="space-y-3">
            {missingTopics.map((topicKey) => {
              const config = TOPIC_CONFIG[topicKey];
              if (!config) return null;

              const isSelected = selectedTopics.has(topicKey);
              const isCreated = topicKey in createdTopics;

              return (
                <div
                  key={topicKey}
                  className={`relative flex items-start gap-4 p-4 rounded-xl border-2 transition-all ${
                    isCreated
                      ? 'border-green-500/50 bg-green-50 dark:bg-green-500/10'
                      : isSelected
                      ? 'border-blue-500/50 bg-blue-50 dark:bg-blue-500/10'
                      : 'border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20'
                  }`}
                >
                  {/* Checkbox */}
                  <div className="flex-shrink-0 pt-1">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleTopic(topicKey)}
                      disabled={isCreating || isCreated}
                      className="w-5 h-5 rounded border-gray-300 dark:border-white/20 text-blue-600 focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                    />
                  </div>

                  {/* Icon */}
                  <div className="flex-shrink-0 text-2xl">{config.icon}</div>

                  {/* Content */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="text-[14px] font-semibold text-gray-900 dark:text-white">
                        {config.name}
                      </h3>
                      {isCreated && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-green-500/10 dark:bg-green-500/20 text-green-600 dark:text-green-400 border border-green-500/20">
                          Created
                        </span>
                      )}
                    </div>
                    <p className="text-[13px] text-gray-600 dark:text-gray-400 mb-2">
                      {config.description}
                    </p>
                    <div className="flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
                      <span>Env Variable: {config.envVar}</span>
                      {isCreated && createdTopics[topicKey] && (
                        <span className="font-mono bg-gray-100 dark:bg-white/5 px-1.5 py-0.5 rounded">
                          ID: {createdTopics[topicKey]}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Status indicator */}
                  {isCreated && (
                    <div className="flex-shrink-0 text-green-600 dark:text-green-400">
                      <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 20 20">
                        <path
                          fillRule="evenodd"
                          d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                          clipRule="evenodd"
                        />
                      </svg>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Error display */}
          {error && (
            <div className="mt-4 p-3 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-lg">
              <p className="text-[13px] text-red-600 dark:text-red-400">{error}</p>
            </div>
          )}

          {/* Success message */}
          {allCreated && (
            <div className="mt-4 p-3 bg-green-50 dark:bg-green-500/10 border border-green-200 dark:border-green-500/30 rounded-lg">
              <p className="text-[13px] text-green-600 dark:text-green-400 font-medium">
                ✓ All topics created successfully! Topic IDs have been saved to your configuration.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-gray-50 dark:bg-white/5 border-t border-gray-200 dark:border-white/10">
          <div className="flex items-center justify-between">
            <div className="text-[13px] text-gray-600 dark:text-gray-400">
              {selectedTopics.size} of {missingTopics.length} topics selected
            </div>
            <div className="flex gap-3">
              <button
                onClick={onClose}
                disabled={isCreating && !allCreated}
                className="px-4 py-2 text-[14px] font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5 rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {allCreated ? 'Close' : 'Cancel'}
              </button>
              {!allCreated && (
                <button
                  onClick={handleCreate}
                  disabled={isCreating || selectedTopics.size === 0}
                  className="px-4 py-2 text-[14px] font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  {isCreating ? (
                    <>
                      <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="4"
                          fill="none"
                        />
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                        />
                      </svg>
                      Creating...
                    </>
                  ) : (
                    `Create Selected Topics (${selectedTopics.size})`
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default TopicCreationModal;
