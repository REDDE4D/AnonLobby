/**
 * Bot Environment Page
 * Manage environment variables for managed bots with smart hot-reload detection
 */

import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';
import {
  getEnvSchema,
  getEnvValues,
  updateEnvValues,
  getEnvChangesHistory,
  type EnvVarMetadata,
} from '../api/envClient';
import { validateAdminGroupAccess, createForumTopics } from '../api/telegramClient';
import { AdminGroupValidationCard } from '../components/telegram/AdminGroupValidationCard';
import { TopicCreationModal } from '../components/telegram/TopicCreationModal';
import { TopicMappingReviewModal } from '../components/telegram/TopicMappingReviewModal';
import type { AdminGroupValidationResult } from '../types/telegram';

// Category metadata
const CATEGORIES = [
  { id: 'Required', icon: '⚠️', color: 'red' },
  { id: 'Database', icon: '💾', color: 'blue' },
  { id: 'Telegram', icon: '📱', color: 'cyan' },
  { id: 'Queue/Redis', icon: '📦', color: 'purple' },
  { id: 'Group Chat IDs', icon: '💬', color: 'green' },
  { id: 'Operational', icon: '⚙️', color: 'gray' },
  { id: 'Dashboard', icon: '📊', color: 'indigo' },
  { id: 'Optional Features', icon: '🔧', color: 'yellow' },
];

export default function BotEnvironmentPage() {
  const { isAdmin } = useAuth();
  const { currentBot } = useBot();
  const queryClient = useQueryClient();
  const [activeCategory, setActiveCategory] = useState('Required');
  const [changes, setChanges] = useState<Record<string, string>>({});
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [adminGroupValidation, setAdminGroupValidation] = useState<AdminGroupValidationResult | null>(null);
  const [showTopicModal, setShowTopicModal] = useState(false);
  const [showMappingReviewModal, setShowMappingReviewModal] = useState(false);

  // Fetch schema and current values
  const { data: schema = [] } = useQuery({
    queryKey: ['env-schema', currentBot?.id],
    queryFn: () => getEnvSchema(currentBot!.id),
    enabled: !!currentBot?.id,
  });

  const { data: values = {}, isLoading } = useQuery({
    queryKey: ['env-values', currentBot?.id],
    queryFn: () => getEnvValues(currentBot!.id),
    enabled: !!currentBot?.id,
  });

  const { data: history = [] } = useQuery({
    queryKey: ['env-history', currentBot?.id],
    queryFn: () => getEnvChangesHistory(currentBot!.id, 50),
    enabled: !!currentBot?.id && showHistoryModal,
  });

  const updateMutation = useMutation({
    mutationFn: ({ updates, performRestart }: { updates: Record<string, string>; performRestart: boolean }) =>
      updateEnvValues(currentBot!.id, updates, performRestart),
    onSuccess: (result: any) => {
      if (result.success) {
        queryClient.invalidateQueries({ queryKey: ['env-values'] });
        setChanges({});
        setValidationErrors({});
        setShowReviewModal(false);
        alert(
          `✅ Environment updated successfully!\n\n` +
          `• Hot-reloadable: ${result.hotReloadable.length} variables\n` +
          `• Requires restart: ${result.requiresRestart.length} variables\n` +
          `• Bot ${result.restarted ? 'was' : 'was not'} restarted`
        );
      } else {
        const errors: Record<string, string> = {};
        result.errors?.forEach((err: any) => {
          errors[err.key] = err.error;
        });
        setValidationErrors(errors);
        alert(`❌ Validation failed. Please fix the errors and try again.`);
      }
    },
    onError: (error: any) => {
      alert(`❌ Failed to update environment: ${error.response?.data?.error || error.message}`);
    },
  });

  // Filter schema by category
  const categoryVars = useMemo(() => {
    return schema.filter((v: EnvVarMetadata) => v.category === activeCategory);
  }, [schema, activeCategory]);

  // Detect hot-reload vs restart required
  const changedVars = useMemo(() => {
    const hotReloadable: string[] = [];
    const requiresRestart: string[] = [];

    Object.keys(changes).forEach(key => {
      const meta = schema.find((s: EnvVarMetadata) => s.key === key);
      if (meta?.hotReloadable) {
        hotReloadable.push(key);
      } else {
        requiresRestart.push(key);
      }
    });

    return { hotReloadable, requiresRestart };
  }, [changes, schema]);

  const changeCount = Object.keys(changes).length;

  const handleChange = (key: string, value: string) => {
    setChanges(prev => ({
      ...prev,
      [key]: value,
    }));

    // Clear validation error for this field
    setValidationErrors(prev => {
      const newErrors = { ...prev };
      delete newErrors[key];
      return newErrors;
    });
  };

  const handleResetField = (key: string) => {
    const newChanges = { ...changes };
    delete newChanges[key];
    setChanges(newChanges);
  };

  const handleResetAll = () => {
    if (confirm('Discard all changes?')) {
      setChanges({});
      setValidationErrors({});
    }
  };

  const handleReview = () => {
    setShowReviewModal(true);
  };

  const handleApply = async (performRestart: boolean) => {
    await updateMutation.mutateAsync({
      updates: changes,
      performRestart,
    });
  };

  // Admin group validation handlers
  const handleValidateAdminGroup = async () => {
    const adminGroupChatId = changes['ADMIN_GROUP_CHAT_ID'] || values['ADMIN_GROUP_CHAT_ID'];

    if (!adminGroupChatId) {
      alert('ADMIN_GROUP_CHAT_ID must be set to validate admin group');
      return;
    }

    if (!currentBot?.id) {
      alert('Bot ID not found. Please select a bot.');
      return;
    }

    try {
      const result = await validateAdminGroupAccess(currentBot.id, adminGroupChatId, { isBotId: true });
      setAdminGroupValidation(result);

      // Show review modal if topics were detected
      if (result.valid && result.existingTopics) {
        const hasDetectedTopics = Object.values(result.existingTopics).some(topic => topic.found);
        if (hasDetectedTopics) {
          setShowMappingReviewModal(true);
        }
      }
    } catch (error: any) {
      alert(`Failed to validate admin group: ${error.message}`);
    }
  };

  const handleCreateTopics = async (topicKeys: string[]) => {
    const adminGroupChatId = changes['ADMIN_GROUP_CHAT_ID'] || values['ADMIN_GROUP_CHAT_ID'];

    if (!currentBot?.id) {
      throw new Error('Bot ID not found. Please select a bot.');
    }

    const result = await createForumTopics(currentBot.id, adminGroupChatId, topicKeys, { isBotId: true });

    if (result.success && result.topicIds) {
      // Auto-fill the created topic IDs
      const updates: Record<string, string> = {};

      if (result.topicIds.approval) {
        updates['APPROVAL_TOPIC_ID'] = String(result.topicIds.approval);
      }
      if (result.topicIds.auditLog) {
        updates['AUDIT_LOG_TOPIC_ID'] = String(result.topicIds.auditLog);
      }
      if (result.topicIds.botLog) {
        updates['BOT_LOG_TOPIC_ID'] = String(result.topicIds.botLog);
      }
      if (result.topicIds.flag) {
        updates['FLAG_TOPIC_ID'] = String(result.topicIds.flag);
      }

      if (Object.keys(updates).length > 0) {
        setChanges(prev => ({ ...prev, ...updates }));
      }

      // Re-validate to update the card
      await handleValidateAdminGroup();
    }

    return result.topicIds || {};
  };

  const handleConfirmMappings = (mappings: Record<string, string>) => {
    // Apply the confirmed mappings to changes
    setChanges(prev => ({ ...prev, ...mappings }));
  };

  if (!isAdmin) {
    return <Navigate to="/" replace />;
  }

  if (!currentBot) {
    return (
      <div className="p-12 text-center">
        <div className="w-16 h-16 mx-auto mb-4 bg-gray-100 dark:bg-white/5 rounded-full flex items-center justify-center">
          <svg className="w-8 h-8 text-gray-400 dark:text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
          </svg>
        </div>
        <p className="text-gray-500 dark:text-gray-400">Select a bot to manage environment variables</p>
      </div>
    );
  }

  // Check if bot is managed
  const botData = currentBot as any;
  if (!botData.managed) {
    return (
      <div className="p-8">
        <div className="max-w-2xl mx-auto">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <div className="p-4 bg-yellow-500/10 border border-yellow-500/30 rounded-xl">
              <div className="flex items-start gap-3">
                <svg className="w-5 h-5 text-yellow-500 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <div>
                  <h3 className="text-base font-semibold text-yellow-600 dark:text-yellow-400 mb-1">Bot Not Managed</h3>
                  <p className="text-sm text-gray-700 dark:text-gray-300 mb-2">
                    Environment variable management is only available for managed bots with full lifecycle control.
                  </p>
                  <p className="text-xs text-gray-600 dark:text-gray-400">
                    Convert this bot to managed status to enable environment editing, PM2 control, and lifecycle management.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-center">
          <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
          <p className="text-gray-500 dark:text-gray-400 mt-4">Loading environment...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
            Environment Variables
          </h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            {schema.length} variables across {CATEGORIES.length} categories
          </p>
        </div>
        {changeCount > 0 && (
          <div className="flex gap-2">
            <button
              onClick={handleResetAll}
              className="px-4 py-2 border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 rounded-xl text-sm font-medium transition-colors"
            >
              Reset All
            </button>
            <button
              onClick={handleReview}
              className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-xl text-sm font-medium transition-colors flex items-center gap-2 shadow-sm"
            >
              Review {changeCount} Change{changeCount !== 1 ? 's' : ''} →
            </button>
          </div>
        )}
      </div>

      {/* Category Navigation Card */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-4 sm:p-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3">
          {CATEGORIES.map(cat => {
            const count = schema.filter((v: EnvVarMetadata) => v.category === cat.id).length;
            const hasChanges = Object.keys(changes).some(key =>
              schema.find((s: EnvVarMetadata) => s.key === key && s.category === cat.id)
            );

            return (
              <button
                key={cat.id}
                onClick={() => setActiveCategory(cat.id)}
                className={`p-3 sm:p-4 rounded-xl border transition-all ${
                  activeCategory === cat.id
                    ? 'bg-blue-500/10 dark:bg-blue-500/15 border-blue-500/30 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'bg-white dark:bg-white/5 border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5'
                }`}
              >
                <div className="text-2xl mb-1">{cat.icon}</div>
                <div className="text-sm font-medium">{cat.id}</div>
                <div className="text-xs opacity-70 mt-1">{count} vars</div>
                {hasChanges && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 mt-2 rounded-full text-[10px] font-medium bg-yellow-500/20 text-yellow-600 dark:text-yellow-400 border border-yellow-500/30">
                    • Changes
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* History button */}
        <div className="mt-4 pt-4 border-t border-gray-200 dark:border-white/10">
          <button
            onClick={() => setShowHistoryModal(true)}
            className="w-full px-3 py-2 border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 rounded-xl text-sm font-medium transition-colors flex items-center justify-center gap-2"
          >
            <span>📜</span> View Change History
          </button>
        </div>
      </div>

      {/* Variables Card */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{activeCategory}</h2>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
              {categoryVars.length} environment variables
            </p>
          </div>
        </div>

        <div className="space-y-4">
          {categoryVars.map((varMeta: EnvVarMetadata) => {
            const currentValue = values[varMeta.key] || '';
            const changedValue = changes[varMeta.key];
            const displayValue = changedValue !== undefined ? changedValue : currentValue;
            const hasChange = changedValue !== undefined;
            const error = validationErrors[varMeta.key];

            const isAdminGroupField = varMeta.key === 'ADMIN_GROUP_CHAT_ID';

            return (
              <div key={varMeta.key}>
                <VariableInput
                  meta={varMeta}
                  value={displayValue}
                  onChange={(val) => handleChange(varMeta.key, val)}
                  onReset={hasChange ? () => handleResetField(varMeta.key) : undefined}
                  hasChange={hasChange}
                  error={error}
                />

                {/* Admin Group Validation UI */}
                {isAdminGroupField && displayValue && (
                  <div className="mt-3 space-y-3">
                    <button
                      onClick={handleValidateAdminGroup}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-[14px] font-medium rounded-xl transition-colors"
                    >
                      Validate & Check Topics
                    </button>

                    {/* Validation Result Card */}
                    {adminGroupValidation && (
                      <AdminGroupValidationCard
                        validation={adminGroupValidation}
                        onCreateTopics={() => setShowTopicModal(true)}
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Review Modal */}
      {showReviewModal && (
        <ChangeReviewModal
          changes={changes}
          schema={schema}
          values={values}
          hotReloadable={changedVars.hotReloadable}
          requiresRestart={changedVars.requiresRestart}
          onClose={() => setShowReviewModal(false)}
          onApply={handleApply}
          isApplying={updateMutation.isPending}
        />
      )}

      {/* History Modal */}
      {showHistoryModal && (
        <HistoryModal
          history={history}
          onClose={() => setShowHistoryModal(false)}
        />
      )}

      {/* Topic Creation Modal */}
      {adminGroupValidation && adminGroupValidation.isForum && adminGroupValidation.existingTopics && (
        <TopicCreationModal
          isOpen={showTopicModal}
          missingTopics={
            Object.entries(adminGroupValidation.existingTopics)
              .filter(([_, result]) => !result.found)
              .map(([key]) => key)
          }
          onClose={() => setShowTopicModal(false)}
          onCreateTopics={handleCreateTopics}
        />
      )}

      {/* Topic Mapping Review Modal */}
      {adminGroupValidation && (
        <TopicMappingReviewModal
          isOpen={showMappingReviewModal}
          validation={adminGroupValidation}
          onClose={() => setShowMappingReviewModal(false)}
          onConfirm={handleConfirmMappings}
        />
      )}
    </div>
  );
}

// Variable Input Component
function VariableInput({
  meta,
  value,
  onChange,
  onReset,
  hasChange,
  error,
}: {
  meta: EnvVarMetadata;
  value: string;
  onChange: (value: string) => void;
  onReset?: () => void;
  hasChange: boolean;
  error?: string;
}) {
  const renderInput = () => {
    switch (meta.type) {
      case 'boolean':
        return (
          <select
            value={value || 'false'}
            onChange={(e) => onChange(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors"
          >
            <option value="true">true</option>
            <option value="false">false</option>
          </select>
        );

      case 'number':
      case 'port':
        return (
          <input
            type="number"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            min={meta.min}
            max={meta.max}
            placeholder={meta.default || ''}
            className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors"
          />
        );

      case 'password':
        return (
          <input
            type="password"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={meta.default || ''}
            className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors font-mono"
          />
        );

      default:
        return (
          <input
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={meta.default || ''}
            className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-white/20 bg-white dark:bg-white/5 text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors"
          />
        );
    }
  };

  return (
    <div className={`p-4 rounded-xl border transition-all ${
      hasChange
        ? 'border-yellow-500/50 bg-yellow-500/5 dark:bg-yellow-500/10 shadow-sm shadow-yellow-500/20'
        : 'border-gray-200 dark:border-white/10 bg-white dark:bg-white/5'
    }`}>
      <div className="flex items-start justify-between gap-4 mb-2">
        <div className="flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <code className="text-sm font-mono text-blue-600 dark:text-blue-400">{meta.key}</code>
            {meta.required && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-red-500/10 dark:bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/20">
                Required
              </span>
            )}
            {meta.hotReloadable && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-green-500/10 dark:bg-green-500/20 text-green-600 dark:text-green-400 border border-green-500/20">
                ⚡ Hot Reload
              </span>
            )}
            {meta.sensitive && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-yellow-500/10 dark:bg-yellow-500/20 text-yellow-600 dark:text-yellow-400 border border-yellow-500/20">
                🔒 Sensitive
              </span>
            )}
          </div>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{meta.description}</p>
          {(meta.min !== undefined || meta.max !== undefined) && (
            <p className="text-xs text-gray-500 dark:text-gray-500 mt-1">
              Range: {meta.min !== undefined ? meta.min : '∞'} - {meta.max !== undefined ? meta.max : '∞'}
            </p>
          )}
          {meta.default && (
            <p className="text-xs text-gray-500 dark:text-gray-500 mt-1">Default: {meta.default}</p>
          )}
        </div>
        {onReset && (
          <button
            onClick={onReset}
            className="p-1.5 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 rounded-lg transition-colors"
            title="Reset to original value"
          >
            ↺
          </button>
        )}
      </div>
      {renderInput()}
      {error && (
        <div className="mt-2 p-2 rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30">
          <p className="text-sm text-red-600 dark:text-red-400 flex items-center gap-1">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            {error}
          </p>
        </div>
      )}
    </div>
  );
}

// Change Review Modal
function ChangeReviewModal({
  changes,
  schema,
  values,
  hotReloadable,
  requiresRestart,
  onClose,
  onApply,
  isApplying,
}: {
  changes: Record<string, string>;
  schema: EnvVarMetadata[];
  values: Record<string, string>;
  hotReloadable: string[];
  requiresRestart: string[];
  onClose: () => void;
  onApply: (performRestart: boolean) => void;
  isApplying: boolean;
}) {
  const [performRestart, setPerformRestart] = useState(requiresRestart.length > 0);

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-gray-200 dark:border-white/10 max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-xl">
        <div className="p-6 border-b border-gray-200 dark:border-white/10">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">Review Changes</h2>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            {Object.keys(changes).length} environment variable{Object.keys(changes).length !== 1 ? 's' : ''} will be updated
          </p>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {/* Hot Reload Info */}
          {hotReloadable.length > 0 && (
            <div className="mb-4 p-4 bg-green-500/10 border border-green-500/30 rounded-xl">
              <h3 className="text-sm font-semibold text-green-600 dark:text-green-400 mb-2">
                ✓ Hot Reload ({hotReloadable.length})
              </h3>
              <p className="text-sm text-gray-700 dark:text-gray-300">
                These changes will apply immediately without restart
              </p>
            </div>
          )}

          {/* Restart Required Info */}
          {requiresRestart.length > 0 && (
            <div className="mb-4 p-4 bg-yellow-500/10 border border-yellow-500/30 rounded-xl">
              <h3 className="text-sm font-semibold text-yellow-600 dark:text-yellow-400 mb-2">
                ⚠️ Restart Required ({requiresRestart.length})
              </h3>
              <p className="text-sm text-gray-700 dark:text-gray-300">
                These changes require a bot restart to take effect
              </p>
            </div>
          )}

          {/* Changes Table */}
          <div className="space-y-3">
            {Object.entries(changes).map(([key, newValue]) => {
              const meta = schema.find(s => s.key === key);
              const oldValue = values[key] || '';

              return (
                <div key={key} className="p-4 bg-gray-50 dark:bg-white/5 rounded-xl border border-gray-200 dark:border-white/10">
                  <div className="flex items-center gap-2 mb-2">
                    <code className="text-sm font-mono text-blue-600 dark:text-blue-400">{key}</code>
                    {meta?.hotReloadable && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-green-500/10 dark:bg-green-500/20 text-green-600 dark:text-green-400 border border-green-500/20">
                        ⚡ Hot Reload
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <div className="text-gray-500 dark:text-gray-400 mb-1 font-medium">Old Value</div>
                      <code className="text-gray-600 dark:text-gray-400">{oldValue || '(empty)'}</code>
                    </div>
                    <div>
                      <div className="text-gray-500 dark:text-gray-400 mb-1 font-medium">New Value</div>
                      <code className="text-gray-900 dark:text-white font-medium">{newValue || '(empty)'}</code>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="p-6 border-t border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5">
          {requiresRestart.length > 0 && (
            <label className="flex items-center gap-2 mb-4 text-sm text-gray-700 dark:text-gray-300">
              <input
                type="checkbox"
                checked={performRestart}
                onChange={(e) => setPerformRestart(e.target.checked)}
                className="rounded border-gray-300 dark:border-white/20 text-blue-600 focus:ring-blue-500"
              />
              Restart bot now (recommended for variables requiring restart)
            </label>
          )}

          <div className="flex gap-3">
            <button
              onClick={onClose}
              disabled={isApplying}
              className="flex-1 px-4 py-2 border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 rounded-xl font-medium transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              onClick={() => onApply(performRestart)}
              disabled={isApplying}
              className="flex-1 px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-xl font-medium transition-colors disabled:opacity-50 shadow-sm"
            >
              {isApplying ? 'Applying...' : `Apply Changes${performRestart ? ' & Restart' : ''}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// History Modal
function HistoryModal({
  history,
  onClose,
}: {
  history: any[];
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-gray-200 dark:border-white/10 max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-xl">
        <div className="p-6 border-b border-gray-200 dark:border-white/10">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">Change History</h2>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{history.length} recent changes</p>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {history.length === 0 ? (
            <p className="text-center text-gray-500 dark:text-gray-400 py-8">No changes yet</p>
          ) : (
            <div className="space-y-4">
              {history.map(record => (
                <div key={record.id} className="p-4 bg-gray-50 dark:bg-white/5 rounded-xl border border-gray-200 dark:border-white/10">
                  <div className="flex items-center justify-between mb-3">
                    <div className="text-sm text-gray-600 dark:text-gray-400 font-medium">
                      {new Date(record.created_at * 1000).toLocaleString()}
                    </div>
                    <div className="flex gap-2 text-xs">
                      {record.hot_reloadable_count > 0 && (
                        <span className="inline-flex items-center px-2 py-1 rounded-full bg-green-500/10 dark:bg-green-500/20 text-green-600 dark:text-green-400 border border-green-500/20">
                          {record.hot_reloadable_count} hot reload
                        </span>
                      )}
                      {record.restart_required_count > 0 && (
                        <span className="inline-flex items-center px-2 py-1 rounded-full bg-yellow-500/10 dark:bg-yellow-500/20 text-yellow-600 dark:text-yellow-400 border border-yellow-500/20">
                          {record.restart_required_count} restart
                        </span>
                      )}
                      {record.restart_performed && (
                        <span className="inline-flex items-center px-2 py-1 rounded-full bg-blue-500/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                          ↻ Restarted
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="space-y-2">
                    {Object.entries(record.changes).map(([key, change]: [string, any]) => (
                      <div key={key} className="text-sm">
                        <code className="text-blue-600 dark:text-blue-400 font-medium">{key}</code>:{' '}
                        <span className="text-gray-500 dark:text-gray-400">{change.old || '(empty)'}</span>
                        {' → '}
                        <span className="text-gray-900 dark:text-white font-medium">{change.new || '(empty)'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-6 border-t border-gray-200 dark:border-white/10">
          <button
            onClick={onClose}
            className="w-full px-4 py-2 border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 rounded-xl font-medium transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
