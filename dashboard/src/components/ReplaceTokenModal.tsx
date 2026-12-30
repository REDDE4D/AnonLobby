// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * ReplaceTokenModal — pick a saved Telegram account and either
 *
 *   - "Revoke existing token" → talk to @BotFather, /revoke the bot's token,
 *     update .env, restart. Use when the account still owns the bot.
 *
 *   - "Create new bot (different username)" → talk to @BotFather, /newbot
 *     to mint a fresh identity (new token AND new @username). Use when the
 *     bot has been deleted by Telegram or is owned by a different account.
 *     The bot's lobby data and settings stay; only the Telegram identity
 *     changes.
 */

import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import {
  listBotProfiles,
  type BotProfile,
} from '../api/botProfileApi';
import {
  listTelegramAccounts,
  replaceBotToken,
  type TelegramAccount,
  type ReplaceTokenMode,
} from '../api/telegramAccountApi';
import { getBots } from '../api/botClient';

interface Props {
  botId: string;
  onClose: () => void;
  onReplaced: () => void;
}

export default function ReplaceTokenModal({ botId, onClose, onReplaced }: Props) {
  const [mode, setMode] = useState<ReplaceTokenMode>('revoke');
  const [accountId, setAccountId] = useState('');
  const [restart, setRestart] = useState(true);
  const [newBotName, setNewBotName] = useState('');
  const [newBotUsername, setNewBotUsername] = useState('');
  const [profileId, setProfileId] = useState('');
  const [pastedToken, setPastedToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [repointConfirm, setRepointConfirm] = useState<{ pastedUsername: string; oldUsername: string } | null>(null);

  const accountsQuery = useQuery({ queryKey: ['telegram-accounts'], queryFn: listTelegramAccounts });
  const profilesQuery = useQuery({ queryKey: ['bot-profiles'], queryFn: listBotProfiles });
  const botsQuery = useQuery({ queryKey: ['bots'], queryFn: getBots });

  const eligibleAccounts: TelegramAccount[] = (accountsQuery.data || []).filter((a) => a.status === 'active');
  const profiles: BotProfile[] = profilesQuery.data || [];
  const currentBot = botsQuery.data?.bots?.find((b: any) => b.id === botId);
  const currentUsername: string | undefined = currentBot?.telegramBotUsername;

  const mutation = useMutation({
    mutationFn: (vars: { allow?: boolean } = {}) => replaceBotToken({
      botId,
      telegramAccountId: mode === 'manual' ? undefined : accountId,
      restart,
      mode,
      ...(mode === 'newbot' ? {
        newBotName: newBotName.trim(),
        newBotUsername: newBotUsername.trim(),
        profileId: profileId || undefined,
      } : {}),
      ...(mode === 'manual' ? {
        token: pastedToken.trim(),
        allowIdentityChange: vars.allow ?? false,
      } : {}),
    }),
    onSuccess: (res) => {
      if (res.success) onReplaced();
      else setError(res.error || 'Failed to replace token');
    },
    onError: (err: any) => {
      const data = err.response?.data;
      if (data?.code === 'username_mismatch') {
        setRepointConfirm({
          pastedUsername: data.pastedUsername || '',
          oldUsername: data.oldUsername || currentUsername || '',
        });
        return;
      }
      setError(data?.error || 'Failed to replace token');
    },
  });

  const onPickProfile = (id: string) => {
    setProfileId(id);
    const p = profiles.find((x) => x.id === id);
    if (p?.suggestedUsername) setNewBotUsername(p.suggestedUsername);
    if (p?.name) setNewBotName(p.name);
  };

  const switchMode = (m: ReplaceTokenMode) => {
    setMode(m);
    setRepointConfirm(null);
    setError(null);
  };

  const canSubmit =
    mode === 'revoke' ? !!accountId
    : mode === 'newbot' ? (!!accountId && !!newBotName.trim() && !!newBotUsername.trim())
    : /* manual */ /^\d+:[A-Za-z0-9_-]{20,}$/.test(pastedToken.trim());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-[rgba(8,7,26,0.9)] backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-lg rounded-[14px] bg-[var(--color-surface-primary)] border border-white/[0.06] shadow-2xl">
        <div className="px-6 py-4 border-b border-white/[0.06]">
          <h2 className="text-[17px] font-semibold text-white">Replace bot identity</h2>
          {currentUsername && (
            <p className="text-[12px] text-slate-500 mt-1">
              Current: <code className="text-slate-300">@{currentUsername}</code>
            </p>
          )}
        </div>

        <div className="px-6 py-4 space-y-4">
          {/* Mode toggle */}
          <div className="flex gap-2 p-1 rounded-lg bg-white/[0.04] border border-white/[0.06]">
            <button
              onClick={() => switchMode('revoke')}
              className={`flex-1 px-3 py-1.5 text-[13px] rounded-md font-medium transition-colors ${
                mode === 'revoke' ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Rotate (BotFather)
            </button>
            <button
              onClick={() => switchMode('newbot')}
              className={`flex-1 px-3 py-1.5 text-[13px] rounded-md font-medium transition-colors ${
                mode === 'newbot' ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              New bot (BotFather)
            </button>
            <button
              onClick={() => switchMode('manual')}
              className={`flex-1 px-3 py-1.5 text-[13px] rounded-md font-medium transition-colors ${
                mode === 'manual' ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Paste token
            </button>
          </div>

          {mode === 'revoke' && (
            <p className="text-[13px] text-slate-400">
              Sends <code>/revoke</code> to @BotFather as the chosen Telegram account, captures the new
              token, and writes it to the bot's <code>.env</code>. The Telegram username stays the same.
              Use this when the account still owns the bot in @BotFather.
            </p>
          )}
          {mode === 'newbot' && (
            <p className="text-[13px] text-slate-400">
              Sends <code>/newbot</code> to @BotFather to mint a brand-new bot under a new <strong>@username</strong>.
              The bot's lobby data, database and settings all stay — only the Telegram identity changes. Use
              this when @BotFather no longer recognizes the original bot (deleted, or owned by a different
              account).
            </p>
          )}
          {mode === 'manual' && (
            <p className="text-[13px] text-slate-400">
              Paste a token you already have (e.g. from the bot's <code>.env</code>). It's verified against
              Telegram, then written to both <code>.env</code> and the dashboard's stored copy. No BotFather
              call — the current token keeps working. Use this to resync after the dashboard's stored token
              has drifted from the live one.
            </p>
          )}

          {/* Telegram account picker (BotFather modes only) */}
          {mode !== 'manual' && (
            <div>
              <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">
                Telegram account
              </label>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
              >
                <option value="">
                  {mode === 'revoke' ? 'Account that owns this bot…' : 'Account that will own the new bot…'}
                </option>
                {eligibleAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label} ({a.phoneNumber})
                    {mode === 'newbot' ? ` — ${a.botsCreatedCount}/${a.botCap} bots` : ''}
                  </option>
                ))}
              </select>
              {mode === 'newbot' && accountsQuery.data && eligibleAccounts.length === 0 && (
                <p className="text-[12px] text-amber-400 mt-1">
                  No active accounts. Add one under Administration → Telegram Accounts.
                </p>
              )}
            </div>
          )}

          {/* Manual-mode token field */}
          {mode === 'manual' && (
            <div>
              <label htmlFor="replace-bot-token" className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">
                Bot token
              </label>
              <input
                id="replace-bot-token"
                type="password"
                value={pastedToken}
                onChange={(e) => { setPastedToken(e.target.value); setRepointConfirm(null); }}
                placeholder="123456789:ABC-DEF…"
                autoComplete="off"
                spellCheck={false}
                className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-white placeholder:text-slate-500 focus:ring-2 focus:ring-indigo-500 focus:border-transparent font-mono text-[13px]"
              />
              <p className="text-[12px] text-slate-500 mt-1">
                Verified via <code>getMe</code> before saving. A token for a different bot will ask you to confirm a repoint.
              </p>
            </div>
          )}

          {/* New-bot fields */}
          {mode === 'newbot' && (
            <>
              <div>
                <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">
                  Saved profile (optional — auto-fills name + username)
                </label>
                <select
                  value={profileId}
                  onChange={(e) => onPickProfile(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                >
                  <option value="">— none —</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}{p.suggestedUsername ? ` (next: @${p.suggestedUsername})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">New bot display name</label>
                <input
                  type="text"
                  value={newBotName}
                  onChange={(e) => setNewBotName(e.target.value)}
                  placeholder="My Lobby"
                  className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-white placeholder:text-slate-500 focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-400 uppercase tracking-wide mb-1">New @username</label>
                <input
                  type="text"
                  value={newBotUsername}
                  onChange={(e) => setNewBotUsername(e.target.value)}
                  placeholder="anonlobbyV2Bot"
                  className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-white placeholder:text-slate-500 focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                />
                <p className="text-[12px] text-slate-500 mt-1">5-32 chars, alphanumeric/underscore, must end in <code>bot</code>. Telegram doesn't release deleted usernames quickly — pick a different one.</p>
              </div>
            </>
          )}

          <label className="flex items-center gap-2 text-[13px] text-slate-300">
            <input type="checkbox" checked={restart} onChange={(e) => setRestart(e.target.checked)} className="rounded" />
            Restart PM2 process after replacing
          </label>

          {repointConfirm && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-3 space-y-2">
              <p className="text-[13px] text-amber-200">
                This token belongs to <strong>@{repointConfirm.pastedUsername}</strong>, not{' '}
                <strong>@{repointConfirm.oldUsername}</strong>. Repointing changes this bot's Telegram
                identity — @{repointConfirm.oldUsername}'s lobby members won't carry over, since they
                haven't started @{repointConfirm.pastedUsername}. The bot will restart on the new token.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => setRepointConfirm(null)}
                  className="px-3 py-1.5 text-[13px] text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  onClick={() => { setRepointConfirm(null); setError(null); mutation.mutate({ allow: true }); }}
                  disabled={mutation.isPending}
                  className="px-3 py-1.5 bg-red-500 hover:bg-red-600 text-white text-[13px] rounded-lg font-medium disabled:opacity-50"
                >
                  Repoint anyway
                </button>
              </div>
            </div>
          )}

          {error && <p className="text-[12px] text-red-400">{error}</p>}
        </div>

        <div className="px-6 py-4 border-t border-white/[0.06] flex items-center justify-end gap-3">
          <button onClick={onClose} className="px-3 py-1.5 text-[13px] text-slate-400 hover:text-white">Cancel</button>
          <button
            onClick={() => { setError(null); mutation.mutate({}); }}
            disabled={!canSubmit || mutation.isPending || !!repointConfirm}
            className="px-4 py-2 bg-purple-500 hover:bg-purple-600 text-white text-[13px] rounded-lg font-medium disabled:opacity-50"
          >
            {mutation.isPending
              ? (mode === 'manual' ? 'Verifying token…' : 'Talking to BotFather…')
              : mode === 'revoke' ? 'Rotate token'
              : mode === 'newbot' ? 'Create new bot'
              : 'Save token'}
          </button>
        </div>
      </div>
    </div>
  );
}
