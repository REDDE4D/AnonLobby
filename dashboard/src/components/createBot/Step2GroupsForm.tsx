import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { validateChatId } from '../../api/botClient';
import { validateAdminGroupAccess, createForumTopics } from '../../api/telegramClient';
import { AdminGroupValidationCard } from '../telegram/AdminGroupValidationCard';
import { TopicCreationModal } from '../telegram/TopicCreationModal';
import { TopicMappingReviewModal } from '../telegram/TopicMappingReviewModal';
import type { WizardState } from './types';
import type { AdminGroupValidationResult } from '../../types/telegram';

interface Step2Props {
  state: WizardState;
  onChange: (updates: Partial<WizardState>) => void;
}

const modeOptions: Array<{
  value: WizardState['notificationMode'];
  label: string;
  description: string;
}> = [
  {
    value: 'admin_group',
    label: 'Admin Group',
    description: 'Traditional admin group for all notifications. Best for teams with a shared group.',
  },
  {
    value: 'topics',
    label: 'Topics (Private DM)',
    description: 'Staff receive notifications in their private chats. No admin group needed.',
  },
  {
    value: 'both',
    label: 'Both',
    description: 'Send to admin group AND staff private chats for redundancy.',
  },
];

export default function Step2GroupsForm({ state, onChange }: Step2Props) {
  const [adminValidation, setAdminValidation] = useState<AdminGroupValidationResult | null>(null);
  const [modValidation, setModValidation] = useState<{ valid: boolean; title?: string; error?: string } | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showTopicModal, setShowTopicModal] = useState(false);
  const [showMappingReviewModal, setShowMappingReviewModal] = useState(false);

  const isTopicsOnly = state.notificationMode === 'topics';

  const handleModeChange = (mode: WizardState['notificationMode']) => {
    const updates: Partial<WizardState> = {
      notificationMode: mode,
    };

    // Clear forum topic IDs when switching to topics mode (they're for admin group forums)
    if (mode === 'topics') {
      updates.approvalTopicId = '';
      updates.auditLogTopicId = '';
      updates.botLogTopicId = '';
      updates.flagTopicId = '';
    }

    onChange(updates);
  };

  // Validate admin group with topic detection
  const validateAdminMutation = useMutation({
    mutationFn: () => validateAdminGroupAccess(state.botToken, state.adminGroupChatId),
    onSuccess: (result) => {
      setAdminValidation(result);

      // Show review modal if topics were detected
      if (result.valid && result.existingTopics) {
        const hasDetectedTopics = Object.values(result.existingTopics).some(topic => topic.found);
        if (hasDetectedTopics) {
          setShowMappingReviewModal(true);
        }
      }
    },
  });

  // Validate mod group (simple validation)
  const validateModMutation = useMutation({
    mutationFn: () => validateChatId(state.botToken, state.modGroupChatId),
    onSuccess: (result) => setModValidation(result),
  });

  // Create missing topics
  const handleCreateTopics = async (topicKeys: string[]) => {
    const result = await createForumTopics(state.botToken, state.adminGroupChatId, topicKeys);

    if (result.success && result.topicIds) {
      // Auto-fill the created topic IDs
      const updates: Partial<WizardState> = {};

      if (result.topicIds.approval) {
        updates.approvalTopicId = String(result.topicIds.approval);
      }
      if (result.topicIds.auditLog) {
        updates.auditLogTopicId = String(result.topicIds.auditLog);
      }
      if (result.topicIds.botLog) {
        updates.botLogTopicId = String(result.topicIds.botLog);
      }
      if (result.topicIds.flag) {
        updates.flagTopicId = String(result.topicIds.flag);
      }

      if (Object.keys(updates).length > 0) {
        onChange(updates);
        setShowAdvanced(true); // Expand advanced section to show auto-filled IDs
      }

      // Re-validate to update the card
      validateAdminMutation.mutate();
    }

    return result.topicIds || {};
  };

  const handleConfirmMappings = (mappings: Record<string, string>) => {
    // Convert env var names to wizard state field names
    const updates: Partial<WizardState> = {};

    if (mappings['APPROVAL_TOPIC_ID']) {
      updates.approvalTopicId = mappings['APPROVAL_TOPIC_ID'];
    }
    if (mappings['AUDIT_LOG_TOPIC_ID']) {
      updates.auditLogTopicId = mappings['AUDIT_LOG_TOPIC_ID'];
    }
    if (mappings['BOT_LOG_TOPIC_ID']) {
      updates.botLogTopicId = mappings['BOT_LOG_TOPIC_ID'];
    }
    if (mappings['FLAG_TOPIC_ID']) {
      updates.flagTopicId = mappings['FLAG_TOPIC_ID'];
    }

    if (Object.keys(updates).length > 0) {
      onChange(updates);
      setShowAdvanced(true); // Expand advanced section to show auto-filled IDs
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Notifications & Groups</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Choose how staff notifications are delivered and configure groups.
        </p>
      </div>

      {/* Notification Mode Selector */}
      <div className="grid grid-cols-3 gap-3">
        {modeOptions.map((option) => {
          const isSelected = state.notificationMode === option.value;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => handleModeChange(option.value)}
              className={`relative p-3 rounded-lg border-2 text-left transition-all ${
                isSelected
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10'
                  : 'border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20'
              }`}
            >
              <div className="flex items-center gap-2 mb-1">
                <div className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center ${
                  isSelected ? 'border-blue-500' : 'border-gray-400 dark:border-gray-500'
                }`}>
                  {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-blue-500" />}
                </div>
                <span className={`text-sm font-medium ${
                  isSelected ? 'text-blue-700 dark:text-blue-400' : 'text-gray-700 dark:text-gray-300'
                }`}>
                  {option.label}
                </span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 ml-5.5 pl-0.5">
                {option.description}
              </p>
            </button>
          );
        })}
      </div>

      {/* Topics mode info banner */}
      {isTopicsOnly && (
        <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/20">
          <p className="text-sm text-blue-700 dark:text-blue-400">
            Notifications will be sent to each staff member's private chat with the bot.
            You can optionally set an admin group below as a fallback.
          </p>
        </div>
      )}

      {/* Admin Group */}
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          Admin Group Chat ID {isTopicsOnly ? '(optional fallback)' : '*'}
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            value={state.adminGroupChatId}
            onChange={(e) => {
              onChange({ adminGroupChatId: e.target.value });
              setAdminValidation(null);
              if (state.modSameAsAdmin) {
                onChange({ modGroupChatId: e.target.value });
              }
            }}
            placeholder="-1001234567890"
            className="flex-1 px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
          <button
            type="button"
            onClick={() => validateAdminMutation.mutate()}
            disabled={!state.adminGroupChatId || !state.botToken || validateAdminMutation.isPending}
            className="px-4 py-2 border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 rounded-lg font-medium transition-colors disabled:opacity-50"
          >
            {validateAdminMutation.isPending ? 'Checking...' : 'Validate & Check Topics'}
          </button>
        </div>

        {/* Validation Result Card */}
        {adminValidation && (
          <div className="mt-3">
            <AdminGroupValidationCard
              validation={adminValidation}
              onCreateTopics={() => setShowTopicModal(true)}
            />
          </div>
        )}
      </div>

      {/* Mod Group - hidden in topics-only mode */}
      {!isTopicsOnly && (
        <div>
          <label className="flex items-center gap-2 mb-2">
            <input
              type="checkbox"
              checked={state.modSameAsAdmin}
              onChange={(e) => {
                onChange({
                  modSameAsAdmin: e.target.checked,
                  modGroupChatId: e.target.checked ? state.adminGroupChatId : '',
                });
              }}
              className="rounded border-gray-300 dark:border-white/20"
            />
            <span className="text-sm text-gray-700 dark:text-gray-300">Use same group for moderators</span>
          </label>

          {!state.modSameAsAdmin && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Mod Group Chat ID *
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={state.modGroupChatId}
                  onChange={(e) => {
                    onChange({ modGroupChatId: e.target.value });
                    setModValidation(null);
                  }}
                  placeholder="-1001234567890"
                  className="flex-1 px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
                <button
                  type="button"
                  onClick={() => validateModMutation.mutate()}
                  disabled={!state.modGroupChatId || !state.botToken || validateModMutation.isPending}
                  className="px-4 py-2 border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 rounded-lg font-medium transition-colors disabled:opacity-50"
                >
                  {validateModMutation.isPending ? 'Checking...' : 'Validate'}
                </button>
              </div>
              {modValidation?.valid && (
                <p className="text-sm text-green-600 dark:text-green-400 mt-1">{modValidation.title}</p>
              )}
              {modValidation && !modValidation.valid && (
                <p className="text-sm text-red-600 dark:text-red-400 mt-1">{modValidation.error}</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Advanced: Backup group and topic IDs - hidden in topics-only mode */}
      {!isTopicsOnly && (
        <div>
          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300"
          >
            <svg className={`w-4 h-4 transition-transform ${showAdvanced ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
            Advanced (optional)
          </button>

          {showAdvanced && (
            <div className="mt-3 space-y-4 pl-5 border-l-2 border-gray-200 dark:border-white/10">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Backup Group Chat ID</label>
                <input
                  type="text"
                  value={state.backupGroupChatId}
                  onChange={(e) => onChange({ backupGroupChatId: e.target.value })}
                  placeholder="-1001234567890"
                  className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Approval Topic ID</label>
                  <input type="text" value={state.approvalTopicId} onChange={(e) => onChange({ approvalTopicId: e.target.value })} placeholder="e.g. 5" className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Audit Log Topic ID</label>
                  <input type="text" value={state.auditLogTopicId} onChange={(e) => onChange({ auditLogTopicId: e.target.value })} placeholder="e.g. 6" className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Bot Log Topic ID</label>
                  <input type="text" value={state.botLogTopicId} onChange={(e) => onChange({ botLogTopicId: e.target.value })} placeholder="e.g. 7" className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Flag Topic ID</label>
                  <input type="text" value={state.flagTopicId} onChange={(e) => onChange({ flagTopicId: e.target.value })} placeholder="e.g. 8" className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Topic Creation Modal */}
      {adminValidation && adminValidation.isForum && adminValidation.existingTopics && (
        <TopicCreationModal
          isOpen={showTopicModal}
          missingTopics={
            Object.entries(adminValidation.existingTopics)
              .filter(([_, result]) => !result.found)
              .map(([key]) => key)
          }
          onClose={() => setShowTopicModal(false)}
          onCreateTopics={handleCreateTopics}
        />
      )}

      {/* Topic Mapping Review Modal */}
      {adminValidation && (
        <TopicMappingReviewModal
          isOpen={showMappingReviewModal}
          validation={adminValidation}
          onClose={() => setShowMappingReviewModal(false)}
          onConfirm={handleConfirmMappings}
        />
      )}
    </div>
  );
}
