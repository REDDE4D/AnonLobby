// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Federation Management Page
 * Super-admin only — create and manage lobby federations.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';
import { PageHeader, Card, Button, Badge, Input, Modal, EmptyState } from '../components/ui';
import * as federationApi from '../api/federationApi';
import type { FederationGroup, FederationSettings } from '../api/federationApi';

export default function FederationPage() {
  const { isSuperAdmin } = useAuth();
  const { bots } = useBot();
  const queryClient = useQueryClient();

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState<FederationGroup | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
  const [error, setError] = useState('');

  // Fetch federation groups
  const { data: groups, isLoading } = useQuery({
    queryKey: ['federations'],
    queryFn: federationApi.getFederationGroups,
  });

  // Delete mutation
  const deleteMutation = useMutation({
    mutationFn: federationApi.deleteFederationGroup,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['federations'] });
      setShowDeleteConfirm(null);
    },
  });

  if (!isSuperAdmin) {
    return (
      <div className="space-y-6">
        <PageHeader title="Federation" accentColor="var(--color-section-admin)" />
        <Card>
          <p className="text-center text-[var(--color-text-secondary)]">
            Only super-admins can manage federations.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Federation"
        description="Link multiple bots as separate lobbies with shared administration"
        accentColor="var(--color-section-admin)"
        actions={
          <Button onClick={() => setShowCreateModal(true)} variant="primary">
            Create Federation
          </Button>
        }
      />

      {isLoading && (
        <Card>
          <div className="flex justify-center py-8">
            <div className="spinner" />
          </div>
        </Card>
      )}

      {!isLoading && (!groups || groups.length === 0) && (
        <EmptyState
          title="No Federations"
          description="Create a federation to link multiple bots together. Users are split across bots with shared moderation."
        />
      )}

      {groups && groups.length > 0 && (
        <div className="space-y-4">
          {groups.map((group) => (
            <FederationCard
              key={group._id}
              group={group}
              onSelect={() => setSelectedGroup(group)}
              onDelete={() => setShowDeleteConfirm(group._id)}
            />
          ))}
        </div>
      )}

      {/* Create Modal */}
      {showCreateModal && (
        <CreateFederationModal
          bots={bots}
          onClose={() => { setShowCreateModal(false); setError(''); }}
          onCreated={() => {
            queryClient.invalidateQueries({ queryKey: ['federations'] });
            setShowCreateModal(false);
          }}
          error={error}
          setError={setError}
        />
      )}

      {/* Detail Modal */}
      {selectedGroup && (
        <FederationDetailModal
          group={selectedGroup}
          bots={bots}
          onClose={() => setSelectedGroup(null)}
        />
      )}

      {/* Delete Confirmation */}
      {showDeleteConfirm && (
        <Modal isOpen onClose={() => setShowDeleteConfirm(null)} title="Delete Federation">
          <p className="mb-4">Are you sure you want to delete this federation? Users will remain in their assigned bots.</p>
          <div className="flex gap-2 justify-end">
            <Button variant="secondary" onClick={() => setShowDeleteConfirm(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => deleteMutation.mutate(showDeleteConfirm)}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Federation Card
// ---------------------------------------------------------------------------

function FederationCard({
  group,
  onSelect,
  onDelete,
}: {
  group: FederationGroup;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const totalUsers = group.totalUsers ?? group.bots.reduce((sum, b) => sum + (b.userCount || 0), 0);

  return (
    <Card>
      <div className="flex items-start justify-between">
        <div>
          <h3 className="text-lg font-semibold">{group.name}</h3>
          <p className="text-sm text-[var(--color-text-secondary)] mt-1">
            {group.bots.length} bots &middot; {totalUsers} users
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={onSelect}>Manage</Button>
          <Button variant="ghost" size="sm" onClick={onDelete}>Delete</Button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {group.bots.map((bot) => (
          <Badge key={bot.id} variant={bot.status === 'connected' ? 'success' : 'warning'}>
            {bot.name}
            {bot.userCount !== undefined && ` (${bot.userCount})`}
          </Badge>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-3 text-xs text-[var(--color-text-secondary)]">
        {group.settings.autoSyncBans && <span>Auto-sync bans</span>}
        {group.settings.globalAliases && <span>Global aliases</span>}
        {group.settings.autoBalance && <span>Auto-balance</span>}
        {group.settings.sharedAdminGroup && <span>Shared admin group</span>}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Create Federation Modal
// ---------------------------------------------------------------------------

function CreateFederationModal({
  bots,
  onClose,
  onCreated,
  error,
  setError,
}: {
  bots: any[];
  onClose: () => void;
  onCreated: () => void;
  error: string;
  setError: (e: string) => void;
}) {
  const [name, setName] = useState('');
  const [selectedBotIds, setSelectedBotIds] = useState<string[]>([]);
  const [settings, setSettings] = useState<FederationSettings>({
    autoSyncBans: true,
    globalAliases: true,
    autoBalance: true,
    sharedAdminGroup: false,
  });

  const createMutation = useMutation({
    mutationFn: () => federationApi.createFederationGroup(name, selectedBotIds, settings),
    onSuccess: onCreated,
    onError: (err: any) => setError(err.response?.data?.error || 'Failed to create federation'),
  });

  const toggleBot = (botId: string) => {
    setSelectedBotIds((prev) =>
      prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId],
    );
  };

  return (
    <Modal isOpen onClose={onClose} title="Create Federation" size="lg">
      <div className="space-y-4">
        {error && (
          <div className="p-3 rounded bg-[var(--color-danger-bg)] text-[var(--color-danger)]">
            {error}
          </div>
        )}

        <div>
          <label className="block text-sm font-medium mb-1">Federation Name</label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Main Lobby Federation"
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">Select Bots</label>
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {bots.map((bot) => (
              <label key={bot.id} className="flex items-center gap-2 cursor-pointer p-2 rounded hover:bg-[var(--color-bg-hover)]">
                <input
                  type="checkbox"
                  checked={selectedBotIds.includes(bot.id)}
                  onChange={() => toggleBot(bot.id)}
                />
                <span>{bot.name}</span>
                {bot.telegramBotUsername && (
                  <span className="text-xs text-[var(--color-text-secondary)]">@{bot.telegramBotUsername}</span>
                )}
                <Badge variant={bot.status === 'connected' ? 'success' : 'warning'} className="ml-auto">
                  {bot.status}
                </Badge>
              </label>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">Settings</label>
          <div className="space-y-2">
            {([
              ['autoSyncBans', 'Auto-sync bans across federation'],
              ['globalAliases', 'Globally unique aliases'],
              ['autoBalance', 'Auto-balance new users'],
              ['sharedAdminGroup', 'Shared admin group for notifications'],
            ] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings[key]}
                  onChange={() => setSettings((s) => ({ ...s, [key]: !s[key] }))}
                />
                <span className="text-sm">{label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex gap-2 justify-end pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => createMutation.mutate()}
            disabled={!name || selectedBotIds.length < 1 || createMutation.isPending}
          >
            {createMutation.isPending ? 'Creating...' : 'Create Federation'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Federation Detail Modal
// ---------------------------------------------------------------------------

function FederationDetailModal({
  group,
  bots: allBots,
  onClose,
}: {
  group: FederationGroup;
  bots: any[];
  onClose: () => void;
}) {
  const [activeTab, setActiveTab] = useState<'overview' | 'users' | 'settings' | 'bots'>('overview');

  // Fetch detailed info
  const { data: detail } = useQuery({
    queryKey: ['federation', group._id],
    queryFn: () => federationApi.getFederationGroup(group._id),
  });

  const queryClient = useQueryClient();

  // Add bot mutation
  const addBotMutation = useMutation({
    mutationFn: (botId: string) => federationApi.addBotToFederation(group._id, botId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['federation', group._id] });
      queryClient.invalidateQueries({ queryKey: ['federations'] });
    },
  });

  // Remove bot mutation
  const removeBotMutation = useMutation({
    mutationFn: (botId: string) => federationApi.removeBotFromFederation(group._id, botId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['federation', group._id] });
      queryClient.invalidateQueries({ queryKey: ['federations'] });
    },
  });

  // Update settings mutation
  const updateMutation = useMutation({
    mutationFn: (settings: Partial<FederationSettings>) =>
      federationApi.updateFederationGroup(group._id, { settings }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['federation', group._id] });
      queryClient.invalidateQueries({ queryKey: ['federations'] });
    },
  });

  const current = detail || group;
  const availableBots = allBots.filter((b) => !current.botIds.includes(b.id));

  return (
    <Modal isOpen onClose={onClose} title={current.name} size="xl">
      {/* Tabs */}
      <div className="flex gap-1 mb-4 border-b border-[var(--color-border)]">
        {(['overview', 'users', 'settings', 'bots'] as const).map((tab) => (
          <button
            key={tab}
            className={`px-4 py-2 text-sm font-medium capitalize ${
              activeTab === tab
                ? 'border-b-2 border-[var(--color-primary)] text-[var(--color-primary)]'
                : 'text-[var(--color-text-secondary)]'
            }`}
            onClick={() => setActiveTab(tab)}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* Overview Tab */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-4">
            <div className="text-center p-4 rounded bg-[var(--color-bg-secondary)]">
              <div className="text-2xl font-bold">{current.bots.length}</div>
              <div className="text-sm text-[var(--color-text-secondary)]">Bots</div>
            </div>
            <div className="text-center p-4 rounded bg-[var(--color-bg-secondary)]">
              <div className="text-2xl font-bold">{current.totalUsers ?? '—'}</div>
              <div className="text-sm text-[var(--color-text-secondary)]">Total Users</div>
            </div>
            <div className="text-center p-4 rounded bg-[var(--color-bg-secondary)]">
              <div className="text-2xl font-bold">
                {current.bots.filter((b) => b.status === 'connected').length}
              </div>
              <div className="text-sm text-[var(--color-text-secondary)]">Connected</div>
            </div>
          </div>

          {/* User distribution */}
          <div>
            <h4 className="font-medium mb-2">User Distribution</h4>
            {current.bots.map((bot) => {
              const total = current.totalUsers || 1;
              const pct = Math.round(((bot.userCount || 0) / total) * 100) || 0;
              return (
                <div key={bot.id} className="flex items-center gap-3 py-2">
                  <div className="w-32 truncate text-sm">{bot.name}</div>
                  <div className="flex-1 h-4 rounded bg-[var(--color-bg-secondary)] overflow-hidden">
                    <div
                      className="h-full rounded bg-[var(--color-primary)]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="w-20 text-right text-sm text-[var(--color-text-secondary)]">
                    {bot.userCount ?? 0} ({pct}%)
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Users Tab */}
      {activeTab === 'users' && (
        <FederationUsersTab group={current} />
      )}

      {/* Settings Tab */}
      {activeTab === 'settings' && (
        <div className="space-y-3">
          {([
            ['autoSyncBans', 'Auto-sync bans', 'Automatically propagate bans to all federation bots'],
            ['globalAliases', 'Global aliases', 'Aliases must be unique across all federation bots'],
            ['autoBalance', 'Auto-balance', 'New users are assigned to the least-loaded bot'],
            ['sharedAdminGroup', 'Shared admin group', 'Prefix admin group messages with bot name'],
          ] as const).map(([key, label, desc]) => (
            <label key={key} className="flex items-start gap-3 p-3 rounded hover:bg-[var(--color-bg-hover)] cursor-pointer">
              <input
                type="checkbox"
                checked={current.settings[key]}
                onChange={() => updateMutation.mutate({ [key]: !current.settings[key] })}
                className="mt-0.5"
              />
              <div>
                <div className="text-sm font-medium">{label}</div>
                <div className="text-xs text-[var(--color-text-secondary)]">{desc}</div>
              </div>
            </label>
          ))}
        </div>
      )}

      {/* Bots Tab */}
      {activeTab === 'bots' && (
        <div className="space-y-4">
          <h4 className="font-medium">Current Bots</h4>
          <div className="space-y-2">
            {current.bots.map((bot) => (
              <div key={bot.id} className="flex items-center justify-between p-3 rounded bg-[var(--color-bg-secondary)]">
                <div>
                  <span className="font-medium">{bot.name}</span>
                  {bot.telegramBotUsername && (
                    <span className="text-sm text-[var(--color-text-secondary)] ml-2">@{bot.telegramBotUsername}</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={bot.status === 'connected' ? 'success' : 'warning'}>{bot.status}</Badge>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => removeBotMutation.mutate(bot.id)}
                    disabled={removeBotMutation.isPending}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {availableBots.length > 0 && (
            <>
              <h4 className="font-medium mt-4">Add Bot</h4>
              <div className="space-y-2">
                {availableBots.map((bot) => (
                  <div key={bot.id} className="flex items-center justify-between p-3 rounded bg-[var(--color-bg-secondary)]">
                    <div>
                      <span>{bot.name}</span>
                      {bot.telegramBotUsername && (
                        <span className="text-sm text-[var(--color-text-secondary)] ml-2">@{bot.telegramBotUsername}</span>
                      )}
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => addBotMutation.mutate(bot.id)}
                      disabled={addBotMutation.isPending}
                    >
                      Add
                    </Button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      <div className="flex justify-end mt-4">
        <Button variant="secondary" onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Federation Users Tab (distribution view)
// ---------------------------------------------------------------------------

function FederationUsersTab({ group }: { group: FederationGroup }) {
  const { data, isLoading } = useQuery({
    queryKey: ['federation-distribution', group._id],
    queryFn: () => federationApi.getUserDistribution(group._id),
  });

  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <div className="spinner" />
      </div>
    );
  }

  if (!data || data.distribution.length === 0) {
    return (
      <p className="text-center text-[var(--color-text-secondary)] py-4">
        No users assigned yet
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h4 className="font-medium">User Distribution</h4>
        <span className="text-sm text-[var(--color-text-secondary)]">{data.total} total users</span>
      </div>
      <div className="space-y-3">
        {data.distribution.map((entry) => {
          const pct = data.total > 0 ? Math.round((entry.userCount / data.total) * 100) : 0;
          return (
            <div key={entry.botId} className="space-y-1">
              <div className="flex items-center justify-between text-sm">
                <div>
                  <span className="font-medium">{entry.botName}</span>
                  {entry.telegramBotUsername && (
                    <span className="text-[var(--color-text-secondary)] ml-2">@{entry.telegramBotUsername}</span>
                  )}
                </div>
                <span className="text-[var(--color-text-secondary)] tabular-nums">
                  {entry.userCount} ({pct}%)
                </span>
              </div>
              <div className="h-3 rounded-full bg-[var(--color-bg-secondary)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--color-primary)] transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-[var(--color-text-secondary)]">
        To transfer users between bots, use the bulk transfer feature in each bot's user list.
      </p>
    </div>
  );
}
