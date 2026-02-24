import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getRules,
  createRule,
  updateRule,
  toggleRule,
  deleteRuleApi,
  reorderRules,
  type Rule,
} from '../api/client';

const EMOJI_OPTIONS = [
  '📌', '📜', '🚫', '⚠️', '🔒', '🛡️', '💬', '📷', '🔞', '👤',
  '🤝', '📢', '🎯', '✅', '❌', '🔔', '💡', '🏷️', '📋', '⚖️',
];

export default function RulesPage() {
  const queryClient = useQueryClient();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingRule, setEditingRule] = useState<Rule | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['rules'],
    queryFn: getRules,
  });

  const createMutation = useMutation({
    mutationFn: createRule,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rules'] });
      setShowCreateModal(false);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, ...rule }: { id: number; icon: string; title: string; description: string }) =>
      updateRule(id, rule),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rules'] });
      setEditingRule(null);
    },
  });

  const toggleMutation = useMutation({
    mutationFn: toggleRule,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['rules'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteRuleApi,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rules'] });
      setDeleteConfirm(null);
    },
  });

  const reorderMutation = useMutation({
    mutationFn: reorderRules,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['rules'] }),
  });

  const rules = data?.rules || [];

  const moveRule = (rule: Rule, direction: 'up' | 'down') => {
    const sorted = [...rules].sort((a, b) => a.ruleNumber - b.ruleNumber);
    const idx = sorted.findIndex((r) => r.id === rule.id);
    if (direction === 'up' && idx > 0) {
      const orders = sorted.map((r, i) => ({
        id: r.id,
        ruleNumber: i === idx ? sorted[idx - 1].ruleNumber : i === idx - 1 ? sorted[idx].ruleNumber : r.ruleNumber,
      }));
      reorderMutation.mutate(orders);
    } else if (direction === 'down' && idx < sorted.length - 1) {
      const orders = sorted.map((r, i) => ({
        id: r.id,
        ruleNumber: i === idx ? sorted[idx + 1].ruleNumber : i === idx + 1 ? sorted[idx].ruleNumber : r.ruleNumber,
      }));
      reorderMutation.mutate(orders);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">Rules</h1>
        </div>
        <div className="animate-pulse space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 bg-gray-200 dark:bg-white/10 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  const sortedRules = [...rules].sort((a, b) => a.ruleNumber - b.ruleNumber);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">Rules</h1>
          <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">
            {rules.length} rule{rules.length !== 1 ? 's' : ''} configured
          </p>
        </div>
        <button
          onClick={() => setShowCreateModal(true)}
          className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors text-[14px] font-medium"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Add Rule
        </button>
      </div>

      {/* Rules List */}
      {sortedRules.length === 0 ? (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-12 text-center">
          <div className="w-16 h-16 bg-gray-100 dark:bg-white/[0.06] rounded-2xl flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
          </div>
          <p className="text-[15px] text-gray-500 dark:text-gray-400">No rules configured yet</p>
          <p className="text-[13px] text-gray-400 dark:text-gray-500 mt-1">Add your first rule to get started</p>
        </div>
      ) : (
        <div className="space-y-3">
          {sortedRules.map((rule, idx) => (
            <div
              key={rule.id}
              className={`bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-5 transition-opacity ${
                !rule.isActive ? 'opacity-60' : ''
              }`}
            >
              <div className="flex items-start gap-4">
                {/* Rule number & icon */}
                <div className="flex flex-col items-center gap-1">
                  <span className="text-[11px] font-semibold text-gray-400 dark:text-gray-500">#{rule.ruleNumber}</span>
                  <span className="text-2xl">{rule.icon}</span>
                </div>

                {/* Content */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <h3 className="text-[15px] font-semibold text-gray-900 dark:text-white">{rule.title}</h3>
                    {!rule.isActive && (
                      <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-gray-100 dark:bg-white/[0.08] text-gray-500 dark:text-gray-400">
                        Inactive
                      </span>
                    )}
                  </div>
                  <p className="text-[14px] text-gray-600 dark:text-gray-400 leading-relaxed">{rule.description}</p>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {/* Move up/down */}
                  <button
                    onClick={() => moveRule(rule, 'up')}
                    disabled={idx === 0 || reorderMutation.isPending}
                    className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-30 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                    title="Move up"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                    </svg>
                  </button>
                  <button
                    onClick={() => moveRule(rule, 'down')}
                    disabled={idx === sortedRules.length - 1 || reorderMutation.isPending}
                    className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-30 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                    title="Move down"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>

                  {/* Toggle */}
                  <button
                    onClick={() => toggleMutation.mutate(rule.id)}
                    disabled={toggleMutation.isPending}
                    className={`p-1.5 rounded-lg transition-colors ${
                      rule.isActive
                        ? 'text-green-500 hover:bg-green-50 dark:hover:bg-green-500/10'
                        : 'text-gray-400 hover:bg-gray-50 dark:hover:bg-white/10'
                    }`}
                    title={rule.isActive ? 'Deactivate' : 'Activate'}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      {rule.isActive ? (
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      ) : (
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.878 9.878L3 3m6.878 6.878L21 21" />
                      )}
                    </svg>
                  </button>

                  {/* Edit */}
                  <button
                    onClick={() => setEditingRule(rule)}
                    className="p-1.5 text-gray-400 hover:text-blue-500 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-500/10 transition-colors"
                    title="Edit"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                    </svg>
                  </button>

                  {/* Delete */}
                  {deleteConfirm === rule.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => deleteMutation.mutate(rule.id)}
                        disabled={deleteMutation.isPending}
                        className="px-2 py-1 text-[12px] font-medium text-red-600 bg-red-50 dark:bg-red-500/10 rounded-lg hover:bg-red-100 dark:hover:bg-red-500/20 transition-colors"
                      >
                        Confirm
                      </button>
                      <button
                        onClick={() => setDeleteConfirm(null)}
                        className="px-2 py-1 text-[12px] font-medium text-gray-500 bg-gray-50 dark:bg-white/[0.06] rounded-lg hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setDeleteConfirm(rule.id)}
                      className="p-1.5 text-gray-400 hover:text-red-500 rounded-lg hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                      title="Delete"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Modal */}
      {showCreateModal && (
        <RuleModal
          title="Add Rule"
          initialData={{
            icon: '📌',
            ruleNumber: sortedRules.length > 0 ? sortedRules[sortedRules.length - 1].ruleNumber + 1 : 1,
            title: '',
            description: '',
          }}
          onClose={() => setShowCreateModal(false)}
          onSave={(data) => createMutation.mutate(data)}
          isPending={createMutation.isPending}
        />
      )}

      {/* Edit Modal */}
      {editingRule && (
        <RuleModal
          title="Edit Rule"
          initialData={{
            icon: editingRule.icon,
            ruleNumber: editingRule.ruleNumber,
            title: editingRule.title,
            description: editingRule.description,
          }}
          onClose={() => setEditingRule(null)}
          onSave={(data) => updateMutation.mutate({ id: editingRule.id, ...data })}
          isPending={updateMutation.isPending}
          hideRuleNumber
        />
      )}
    </div>
  );
}

function RuleModal({
  title,
  initialData,
  onClose,
  onSave,
  isPending,
  hideRuleNumber,
}: {
  title: string;
  initialData: { icon: string; ruleNumber: number; title: string; description: string };
  onClose: () => void;
  onSave: (data: { icon: string; ruleNumber: number; title: string; description: string }) => void;
  isPending: boolean;
  hideRuleNumber?: boolean;
}) {
  const [icon, setIcon] = useState(initialData.icon);
  const [ruleNumber, setRuleNumber] = useState(initialData.ruleNumber);
  const [ruleTitle, setRuleTitle] = useState(initialData.title);
  const [description, setDescription] = useState(initialData.description);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({ icon, ruleNumber, title: ruleTitle, description });
  };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-2xl max-w-lg w-full mx-4 p-4 md:p-6">
        <h3 className="text-[20px] font-semibold mb-5 text-gray-900 dark:text-white">{title}</h3>
        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Icon & Rule Number row */}
          <div className="flex gap-4">
            <div>
              <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Icon</label>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                  className="w-12 h-12 text-2xl border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] hover:bg-gray-50 dark:hover:bg-white/[0.08] transition-colors flex items-center justify-center"
                >
                  {icon}
                </button>
                {showEmojiPicker && (
                  <div className="absolute top-full left-0 mt-2 p-3 bg-white dark:bg-[#2c2c2e] rounded-xl border border-black/[0.08] dark:border-white/[0.12] shadow-lg z-10 grid grid-cols-5 gap-1.5 w-48">
                    {EMOJI_OPTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          setIcon(emoji);
                          setShowEmojiPicker(false);
                        }}
                        className={`w-8 h-8 text-lg rounded-lg flex items-center justify-center hover:bg-gray-100 dark:hover:bg-white/[0.1] transition-colors ${
                          icon === emoji ? 'bg-blue-100 dark:bg-blue-500/20' : ''
                        }`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {!hideRuleNumber && (
              <div className="flex-1">
                <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Rule Number</label>
                <input
                  type="number"
                  value={ruleNumber}
                  onChange={(e) => setRuleNumber(Number(e.target.value))}
                  min={1}
                  className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
            )}
          </div>

          {/* Title */}
          <div>
            <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Title</label>
            <input
              type="text"
              value={ruleTitle}
              onChange={(e) => setRuleTitle(e.target.value)}
              required
              placeholder="e.g., Be Respectful"
              className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Description</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
              rows={3}
              placeholder="Describe the rule in detail..."
              className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-none"
            />
          </div>

          {/* Preview */}
          <div className="p-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
            <p className="text-[11px] font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-2">Preview</p>
            <p className="text-[14px] text-gray-900 dark:text-white">
              {icon} <strong>{ruleTitle || 'Rule Title'}</strong>
            </p>
            <p className="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5">
              {description || 'Rule description will appear here...'}
            </p>
          </div>

          {/* Buttons */}
          <div className="flex gap-3 justify-end pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 text-[15px] font-medium text-gray-600 dark:text-gray-300 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isPending || !ruleTitle || !description}
              className="px-5 py-2.5 text-[15px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors disabled:opacity-50"
            >
              {isPending ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
