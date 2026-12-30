// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Crosspost Protection Page
 * Settings for cross-bot duplicate media detection and an events log of detections.
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useBot } from '../context/BotContext';
import {
  getCrosspostSettings,
  updateCrosspostSettings,
  getCrosspostLog,
  type CrosspostSettings,
  type CrosspostEvent,
} from '../api/crosspostApi';
import { PageHeader, Card, Button, Select, Input, Badge, EmptyState, Tooltip } from '../components/ui';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MEDIA_TYPES = [
  { value: 'photo', label: 'Photos' },
  { value: 'video', label: 'Videos' },
  { value: 'animation', label: 'GIFs / Animations' },
  { value: 'document', label: 'Documents' },
  { value: 'sticker', label: 'Stickers' },
  { value: 'video_note', label: 'Video Notes' },
  { value: 'voice', label: 'Voice Messages' },
  { value: 'audio', label: 'Audio' },
];

const ACTION_OPTIONS = [
  { value: 'block_and_ban', label: 'Block & Ban' },
  { value: 'block_only', label: 'Block Only' },
  { value: 'alert_only', label: 'Alert Only' },
];

const FAIL_MODE_OPTIONS = [
  { value: 'open', label: 'Open (allow on failure)' },
  { value: 'closed', label: 'Closed (block on failure)' },
];

const DEFAULT_SETTINGS: CrosspostSettings = {
  enabled: false,
  timeWindowSeconds: 300,
  action: 'block_and_ban',
  failMode: 'open',
  checkedTypes: ['photo', 'video', 'animation', 'document'],
};

const PAGE_SIZE = 20;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatRelativeTime(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diffMs = now - then;

  if (diffMs < 0) return 'just now';

  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 60) return `${seconds}s ago`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;

  return new Date(dateStr).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function truncateId(id: string, len = 12): string {
  return id.length > len ? id.slice(0, len) + '...' : id;
}

// ---------------------------------------------------------------------------
// Settings Section
// ---------------------------------------------------------------------------

function SettingsSection({ botId }: { botId: string }) {
  const queryClient = useQueryClient();

  const { data: remoteSettings, isLoading, isError } = useQuery({
    queryKey: ['crosspost-settings', botId],
    queryFn: () => getCrosspostSettings(botId),
    retry: 1,
  });

  // Local draft state
  const [draft, setDraft] = useState<CrosspostSettings>(DEFAULT_SETTINGS);
  const [initialised, setInitialised] = useState(false);

  // Sync remote -> draft when data arrives
  useEffect(() => {
    if (remoteSettings) {
      setDraft(remoteSettings);
      setInitialised(true);
    } else if (isError) {
      // Server returned error (e.g. no settings yet) -- use defaults
      setDraft(DEFAULT_SETTINGS);
      setInitialised(true);
    }
  }, [remoteSettings, isError]);

  const saveMutation = useMutation({
    mutationFn: (settings: Partial<CrosspostSettings>) =>
      updateCrosspostSettings(botId, settings),
    onSuccess: (saved) => {
      queryClient.setQueryData(['crosspost-settings', botId], saved);
      setDraft(saved);
    },
  });

  const hasChanges = useMemo(() => {
    if (!initialised) return false;
    const baseline = remoteSettings ?? DEFAULT_SETTINGS;
    return JSON.stringify(draft) !== JSON.stringify(baseline);
  }, [draft, remoteSettings, initialised]);

  const handleToggleEnabled = () => setDraft((d) => ({ ...d, enabled: !d.enabled }));

  const handleTypeToggle = (type: string) => {
    setDraft((d) => {
      const has = d.checkedTypes.includes(type);
      return {
        ...d,
        checkedTypes: has
          ? d.checkedTypes.filter((t) => t !== type)
          : [...d.checkedTypes, type],
      };
    });
  };

  const handleSave = () => {
    saveMutation.mutate(draft);
  };

  // Loading skeleton
  if (isLoading) {
    return (
      <Card padding="md">
        <div className="animate-pulse space-y-4">
          <div className="h-5 w-40 bg-[var(--color-surface-tertiary)] rounded" />
          <div className="h-8 w-full bg-[var(--color-surface-tertiary)] rounded" />
          <div className="h-8 w-full bg-[var(--color-surface-tertiary)] rounded" />
          <div className="h-8 w-2/3 bg-[var(--color-surface-tertiary)] rounded" />
        </div>
      </Card>
    );
  }

  return (
    <Card padding="md">
      <div className="flex items-center justify-between mb-6">
        <h3 className="text-lg font-semibold text-[var(--color-text-primary)]">
          Crosspost Detection Settings
        </h3>
        <Button
          variant="primary"
          size="sm"
          disabled={!hasChanges}
          isLoading={saveMutation.isPending}
          onClick={handleSave}
        >
          Save
        </Button>
      </div>

      {saveMutation.isError && (
        <div className="mb-4 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px]">
          Failed to save settings. Please try again.
        </div>
      )}

      <div className="space-y-6">
        {/* Enable toggle */}
        <div className="flex items-center justify-between">
          <div>
            <label className="block text-sm font-medium text-[var(--color-text-primary)]">
              Enable Crosspost Detection
            </label>
            <p className="text-[12px] text-[var(--color-text-tertiary)] mt-0.5">
              Detect and act on media posted to multiple bots simultaneously.
            </p>
          </div>
          <button
            onClick={handleToggleEnabled}
            className={`relative w-[51px] h-[31px] rounded-full transition-colors duration-200 shrink-0 ${
              draft.enabled ? 'bg-green-500' : 'bg-[var(--color-surface-tertiary)]'
            }`}
          >
            <span
              className={`absolute top-[2px] left-[2px] w-[27px] h-[27px] bg-[var(--color-surface-primary)] rounded-full shadow transition-transform duration-200 ${
                draft.enabled ? 'translate-x-[20px]' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Time window */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Time Window (seconds)"
            type="number"
            min={10}
            max={3600}
            value={draft.timeWindowSeconds}
            onChange={(e) =>
              setDraft((d) => ({ ...d, timeWindowSeconds: Math.max(1, parseInt(e.target.value) || 0) }))
            }
            helperText="Media sent within this window across bots will be flagged."
          />

          <Select
            label="Action"
            options={ACTION_OPTIONS}
            value={draft.action}
            onChange={(e) =>
              setDraft((d) => ({
                ...d,
                action: e.target.value as CrosspostSettings['action'],
              }))
            }
          />
        </div>

        {/* Fail mode */}
        <Select
          label="Fail Mode"
          options={FAIL_MODE_OPTIONS}
          value={draft.failMode}
          onChange={(e) =>
            setDraft((d) => ({
              ...d,
              failMode: e.target.value as CrosspostSettings['failMode'],
            }))
          }
        />
        <p className="text-[12px] text-[var(--color-text-tertiary)] -mt-4">
          {draft.failMode === 'closed'
            ? 'If the crosspost check fails or times out, media will be blocked (safer).'
            : 'If the crosspost check fails or times out, media will be allowed through.'}
        </p>

        {/* Media types */}
        <div>
          <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-2">
            Checked Media Types
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {MEDIA_TYPES.map((mt) => {
              const checked = draft.checkedTypes.includes(mt.value);
              return (
                <button
                  key={mt.value}
                  type="button"
                  onClick={() => handleTypeToggle(mt.value)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-[13px] transition-colors ${
                    checked
                      ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-300'
                      : 'border-white/[0.08] bg-white/[0.02] text-[var(--color-text-secondary)] hover:bg-white/[0.04]'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                      checked ? 'border-indigo-500 bg-indigo-500' : 'border-white/20 bg-transparent'
                    }`}
                  >
                    {checked && (
                      <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                      </svg>
                    )}
                  </span>
                  {mt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Events Log Section
// ---------------------------------------------------------------------------

function EventsLogSection({ botId }: { botId: string }) {
  const [offset, setOffset] = useState(0);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['crosspost-log', botId, offset],
    queryFn: () => getCrosspostLog({ botId, limit: PAGE_SIZE, offset }),
    refetchInterval: 30_000,
    retry: 1,
  });

  const events = data?.events ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;

  const handleCopyId = useCallback((id: string) => {
    navigator.clipboard.writeText(id).catch(() => {});
  }, []);

  const goPage = (page: number) => {
    setOffset((page - 1) * PAGE_SIZE);
  };

  return (
    <Card padding="md">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold text-[var(--color-text-primary)]">
          Crosspost Events
        </h3>
        {total > 0 && (
          <Badge variant="info" size="sm">
            {total} event{total !== 1 ? 's' : ''}
          </Badge>
        )}
      </div>

      {isLoading && (
        <div className="animate-pulse space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-14 bg-[var(--color-surface-tertiary)] rounded-xl" />
          ))}
        </div>
      )}

      {isError && (
        <div className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px]">
          Failed to load crosspost events.
        </div>
      )}

      {!isLoading && !isError && events.length === 0 && (
        <EmptyState
          title="No crosspost events detected"
          description="When crosspost detections occur, they will appear here."
          icon={
            <div className="w-16 h-16 rounded-full bg-white/[0.05] flex items-center justify-center">
              <svg className="w-8 h-8 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
              </svg>
            </div>
          }
        />
      )}

      {!isLoading && !isError && events.length > 0 && (
        <>
          {/* Table */}
          <div className="overflow-x-auto -mx-4 md:-mx-6">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-left text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="px-4 md:px-6 py-2">Time</th>
                  <th className="px-4 md:px-6 py-2">File ID</th>
                  <th className="px-4 md:px-6 py-2">Bots Involved</th>
                  <th className="px-4 md:px-6 py-2">Senders</th>
                  <th className="px-4 md:px-6 py-2">Action</th>
                  <th className="px-4 md:px-6 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev) => (
                  <EventRow key={ev._id} event={ev} onCopyId={handleCopyId} />
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between mt-4 pt-4 border-t border-white/[0.06]">
              <span className="text-[12px] text-slate-500">
                Page {currentPage} of {totalPages}
              </span>
              <div className="flex gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={currentPage <= 1}
                  onClick={() => goPage(currentPage - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={currentPage >= totalPages}
                  onClick={() => goPage(currentPage + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Event Row
// ---------------------------------------------------------------------------

function EventRow({
  event,
  onCopyId,
}: {
  event: CrosspostEvent;
  onCopyId: (id: string) => void;
}) {
  const actionBadgeVariant = (() => {
    switch (event.action_taken) {
      case 'block_and_ban':
        return 'danger' as const;
      case 'block_only':
        return 'warning' as const;
      case 'alert_only':
        return 'info' as const;
      default:
        return 'neutral' as const;
    }
  })();

  const actionLabel = (() => {
    switch (event.action_taken) {
      case 'block_and_ban':
        return 'Block & Ban';
      case 'block_only':
        return 'Block Only';
      case 'alert_only':
        return 'Alert Only';
      default:
        return event.action_taken;
    }
  })();

  const allSucceeded = event.enforcement_results.every(
    (r) => !r.error
  );
  const anyErrors = event.enforcement_results.some((r) => r.error);

  return (
    <tr className="border-b border-white/[0.04] hover:bg-white/[0.02] transition-colors">
      <td className="px-4 md:px-6 py-3 text-[var(--color-text-secondary)] whitespace-nowrap">
        <Tooltip content={new Date(event.detected_at).toLocaleString()}>
          <span>{formatRelativeTime(event.detected_at)}</span>
        </Tooltip>
      </td>
      <td className="px-4 md:px-6 py-3">
        <Tooltip content={event.file_unique_id}>
          <button
            onClick={() => onCopyId(event.file_unique_id)}
            className="font-mono text-[12px] text-indigo-300 hover:text-indigo-200 transition-colors cursor-pointer"
            title="Click to copy"
          >
            {truncateId(event.file_unique_id)}
          </button>
        </Tooltip>
      </td>
      <td className="px-4 md:px-6 py-3">
        <div className="flex flex-wrap gap-1">
          {event.bots_involved.map((bot) => (
            <Badge key={bot.bot_id} variant="neutral" size="sm">
              {bot.bot_name}
            </Badge>
          ))}
        </div>
      </td>
      <td className="px-4 md:px-6 py-3 text-[var(--color-text-secondary)]">
        {event.bots_involved.map((b) => b.sender_telegram_id).join(', ')}
      </td>
      <td className="px-4 md:px-6 py-3">
        <Badge variant={actionBadgeVariant} size="sm">
          {actionLabel}
        </Badge>
      </td>
      <td className="px-4 md:px-6 py-3">
        {allSucceeded ? (
          <Badge variant="success" size="sm" dot>
            OK
          </Badge>
        ) : anyErrors ? (
          <Tooltip
            content={event.enforcement_results
              .filter((r) => r.error)
              .map((r) => `${r.bot_id}: ${r.error}`)
              .join('; ')}
          >
            <span>
              <Badge variant="danger" size="sm" dot>
                Errors
              </Badge>
            </span>
          </Tooltip>
        ) : (
          <Badge variant="neutral" size="sm">
            --
          </Badge>
        )}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Page Component
// ---------------------------------------------------------------------------

export default function CrosspostProtectionPage() {
  const { currentBot } = useBot();
  const botId = currentBot?.id;

  if (!botId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Crosspost Protection"
          accentColor="var(--color-section-content)"
        />
        <Card padding="md">
          <p className="text-[var(--color-text-secondary)] text-[14px]">
            Please select a bot to manage crosspost protection settings.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Crosspost Protection"
        description="Detect and prevent duplicate media posted across multiple lobbies."
        accentColor="var(--color-section-content)"
      />
      <SettingsSection botId={botId} />
      <EventsLogSection botId={botId} />
    </div>
  );
}
