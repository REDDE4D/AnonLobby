// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Topic Mapping Review Modal
 * Allows manual review and adjustment of detected forum topic mappings
 */

import { useState, useEffect } from 'react';
import { TOPIC_CONFIG } from '../../config/forumTopics';
import type { AdminGroupValidationResult } from '../../types/telegram';

interface TopicMappingReviewModalProps {
 isOpen: boolean;
 validation: AdminGroupValidationResult;
 onClose: () => void;
 onConfirm: (mappings: Record<string, string>) => void;
}

interface DetectedTopic {
 key: string;
 name: string;
 topicId: number;
}

export function TopicMappingReviewModal({
 isOpen,
 validation,
 onClose,
 onConfirm,
}: TopicMappingReviewModalProps) {
 const [mappings, setMappings] = useState<Record<string, string>>({});
 const [allDetectedTopics, setAllDetectedTopics] = useState<DetectedTopic[]>([]);

 // Initialize mappings and collect all detected topics
 useEffect(() => {
 if (isOpen && validation.existingTopics) {
 const initialMappings: Record<string, string> = {};
 const detected: DetectedTopic[] = [];

 // Collect all detected topics
 Object.entries(validation.existingTopics).forEach(([key, result]) => {
 if (result.found && result.topicId) {
 const config = TOPIC_CONFIG[key];
 if (config) {
 detected.push({
 key,
 name: result.topicName || config.name,
 topicId: result.topicId,
 });

 // Set initial mapping
 initialMappings[config.envVar] = String(result.topicId);
 }
 }
 });

 setAllDetectedTopics(detected);
 setMappings(initialMappings);
 }
 }, [isOpen, validation]);

 if (!isOpen) return null;

 const handleMappingChange = (envVar: string, topicId: string) => {
 setMappings((prev) => ({
 ...prev,
 [envVar]: topicId,
 }));
 };

 const handleConfirm = () => {
 onConfirm(mappings);
 onClose();
 };

 return (
 <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
 <div className="glass-panel rounded-2xl shadow-[var(--shadow-xl)] w-full max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
 {/* Header */}
 <div className="px-6 py-4 border-b border-[var(--color-border-default)]">
 <h2 className="text-[20px] font-semibold text-[var(--color-text-primary)]">
 Review Topic Mappings
 </h2>
 <p className="text-[14px] text-[var(--color-text-secondary)] mt-1">
 Verify the detected forum topics are mapped to the correct bot configuration
 </p>
 </div>

 {/* Content */}
 <div className="flex-1 overflow-y-auto p-6">
 {/* Info box */}
 <div className="mb-6 p-4 bg-blue-500/10 border border-blue-200 rounded-xl">
 <p className="text-[13px] text-blue-400">
 <strong>Note:</strong> The system detected {allDetectedTopics.length} forum{' '}
 {allDetectedTopics.length === 1 ? 'topic' : 'topics'} based on name matching. Please
 verify each mapping is correct before applying.
 </p>
 </div>

 {/* Mapping list */}
 <div className="space-y-4">
 {Object.entries(TOPIC_CONFIG).map(([key, config]) => {
 const currentMapping = mappings[config.envVar];

 return (
 <div
 key={key}
 className="p-4 rounded-xl border-2 border-white/[0.06] bg-white/[0.04]"
 >
 <div className="flex items-start gap-4">
 {/* Icon */}
 <div className="flex-shrink-0 text-2xl">{config.icon}</div>

 {/* Content */}
 <div className="flex-1 min-w-0">
 <div className="flex items-center gap-2 mb-1">
 <h3 className="text-[14px] font-semibold text-[var(--color-text-primary)]">
 {config.name}
 </h3>
 {currentMapping && (
 <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-green-500/10 bg-green-500/15 text-green-400 border border-green-500/20">
 Mapped
 </span>
 )}
 </div>
 <p className="text-[13px] text-[var(--color-text-secondary)] mb-2">
 {config.description}
 </p>
 <div className="text-[11px] text-[var(--color-text-secondary)]">
 Env Variable: <span className="font-mono">{config.envVar}</span>
 </div>
 </div>

 {/* Dropdown */}
 <div className="flex-shrink-0 w-64">
 <label className="block text-[11px] font-medium text-[var(--color-text-primary)] mb-1">
 Map to Topic
 </label>
 <select
 value={currentMapping || ''}
 onChange={(e) => handleMappingChange(config.envVar, e.target.value)}
 className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] text-[13px] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 >
 <option value="">-- Not Mapped --</option>
 {allDetectedTopics.map((topic) => (
 <option key={topic.topicId} value={String(topic.topicId)}>
 {topic.name} (ID: {topic.topicId})
 </option>
 ))}
 </select>
 </div>
 </div>
 </div>
 );
 })}
 </div>

 {/* Summary */}
 <div className="mt-6 p-4 bg-white/[0.02] rounded-xl">
 <div className="flex items-center justify-between text-[13px]">
 <span className="text-[var(--color-text-primary)]">
 {Object.keys(mappings).length} of {Object.keys(TOPIC_CONFIG).length} topics mapped
 </span>
 <span className="text-[var(--color-text-secondary)]">
 {allDetectedTopics.length} topics detected
 </span>
 </div>
 </div>
 </div>

 {/* Footer */}
 <div className="px-6 py-4 bg-[var(--color-surface-secondary)] border-t border-[var(--color-border-default)]">
 <div className="flex items-center justify-end gap-3">
 <button
 onClick={onClose}
 className="px-4 py-2 text-[14px] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={handleConfirm}
 className="px-4 py-2 text-[14px] font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-xl transition-colors"
 >
 Confirm & Apply Mappings
 </button>
 </div>
 </div>
 </div>
 </div>
 );
}

export default TopicMappingReviewModal;
