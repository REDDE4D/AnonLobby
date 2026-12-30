// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import {
  searchCrossBotUsers,
  copyUserToBot,
  permanentDeleteUserCrossBot,
  type CrossBotUser,
  type CopyUserResponse,
  type PermanentDeleteResponse,
} from '../api/client';
import { useBot } from '../context/BotContext';
import { PageHeader } from '../components/ui';

export default function CrossBotUsersPage() {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [copyTarget, setCopyTarget] = useState<CrossBotUser | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CrossBotUser | null>(null);

  // Debounce search input
  useEffect(() => {
    if (search.length < 2) {
      setDebouncedSearch('');
      return;
    }
    const timer = setTimeout(() => setDebouncedSearch(search), 400);
    return () => clearTimeout(timer);
  }, [search]);

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['cross-bot-users', debouncedSearch],
    queryFn: () => searchCrossBotUsers(debouncedSearch),
    enabled: debouncedSearch.length >= 2,
  });

  const users = data?.users || [];
  const perBot = data?.perBot || [];
  const botsSearched = data?.botsSearched || 0;
  const hasResults = debouncedSearch.length >= 2 && !isLoading;
  const botsWithErrors = perBot.filter(b => b.error);

  return (
    <div className="space-y-6">
      <PageHeader
        title="User Search"
        description="Search for users across all connected bots"
        accentColor="var(--color-section-analytics)"
      />

      {/* Search input */}
      <div className="glass-panel rounded-2xl p-5">
        <div className="relative">
          <svg className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by alias, username, name, or Telegram ID..."
            className="w-full pl-12 pr-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[15px] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500/50"
            autoFocus
          />
          {isFetching && (
            <div className="absolute right-4 top-1/2 -translate-y-1/2">
              <div className="w-5 h-5 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            </div>
          )}
        </div>
        {search.length > 0 && search.length < 2 && (
          <p className="text-[13px] text-[var(--color-text-tertiary)] mt-2">Type at least 2 characters to search</p>
        )}
      </div>

      {/* Bot search summary */}
      {hasResults && (
        <div className="flex items-center gap-3 text-[13px] text-[var(--color-text-secondary)]">
          <span>
            {users.length} user{users.length !== 1 ? 's' : ''} found across {botsSearched} bot{botsSearched !== 1 ? 's' : ''}
          </span>
          {botsWithErrors.length > 0 && (
            <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-amber-500/15 text-amber-400">
              {botsWithErrors.length} bot{botsWithErrors.length !== 1 ? 's' : ''} unreachable
            </span>
          )}
        </div>
      )}

      {/* Results */}
      {hasResults && users.length > 0 && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <table className="w-full">
            <thead>
              <tr className="border-b border-white/[0.06]">
                <th className="text-left px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">User</th>
                <th className="text-left px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">Telegram</th>
                <th className="text-left px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">Bots</th>
                <th className="text-center px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-28">Status</th>
                <th className="text-right px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-24">Rep</th>
                <th className="text-center px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-20">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <UserRow key={`${user.telegramId}`} user={user} onCopy={setCopyTarget} onDelete={setDeleteTarget} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Empty state */}
      {hasResults && users.length === 0 && (
        <div className="glass-panel rounded-2xl p-12 text-center">
          <div className="w-16 h-16 bg-[var(--color-surface-tertiary)] rounded-2xl flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
          <p className="text-[15px] text-[var(--color-text-secondary)]">No users found matching &quot;{debouncedSearch}&quot;</p>
          <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">Try a different search term</p>
        </div>
      )}

      {/* Initial state */}
      {!hasResults && debouncedSearch.length < 2 && !isLoading && (
        <div className="glass-panel rounded-2xl p-12 text-center">
          <div className="w-16 h-16 bg-blue-500/10 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
            </svg>
          </div>
          <p className="text-[15px] text-[var(--color-text-secondary)]">Search for a user across all bots</p>
          <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">Enter an alias, username, name, or Telegram ID</p>
        </div>
      )}

      {/* Modals */}
      {copyTarget && (
        <CrossBotCopyModal user={copyTarget} onClose={() => setCopyTarget(null)} />
      )}
      {deleteTarget && (
        <CrossBotDeleteModal user={deleteTarget} onClose={() => setDeleteTarget(null)} />
      )}
    </div>
  );
}

function UserRow({ user, onCopy, onDelete }: { user: CrossBotUser; onCopy: (u: CrossBotUser) => void; onDelete: (u: CrossBotUser) => void }) {
  const rankEmoji = getRankEmoji(user.reputation);
  const displayName = user.firstName
    ? `${user.firstName}${user.lastName ? ` ${user.lastName}` : ''}`
    : null;
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleMouseDown(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [open]);

  return (
    <tr className="border-b border-white/[0.04] last:border-0 hover:bg-[var(--color-surface-secondary)]/50 transition-colors">
      <td className="px-5 py-3.5">
        <div>
          <div className="flex items-center gap-1.5">
            <span className="text-[14px]">{rankEmoji}</span>
            <span className="text-[14px] font-medium text-[var(--color-text-primary)]">{user.alias}</span>
          </div>
          {displayName && (
            <p className="text-[12px] text-[var(--color-text-tertiary)] mt-0.5">{displayName}</p>
          )}
        </div>
      </td>
      <td className="px-5 py-3.5">
        <div>
          <span className="text-[14px] tabular-nums text-[var(--color-text-primary)]">{user.telegramId}</span>
          {user.username && (
            <p className="text-[12px] text-[var(--color-text-tertiary)] mt-0.5">@{user.username}</p>
          )}
        </div>
      </td>
      <td className="px-5 py-3.5">
        <div className="flex flex-wrap gap-1.5">
          {user.bots.map((bot) => (
            <span
              key={bot.botId}
              className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-blue-500/10 text-blue-400 border border-blue-200/50"
            >
              {bot.lobbyName || bot.botName}
            </span>
          ))}
        </div>
      </td>
      <td className="px-5 py-3.5 text-center">
        <div className="flex items-center justify-center gap-1.5">
          {user.isBanned && (
            <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-red-500/15 text-red-400">
              Banned
            </span>
          )}
          {user.isWhitelisted && (
            <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-green-500/15 text-green-400">
              WL
            </span>
          )}
          {!user.isBanned && !user.isWhitelisted && (
            <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)]">
              Active
            </span>
          )}
        </div>
      </td>
      <td className="px-5 py-3.5 text-right">
        <span className="text-[14px] tabular-nums font-medium text-[var(--color-text-primary)]">{user.reputation}</span>
      </td>
      <td className="px-5 py-3.5 text-center">
        <div className="relative inline-block" ref={dropdownRef}>
          <button
            onClick={() => setOpen(v => !v)}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-[var(--color-text-tertiary)] hover:bg-white/[0.08] hover:text-[var(--color-text-secondary)] transition-colors"
            title="Actions"
          >
            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
              <circle cx="12" cy="5" r="1.5" />
              <circle cx="12" cy="12" r="1.5" />
              <circle cx="12" cy="19" r="1.5" />
            </svg>
          </button>
          {open && (
            <div className="absolute right-0 z-30 mt-1 w-44 bg-[var(--color-surface-primary)] border border-white/[0.08] rounded-xl shadow-2xl overflow-hidden">
              <button
                onClick={() => { setOpen(false); onCopy(user); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-[var(--color-text-primary)] hover:bg-white/[0.06] transition-colors text-left"
              >
                <svg className="w-4 h-4 text-blue-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                </svg>
                Copy to Bot
              </button>
              <div className="h-px bg-white/[0.06]" />
              <button
                onClick={() => { setOpen(false); onDelete(user); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-red-400 hover:bg-red-500/10 transition-colors text-left"
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
                Permanently Delete
              </button>
            </div>
          )}
        </div>
      </td>
    </tr>
  );
}

function CrossBotCopyModal({ user, onClose }: { user: CrossBotUser; onClose: () => void }) {
  const { bots } = useBot();
  const [sourceBotId, setSourceBotId] = useState(user.bots[0]?.botId || '');
  const [targetBotId, setTargetBotId] = useState('');
  const [conflict, setConflict] = useState<CopyUserResponse['conflict'] | null>(null);
  const [successMessage, setSuccessMessage] = useState('');

  const availableTargets = bots.filter(b => b.id !== sourceBotId && b.status === 'connected');

  function handleSourceChange(id: string) {
    setSourceBotId(id);
    if (targetBotId === id) setTargetBotId('');
    setConflict(null);
  }

  const copyMutation = useMutation({
    mutationFn: (overwrite: boolean) => copyUserToBot({
      telegramId: user.telegramId,
      sourceBotId,
      targetBotId,
      overwrite,
    }),
    onSuccess: (data) => {
      if (!data.success && data.error === 'user_exists' && data.conflict) {
        setConflict(data.conflict);
        return;
      }
      if (!data.success && data.error === 'alias_taken') return;
      const targetBot = bots.find(b => b.id === targetBotId);
      setSuccessMessage(`User copied to ${targetBot?.lobbyName || targetBot?.name || 'target bot'}`);
      setConflict(null);
    },
  });

  const errorMessage = copyMutation.data?.error === 'alias_taken'
    ? `Alias "${user.alias}" is already taken by a different user in the target bot`
    : copyMutation.error
      ? (copyMutation.error as any)?.response?.data?.error || 'Failed to copy user'
      : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-[var(--color-surface-primary)] border border-white/[0.08] rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <h3 className="text-[16px] font-semibold text-white mb-4">Copy User to Bot</h3>

        {successMessage ? (
          <>
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[13px] mb-4">
              {successMessage}
            </div>
            <button onClick={onClose} className="w-full px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
              Close
            </button>
          </>
        ) : conflict ? (
          <>
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[13px] mb-4">
              <p className="font-medium mb-1">User already exists in target bot</p>
              <p>Alias: <span className="font-mono">{conflict.existingUser.alias}</span> (Rep: {conflict.existingUser.reputation})</p>
              <p className="mt-2">Overwrite their profile data?</p>
            </div>
            {errorMessage && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">{errorMessage}</div>
            )}
            <div className="flex gap-3">
              <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
                Cancel
              </button>
              <button
                onClick={() => copyMutation.mutate(true)}
                disabled={copyMutation.isPending}
                className="flex-1 px-4 py-2.5 bg-amber-500 text-white text-[13px] font-medium rounded-lg hover:bg-amber-600 disabled:opacity-50 transition-all"
              >
                {copyMutation.isPending ? 'Copying...' : 'Overwrite'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[13px] text-[var(--color-text-secondary)] mb-4">
              Copy <span className="font-medium text-white">{user.alias}</span> (ID: {user.telegramId}) to another bot.
            </p>

            <label className="block text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">
              Source Bot
            </label>
            <select
              value={sourceBotId}
              onChange={(e) => handleSourceChange(e.target.value)}
              className="w-full px-3 py-2.5 bg-[var(--color-surface-secondary)] border border-white/[0.08] rounded-lg text-[14px] text-white mb-4 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="">Select source bot...</option>
              {user.bots.map(b => (
                <option key={b.botId} value={b.botId}>{b.lobbyName || b.botName}</option>
              ))}
            </select>

            <label className="block text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">
              Target Bot
            </label>
            <select
              value={targetBotId}
              onChange={(e) => setTargetBotId(e.target.value)}
              className="w-full px-3 py-2.5 bg-[var(--color-surface-secondary)] border border-white/[0.08] rounded-lg text-[14px] text-white mb-4 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="">Select target bot...</option>
              {availableTargets.map(bot => (
                <option key={bot.id} value={bot.id}>{bot.lobbyName || bot.name}</option>
              ))}
            </select>

            {errorMessage && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">{errorMessage}</div>
            )}

            <div className="flex gap-3">
              <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
                Cancel
              </button>
              <button
                onClick={() => copyMutation.mutate(false)}
                disabled={!sourceBotId || !targetBotId || copyMutation.isPending}
                className="flex-1 px-4 py-2.5 bg-blue-500 text-white text-[13px] font-medium rounded-lg hover:bg-blue-600 disabled:opacity-50 transition-all"
              >
                {copyMutation.isPending ? 'Copying...' : 'Copy'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function CrossBotDeleteModal({ user, onClose }: { user: CrossBotUser; onClose: () => void }) {
  const [selectedBotIds, setSelectedBotIds] = useState<string[]>(user.bots.map(b => b.botId));
  const [aliasInput, setAliasInput] = useState('');
  const [results, setResults] = useState<PermanentDeleteResponse['results'] | null>(null);

  const allSelected = selectedBotIds.length === user.bots.length;

  function toggleAll() {
    setSelectedBotIds(allSelected ? [] : user.bots.map(b => b.botId));
  }

  function toggleBot(botId: string) {
    setSelectedBotIds(prev =>
      prev.includes(botId) ? prev.filter(id => id !== botId) : [...prev, botId]
    );
  }

  const deleteMutation = useMutation({
    mutationFn: () => permanentDeleteUserCrossBot({
      telegramId: user.telegramId,
      botIds: selectedBotIds,
    }),
    onSuccess: (data) => {
      setResults(data.results);
    },
  });

  const canDelete = selectedBotIds.length > 0 && aliasInput === user.alias && !deleteMutation.isPending;
  const errorMessage = deleteMutation.error
    ? (deleteMutation.error as any)?.response?.data?.error || 'Failed to delete user'
    : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={!results ? onClose : undefined} />
      <div className="relative bg-[var(--color-surface-primary)] border border-white/[0.08] rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <h3 className="text-[16px] font-semibold text-white mb-1">Permanently Delete User</h3>

        {results ? (
          <>
            <p className="text-[13px] text-[var(--color-text-secondary)] mb-4">Deletion results for <span className="font-medium text-white">{user.alias}</span>:</p>
            <div className="space-y-2 mb-4">
              {results.map(r => (
                <div
                  key={r.botId}
                  className={`flex items-center justify-between px-3 py-2 rounded-lg text-[13px] ${
                    r.success
                      ? 'bg-emerald-500/10 border border-emerald-500/20'
                      : 'bg-red-500/10 border border-red-500/20'
                  }`}
                >
                  <span className={r.success ? 'text-emerald-400' : 'text-red-400'}>{r.botName}</span>
                  <span className={r.success ? 'text-emerald-300 font-medium' : 'text-red-300'}>
                    {r.success ? 'Deleted' : r.error || 'Failed'}
                  </span>
                </div>
              ))}
            </div>
            <button onClick={onClose} className="w-full px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
              Close
            </button>
          </>
        ) : (
          <>
            <p className="text-[13px] text-[var(--color-text-secondary)] mb-4">
              This will permanently remove <span className="font-medium text-white">{user.alias}</span> (ID: {user.telegramId}) from the selected bots. This action cannot be undone.
            </p>

            {/* Bot checkboxes */}
            <div className="mb-4">
              <div className="flex items-center justify-between mb-2">
                <label className="text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider">
                  Select Bots
                </label>
                <button
                  onClick={toggleAll}
                  className="text-[12px] text-blue-400 hover:text-blue-300 transition-colors"
                >
                  {allSelected ? 'Deselect All' : 'Select All'}
                </button>
              </div>
              <div className="space-y-1.5">
                {user.bots.map(bot => (
                  <label
                    key={bot.botId}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-[var(--color-surface-secondary)] cursor-pointer hover:bg-white/[0.06] transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={selectedBotIds.includes(bot.botId)}
                      onChange={() => toggleBot(bot.botId)}
                      className="rounded border-white/20 bg-transparent accent-red-500"
                    />
                    <span className="text-[13px] text-[var(--color-text-primary)]">{bot.lobbyName || bot.botName}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Alias confirmation */}
            <div className="mb-4">
              <label className="block text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">
                Type <span className="font-mono text-red-400 normal-case">{user.alias}</span> to confirm
              </label>
              <input
                type="text"
                value={aliasInput}
                onChange={(e) => setAliasInput(e.target.value)}
                placeholder={user.alias}
                className="w-full px-3 py-2.5 bg-[var(--color-surface-secondary)] border border-white/[0.08] rounded-lg text-[14px] text-white focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-500/50"
              />
            </div>

            {errorMessage && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">{errorMessage}</div>
            )}

            <div className="flex gap-3">
              <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
                Cancel
              </button>
              <button
                onClick={() => deleteMutation.mutate()}
                disabled={!canDelete}
                className="flex-1 px-4 py-2.5 bg-red-500 text-white text-[13px] font-medium rounded-lg hover:bg-red-600 disabled:opacity-50 transition-all"
              >
                {deleteMutation.isPending ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function getRankEmoji(reputation: number): string {
  if (reputation >= 1000) return '\u{1F48E}'; // Diamond
  if (reputation >= 500) return '\u{1F3C6}';  // Platinum
  if (reputation >= 200) return '\u{1F947}';  // Gold
  if (reputation >= 50) return '\u{1F948}';   // Silver
  return '\u{1F949}';                          // Bronze
}
