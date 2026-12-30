// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Change Admin Group Modal
 * 3-step wizard: validate group → map topics (if forum) → confirm & save
 */

import { useState, useEffect } from 'react';
import { validateAdminGroupAccess, createForumTopics } from '../api/telegramClient';
import { applyAdminGroup, type AdminGroupApplyPayload } from '../api/adminGroupClient';
import { TOPIC_CONFIG } from '../config/forumTopics';
import type { AdminGroupValidationResult } from '../types/telegram';

interface ChangeAdminGroupModalProps {
  isOpen: boolean;
  botId: string;
  currentAdminGroupId: string;
  currentTopicIds: Record<string, string>;
  onClose: () => void;
  onSaved: () => void;
}

type WizardStep = 'validate' | 'topics' | 'confirm';

export default function ChangeAdminGroupModal({
  isOpen,
  botId,
  currentAdminGroupId,
  currentTopicIds,
  onClose,
  onSaved,
}: ChangeAdminGroupModalProps) {
  const [step, setStep] = useState<WizardStep>('validate');
  const [chatId, setChatId] = useState('');
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState<AdminGroupValidationResult | null>(null);
  const [error, setError] = useState('');

  const [topicMappings, setTopicMappings] = useState<Record<string, string>>({});
  const [creatingTopics, setCreatingTopics] = useState(false);
  const [saving, setSaving] = useState(false);

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setStep('validate');
      setChatId('');
      setValidating(false);
      setValidation(null);
      setError('');
      setTopicMappings({});
      setCreatingTopics(false);
      setSaving(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleValidate = async () => {
    if (!chatId.trim()) {
      setError('Please enter a group chat ID');
      return;
    }

    setValidating(true);
    setError('');
    setValidation(null);

    try {
      const result = await validateAdminGroupAccess(botId, chatId.trim());
      setValidation(result);

      if (!result.valid) {
        setError(result.error || 'Validation failed');
        return;
      }

      if (result.isForum && result.detectedTopicIds && result.detectedTopicIds.length > 0) {
        const prefilled: Record<string, string> = {};
        const envToKey: Record<string, string> = {};
        for (const [key, cfg] of Object.entries(TOPIC_CONFIG)) {
          envToKey[cfg.envVar] = key;
        }
        for (const [envVar, topicId] of Object.entries(currentTopicIds)) {
          const key = envToKey[envVar];
          if (key && topicId && result.detectedTopicIds.includes(Number(topicId))) {
            prefilled[key] = topicId;
          }
        }
        setTopicMappings(prefilled);
        setStep('topics');
      } else if (result.isForum) {
        setTopicMappings({});
        setStep('topics');
      } else {
        setTopicMappings({});
        setStep('confirm');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to validate group');
    } finally {
      setValidating(false);
    }
  };

  const handleCreateTopics = async () => {
    const topicKeys = Object.keys(TOPIC_CONFIG);
    const unmapped = topicKeys.filter(key => !topicMappings[key]);

    if (unmapped.length === 0) return;

    setCreatingTopics(true);
    try {
      const result = await createForumTopics(botId, chatId.trim(), unmapped);
      if (result.success && result.topicIds) {
        const newMappings = { ...topicMappings };
        for (const [key, id] of Object.entries(result.topicIds)) {
          newMappings[key] = String(id);
        }
        setTopicMappings(newMappings);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to create topics');
    } finally {
      setCreatingTopics(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');

    try {
      const topicIds: AdminGroupApplyPayload['topicIds'] = {};
      if (validation?.isForum) {
        if (topicMappings.approval)  topicIds.approval  = topicMappings.approval;
        if (topicMappings.auditLog)  topicIds.auditLog  = topicMappings.auditLog;
        if (topicMappings.botLog)    topicIds.botLog    = topicMappings.botLog;
        if (topicMappings.flag)      topicIds.flag      = topicMappings.flag;
      }

      const result = await applyAdminGroup({
        botId,
        chatId: chatId.trim(),
        topicIds,
      });

      if (!result.ok) {
        setError(result.error || 'Failed to apply admin group changes');
        return;
      }

      onSaved();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to save changes');
    } finally {
      setSaving(false);
    }
  };

  const handleTopicMapping = (key: string, value: string) => {
    setTopicMappings(prev => ({ ...prev, [key]: value }));
  };

  const allTopicsMapped = Object.keys(TOPIC_CONFIG).every(key => !!topicMappings[key]);

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="glass-panel rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-[var(--shadow-xl)]">
        {/* Header */}
        <div className="p-6 border-b border-[var(--color-border-default)]">
          <h2 className="text-xl font-bold text-[var(--color-text-primary)]">Change Admin Group</h2>
          <p className="text-sm text-[var(--color-text-secondary)] mt-1">
            {step === 'validate' && 'Step 1: Enter and validate the new admin group'}
            {step === 'topics' && 'Step 2: Map forum topics'}
            {step === 'confirm' && 'Step 3: Review and save'}
          </p>
          {/* Step indicator */}
          <div className="flex gap-2 mt-4">
            {(['validate', 'topics', 'confirm'] as WizardStep[]).map((s, i) => (
              <div
                key={s}
                className={`h-1.5 flex-1 rounded-full transition-colors ${
                  s === step ? 'bg-blue-500' :
                  (['validate', 'topics', 'confirm'].indexOf(step) > i) ? 'bg-blue-500/40' :
                  'bg-white/10'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {error && (
            <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 rounded-xl">
              <p className="text-sm text-red-400">{error}</p>
            </div>
          )}

          {/* Step 1: Validate */}
          {step === 'validate' && (
            <div className="space-y-4">
              {currentAdminGroupId && (
                <div className="p-3 bg-white/[0.04] border border-[var(--color-border-default)] rounded-xl">
                  <p className="text-sm text-[var(--color-text-secondary)]">
                    Current admin group: <code className="text-blue-400">{currentAdminGroupId}</code>
                  </p>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-2">
                  New Admin Group Chat ID
                </label>
                <input
                  type="text"
                  value={chatId}
                  onChange={(e) => { setChatId(e.target.value); setError(''); setValidation(null); }}
                  placeholder="e.g. -1001234567890"
                  className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-tertiary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-colors"
                />
                <p className="text-xs text-[var(--color-text-tertiary)] mt-1">
                  Add the bot to the group first, then enter the group's chat ID
                </p>
              </div>

              {validation && validation.valid && (
                <div className="p-4 bg-green-500/10 border border-green-500/30 rounded-xl space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-green-400 text-lg">✓</span>
                    <span className="text-sm font-medium text-green-400">Group validated</span>
                  </div>
                  <div className="text-sm text-[var(--color-text-primary)] space-y-1">
                    <p>Name: <strong>{validation.chatTitle}</strong></p>
                    <p>Type: {validation.chatType}{validation.isForum ? ' (Forum)' : ''}</p>
                    <p>Bot status: {validation.botPermissions?.status}</p>
                    {validation.isForum && validation.detectedTopicIds && (
                      <p>Detected topics: {validation.detectedTopicIds.length} found</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Step 2: Topic Mapping */}
          {step === 'topics' && validation && (
            <div className="space-y-4">
              <p className="text-sm text-[var(--color-text-secondary)]">
                This group has forum topics enabled.
                {validation.detectedTopicIds && validation.detectedTopicIds.length > 0
                  ? ` ${validation.detectedTopicIds.length} existing topic(s) detected. Map them to roles below, or create new ones.`
                  : ' No existing topics detected. You can create them below.'}
              </p>

              {Object.entries(TOPIC_CONFIG).map(([key, cfg]) => (
                <div key={key} className="p-4 bg-white/[0.04] border border-[var(--color-border-default)] rounded-xl">
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <span className="text-lg mr-2">{cfg.icon}</span>
                      <span className="text-sm font-medium text-[var(--color-text-primary)]">{cfg.name}</span>
                    </div>
                    {topicMappings[key] && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-green-500/15 text-green-400 border border-green-500/20">
                        Mapped
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--color-text-tertiary)] mb-2">{cfg.description}</p>
                  <div className="flex gap-2">
                    <select
                      value={topicMappings[key] || ''}
                      onChange={(e) => handleTopicMapping(key, e.target.value)}
                      className="flex-1 px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-colors"
                    >
                      <option value="">— Select topic —</option>
                      {validation.detectedTopicIds?.map(id => (
                        <option key={id} value={String(id)}>Topic ID: {id}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      value={topicMappings[key] || ''}
                      onChange={(e) => handleTopicMapping(key, e.target.value)}
                      placeholder="Manual ID"
                      className="w-28 px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] text-sm placeholder:text-[var(--color-text-tertiary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-colors"
                    />
                  </div>
                </div>
              ))}

              {!allTopicsMapped && (
                <button
                  onClick={handleCreateTopics}
                  disabled={creatingTopics}
                  className="w-full px-4 py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-sm font-medium transition-colors"
                >
                  {creatingTopics ? 'Creating topics...' : `Create ${Object.keys(TOPIC_CONFIG).filter(k => !topicMappings[k]).length} Missing Topic(s)`}
                </button>
              )}
            </div>
          )}

          {/* Step 3: Confirm */}
          {step === 'confirm' && validation && (
            <div className="space-y-4">
              <div className="p-4 bg-white/[0.04] border border-[var(--color-border-default)] rounded-xl space-y-3">
                <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">Summary of Changes</h3>

                <div className="text-sm space-y-2">
                  <div className="flex justify-between">
                    <span className="text-[var(--color-text-secondary)]">Admin Group</span>
                    <span className="text-[var(--color-text-primary)]">
                      {currentAdminGroupId ? (
                        <><code className="text-[var(--color-text-tertiary)]">{currentAdminGroupId}</code> → </>
                      ) : null}
                      <code className="text-blue-400">{chatId}</code>
                      {validation.chatTitle && <span className="text-[var(--color-text-tertiary)] ml-1">({validation.chatTitle})</span>}
                    </span>
                  </div>

                  {validation.isForum && Object.entries(TOPIC_CONFIG).map(([key, cfg]) => (
                    <div key={key} className="flex justify-between">
                      <span className="text-[var(--color-text-secondary)]">{cfg.icon} {cfg.name}</span>
                      <code className="text-[var(--color-text-primary)]">
                        {topicMappings[key] || <span className="text-yellow-400">Not mapped</span>}
                      </code>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3 bg-blue-500/10 border border-blue-500/30 rounded-xl">
                <p className="text-sm text-blue-400">
                  Changes apply immediately. The bot's settings cache is refreshed automatically.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-6 border-t border-[var(--color-border-default)] bg-[var(--color-surface-secondary)]">
          <div className="flex gap-3">
            {step !== 'validate' && (
              <button
                onClick={() => {
                  if (step === 'confirm' && validation?.isForum) setStep('topics');
                  else setStep('validate');
                }}
                className="px-4 py-2 border border-[var(--color-border-strong)] text-[var(--color-text-primary)] hover:bg-white/[0.02] rounded-xl font-medium transition-colors"
              >
                ← Back
              </button>
            )}
            <button
              onClick={onClose}
              className="px-4 py-2 border border-[var(--color-border-strong)] text-[var(--color-text-primary)] hover:bg-white/[0.02] rounded-xl font-medium transition-colors"
            >
              Cancel
            </button>
            <div className="flex-1" />

            {step === 'validate' && (
              <button
                onClick={handleValidate}
                disabled={validating || !chatId.trim()}
                className="px-6 py-2 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white rounded-xl font-medium transition-colors shadow-[var(--shadow-sm)]"
              >
                {validating ? 'Validating...' : 'Validate →'}
              </button>
            )}

            {step === 'topics' && (
              <button
                onClick={() => setStep('confirm')}
                className="px-6 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-xl font-medium transition-colors shadow-[var(--shadow-sm)]"
              >
                Continue →
              </button>
            )}

            {step === 'confirm' && (
              <button
                onClick={handleSave}
                disabled={saving}
                className="px-6 py-2 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white rounded-xl font-medium transition-colors shadow-[var(--shadow-sm)]"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
