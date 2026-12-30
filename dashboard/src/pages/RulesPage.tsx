// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
 getRules,
 createRule,
 updateRule,
 toggleRule,
 deleteRuleApi,
 reorderRules,
 copyRulesToBot,
 type Rule,
 type CopyRulesResult,
} from '../api/client';
import { useBot } from '../context/BotContext';
import { PageHeader } from '../components/ui';

const EMOJI_OPTIONS = [
 '📌', '📜', '🚫', '⚠️', '🔒', '🛡️', '💬', '📷', '🔞', '👤',
 '🤝', '📢', '🎯', '✅', '❌', '🔔', '💡', '🏷️', '📋', '⚖️',
];

export default function RulesPage() {
 const queryClient = useQueryClient();
 const { bots, currentBot, isMultiBot } = useBot();
 const [showCreateModal, setShowCreateModal] = useState(false);
 const [editingRule, setEditingRule] = useState<Rule | null>(null);
 const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);
 const [showCopyModal, setShowCopyModal] = useState(false);
 const [showImportModal, setShowImportModal] = useState(false);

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
 <PageHeader title="Rules" accentColor="var(--color-section-content)" />
 <div className="animate-pulse space-y-4">
 {[1, 2, 3].map((i) => (
 <div key={i} className="h-24 bg-[var(--color-surface-tertiary)] rounded-2xl" />
 ))}
 </div>
 </div>
 );
 }

 const sortedRules = [...rules].sort((a, b) => a.ruleNumber - b.ruleNumber);

 return (
 <div className="space-y-6">
 <PageHeader
 title="Rules"
 description={`${rules.length} rule${rules.length !== 1 ? 's' : ''} configured`}
 accentColor="var(--color-section-content)"
 actions={
 <div className="flex items-center gap-2">
 {isMultiBot && rules.length > 0 && (
 <button
 onClick={() => setShowCopyModal(true)}
 className="flex items-center gap-2 px-4 py-2.5 border border-[var(--color-border-default)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors text-[14px] font-medium"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" />
 </svg>
 Copy to Bot
 </button>
 )}
 {isMultiBot && (
 <button
 onClick={() => setShowImportModal(true)}
 className="flex items-center gap-2 px-4 py-2.5 border border-[var(--color-border-default)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors text-[14px] font-medium"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3" />
 </svg>
 Import from Bot
 </button>
 )}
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
 }
 />

 {/* Rules List */}
 {sortedRules.length === 0 ? (
 <div className="glass-panel rounded-2xl p-12 text-center">
 <div className="w-16 h-16 bg-[var(--color-surface-tertiary)] rounded-2xl flex items-center justify-center mx-auto mb-4">
 <svg className="w-8 h-8 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
 </svg>
 </div>
 <p className="text-[15px] text-[var(--color-text-secondary)]">No rules configured yet</p>
 <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">Add your first rule to get started</p>
 </div>
 ) : (
 <div className="space-y-3">
 {sortedRules.map((rule, idx) => (
 <div
 key={rule.id}
 className={`glass-panel rounded-2xl p-5 transition-opacity ${
 !rule.isActive ? 'opacity-60' : ''
 }`}
 >
 <div className="flex items-start gap-4">
 {/* Rule number & icon */}
 <div className="flex flex-col items-center gap-1">
 <span className="text-[11px] font-semibold text-[var(--color-text-tertiary)]">#{rule.ruleNumber}</span>
 <span className="text-2xl">{rule.icon}</span>
 </div>

 {/* Content */}
 <div className="flex-1 min-w-0">
 <div className="flex items-center gap-2 mb-1">
 <h3 className="text-[15px] font-semibold text-[var(--color-text-primary)]">{rule.title}</h3>
 {!rule.isActive && (
 <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)]">
 Inactive
 </span>
 )}
 </div>
 <p className="text-[14px] text-[var(--color-text-secondary)] leading-relaxed">{rule.description}</p>
 </div>

 {/* Actions */}
 <div className="flex items-center gap-1.5 shrink-0">
 {/* Move up/down */}
 <button
 onClick={() => moveRule(rule, 'up')}
 disabled={idx === 0 || reorderMutation.isPending}
 className="p-1.5 text-[var(--color-text-tertiary)] hover:text-[var(--color-text-secondary)] disabled:opacity-30 rounded-lg hover:bg-black/5 transition-colors"
 title="Move up"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
 </svg>
 </button>
 <button
 onClick={() => moveRule(rule, 'down')}
 disabled={idx === sortedRules.length - 1 || reorderMutation.isPending}
 className="p-1.5 text-[var(--color-text-tertiary)] hover:text-[var(--color-text-secondary)] disabled:opacity-30 rounded-lg hover:bg-black/5 transition-colors"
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
 ? 'text-green-500 hover:bg-green-500/10'
 : 'text-[var(--color-text-tertiary)] hover:bg-[var(--color-surface-secondary)]'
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
 className="p-1.5 text-[var(--color-text-tertiary)] hover:text-blue-500 rounded-lg hover:bg-blue-500/10 transition-colors"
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
 className="px-2 py-1 text-[12px] font-medium text-red-600 bg-red-500/10 rounded-lg hover:bg-red-500/20 transition-colors"
 >
 Confirm
 </button>
 <button
 onClick={() => setDeleteConfirm(null)}
 className="px-2 py-1 text-[12px] font-medium text-[var(--color-text-secondary)] bg-[var(--color-surface-secondary)] rounded-lg hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Cancel
 </button>
 </div>
 ) : (
 <button
 onClick={() => setDeleteConfirm(rule.id)}
 className="p-1.5 text-[var(--color-text-tertiary)] hover:text-red-500 rounded-lg hover:bg-red-500/10 transition-colors"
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

 {/* Copy Rules Modal */}
 {showCopyModal && currentBot && (
 <CopyRulesModal
 sourceBotId={currentBot.id}
 sourceBotName={currentBot.lobbyName || currentBot.name}
 rulesCount={rules.length}
 otherBots={bots.filter(b => b.id !== currentBot.id && b.status === 'connected')}
 onClose={() => setShowCopyModal(false)}
 />
 )}

 {/* Import Rules Modal */}
 {showImportModal && currentBot && (
 <ImportRulesModal
 currentBotId={currentBot.id}
 currentBotName={currentBot.lobbyName || currentBot.name}
 otherBots={bots.filter(b => b.id !== currentBot.id)}
 onClose={() => setShowImportModal(false)}
 />
 )}
 </div>
 );
}

function CopyRulesModal({
 sourceBotId,
 sourceBotName,
 rulesCount,
 otherBots,
 onClose,
}: {
 sourceBotId: string;
 sourceBotName: string;
 rulesCount: number;
 otherBots: { id: string; name: string; lobbyName?: string; status: string }[];
 onClose: () => void;
}) {
 const [targetBotId, setTargetBotId] = useState('');
 const [replaceExisting, setReplaceExisting] = useState(false);
 const [result, setResult] = useState<CopyRulesResult | null>(null);

 const copyMutation = useMutation({
 mutationFn: () => copyRulesToBot(sourceBotId, targetBotId, replaceExisting),
 onSuccess: (data) => setResult(data),
 });

 if (otherBots.length === 0) {
 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-3">Copy Rules</h3>
 <p className="text-[14px] text-[var(--color-text-secondary)]">No other connected bots available to copy rules to.</p>
 <div className="flex justify-end mt-5">
 <button onClick={onClose} className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors">
 Close
 </button>
 </div>
 </div>
 </div>
 );
 }

 // Result view
 if (result) {
 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-4">
 {result.summary.failed === 0 ? 'Rules Copied' : 'Copy Complete'}
 </h3>

 <div className="flex items-center gap-3 mb-4">
 <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
 result.summary.failed === 0
 ? 'bg-green-500/10'
 : 'bg-amber-500/10'
 }`}>
 {result.summary.failed === 0 ? (
 <svg className="w-6 h-6 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
 </svg>
 ) : (
 <svg className="w-6 h-6 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
 )}
 </div>
 <div>
 <p className="text-[14px] text-[var(--color-text-primary)]">
 <span className="font-semibold">{result.summary.succeeded}</span> of {result.summary.total} rules copied
 </p>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">
 {result.sourceBotName} → {result.targetBotName}
 </p>
 </div>
 </div>

 {result.summary.failed > 0 && (
 <div className="space-y-1.5 mb-4 max-h-40 overflow-y-auto">
 {result.results.filter(r => !r.success).map((r) => (
 <div key={r.ruleNumber} className="flex items-center gap-2 px-3 py-2 bg-red-500/10 rounded-lg">
 <span className="text-[13px] text-red-400">
 #{r.ruleNumber} {r.title}: {r.error}
 </span>
 </div>
 ))}
 </div>
 )}

 <div className="flex justify-end">
 <button onClick={onClose} className="px-5 py-2.5 text-[14px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors">
 Done
 </button>
 </div>
 </div>
 </div>
 );
 }

 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-1">Copy Rules to Another Bot</h3>
 <p className="text-[13px] text-[var(--color-text-secondary)] mb-5">
 Copy {rulesCount} rule{rulesCount !== 1 ? 's' : ''} from <span className="font-medium text-[var(--color-text-primary)]">{sourceBotName}</span>
 </p>

 {/* Target bot selector */}
 <div className="mb-4">
 <label className="block text-[13px] text-[var(--color-text-secondary)] mb-2">Target Bot</label>
 <div className="space-y-2">
 {otherBots.map((bot) => (
 <button
 key={bot.id}
 onClick={() => setTargetBotId(bot.id)}
 className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border text-left transition-all ${
 targetBotId === bot.id
 ? 'border-blue-500 bg-blue-500/10'
 : 'border-[var(--color-border-default)] hover:bg-[var(--color-surface-tertiary)]'
 }`}
 >
 <div className={`w-2.5 h-2.5 rounded-full shrink-0 ${
 targetBotId === bot.id ? 'bg-blue-500' : 'bg-[var(--color-border-strong)]'
 }`} />
 <span className="text-[14px] text-[var(--color-text-primary)] font-medium">
 {bot.lobbyName || bot.name}
 </span>
 </button>
 ))}
 </div>
 </div>

 {/* Replace option */}
 <label className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[var(--color-surface-secondary)] mb-5 cursor-pointer">
 <input
 type="checkbox"
 checked={replaceExisting}
 onChange={(e) => setReplaceExisting(e.target.checked)}
 className="w-4 h-4 rounded border-[var(--color-border-strong)] text-blue-600 focus:ring-blue-500/40"
 />
 <div>
 <span className="text-[14px] text-[var(--color-text-primary)] font-medium">Replace existing rules</span>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">Delete all rules on the target bot before copying</p>
 </div>
 </label>

 {copyMutation.isError && (
 <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 mb-4">
 <p className="text-[13px] text-red-400">
 {(copyMutation.error as any)?.response?.data?.error || 'Failed to copy rules'}
 </p>
 </div>
 )}

 {/* Actions */}
 <div className="flex gap-3 justify-end">
 <button
 onClick={onClose}
 disabled={copyMutation.isPending}
 className="px-5 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={() => copyMutation.mutate()}
 disabled={!targetBotId || copyMutation.isPending}
 className="px-5 py-2.5 text-[14px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors disabled:opacity-50"
 >
 {copyMutation.isPending ? 'Copying...' : 'Copy Rules'}
 </button>
 </div>
 </div>
 </div>
 );
}

function ImportRulesModal({
 currentBotId,
 currentBotName,
 otherBots,
 onClose,
}: {
 currentBotId: string;
 currentBotName: string;
 otherBots: { id: string; name: string; lobbyName?: string; status: string }[];
 onClose: () => void;
}) {
 const [sourceBotId, setSourceBotId] = useState('');
 const [replaceExisting, setReplaceExisting] = useState(false);
 const [result, setResult] = useState<CopyRulesResult | null>(null);

 const queryClient = useQueryClient();
 const importMutation = useMutation({
 mutationFn: () => copyRulesToBot(sourceBotId, currentBotId, replaceExisting),
 onSuccess: (data) => {
 setResult(data);
 queryClient.invalidateQueries({ queryKey: ['rules'] });
 },
 });

 if (otherBots.length === 0) {
 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-3">Import Rules</h3>
 <p className="text-[14px] text-[var(--color-text-secondary)]">No other connected bots available to import rules from.</p>
 <div className="flex justify-end mt-5">
 <button onClick={onClose} className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors">
 Close
 </button>
 </div>
 </div>
 </div>
 );
 }

 if (result) {
 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-4">
 {result.summary.failed === 0 ? 'Rules Imported' : 'Import Complete'}
 </h3>

 <div className="flex items-center gap-3 mb-4">
 <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
 result.summary.failed === 0
 ? 'bg-green-500/10'
 : 'bg-amber-500/10'
 }`}>
 {result.summary.failed === 0 ? (
 <svg className="w-6 h-6 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
 </svg>
 ) : (
 <svg className="w-6 h-6 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
 )}
 </div>
 <div>
 <p className="text-[14px] text-[var(--color-text-primary)]">
 <span className="font-semibold">{result.summary.succeeded}</span> of {result.summary.total} rules imported
 </p>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">
 {result.sourceBotName} → {result.targetBotName}
 </p>
 </div>
 </div>

 {result.summary.failed > 0 && (
 <div className="space-y-1.5 mb-4 max-h-40 overflow-y-auto">
 {result.results.filter(r => !r.success).map((r) => (
 <div key={r.ruleNumber} className="flex items-center gap-2 px-3 py-2 bg-red-500/10 rounded-lg">
 <span className="text-[13px] text-red-400">
 #{r.ruleNumber} {r.title}: {r.error}
 </span>
 </div>
 ))}
 </div>
 )}

 <div className="flex justify-end">
 <button onClick={onClose} className="px-5 py-2.5 text-[14px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors">
 Done
 </button>
 </div>
 </div>
 </div>
 );
 }

 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-1">Import Rules from Another Bot</h3>
 <p className="text-[13px] text-[var(--color-text-secondary)] mb-5">
 Import rules into <span className="font-medium text-[var(--color-text-primary)]">{currentBotName}</span> from another bot
 </p>

 {/* Source bot selector */}
 <div className="mb-4">
 <label className="block text-[13px] text-[var(--color-text-secondary)] mb-2">Source Bot</label>
 <div className="space-y-2">
 {otherBots.map((bot) => (
 <button
 key={bot.id}
 onClick={() => setSourceBotId(bot.id)}
 className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border text-left transition-all ${
 sourceBotId === bot.id
 ? 'border-blue-500 bg-blue-500/10'
 : 'border-[var(--color-border-default)] hover:bg-[var(--color-surface-tertiary)]'
 }`}
 >
 <div className={`w-2.5 h-2.5 rounded-full shrink-0 ${
 sourceBotId === bot.id ? 'bg-blue-500' : 'bg-[var(--color-border-strong)]'
 }`} />
 <span className="text-[14px] text-[var(--color-text-primary)] font-medium">
 {bot.lobbyName || bot.name}
 </span>
 </button>
 ))}
 </div>
 </div>

 {/* Replace option */}
 <label className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[var(--color-surface-secondary)] mb-5 cursor-pointer">
 <input
 type="checkbox"
 checked={replaceExisting}
 onChange={(e) => setReplaceExisting(e.target.checked)}
 className="w-4 h-4 rounded border-[var(--color-border-strong)] text-blue-600 focus:ring-blue-500/40"
 />
 <div>
 <span className="text-[14px] text-[var(--color-text-primary)] font-medium">Replace existing rules</span>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">Delete all rules on this bot before importing</p>
 </div>
 </label>

 {importMutation.isError && (
 <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 mb-4">
 <p className="text-[13px] text-red-400">
 {(importMutation.error as any)?.response?.data?.error || 'Failed to import rules'}
 </p>
 </div>
 )}

 {/* Actions */}
 <div className="flex gap-3 justify-end">
 <button
 onClick={onClose}
 disabled={importMutation.isPending}
 className="px-5 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={() => importMutation.mutate()}
 disabled={!sourceBotId || importMutation.isPending}
 className="px-5 py-2.5 text-[14px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors disabled:opacity-50"
 >
 {importMutation.isPending ? 'Importing...' : 'Import Rules'}
 </button>
 </div>
 </div>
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
 <div className="glass-panel rounded-2xl shadow-2xl max-w-lg w-full mx-4 p-4 md:p-6">
 <h3 className="text-[20px] font-semibold mb-5 text-[var(--color-text-primary)]">{title}</h3>
 <form onSubmit={handleSubmit} className="space-y-5">
 {/* Icon & Rule Number row */}
 <div className="flex gap-4">
 <div>
 <label className="block text-[13px] text-[var(--color-text-secondary)] mb-2">Icon</label>
 <div className="relative">
 <button
 type="button"
 onClick={() => setShowEmojiPicker(!showEmojiPicker)}
 className="w-12 h-12 text-2xl border border-white/[0.08] rounded-xl bg-[var(--color-surface-tertiary)] hover:bg-[var(--color-surface-secondary)] transition-colors flex items-center justify-center"
 >
 {icon}
 </button>
 {showEmojiPicker && (
 <div className="absolute top-full left-0 mt-2 p-3 bg-[var(--color-surface-tertiary)] rounded-xl border border-white/[0.08] shadow-[var(--shadow-lg)] z-10 grid grid-cols-5 gap-1.5 w-48">
 {EMOJI_OPTIONS.map((emoji) => (
 <button
 key={emoji}
 type="button"
 onClick={() => {
 setIcon(emoji);
 setShowEmojiPicker(false);
 }}
 className={`w-8 h-8 text-lg rounded-lg flex items-center justify-center hover:bg-[var(--color-surface-tertiary)] transition-colors ${
 icon === emoji ? 'bg-blue-500/15' : ''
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
 <label className="block text-[13px] text-[var(--color-text-secondary)] mb-2">Rule Number</label>
 <input
 type="number"
 value={ruleNumber}
 onChange={(e) => setRuleNumber(Number(e.target.value))}
 min={1}
 className="w-full px-4 py-2.5 border border-white/[0.08] rounded-xl bg-[var(--color-surface-tertiary)] text-[15px] text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
 />
 </div>
 )}
 </div>

 {/* Title */}
 <div>
 <label className="block text-[13px] text-[var(--color-text-secondary)] mb-2">Title</label>
 <input
 type="text"
 value={ruleTitle}
 onChange={(e) => setRuleTitle(e.target.value)}
 required
 placeholder="e.g., Be Respectful"
 className="w-full px-4 py-2.5 border border-white/[0.08] rounded-xl bg-[var(--color-surface-tertiary)] text-[15px] text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
 />
 </div>

 {/* Description */}
 <div>
 <label className="block text-[13px] text-[var(--color-text-secondary)] mb-2">Description</label>
 <textarea
 value={description}
 onChange={(e) => setDescription(e.target.value)}
 required
 rows={3}
 placeholder="Describe the rule in detail..."
 className="w-full px-4 py-2.5 border border-white/[0.08] rounded-xl bg-[var(--color-surface-tertiary)] text-[15px] text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40 resize-none"
 />
 </div>

 {/* Preview */}
 <div className="p-3 bg-white/[0.02] rounded-xl">
 <p className="text-[11px] font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider mb-2">Preview</p>
 <p className="text-[14px] text-[var(--color-text-primary)]">
 {icon} <strong>{ruleTitle || 'Rule Title'}</strong>
 </p>
 <p className="text-[13px] text-[var(--color-text-secondary)] mt-0.5">
 {description || 'Rule description will appear here...'}
 </p>
 </div>

 {/* Buttons */}
 <div className="flex gap-3 justify-end pt-2">
 <button
 type="button"
 onClick={onClose}
 className="px-5 py-2.5 text-[15px] font-medium text-[var(--color-text-secondary)] hover:bg-black/5 rounded-xl transition-colors"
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
