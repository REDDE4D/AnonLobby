import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getRejectionReasons,
  createRejectionReason,
  updateRejectionReason,
  toggleRejectionReason,
  deleteRejectionReason,
  getRejectionReasonStats,
  getUnmappedCustomReasons,
  mapCustomReasonToPreset,
  type RejectionReason,
  type UnmappedCustomReason,
} from '../api/client';

type TabId = 'manage' | 'map-custom';

const tabs: { id: TabId; label: string }[] = [
  { id: 'manage', label: 'Manage Reasons' },
  { id: 'map-custom', label: 'Map Custom Reasons' },
];

export default function RejectionReasonsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = (searchParams.get('tab') as TabId) || 'manage';

  const setTab = (tabId: TabId) => {
    const newParams = new URLSearchParams();
    newParams.set('tab', tabId);
    setSearchParams(newParams);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
          Rejection Reasons
        </h1>
        <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">
          Manage standard reasons and map custom entries
        </p>
      </div>

      {/* Tab Bar */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-1.5 flex gap-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setTab(tab.id)}
            className={`flex-1 px-4 py-2.5 text-[14px] font-medium rounded-xl transition-all duration-200 ${
              activeTab === tab.id
                ? 'bg-blue-500 text-white shadow-lg shadow-blue-500/25'
                : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {activeTab === 'manage' && <ManageReasonsTab />}
      {activeTab === 'map-custom' && <MapCustomReasonsTab />}
    </div>
  );
}

// ============================================================
// Manage Reasons Tab (existing functionality)
// ============================================================

function ManageReasonsTab() {
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const [newText, setNewText] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['rejection-reasons-all'],
    queryFn: () => getRejectionReasons(true),
  });

  const { data: statsData } = useQuery({
    queryKey: ['rejection-reason-stats'],
    queryFn: getRejectionReasonStats,
  });

  const createMutation = useMutation({
    mutationFn: createRejectionReason,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] });
      setShowCreate(false);
      setNewText('');
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, text }: { id: number; text: string }) => updateRejectionReason(id, text),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] });
      setEditingId(null);
    },
  });

  const toggleMutation = useMutation({
    mutationFn: toggleRejectionReason,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteRejectionReason,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] });
      queryClient.invalidateQueries({ queryKey: ['rejection-reason-stats'] });
      setDeleteConfirm(null);
    },
  });

  const reasons = data?.reasons || [];
  const stats = statsData?.stats || [];
  const activeCount = reasons.filter((r) => r.isActive).length;

  const getUsageCount = (reason: RejectionReason): number => {
    const stat = stats.find((s) => s.id === reason.id);
    return stat?.usage_count || 0;
  };

  if (isLoading) {
    return (
      <div className="animate-pulse space-y-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-16 bg-gray-200 dark:bg-white/10 rounded-2xl" />
        ))}
      </div>
    );
  }

  return (
    <>
      {/* Header row with add button */}
      <div className="flex items-center justify-between">
        <p className="text-[15px] text-gray-500 dark:text-gray-400">
          {activeCount} active of {reasons.length} total (max 10 active)
        </p>
        <button
          onClick={() => setShowCreate(true)}
          disabled={activeCount >= 10}
          className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors text-[14px] font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Add Reason
        </button>
      </div>

      {/* Create form */}
      {showCreate && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-5">
          <h3 className="text-[15px] font-semibold text-gray-900 dark:text-white mb-3">New Rejection Reason</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (newText.length >= 3) createMutation.mutate(newText);
            }}
            className="flex gap-3"
          >
            <input
              type="text"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="Enter rejection reason (3-200 characters)"
              minLength={3}
              maxLength={200}
              className="flex-1 px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              autoFocus
            />
            <button
              type="submit"
              disabled={newText.length < 3 || createMutation.isPending}
              className="px-5 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 text-[14px] font-medium transition-colors disabled:opacity-50"
            >
              {createMutation.isPending ? 'Adding...' : 'Add'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowCreate(false);
                setNewText('');
              }}
              className="px-4 py-2.5 text-gray-500 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl text-[14px] font-medium transition-colors"
            >
              Cancel
            </button>
          </form>
          {createMutation.isError && (
            <p className="text-[13px] text-red-500 mt-2">
              {(createMutation.error as any)?.response?.data?.error || 'Failed to create reason'}
            </p>
          )}
        </div>
      )}

      {/* Reasons list */}
      {reasons.length === 0 ? (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-12 text-center">
          <div className="w-16 h-16 bg-gray-100 dark:bg-white/[0.06] rounded-2xl flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
            </svg>
          </div>
          <p className="text-[15px] text-gray-500 dark:text-gray-400">No rejection reasons configured</p>
          <p className="text-[13px] text-gray-400 dark:text-gray-500 mt-1">Add reasons to standardize approval rejections</p>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-100 dark:border-white/[0.06]">
                <th className="text-left px-5 py-3 text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Reason</th>
                <th className="text-center px-5 py-3 text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-24">Status</th>
                <th className="text-center px-5 py-3 text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-24">Used</th>
                <th className="text-right px-5 py-3 text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-36">Actions</th>
              </tr>
            </thead>
            <tbody>
              {reasons.map((reason) => {
                const usageCount = getUsageCount(reason);
                return (
                  <tr
                    key={reason.id}
                    className={`border-b border-gray-50 dark:border-white/[0.04] last:border-0 ${
                      !reason.isActive ? 'opacity-60' : ''
                    }`}
                  >
                    <td className="px-5 py-3.5">
                      {editingId === reason.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (editText.length >= 3) {
                              updateMutation.mutate({ id: reason.id, text: editText });
                            }
                          }}
                          className="flex gap-2"
                        >
                          <input
                            type="text"
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            minLength={3}
                            maxLength={200}
                            className="flex-1 px-3 py-1.5 border border-black/[0.08] dark:border-white/[0.12] rounded-lg bg-white dark:bg-[#2c2c2e] text-[14px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                            autoFocus
                          />
                          <button
                            type="submit"
                            disabled={editText.length < 3 || updateMutation.isPending}
                            className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-[13px] font-medium hover:bg-blue-700 disabled:opacity-50"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="px-3 py-1.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10 rounded-lg text-[13px]"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <span className="text-[14px] text-gray-900 dark:text-white">{reason.text}</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-center">
                      <span className={`px-2 py-0.5 text-[11px] font-medium rounded-md ${
                        reason.isActive
                          ? 'bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400'
                          : 'bg-gray-100 dark:bg-white/[0.08] text-gray-500 dark:text-gray-400'
                      }`}>
                        {reason.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-center">
                      <span className="text-[14px] tabular-nums text-gray-600 dark:text-gray-400">{usageCount}</span>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-1 justify-end">
                        {editingId !== reason.id && (
                          <>
                            <button
                              onClick={() => toggleMutation.mutate(reason.id)}
                              disabled={toggleMutation.isPending}
                              className={`p-1.5 rounded-lg transition-colors ${
                                reason.isActive
                                  ? 'text-green-500 hover:bg-green-50 dark:hover:bg-green-500/10'
                                  : 'text-gray-400 hover:bg-gray-50 dark:hover:bg-white/10'
                              }`}
                              title={reason.isActive ? 'Deactivate' : 'Activate'}
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                {reason.isActive ? (
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                ) : (
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.878 9.878L3 3m6.878 6.878L21 21" />
                                )}
                              </svg>
                            </button>
                            <button
                              onClick={() => {
                                setEditingId(reason.id);
                                setEditText(reason.text);
                              }}
                              className="p-1.5 text-gray-400 hover:text-blue-500 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-500/10 transition-colors"
                              title="Edit"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                              </svg>
                            </button>
                            {deleteConfirm === reason.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => deleteMutation.mutate(reason.id)}
                                  disabled={deleteMutation.isPending}
                                  className="px-2 py-1 text-[12px] font-medium text-red-600 bg-red-50 dark:bg-red-500/10 rounded-lg hover:bg-red-100 dark:hover:bg-red-500/20"
                                >
                                  Delete
                                </button>
                                <button
                                  onClick={() => setDeleteConfirm(null)}
                                  className="px-2 py-1 text-[12px] font-medium text-gray-500 bg-gray-50 dark:bg-white/[0.06] rounded-lg"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => setDeleteConfirm(reason.id)}
                                className="p-1.5 text-gray-400 hover:text-red-500 rounded-lg hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                                title="Delete"
                              >
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                </svg>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Usage stats */}
      {stats.length > 0 && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[17px] font-semibold mb-4 text-gray-900 dark:text-white">Usage Statistics</h2>
          <div className="space-y-3">
            {stats.map((stat, idx) => (
              <div key={idx} className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[14px] text-gray-900 dark:text-white truncate">
                      {stat.reason_text}
                    </span>
                    {stat.is_custom && (
                      <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-gray-100 dark:bg-white/[0.08] text-gray-500 dark:text-gray-400">
                        Custom
                      </span>
                    )}
                  </div>
                  <div className="h-2 bg-gray-100 dark:bg-white/[0.08] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-red-400 to-red-600 rounded-full transition-all duration-500"
                      style={{ width: `${Math.max(stat.percentage, 2)}%` }}
                    />
                  </div>
                </div>
                <div className="text-right shrink-0 w-20">
                  <span className="text-[14px] font-semibold tabular-nums text-gray-900 dark:text-white">
                    {stat.usage_count}
                  </span>
                  <span className="text-[12px] text-gray-400 dark:text-gray-500 ml-1">
                    ({stat.percentage.toFixed(0)}%)
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

// ============================================================
// Map Custom Reasons Tab (new feature)
// ============================================================

function MapCustomReasonsTab() {
  const queryClient = useQueryClient();
  const [mappingTarget, setMappingTarget] = useState<UnmappedCustomReason | null>(null);
  const [selectedPreset, setSelectedPreset] = useState<{ id: number; text: string } | null>(null);

  const { data: reasonsData } = useQuery({
    queryKey: ['rejection-reasons-all'],
    queryFn: () => getRejectionReasons(true),
  });

  const { data, isLoading } = useQuery({
    queryKey: ['unmapped-custom-reasons'],
    queryFn: getUnmappedCustomReasons,
  });

  const mapMutation = useMutation({
    mutationFn: ({ customText, presetReasonId }: { customText: string; presetReasonId: number }) =>
      mapCustomReasonToPreset(customText, presetReasonId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['unmapped-custom-reasons'] });
      queryClient.invalidateQueries({ queryKey: ['rejection-reason-stats'] });
      queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] });
      setSelectedPreset(null);
      setMappingTarget(null);
    },
  });

  const closeModal = () => {
    if (mapMutation.isPending) return;
    setSelectedPreset(null);
    setMappingTarget(null);
    mapMutation.reset();
  };

  const unmapped = data?.unmappedReasons || [];
  const allReasons = reasonsData?.reasons || [];

  if (isLoading) {
    return (
      <div className="animate-pulse space-y-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-16 bg-gray-200 dark:bg-white/10 rounded-2xl" />
        ))}
      </div>
    );
  }

  // Empty state
  if (unmapped.length === 0) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-12 text-center">
        <div className="w-16 h-16 bg-green-50 dark:bg-green-500/10 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <svg className="w-8 h-8 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
        <p className="text-[15px] text-gray-500 dark:text-gray-400">All custom rejection reasons have been mapped</p>
        <p className="text-[13px] text-gray-400 dark:text-gray-500 mt-1">New custom reasons will appear here when used</p>
      </div>
    );
  }

  // No preset reasons to map to
  if (allReasons.length === 0) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-12 text-center">
        <div className="w-16 h-16 bg-amber-50 dark:bg-amber-500/10 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <svg className="w-8 h-8 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
          </svg>
        </div>
        <p className="text-[15px] text-gray-500 dark:text-gray-400">No standard rejection reasons exist yet</p>
        <p className="text-[13px] text-gray-400 dark:text-gray-500 mt-1">Create standard reasons in the &quot;Manage Reasons&quot; tab first</p>
      </div>
    );
  }

  // Build sorted presets for the modal (only computed when modal is open)
  const sortedPresets = mappingTarget
    ? (() => {
        const scoreMap = new Map(
          mappingTarget.suggestions.map((s) => [s.presetId, s.score])
        );
        return [...allReasons]
          .sort((a, b) => {
            const scoreA = scoreMap.get(a.id) || 0;
            const scoreB = scoreMap.get(b.id) || 0;
            if (scoreB !== scoreA) return scoreB - scoreA;
            return a.text.localeCompare(b.text);
          })
          .map((r) => ({ ...r, score: scoreMap.get(r.id) }));
      })()
    : [];

  return (
    <>
      {/* Unmapped custom reasons list */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-gray-100 dark:border-white/[0.06]">
              <th className="text-left px-5 py-3 text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Custom Reason</th>
              <th className="text-center px-5 py-3 text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-24">Used</th>
              <th className="text-left px-5 py-3 text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-56">Best Match</th>
              <th className="text-right px-5 py-3 text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-28">Action</th>
            </tr>
          </thead>
          <tbody>
            {unmapped.map((item) => {
              const topSuggestion = item.suggestions[0];
              return (
                <tr
                  key={item.reasonText}
                  className="border-b border-gray-50 dark:border-white/[0.04] last:border-0"
                >
                  <td className="px-5 py-3.5">
                    <span className="text-[14px] text-gray-900 dark:text-white">{item.reasonText}</span>
                  </td>
                  <td className="px-5 py-3.5 text-center">
                    <span className="text-[14px] tabular-nums text-gray-600 dark:text-gray-400">
                      {item.usageCount}
                    </span>
                  </td>
                  <td className="px-5 py-3.5">
                    {topSuggestion ? (
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] text-gray-700 dark:text-gray-300 truncate">
                          {topSuggestion.presetText}
                        </span>
                        <MatchBadge score={topSuggestion.score} />
                      </div>
                    ) : (
                      <span className="text-[13px] text-gray-400 dark:text-gray-500 italic">No match found</span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <button
                      onClick={() => { setMappingTarget(item); setSelectedPreset(null); }}
                      className="px-3 py-1.5 text-[13px] font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-500/20 transition-colors"
                    >
                      Map
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mapping modal */}
      {mappingTarget && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={closeModal}>
          <div
            className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-xl w-full max-w-lg max-h-[80vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal header */}
            <div className="p-5 border-b border-black/[0.04] dark:border-white/[0.08] shrink-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[17px] font-semibold text-gray-900 dark:text-white">
                    {selectedPreset ? 'Confirm Mapping' : 'Select Standard Reason'}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-gray-400 mt-1">
                    <span className="font-medium text-gray-700 dark:text-gray-200">&quot;{mappingTarget.reasonText}&quot;</span>
                    {' '}&mdash; {mappingTarget.usageCount} record{mappingTarget.usageCount !== 1 ? 's' : ''}
                  </p>
                </div>
                <button
                  onClick={closeModal}
                  className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-lg hover:bg-gray-100 dark:hover:bg-white/10 transition-colors shrink-0"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {/* Step indicators */}
              <div className="flex items-center gap-2 mt-3">
                <div className={`flex items-center gap-1.5 text-[12px] font-medium ${
                  !selectedPreset ? 'text-blue-600 dark:text-blue-400' : 'text-gray-400 dark:text-gray-500'
                }`}>
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    !selectedPreset
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-200 dark:bg-white/10 text-gray-500 dark:text-gray-400'
                  }`}>1</span>
                  Select
                </div>
                <svg className="w-4 h-4 text-gray-300 dark:text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
                <div className={`flex items-center gap-1.5 text-[12px] font-medium ${
                  selectedPreset ? 'text-blue-600 dark:text-blue-400' : 'text-gray-400 dark:text-gray-500'
                }`}>
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                    selectedPreset
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-200 dark:bg-white/10 text-gray-500 dark:text-gray-400'
                  }`}>2</span>
                  Confirm
                </div>
              </div>
            </div>

            {/* Modal body */}
            {!selectedPreset ? (
              /* Step 1: Select preset reason */
              <div className="p-3 overflow-y-auto flex-1">
                <div className="space-y-1.5">
                  {sortedPresets.map((reason) => (
                    <button
                      key={reason.id}
                      onClick={() => setSelectedPreset({ id: reason.id, text: reason.text })}
                      className="w-full flex items-center justify-between px-4 py-3 rounded-xl border border-black/[0.04] dark:border-white/[0.06] hover:bg-blue-50 dark:hover:bg-blue-500/10 hover:border-blue-200 dark:hover:border-blue-500/20 transition-colors text-left"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[14px] text-gray-900 dark:text-white truncate">
                          {reason.text}
                        </span>
                        {!reason.isActive && (
                          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-gray-100 dark:bg-white/[0.08] text-gray-500 dark:text-gray-400 shrink-0">
                            Inactive
                          </span>
                        )}
                        {reason.score !== undefined && reason.score > 0.1 && (
                          <MatchBadge score={reason.score} showLabel />
                        )}
                      </div>
                      <svg className="w-4 h-4 text-gray-300 dark:text-gray-600 shrink-0 ml-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              /* Step 2: Confirm mapping */
              <div className="p-5 flex-1">
                <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 rounded-xl p-4 mb-5">
                  <p className="text-[14px] text-amber-800 dark:text-amber-300">
                    This will map <span className="font-semibold">{mappingTarget.usageCount}</span> record{mappingTarget.usageCount !== 1 ? 's' : ''} and cannot be undone.
                  </p>
                </div>

                <div className="space-y-3">
                  <div>
                    <p className="text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">From (custom)</p>
                    <p className="text-[15px] text-gray-900 dark:text-white px-3 py-2 bg-gray-50 dark:bg-white/[0.04] rounded-lg">{mappingTarget.reasonText}</p>
                  </div>
                  <div className="flex justify-center">
                    <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" />
                    </svg>
                  </div>
                  <div>
                    <p className="text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">To (standard)</p>
                    <p className="text-[15px] text-gray-900 dark:text-white px-3 py-2 bg-blue-50 dark:bg-blue-500/10 rounded-lg border border-blue-200 dark:border-blue-500/20">{selectedPreset.text}</p>
                  </div>
                </div>

                {mapMutation.isError && (
                  <p className="text-[13px] text-red-500 mt-4">
                    {(mapMutation.error as any)?.response?.data?.error || 'Failed to map reason'}
                  </p>
                )}
              </div>
            )}

            {/* Modal footer */}
            <div className="p-4 border-t border-black/[0.04] dark:border-white/[0.08] flex justify-between shrink-0">
              {selectedPreset ? (
                <>
                  <button
                    onClick={() => { setSelectedPreset(null); mapMutation.reset(); }}
                    disabled={mapMutation.isPending}
                    className="px-4 py-2.5 text-[14px] font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 rounded-xl transition-colors"
                  >
                    Back
                  </button>
                  <button
                    onClick={() =>
                      mapMutation.mutate({
                        customText: mappingTarget.reasonText,
                        presetReasonId: selectedPreset.id,
                      })
                    }
                    disabled={mapMutation.isPending}
                    className="px-5 py-2.5 bg-blue-600 text-white rounded-xl text-[14px] font-medium hover:bg-blue-700 transition-colors disabled:opacity-50"
                  >
                    {mapMutation.isPending ? 'Mapping...' : 'Confirm Mapping'}
                  </button>
                </>
              ) : (
                <>
                  <div />
                  <button
                    onClick={closeModal}
                    className="px-4 py-2.5 text-[14px] font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10 rounded-xl transition-colors"
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function MatchBadge({ score, showLabel }: { score: number; showLabel?: boolean }) {
  const pct = Math.round(score * 100);
  const colorClass =
    score >= 0.6
      ? 'bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400'
      : score >= 0.3
        ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400'
        : 'bg-gray-100 dark:bg-white/[0.08] text-gray-500 dark:text-gray-400';

  return (
    <span className={`px-1.5 py-0.5 text-[10px] font-medium rounded shrink-0 ${colorClass}`}>
      {pct}%{showLabel ? ' match' : ''}
    </span>
  );
}
