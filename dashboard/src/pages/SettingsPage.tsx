// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { getSettings, updateSetting, refreshSettings } from '../api/client';
import { resetAllQuotas } from '../api/userApi';
import { useAuth } from '../context/AuthContext';
import type { Setting } from '../types';
import { SettingsTree } from '../components/settings/SettingsTree';
import { SettingsList } from '../components/settings/SettingsList';
import { AdminGroupCard } from '../components/settings/AdminGroupCard';
import { PageHeader, Card, Button } from '../components/ui';

export default function SettingsPage() {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const [selectedCategory, setSelectedCategory] = useState<string>('quotas');
  const [search, setSearch] = useState('');
  const [showResetAllConfirm, setShowResetAllConfirm] = useState(false);
  const [resetAllConfirmText, setResetAllConfirmText] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: getSettings,
  });

  const updateMutation = useMutation({
    mutationFn: ({ key, value }: { key: string; value: any }) => updateSetting(key, value),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['settings'] }),
  });
  const refreshMutation = useMutation({
    mutationFn: refreshSettings,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['settings'] }),
  });
  const resetAllQuotasMutation = useMutation({
    mutationFn: () => resetAllQuotas(),
    onSuccess: (result) => {
      setShowResetAllConfirm(false);
      setResetAllConfirmText('');
      alert(`Weekly quota reset for ${result.count} user${result.count !== 1 ? 's' : ''}.`);
    },
    onError: (error: Error) => alert(`Failed to reset all quotas: ${error.message}`),
  });

  // Flatten the grouped API response into a single Setting[] for SettingsList,
  // and ensure each row carries its category (the API populates it per-row,
  // but if any row is missing it, fall back to the dictionary key).
  const flatSettings = useMemo<Setting[]>(() => {
    if (!data?.settings) return [];
    const out: Setting[] = [];
    for (const [category, rows] of Object.entries(data.settings)) {
      for (const r of rows) out.push({ ...r, category: r.category ?? category });
    }
    return out;
  }, [data]);

  const settingCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of flatSettings) {
      const c = s.category ?? '';
      if (!c) continue;
      counts[c] = (counts[c] ?? 0) + 1;
    }
    return counts;
  }, [flatSettings]);

  if (!isAdmin) return <Navigate to="/dashboard" replace />;
  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500" />
      </div>
    );
  }

  const handleSave = (key: string, value: any) => updateMutation.mutate({ key, value });
  // When the user types into search, drop the category filter so SettingsList
  // searches across the whole flat list. Re-engaging the tree (clicking a
  // category) re-applies category filtering automatically because clicking
  // sets selectedCategory and the search box is unchanged — but for parity
  // with the plan, the displayed categoryId is `'all'` while search is active.
  const effectiveCategoryId = search ? 'all' : selectedCategory;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Configure bot behavior and operator infrastructure"
        accentColor="var(--color-section-admin)"
        actions={
          <Button
            onClick={() => refreshMutation.mutate()}
            isLoading={refreshMutation.isPending}
            size="lg"
          >
            {refreshMutation.isPending ? 'Refreshing...' : 'Refresh Cache'}
          </Button>
        }
      />

      <Card padding="none" className="overflow-hidden">
        <div className="flex flex-col md:flex-row min-h-[60vh]">
          <SettingsTree
            selectedCategory={selectedCategory}
            onSelect={setSelectedCategory}
            settingCounts={settingCounts}
          />
          <main className="flex-1 overflow-y-auto">
            <header className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-4">
              <h2 className="text-lg font-semibold">
                {search ? 'Searching all categories' : null}
              </h2>
              <input
                type="search"
                placeholder="Search settings…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="ml-auto rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-3 py-1.5 text-sm w-64"
              />
            </header>
            {effectiveCategoryId === 'groups' && (
              <div className="p-4">
                <AdminGroupCard />
              </div>
            )}
            <SettingsList
              settings={flatSettings}
              categoryId={effectiveCategoryId}
              search={search}
              onSave={handleSave}
              isSaving={updateMutation.isPending}
            />
          </main>
        </div>
      </Card>

      {/* Maintenance — preserved from previous version */}
      <Card padding="lg" className="border-red-500/20 bg-red-500/[0.02]">
        <div className="space-y-3">
          <div>
            <h3 className="text-[16px] font-semibold text-[var(--color-text-primary)]">Maintenance</h3>
            <p className="text-[13px] text-[var(--color-text-secondary)] mt-1">
              One-shot recovery actions. Use after extended downtime to prevent the daily quota-enforcement job from auto-banning active users.
            </p>
          </div>
          <Button
            variant="danger"
            onClick={() => setShowResetAllConfirm(true)}
            disabled={resetAllQuotasMutation.isPending}
          >
            Reset All Weekly Quotas
          </Button>
        </div>
      </Card>

      {showResetAllConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="glass-panel rounded-2xl p-6 max-w-md w-full mx-4 shadow-[var(--shadow-xl)]">
            <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">
              Reset All Weekly Quotas
            </h3>
            <p className="text-[var(--color-text-secondary)] mb-3">
              This resets the weekly media counter and the 7-day window for <strong>every non-banned user</strong>.
              Use this after the bot has been offline long enough that the daily enforcement job would otherwise ban
              active users. This action cannot be undone.
            </p>
            <p className="text-[13px] text-[var(--color-text-secondary)] mb-2">
              Type <code className="px-1 py-0.5 bg-[var(--color-surface-tertiary)] rounded">RESET ALL</code> to confirm:
            </p>
            <input
              type="text"
              value={resetAllConfirmText}
              onChange={(e) => setResetAllConfirmText(e.target.value)}
              className="w-full px-3 py-2 mb-4 text-[14px] bg-white/[0.04] border border-white/[0.08] rounded-lg focus:ring-2 focus:ring-red-500/50 text-white outline-none"
              placeholder="RESET ALL"
            />
            <div className="flex justify-end gap-3">
              <button
                onClick={() => { setShowResetAllConfirm(false); setResetAllConfirmText(''); }}
                className="px-4 py-2 text-[14px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => resetAllQuotasMutation.mutate()}
                disabled={resetAllConfirmText !== 'RESET ALL' || resetAllQuotasMutation.isPending}
                className="px-4 py-2 text-[14px] font-medium bg-red-500 text-white rounded-xl hover:bg-red-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {resetAllQuotasMutation.isPending ? 'Resetting...' : 'Reset All Quotas'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
