// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { getModerationCases, getMediaProxyUrl } from '../api/client';
import type { ModerationCase } from '../api/client';
import { useBot } from '../context/BotContext';
import CaseDetailModal from '../components/moderation/CaseDetailModal';
import { PageHeader } from '../components/ui';

export default function CasesPage() {
  const { currentBot } = useBot();
  const botId = currentBot?.id;
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedCase, setSelectedCase] = useState<{ type: 'warning' | 'ban'; id: number } | null>(null);

  // Parse URL params
  const params = useMemo(() => ({
    page: parseInt(searchParams.get('page') || '1'),
    type: searchParams.get('type') || 'all',
    search: searchParams.get('search') || '',
    dateFrom: searchParams.get('dateFrom') || '',
    dateTo: searchParams.get('dateTo') || '',
    hasEvidence: searchParams.get('hasEvidence') || '',
    sortField: searchParams.get('sortField') || 'created_at',
    sortDirection: (searchParams.get('sortDirection') || 'desc') as 'asc' | 'desc',
  }), [searchParams]);

  const limit = 25;

  const updateParams = useCallback((updates: Record<string, string | number | undefined>) => {
    const newParams = new URLSearchParams(searchParams);
    Object.entries(updates).forEach(([key, value]) => {
      if (value !== undefined && value !== '' && value !== 0) {
        newParams.set(key, String(value));
      } else {
        newParams.delete(key);
      }
    });
    setSearchParams(newParams, { replace: true });
  }, [searchParams, setSearchParams]);

  const { data, isLoading } = useQuery({
    queryKey: ['moderation-cases', params, botId],
    queryFn: () => getModerationCases({
      page: params.page,
      limit,
      type: params.type !== 'all' ? params.type : undefined,
      search: params.search || undefined,
      dateFrom: params.dateFrom || undefined,
      dateTo: params.dateTo || undefined,
      hasEvidence: params.hasEvidence || undefined,
      sortField: params.sortField,
      sortDirection: params.sortDirection,
    }),
    enabled: !!botId,
  });

  const cases = data?.cases || [];
  const total = data?.total || 0;
  const totalPages = Math.ceil(total / limit);

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const formatTime = (dateStr: string) => {
    const d = new Date(dateStr);
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <>
      <div className="p-4 md:p-6 max-w-7xl mx-auto">
        {/* Header */}
        <div className="mb-6">
          <PageHeader
            title="Moderation Cases"
            description="Review warnings and bans with evidence for appeals"
            accentColor="var(--color-section-content)"
          />
        </div>

        {/* Filters */}
        <div className="glass-panel rounded-xl p-4 mb-4">
          <div className="flex flex-wrap gap-3">
            {/* Type filter */}
            <select
              value={params.type}
              onChange={(e) => updateParams({ type: e.target.value, page: 1 })}
              className="px-3 py-2 rounded-lg border border-[var(--color-border-default)] bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] text-[13px]"
            >
              <option value="all">All Cases</option>
              <option value="warning">Warnings</option>
              <option value="ban">Bans</option>
            </select>

            {/* Evidence filter */}
            <select
              value={params.hasEvidence}
              onChange={(e) => updateParams({ hasEvidence: e.target.value, page: 1 })}
              className="px-3 py-2 rounded-lg border border-[var(--color-border-default)] bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] text-[13px]"
            >
              <option value="">All Evidence</option>
              <option value="true">With Evidence</option>
              <option value="false">Without Evidence</option>
            </select>

            {/* Search */}
            <input
              type="text"
              placeholder="Search user or reason..."
              value={params.search}
              onChange={(e) => updateParams({ search: e.target.value, page: 1 })}
              className="px-3 py-2 rounded-lg border border-[var(--color-border-default)] bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] text-[13px] min-w-[200px]"
            />

            {/* Date from */}
            <input
              type="date"
              value={params.dateFrom}
              onChange={(e) => updateParams({ dateFrom: e.target.value, page: 1 })}
              className="px-3 py-2 rounded-lg border border-[var(--color-border-default)] bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] text-[13px]"
            />

            {/* Date to */}
            <input
              type="date"
              value={params.dateTo}
              onChange={(e) => updateParams({ dateTo: e.target.value, page: 1 })}
              className="px-3 py-2 rounded-lg border border-[var(--color-border-default)] bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] text-[13px]"
            />
          </div>
        </div>

        {/* Results count */}
        <div className="flex items-center justify-between mb-3">
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            {total} case{total !== 1 ? 's' : ''} found
          </p>
          <div className="flex items-center gap-2">
            <label className="text-[12px] text-[var(--color-text-tertiary)]">Sort:</label>
            <select
              value={`${params.sortField}_${params.sortDirection}`}
              onChange={(e) => {
                const [field, dir] = e.target.value.split('_');
                updateParams({ sortField: field, sortDirection: dir });
              }}
              className="px-2 py-1 rounded border border-[var(--color-border-default)] bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] text-[12px]"
            >
              <option value="created_at_desc">Newest first</option>
              <option value="created_at_asc">Oldest first</option>
            </select>
          </div>
        </div>

        {/* Cases list */}
        <div className="glass-panel rounded-xl overflow-hidden">
          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-600 border-t-transparent"></div>
            </div>
          ) : cases.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-[14px] text-[var(--color-text-secondary)]">No cases found</p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--color-border-default)]">
              {cases.map((c: ModerationCase) => (
                <button
                  key={`${c.caseType}-${c.actionId}`}
                  onClick={() => setSelectedCase({ type: c.caseType, id: c.actionId })}
                  className="w-full text-left p-4 hover:bg-[var(--color-surface-hover)] transition-colors flex items-center gap-4"
                >
                  {/* Evidence thumbnail */}
                  <div className="flex-shrink-0 w-12 h-12 rounded-lg overflow-hidden bg-[var(--color-surface-tertiary)] flex items-center justify-center">
                    {c.hasEvidence && c.evidence?.fileId && ['photo', 'video', 'animation', 'video_note', 'sticker'].includes(c.evidence.messageType || '') ? (
                      <img
                        src={getMediaProxyUrl(c.evidence.fileId)}
                        alt=""
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          (e.target as HTMLImageElement).style.display = 'none';
                          (e.target as HTMLImageElement).parentElement!.innerHTML = '<svg class="w-5 h-5 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>';
                        }}
                      />
                    ) : c.hasEvidence && c.evidence?.messageType === 'text' ? (
                      <svg className="w-5 h-5 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                      </svg>
                    ) : (
                      <svg className="w-5 h-5 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
                      </svg>
                    )}
                  </div>

                  {/* Case info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        c.caseType === 'ban'
                          ? 'bg-red-100 text-red-700 bg-red-500/15 text-red-400'
                          : 'bg-amber-500/15 text-amber-400'
                      }`}>
                        {c.caseType === 'ban' ? 'BAN' : 'WARN'}
                      </span>
                      <span className="text-[14px] font-medium text-[var(--color-text-primary)] truncate">
                        {c.userAlias || 'Unknown'}
                      </span>
                      {c.hasEvidence && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-green-100 text-green-700 bg-green-500/15 text-green-400">
                          Evidence
                        </span>
                      )}
                    </div>
                    <p className="text-[13px] text-[var(--color-text-secondary)] truncate">
                      {c.reason}
                    </p>
                  </div>

                  {/* Right side: moderator and date */}
                  <div className="flex-shrink-0 text-right hidden sm:block">
                    <p className="text-[13px] text-[var(--color-text-secondary)]">
                      {c.moderatorAlias || 'System'}
                    </p>
                    <p className="text-[12px] text-[var(--color-text-tertiary)]">
                      {formatDate(c.createdAt)}
                    </p>
                    <p className="text-[11px] text-[var(--color-text-tertiary)]">
                      {formatTime(c.createdAt)}
                    </p>
                  </div>

                  {/* Chevron */}
                  <svg className="w-4 h-4 text-[var(--color-text-tertiary)] flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between mt-4">
            <p className="text-[13px] text-[var(--color-text-secondary)]">
              Page {params.page} of {totalPages}
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => updateParams({ page: params.page - 1 })}
                disabled={params.page <= 1}
                className="px-3 py-1.5 rounded-lg border border-[var(--color-border-default)] bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] text-[13px] disabled:opacity-50 disabled:cursor-not-allowed hover:bg-[var(--color-surface-hover)] transition-colors"
              >
                Previous
              </button>
              <button
                onClick={() => updateParams({ page: params.page + 1 })}
                disabled={params.page >= totalPages}
                className="px-3 py-1.5 rounded-lg border border-[var(--color-border-default)] bg-[var(--color-surface-secondary)] text-[var(--color-text-primary)] text-[13px] disabled:opacity-50 disabled:cursor-not-allowed hover:bg-[var(--color-surface-hover)] transition-colors"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Case Detail Modal */}
      {selectedCase && (
        <CaseDetailModal
          caseType={selectedCase.type}
          actionId={selectedCase.id}
          botId={botId}
          onClose={() => setSelectedCase(null)}
        />
      )}
    </>
  );
}
